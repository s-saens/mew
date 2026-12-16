import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { setFileRule } from './access-policy.ts'
import { noteFileContentChanged, readyFileCatalog, refreshFileCatalogParent, resetFileCatalogs } from './fileCatalog.ts'
import { setWorkspaceRoot, WORKSPACE_ROOT } from './paths.ts'
import { searchInProject, searchInProjectProgressively, searchReadAhead, type SearchFileResult } from './search.ts'
import { ensureSearchIndex, exactSearchCandidates, resetSearchIndex, waitForSearchIndex } from './searchCatalog.ts'

const auth = { role: 'owner' as const, email: 'fixture@example.org', mustChangePassword: false }
const project = 'fixture'
const options = { regex: false, caseSensitive: true }

function setup(t: test.TestContext, count: number) {
  const workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-read-')))
  const dir = path.join(workspace, project)
  fs.mkdirSync(dir)
  const files = Array.from({ length: count }, (_, i) => i + '.txt')
  for (const file of files) fs.writeFileSync(path.join(dir, file), '😀 needle 한글\n')
  const previous = WORKSPACE_ROOT
  const flag = process.env.MEW_SEARCH_PARALLEL_INDEX
  process.env.MEW_SEARCH_PARALLEL_INDEX = '1'
  setWorkspaceRoot(workspace)
  t.after(() => {
    resetFileCatalogs()
    resetSearchIndex()
    setWorkspaceRoot(previous)
    if (flag === undefined) delete process.env.MEW_SEARCH_PARALLEL_INDEX
    else process.env.MEW_SEARCH_PARALLEL_INDEX = flag
    fs.rmSync(workspace, { recursive: true, force: true })
  })
  return { dir, files }
}

function gate() {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  return { wait, release }
}

test('bounded reads preserve source order, Unicode offsets, NUL handling and limits', async t => {
  const { dir, files } = setup(t, 14)
  fs.writeFileSync(path.join(dir, files[1]), 'needle\0binary')
  fs.unlinkSync(path.join(dir, files[2]))
  fs.writeFileSync(path.join(dir, files[3]), 'a'.repeat(262143) + '😀needle')
  for (const file of files.slice(6)) fs.writeFileSync(path.join(dir, file), 'needle '.repeat(310))
  const read = fs.promises.readFile
  let active = 0, peak = 0
  t.mock.method(fs.promises, 'readFile', async (file: string, encoding: BufferEncoding) => {
    peak = Math.max(peak, ++active)
    try {
      if (file === path.join(dir, files[0])) await delay(15)
      if (file === path.join(dir, files[3])) assert.equal(active, 1)
      return await read(file, encoding)
    } finally { active-- }
  })
  for (const [query, regex] of [['needle', false], ['nee*le', false], ['n.e?dle', true], ['😀', false]] as const) {
    const opts = { ...options, regex }
    const expected = searchInProject(project, files, query, opts)
    const results: SearchFileResult[] = []
    const actual = await searchInProjectProgressively(project, files, query, opts,
      file => results.push(file), undefined, undefined, searchReadAhead(auth, project))
    assert.deepEqual({ results, ...actual }, expected)
  }
  assert.ok(peak > 1 && peak <= 4)
})

test('revocation suppresses pending results and prevents new reads, including denied paths', async t => {
  const { dir, files } = setup(t, 9)
  const ahead = searchReadAhead(auth, project)
  const read = fs.promises.readFile
  const opened: string[] = []
  t.mock.method(fs.promises, 'readFile', async (file: string, encoding: BufferEncoding) => {
    opened.push(path.basename(file))
    return read(file, encoding)
  })
  if (process.platform !== 'win32') {
    fs.symlinkSync(path.join(dir, '..', 'outside.txt'), path.join(dir, 'alias.txt'))
    fs.writeFileSync(path.join(dir, '..', 'outside.txt'), 'needle')
    files.push('alias.txt')
  }
  const results: string[] = []
  await searchInProjectProgressively(project, files, 'needle', options, file => {
    results.push(file.path)
    if (file.path === files[0]) {
      setFileRule(auth.email, project, files[2], 'deny')
      setFileRule(auth.email, project, files[5], 'deny')
    }
  }, undefined, undefined, ahead)
  assert.deepEqual(results, ['0.txt', '1.txt', '3.txt', '4.txt', '6.txt', '7.txt', '8.txt'])
  assert.ok(opened.includes('2.txt'))
  assert.ok(!opened.includes('5.txt') && !opened.includes('alias.txt'))
})

test('cancelling an in-flight scan stops output and dispatch after the initial window', async t => {
  const { files } = setup(t, 10)
  const held = gate()
  const read = t.mock.method(fs.promises, 'readFile', async () => { await held.wait; return 'needle' })
  let closed = false
  const started = searchInProjectProgressively(project, files, 'needle', options, () => assert.fail('late result'),
    () => closed, undefined, searchReadAhead(auth, project))
  closed = true
  held.release()
  assert.deepEqual(await started, { truncated: false })
  assert.equal(read.mock.callCount(), 4)
})

