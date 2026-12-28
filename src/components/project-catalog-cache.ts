import { useMemo, useSyncExternalStore, type ComponentType } from 'react'
import { browserCachePersistenceEnabled, scopedBrowserStorage } from '@mew/ui/browser-storage-scope'
import type { RegisteredProject } from '../api/client'

export type FetchProjectRegistry = (signal?: AbortSignal, snapshot?: boolean) => Promise<{ projects: RegisteredProject[] }>
type Listener = (projects: RegisteredProject[]) => void
type Entry = { projects: RegisteredProject[] | null; version: number; snapshot?: Promise<RegisteredProject[]>; listeners: Set<Listener> }

// Keyed by the client's fetch function, so scoped clients never share rows.
const entries = new WeakMap<FetchProjectRegistry, Entry>()
let sequence = 0

const STORAGE_KEY = 'mew:project-catalog'
const MAX_STORED_CHARS = 512 * 1024

// Rows persist only for the identity AppBootstrap recorded (account, role, access revision),
// so logout, account switches and permission changes never show another identity's catalog.
function accessIdentity(): string | null {
  try { return browserCachePersistenceEnabled() ? scopedBrowserStorage().getItem('mew:access-version') : null } catch { return null }
}

function readStoredCatalog(): RegisteredProject[] | null {
  const identity = accessIdentity()
  if (!identity) return null
  try {
    const stored = JSON.parse(scopedBrowserStorage().getItem(STORAGE_KEY) ?? 'null') as { identity?: unknown; projects?: unknown } | null
    if (stored?.identity !== identity || !Array.isArray(stored.projects)) return null
    return stored.projects.every(row => row && typeof row.path === 'string' && typeof row.name === 'string') ? stored.projects as RegisteredProject[] : null
  } catch { return null }
}

function storeCatalog(projects: RegisteredProject[]): void {
  const identity = accessIdentity()
  if (!identity) return
  try {
    const value = JSON.stringify({ identity, projects })
    if (value.length > MAX_STORED_CHARS) scopedBrowserStorage().removeItem(STORAGE_KEY)
    else scopedBrowserStorage().setItem(STORAGE_KEY, value)
  } catch { /* Display cache only; quota or privacy-mode failures are harmless. */ }
}

function entryOf(fetch: FetchProjectRegistry): Entry {
  let entry = entries.get(fetch)
  if (!entry) entries.set(fetch, entry = { projects: readStoredCatalog(), version: 0, listeners: new Set() })
  return entry
}

function notifyCatalog(entry: Entry): void {
  if (!entry.projects) return
  for (const listener of entry.listeners) listener(entry.projects)
}

/** Subscribe to cached project catalog updates (snapshots, full discovery, renames, links). */
export function subscribeProjectCatalog(fetch: FetchProjectRegistry, listener: Listener): () => void {
  const entry = entryOf(fetch)
  entry.listeners.add(listener)
  return () => { entry.listeners.delete(listener) }
}

/** Merge a single newly registered or renamed project into the cached catalog immediately. */
export function updateCachedProject(fetch: FetchProjectRegistry, project: RegisteredProject): RegisteredProject[] {
  const entry = entryOf(fetch)
  const existing = entry.projects ?? []
  const index = existing.findIndex(row => row.path === project.path)
  const next = index >= 0 ? existing.map((row, i) => (i === index ? { ...row, ...project } : row)) : [...existing, project]
  entry.projects = next
  entry.version = nextProjectCatalogVersion()
  storeCatalog(next)
  notifyCatalog(entry)
  return next
}

/** React hook returning a path -> display name map backed by the shared project catalog cache. */
export function useProjectCatalogNames(fetch: FetchProjectRegistry): Map<string, string> {
  const projects = useSyncExternalStore(
    listener => subscribeProjectCatalog(fetch, listener),
    () => cachedProjectCatalog(fetch),
    () => null,
  )
  return useMemo(() => new Map(projects?.map(project => [project.path, project.name]) ?? []), [projects])
}

/** Rows from the last catalog response (this page or a previous one), shown at once while the selector revalidates. */
export function cachedProjectCatalog(fetch: FetchProjectRegistry): RegisteredProject[] | null {
  return entryOf(fetch).projects
}

/** Number a catalog request; a response never replaces rows from a later request. */
export function nextProjectCatalogVersion(): number {
  return ++sequence
}

/** Store a response and return the newest known rows. Snapshots omit icons, so known icons stay until a complete listing decides. */
export function rememberProjectCatalog(fetch: FetchProjectRegistry, version: number, projects: RegisteredProject[], complete: boolean): RegisteredProject[] {
  const entry = entryOf(fetch)
  if (version < entry.version && entry.projects) return entry.projects
  const icons = complete ? null : new Map(entry.projects?.map(project => [project.path, project.icon]))
  entry.projects = icons ? projects.map(project => project.icon || !icons.get(project.path) ? project : { ...project, icon: icons.get(project.path)! }) : projects
  entry.version = version
  storeCatalog(entry.projects)
  notifyCatalog(entry)
  return entry.projects
}

/** Share one saved-catalog request between open-intent prefetch and the selector's first load; `fresh` skips a request started before a later change. */
export function loadProjectCatalogSnapshot(fetch: FetchProjectRegistry, fresh = false): Promise<RegisteredProject[]> {
  const entry = entryOf(fetch)
  if (entry.snapshot && !fresh) return entry.snapshot
  const version = nextProjectCatalogVersion()
  const request = fetch(undefined, true).then(result => rememberProjectCatalog(fetch, version, result.projects, false))
  entry.snapshot = request
  const settle = () => { if (entry.snapshot === request) entry.snapshot = undefined }
  request.then(settle, settle)
  return request
}

/** Deliver cached/snapshot rows immediately, then refresh with full discovery in the background. */
export function loadProjectCatalogProgressive(
  fetch: FetchProjectRegistry,
  onProjects: (projects: RegisteredProject[]) => void,
  signal: AbortSignal,
  freshSnapshot?: boolean,
): void {
  const cached = cachedProjectCatalog(fetch)
  if (cached) onProjects(cached)
  let complete = false
  void loadProjectCatalogSnapshot(fetch, freshSnapshot ?? cached !== null).then(rows => {
    if (!signal.aborted && !complete) onProjects(rows)
  }).catch(() => {})
  const version = nextProjectCatalogVersion()
  void fetch(signal).then(result => {
    complete = true
    const rows = rememberProjectCatalog(fetch, version, result.projects, true)
    if (!signal.aborted) onProjects(rows)
  }).catch(() => {})
}

type Panel = typeof import('./project-catalog-panel')['ProjectCatalogPanel']
let panelModule: Promise<{ default: Panel }> | undefined
let loadedPanel: Panel | undefined

/** Download the selector code once; a failed download may be retried. */
export function loadProjectCatalogPanel(): Promise<{ default: Panel }> {
  return panelModule ??= import('./project-catalog-panel').then(module => ({ default: loadedPanel = module.ProjectCatalogPanel }), error => { panelModule = undefined; throw error })
}

export function preparedProjectCatalogPanel(): ComponentType<Parameters<Panel>[0]> | undefined {
  return loadedPanel
}

/** Start the selector code and saved rows together, so opening waits for one round trip instead of two. */
export function prepareProjectCatalog(fetch: FetchProjectRegistry): void {
  void loadProjectCatalogPanel().catch(() => {})
  if (!cachedProjectCatalog(fetch)) void loadProjectCatalogSnapshot(fetch).catch(() => {})
}
