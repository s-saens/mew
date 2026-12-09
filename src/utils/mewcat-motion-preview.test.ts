import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { mewpetMotionEnabled, parseMewpetMotion } from '../../shared/mewpet-motion.ts'
import { MEWCAT_ALL_SPRITE_ACTIONS, type MewcatAnimation, type SpriteSkin, type SpriteStrip } from './mewcat-sprites.ts'
import {
  buildMewcatDraftPreview,
  getMewcatDraftPreview,
  requestMewcatMotion,
  resolveMewcatPreviewSkin,
  setMewcatDraftPreview,
  subscribeMewcatPreview,
  type MewcatDraftPreviewInput,
} from './mewcat-motion-preview.ts'

function strip(name: string, frames = 8): SpriteStrip {
  return {
    blob: new Blob([name]),
    src: `blob:${name}`,
    width: frames * 128,
    height: 128,
    frames,
    hitPaths: Array.from({ length: frames }, () => 'M0 0h128v128H0Z'),
    bottomPadding: 4,
  }
}

function baseSkin(): SpriteSkin {
  return {
    id: 'capybara',
    name: '카피바라',
    motion: parseMewpetMotion({ movementSpeed: 1, durations: { walk: 880, run: 340 }, stride: { walk: 64, run: 128 } }),
    sprites: {
      idle: strip('base-idle'),
      walk: strip('base-walk'),
      run: strip('base-run'),
      jump: strip('base-jump'),
      fall: strip('base-fall'),
      love: strip('base-love'),
      struggle: strip('base-struggle'),
      'walk-run': strip('base-walk-run', 2),
      takeoff: strip('base-takeoff', 2),
    },
  }
}

function draftInput(overrides?: Partial<{
  movementSpeed: string
  actions: Partial<Record<MewcatAnimation, { duration?: string; enabled?: boolean; hasImage?: boolean }>>
}>): MewcatDraftPreviewInput {
  const motion = parseMewpetMotion()
  const actions = {} as MewcatDraftPreviewInput['actions']
  for (const action of MEWCAT_ALL_SPRITE_ACTIONS) {
    const custom = overrides?.actions?.[action]
    actions[action] = {
      duration: custom?.duration ?? String(motion.durations[action] / 1000),
      enabled: custom?.enabled ?? true,
      hasImage: custom?.hasImage ?? true,
    }
  }
  return {
    movementSpeed: overrides?.movementSpeed ?? '1',
    actions,
  }
}

describe('mewcat-motion-preview', () => {
  it('merges unsaved draft strips, durations, and movement speed over the active skin', () => {
    const base = baseSkin()
    const customWalk = strip('draft-walk', 10)
    const draft = buildMewcatDraftPreview(
      draftInput({
        movementSpeed: '2.5',
        actions: {
          walk: { duration: '1.6', enabled: true, hasImage: true },
          'walk-run': { hasImage: false },
          takeoff: { duration: '0.4', enabled: true, hasImage: true },
        },
      }),
      { walk: customWalk },
      base.motion,
    )
    const resolved = resolveMewcatPreviewSkin(base, draft)!
    assert.equal(resolved.sprites.walk, customWalk)
    assert.equal(resolved.sprites.idle, base.sprites.idle)
    assert.equal(resolved.sprites['walk-run'], undefined, 'removed optional transition is excluded from preview')
    assert.equal(resolved.motion.movementSpeed, 2.5)
    assert.equal(resolved.motion.durations.walk, 1600)
    assert.equal(resolved.motion.durations.takeoff, 400)
    assert.equal(resolved.motion.enabled['walk-run'], false, 'missing optional sprite is disabled in resolved preview')
  })

  it('falls back safely when draft numeric inputs are temporarily invalid or new skin lacks required strips', () => {
    const base = baseSkin()
    const newWalk = strip('new-walk', 10)
    const draft = buildMewcatDraftPreview(
      draftInput({
        movementSpeed: '',
        actions: {
          idle: { duration: '0', hasImage: false },
          walk: { duration: '1.2', hasImage: true },
          run: { enabled: true, hasImage: false },
          jump: { enabled: true, hasImage: false },
          fall: { enabled: true, hasImage: false },
          love: { enabled: true, hasImage: false },
          struggle: { enabled: false, hasImage: false },
        },
      }),
      { walk: newWalk },
      base.motion,
    )
    const resolved = resolveMewcatPreviewSkin(base, draft)!
    assert.equal(resolved.motion.movementSpeed, 1)
    assert.equal(resolved.motion.durations.idle, 880)
    assert.equal(resolved.motion.durations.walk, 1200)
    assert.equal(resolved.motion.enabled.struggle, true, 'required actions stay enabled')
    assert.equal(resolved.sprites.idle, base.sprites.idle, 'missing required strips fall back to base skin')
    assert.equal(resolved.sprites.walk, newWalk)
    assert.equal(resolved.sprites.run, undefined)
    assert.equal(resolved.motion.enabled.run, false, 'unattached optional motions are disabled until provided')
    assert.equal(resolved.motion.enabled.jump, false)
    assert.equal(mewpetMotionEnabled('takeoff', draft.motion), false, 'dependent transitions disable when basic motion lacks an image')
  })

  it('delivers draft preview updates synchronously before motion requests', () => {
    const events: string[] = []
    const unsubscribe = subscribeMewcatPreview(action => {
      events.push(`${action ?? 'preview'}:${getMewcatDraftPreview()?.motion.movementSpeed ?? 'none'}`)
    })
    try {
      const preview = buildMewcatDraftPreview(draftInput({ movementSpeed: '3' }), {})
      setMewcatDraftPreview(preview)
      requestMewcatMotion('walk')
      setMewcatDraftPreview(null)
      assert.deepEqual(events, ['preview:3', 'walk:3', 'preview:none'])
    } finally {
      setMewcatDraftPreview(null)
      unsubscribe()
    }
  })
})
