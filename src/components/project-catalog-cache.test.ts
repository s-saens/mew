import assert from 'node:assert/strict'
import test from 'node:test'
import type { RegisteredProject } from '../api/client'
import { cachedProjectCatalog, loadProjectCatalogProgressive, loadProjectCatalogSnapshot, nextProjectCatalogVersion, rememberProjectCatalog, subscribeProjectCatalog, updateCachedProject, type FetchProjectRegistry } from './project-catalog-cache.ts'

const project = (path: string, icon: string | null = null) => ({ path, name: path.slice(1), managed: false, mine: false, icon, inManagedRoot: false }) as RegisteredProject

test('snapshots keep known icons, complete listings decide them, and older responses never replace newer rows', () => {
  const fetch: FetchProjectRegistry = async () => ({ projects: [] })
  assert.equal(cachedProjectCatalog(fetch), null)
  const older = nextProjectCatalogVersion(), full = nextProjectCatalogVersion()
  rememberProjectCatalog(fetch, full, [project('/a', 'i:star'), project('/b')], true)
  assert.deepEqual(rememberProjectCatalog(fetch, older, [project('/a')], false).map(row => row.path), ['/a', '/b'], 'a late older snapshot keeps newer rows')
  const snapshot = rememberProjectCatalog(fetch, nextProjectCatalogVersion(), [project('/a'), project('/c')], false)
  assert.deepEqual(snapshot.map(row => [row.path, row.icon]), [['/a', 'i:star'], ['/c', null]], 'icons survive an icon-less snapshot')
  rememberProjectCatalog(fetch, nextProjectCatalogVersion(), [project('/a')], true)
  assert.equal(cachedProjectCatalog(fetch)?.[0].icon, null, 'a complete listing can reset an icon')
})

test('open-intent prefetch and the first selector load share one snapshot request; reloads request again', async () => {
  const requests: boolean[] = []
  const fetch: FetchProjectRegistry = async (_signal, snapshot = false) => { requests.push(snapshot); return { projects: [project('/a')] } }
  const first = loadProjectCatalogSnapshot(fetch)
  assert.equal(loadProjectCatalogSnapshot(fetch), first)
  await first
  await loadProjectCatalogSnapshot(fetch)
  const pending = loadProjectCatalogSnapshot(fetch)
  assert.notEqual(loadProjectCatalogSnapshot(fetch, true), pending, 'fresh skips an earlier in-flight snapshot')
  await pending
  assert.deepEqual(requests, [true, true, true, true])
  assert.deepEqual(cachedProjectCatalog(fetch)?.map(row => row.path), ['/a'])
})

test('progressive loading delivers snapshot and cached rows immediately while full discovery runs in the background', async () => {
  let releaseFull: (() => void) | undefined
  let fullAborted = false
  const fetch: FetchProjectRegistry = (signal, snapshot = false) => {
    if (snapshot) return Promise.resolve({ projects: [project('/a')] })
    return new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => { fullAborted = true; reject(new DOMException('Aborted', 'AbortError')) }, { once: true })
      releaseFull = () => resolve({ projects: [project('/a'), project('/b')] })
    })
  }
  const seen: string[][] = []
  const first = new AbortController()
  loadProjectCatalogProgressive(fetch, rows => seen.push(rows.map(row => row.path)), first.signal)
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(seen, [['/a']], 'snapshot rows appear before full discovery finishes')
  releaseFull!()
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(seen, [['/a'], ['/a', '/b']], 'full discovery updates the open menu and cache')

  const reopen: string[][] = []
  const second = new AbortController()
  loadProjectCatalogProgressive(fetch, rows => reopen.push(rows.map(row => row.path)), second.signal)
  assert.deepEqual(reopen, [['/a', '/b']], 'subsequent opens receive cached rows synchronously')
  second.abort()
  await Promise.resolve()
  assert.equal(fullAborted, true, 'aborting cancels in-flight full discovery and suppresses late updates')
  assert.deepEqual(reopen, [['/a', '/b']])
})

test('updateCachedProject merges renamed display names and notifies subscribers', () => {
  const fetch: FetchProjectRegistry = async () => ({ projects: [] })
  rememberProjectCatalog(fetch, nextProjectCatalogVersion(), [project('/a'), project('/b')], true)
  const observed: string[][] = []
  const unsubscribe = subscribeProjectCatalog(fetch, rows => observed.push(rows.map(row => `${row.path}:${row.name}`)))
  updateCachedProject(fetch, { ...project('/a'), name: 'Alpha Custom' })
  assert.deepEqual(observed, [['/a:Alpha Custom', '/b:b']])
  assert.equal(cachedProjectCatalog(fetch)?.find(row => row.path === '/a')?.name, 'Alpha Custom')
  unsubscribe()
  updateCachedProject(fetch, { ...project('/b'), name: 'Beta Custom' })
  assert.equal(observed.length, 1)
})
