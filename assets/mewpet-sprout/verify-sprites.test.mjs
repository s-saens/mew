import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { MewpetSkinStore, readMewpetImage } from '../../server/mewpet-skins.ts'
import { MEWPET_ACTIONS, MEWPET_ANIMATIONS, MEWPET_TRANSITIONS } from '../../shared/mewpet-skins.ts'
import { parseMewpetMotion } from '../../shared/mewpet-motion.ts'

const root = path.dirname(fileURLToPath(import.meta.url))
const skin = JSON.parse(fs.readFileSync(path.join(root, 'skin.json'), 'utf-8'))

test('basic motions have 8 frames, transitions 2, all 128px cells', () => {
  for (const action of MEWPET_ANIMATIONS) {
    const entry = skin.sprites[action]
    const frames = MEWPET_ACTIONS.includes(action) ? 8 : 2
    assert.equal(entry?.frames, frames, action)
    const image = readMewpetImage(fs.readFileSync(path.join(root, entry.file)), frames)
    assert.equal(image.mime, 'image/png')
    assert.deepEqual([image.width, image.height], [128 * frames, 128], action)
  }
  assert.equal(MEWPET_TRANSITIONS.every(action => skin.sprites[action]), true)
  parseMewpetMotion(skin.motion)
})

test('store accepts the pack and serves every strip', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mewpet-sprout-'))
  try {
    const store = new MewpetSkinStore(dir, path.join(dir, 'none'))
    const sources = Object.fromEntries(MEWPET_ANIMATIONS.map(action => [action, {
      bytes: fs.readFileSync(path.join(root, skin.sprites[action].file)), frames: skin.sprites[action].frames,
    }]))
    const saved = store.save(skin.id, skin.name, sources, skin.motion)
    assert.equal(Object.keys(saved.sprites).length, MEWPET_ANIMATIONS.length)
    assert.deepEqual(saved.motion.stride, skin.motion.stride)
    assert.equal(store.list().failed, false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
