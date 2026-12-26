import fs from 'node:fs'
import path from 'node:path'

const IGNORED_SEGMENTS = new Set(['.git', 'node_modules', '.worktrees', '.next', '.turbo', 'target', '.cache', '.venv', 'venv'])
const DEBOUNCE_MS = 350

type RepoWatcherGroup = {
  watchers: Map<string, fs.FSWatcher>
  timer: NodeJS.Timeout | null
  onChanged: () => void
}

const activeGroups = new Map<string, RepoWatcherGroup>()

function isNoisyFilename(filename: string | Buffer | null): boolean {
  if (!filename) return false
  const text = String(filename).replaceAll('\\', '/')
  return text.split('/').some(segment => IGNORED_SEGMENTS.has(segment))
}

function openWatcher(dir: string, onEvent: (filename: string | Buffer | null) => void): fs.FSWatcher | null {
  try {
    const watcher = fs.watch(dir, { recursive: true, persistent: false }, (_event, filename) => {
      if (!isNoisyFilename(filename)) onEvent(filename)
    })
    watcher.on('error', () => {})
    return watcher
  } catch {
    try {
      const watcher = fs.watch(dir, { persistent: false }, (_event, filename) => {
        if (!isNoisyFilename(filename)) onEvent(filename)
      })
      watcher.on('error', () => {})
      return watcher
    } catch {
      return null
    }
  }
}

/**
 * Watch only active (`in_use`) worktree slots plus the primary checkout while at least one slot is active.
 * Releases all watchers immediately when zero slots are in use.
 */
export function syncActiveWorktreeSlotWatchers(
  primaryRoot: string,
  activeSlotPaths: string[],
  onChanged: () => void,
  debounceMs = DEBOUNCE_MS,
): void {
  const key = path.resolve(primaryRoot)
  if (activeSlotPaths.length === 0) {
    stopWorktreePoolWatchers(key)
    return
  }

  let group = activeGroups.get(key)
  if (!group) {
    group = { watchers: new Map(), timer: null, onChanged }
    activeGroups.set(key, group)
  } else {
    group.onChanged = onChanged
  }

  const desired = new Set([key, ...activeSlotPaths.map(dir => path.resolve(dir))])

  for (const [dir, watcher] of group.watchers) {
    if (!desired.has(dir)) {
      watcher.close()
      group.watchers.delete(dir)
    }
  }

  const schedule = () => {
    const current = activeGroups.get(key)
    if (!current) return
    if (current.timer) clearTimeout(current.timer)
    current.timer = setTimeout(() => {
      current.timer = null
      current.onChanged()
    }, debounceMs)
    current.timer.unref?.()
  }

  for (const dir of desired) {
    if (group.watchers.has(dir) || !fs.existsSync(dir)) continue
    const watcher = openWatcher(dir, schedule)
    if (watcher) group.watchers.set(dir, watcher)
  }
}

export function stopWorktreePoolWatchers(primaryRoot?: string): void {
  if (primaryRoot) {
    const key = path.resolve(primaryRoot)
    const group = activeGroups.get(key)
    if (!group) return
    if (group.timer) clearTimeout(group.timer)
    for (const watcher of group.watchers.values()) watcher.close()
    activeGroups.delete(key)
    return
  }
  for (const key of [...activeGroups.keys()]) stopWorktreePoolWatchers(key)
}
