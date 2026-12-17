import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseDocument } from 'yaml'
import { DocumentPages } from './document-pages.ts'
import { documentPageLabel, rewritePageLinks, pageRepresentative, pageParentCandidates } from '../shared/document-pages.ts'

function fixture(t: test.TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-pages-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const write = (file: string, body: string) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), body) }
  const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8')
  return { root, write, read, pages: new DocumentPages(root) }
}

test('new pages and representatives never get a generated description, even inside the Wiki', t => {
  const { write, read, pages } = fixture(t)
  assert.doesNotMatch(read(pages.create('', 'README').path), /^description:/m)
  write('docs/public/source.txt', '')
  write('wiki/internal/source.txt', '')
  assert.doesNotMatch(read(pages.create('docs/public', 'README').path), /^description:/m)
  assert.doesNotMatch(read('docs/public/_public.md'), /^description:/m)
  const wikiPage = read(pages.create('wiki/internal', 'README').path)
  assert.match(wikiPage, /^title: "README"$/m)
  assert.doesNotMatch(wikiPage, /^description:/m)
  assert.doesNotMatch(read('wiki/internal/_internal.md'), /^description:/m)
})

test('document page labels present slug paths as natural names', () => {
  assert.equal(documentPageLabel('development/document-pages.md'), 'Document Pages')
  assert.equal(documentPageLabel('configuration/api-reference.md'), 'API Reference')
  assert.equal(documentPageLabel('features/mewcat-assistant.md'), 'Mewpet Assistant')
  assert.equal(documentPageLabel('MOC.md'), '')
  assert.equal(documentPageLabel('Docs/my API Notes.md'), 'my API Notes')
  assert.equal(documentPageLabel('Docs/한글 문서.md'), '한글 문서')
})

test('renaming a page updates its title and generated task description while preserving body and custom properties', t => {
  const { root, write, read, pages } = fixture(t)
  const body = '# 본문\r\n\r\n[다른 문서](other.md)\r\n'
  write('old.md', '---\r\ntitle: 이전 제목\r\ndescription: "태스크: 이전 제목"\r\ndone: false\r\ntags: [유지]\r\ncustom: 보존 # 사용자 주석\r\n---\r\n' + body)
  write('other.md', '[이전](old.md)')
  const inode = fs.statSync(path.join(root, 'old.md')).ino
  const result = pages.rename('old.md', '새 제목')
  const renamed = read(result.path), fields = parseDocument(renamed.split('---')[1]).toJS()
  assert.equal(result.path, '새 제목.md')
  assert.equal(fields.title, '새 제목')
  assert.equal(fields.description, '태스크: 새 제목')
  assert.equal(fields.done, false)
  assert.deepEqual(fields.tags, ['유지'])
  assert.equal(fields.custom, '보존')
  assert.ok(renamed.includes('# 사용자 주석\r\n'))
  assert.ok(renamed.endsWith(body))
  assert.equal(fs.statSync(path.join(root, result.path)).ino, inode, 'renaming keeps inode-based task identity')
  assert.equal(read('other.md'), '[이전](%EC%83%88%20%EC%A0%9C%EB%AA%A9.md)')
})

test('renaming a child updates default parent link labels through promotion and preserves authored text', t => {
  const { write, read, pages } = fixture(t)
  const parent = 'Life/_Life.md'
  const oldHref = encodeURIComponent('생활.md')
  write(parent, `[생활](${oldHref}#day) [보기](${oldHref}) ![생활](${oldHref})\`[생활](${oldHref})\``)
  write('Life/생활.md', '# Child')
  write('other.md', `[생활](Life/${oldHref})`)
  const first = pages.rename('Life/생활.md', '생활패턴')
  const newHref = encodeURIComponent('생활패턴.md')
  assert.equal(read(parent), `[생활패턴](${newHref}#day) [보기](${newHref}) ![생활](${newHref})\`[생활](${oldHref})\``)
  assert.equal(read('other.md'), `[생활](Life/${newHref})`)
  pages.create(first.path, '메모')
  pages.rename('Life/생활패턴', '생활 [초안]')
  const next = encodeURI('생활 [초안]/_생활 [초안].md')
  assert.equal(read(parent), `[생활 \\[초안\\]](${next}#day) [보기](${next}) ![생활](${next})\`[생활](${oldHref})\``)
  pages.rename('Life/생활 [초안]', '생활 확정')
  assert.ok(read(parent).startsWith(`[생활 확정](${encodeURI('생활 확정/_생활 확정.md')}#day)`))
})

