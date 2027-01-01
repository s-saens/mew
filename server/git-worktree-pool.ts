import crypto from 'node:crypto'
import { assertFree, jobFor, journalOwner, landingPolicy, mayVerify, publicJob } from './worktree-landing-store.ts'
import { lockInstance } from './instance-lock.ts'
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { performance } from 'node:perf_hooks'
import { init as initModuleLexer, parse as parseModuleLexer } from 'es-module-lexer'
import type {
  WorktreeAcquireRequest,
  WorktreeAcquireResult,
  WorktreeBootstrapStrategy,
  WorktreeBriefFileSummary,
  WorktreeBriefRequest,
  WorktreeBriefResult,
  WorktreeDiffReviewNote,
  WorktreeIntegrateConflict,
  WorktreeIntegrateRequest,
  WorktreeIntegrateResult,
  WorktreePoolSummary,
  WorktreePruneResult,
  WorktreePublishBranchResult,
  WorktreeSlotBlock,
  WorktreeSlotDiff,
  WorktreeSlotDiffFile,
  WorktreeSlotFailure,
  WorktreeSlotOverlap,
  WorktreeSlotStatus,
  WorktreeTouchOverlap,
  WorktreeVerificationOutcome,
} from '../shared/worktree-pool.ts'

const execFileAsync = promisify(execFile)

export class WorktreePoolError extends Error {
  status: number
  code?: WorktreeSlotFailure
  constructor(message: string, status = 400, code?: WorktreeSlotFailure) {
    super(message)
    this.status = status
    this.code = code
  }
}

/** Name the failures that waiting cannot fix, so a queued message stops retrying and says why. */
export function classifySlotFailure(error: unknown): unknown {
  if (error instanceof WorktreePoolError && error.code) return error
  const text = `${(error as NodeJS.ErrnoException)?.code ?? ''} ${error instanceof Error ? error.message : ''}`
  if (/ENOSPC|EDQUOT|No space left on device|Disk quota exceeded/i.test(text)) return new WorktreePoolError('격리 슬롯을 만들 디스크 공간이 부족합니다', 507, 'no_space')
  if (/EACCES|EPERM|EROFS|Permission denied|Read-only file system/i.test(text)) return new WorktreePoolError('격리 슬롯 폴더에 쓸 권한이 없습니다', 403, 'no_permission')
  return error
}

const POOL_DIR_NAME = '_pool'
const WORKTREES_DIR_NAME = '.worktrees'
const STATE_FILE_NAME = '.pool-state.json'
const GUARD_BIN_DIR_NAME = '.bin'
const GUARD_COMMANDS = ['npm', 'pnpm', 'yarn', 'bun'] as const
const SLOT_ID_PATTERN = /^slot-([1-9]\d{0,3})$/
const DEFAULT_MAX_SLOTS = Number.MAX_SAFE_INTEGER
const MAX_WARM_SLOTS = 4
const DEFAULT_KEEP_WARM_SLOTS = 2
const DEFAULT_IDLE_PRUNE_MS = 60 * 60_000
/** Free space that a new slot has to leave for everything else on the disk. */
const SLOT_RESERVE_BYTES = 1024 ** 3
/** Below this, unused slots are given back early instead of being kept warm. */
const LOW_DISK_BYTES = 5 * 1024 ** 3
const LOW_DISK_IDLE_MS = 10 * 60_000
const MAX_INCOMING_FILES = 200
const MAX_DIFF_CHARS = 180_000
const MAX_OUTPUT_TAIL_CHARS = 6_000
const MAX_CONFLICT_SNIPPET_CHARS = 6_000

const LOCKFILES = [
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'Cargo.lock',
  'uv.lock',
  'poetry.lock',
  'go.sum',
] as const

const MODULES_DIR = 'node_modules'
/** Marks a node_modules directory the pool built out of links, so an install can replace it instead of writing through. */
const SHARED_MODULES_MARKER = '.mew-shared'
const PRESERVED_CLEAN_EXCLUDES = [
  'node_modules',
  '.venv',
  'venv',
  'target',
  '.next',
  '.turbo',
  '.cache',
  '.env',
  '.env.*',
] as const

const DEFAULT_ENV_FILES = [
  '.env',
  '.env.local',
  '.env.development',
  '.env.development.local',
  '.env.test',
  '.env.test.local',
] as const

export type PersistedSlotRecord = {
  slotId: string
  slotIndex: number
  path: string
  state: 'idle' | 'in_use'
  ownerTabId?: string
  ownerKind?: 'team' | 'tab' | 'schedule'
  lease?: string
  landingKey?: string
  journalOwner?: string
  closed?: boolean
  ownerAccount?: string
  baseRef: string
  baseCommit: string
  depsHash: string
  bootstrapStrategy: WorktreeBootstrapStrategy
  bootstrapMs: number
  bootstrapLinked: string[]
  acquiredAt?: number
  idleSince?: number
  /** Set while a landing runs: the slot's uncommitted files exist only in the `files` commit until it ends. */
  parked?: ParkedSlot
  /** Finished work that automatic landing could not put in the primary checkout yet. */
  blocked?: WorktreeSlotBlock
  /** Repair turns already requested for the work being landed. */
  repairs?: number
  /** Files that other work changed under this session since its agent was last told. */
  incoming?: string[]
}

export function addIncoming(record: PersistedSlotRecord, files: string[]): string[] | undefined {
  const all = [...new Set([...record.incoming ?? [], ...files])].slice(0, MAX_INCOMING_FILES)
  return all.length > 0 ? all : undefined
}

/** A slot showing `files` on disk with HEAD at `head`; the difference is uncommitted work. */
type ParkedSlot = { files: string; head: string }

type PersistedPoolState = {
  version: 1
  maxSlots: number
  slots: Record<string, PersistedSlotRecord>
}

const repoLocks = new Map<string, Promise<unknown>>()
const reflinkSupportCache = new Map<string, boolean>()

export function withRepoLock<T>(repoKey: string, task: () => Promise<T>): Promise<T> {
  const prev = repoLocks.get(repoKey) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(async () => {
    const directory = path.join(poolRootOf(repoKey), '.reservation')
    const marker = path.join(directory, 'journal')
    const verified = !!landingPolicy(repoKey)
    if (!verified && !fs.existsSync(marker)) return task()
    if (!isWorktreesIgnored(repoKey)) throw new WorktreePoolError('Verified work requires /.worktrees/ in .gitignore', 409)
    const deadline = Date.now() + 10_000
    let unlock: () => void
    for (;;) {
      try { unlock = lockInstance(directory); break }
      catch (error) {
        if (Date.now() >= deadline || !fs.existsSync(path.join(directory, 'server.lock'))) throw error
        await new Promise(resolve => setTimeout(resolve, 25))
      }
    }
    try {
      if (!fs.existsSync(marker)) fs.writeFileSync(marker, journalOwner, { flag: 'wx', mode: 0o600 })
      if (fs.readFileSync(marker, 'utf8') !== journalOwner) throw new WorktreePoolError('Another installation owns this pool', 409)
      return await task()
    } finally { unlock() }
  })
  const tracked = next.then(() => {}, () => {}).finally(() => {
    if (repoLocks.get(repoKey) === tracked) repoLocks.delete(repoKey)
  })
  repoLocks.set(repoKey, tracked)
  return next
}

export async function runGit(cwd: string, args: string[], extraEnv?: NodeJS.ProcessEnv): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', cwd, '-c', 'core.quotepath=false', '--no-optional-locks', ...args], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    })
    return stdout
  } catch (error) {
    const err = error as { stderr?: string; stdout?: string; message?: string }
    const detail = (err.stderr || err.stdout || err.message || 'Git command failed').trim()
    throw new WorktreePoolError(detail, 400)
  }
}

export async function runGitStatus(cwd: string, args: string[], extraEnv?: NodeJS.ProcessEnv): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync('git', ['-C', cwd, '-c', 'core.quotepath=false', '--no-optional-locks', ...args], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    })
    return { ok: true, stdout, stderr }
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string }
    return { ok: false, stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? err.message ?? '') }
  }
}

function inside(root: string, target: string): boolean {
  const rel = path.relative(root, target)
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel))
}

function canonicalDir(dir: string): string {
  try {
    return fs.realpathSync(dir)
  } catch {
    return path.resolve(dir)
  }
}

function poolRootOf(primaryRoot: string): string {
  return path.join(primaryRoot, WORKTREES_DIR_NAME, POOL_DIR_NAME)
}

function stateFileOf(primaryRoot: string): string {
  return path.join(poolRootOf(primaryRoot), STATE_FILE_NAME)
}

function slotPathOf(primaryRoot: string, slotIndex: number): string {
  return path.join(poolRootOf(primaryRoot), `slot-${slotIndex}`)
}

function guardBinDirOf(primaryRoot: string): string {
  return path.join(poolRootOf(primaryRoot), GUARD_BIN_DIR_NAME)
}

const POSIX_INSTALL_GUARD_SHIM = `#!/bin/sh
# Mew worktree install guard: drops the links to the primary checkout's packages
# before a mutating package-manager install runs inside an isolated slot.
SELF_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
CMD="$(basename -- "$0")"

NEW_PATH=""
OLD_IFS="$IFS"
IFS=":"
for p in $PATH; do
  [ "$p" = "$SELF_DIR" ] && continue
  if [ -z "$NEW_PATH" ]; then NEW_PATH="$p"; else NEW_PATH="$NEW_PATH:$p"; fi
done
IFS="$OLD_IFS"
export PATH="$NEW_PATH"

if [ -n "$MEW_WORKTREE_SLOT" ] && [ -n "$MEW_WORKTREE_PRIMARY" ]; then
  SUB=""
  for arg in "$@"; do
    case "$arg" in
      -*) ;;
      *) SUB="$arg"; break ;;
    esac
  done
  MUTATING=0
  case "$CMD:$SUB" in
    npm:install|npm:i|npm:ci|npm:add|npm:uninstall|npm:remove|npm:rm|npm:un|npm:update|npm:up|npm:upgrade|npm:dedupe|npm:prune|npm:link|npm:unlink) MUTATING=1 ;;
    pnpm:install|pnpm:i|pnpm:add|pnpm:remove|pnpm:rm|pnpm:uninstall|pnpm:un|pnpm:update|pnpm:up|pnpm:dedupe|pnpm:prune|pnpm:link|pnpm:unlink) MUTATING=1 ;;
    yarn:|yarn:install|yarn:add|yarn:remove|yarn:upgrade|yarn:up|yarn:dedupe|yarn:link|yarn:unlink) MUTATING=1 ;;
    bun:install|bun:i|bun:add|bun:a|bun:remove|bun:rm|bun:update|bun:link|bun:unlink) MUTATING=1 ;;
  esac
  detach() {
    [ -f "$1/node_modules/${SHARED_MODULES_MARKER}" ] || return 0
    rm -rf "$1/node_modules"
    printf '%s\\n' "[mew-worktree] Dropped shared packages in $1 before '$CMD $SUB' to protect the primary checkout." >&2
  }
  ROOT="$MEW_WORKTREE_PRIMARY/${WORKTREES_DIR_NAME}/${POOL_DIR_NAME}/$MEW_WORKTREE_SLOT"
  DIR="$(pwd -P)"
  case "$MUTATING:$DIR/" in
    1:"$ROOT"/*)
      if [ -f "$ROOT/pnpm-workspace.yaml" ] || grep -q '"workspaces"' "$ROOT/package.json" 2>/dev/null; then
        # One install writes into every package of a workspace.
        find "$ROOT" -type d -name node_modules -prune | while IFS= read -r MODULES; do detach "\${MODULES%/node_modules}"; done
      else
        while [ "$DIR" != "$ROOT" ] && [ ! -f "$DIR/package.json" ]; do DIR="$(dirname -- "$DIR")"; done
        detach "$DIR"
      fi
      ;;
  esac
fi

exec "$CMD" "$@"
`

