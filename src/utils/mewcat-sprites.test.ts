import assert from 'node:assert/strict'
import test from 'node:test'
import { MEWCAT_CYCLE_MS, MEWCAT_SPRITE_ACTIONS, MEWCAT_TRANSITION_ACTIONS, roamActivity, spriteAction, spriteFrameAt, transitionAction, validSpriteDimensions, type SpriteStrip } from './mewcat-sprites.ts'
import { paintSpriteFrame, spriteSheetLayout } from './mewcat-sprite-render.ts'

test('variable frame counts play every frame once in the same fixed cycle', () => {
  for (const action of MEWCAT_SPRITE_ACTIONS) for (const count of [1, 5, 8, 10, 256]) {
    const duration = MEWCAT_CYCLE_MS[action]
    const seen = Array.from({ length: count }, (_, frame) => spriteFrameAt(action, (frame + 0.5) * duration / count, count))
    assert.deepEqual(seen, Array.from({ length: count }, (_, frame) => frame))
    assert.equal(spriteFrameAt(action, duration - 0.001, count), count - 1)
    assert.equal(spriteFrameAt(action, duration, count), 0)
  }
})

test('ascent and descent have separate strips; landing uses the descent ending', () => {
  assert.equal(spriteAction('jump'), 'jump')
  assert.equal(spriteAction('fall'), 'fall')
  assert.equal(spriteAction('land'), 'fall')
  assert.deepEqual([0, 280].map(time => spriteFrameAt('fall', time, 4)), [0, 2])
  assert.deepEqual([0, 120].map(time => spriteFrameAt('land', time, 4)), [2, 3])
  for (const action of ['fall', 'land'] as const) for (const frames of [1, 3, 10]) {
    assert.ok(spriteFrameAt(action, 50, frames) < frames)
  }
})

test('sprite strips require equal-sized frames and reject invalid frame counts and dimensions', () => {
  assert.equal(validSpriteDimensions(1000, 100, 10), true)
  assert.equal(validSpriteDimensions(1000, 100, 11), false)
  for (const count of [0, -1, 2.5, 257, NaN, Infinity]) assert.equal(validSpriteDimensions(1000, 100, count), false)
  assert.equal(validSpriteDimensions(10, 10, 20), false)
  assert.equal(validSpriteDimensions(32768, 4096, 256), false)
})

test('nine optional transitions play once, retaining their last frame after completion', () => {
  assert.equal(MEWCAT_SPRITE_ACTIONS.length, 7)
  assert.equal(MEWCAT_TRANSITION_ACTIONS.length, 9)
  for (const action of MEWCAT_TRANSITION_ACTIONS) for (const frames of [1, 2, 5, 8, 256]) {
    const duration = MEWCAT_CYCLE_MS[action]
    assert.deepEqual(Array.from({ length: frames }, (_, index) => spriteFrameAt(action, (index + 0.5) * duration / frames, frames)), Array.from({ length: frames }, (_, index) => index))
    assert.equal(spriteFrameAt(action, duration, frames), frames - 1)
    assert.equal(spriteFrameAt(action, duration * 2, frames), frames - 1)
  }
})

test('ground transitions are directional; takeoff, apex and landing follow physical state', () => {
  for (const from of ['idle', 'walk', 'run'] as const) for (const to of ['idle', 'walk', 'run'] as const) {
    assert.equal(transitionAction(from, to), from === to ? undefined : `${from}-${to}`)
  }
  assert.equal(transitionAction('idle', 'takeoff'), 'takeoff')
  assert.equal(transitionAction('takeoff', 'jump'), undefined)
  assert.equal(transitionAction('struggle', 'jump'), undefined, 'throwing does not play a grounded takeoff')
  assert.equal(transitionAction('jump', 'fall'), 'apex')
  assert.equal(transitionAction('fall', 'land'), 'landing')
  assert.equal(transitionAction('fall', 'struggle'), undefined, 'catching interrupts flight immediately')
})

test('roaming occasionally jumps, while reduced motion keeps autonomous activity on the floor', () => {
  assert.deepEqual([0, 0.4, 0.7, 0.89, 0.9, 0.99].map(value => roamActivity(value)), ['idle', 'walk', 'run', 'run', 'jump', 'jump'])
  assert.equal(roamActivity(0.99, true), 'run')
})