test('renaming a parent updates only its representative title and preserves authored descriptions', t => {
  const { write, read, pages } = fixture(t)
  write('old/_old.md', '---\ntitle: Old\ndescription: Authored description\n---\nParent body\n')
  write('old/child.md', '---\ntitle: Child\n---\n[Parent](_old.md)')
  const result = pages.rename('old/_old.md', 'New')
  assert.equal(result.path, 'New/_New.md')
  assert.match(read(result.path), /title: New/)
  assert.match(read(result.path), /description: Authored description/)
  assert.ok(read(result.path).endsWith('Parent body\n'))
  assert.equal(read('New/child.md'), '---\ntitle: Child\n---\n[Parent](_New.md)')
})

test('invalid frontmatter or a failed title write leaves the old name and contents intact', t => {
  const { root, write, read, pages } = fixture(t)
  const broken = '---\ntitle: [broken\n---\nBody'
  write('broken.md', broken)
  assert.throws(() => pages.rename('broken.md', 'new'), /문서 속성/)
  assert.equal(read('broken.md'), broken)
  assert.equal(fs.existsSync(path.join(root, 'new.md')), false)
  const content = '---\ntitle: Old\n---\nBody'
  write('old.md', content)
  const original = fs.writeFileSync
  let fail = true
  t.mock.method(fs, 'writeFileSync', (...args: Parameters<typeof fs.writeFileSync>) => {
    if (fail && String(args[0]) === path.join(root, 'renamed.md')) { fail = false; throw new Error('simulated title write failure') }
    return original(...args)
  })
  assert.throws(() => pages.rename('old.md', 'renamed'), /simulated title write failure/)
  assert.equal(read('old.md'), content)
  assert.equal(fs.existsSync(path.join(root, 'renamed.md')), false)
})

test('first child promotes a leaf, rebases links and preserves parent body; last child demotes it', t => {
  const { root, write, read, pages } = fixture(t)
  write('dev.md', '# Dev\n[asset](assets/file.png) [target](other.md#part)\n')
  write('MOC.md', '[dev](dev.md)\n'); write('other.md', 'Other')
  const created = pages.create('dev.md', 'access-control')
  assert.equal(created.path, 'dev/access-control.md')
  assert.deepEqual(created.moves, [{ from: 'dev.md', to: 'dev/_dev.md' }])
  assert.equal(fs.existsSync(path.join(root, 'dev.md')), false)
  assert.equal(read('dev/_dev.md'), '# Dev\n[asset](../assets/file.png) [target](../other.md#part)\n')
  assert.equal(read('MOC.md'), '[dev](dev/_dev.md)\n')
  pages.create('dev', 'nested')
  pages.create('dev/nested.md', 'child')
  assert.equal(fs.existsSync(path.join(root, 'dev/nested/_nested.md')), true)
  pages.delete('dev/nested')
  const deleted = pages.delete(created.path)
  assert.deepEqual(deleted.moves, [{ from: 'dev/_dev.md', to: 'dev.md' }])
  assert.equal(fs.existsSync(path.join(root, 'dev')), false)
  assert.equal(read('dev.md'), '# Dev\n[asset](assets/file.png) [target](other.md#part)\n')
  assert.equal(read('MOC.md'), '[dev](dev.md)\n')
})

test('legacy folder opens its MOC without mutation; modifying it normalizes the representative', t => {
  const { root, write, read, pages } = fixture(t)
  write('development/MOC.md', '# Development\n[access](access.md)\n')
  write('development/access.md', '[parent](MOC.md)')
  write('MOC.md', '[development](development/MOC.md)')
  assert.equal(pageRepresentative('development', [{ name: 'MOC.md', type: 'file' }])!.name, 'MOC.md')
  const result = pages.create('development', 'new')
  assert.equal(fs.existsSync(path.join(root, 'development/MOC.md')), false)
  assert.equal(read('development/_development.md'), '# Development\n[access](access.md)\n')
  assert.equal(read('development/access.md'), '[parent](_development.md)')
  assert.equal(read('MOC.md'), '[development](development/_development.md)')
  assert.equal(result.moves[0].from, 'development/MOC.md')
  const renamed = pages.rename('development', 'dev')
  assert.equal(renamed.path, 'dev/_dev.md')
  assert.equal(read('dev/_dev.md'), '# Development\n[access](access.md)\n')
  assert.equal(read('dev/access.md'), '[parent](_dev.md)')
  assert.equal(read('MOC.md'), '[dev](dev/_dev.md)')
})