/** Write executable POSIX package-manager shims under .worktrees/_pool/.bin to protect the shared packages. */
export function ensureInstallGuardBin(primaryRoot: string): string | null {
  if (process.platform === 'win32') return null
  const dir = guardBinDirOf(primaryRoot)
  fs.mkdirSync(dir, { recursive: true })
  for (const cmd of GUARD_COMMANDS) {
    const file = path.join(dir, cmd)
    let needsWrite = true
    try {
      if (fs.readFileSync(file, 'utf8') === POSIX_INSTALL_GUARD_SHIM) needsWrite = false
    } catch { /* create */ }
    if (needsWrite) {
      fs.writeFileSync(file, POSIX_INSTALL_GUARD_SHIM, { mode: 0o755 })
    }
    try { fs.chmodSync(file, 0o755) } catch { /* ignore */ }
  }
  return dir
}

function hasSharedModules(slotPath: string): boolean {
  return fs.existsSync(path.join(slotPath, MODULES_DIR, SHARED_MODULES_MARKER))
}

export function readPoolState(primaryRoot: string, maxSlots = DEFAULT_MAX_SLOTS): PersistedPoolState {
  const file = stateFileOf(primaryRoot)
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<PersistedPoolState>
    if (parsed && parsed.version === 1 && parsed.slots && typeof parsed.slots === 'object' && !Array.isArray(parsed.slots)) {
      for (const [id, slot] of Object.entries(parsed.slots)) {
        if (!SLOT_ID_PATTERN.test(id) || !slot || slot.slotId !== id || id !== `slot-${slot.slotIndex}`
          || path.resolve(slot.path) !== slotPathOf(primaryRoot, slot.slotIndex)
          || !['in_use', 'idle'].includes(slot.state) || slot.landingKey && (!slot.lease || slot.state !== 'in_use')) {
          throw new WorktreePoolError('Inconsistent worktree pool inventory', 409)
        }
      }
      return {
        version: 1,
        // Version 1 persisted the former default of four even without an explicit limit.
        maxSlots: typeof parsed.maxSlots === 'number' && parsed.maxSlots >= 1 && parsed.maxSlots !== 4
          ? parsed.maxSlots
          : maxSlots,
        slots: { ...parsed.slots },
      }
    }
    throw new WorktreePoolError('Invalid worktree pool state', 409)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    if (fs.existsSync(poolRootOf(primaryRoot)) && fs.readdirSync(poolRootOf(primaryRoot)).some(name => SLOT_ID_PATTERN.test(name))) {
      throw new WorktreePoolError('Worktree pool needs recovery', 409)
    }
  }
  return { version: 1, maxSlots, slots: {} }
}

export function writePoolState(primaryRoot: string, state: PersistedPoolState): void {
  const dir = poolRootOf(primaryRoot)
  fs.mkdirSync(dir, { recursive: true })
  const file = stateFileOf(primaryRoot)
  const temp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  fs.renameSync(temp, file)
}

/** Show `files` on disk with HEAD at `head`, so everything that is not in `head` is an uncommitted change again. */
async function settleSlot(slotPath: string, { files, head }: ParkedSlot): Promise<void> {
  const unfinished = unfinishedOperation(slotPath)
  if (unfinished) await runGitStatus(slotPath, [unfinished, '--abort'])
  await runGit(slotPath, ['checkout', '--quiet', '--detach', '--force', files])
  await runGit(slotPath, ['reset', '--quiet', head])
}

/** Read the state under the repository lock, first giving back files that a landing had parked when the server died. */
export async function loadPoolState(primaryRoot: string, maxSlots = DEFAULT_MAX_SLOTS): Promise<PersistedPoolState> {
  const state = readPoolState(primaryRoot, maxSlots)
  for (const record of Object.values(state.slots)) {
    if (!record.parked || !slotGitAdminDir(record.path)) continue
    await settleSlot(record.path, record.parked)
    delete record.parked
    writePoolState(primaryRoot, state)
  }
  return state
}

/** Deterministic runtime resource env vars (and the install guard PATH on POSIX) for a managed pool slot. */
export function slotRuntimeEnvForCwd(cwd: string, basePath = process.env.PATH ?? ''): Record<string, string> {
  const resolved = canonicalDir(cwd)
  const parts = resolved.split(path.sep)
  const poolIndex = parts.lastIndexOf(POOL_DIR_NAME)
  if (poolIndex < 1 || parts[poolIndex - 1] !== WORKTREES_DIR_NAME || poolIndex + 1 !== parts.length - 1) {
    return {}
  }
  const slotId = parts[poolIndex + 1]
  const match = SLOT_ID_PATTERN.exec(slotId)
  if (!match) return {}
  const slotIndex = Number(match[1])
  const primaryRoot = parts.slice(0, poolIndex - 1).join(path.sep) || path.sep
  const env: Record<string, string> = {
    MEW_WORKTREE_SLOT: slotId,
    MEW_WORKTREE_SLOT_INDEX: String(slotIndex),
    MEW_WORKTREE_PRIMARY: primaryRoot,
    MEW_PORT_OFFSET: String(slotIndex),
    MEW_TEST_DB_SCHEMA: `mew_slot_${slotIndex}`,
  }
  if (process.platform !== 'win32' && hasSharedModules(resolved)) {
    const binDir = ensureInstallGuardBin(primaryRoot)
    if (binDir) {
      const segments = basePath.split(path.delimiter).filter(Boolean)
      env.PATH = segments[0] === binDir ? basePath : [binDir, ...segments.filter(s => s !== binDir)].join(path.delimiter)
      env.MEW_WORKTREE_INSTALL_GUARD = '1'
    }
  }
  return env
}

export function isManagedWorktreeSlotPath(cwd: string, primaryRoot?: string): { primaryRoot: string; slotId: string; slotIndex: number } | null {
  const env = slotRuntimeEnvForCwd(cwd)
  if (!env.MEW_WORKTREE_SLOT || !env.MEW_WORKTREE_PRIMARY) return null
  if (primaryRoot && canonicalDir(primaryRoot) !== canonicalDir(env.MEW_WORKTREE_PRIMARY)) return null
  return {
    primaryRoot: env.MEW_WORKTREE_PRIMARY,
    slotId: env.MEW_WORKTREE_SLOT,
    slotIndex: Number(env.MEW_WORKTREE_SLOT_INDEX),
  }
}

/** Resolve the primary checkout, default branch, and HEAD in 1 git call (0 extra spawns on normal repos). */
export async function resolvePrimaryCheckout(directory: string): Promise<{ primaryRoot: string; defaultBranch: string | null; headCommit: string } | null> {
  const abs = canonicalDir(directory)
  const parsed = await runGitStatus(abs, ['rev-parse', '--show-toplevel', '--git-common-dir', 'HEAD', '--abbrev-ref', 'HEAD'])
  if (!parsed.ok) return null
  const lines = parsed.stdout.trim().split(/\r?\n/)
  if (lines.length < 4) return null
  const [topRaw, commonRaw, headRaw, branchRaw] = lines
  const commonDir = canonicalDir(path.resolve(abs, commonRaw))
  let primaryRoot = path.basename(commonDir) === '.git' ? path.dirname(commonDir) : canonicalDir(topRaw)
  if (path.basename(commonDir) !== '.git') {
    const list = await runGitStatus(abs, ['worktree', 'list', '--porcelain'])
    if (list.ok) {
      const first = list.stdout.split(/\r?\n\r?\n/).map(block => block.split(/\r?\n/).find(line => line.startsWith('worktree '))?.slice(9)).find(Boolean)
      if (first && fs.existsSync(first)) primaryRoot = canonicalDir(first)
    }
  }
  // When called from inside a linked detached slot, resolve primary checkout's actual branch & HEAD.
  if (canonicalDir(topRaw) !== primaryRoot) {
    const primaryParsed = await runGitStatus(primaryRoot, ['rev-parse', 'HEAD', '--abbrev-ref', 'HEAD'])
    if (!primaryParsed.ok) return null
    const pLines = primaryParsed.stdout.trim().split(/\r?\n/)
    if (pLines.length < 2) return null
    return {
      primaryRoot,
      defaultBranch: pLines[1] && pLines[1] !== 'HEAD' ? pLines[1] : null,
      headCommit: pLines[0],
    }
  }
  return {
    primaryRoot,
    defaultBranch: branchRaw && branchRaw !== 'HEAD' ? branchRaw : null,
    headCommit: headRaw,
  }
}

export function isWorktreesIgnored(primaryRoot: string): boolean {
  const file = path.join(primaryRoot, '.gitignore')
  try {
    const raw = fs.readFileSync(file, 'utf8')
    return raw.split(/\r?\n/).some(line => {
      const trimmed = line.trim()
      return trimmed === '/.worktrees/' || trimmed === '.worktrees/' || trimmed === '/.worktrees' || trimmed === '.worktrees'
    })
  } catch {
    return false
  }
}

export function ensureWorktreesIgnored(primaryRoot: string): boolean {
  if (isWorktreesIgnored(primaryRoot)) return false
  const file = path.join(primaryRoot, '.gitignore')
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  const separator = existing && !existing.endsWith('\n') ? '\n' : ''
  fs.writeFileSync(file, `${existing}${separator}/.worktrees/\n`, 'utf8')
  return true
}

function lockfileFingerprint(root: string): string {
  const hash = crypto.createHash('sha256')
  let found = 0
  for (const name of LOCKFILES) {
    const file = path.join(root, name)
    try {
      const stat = fs.statSync(file)
      if (!stat.isFile()) continue
      found++
      hash.update(name)
      hash.update('\0')
      hash.update(fs.readFileSync(file))
      hash.update('\0')
    } catch {
      // Lockfile not present.
    }
  }
  return found > 0 ? hash.digest('hex').slice(0, 24) : 'none'
}

function probeReflinkSupport(poolDir: string): boolean {
  const cacheKey = canonicalDir(poolDir)
  const cached = reflinkSupportCache.get(cacheKey)
  if (cached !== undefined) return cached
  fs.mkdirSync(poolDir, { recursive: true })
  const src = path.join(poolDir, `.reflink-probe-src-${process.pid}`)
  const dst = path.join(poolDir, `.reflink-probe-dst-${process.pid}`)
  try {
    fs.writeFileSync(src, 'probe')
    fs.copyFileSync(src, dst, fs.constants.COPYFILE_FICLONE_FORCE)
    reflinkSupportCache.set(cacheKey, true)
    return true
  } catch {
    reflinkSupportCache.set(cacheKey, false)
    return false
  } finally {
    fs.rmSync(src, { force: true })
    fs.rmSync(dst, { force: true })
  }
}

function readWorktreeIncludeEntries(primaryRoot: string): string[] {
  const file = path.join(primaryRoot, '.worktreeinclude')
  try {
    const raw = fs.readFileSync(file, 'utf8')
    const entries: string[] = []
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim().replace(/^\/+/, '').replace(/\/+$/, '')
      if (!trimmed || trimmed.startsWith('#') || trimmed.includes('..') || trimmed === '.git' || trimmed.startsWith('.git/')) continue
      entries.push(trimmed)
    }
    return entries
  } catch {
    return []
  }
}

