import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { WorktreeSlotBlock } from '../shared/worktree-pool.ts'
import { jobFor } from './worktree-landing-store.ts'
import {
  addIncoming,
  changedBetween,
  classifyRiskySlotFile,
  collectChangedFiles,
  headOf,
  isAncestor,
  isBootstrapPath,
  isManagedWorktreeSlotPath,
  isTeamSlot,
  loadPoolState,
  parsePorcelainStatus,
  resolveGitIdentityEnv,
  resolvePrimaryCheckout,
  runGit,
  runGitStatus,
  slotGitAdminDir,
  unfinishedOperation,
  withRepoLock,
  WorktreePoolError,
  writePoolState,
  type PersistedSlotRecord,
} from './git-worktree-pool.ts'

const execFileAsync = promisify(execFile)
const MAX_REPAIRS = 2

export type AutoLandResult =
  /** Nothing in the slot is missing from the primary checkout. */
  | { status: 'clean' }
  /** The slot holds work, but nothing says that its agent finished it. */
  | { status: 'unfinished' }
  | { status: 'landed'; commit: string; files: string[] }
  | { status: 'blocked'; block: WorktreeSlotBlock; repairPrompt?: string }

export class LandingBlocked extends Error {
  block: WorktreeSlotBlock
  constructor(reason: WorktreeSlotBlock['reason'], files: string[] = []) {
    super(`Landing blocked: ${reason}`)
    this.block = { reason, files }
  }
}