test('automatic child names preserve existing pages and folders, including nested pages', t => {
  const { root, write, read, pages } = fixture(t)
  write('abc.md', 'Parent body')
  const first = pages.create('abc.md', '새 하위 페이지', true)
  assert.equal(first.path, 'abc/새 하위 페이지.md')
  assert.equal(read('abc/_abc.md'), 'Parent body')
  write('abc/새 하위 페이지 2/_새 하위 페이지 2.md', 'Existing folder')
  const next = pages.create('abc/_abc.md', '새 하위 페이지', true)
  assert.equal(next.path, 'abc/새 하위 페이지 3.md')
  assert.match(read(next.path), /title: "새 하위 페이지 3"/)
  assert.equal(read('abc/새 하위 페이지 2/_새 하위 페이지 2.md'), 'Existing folder')
  assert.equal(pages.create(first.path, '새 하위 페이지', true).path, 'abc/새 하위 페이지/새 하위 페이지.md')
  assert.equal(fs.existsSync(path.join(root, 'abc/새 하위 페이지/_새 하위 페이지.md')), true)
})

test('collisions, denied destinations, archives and path escapes leave source files intact', t => {
  const { root, write, read, pages } = fixture(t)
  write('dev.md', 'Keep'); write('dev/other.md', 'Other')
  assert.throws(() => pages.create('dev.md', 'child'))
  assert.equal(read('dev.md'), 'Keep')
  assert.throws(() => pages.create('../dev.md', 'child'))
  write('archives/old.md', 'Immutable')
  assert.throws(() => pages.create('archives/old.md', 'child'))
  write('private.md', 'Private')
  const denied = new DocumentPages(root, rel => !rel.startsWith('private/'))
  assert.throws(() => denied.create('private.md', 'child'))
  assert.equal(read('private.md'), 'Private')
  assert.equal(fs.readdirSync(root).some(name => name.startsWith('.page-operation-')), false)
})

test('link rewriting respects code/frontmatter, references, spaces and nested paths', () => {
  const content = '---\nexample: "[x](dev.md)"\n---\n[dev](dev.md#h) ![asset](<media/img one.png>)\n\n```md\n[dev](dev.md)\n```\n\n`[dev](dev.md)`\n\n[ref]: dev.md "title"\n'
  const result = rewritePageLinks(content, 'index.md', 'index.md', [{ from: 'dev.md', to: 'dev/_dev.md' }])
  assert.ok(result.includes('[dev](dev/_dev.md#h)'))
  assert.ok(result.includes('[ref]: dev/_dev.md "title"'))
  assert.ok(result.includes('`[dev](dev.md)`'))
  assert.ok(result.includes('example: "[x](dev.md)"'))
  assert.ok(result.includes('```md\n[dev](dev.md)\n```'))
  const moved = rewritePageLinks('[asset](<media/img one.png>)', 'dev.md', 'dev/_dev.md', [])
  assert.equal(moved, '[asset](<../media/img%20one.png>)')
  assert.equal(rewritePageLinks('[[dev#part|Dev]] `[[dev]]`', 'index.md', 'index.md', [{ from: 'dev.md', to: 'dev/_dev.md' }]), '[[dev/_dev.md#part|Dev]] `[[dev]]`')
})

test('moving the last child into a leaf promotes its destination and demotes its old parent', t => {
  const { root, write, read, pages } = fixture(t)
  write('dev/_dev.md', '[child](child.md)'); write('dev/child.md', '[parent](_dev.md) [target](../notes.md)')
  write('notes.md', 'Notes'); write('index.md', '[parent](dev/_dev.md) [child](dev/child.md) [notes](notes.md)')
  const result = pages.move('dev/child.md', 'notes.md')
  assert.equal(result.path, 'notes/child.md')
  assert.equal(fs.existsSync(path.join(root, 'dev')), false)
  assert.equal(read('dev.md'), '[child](notes/child.md)')
  assert.equal(read('notes/child.md'), '[parent](../dev.md) [target](_notes.md)')
  assert.equal(read('index.md'), '[parent](dev.md) [child](notes/child.md) [notes](notes/_notes.md)')
})