function copyFileCoW(src: string, dst: string): void {
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  try {
    fs.copyFileSync(src, dst, fs.constants.COPYFILE_FICLONE)
  } catch {
    fs.copyFileSync(src, dst)
  }
}

async function copyDirectoryReflink(src: string, dst: string): Promise<boolean> {
  if (process.platform === 'darwin') {
    try {
      await execFileAsync('cp', ['-cR', src, dst])
      return true
    } catch {
      return false
    }
  }
  if (process.platform === 'linux') {
    try {
      await execFileAsync('cp', ['-a', '--reflink=always', src, dst])
      return true
    } catch {
      return false
    }
  }
  return false
}

/** node_modules directories the primary checkout has installed for the packages this checkout tracks. */
async function installedModuleDirs(primaryRoot: string, slotPath: string): Promise<string[]> {
  const tracked = await runGitStatus(slotPath, ['ls-files', '-z', '--', ':(glob)**/package.json'])
  const packages = tracked.stdout.split('\0').filter(Boolean).map(file => path.posix.join(path.posix.dirname(file), MODULES_DIR))
  return [...new Set([MODULES_DIR, ...packages])].filter(rel => {
    try { return fs.statSync(path.join(primaryRoot, rel)).isDirectory() } catch { return false }
  })
}

/**
 * Build the slot's own `rel` (a node_modules directory) out of links to the packages installed in the primary checkout.
 * Workspace packages link to the slot's own source. Behind one link for the whole directory they would come from main,
 * so a check run in the slot would pass or fail on code that is not being landed. A real directory also matches
 * `node_modules/` ignore rules, which a symlink does not, so an agent's `git add -A` cannot commit it.
 */
function linkModules(primaryRoot: string, slotPath: string, rel: string): void {
  fs.mkdirSync(path.join(slotPath, rel), { recursive: true })
  for (const entry of fs.readdirSync(path.join(primaryRoot, rel), { withFileTypes: true })) {
    // Tool caches and package-manager state describe the primary install.
    if (entry.name.startsWith('.') && entry.name !== '.bin') continue
    const child = path.join(rel, entry.name)
    const source = path.join(primaryRoot, child)
    const target = path.join(slotPath, child)
    if (entry.isDirectory() && (entry.name === '.bin' || entry.name.startsWith('@'))) linkModules(primaryRoot, slotPath, child)
    else if (entry.isFile()) copyFileCoW(source, target)
    // Bin links are relative to this directory, so the same text reaches the slot's packages.
    else if (path.basename(rel) === '.bin') fs.symlinkSync(fs.readlinkSync(source), target)
    else {
      let real: string
      try { real = fs.realpathSync(source) } catch { continue } // Dangling in the primary checkout too.
      const local = path.relative(primaryRoot, real)
      const own = path.join(slotPath, local)
      const workspace = inside(primaryRoot, real) && !local.split(path.sep).includes(MODULES_DIR) && fs.existsSync(own)
      fs.symlinkSync(workspace ? own : real, target, process.platform === 'win32' ? 'junction' : 'dir')
    }
  }
}

async function bootstrapSlot(
  primaryRoot: string,
  slotPath: string,
  previous: PersistedSlotRecord | undefined,
  reused: boolean,
): Promise<{ depsHash: string; strategy: WorktreeBootstrapStrategy; bootstrapMs: number; linked: string[] }> {
  const started = performance.now()
  const depsHash = lockfileFingerprint(slotPath)
  const linked = new Set<string>()
  let strategy: WorktreeBootstrapStrategy = 'none'

  const isModules = (rel: string) => path.posix.basename(rel) === MODULES_DIR
  const sameDeps = reused && previous?.depsHash === depsHash
  const knownModules = sameDeps ? previous.bootstrapLinked.filter(isModules) : []
  const files: string[] = []
  const dirs = new Set(knownModules.length > 0 ? knownModules : await installedModuleDirs(primaryRoot, slotPath))
  for (const rel of new Set([...DEFAULT_ENV_FILES, ...readWorktreeIncludeEntries(primaryRoot)])) {
    const src = path.resolve(primaryRoot, rel)
    if (!inside(primaryRoot, src) || !inside(slotPath, path.resolve(slotPath, rel))) continue
    let stat: fs.Stats
    try { stat = fs.lstatSync(src) } catch { continue }
    if (stat.isFile()) files.push(rel)
    else if (stat.isDirectory()) dirs.add(rel)
  }

  const candidates = [...files, ...dirs]
  const tracked = candidates.length > 0
    ? (await runGitStatus(slotPath, ['--literal-pathspecs', 'ls-files', '-z', '--', ...candidates])).stdout.split('\0').filter(Boolean)
    : []
  const isTracked = (rel: string) => tracked.some(file => file === rel || file.startsWith(`${rel}/`))

  // 1. Copy local env files and .worktreeinclude file entries only when missing or modified.
  for (const rel of files) {
    if (isTracked(rel)) continue
    const src = path.resolve(primaryRoot, rel)
    const dst = path.resolve(slotPath, rel)
    let skipCopy = false
    if (reused) {
      try {
        const [sStat, dStat] = [fs.statSync(src), fs.statSync(dst)]
        if (sStat.size === dStat.size && sStat.mtimeMs <= dStat.mtimeMs) skipCopy = true
      } catch { /* copy needed */ }
    }
    if (!skipCopy) copyFileCoW(src, dst)
    linked.add(rel)
  }

  // 2. Directories: warm reuse -> CoW reflink -> links to installed packages, or a plain copy of a listed directory.
  const reflink = dirs.size > 0 && probeReflinkSupport(poolRootOf(primaryRoot))
  for (const rel of dirs) {
    if (isTracked(rel)) continue
    const src = path.resolve(primaryRoot, rel)
    const dst = path.resolve(slotPath, rel)
    linked.add(rel)
    // An install inside the slot replaced the shared packages with a full local copy. Share again for the next task.
    const localInstall = isModules(rel) && !reflink && !fs.existsSync(path.join(dst, SHARED_MODULES_MARKER))
    if (sameDeps && fs.existsSync(dst) && !localInstall) {
      if (strategy === 'none') strategy = 'warm-reuse'
      continue
    }
    fs.rmSync(dst, { recursive: true, force: true })
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    if (reflink && await copyDirectoryReflink(src, dst)) {
      strategy = 'reflink'
    } else if (isModules(rel)) {
      linkModules(primaryRoot, slotPath, rel)
      fs.writeFileSync(path.join(dst, SHARED_MODULES_MARKER), '')
      ensureInstallGuardBin(primaryRoot)
      if (strategy === 'none') strategy = 'symlink'
    } else {
      // A link would let the slot write into the primary checkout, and `dir/` ignore rules would not cover it.
      await fs.promises.cp(src, dst, { recursive: true, verbatimSymlinks: true })
    }
  }

  if (reused && strategy === 'none') strategy = 'warm-reuse'
  return {
    depsHash,
    strategy,
    bootstrapMs: Number((performance.now() - started).toFixed(2)),
    linked: [...linked].sort(),
  }
}

function cleanArgsForSlot(linked: string[]): string[] {
  const excludes = [...new Set([...PRESERVED_CLEAN_EXCLUDES, ...linked])]
  return ['clean', '-fd', ...excludes.flatMap(pattern => ['-e', pattern])]
}

async function listRegisteredWorktrees(primaryRoot: string): Promise<Set<string>> {
  const result = await runGitStatus(primaryRoot, ['worktree', 'list', '--porcelain'])
  const paths = new Set<string>()
  if (!result.ok) return paths
  for (const line of result.stdout.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) paths.add(canonicalDir(line.slice(9)))
  }
  return paths
}

/** Read the linked worktree's gitdir pointer in pure fs without spawning git. */
export function slotGitAdminDir(slotPath: string): string | null {
  try {
    const raw = fs.readFileSync(path.join(slotPath, '.git'), 'utf8').trim()
    if (!raw.startsWith('gitdir:')) return null
    const dir = path.resolve(slotPath, raw.slice(7).trim())
    return fs.existsSync(path.join(dir, 'HEAD')) ? dir : null
  } catch {
    return null
  }
}

/** The Git operation an agent, or a landing cut short, left half done in this slot. */
export function unfinishedOperation(slotPath: string): 'rebase' | 'merge' | 'cherry-pick' | null {
  const adminDir = slotGitAdminDir(slotPath)
  const has = (name: string) => adminDir !== null && fs.existsSync(path.join(adminDir, name))
  if (has('rebase-merge') || has('rebase-apply')) return 'rebase'
  if (has('MERGE_HEAD')) return 'merge'
  return has('CHERRY_PICK_HEAD') ? 'cherry-pick' : null
}

async function resetSlotCheckout(
  primaryRoot: string,
  slotPath: string,
  baseCommit: string,
  linked: string[],
  assumeAlreadyCleanAtBase = false,
): Promise<boolean> {
  const adminDir = slotGitAdminDir(slotPath)
  if (adminDir) {
    const unfinished = unfinishedOperation(slotPath)
    if (unfinished) await runGitStatus(slotPath, [unfinished, '--abort'])

    // Fast path: warm idle slot already sitting clean at baseCommit needs zero checkout/clean spawns.
    const currentHead = (() => {
      try { return fs.readFileSync(path.join(adminDir, 'HEAD'), 'utf8').trim() } catch { return '' }
    })()
    if (assumeAlreadyCleanAtBase && !unfinished && currentHead === baseCommit) {
      const status = await runGitStatus(slotPath, ['status', '--porcelain', '-z', '--untracked-files=normal'])
      if (status.ok) {
        const linkedSet = new Set(linked)
        const dirtyEntries = parsePorcelainStatus(status.stdout).filter(
          item => !(item.status === '??' && isUntouchedBootstrapEntry(primaryRoot, slotPath, item.file, linkedSet)),
        )
        if (dirtyEntries.length === 0) return true
      }
    }

    const checkout = await runGitStatus(slotPath, ['checkout', '--detach', '--force', baseCommit])
    if (checkout.ok) {
      await runGit(slotPath, cleanArgsForSlot(linked))
      return true
    }
  }
  // Recreate cleanly when missing or corrupted externally.
  if (fs.existsSync(slotPath)) {
    await runGitStatus(primaryRoot, ['worktree', 'remove', '--force', slotPath])
    fs.rmSync(slotPath, { recursive: true, force: true })
  }
  await runGitStatus(primaryRoot, ['worktree', 'prune'])
  fs.mkdirSync(path.dirname(slotPath), { recursive: true })
  await runGit(primaryRoot, ['worktree', 'add', '--detach', slotPath, baseCommit])
  return false
}

export function parsePorcelainStatus(raw: string): Array<{ status: string; file: string }> {
  if (!raw) return []
  const tokens = raw.split('\0').filter(Boolean)
  const items: Array<{ status: string; file: string }> = []
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i]
    if (entry.length < 4) continue
    const status = entry.slice(0, 2)
    const file = entry.slice(3)
    items.push({ status, file })
    if (!/[RC]/.test(status)) continue
    // The next token is the original path. A rename deletes it, and that half must be landed or kept with the other.
    const original = tokens[++i]
    if (original && status.includes('R')) items.push({ status: 'D ', file: original })
  }
  return items
}

/** True when `rel` is, or lies inside, something the pool copied or linked into the slot. */
export function isBootstrapPath(rel: string, linked: Iterable<string>): boolean {
  for (const entry of linked) if (rel === entry || rel.startsWith(`${entry}/`)) return true
  return false
}

