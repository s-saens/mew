import { useSyncExternalStore } from 'react'
import {
  parseMewpetMotion,
  requiredMewpetAction,
  type MewpetMotion,
  type MewpetStride,
} from '../../shared/mewpet-motion.ts'
import {
  MEWCAT_ALL_SPRITE_ACTIONS,
  type MewcatAnimation,
  type SpriteSkin,
  type SpriteStrip,
} from './mewcat-sprites.ts'

export type MewcatDraftPreview = {
  sprites: Partial<Record<MewcatAnimation, SpriteStrip>>
  removed: Partial<Record<MewcatAnimation, true>>
  motion: MewpetMotion
}

export type MewcatDraftPreviewInput = {
  movementSpeed: string
  stride?: MewpetStride
  actions: Record<MewcatAnimation, { duration: string; enabled: boolean; hasImage: boolean }>
}

type PreviewListener = (request?: MewcatAnimation) => void

let currentDraftPreview: MewcatDraftPreview | null = null
const draftListeners = new Set<() => void>()
const previewListeners = new Set<PreviewListener>()

export function getMewcatDraftPreview(): MewcatDraftPreview | null {
  return currentDraftPreview
}

export function setMewcatDraftPreview(preview: MewcatDraftPreview | null): void {
  if (currentDraftPreview === preview) return
  currentDraftPreview = preview
  for (const listener of draftListeners) listener()
  for (const listener of previewListeners) listener()
}

export function requestMewcatMotion(action: MewcatAnimation): void {
  for (const listener of previewListeners) listener(action)
}

export function subscribeMewcatPreview(listener: PreviewListener): () => void {
  previewListeners.add(listener)
  return () => { previewListeners.delete(listener) }
}

export function useMewcatDraftPreview(): MewcatDraftPreview | null {
  return useSyncExternalStore(
    listener => {
      draftListeners.add(listener)
      return () => { draftListeners.delete(listener) }
    },
    getMewcatDraftPreview,
    () => null,
  )
}

export function buildMewcatDraftPreview(
  draft: MewcatDraftPreviewInput,
  strips: Partial<Record<MewcatAnimation, SpriteStrip>>,
  baseMotion?: MewpetMotion,
): MewcatDraftPreview {
  const fallback = parseMewpetMotion(baseMotion)
  const rawSpeed = Number(draft.movementSpeed)
  const movementSpeed = Number.isFinite(rawSpeed) && rawSpeed >= 0.1 && rawSpeed <= 5
    ? rawSpeed
    : fallback.movementSpeed
  const durations = {} as Record<MewcatAnimation, number>
  const enabled = {} as Record<MewcatAnimation, boolean>
  const sprites: Partial<Record<MewcatAnimation, SpriteStrip>> = {}
  const removed: Partial<Record<MewcatAnimation, true>> = {}
  for (const action of MEWCAT_ALL_SPRITE_ACTIONS) {
    const entry = draft.actions[action]
    const ms = Math.round(Number(entry.duration) * 1000)
    durations[action] = Number.isFinite(ms) && ms >= 50 && ms <= 60000
      ? ms
      : fallback.durations[action]
    enabled[action] = requiredMewpetAction(action) ? true : entry.enabled && entry.hasImage
    const strip = strips[action]
    if (strip) sprites[action] = strip
    else if (!entry.hasImage) removed[action] = true
  }
  return {
    sprites,
    removed,
    motion: { movementSpeed, durations, enabled, ...(draft.stride ? { stride: draft.stride } : {}) },
  }
}

export function resolveMewcatPreviewSkin(baseSkin: SpriteSkin | undefined, preview: MewcatDraftPreview | null): SpriteSkin | undefined {
  if (!baseSkin || !preview) return baseSkin
  const sprites = { ...baseSkin.sprites }
  const enabled = { ...preview.motion.enabled }
  for (const action of MEWCAT_ALL_SPRITE_ACTIONS) {
    const strip = preview.sprites[action]
    if (strip) {
      sprites[action] = strip
    } else if (preview.removed[action] && !requiredMewpetAction(action)) {
      delete sprites[action]
    }
    if (!requiredMewpetAction(action) && !sprites[action]) {
      enabled[action] = false
    }
  }
  return {
    ...baseSkin,
    motion: { ...preview.motion, enabled },
    sprites,
  }
}