test('copying a parent keeps the original links and renames its copied representative', t => {
  const { write, read, pages } = fixture(t)
  write('dev/_dev.md', '[child](child.md) [external](../other.md)')
  write('dev/child.md', '[parent](_dev.md)'); write('other.md', '[original](dev/_dev.md)')
  const result = pages.move('dev', '', true)
  assert.equal(result.path, 'dev copy/_dev copy.md')
  assert.equal(read(result.path), '[child](child.md) [external](../other.md)')
  assert.equal(read('dev copy/child.md'), '[parent](_dev%20copy.md)')
  assert.equal(read('other.md'), '[original](dev/_dev.md)')
  const next = pages.move('dev', '', true)
  assert.equal(next.path, 'dev copy 2/_dev copy 2.md')
})

test('moving a legacy parent normalizes its representative and prevents recursive destinations', t => {
  const { write, read, pages } = fixture(t)
  write('dev/MOC.md', '[child](child.md)'); write('dev/child.md', '[parent](MOC.md)')
  write('notes/_notes.md', 'Notes'); write('index.md', '[dev](dev/MOC.md)')
  assert.throws(() => pages.move('dev', 'dev/child.md'))
  const result = pages.move('dev', 'notes')
  assert.equal(result.path, 'notes/dev/_dev.md')
  assert.equal(read(result.path), '[child](child.md)')
  assert.equal(read('notes/dev/child.md'), '[parent](_dev.md)')
  assert.equal(read('index.md'), '[dev](notes/dev/_dev.md)')
})

test('a disk failure during link writes restores the complete promotion', t => {
  const { root, write, read, pages } = fixture(t)
  write('dev.md', '[other](other.md)'); write('other.md', '[dev](dev.md)')
  const original = fs.writeFileSync
  let fail = true
  t.mock.method(fs, 'writeFileSync', (...args: Parameters<typeof fs.writeFileSync>) => {
    if (fail && String(args[0]) === path.join(root, 'other.md')) { fail = false; throw new Error('simulated disk failure') }
    return original(...args)
  })
  assert.throws(() => pages.create('dev.md', 'child'), /simulated disk failure/)
  assert.equal(read('dev.md'), '[other](other.md)')
  assert.equal(read('other.md'), '[dev](dev.md)')
  assert.equal(fs.existsSync(path.join(root, 'dev')), false)
})

test('representative conflicts discovered after a directory move or copy restore all original content', t => {
  const { root, write, read, pages } = fixture(t)
  write('dev/_dev.md', 'Parent'); write('dev/_renamed.md', 'Existing child'); write('dev/_dev copy.md', 'Copy conflict')
  assert.throws(() => pages.rename('dev', 'renamed'))
  assert.equal(read('dev/_dev.md'), 'Parent')
  assert.equal(read('dev/_renamed.md'), 'Existing child')
  assert.equal(fs.existsSync(path.join(root, 'renamed')), false)
  assert.throws(() => pages.move('dev', '', true))
  assert.equal(read('dev/_dev copy.md'), 'Copy conflict')
  assert.equal(fs.existsSync(path.join(root, 'dev copy')), false)
})


test('natural page names survive promotion, rename and demotion with valid encoded links', t => {
  const { write, read, pages } = fixture(t)
  write('my API Notes.md', '# Notes'); write('MOC.md', '[notes](<my API Notes.md#intro>)')
  const child = pages.create('my API Notes.md', '한글 가이드 (초안)')
  assert.equal(child.path, 'my API Notes/한글 가이드 (초안).md')
  pages.rename('my API Notes', '한글 API (홈)')
  assert.equal(read('MOC.md'), '[notes](<%ED%95%9C%EA%B8%80%20API%20%28%ED%99%88%29/_%ED%95%9C%EA%B8%80%20API%20%28%ED%99%88%29.md#intro>)')
  pages.delete('한글 API (홈)/한글 가이드 (초안).md')
  assert.equal(read('한글 API (홈).md'), '# Notes')
  assert.equal(read('MOC.md'), '[notes](<%ED%95%9C%EA%B8%80%20API%20%28%ED%99%88%29.md#intro>)')
})

test('page parent candidates follow the folder hierarchy without frontmatter', () => {
  const home = ['Home/_Home.md', 'Home/_MOC.md', 'Home/MOC.md']
  assert.deepEqual(pageParentCandidates('Home/Diary/_Diary.md'), home)
  assert.deepEqual(pageParentCandidates('Home/Diary/MOC.md'), home)
  assert.deepEqual(pageParentCandidates('Home/SNS.md'), home)
  assert.deepEqual(pageParentCandidates('Home/_Home.md'), [])
  assert.deepEqual(pageParentCandidates('Note.md'), [])
})