function isUntouchedBootstrapEntry(primaryRoot: string, slotPath: string, rel: string, linked: Set<string>): boolean {
  const cleanRel = rel.replace(/\/$/, '')
  if (!isBootstrapPath(cleanRel, linked)) return false
  // Installed packages are never slot work, even in a repository that forgot to ignore them.
  if (cleanRel.split('/').includes(MODULES_DIR)) return true
  try {
    return fs.readFileSync(path.join(slotPath, cleanRel)).equals(fs.readFileSync(path.join(primaryRoot, cleanRel)))
  } catch {
    return false
  }
}

export async function headOf(repoDir: string): Promise<string> {
  return (await runGit(repoDir, ['rev-parse', 'HEAD'])).trim()
}

export async function changedBetween(repoDir: string, from: string, to: string): Promise<string[]> {
  return (await runGit(repoDir, ['diff', '--name-only', '--no-renames', '-z', from, to])).split('\0').filter(Boolean)
}

export async function isAncestor(repoDir: string, commit: string, of: string): Promise<boolean> {
  return (await runGitStatus(repoDir, ['merge-base', '--is-ancestor', commit, of])).ok
}

/**
 * The commit a slot's own work starts from. Usually the recorded one, but an agent that rebased onto or merged a newer
 * main must not be shown main's commits as its own, and amending main must not turn its old commit into slot work.
 */
async function slotBase(slotPath: string, recorded: string, primaryHead: string): Promise<string> {
  const shared = (await runGitStatus(slotPath, ['merge-base', 'HEAD', primaryHead])).stdout.trim()
  if (shared === recorded || !await isAncestor(slotPath, recorded, 'HEAD')) return shared || primaryHead
  return shared && await isAncestor(slotPath, recorded, shared) ? shared : recorded
}

type ChangedFiles = {
  dirty: boolean
  /** Files changed by the slot's own commits. */
  committed: string[]
  uncommitted: string[]
  /** Both of the above. */
  changedFiles: string[]
  aheadCommits: number
  headCommit: string
  /** The commit the slot's own work starts from. */
  base: string
}

export async function collectChangedFiles(
  primaryRoot: string,
  repoDir: string,
  slot?: { baseCommit: string; bootstrapLinked: string[]; primaryHead: string },
): Promise<ChangedFiles> {
  const linkedSet = new Set(slot?.bootstrapLinked)
  const head = await headOf(repoDir)
  const rawStatus = await runGit(repoDir, ['status', '--porcelain', '-z', '--untracked-files=all'])
  const uncommitted = [...new Set(parsePorcelainStatus(rawStatus)
    .filter(item => !(item.status === '??' && isUntouchedBootstrapEntry(primaryRoot, repoDir, item.file, linkedSet)))
    .map(item => item.file))].sort()

  let base = head
  let aheadCommits = 0
  let committed: string[] = []
  if (slot && slot.baseCommit !== head) {
    base = await slotBase(repoDir, slot.baseCommit, slot.primaryHead)
    aheadCommits = Number((await runGit(repoDir, ['rev-list', '--count', `${base}..HEAD`])).trim()) || 0
    if (aheadCommits > 0) committed = await changedBetween(repoDir, base, head)
  }

  return {
    dirty: uncommitted.length > 0,
    committed,
    uncommitted,
    changedFiles: [...new Set([...committed, ...uncommitted])].sort(),
    aheadCommits,
    headCommit: head,
    base,
  }
}