test('edits and removals during parallel preparation survive the original batch commit', { timeout: 5000 }, async t => {
  const { dir, files } = setup(t, 4)
  const held = gate(), prepared = gate()
  const read = fs.promises.readFile
  let count = 0
  t.mock.method(fs.promises, 'readFile', async (file: string, encoding: BufferEncoding) => {
    const content = await read(file, encoding)
    if (++count === 4) prepared.release()
    await held.wait
    return content
  })
  await readyFileCatalog(project)
  await prepared.wait
  assert.equal(exactSearchCandidates(project, 'needle').paths, null)
  fs.writeFileSync(path.join(dir, files[0]), 'updated phrase')
  noteFileContentChanged(project, files[0])
  fs.unlinkSync(path.join(dir, files[1]))
  await refreshFileCatalogParent(project)
  held.release()
  assert.equal(await waitForSearchIndex(project), 'ready')
  assert.deepEqual(exactSearchCandidates(project, 'updated').paths, [files[0]])
  assert.deepEqual(exactSearchCandidates(project, 'needle').paths, files.slice(2))
  assert.deepEqual(exactSearchCandidates(project, 'updated').dirtyPaths, [])
})

test('reset discards parallel reads before they can write to the new generation', { timeout: 5000 }, async t => {
  const { dir, files } = setup(t, 4)
  const held = gate(), prepared = gate()
  const read = fs.promises.readFile
  const mock = t.mock.method(fs.promises, 'readFile', async (file: string, encoding: BufferEncoding) => {
    const content = await read(file, encoding)
    prepared.release()
    await held.wait
    return content
  })
  ensureSearchIndex(project, files)
  const previous = waitForSearchIndex(project)
  await prepared.wait
  resetSearchIndex()
  mock.mock.restore()
  fs.writeFileSync(path.join(dir, files[0]), 'fresh generation')
  ensureSearchIndex(project, [files[0]])
  assert.equal(await waitForSearchIndex(project), 'ready')
  held.release()
  await previous
  assert.deepEqual(exactSearchCandidates(project, 'needle').paths, [])
  assert.deepEqual(exactSearchCandidates(project, 'fresh generation').paths, [files[0]])
})

test('a newer edit stays dirty until its own batch commits', { timeout: 5000 }, async t => {
  const { dir, files } = setup(t, 1)
  await readyFileCatalog(project)
  assert.equal(await waitForSearchIndex(project), 'ready')
  const first = gate(), second = gate(), finishFirst = gate(), finishSecond = gate()
  const read = fs.promises.readFile
  t.mock.method(fs.promises, 'readFile', async (file: string, encoding: BufferEncoding) => {
    const content = await read(file, encoding)
    if (content === 'first change') {
      first.release()
      await finishFirst.wait
    } else {
      second.release()
      await finishSecond.wait
    }
    return content
  })
  fs.writeFileSync(path.join(dir, files[0]), 'first change')
  noteFileContentChanged(project, files[0])
  await first.wait
  fs.writeFileSync(path.join(dir, files[0]), 'second changed text')
  noteFileContentChanged(project, files[0])
  finishFirst.release()
  await second.wait
  assert.deepEqual(exactSearchCandidates(project, 'second').dirtyPaths, files)
  finishSecond.release()
  await waitForSearchIndex(project)
  assert.deepEqual(exactSearchCandidates(project, 'second'), { state: 'ready', paths: files, dirtyPaths: [] })
})

test('parallel indexing skips a file replaced by a symlink between stat and read', { skip: process.platform === 'win32' }, async t => {
  const { dir, files } = setup(t, 1)
  const outside = path.join(dir, '..', 'outside.txt')
  fs.writeFileSync(outside, 'secret target')
  const stat = fs.promises.stat
  t.mock.method(fs.promises, 'stat', async (file: string) => {
    const value = await stat(file)
    if (file === path.join(dir, files[0])) {
      fs.unlinkSync(file)
      fs.symlinkSync(outside, file)
    }
    return value
  })
  const reads = t.mock.method(fs.promises, 'readFile')
  ensureSearchIndex(project, files)
  assert.equal(await waitForSearchIndex(project), 'ready')
  assert.equal(reads.mock.callCount(), 0)
  assert.deepEqual(exactSearchCandidates(project, 'secret').paths, [])
})

test('the 4001st path never enters the read window', async t => {
  const { files } = setup(t, 2)
  const opened = t.mock.method(fs.promises, 'readFile', async () => '')
  const paths = [...Array<string>(4000).fill(files[0]), files[1]]
  const result = await searchInProjectProgressively(project, paths, 'absent', options,
    () => assert.fail('unexpected match'), undefined, undefined, searchReadAhead(auth, project))
  assert.equal(result.truncated, true)
  assert.equal(opened.mock.callCount(), 4000)
})
