import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DocumentBacklinkIndex } from './document-backlinks.ts'
import { DocumentLinkIndex } from './document-link-index.ts'
import { DocumentLinkStorage } from './document-link-storage.ts'
import { DocumentGraphIndex } from './document-graph.ts'

test('graph and backlinks share parses; real links, cross-project paths and parent exclusion', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-backlinks-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const docs = path.join(root, 'one'), other = path.join(root, 'two')
  await fs.mkdir(docs); await fs.mkdir(other)
  const target = path.join(docs, '한 글.md'), parent = path.join(docs, 'parent.md')
  await fs.writeFile(target, '---\ntitle: Target\n상위파일: parent.md\n---\n[self](%ED%95%9C%20%EA%B8%80.md)')
  await fs.writeFile(parent, '[child](%ED%95%9C%20%EA%B8%80.md)')
  await fs.writeFile(path.join(docs, 'metadata.md'), '---\ntitle: Metadata only\n상위파일: "한 글.md"\n---\nNo body link')
  await fs.writeFile(path.join(docs, 'reference.md'), '---\ntitle: Reference\n---\n[r][id]\n\n[id]: <%ED%95%9C%20%EA%B8%80.md#section>\n\n[[한 글|alias]]')
  const external = path.join(other, 'external.md')
  await fs.writeFile(external, `---\ntitle: External\n---\n[relative](<../one/한 글.md?x=1>) [absolute](${pathToFileURL(target).href})`)
  await fs.writeFile(path.join(other, 'fake.md'), '![image](../one/한%20글.md) `[code](../one/한%20글.md)`\n\n```md\n[code](../one/한%20글.md)\n```')
  const links = new DocumentLinkIndex(), index = new DocumentBacklinkIndex(links)
  const parsed = await links.read(target)
  const graph = new DocumentGraphIndex(links)
  await graph.read(docs, ['한 글.md', 'parent.md', 'reference.md', 'metadata.md'], () => true)
  assert.equal(await links.read(target), parsed, 'graph reused the same cached parse')
  const result = await index.read(target, [docs, other], () => true)
  assert.deepEqual(result.documents.map(doc => doc.title), ['External', 'Reference'])
  assert.equal(result.skipped, 0)
  assert.deepEqual(result.parents, [{path: parent, title:'parent'}])
  assert.deepEqual((await index.read(target, [docs, other], source => source !== parent)).parents, [], 'unreadable parents are not returned')
  assert.equal(await links.read(target), parsed, 'backlinks reused the same cached parse')
  assert.deepEqual((await index.read(target, [docs, other], source => source !== external)).documents.map(doc => doc.title), ['Reference'])
  await fs.writeFile(path.join(docs, 'reference.md'), '[other](parent.md)')
  links.invalidate([path.join(docs, 'reference.md')])
  assert.deepEqual((await index.read(target, [docs, other], () => true)).documents.map(doc => doc.title), ['External'])
  await fs.unlink(external)
  assert.deepEqual((await index.read(target, [docs, other], () => true)).documents, [])
  await fs.writeFile(target, '---\ntitle: Target\n상위파일: ["[Parent](parent.md)"]\n---\n')
  assert.deepEqual((await index.read(target, [docs], () => true)).documents, [], 'Markdown parent metadata is also excluded')
  await fs.writeFile(target, '---\ntitle: Target\n상위파일: []\n---\n')
  assert.deepEqual((await index.read(target, [docs], () => true)).documents.map(doc => path.basename(doc.path)), ['parent.md'])
})

test('new, renamed, denied and oversized documents never leave stale reverse edges', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-backlinks-changes-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const target = path.join(root, 'target.md'), source = path.join(root, 'source.md')
  await fs.writeFile(target, 'Target')
  const index = new DocumentBacklinkIndex()
  assert.deepEqual((await index.read(target, [root], () => true)).documents, [])
  await fs.writeFile(source, '[target](target.md)')
  assert.equal((await index.read(target, [root], () => true)).documents.length, 1)
  const renamed = path.join(root, 'renamed.md')
  await fs.rename(source, renamed)
  assert.deepEqual((await index.read(target, [root], () => true)).documents.map(doc => doc.path), [renamed])
  assert.deepEqual((await index.read(target, [root], file => file !== renamed)).documents, [])
  await fs.writeFile(path.join(root, 'large.md'), '[target](target.md)' + ' '.repeat(8 * 1024 * 1024))
  assert.equal((await index.read(target, [root], () => true)).skipped, 1)
})

test('parent navigation resolves external metadata without adding external search roots', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-parent-navigation-'))
  t.after(() => fs.rm(root, {recursive:true, force:true}))
  const docs = path.join(root, 'docs'); await fs.mkdir(docs)
  const target = path.join(docs, 'target.md'), parent = path.join(root, 'parent.md')
  await fs.writeFile(parent, '---\ntitle: External parent\n---\n')
  await fs.writeFile(target, '---\n상위파일: ["../parent.md", "../missing.md", "../parent.md"]\n---\n')
  const index = new DocumentBacklinkIndex()
  assert.deepEqual((await index.read(target, [docs], () => true)).parents, [{path:parent,title:'External parent'}])
  assert.deepEqual((await index.read(target, [docs], () => true, () => false)).parents, [])
})

