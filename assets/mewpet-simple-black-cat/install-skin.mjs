#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MEWPET_ANIMATIONS } from '../../shared/mewpet-skins.ts';
import { MEWPET_SKINS_DIR, MewpetSkinStore } from '../../server/mewpet-skins.ts';

const packDir = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(await readFile(path.join(packDir, 'skin.json'), 'utf8'));

const sources = {};
for (const action of MEWPET_ANIMATIONS) {
  const spec = manifest.sprites[action];
  if (!spec?.file) continue;
  const bytes = await readFile(path.join(packDir, spec.file));
  sources[action] = {
    bytes,
    mimeType: 'image/png',
    frames: spec.frames,
  };
}

const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : MEWPET_SKINS_DIR;
const store = new MewpetSkinStore(targetDir);
const saved = await store.save(manifest.id, manifest.name, sources, manifest.motion);
const listed = await store.list();

console.log(`Installed Mewpet skin "${saved.id}" (${saved.name}) into ${targetDir}`);
console.log(`Animations installed: ${Object.keys(saved.sprites).length}/16`);
console.log(`Store list failed=${listed.failed}, total skins=${listed.skins.length}: ${listed.skins.map((s) => s.id).join(', ')}`);