export async function resolveGitIdentityEnv(repoDir: string, extraEnv?: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv | undefined> {
  const name = await runGitStatus(repoDir, ['config', 'user.name'], extraEnv)
  const email = await runGitStatus(repoDir, ['config', 'user.email'], extraEnv)
  if (name.ok && name.stdout.trim() && email.ok && email.stdout.trim()) return extraEnv
  return {
    ...extraEnv,
    ...(name.ok && name.stdout.trim() ? {} : { GIT_AUTHOR_NAME: 'Mew Workspace', GIT_COMMITTER_NAME: 'Mew Workspace' }),
    ...(email.ok && email.stdout.trim() ? {} : { GIT_AUTHOR_EMAIL: 'mew@localhost', GIT_COMMITTER_EMAIL: 'mew@localhost' }),
  }
}

/** Inspect pool status, active slots, and real-time Touch-Zone overlaps (0 tokens). */
export async function inspectWorktreePool(directory: string, options: { maxSlots?: number } = {}): Promise<WorktreePoolSummary> {
  const resolved = await resolvePrimaryCheckout(directory)
  if (!resolved) {
    return {
      supported: false,
      reason: 'Not a Git repository with at least one commit',
      primaryRoot: canonicalDir(directory),
      defaultBranch: null,
      headCommit: null,
      gitignoreProtected: false,
      primaryDirtyFiles: [],
      maxSlots: options.maxSlots ?? DEFAULT_MAX_SLOTS,
      slots: [],
      overlaps: [],
    }
  }

  const { primaryRoot, defaultBranch, headCommit } = resolved
  const maxSlots = options.maxSlots ?? DEFAULT_MAX_SLOTS
  let state = readPoolState(primaryRoot, maxSlots)
  // Parked files belong to a running landing while the lock is held, and to a dead one otherwise.
  if (!repoLocks.has(primaryRoot) && Object.values(state.slots).some(record => record.parked)) {
    state = await withRepoLock(primaryRoot, () => loadPoolState(primaryRoot, maxSlots))
  }
  const registered = await listRegisteredWorktrees(primaryRoot)
  const primaryStatus = await collectChangedFiles(primaryRoot, primaryRoot)

  // Reconcile state with real disk worktrees so externally removed slots never drift.
  for (const [slotId, record] of Object.entries(state.slots)) {
    const abs = canonicalDir(record.path)
    if (!fs.existsSync(record.path) || !registered.has(abs)) {
      if (record.landingKey) throw new WorktreePoolError('Missing registered slot', 409)
      // A status read must never overwrite a concurrent reservation.
      delete state.slots[slotId]
    }
  }

  const slots: WorktreeSlotStatus[] = []
  const fileOwners = new Map<string, Set<string>>()
  const registerFiles = (owner: string, files: string[]) => {
    for (const file of files) {
      let owners = fileOwners.get(file)
      if (!owners) { owners = new Set(); fileOwners.set(file, owners) }
      owners.add(owner)
    }
  }

  if (primaryStatus.changedFiles.length > 0) {
    registerFiles(defaultBranch || 'main', primaryStatus.changedFiles)
  }

  const ordered = Object.values(state.slots).sort((a, b) => a.slotIndex - b.slotIndex)
  for (const record of ordered) {
    const info = await collectChangedFiles(primaryRoot, record.path, { ...record, primaryHead: headCommit })
    if (record.state === 'in_use' && info.changedFiles.length > 0) {
      registerFiles(record.slotId, info.changedFiles)
    }
    const job = jobFor(primaryRoot, record)
    slots.push({
      ...(record.landingKey ? { lease: record.lease } : {}),
      ...(job ? { landing: publicJob(job) } : {}),
      slotId: record.slotId,
      slotIndex: record.slotIndex,
      path: record.path,
      state: record.state,
      ownerTabId: record.ownerTabId,
      ownerAccount: record.ownerAccount,
      baseRef: record.baseRef,
      baseCommit: record.baseCommit,
      headCommit: info.headCommit,
      dirty: info.dirty,
      changedFiles: info.changedFiles,
      aheadCommits: info.aheadCommits,
      portOffset: record.slotIndex,
      bootstrapStrategy: record.bootstrapStrategy,
      bootstrapMs: record.bootstrapMs,
      bootstrapLinked: record.bootstrapLinked,
      installGuardActive: process.platform !== 'win32' && hasSharedModules(record.path),
      overlappingSlots: [],
      acquiredAt: record.acquiredAt,
      autoLand: true,
      ...(record.blocked ? { blocked: record.blocked } : {}),
    })
  }

  const overlaps: WorktreeTouchOverlap[] = []
  for (const [file, owners] of fileOwners.entries()) {
    if (owners.size > 1) {
      overlaps.push({ file, slots: [...owners].sort() })
    }
  }
  overlaps.sort((a, b) => a.file.localeCompare(b.file))

  // Attach per-slot overlap hints.
  for (const slot of slots) {
    if (slot.state !== 'in_use') continue
    const peers = new Map<string, string[]>()
    for (const overlap of overlaps) {
      if (!overlap.slots.includes(slot.slotId)) continue
      for (const other of overlap.slots) {
        if (other === slot.slotId) continue
        const list = peers.get(other) ?? []
        list.push(overlap.file)
        peers.set(other, list)
      }
    }
    slot.overlappingSlots = [...peers.entries()].map(([slotId, files]): WorktreeSlotOverlap => ({ slotId, files }))
  }

  return {
    supported: true,
    ...(landingPolicy(primaryRoot) ? { verifiedLanding: true } : {}),
    primaryRoot,
    defaultBranch,
    headCommit,
    gitignoreProtected: isWorktreesIgnored(primaryRoot),
    primaryDirtyFiles: primaryStatus.changedFiles,
    maxSlots: state.maxSlots,
    slots,
    overlaps,
  }
}

function freeBytes(directory: string): number {
  try {
    const { bavail, bsize } = fs.statfsSync(directory)
    return bavail * bsize
  } catch { return Number.POSITIVE_INFINITY } // Unknown file system: let the checkout itself report a full disk.
}

/** Refuse before the checkout starts, because a full disk would also break the primary checkout and running agents. */
async function requireSlotSpace(primaryRoot: string, commit: string, reserve = SLOT_RESERVE_BYTES): Promise<void> {
  const free = freeBytes(primaryRoot)
  // ponytail: tracked files only. Count copied `.worktreeinclude` directories too if projects list large ones.
  const tree = free === Number.POSITIVE_INFINITY ? '' : await runGit(primaryRoot, ['ls-tree', '-r', '-l', commit])
  const size = tree.split('\n').reduce((total, line) => total + (Number(line.split('\t')[0].trim().split(/\s+/)[3]) || 0), 0)
  if (free < size + reserve) throw new WorktreePoolError('격리 슬롯을 만들 디스크 공간이 부족합니다', 507, 'no_space')
}

/** Pre-warm N idle slots so future isolated sessions acquire in tens of milliseconds. */
export async function warmWorktreePool(
  directory: string,
  options: { count?: number; maxSlots?: number; ensureGitignore?: boolean } = {},
): Promise<{ slots: WorktreeSlotStatus[]; created: number; durationMs: number }> {
  const started = performance.now()
  const resolved = await resolvePrimaryCheckout(directory)
  if (!resolved) throw new WorktreePoolError('Git 저장소에 커밋이 있어야 워크트리 풀을 사용할 수 있습니다')
  const { primaryRoot, defaultBranch, headCommit } = resolved

  return withRepoLock(primaryRoot, async () => {
    if (!isWorktreesIgnored(primaryRoot)) {
      if (options.ensureGitignore) ensureWorktreesIgnored(primaryRoot)
      else throw new WorktreePoolError('기본 체크아웃의 .gitignore에 /.worktrees/ 규칙이 필요합니다', 409)
    }

    const state = await loadPoolState(primaryRoot, options.maxSlots ?? DEFAULT_MAX_SLOTS)
    const targetCount = Math.min(Math.max(1, options.count ?? 1), MAX_WARM_SLOTS, state.maxSlots)
    const registered = await listRegisteredWorktrees(primaryRoot)

    let idleCount = 0
    for (const record of Object.values(state.slots)) {
      if (record.state === 'idle' && fs.existsSync(record.path) && registered.has(canonicalDir(record.path))) {
        idleCount++
      }
    }

    let created = 0
    while (idleCount < targetCount && Object.keys(state.slots).length < state.maxSlots) {
      let nextIndex = 1
      while (state.slots[`slot-${nextIndex}`]) nextIndex++
      const slotId = `slot-${nextIndex}`
      const slotPath = slotPathOf(primaryRoot, nextIndex)
      await requireSlotSpace(primaryRoot, headCommit)
      const reused = await resetSlotCheckout(primaryRoot, slotPath, headCommit, [])
      const boot = await bootstrapSlot(primaryRoot, slotPath, undefined, reused)
      state.slots[slotId] = {
        slotId,
        slotIndex: nextIndex,
        path: slotPath,
        state: 'idle',
        baseRef: defaultBranch || 'HEAD',
        baseCommit: headCommit,
        depsHash: boot.depsHash,
        bootstrapStrategy: boot.strategy,
        bootstrapMs: boot.bootstrapMs,
        bootstrapLinked: boot.linked,
        idleSince: Date.now(),
      }
      idleCount++
      created++
    }

    writePoolState(primaryRoot, state)
    const summary = await inspectWorktreePool(primaryRoot, { maxSlots: state.maxSlots })
    return { slots: summary.slots, created, durationMs: Number((performance.now() - started).toFixed(2)) }
  })
}

/** Only an idle primary checkout may satisfy a lazy request without a slot. */
export async function acquireWorktreeSlot(
  directory: string,
  request: WorktreeAcquireRequest = {},
  context: { account?: string; maxSlots?: number; minFreeBytes?: number; ownerKind?: 'team' | 'tab' | 'schedule'; teamRun?: string } = {},
): Promise<WorktreeAcquireResult> {
  const started = performance.now()
  const resolved = await resolvePrimaryCheckout(directory)
  if (!resolved) {
    if (request.mode === 'isolated') throw new WorktreePoolError('Git 저장소에 커밋이 있어야 격리 슬롯을 만들 수 있습니다')
    return { isolated: false, reason: 'main_available', cwd: canonicalDir(directory), durationMs: Number((performance.now() - started).toFixed(2)) }
  }

  const { primaryRoot } = resolved
  const verified = !!landingPolicy(primaryRoot)
  const mode = verified ? 'isolated' : request.mode ?? 'lazy'

  if (mode === 'lazy' && !request.mainBusy) {
    return { isolated: false, reason: 'main_available', cwd: primaryRoot, durationMs: performance.now() - started }
  }

  const reason: WorktreeAcquireResult['reason'] = mode === 'isolated' ? 'requested' : 'main_busy'

  return withRepoLock(primaryRoot, async () => {
    if (!isWorktreesIgnored(primaryRoot)) {
      if (!verified && request.ensureGitignore) ensureWorktreesIgnored(primaryRoot)
      else throw new WorktreePoolError('기본 체크아웃의 .gitignore에 /.worktrees/ 규칙이 필요합니다', 409, 'setup')
    }

    if (verified && (!request.tabId || !context.account || !mayVerify(context.account) || request.baseRef)) throw new WorktreePoolError('Verified work requires a tab and account on the current branch', 409)
    const fresh = await resolvePrimaryCheckout(primaryRoot)
    if (!fresh || fresh.primaryRoot !== primaryRoot) throw new WorktreePoolError('Primary checkout changed', 409)
    const { defaultBranch, headCommit } = fresh
    if (verified && !defaultBranch) throw new WorktreePoolError('Verified work requires a branch', 409)
    const baseCommit = request.baseRef
      ? (await runGit(primaryRoot, ['rev-parse', '--verify', `${request.baseRef}^{commit}`])).trim()
      : headCommit
    const baseRef = request.baseRef || defaultBranch || 'HEAD'

    const state = await loadPoolState(primaryRoot, context.maxSlots ?? DEFAULT_MAX_SLOTS)

    // A retried reservation can arrive after the first response was lost.
    if (verified || (request.tabId && context.account && !request.baseRef && (context.ownerKind ?? 'tab') === 'tab')) {
      const existing = Object.values(state.slots).find(item => item.state === 'in_use' && item.ownerTabId === request.tabId && item.ownerAccount === context.account)
      if (existing) {
        if (existing.closed || existing.ownerKind !== (context.ownerKind ?? 'tab')
          || (verified ? existing.journalOwner !== journalOwner || !existing.landingKey : !!existing.landingKey)) {
          throw new WorktreePoolError('Previous slot still in use', 409)
        }
        const slot = (await inspectWorktreePool(primaryRoot)).slots.find(item => item.slotId === existing.slotId)
        if (!slot) throw new WorktreePoolError('Slot needs recovery', 409)
        return { isolated: true, reason, cwd: slot.path, slot, durationMs: performance.now() - started }
      }
    }
    // Reconcile vanished slots via fast fs check before picking an idle slot.
    for (const [slotId, record] of Object.entries(state.slots)) {
      if (!slotGitAdminDir(record.path)) {
        if (record.landingKey) throw new WorktreePoolError('Missing leased slot', 409)
        delete state.slots[slotId]
      }
    }

    // Prefer the lowest-index idle warm slot.
    const idleSlot = Object.values(state.slots)
      .filter(record => record.state === 'idle')
      .sort((a, b) => a.slotIndex - b.slotIndex)[0]

    let record: PersistedSlotRecord
    if (idleSlot) {
      const reused = await resetSlotCheckout(primaryRoot, idleSlot.path, baseCommit, idleSlot.bootstrapLinked, true)
      const boot = await bootstrapSlot(primaryRoot, idleSlot.path, idleSlot, reused)
      record = {
        ...idleSlot,
        state: 'in_use',
        ownerTabId: request.tabId,
        ownerAccount: context.account,
        baseRef,
        baseCommit,
        depsHash: boot.depsHash,
        bootstrapStrategy: boot.strategy,
        bootstrapMs: boot.bootstrapMs,
        bootstrapLinked: boot.linked,
        acquiredAt: Date.now(),
        idleSince: undefined,
      }
      state.slots[record.slotId] = record
    } else {
      const usedIndices = new Set(Object.values(state.slots).map(item => item.slotIndex))
      if (usedIndices.size >= state.maxSlots) {
        throw new WorktreePoolError(`활성 격리 슬롯 한도(${state.maxSlots}개)에 도달했습니다. 완료된 슬롯을 반영하거나 초기화하세요.`, 409, 'pool_full')
      }
      let slotIndex = 1
      while (usedIndices.has(slotIndex)) slotIndex++
      const slotId = `slot-${slotIndex}`
      const slotPath = slotPathOf(primaryRoot, slotIndex)
      await requireSlotSpace(primaryRoot, baseCommit, context.minFreeBytes)
      const reused = await resetSlotCheckout(primaryRoot, slotPath, baseCommit, [], false)
      const boot = await bootstrapSlot(primaryRoot, slotPath, undefined, reused)
      record = {
        slotId,
        slotIndex,
        path: slotPath,
        state: 'in_use',
        ownerTabId: request.tabId,
        ownerAccount: context.account,
        baseRef,
        baseCommit,
        depsHash: boot.depsHash,
        bootstrapStrategy: boot.strategy,
        bootstrapMs: boot.bootstrapMs,
        bootstrapLinked: boot.linked,
        acquiredAt: Date.now(),
      }
      state.slots[slotId] = record
    }

    record.ownerKind = context.ownerKind ?? 'tab'
    record.lease = crypto.randomUUID()
    record.journalOwner = verified ? journalOwner : undefined
    delete record.closed
    record.landingKey = verified ? context.teamRun ?? record.lease : undefined
    writePoolState(primaryRoot, state)
    const slot: WorktreeSlotStatus = {
      ...(verified ? { lease: record.lease } : {}),
      slotId: record.slotId,
      slotIndex: record.slotIndex,
      path: record.path,
      state: record.state,
      ownerTabId: record.ownerTabId,
      ownerAccount: record.ownerAccount,
      baseRef: record.baseRef,
      baseCommit: record.baseCommit,
      headCommit: record.baseCommit,
      dirty: false,
      changedFiles: [],
      aheadCommits: 0,
      portOffset: record.slotIndex,
      bootstrapStrategy: record.bootstrapStrategy,
      bootstrapMs: record.bootstrapMs,
      bootstrapLinked: record.bootstrapLinked,
      installGuardActive: process.platform !== 'win32' && hasSharedModules(record.path),
      overlappingSlots: [],
      acquiredAt: record.acquiredAt,
    }
    return {
      isolated: true,
      reason,
      cwd: slot.path,
      slot,
      durationMs: Number((performance.now() - started).toFixed(2)),
    }
  })
}

/** Return a slot to the warm idle pool. Refuses to discard dirty/ahead work unless `force: true`. */
export async function releaseWorktreeSlot(
  directory: string,
  slotId: string,
  options: { force?: boolean; remove?: boolean; account?: string; expectedLease?: string; closedOnly?: boolean } = {},
): Promise<{ released: boolean; removed: boolean; durationMs: number }> {
  const started = performance.now()
  if (!SLOT_ID_PATTERN.test(slotId)) throw new WorktreePoolError('올바르지 않은 슬롯 ID입니다')
  const resolved = await resolvePrimaryCheckout(directory)
  if (!resolved) throw new WorktreePoolError('Git 저장소가 아닙니다')
  const { primaryRoot, defaultBranch, headCommit } = resolved

  return withRepoLock(primaryRoot, async () => {
    const state = await loadPoolState(primaryRoot)
    const record = state.slots[slotId]
    if (!record) return { released: false, removed: false, durationMs: Number((performance.now() - started).toFixed(2)) }

    if (options.expectedLease && record.lease !== options.expectedLease || options.closedOnly && !record.closed) {
      throw new WorktreePoolError('Stale worktree lease', 409)
    }
    const job = jobFor(primaryRoot, record)
    const allowAttention = options.force === true && !!options.expectedLease && !options.closedOnly
    if (record.landingKey && (!options.expectedLease || options.account !== undefined && (record.ownerAccount !== options.account || !mayVerify(options.account))
      || isTeamSlot(record) && job?.phase !== 'integrated' && job?.phase !== 'interrupted' && !(allowAttention && job?.phase === 'attention' && !job.publication))) {
      throw new WorktreePoolError('Protected worktree', 409)
    }
    assertFree(primaryRoot, record, { allowAttention })
    if (fs.existsSync(record.path)) {
      const info = await collectChangedFiles(primaryRoot, record.path, { ...record, primaryHead: headCommit })
      if (!options.force && (info.dirty || info.aheadCommits > 0)) {
        throw new WorktreePoolError(
          `슬롯 ${slotId}에 아직 반영하지 않은 변경(${info.changedFiles.length}개 파일, ${info.aheadCommits}개 커밋)이 있습니다. 반영하거나 강제 초기화를 선택하세요.`,
          409,
        )
      }
    }

    if (job && !job.publication) {
      const shared = Object.values(state.slots).some(other => other.slotId !== slotId && other.state === 'in_use' && other.landingKey === record.landingKey)
      const suffixes = shared ? [slotId] : ['tip', 'repair', slotId, ...job.sources.map(source => source.slot)]
      for (const suffix of new Set(suffixes)) {
        await runGitStatus(primaryRoot, ['update-ref', '-d', `refs/mew/landing/${job.id}/${suffix}`])
      }
    }
    if (options.remove) {
      await runGitStatus(primaryRoot, ['worktree', 'remove', '--force', record.path])
      fs.rmSync(record.path, { recursive: true, force: true })
      await runGitStatus(primaryRoot, ['worktree', 'prune'])
      delete state.slots[slotId]
      writePoolState(primaryRoot, state)
      return { released: true, removed: true, durationMs: Number((performance.now() - started).toFixed(2)) }
    }

    const reused = await resetSlotCheckout(primaryRoot, record.path, headCommit, record.bootstrapLinked)
    const boot = await bootstrapSlot(primaryRoot, record.path, record, reused)
    state.slots[slotId] = {
      ...record,
      state: 'idle',
      ownerTabId: undefined,
      ownerAccount: undefined,
      lease: undefined,
      landingKey: undefined,
      journalOwner: undefined,
      closed: undefined,
      ownerKind: undefined,
      blocked: undefined,
      repairs: undefined,
      incoming: undefined,
      acquiredAt: undefined,
      idleSince: Date.now(),
      baseRef: defaultBranch || 'HEAD',
      baseCommit: headCommit,
      depsHash: boot.depsHash,
      bootstrapStrategy: boot.strategy,
      bootstrapMs: boot.bootstrapMs,
      bootstrapLinked: boot.linked,
    }
    writePoolState(primaryRoot, state)
    await pruneIdleRecordsLocked(primaryRoot, state, DEFAULT_KEEP_WARM_SLOTS, DEFAULT_IDLE_PRUNE_MS)
    return { released: true, removed: false, durationMs: Number((performance.now() - started).toFixed(2)) }
  })
}

async function pruneIdleRecordsLocked(
  primaryRoot: string,
  state: PersistedPoolState,
  keepWarm: number,
  maxIdleMs: number,
): Promise<{ pruned: string[]; keptWarm: number }> {
  const now = Date.now()
  const idleRecords = Object.values(state.slots)
    .filter(record => record.state === 'idle')
    .sort((a, b) => a.slotIndex - b.slotIndex)

  const pruned: string[] = []
  let keptWarm = 0
  for (const record of idleRecords) {
    if (keptWarm < keepWarm) {
      keptWarm++
      continue
    }
    const idleFor = now - (record.idleSince ?? 0)
    if (idleFor < maxIdleMs) {
      keptWarm++
      continue
    }
    await runGitStatus(primaryRoot, ['worktree', 'remove', '--force', record.path])
    fs.rmSync(record.path, { recursive: true, force: true })
    delete state.slots[record.slotId]
    pruned.push(record.slotId)
  }

  if (pruned.length > 0) {
    await runGitStatus(primaryRoot, ['worktree', 'prune'])
    writePoolState(primaryRoot, state)
  }
  return { pruned, keptWarm }
}

/** Remove excess idle slots beyond `keepWarm` that have been unused for at least `maxIdleMs`. */
export async function pruneIdleWorktreeSlots(
  directory: string,
  options: { keepWarm?: number; maxIdleMs?: number } = {},
): Promise<WorktreePruneResult> {
  const started = performance.now()
  const resolved = await resolvePrimaryCheckout(directory)
  if (!resolved) return { pruned: [], keptWarm: 0, durationMs: Number((performance.now() - started).toFixed(2)) }
  const keepWarm = Math.max(0, Math.floor(options.keepWarm ?? DEFAULT_KEEP_WARM_SLOTS))
  const maxIdleMs = Math.max(0, Math.floor(options.maxIdleMs ?? DEFAULT_IDLE_PRUNE_MS))
  return withRepoLock(resolved.primaryRoot, async () => {
    const state = readPoolState(resolved.primaryRoot)
    const { pruned, keptWarm: kept } = await pruneIdleRecordsLocked(resolved.primaryRoot, state, keepWarm, maxIdleMs)
    return { pruned, keptWarm: kept, durationMs: Number((performance.now() - started).toFixed(2)) }
  })
}

/** Periodic cleanup. Slots in use are never touched; a nearly full disk only shortens how long unused ones are kept. */
export async function pruneUnusedSlots(primaryRoot: string, free = freeBytes(primaryRoot)): Promise<string[]> {
  if (!Object.values(readPoolState(primaryRoot).slots).some(slot => slot.state === 'idle')) return []
  return (await pruneIdleWorktreeSlots(primaryRoot, free < LOW_DISK_BYTES ? { keepWarm: 0, maxIdleMs: LOW_DISK_IDLE_MS } : {})).pruned
}

/** Older team runs only stored a synthetic owner ID. They have no interactive tab to consult. */
export function isTeamSlot(record: PersistedSlotRecord): boolean {
  return record.state === 'in_use' && (record.ownerKind === 'team'
    || (!record.ownerKind && record.ownerTabId?.startsWith('team-run-') === true))
}

/** Give a slot back to a session that was closed and reopened, unless another open session took it meanwhile. */
export async function adoptWorktreeSlot(directory: string, slotId: string, tabId: string, account: string, isOpen: (tabId: string) => boolean): Promise<boolean> {
  const resolved = await resolvePrimaryCheckout(directory)
  if (!resolved) return false
  return withRepoLock(resolved.primaryRoot, async () => {
    const state = await loadPoolState(resolved.primaryRoot)
    const record = state.slots[slotId]
    if (!record || !slotGitAdminDir(record.path) || isTeamSlot(record)) return false
    if (record.ownerTabId === tabId && !record.closed) return false
    if (record.landingKey && (!mayVerify(account) || !landingPolicy(resolved.primaryRoot))) return false
    if (record.state === 'in_use' && (record.ownerAccount !== account || record.ownerTabId && isOpen(record.ownerTabId))) return false
    if (record.closed && record.landingKey) {
      // This is the same checkout. Rejoin the existing receipt without transferring a running writer.
      if (jobFor(resolved.primaryRoot, record)?.phase === 'writing') return false
      state.slots[slotId] = { ...record, closed: false, ownerTabId: tabId }
      writePoolState(resolved.primaryRoot, state)
      return true
    }
    assertFree(resolved.primaryRoot, record)
    const lease = crypto.randomUUID()
    state.slots[slotId] = { ...record, lease, journalOwner: landingPolicy(resolved.primaryRoot) ? journalOwner : undefined, landingKey: landingPolicy(resolved.primaryRoot) ? lease : undefined, state: 'in_use', ownerKind: 'tab', ownerTabId: tabId, ownerAccount: account, acquiredAt: Date.now(), idleSince: undefined }
    writePoolState(resolved.primaryRoot, state)
    return true
  })
}

/** Auto-recycle clean slots owned by closed tabs without risking dirty or unmerged work. */
export async function recycleCleanSlotForTab(directory: string, tabId: string): Promise<boolean> {
  const resolved = await resolvePrimaryCheckout(directory)
  if (!resolved) return false
  const state = readPoolState(resolved.primaryRoot)
  const owned = Object.values(state.slots).find(slot => slot.state === 'in_use' && slot.ownerTabId === tabId)
  if (!owned || isTeamSlot(owned)) return false
  try {
    await releaseWorktreeSlot(resolved.primaryRoot, owned.slotId, { force: false })
    return true
  } catch {
    // Keep dirty/ahead slots intact so the user never loses unmerged changes.
    return false
  }
}

const RISKY_FILE_PATTERNS: Array<{ test: RegExp; reason: string }> = [
  { test: /(^|\/)(tmp|temp|__pycache__)\//i, reason: 'temporary directory' },
  { test: /(^|\/)\.tmp[-_]/i, reason: 'temporary file' },
  { test: /\.(log|tmp|bak|orig|swp|swo|pyc)$/i, reason: 'temporary/log artifact' },
  { test: /(^|\/)\.DS_Store$/, reason: 'OS metadata' },
  { test: /(^|\/)(npm-debug|yarn-debug|yarn-error)\.log/i, reason: 'package manager log' },
]

/** Classify untracked temporary/debug artifacts so UI defaults them to unchecked before landing. */
export function classifyRiskySlotFile(filePath: string): string | null {
  const normalized = filePath.replaceAll('\\', '/')
  for (const rule of RISKY_FILE_PATTERNS) {
    if (rule.test.test(normalized)) return rule.reason
  }
  return null
}

/** Read combined diff (commits ahead of base + working tree + untracked files) for a slot. */
export async function readWorktreeSlotDiff(directory: string, slotId: string): Promise<WorktreeSlotDiff> {
  if (!SLOT_ID_PATTERN.test(slotId)) throw new WorktreePoolError('올바르지 않은 슬롯 ID입니다')
  const resolved = await resolvePrimaryCheckout(directory)
  if (!resolved) throw new WorktreePoolError('Git 저장소가 아닙니다')
  const state = readPoolState(resolved.primaryRoot)
  const record = state.slots[slotId]
  if (!record || !fs.existsSync(record.path)) throw new WorktreePoolError(`슬롯을 찾을 수 없습니다: ${slotId}`, 404)

  const info = await collectChangedFiles(resolved.primaryRoot, record.path, { ...record, primaryHead: resolved.headCommit })
  const numstatRaw = await runGit(record.path, ['diff', '--numstat', '--no-renames', info.base])
  const stats = new Map<string, { additions: number; deletions: number }>()
  for (const line of numstatRaw.split(/\r?\n/).filter(Boolean)) {
    const [add, del, filePath] = line.split('\t')
    if (!filePath) continue
    stats.set(filePath, { additions: Number(add) || 0, deletions: Number(del) || 0 })
  }

  const rawStatus = await runGit(record.path, ['status', '--porcelain', '-z', '--untracked-files=all'])
  const statusMap = new Map<string, string>()
  const untracked: string[] = []
  const linkedSet = new Set(record.bootstrapLinked)
  for (const item of parsePorcelainStatus(rawStatus)) {
    if (item.status === '??') {
      if (isUntouchedBootstrapEntry(resolved.primaryRoot, record.path, item.file, linkedSet)) continue
      untracked.push(item.file)
    }
    statusMap.set(item.file, item.status.trim() || 'M')
  }

  let diffText = await runGit(record.path, ['diff', info.base])
  for (const rel of untracked) {
    const full = path.resolve(record.path, rel)
    try {
      const content = fs.readFileSync(full, 'utf8')
      const lines = content.split(/\r?\n/)
      stats.set(rel, { additions: lines.length, deletions: 0 })
      const body = lines.map(line => `+${line}`).join('\n')
      diffText += `\ndiff --git a/${rel} b/${rel}\nnew file mode 100644\n--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1,${lines.length} @@\n${body}\n`
    } catch {
      stats.set(rel, { additions: 0, deletions: 0 })
    }
  }

  const untrackedSet = new Set(untracked)
  const uncommitted = new Set(info.uncommitted)
  const files: WorktreeSlotDiffFile[] = info.changedFiles.map(filePath => {
    const entry = stats.get(filePath) ?? { additions: 0, deletions: 0 }
    const riskReason = untrackedSet.has(filePath) ? classifyRiskySlotFile(filePath) : null
    return {
      path: filePath,
      status: statusMap.get(filePath) ?? 'M',
      additions: entry.additions,
      deletions: entry.deletions,
      ...(uncommitted.has(filePath) ? {} : { committed: true }),
      ...(riskReason ? { risky: true, riskReason } : {}),
    }
  })

  const truncated = diffText.length > MAX_DIFF_CHARS
  return {
    slotId,
    baseCommit: info.base,
    headCommit: info.headCommit,
    files,
    diff: truncated ? `${diffText.slice(0, MAX_DIFF_CHARS)}\n… (diff truncated)` : diffText,
    truncated,
  }
}

/** Commit exactly `files`. Whatever else the agent had staged must not ride along. */
async function commitSlotFiles(slotPath: string, files: string[], message: string, env?: NodeJS.ProcessEnv): Promise<string> {
  await runGit(slotPath, ['reset', '--quiet'])
  await runGit(slotPath, ['--literal-pathspecs', 'add', '--', ...files])
  await runGit(slotPath, ['commit', '-m', message], env)
  return headOf(slotPath)
}

/** Record the index as a commit on `parent`, without hooks or signing: this one never leaves the slot. */
async function parkIndex(slotPath: string, parent: string, env?: NodeJS.ProcessEnv): Promise<string> {
  const tree = (await runGit(slotPath, ['write-tree'])).trim()
  return (await runGit(slotPath, ['commit-tree', tree, '-p', parent, '-m', 'Unselected slot changes'], env)).trim()
}

function refuseBootstrapCopies(files: string[], linked: string[]): void {
  const copies = files.filter(file => isBootstrapPath(file, linked))
  if (copies.length > 0) {
    throw new WorktreePoolError(`슬롯을 준비할 때 복사한 로컬 파일은 반영할 수 없습니다. 선택이나 커밋에서 빼세요: ${copies.join(', ')}`, 409)
  }
}

async function runVerificationGate(slotPath: string, command: string): Promise<WorktreeVerificationOutcome> {
  const started = performance.now()
  const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh'
  const shellArgs = process.platform === 'win32' ? ['/d', '/s', '/c', command] : ['-lc', command]
  const env = { ...process.env, ...slotRuntimeEnvForCwd(slotPath) }
  try {
    const { stdout, stderr } = await execFileAsync(shell, shellArgs, {
      cwd: slotPath,
      env,
      timeout: 120_000,
      maxBuffer: 16 * 1024 * 1024,
      encoding: 'utf8',
    })
    const combined = `${stdout}${stderr}`.trim()
    return {
      command,
      ok: true,
      durationMs: Number((performance.now() - started).toFixed(2)),
      outputTail: combined.slice(-MAX_OUTPUT_TAIL_CHARS),
    }
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string }
    const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`.trim()
    return {
      command,
      ok: false,
      durationMs: Number((performance.now() - started).toFixed(2)),
      outputTail: combined.slice(-MAX_OUTPUT_TAIL_CHARS),
    }
  }
}

function buildConflictRepairPrompt(slotId: string, baseRef: string, files: string[], snippet: string): string {
  return [
    `Local merge train for ${slotId} onto ${baseRef} stopped on conflicts in ${files.length} file(s):`,
    ...files.map(file => `- ${file}`),
    '',
    'Resolve only these conflicts against current main without changing unrelated files:',
    '```diff',
    snippet.slice(0, MAX_CONFLICT_SNIPPET_CHARS),
    '```',
  ].join('\n')
}

function buildVerificationRepairPrompt(slotId: string, command: string, outputTail: string): string {
  return [
    `Verification failed for ${slotId} before landing on main (\`${command}\`).`,
    'Fix the failure inside this slot based only on the error tail below:',
    '```text',
    outputTail.slice(-MAX_OUTPUT_TAIL_CHARS),
    '```',
  ].join('\n')
}

/**
 * Zero-token Local Merge Train:
 * 1) Guard the primary checkout against overlapping uncommitted edits
 * 2) Commit the selected slot changes and park the unselected ones, so nothing below sees them
 * 3) Rebase onto the latest primary HEAD
 * 4) Optionally run a check on exactly the commit that would land, BEFORE touching the primary checkout
 * 5) Fast-forward the primary checkout and recycle the slot, or give the unselected changes back to it
 *
 * A landing that stops at any step leaves the primary checkout alone and every slot change in place.
 */
export async function integrateWorktreeSlot(
  directory: string,
  request: WorktreeIntegrateRequest,
  options: { account?: string; gitEnv?: NodeJS.ProcessEnv; onIntegrated?: () => void } = {},
): Promise<WorktreeIntegrateResult> {
  const started = performance.now()
  const elapsed = () => Number((performance.now() - started).toFixed(2))
  if (!SLOT_ID_PATTERN.test(request.slotId)) throw new WorktreePoolError('올바르지 않은 슬롯 ID입니다')
  const resolved = await resolvePrimaryCheckout(directory)
  if (!resolved) throw new WorktreePoolError('Git 저장소가 아닙니다')
  const { primaryRoot, defaultBranch } = resolved
  if (landingPolicy(primaryRoot)) {
    const { integrateVerified } = await import('./verified-landing.ts')
    const result = await integrateVerified(primaryRoot, request, options.account)
    if (result.ok) options.onIntegrated?.()
    return result
  }

  return withRepoLock(primaryRoot, async () => {
    const state = await loadPoolState(primaryRoot)
    const record = state.slots[request.slotId]
    if (record?.landingKey) throw new WorktreePoolError('Verified landing policy required', 409)
    if (!record || !fs.existsSync(record.path)) {
      throw new WorktreePoolError(`슬롯을 찾을 수 없습니다: ${request.slotId}`, 404)
    }
    const slotPath = record.path
    const saveSlot = (patch: Partial<PersistedSlotRecord>) => {
      state.slots[request.slotId] = { ...record, ...patch }
      writePoolState(primaryRoot, state)
    }
    const unfinished = unfinishedOperation(slotPath)
    if (unfinished) throw new WorktreePoolError(`슬롯 ${request.slotId}에서 진행 중인 ${unfinished}를 먼저 마치거나 취소하세요`, 409)

    // Read again under the lock: another landing may have moved the primary checkout while this one waited.
    const primaryHead = await headOf(primaryRoot)
    const info = await collectChangedFiles(primaryRoot, slotPath, { ...record, primaryHead })
    if (!info.dirty && info.aheadCommits === 0) {
      throw new WorktreePoolError(`슬롯 ${request.slotId}에 반영할 변경사항이 없습니다`, 400)
    }
    if (info.dirty && request.stageUncommitted === false) {
      throw new WorktreePoolError('커밋되지 않은 변경이 있습니다. 먼저 커밋하거나 자동 스테이징을 허용하세요.', 409)
    }
    const wanted = request.files ? new Set(request.files) : null
    const selected = info.uncommitted.filter(file => !wanted || wanted.has(file))
    const unselected = info.uncommitted.filter(file => wanted && !wanted.has(file))
    if (selected.length === 0 && info.aheadCommits === 0) {
      throw new WorktreePoolError('선택한 반영 대상 파일이 없습니다', 400)
    }
    const landing = new Set([...info.committed, ...selected])
    refuseBootstrapCopies([...landing], record.bootstrapLinked)

    // Protect uncommitted edits on primary checkout.
    const primaryOverlap = (await collectChangedFiles(primaryRoot, primaryRoot)).uncommitted.filter(file => landing.has(file))
    if (primaryOverlap.length > 0) {
      throw new WorktreePoolError(
        `기본 체크아웃에서 같은 파일을 수정 중이라 반영할 수 없습니다: ${primaryOverlap.join(', ')}`,
        409,
      )
    }

    const strategy: 'fast-forward' | 'squash' = request.squash ? 'squash' : 'fast-forward'
    const env = await resolveGitIdentityEnv(slotPath, options.gitEnv)
    const message = (request.message ?? '').trim() || `Apply isolated work from ${request.slotId}`
    const original = info.headCommit
    let land = selected.length > 0 ? await commitSlotFiles(slotPath, selected, message, env) : original
    // The commit whose tree the slot has to show again when this ends.
    let files = land
    if (unselected.length > 0) {
      // ponytail: unselected files round-trip through loose Git objects; move them aside instead if huge artifacts are common.
      try {
        await runGit(slotPath, ['--literal-pathspecs', 'add', '--', ...unselected])
        files = await parkIndex(slotPath, land, env)
        await runGit(slotPath, ['checkout', '--quiet', '--detach', files])
        saveSlot({ parked: { files, head: original } })
        // Not forced, so Git refuses when a file changed after it was parked.
        await runGit(slotPath, ['checkout', '--quiet', '--detach', land])
      } catch (error) {
        await runGit(slotPath, ['reset', '--quiet', original])
        saveSlot({})
        throw error
      }
    }

    let back: ParkedSlot = { files, head: original }
    let verified: WorktreeVerificationOutcome | undefined
    let mergedCommit: string | undefined
    const stopped = (conflict: WorktreeIntegrateConflict): WorktreeIntegrateResult =>
      ({ ok: false, strategy, verified, conflict, released: false, durationMs: elapsed() })
    const conflictOf = async (failure: { stderr: string }): Promise<WorktreeIntegrateConflict> => {
      const conflicted = (await runGitStatus(slotPath, ['diff', '--name-only', '--diff-filter=U', '-z'])).stdout.split('\0').filter(Boolean)
      const snippet = (await runGitStatus(slotPath, ['diff'])).stdout.slice(0, MAX_CONFLICT_SNIPPET_CHARS)
      return {
        files: conflicted,
        summary: failure.stderr.trim() || 'Rebase conflict detected against current primary HEAD',
        repairPrompt: buildConflictRepairPrompt(request.slotId, defaultBranch || 'main', conflicted, snippet || failure.stderr),
      }
    }

    try {
      // Skipped when the slot already contains the primary HEAD, which keeps an agent's own merge of main and its resolution.
      if (!await isAncestor(slotPath, primaryHead, land)) {
        const rebase = await runGitStatus(slotPath, ['rebase', '--onto', primaryHead, info.base], env)
        if (!rebase.ok) return stopped(await conflictOf(rebase))
        const rebased = await headOf(slotPath)
        if (files === land) {
          files = rebased
        } else {
          const pick = await runGitStatus(slotPath, ['cherry-pick', '--no-commit', files], env)
          if (!pick.ok) return stopped(await conflictOf(pick))
          files = await parkIndex(slotPath, rebased, env)
          await runGit(slotPath, ['checkout', '--quiet', '--detach', '--force', rebased])
        }
        land = rebased
        // A failed check has to be fixed against the main it failed on, so the slot stays on the new base from here.
        back = { files, head: land }
      }

      let target = land
      if (strategy === 'squash' && land !== primaryHead) {
        // Squash here, not in the primary checkout, whose index may hold work the user has staged.
        await runGit(slotPath, ['reset', '--soft', primaryHead])
        await runGit(slotPath, ['commit', '-m', message], env)
        target = await headOf(slotPath)
      }

      const verifyCommand = request.verifyCommand?.trim()
      if (verifyCommand) {
        verified = await runVerificationGate(slotPath, verifyCommand)
        if (!verified.ok) {
          return stopped({
            files: [],
            summary: `Verification command failed: ${verifyCommand}`,
            repairPrompt: buildVerificationRepairPrompt(request.slotId, verifyCommand, verified.outputTail),
          })
        }
      }

      const merge = await runGitStatus(primaryRoot, ['merge', '--ff-only', target])
      if (!merge.ok) {
        throw new WorktreePoolError(await headOf(primaryRoot) !== primaryHead
          ? '반영하는 동안 기본 체크아웃이 바뀌었습니다. 다시 시도하세요.'
          : merge.stderr.trim() || 'Fast-forward merge failed on primary checkout', 409)
      }
      mergedCommit = await headOf(primaryRoot)
    } finally {
      if (!mergedCommit) {
        await settleSlot(slotPath, back)
        saveSlot(back.head === original ? {} : { baseCommit: primaryHead })
      }
    }
    options.onIntegrated?.()

    const remainingFiles = files === land ? [] : await changedBetween(slotPath, land, files)
    if (remainingFiles.length > 0 || request.release === false) {
      await settleSlot(slotPath, { files, head: mergedCommit })
      saveSlot({ baseCommit: mergedCommit, blocked: undefined, repairs: undefined })
      return { ok: true, strategy, mergedCommit, verified, released: false, remainingFiles, durationMs: elapsed() }
    }

    const reused = await resetSlotCheckout(primaryRoot, slotPath, mergedCommit, record.bootstrapLinked)
    const boot = await bootstrapSlot(primaryRoot, slotPath, record, reused)
    saveSlot({
      state: 'idle',
      ownerTabId: undefined,
      ownerAccount: undefined,
      blocked: undefined,
      repairs: undefined,
      incoming: undefined,
      acquiredAt: undefined,
      idleSince: Date.now(),
      baseRef: defaultBranch || 'HEAD',
      baseCommit: mergedCommit,
      depsHash: boot.depsHash,
      bootstrapStrategy: boot.strategy,
      bootstrapMs: boot.bootstrapMs,
      bootstrapLinked: boot.linked,
    })
    await pruneIdleRecordsLocked(primaryRoot, state, DEFAULT_KEEP_WARM_SLOTS, DEFAULT_IDLE_PRUNE_MS)
    return { ok: true, strategy, mergedCommit, verified, released: true, durationMs: elapsed() }
  })
}

/** Materialize a named local branch from a detached slot only when the user asks (Branchless-until-Publish). */
export async function publishWorktreeSlotBranch(
  directory: string,
  slotId: string,
  branchName = '',
  options: { account?: string; lease?: string; stageUncommitted?: boolean; files?: string[]; message?: string; gitEnv?: NodeJS.ProcessEnv } = {},
): Promise<WorktreePublishBranchResult> {
  if (!SLOT_ID_PATTERN.test(slotId)) throw new WorktreePoolError('올바르지 않은 슬롯 ID입니다')
  const resolved = await resolvePrimaryCheckout(directory)
  if (!resolved) throw new WorktreePoolError('Git 저장소가 아닙니다')

  return withRepoLock(resolved.primaryRoot, async () => {
    const state = await loadPoolState(resolved.primaryRoot)
    const record = state.slots[slotId]
    if (!record || !fs.existsSync(record.path)) throw new WorktreePoolError(`슬롯을 찾을 수 없습니다: ${slotId}`, 404)

    const job = jobFor(resolved.primaryRoot, record)
    const teamReclaimable = job?.phase === 'interrupted' || (job?.phase === 'attention' && !job.publication)
    if (record.landingKey && (!options.account || record.lease !== options.lease || record.ownerAccount !== options.account || !mayVerify(options.account) || isTeamSlot(record) && !teamReclaimable)) {
      throw new WorktreePoolError('Protected worktree', 409)
    }
    assertFree(resolved.primaryRoot, record, { allowAttention: true })
    let name = branchName.trim()
    if (!name) {
      const stamp = new Date().toISOString().slice(0, 10).replaceAll('-', '')
      const suffix = crypto.randomBytes(2).toString('hex')
      name = `work/${slotId}-${stamp}-${suffix}`
    }
    if (name.startsWith('-') || /[~^:?*[\\\s]/.test(name) || name.includes('..')) {
      throw new WorktreePoolError('브랜치 이름이 올바르지 않습니다')
    }
    await runGit(resolved.primaryRoot, ['check-ref-format', '--branch', name])

    const existing = await runGitStatus(resolved.primaryRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`])
    if (existing.ok) throw new WorktreePoolError(`이미 존재하는 브랜치입니다: ${name}`, 409)

    const info = await collectChangedFiles(resolved.primaryRoot, record.path, { ...record, primaryHead: resolved.headCommit })
    const wanted = options.files ? new Set(options.files) : null
    const selected = options.stageUncommitted === false ? [] : info.uncommitted.filter(file => !wanted || wanted.has(file))
    refuseBootstrapCopies([...info.committed, ...selected], record.bootstrapLinked)
    const head = selected.length > 0
      ? await commitSlotFiles(record.path, selected, (options.message ?? '').trim() || `Save ${slotId} as ${name}`, await resolveGitIdentityEnv(record.path, options.gitEnv))
      : info.headCommit
    await runGit(resolved.primaryRoot, ['branch', name, head])
    return { slotId, branch: name, commit: head }
  })
}

const SYMBOL_LINE_PATTERNS = [
  /^#{1,3}\s+(.+)$/,
  /^export\s+(?:async\s+)?(?:function|class|interface|type|const|enum)\s+([A-Za-z0-9_]+)/,
  /^(?:pub\s+)?(?:async\s+)?(?:fn|struct|enum|trait|class|def)\s+([A-Za-z0-9_]+)/,
]

function extractFileSymbols(content: string, maxSymbols = 16): string[] {
  const symbols: string[] = []
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim()
    for (const pattern of SYMBOL_LINE_PATTERNS) {
      const match = pattern.exec(trimmed)
      if (match?.[1]) {
        symbols.push(match[1].trim().slice(0, 60))
        break
      }
    }
    if (symbols.length >= maxSymbols) break
  }
  return symbols
}

const JS_TS_EXT = /\.(?:[cm]?[jt]sx?)$/i
const RESOLVE_EXTS = ['', '.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js']
let moduleLexerReady: Promise<void> | null = null

function resolveLocalImport(root: string, fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null
  const baseDir = path.dirname(path.resolve(root, fromFile))
  for (const ext of RESOLVE_EXTS) {
    const candidate = path.resolve(baseDir, `${specifier}${ext}`)
    if (!inside(root, candidate)) continue
    try {
      if (fs.statSync(candidate).isFile()) return path.relative(root, candidate).replaceAll('\\', '/')
    } catch { /* try next */ }
  }
  return null
}

async function analyzeJsTsFile(root: string, rel: string, content: string): Promise<{ exports: string[]; imports: string[] }> {
  const imports = new Set<string>()
  const exports = new Set<string>()
  try {
    if (!moduleLexerReady) moduleLexerReady = initModuleLexer()
    await moduleLexerReady
    const [rawImports, rawExports] = parseModuleLexer(content)
    for (const item of rawExports) {
      if ('name' in item && item.name && item.name !== 'default') exports.add(item.name)
    }
    for (const item of rawImports) {
      if (!item.specifier) continue
      const resolved = resolveLocalImport(root, rel, item.specifier)
      if (resolved) imports.add(resolved)
    }
  } catch {
    for (const match of content.matchAll(/(?:import|export)\s+(?:type\s+)?[\s\S]{0,160}?\s+from\s+['"]([^'"]+)['"]/g)) {
      const resolved = resolveLocalImport(root, rel, match[1])
      if (resolved) imports.add(resolved)
    }
  }
  for (const sym of extractFileSymbols(content, 16)) exports.add(sym)
  return { exports: [...exports].slice(0, 16), imports: [...imports].slice(0, 16) }
}

/**
 * Deterministic 0-token Shared Exploration Brief ("Explore Once, Edit Many").
 * Uses es-module-lexer for 1-hop JS/TS import/export graphs + active Touch-Zone locks
 * so parallel workers skip redundant repo-wide scans.
 */
export async function buildSharedExplorationBrief(
  directory: string,
  request: WorktreeBriefRequest,
): Promise<WorktreeBriefResult> {
  const summary = await inspectWorktreePool(directory)
  const root = summary.primaryRoot
  const baseCommit = summary.headCommit ?? 'HEAD'
  const excluded = new Set([...(request.excludeSlotIds ?? []), ...(request.slotId ? [request.slotId] : [])])

  const lockedFiles: Array<{ file: string; slotId: string }> = []
  for (const slot of summary.slots) {
    if (slot.state !== 'in_use' || excluded.has(slot.slotId)) continue
    for (const file of slot.changedFiles) lockedFiles.push({ file, slotId: slot.slotId })
  }

  const files: WorktreeBriefFileSummary[] = []
  const dependencies: Array<{ from: string; to: string }> = []
  for (const rawFile of [...new Set(request.files)].slice(0, 40)) {
    const rel = rawFile.replace(/^\/+/, '').trim()
    if (!rel || rel.includes('..')) continue
    const abs = path.resolve(root, rel)
    if (!inside(root, abs)) continue
    try {
      const stat = fs.statSync(abs)
      if (!stat.isFile() || stat.size > 512 * 1024) {
        files.push({ path: rel, lines: 0, symbols: [], missing: !stat.isFile() })
        continue
      }
      const text = fs.readFileSync(abs, 'utf8')
      if (JS_TS_EXT.test(rel)) {
        const analyzed = await analyzeJsTsFile(root, rel, text)
        for (const dep of analyzed.imports) dependencies.push({ from: rel, to: dep })
        files.push({
          path: rel,
          lines: text.split(/\r?\n/).length,
          symbols: analyzed.exports,
          ...(analyzed.imports.length ? { imports: analyzed.imports } : {}),
        })
      } else {
        files.push({
          path: rel,
          lines: text.split(/\r?\n/).length,
          symbols: extractFileSymbols(text),
        })
      }
    } catch {
      files.push({ path: rel, lines: 0, symbols: [], missing: true })
    }
  }

  const lines: string[] = [
    `# Shared Task Brief (${baseCommit.slice(0, 8)})`,
    `Goal: ${request.goal.trim()}`,
    '',
    '## Target Scope (read only these files first; skip repo-wide exploration)',
    ...files.map(file => file.missing
      ? `- \`${file.path}\` (new file)`
      : `- \`${file.path}\` (${file.lines} lines${file.symbols.length ? `; exports: ${file.symbols.join(', ')}` : ''})`),
  ]

  if (dependencies.length > 0) {
    lines.push(
      '',
      '## 1-Hop Local Dependencies',
      ...dependencies.map(edge => `- \`${edge.from}\` -> \`${edge.to}\``),
    )
  }

  if (lockedFiles.length > 0) {
    lines.push(
      '',
      '## Touch-Zone Locks (owned by other active slots; do not modify)',
      ...lockedFiles.map(item => `- \`${item.file}\` (${item.slotId})`),
    )
  }

  const brief = lines.join('\n')
  return {
    baseCommit,
    brief,
    files,
    dependencies,
    lockedFiles,
    estimatedTokens: Math.ceil(brief.length / 4),
  }
}

/** Format targeted diff review notes into a compact, single-turn agent prompt. */
export function formatDiffReviewPrompt(slotId: string, notes: WorktreeDiffReviewNote[]): string {
  const valid = notes.filter(item => item.filePath.trim() && item.note.trim())
  if (valid.length === 0) return ''
  const header = `Diff review notes for ${slotId} (apply only these targeted changes):`
  const body = valid.map((item, index) => {
    const location = item.lineNumber !== null ? `line ${item.lineNumber}` : 'hunk'
    const hunk = item.hunkHeader ? `, \`${item.hunkHeader}\`` : ''
    const snippet = item.lineText.trim() ? `\n   > \`${item.lineText.trim().slice(0, 160)}\`` : ''
    return `${index + 1}. \`${item.filePath}\` (${location}${hunk}):${snippet}\n   Note: ${item.note.trim()}`
  })
  return `${header}\n\n${body.join('\n')}`
}
