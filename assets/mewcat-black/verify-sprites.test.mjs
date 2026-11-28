import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { MewpetSkinStore, readMewpetImage } from '../../server/mewpet-skins.ts'
import { MEWPET_ACTIONS, MEWPET_ANIMATIONS, MEWPET_MAX_PACK_BYTES, MEWPET_TRANSITIONS } from '../../shared/mewpet-skins.ts'

const root = path.dirname(fileURLToPath(import.meta.url))
const skin = JSON.parse(fs.readFileSync(path.join(root, 'skin.json'), 'utf-8'))
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf-8'))

test('all 16 Mewpet motions exist with valid PNG dimensions and pack size', () => {
  assert.equal(skin.id, 'black-cat-outline')
  assert.equal(Object.keys(skin.sprites).length, MEWPET_ANIMATIONS.length)
  assert.equal(manifest.motions.length, MEWPET_ANIMATIONS.length)

  let totalBytes = 0
  for (const action of MEWPET_ACTIONS) {
    const entry = skin.sprites[action]
    assert.ok(entry, `missing basic action ${action}`)
    assert.equal(entry.frames, 8)
    const bytes = fs.readFileSync(path.join(root, entry.file))
    totalBytes += bytes.length
    const parsed = readMewpetImage(bytes, entry.frames)
    assert.equal(parsed.mime, 'image/png')
    assert.equal(parsed.width, 1024)
    assert.equal(parsed.height, 128)
    assert.equal(parsed.frames, 8)
  }

  for (const action of MEWPET_TRANSITIONS) {
    const entry = skin.sprites[action]
    assert.ok(entry, `missing transition action ${action}`)
    assert.equal(entry.frames, 4)
    const bytes = fs.readFileSync(path.join(root, entry.file))
    totalBytes += bytes.length
    const parsed = readMewpetImage(bytes, entry.frames)
    assert.equal(parsed.mime, 'image/png')
    assert.equal(parsed.width, 512)
    assert.equal(parsed.height, 128)
    assert.equal(parsed.frames, 4)
  }

  assert.ok(totalBytes > 0 && totalBytes < MEWPET_MAX_PACK_BYTES)
})

test('MewpetSkinStore saves, lists, and serves all 16 strips cleanly', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mewcat-black-test-'))
  try {
    const store = new MewpetSkinStore(tempDir)
    const sources = Object.fromEntries(
      MEWPET_ANIMATIONS.map(action => {
        const entry = skin.sprites[action]
        return [action, { bytes: fs.readFileSync(path.join(root, entry.file)), frames: entry.frames }]
      }),
    )
    const saved = store.save(skin.id, skin.name, sources, skin.motion)
    assert.equal(saved.id, skin.id)
    assert.equal(saved.managed, true)
    assert.equal(Object.keys(saved.sprites).length, 16)

    const { skins, failed } = store.list()
    assert.equal(failed, false)
    assert.ok(skins.some(s => s.id === skin.id))

    for (const action of MEWPET_ANIMATIONS) {
      const image = store.image(skin.id, action)
      assert.equal(image.mime, 'image/png')
      assert.equal(image.height, 128)
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
})

test('preview.html references all 16 motions', () => {
  const html = fs.readFileSync(path.join(root, 'preview.html'), 'utf-8')
  for (const action of MEWPET_ANIMATIONS) {
    assert.ok(html.includes(`'${action}'`), `preview.html missing motion ${action}`)
  }
})