/** Run Git against a throwaway index, so neither checkout's real index nor its files change. */
export async function withScratchIndex<T>(repoDir: string, treeish: string, task: (git: (args: string[], input?: string) => Promise<string>) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-land-'))
  const git = async (args: string[], input = '') => {
    // Paths go through stdin: a long list does not fit on a command line.
    const run = execFileAsync('git', ['-C', repoDir, ...args], {
      encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_INDEX_FILE: path.join(dir, 'index') },
    })
    run.child.stdin?.on('error', () => {})
    run.child.stdin?.end(input)
    return (await run).stdout
  }
  try {
    await git(['read-tree', treeish])
    return await task(git)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const lines0 = (items: string[]) => items.map(item => `${item}\0`).join('')

/** The tree of `parent` with `files` as they are on disk now, including deletions. */
export function treeWithFiles(repoDir: string, parent: string, files: string[]): Promise<string> {
  return withScratchIndex(repoDir, parent, async git => {
    await git(['update-index', '--add', '--remove', '-z', '--stdin'], lines0(files))
    return (await git(['write-tree'])).trim()
  })
}

export async function commitTree(repoDir: string, tree: string, parent: string, message: string, env?: NodeJS.ProcessEnv): Promise<string> {
  return (await runGit(repoDir, ['commit-tree', tree, '-p', parent, '-m', message], env)).trim()
}

/** Merge two commits in the object database only. Returns the merged tree or the conflicting files. */
export async function mergeTrees(repoDir: string, ours: string, theirs: string, base: string): Promise<{ tree: string } | { conflicts: string[]; partialTree: string }> {
  const merged = await runGitStatus(repoDir, ['merge-tree', '--write-tree', '--name-only', '-z', `--merge-base=${base}`, ours, theirs])
  const [tree = '', ...rest] = merged.stdout.split('\0')
  // Git before 2.40 has no --merge-base. The manual dialog, which rebases in the slot, still works there.
  if (!/^[0-9a-f]{40,64}$/.test(tree)) throw new WorktreePoolError(merged.stderr.trim() || 'git merge-tree failed')
  if (merged.ok) return { tree }
  const end = rest.indexOf('')
  return { partialTree: tree, conflicts: [...new Set(end < 0 ? rest : rest.slice(0, end))] }
}

/** Put the slot's commits on top of `onto` without checking anything out. Commits already there are dropped. */
export async function replay(repoDir: string, base: string, work: string, onto: string, message: string, env?: NodeJS.ProcessEnv): Promise<string> {
  if (await isAncestor(repoDir, onto, work)) return work
  const merges = Number((await runGit(repoDir, ['rev-list', '--count', '--min-parents=2', `${base}..${work}`])).trim())
  // History containing a merge cannot be replayed commit by commit, so its result lands as one commit.
  const steps = merges > 0
    ? [{ from: base, commit: work, squash: true }]
    : (await runGit(repoDir, ['rev-list', '--reverse', `${base}..${work}`])).split('\n').filter(Boolean)
      .map(commit => ({ from: `${commit}^`, commit, squash: false }))
  let tip = onto
  for (const { from, commit, squash } of steps) {
    const merged = await mergeTrees(repoDir, tip, commit, from)
    if ('conflicts' in merged) throw new LandingBlocked('conflict', merged.conflicts)
    if (merged.tree === (await runGit(repoDir, ['rev-parse', `${tip}^{tree}`])).trim()) continue
    const [name, email, date, body] = (await runGit(repoDir, ['show', '-s', '--format=%an%x00%ae%x00%aI%x00%B', commit])).split('\0')
    tip = squash ? await commitTree(repoDir, merged.tree, tip, message, env)
      : await commitTree(repoDir, merged.tree, tip, body.trimEnd(), {
        ...env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: date,
      })
  }
  return tip
}

/** Write `files` as they are in `tree` over the checkout, leaving its index alone. */
async function writeFilesFrom(repoDir: string, tree: string, files: string[]): Promise<void> {
  await withScratchIndex(repoDir, tree, async git => {
    const present = new Set((await git(['ls-files', '-z'])).split('\0'))
    await git(['checkout-index', '--force', '-z', '--stdin'], lines0(files.filter(file => present.has(file))))
    for (const file of files) if (!present.has(file)) fs.rmSync(path.join(repoDir, file), { force: true })
  })
}

/**
 * Move the primary checkout from `from` to `to`. Uncommitted edits there stay uncommitted: where they touch the same
 * file, both are merged first, and nothing is written unless every file merges cleanly.
 */
export async function advancePrimary(primaryRoot: string, from: string, to: string, slotId: string, env?: NodeJS.ProcessEnv,
  publication?: { branch: string; checkpoint: (phase: 'prepared' | 'checkout' | 'ref', files: string[], edited?: string) => void },
): Promise<string[]> {
  const files = await changedBetween(primaryRoot, from, to)
  const landing = new Set(files)
  const status = parsePorcelainStatus(await runGit(primaryRoot, ['status', '--porcelain', '-z', '--untracked-files=all']))
    .filter(item => landing.has(item.file))
  const shared = [...new Set(status.map(item => item.file))]
  if (publication && status.some(item => item.status === '??')) throw new LandingBlocked('main_changes', shared)
  // Staged files may be a commit in progress. Changing the index under it would alter that commit.
  const staged = status.filter(item => item.status !== '??' && item.status[0] !== ' ')
  if (staged.length > 0) throw new LandingBlocked('main_changes', staged.map(item => item.file))

  let firstStep = to
  let edited = ''
  let combined = ''
  if (shared.length > 0) {
    edited = await commitTree(primaryRoot, await treeWithFiles(primaryRoot, from, shared), from, 'Uncommitted primary changes', env)
    const merged = await mergeTrees(primaryRoot, edited, to, from)
    if ('conflicts' in merged) throw new LandingBlocked('main_changes', merged.conflicts)
    combined = merged.tree
    // `to` without the shared files, so Git's own safety check covers every other path.
    const before = await runGit(primaryRoot, ['--literal-pathspecs', 'ls-tree', '-r', '-z', from, '--', ...shared])
    firstStep = await withScratchIndex(primaryRoot, to, async git => {
      await git(['update-index', '--force-remove', '-z', '--stdin'], lines0(shared))
      await git(['update-index', '-z', '--index-info'], before)
      return (await git(['write-tree'])).trim()
    })
  }

  // Git compares file times here, so refresh first. A non-zero exit only means that some files are modified.
  await runGitStatus(primaryRoot, ['update-index', '-q', '--refresh'])
  publication?.checkpoint('prepared', files, edited)
  await runGit(primaryRoot, ['read-tree', '-m', '-u', from, firstStep])
  publication?.checkpoint('checkout', files, edited)
  let wroteShared = false
  try {
    if (shared.length > 0) {
      const now = await treeWithFiles(primaryRoot, from, shared)
      if (now !== (await runGit(primaryRoot, ['rev-parse', `${edited}^{tree}`])).trim()) throw new LandingBlocked('main_busy', shared)
      wroteShared = true
      await writeFilesFrom(primaryRoot, combined, shared)
    }
    // Fails when someone committed in the meantime.
    const ref = publication ? 'refs/heads/' + publication.branch : 'HEAD'
    if (publication && (await runGit(primaryRoot, ['symbolic-ref', 'HEAD'])).trim() !== ref) throw new LandingBlocked('main_busy')
    await runGit(primaryRoot, ['update-ref', '-m', `mew: land ${slotId}`, ref, to, from])
  } catch (error) {
    if (publication && (await headOf(primaryRoot) !== from || wroteShared)) throw error
    if (wroteShared) await writeFilesFrom(primaryRoot, edited, shared)
    await runGit(primaryRoot, ['read-tree', '-m', '-u', firstStep, from])
    throw error
  }
  publication?.checkpoint('ref', files, edited)
  if (shared.length > 0) await runGitStatus(primaryRoot, ['--literal-pathspecs', 'reset', '--quiet', '--', ...shared])
  return files
}

function repairPromptFor(branch: string, files: string[]): string {
  return [
    `Your finished work conflicts with newer commits on ${branch}, so Mew could not add it there automatically:`,
    ...files.map(file => `- ${file}`),
    '',
    `In this worktree, commit your work, run \`git rebase ${branch}\`, and resolve the conflicts so that both changes keep working.`,
    'Do not change unrelated files or touch the main checkout. Mew lands the result when you finish.',
  ].join('\n')
}

export async function primaryOperationInProgress(primaryRoot: string): Promise<boolean> {
  const gitDir = (await runGit(primaryRoot, ['rev-parse', '--absolute-git-dir'])).trim()
  return ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'index.lock']
    .some(name => fs.existsSync(path.join(gitDir, name)))
}