test('backlinks exclude worktree copies and resolve wiki names within an explicitly opened worktree', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-backlinks-worktrees-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const worktree = path.join(root, '.worktrees', 'task')
  for (const directory of [root, worktree]) {
    await fs.mkdir(path.join(directory, 'pages'), { recursive: true })
    await fs.mkdir(path.join(directory, 'references'), { recursive: true })
    await fs.writeFile(path.join(directory, 'pages', 'target.md'), 'Target')
    await fs.writeFile(path.join(directory, 'references', 'source.md'), '[[target]]')
  }
  const target = path.join(root, 'pages', 'target.md')
  await fs.writeFile(path.join(worktree, 'copied.md'), '[outside](../../pages/target.md)')

  const index = new DocumentBacklinkIndex()
  const parent = await index.read(target, [root], () => true)
  assert.deepEqual(parent.documents.map(document => document.path), [path.join(root, 'references', 'source.md')], '사본이 위키 파일명 판정을 모호하게 하거나 부모 문서의 백링크에 섞이지 않는다')
  assert.equal(parent.skipped, 0)

  const opened = await index.read(path.join(worktree, 'pages', 'target.md'), [worktree], () => true)
  assert.deepEqual(opened.documents.map(document => document.path), [path.join(worktree, 'references', 'source.md')], '워크트리를 명시적 루트로 열면 해당 문서의 위키 링크를 판정한다')
  assert.equal(opened.skipped, 0)
})

test('backlinks reuse SQLite parses after reopening and check file changes and access', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-backlinks-sqlite-'))
  const target = path.join(root, 'target.md'), source = path.join(root, 'source.md')
  const database = path.join(root, 'index', 'links.sqlite')
  const first = new DocumentLinkStorage(database), reopened = new DocumentLinkStorage(database)
  t.after(async () => {
    first.close()
    reopened.close()
    await fs.rm(root, { recursive: true, force: true })
  })
  await fs.writeFile(target, 'Target')
  await fs.writeFile(source, '[target](target.md)')
  assert.deepEqual((await new DocumentBacklinkIndex(undefined, first).read(target, [root], () => true)).documents.map(doc => doc.path), [source])
  first.close()

  const index = new DocumentBacklinkIndex(undefined, reopened)
  const reads = t.mock.method(fs, 'readFile')
  assert.deepEqual((await index.read(target, [root], file => file !== source)).documents, [])
  assert.deepEqual((await index.read(target, [root], () => true)).documents.map(doc => doc.path), [source])
  assert.equal(reads.mock.callCount(), 0, 'reopening the index does not reread unchanged Markdown bodies')

  await fs.writeFile(source, 'No links')
  assert.deepEqual((await index.read(target, [root], () => true)).documents, [])
  assert.deepEqual(reads.mock.calls.map(call => call.arguments[0]), [source])
})

test('backlinks still parse Markdown when the SQLite cache cannot open', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-backlinks-no-cache-'))
  const target = path.join(root, 'target.md'), source = path.join(root, 'source.md')
  const storage = new DocumentLinkStorage(path.join(target, 'links.sqlite'))
  t.after(async () => {
    storage.close()
    await fs.rm(root, { recursive: true, force: true })
  })
  await fs.writeFile(target, 'Target')
  await fs.writeFile(source, '[target](target.md)')

  const result = await new DocumentBacklinkIndex(undefined, storage).read(target, [root], () => true)
  assert.deepEqual(result.documents.map(doc => doc.path), [source])
  assert.equal(result.skipped, 0)
})

test('page folder representatives are parents, not backlinks', async t => {
  const docs = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mew-folder-parent-')))
  t.after(() => fs.rm(docs, { recursive: true, force: true }))
  await fs.mkdir(path.join(docs, 'Home', 'Diary'), { recursive: true })
  const home = path.join(docs, 'Home', '_Home.md'), diary = path.join(docs, 'Home', 'Diary', '_Diary.md'), sns = path.join(docs, 'Home', 'SNS.md')
  await fs.writeFile(home, '---\ntitle: Home\n---\n[Diary](Diary/_Diary.md)\n[SNS](SNS.md)')
  await fs.writeFile(diary, '# Diary'); await fs.writeFile(sns, '# SNS')
  await fs.writeFile(path.join(docs, '_' + path.basename(docs) + '.md'), '[Home](Home/_Home.md)')
  const index = new DocumentBacklinkIndex()
  for (const target of [diary, sns]) {
    const result = await index.read(target, [docs], () => true)
    assert.deepEqual(result.parents, [{ path: home, title: 'Home' }])
    assert.deepEqual(result.documents, [], 'the folder parent is excluded from backlinks')
  }
  const root = await index.read(home, [docs], () => true)
  assert.deepEqual(root.parents, [], 'search roots are not folder parents')
  assert.equal(root.documents.length, 1)
  assert.deepEqual((await index.read(sns, [docs], source => source !== home)).parents, [], 'unreadable folder parents are not returned')
})
