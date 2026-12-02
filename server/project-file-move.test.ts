import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ConflictError } from './documents.ts'
import { moveProjectFile } from './project-file-move.ts'
import { WORKSPACE_PROJECT, workspaceContext } from './paths.ts'

function fixture(t: import('node:test').TestContext, run: (root: string) => void) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-file-move-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const docsDir = '.mew/docs'
  for (const dir of [docsDir, 'assets', 'archives']) fs.mkdirSync(path.join(root, dir), { recursive: true })
  workspaceContext.run({ root, docsDir, docsRoot: path.join(root, docsDir), account: null }, () => run(root))
}

test('moving project assets repairs nested Documents and other writable Markdown, then moving a document rebases its image', t => {
  fixture(t, root => {
    const write = (name: string, value: string) => fs.writeFileSync(path.join(root, name), value)
    const read = (name: string) => fs.readFileSync(path.join(root, name), 'utf8')
    write('assets/shot.png', 'original')
    write('.mew/docs/page.md', '![photo](../../assets/shot.png "title")')
    for (const file of ['README.md', 'private.md', 'archives/log.md']) write(file, '![shot](assets/shot.png)')
    const binary = Buffer.concat([Buffer.from([0xff]), Buffer.from('![shot](assets/shot.png)')])
    fs.writeFileSync(path.join(root, 'binary.md'), binary)
    const canEdit = (rel: string) => rel !== 'private.md'
    const first = moveProjectFile(WORKSPACE_PROJECT, 'assets', 'images', canEdit)
    assert.deepEqual(new Set(first.changed), new Set(['assets', 'images', '.mew/docs/page.md', 'README.md']))
    assert.equal(read('README.md'), '![shot](images/shot.png)')
    assert.deepEqual(fs.readFileSync(path.join(root, 'binary.md')), binary)
    assert.equal(read('private.md'), '![shot](assets/shot.png)')
    assert.equal(read('archives/log.md'), '![shot](assets/shot.png)')
    assert.equal(read('.mew/docs/page.md'), '![photo](../../images/shot.png "title")')
    moveProjectFile(WORKSPACE_PROJECT, '.mew/docs/page.md', 'page.md', canEdit)
    assert.equal(read('page.md'), '![photo](images/shot.png "title")')
    assert.equal(read('images/shot.png'), 'original')
    assert.ok(fs.statSync(path.join(root, '.mew/docs')).isDirectory())
  })
})

test('a link write failure restores the original filename and already rewritten documents', t => {
  fixture(t, root => {
    const original = '![original](assets/shot.png)'
    for (const name of ['a.md', 'b.md']) fs.writeFileSync(path.join(root, name), original)
    fs.writeFileSync(path.join(root, 'assets/shot.png'), 'image')
    const write = fs.writeFileSync
    let count = 0
    t.mock.method(fs, 'writeFileSync', (file: string, data: string) => {
      if (++count === 2) throw new Error('disk full')
      write(file, data)
    })
    assert.throws(() => moveProjectFile(WORKSPACE_PROJECT, 'assets/shot.png', 'assets/moved.png', () => true), /disk full/)
    assert.equal(fs.readFileSync(path.join(root, 'assets/shot.png'), 'utf8'), 'image')
    assert.equal(fs.existsSync(path.join(root, 'assets/moved.png')), false)
    for (const file of ['a.md', 'b.md']) assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), original)
    assert.throws(() => moveProjectFile(WORKSPACE_PROJECT, 'a.md', 'b.md', () => true), ConflictError)
  })
})