/** Uncommitted files that count as the session's work, without temporary files and copies made during setup. */
async function workFiles(slotPath: string, uncommitted: string[], linked: string[]): Promise<string[]> {
  const untracked = new Set((await runGit(slotPath, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0'))
  return uncommitted.filter(file => !file.endsWith('/') && !isBootstrapPath(file, linked)
    && !(untracked.has(file) && classifyRiskySlotFile(file)))
}

/** Move a slot without work to the primary HEAD. Not forced: Git refuses rather than overwrite anything. */
async function followPrimary(slotPath: string, head: string, primaryHead: string): Promise<boolean> {
  return head === primaryHead || !unfinishedOperation(slotPath) && await isAncestor(slotPath, head, primaryHead)
    && (await runGitStatus(slotPath, ['checkout', '--quiet', '--detach', primaryHead])).ok
}

/**
 * Bring an idle session's slot up to date right before its next prompt. Returns the files that other work changed since
 * the agent was last told. Unfinished work stays on its own base. A landing that holds the lock for long is not waited for.
 */
export async function syncSlotForPrompt(cwd: string, options: { takeNotice?: boolean; waitMs?: number } = {}): Promise<string[]> {
  const managed = isManagedWorktreeSlotPath(cwd)
  if (!managed) return []
  let started = false
  let expired = false
  let timer: NodeJS.Timeout | undefined
  const sync = withRepoLock(managed.primaryRoot, async () => {
    // Once the prompt has gone out, the agent may be reading these files.
    if (expired) return []
    started = true
    const primary = await resolvePrimaryCheckout(managed.primaryRoot)
    const state = await loadPoolState(managed.primaryRoot)
    const record = state.slots[managed.slotId]
    if (!primary || !record || record.state !== 'in_use' || isTeamSlot(record) || !slotGitAdminDir(record.path)) return []
    const job = jobFor(managed.primaryRoot, record)
    const next = { ...record }
    if (record.baseRef === primary.defaultBranch && (!job || job.phase === 'integrated')) {
      const info = await collectChangedFiles(managed.primaryRoot, record.path, { ...record, primaryHead: primary.headCommit })
      if (info.headCommit !== primary.headCommit && info.aheadCommits === 0
        && (await workFiles(record.path, info.uncommitted, record.bootstrapLinked)).length === 0
        && await followPrimary(record.path, info.headCommit, primary.headCommit)) {
        next.baseCommit = primary.headCommit
        next.incoming = addIncoming(record, await changedBetween(record.path, info.headCommit, primary.headCommit))
      }
    }
    const incoming = options.takeNotice === false ? [] : next.incoming ?? []
    if (incoming.length > 0) next.incoming = undefined
    if (JSON.stringify(next) !== JSON.stringify(record)) {
      state.slots[managed.slotId] = next
      writePoolState(managed.primaryRoot, state)
    }
    return incoming
  })
  const timeout = new Promise<string[]>((resolve, reject) => {
    timer = setTimeout(() => {
      if (started) { sync.then(resolve, reject); return }
      expired = true
      resolve([])
    }, options.waitMs ?? 3_000)
  })
  try { return await Promise.race([sync, timeout]) } finally { clearTimeout(timer) }
}

/** Short enough to cost little on every prompt that follows other sessions' landings. */
export function incomingNotice(files: string[]): string {
  const shown = files.slice(0, 20)
  return `Other work has landed in this checkout since your last turn. Reread these files before relying on earlier contents: ${shown.join(', ')}${files.length > shown.length ? ` and ${files.length - shown.length} more` : ''}`
}

/**
 * Land one slot's finished work on the primary checkout's branch. Everything is merged in the object database first,
 * so an agent or editor working in either checkout never sees a half-applied state, and a refusal changes no file.
 */
export async function autoLandWorktreeSlot(
  directory: string,
  slotId: string,
  options: {
    /** The slot's agent completed its turn. Otherwise only committed or already blocked work is taken as finished. */
    finished: boolean
    /** The slot's agent can be asked to resolve a conflict. */
    canRepair?: boolean
    message?: string
    gitEnv?: NodeJS.ProcessEnv
  },
): Promise<AutoLandResult> {
  const resolved = await resolvePrimaryCheckout(directory)
  if (!resolved) return { status: 'clean' }
  const { primaryRoot, defaultBranch } = resolved

  return withRepoLock(primaryRoot, async () => {
    const state = await loadPoolState(primaryRoot)
    const record = state.slots[slotId]
    if (!record || record.state !== 'in_use' || !slotGitAdminDir(record.path)) return { status: 'clean' }
    if (record.landingKey) return { status: 'unfinished' }
    const slotPath = record.path
    const save = (patch: Partial<PersistedSlotRecord>) => {
      const next = { ...record, ...patch }
      if (JSON.stringify(next) === JSON.stringify(record)) return
      state.slots[slotId] = next
      writePoolState(primaryRoot, state)
    }

    const primaryHead = await headOf(primaryRoot)
    const info = await collectChangedFiles(primaryRoot, slotPath, { ...record, primaryHead })
    const selected = await workFiles(slotPath, info.uncommitted, record.bootstrapLinked)
    if (selected.length === 0 && info.aheadCommits === 0) {
      // Keep a waiting session on current code.
      const head = info.headCommit
      const current = head === primaryHead || options.finished && await followPrimary(slotPath, head, primaryHead)
      save({
        blocked: undefined, repairs: undefined,
        ...(current ? { baseCommit: primaryHead } : {}),
        ...(current && head !== primaryHead ? { incoming: addIncoming(record, await changedBetween(slotPath, head, primaryHead)) } : {}),
      })
      return { status: 'clean' }
    }
    if (!options.finished && !record.blocked && selected.length > 0) return { status: 'unfinished' }

    try {
      if (unfinishedOperation(slotPath)) throw new LandingBlocked('manual')
      if (await primaryOperationInProgress(primaryRoot)) throw new LandingBlocked('main_busy')
      // The user moved the main checkout to another branch than the one this work was started for.
      if (!defaultBranch || record.baseRef !== defaultBranch) throw new LandingBlocked('manual')
      const copies = info.committed.filter(file => isBootstrapPath(file, record.bootstrapLinked))
      if (copies.length > 0) throw new LandingBlocked('manual', copies)

      const env = await resolveGitIdentityEnv(slotPath, options.gitEnv)
      const message = options.message?.trim() || `Apply isolated work from ${slotId}`
      const work = selected.length === 0 ? info.headCommit
        : await commitTree(slotPath, await treeWithFiles(slotPath, info.headCommit, selected), info.headCommit, message, env)
      const tip = await replay(slotPath, info.base, work, primaryHead, message, env)
      const files = tip === primaryHead ? [] : await advancePrimary(primaryRoot, primaryHead, tip, slotId, env)

      // The slot's files already match `work`, so only its HEAD and index move. Later edits stay uncommitted.
      if (work !== info.headCommit) await runGit(slotPath, ['reset', '--quiet', work])
      const followed = work === tip || (await runGitStatus(slotPath, ['checkout', '--quiet', '--detach', tip])).ok
      const incoming = followed && info.base !== primaryHead && await isAncestor(slotPath, info.base, primaryHead)
        ? addIncoming(record, await changedBetween(slotPath, info.base, primaryHead)) : record.incoming
      save({ baseCommit: followed ? tip : work, blocked: undefined, repairs: undefined, incoming })
      return files.length > 0 ? { status: 'landed', commit: tip, files } : { status: 'clean' }
    } catch (error) {
      // An unexpected Git refusal is retried like the others, and the dialog still offers a manual landing.
      if (!(error instanceof LandingBlocked)) console.error(`[mew:worktree] Could not land ${slotId}:`, error instanceof Error ? error.message : error)
      const block = error instanceof LandingBlocked ? error.block : { reason: 'manual' as const, files: [] }
      const repairs = record.repairs ?? 0
      const repair = block.reason === 'conflict' && options.canRepair === true && repairs < MAX_REPAIRS
      save({ blocked: block, ...(repair ? { repairs: repairs + 1 } : {}) })
      return { status: 'blocked', block, ...(repair ? { repairPrompt: repairPromptFor(defaultBranch!, block.files) } : {}) }
    }
  })
}

/** The turn ended without a result, so work blocked by an earlier landing is not finished any more. */
export async function markWorktreeSlotUnfinished(directory: string, slotId: string): Promise<void> {
  const resolved = await resolvePrimaryCheckout(directory)
  if (!resolved) return
  await withRepoLock(resolved.primaryRoot, async () => {
    const state = await loadPoolState(resolved.primaryRoot)
    const record = state.slots[slotId]
    if (!record?.blocked) return
    delete record.blocked
    writePoolState(resolved.primaryRoot, state)
  })
}