test('spriteSheetLayout maps standalone strips and shared atlas slices without bleed', () => {
  const standalone: SpriteStrip = {
    blob: new Blob(),
    src: 'blob:walk',
    width: 1024,
    height: 128,
    frames: 8,
    hitPaths: Array(8).fill('M0 0h1v1h-1z'),
    bottomPadding: 0,
  }
  assert.deepEqual(spriteSheetLayout(standalone, 3), {
    frameWidth: 128,
    href: 'blob:walk',
    width: 1024,
    height: 128,
    x: -384,
    y: 0,
    clipPath: 'inset(0px 512px 0px 384px)',
  })

  const transition: SpriteStrip = {
    ...standalone,
    src: 'blob:walk-run',
    width: 256,
    frames: 2,
    hitPaths: ['M1 1h2v2h-2z', 'M2 2h2v2h-2z'],
    atlas: { src: 'blob:atlas', width: 1024, height: 2078, y: 1040 },
  }
  assert.deepEqual(spriteSheetLayout(transition, 1), {
    frameWidth: 128,
    href: 'blob:atlas',
    width: 1024,
    height: 2078,
    x: -128,
    y: -1040,
    clipPath: 'inset(1040px 768px 910px 128px)',
  })
})

test('paintSpriteFrame switches actions inside a shared atlas without rewriting image href', () => {
  const makeNode = () => {
    const attrs = new Map<string, string>()
    const setCounts = new Map<string, number>()
    return {
      attrs,
      setCounts,
      style: { clipPath: '' },
      getAttribute: (name: string) => attrs.get(name) ?? null,
      setAttribute: (name: string, value: string) => {
        attrs.set(name, value)
        setCounts.set(name, (setCounts.get(name) ?? 0) + 1)
      },
    }
  }
  const svgAttrs = new Map<string, string>()
  const image = makeNode()
  const group = makeNode()
  const path = makeNode()
  const svg = {
    dataset: {} as Record<string, string>,
    getAttribute: (name: string) => svgAttrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => { svgAttrs.set(name, value) },
    querySelector: (selector: string) => selector === 'image' ? image : selector === 'g' ? group : path,
  } as unknown as SVGSVGElement

  const walk: SpriteStrip = {
    blob: new Blob(), src: 'blob:walk', width: 1024, height: 128, frames: 8,
    hitPaths: Array.from({ length: 8 }, (_, i) => `M${i} 0h1v1h-1z`), bottomPadding: 0,
    atlas: { src: 'blob:atlas-1', width: 1024, height: 388, y: 0 },
  }
  const walkRun: SpriteStrip = {
    blob: new Blob(), src: 'blob:walk-run', width: 256, height: 128, frames: 2,
    hitPaths: ['M10 0h1v1h-1z', 'M11 0h1v1h-1z'], bottomPadding: 0,
    atlas: { src: 'blob:atlas-1', width: 1024, height: 388, y: 130 },
  }
  const draftRun: SpriteStrip = {
    blob: new Blob(), src: 'blob:draft-run', width: 1024, height: 128, frames: 8,
    hitPaths: Array.from({ length: 8 }, (_, i) => `M${20 + i} 0h1v1h-1z`), bottomPadding: 0,
  }

  paintSpriteFrame(svg, walk, 0, 'walk')
  paintSpriteFrame(svg, walk, 1, 'walk')
  paintSpriteFrame(svg, walkRun, 0, 'walk-run')
  paintSpriteFrame(svg, walkRun, 1, 'walk-run')

  assert.equal(image.getAttribute('href'), 'blob:atlas-1')
  assert.equal(image.setCounts.get('href'), 1, 'href is written once for the shared skin atlas')
  assert.equal(svg.dataset.source, 'blob:walk-run')
  assert.equal(svg.dataset.frame, '1')
  assert.equal(image.getAttribute('x'), '-128')
  assert.equal(image.getAttribute('y'), '-130')
  assert.equal(image.style.clipPath, 'inset(130px 768px 130px 128px)')
  assert.equal(path.getAttribute('d'), 'M11 0h1v1h-1z')

  paintSpriteFrame(svg, draftRun, 2, 'run')
  assert.equal(image.getAttribute('href'), 'blob:draft-run')
  assert.equal(image.setCounts.get('href'), 2, 'standalone draft override switches href cleanly')
  assert.equal(image.getAttribute('y'), '0')
  assert.equal(image.style.clipPath, 'inset(0px 640px 0px 256px)')
})
