import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  MEWPET_ACTIONS,
  MEWPET_ANIMATIONS,
  MEWPET_MAX_FILE_BYTES,
  MEWPET_MAX_PACK_BYTES,
  MEWPET_TRANSITIONS,
  validMewpetSkinId,
} from '../../shared/mewpet-skins.ts';
import { parseMewpetMotion, validateMewpetMotionSprites } from '../../shared/mewpet-motion.ts';
import { MewpetSkinStore, readMewpetImage } from '../../server/mewpet-skins.ts';

const execFileAsync = promisify(execFile);
const packDir = path.dirname(fileURLToPath(import.meta.url));

test('simple-black-cat manifest and all 16 strips satisfy Mewpet skin & motion contracts', async () => {
  const manifest = JSON.parse(await readFile(path.join(packDir, 'skin.json'), 'utf8'));
  assert.equal(validMewpetSkinId(manifest.id), true);
  assert.equal(manifest.id, 'simple-black-cat');
  assert.ok(manifest.name.length >= 1 && manifest.name.length <= 40);

  const parsedMotion = parseMewpetMotion(manifest.motion);
  assert.ok(parsedMotion, 'skin.json motion block should parse cleanly');

  const spriteSpecs = {};
  let totalBytes = 0;

  for (const action of MEWPET_ANIMATIONS) {
    const spec = manifest.sprites[action];
    assert.ok(spec, `missing sprite entry for ${action}`);
    const expectedFrames = MEWPET_ACTIONS.includes(action) ? 8 : 2;
    assert.equal(spec.frames, expectedFrames, `${action} must have ${expectedFrames} frames`);

    const bytes = await readFile(path.join(packDir, spec.file));
    assert.ok(bytes.length <= MEWPET_MAX_FILE_BYTES, `${action} exceeds per-file byte limit`);
    totalBytes += bytes.length;

    const img = readMewpetImage(bytes, spec.frames);
    assert.equal(img.mime, 'image/png');
    assert.equal(img.height, 128, `${action} height must be 128px`);
    assert.equal(img.width, expectedFrames * 128, `${action} width must be ${expectedFrames * 128}px`);
    assert.equal(img.frames, expectedFrames);
    spriteSpecs[action] = { frames: spec.frames };
  }

  assert.ok(totalBytes <= MEWPET_MAX_PACK_BYTES, `pack bytes ${totalBytes} exceeds limit`);
  assert.equal(validateMewpetMotionSprites(spriteSpecs, parsedMotion), true);
});

test('simple-black-cat frames have non-empty art, clear margins, grounded alignment, and distinct transitions', async () => {
  const script = `
import json
from pathlib import Path
from PIL import Image
import numpy as np

pack = Path(${JSON.stringify(packDir)})
basic = ${JSON.stringify(MEWPET_ACTIONS)}
transitions = ${JSON.stringify(MEWPET_TRANSITIONS)}
grounded = ['idle', 'walk', 'run', 'love', 'idle-walk', 'walk-idle', 'idle-run', 'run-idle', 'walk-run', 'run-walk', 'landing']

results = {}
for action in basic + transitions:
    img = Image.open(pack / 'strips' / f'{action}.png').convert('RGBA')
    n = img.width // 128
    frames = [np.asarray(img.crop((i * 128, 0, (i + 1) * 128, 128))) for i in range(n)]
    non_empty = []
    borders_clear = True
    max_ys = []
    for arr in frames:
        alpha = arr[..., 3]
        mask = alpha >= 16
        non_empty.append(int(mask.sum()))
        if (alpha[0, :] >= 16).any() or (alpha[-1, :] >= 16).any() or (alpha[:, 0] >= 16).any() or (alpha[:, -1] >= 16).any():
            borders_clear = False
        ys = np.nonzero(mask)[0]
        max_ys.append(int(ys.max()) if len(ys) else 0)
    diff = float(np.mean(np.abs(frames[0].astype(np.float32) - frames[1].astype(np.float32)))) if n == 2 else 0.0
    results[action] = {
        'frames': n,
        'min_pixels': min(non_empty),
        'borders_clear': borders_clear,
        'max_y': max(max_ys),
        'transition_diff': diff,
    }

print(json.dumps(results))
`;
  const { stdout } = await execFileAsync('python3', ['-c', script]);
  const results = JSON.parse(stdout);
  const idleGround = results.idle.max_y;

  for (const action of MEWPET_ANIMATIONS) {
    const r = results[action];
    assert.ok(r.min_pixels > 1500, `${action} has an empty or tiny frame (${r.min_pixels}px)`);
    assert.equal(r.borders_clear, true, `${action} clips against cell boundary`);
  }

  for (const action of MEWPET_TRANSITIONS) {
    assert.ok(
      results[action].transition_diff >= 10,
      `${action} transition frames are too similar (diff=${results[action].transition_diff})`,
    );
  }

  const groundedActions = [
    'idle', 'walk', 'run', 'love',
    'idle-walk', 'walk-idle', 'idle-run', 'run-idle', 'walk-run', 'run-walk', 'landing',
  ];
  for (const action of groundedActions) {
    assert.ok(
      Math.abs(results[action].max_y - idleGround) <= 2,
      `${action} ground baseline ${results[action].max_y} drifts from idle ${idleGround}`,
    );
  }
});

test('simple-black-cat installs cleanly into MewpetSkinStore and serves all 16 strips', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'mewpet-simple-black-cat-'));
  try {
    const manifest = JSON.parse(await readFile(path.join(packDir, 'skin.json'), 'utf8'));
    const sources = {};
    for (const action of MEWPET_ANIMATIONS) {
      const spec = manifest.sprites[action];
      sources[action] = {
        bytes: await readFile(path.join(packDir, spec.file)),
        mimeType: 'image/png',
        frames: spec.frames,
      };
    }

    const store = new MewpetSkinStore(tmpDir);
    const saved = await store.save(manifest.id, manifest.name, sources, manifest.motion);
    assert.equal(saved.id, 'simple-black-cat');
    assert.equal(Object.keys(saved.sprites).length, 16);

    const listed = await store.list();
    assert.equal(listed.failed, false);
    const found = listed.skins.find((s) => s.id === 'simple-black-cat');
    assert.ok(found, 'saved skin should appear in store.list()');
    assert.equal(found.name, manifest.name);
    assert.equal(Object.keys(found.sprites).length, 16);

    for (const action of MEWPET_ANIMATIONS) {
      const img = await store.image('simple-black-cat', action);
      assert.ok(img && img.bytes.length > 0, `store.image failed for ${action}`);
      assert.equal(img.mime, 'image/png');
    }
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});
