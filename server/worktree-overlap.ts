import fs from 'node:fs'
import path from 'node:path'
import type { WorktreePoolSummary } from '../shared/worktree-pool.ts'
import { headOf, runGit } from './git-worktree-pool.ts'
import { commitTree, mergeTrees, treeWithFiles } from './worktree-slot-landing.ts'

/** Fixed, so that checking the same content again creates no new Git object. */
const PROBE_ENV = {
  GIT_AUTHOR_NAME: 'Mew', GIT_AUTHOR_EMAIL: 'mew@localhost', GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z',
  GIT_COMMITTER_NAME: 'Mew', GIT_COMMITTER_EMAIL: 'mew@localhost', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
}
const checked = new Map<string, { version: string; conflicts: string[] }>()

/** Changes whenever a shared file or the checkout's commit does, without reading contents. */
function versionOf(dir: string, head: string, files: string[]): string {
  return JSON.stringify([head, files.map(file => {
    try { const stat = fs.lstatSync(path.join(dir, file)); return [stat.size, stat.mtimeMs] } catch { return null }
  })])
}

async function conflictsBetween(a: string, b: string, files: string[]): Promise<string[]> {
  const heads = await Promise.all([headOf(a), headOf(b)])
  const key = `${a}\0${b}`
  const version = JSON.stringify([files, versionOf(a, heads[0], files), versionOf(b, heads[1], files)])
  const known = checked.get(key)
  if (known?.version === version) return known.conflicts
  const probe = async (dir: string, head: string) => commitTree(dir, await treeWithFiles(dir, head, files), head, 'Overlap check', PROBE_ENV)
  const [ours, theirs, base] = await Promise.all([probe(a, heads[0]), probe(b, heads[1]), runGit(a, ['merge-base', ...heads])])
  const merged = await mergeTrees(a, ours, theirs, base.trim())
  const conflicts = 'conflicts' in merged ? merged.conflicts.filter(file => files.includes(file)) : []
  checked.set(key, { version, conflicts })
  return conflicts
}

/**
 * Tell edits of the same lines from independent edits of the same file by merging them in the object database.
 * Checkouts and indexes stay untouched. Git too old to merge this way, or a file that vanishes meanwhile, reports nothing.
 */
export async function markLikelyConflicts<T extends WorktreePoolSummary>(summary: T): Promise<T> {
  const paths = new Map(summary.slots.map(slot => [slot.slotId, slot.path]))
  const pairs = new Map<string, Promise<string[]>>()
  const slots = await Promise.all(summary.slots.map(async slot => ({
    ...slot,
    overlappingSlots: await Promise.all(slot.overlappingSlots.map(async overlap => {
      // Every owner that is not a slot is the primary checkout.
      const [a, b] = [slot.path, paths.get(overlap.slotId) ?? summary.primaryRoot].sort()
      const key = `${a}\0${b}`
      const files = overlap.files.filter(file => !file.endsWith('/'))
      if (!pairs.has(key)) pairs.set(key, files.length > 0 ? conflictsBetween(a, b, files).catch(() => []) : Promise.resolve([]))
      const conflicts = await pairs.get(key)!
      return conflicts.length > 0 ? { ...overlap, conflicts } : overlap
    })),
  })))
  return { ...summary, slots }
}
