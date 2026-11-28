#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MewpetSkinStore, MEWPET_SKINS_DIR } from '../../server/mewpet-skins.ts'
import { MEWPET_ANIMATIONS } from '../../shared/mewpet-skins.ts'

const root = path.dirname(fileURLToPath(import.meta.url))
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'skin.json'), 'utf-8'))

const sources = {}
let totalBytes = 0
for (const action of MEWPET_ANIMATIONS) {
  const entry = manifest.sprites[action]
  if (!entry) continue
  const bytes = fs.readFileSync(path.join(root, entry.file))
  totalBytes += bytes.length
  sources[action] = { bytes, frames: entry.frames }
}

const store = new MewpetSkinStore(MEWPET_SKINS_DIR)
const saved = store.save(manifest.id, manifest.name, sources, manifest.motion)
const listed = store.list()

console.log(JSON.stringify({
  installedDir: MEWPET_SKINS_DIR,
  id: saved.id,
  name: saved.name,
  managed: saved.managed,
  animationCount: Object.keys(saved.sprites).length,
  totalBytes,
  storeSkinIds: listed.skins.map(s => s.id),
  failedPacks: listed.failed,
}, null, 2))
