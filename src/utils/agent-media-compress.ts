import { AGENT_IMAGE_MIME_TYPES, guessAttachmentMimeType } from '../../shared/agent-attachment.ts'
import { attachmentKind } from './agent-attachments.ts'
import { muxWebm, type WebmBlock } from './webm-muxer.ts'

export type PrepMediaKind = 'image' | 'video' | 'audio'
export type MediaPresetId = 'optimal' | 'compact' | 'high' | 'original' | 'custom'

export interface ImagePrepSettings {
  preset: MediaPresetId
  scalePercent: number
  quality: number
}

export interface VideoPrepSettings {
  preset: MediaPresetId
  scalePercent: number
  quality: number
  fps: number
  speed: number
  mute: boolean
  trimStart: number
  trimEnd: number
}

export interface AudioPrepSettings {
  preset: MediaPresetId
  quality: number
  trimStart: number
  trimEnd: number
}

export type MediaPrepSettings = ImagePrepSettings | VideoPrepSettings | AudioPrepSettings

export interface MediaProbeInfo {
  kind: PrepMediaKind
  width: number
  height: number
  duration: number
  decodable: boolean
  animatedOrVector: boolean
  waveform: number[] | null
  /** Source frame rate for video (0 when unknown). */
  fps?: number
}

export interface ProcessedMediaResult {
  file: File
  width: number
  height: number
  duration: number
  keptOriginal: boolean
  originalWasSmaller?: boolean
}

export const IMAGE_SCALE_MIN = 10
export const VIDEO_SCALE_MIN = 25
export const QUALITY_MIN = 20
export const QUALITY_MAX = 100
export const VIDEO_FPS_MIN = 5
export const VIDEO_FPS_FALLBACK_MAX = 30
export const VIDEO_FPS_CAP = 60
export const VIDEO_SPEED_MIN = 0.25
export const VIDEO_SPEED_MAX = 4

/** Highest selectable output fps: the detected source rate, else 30. */
export function videoMaxFps(sourceFps: number | undefined): number {
  if (!sourceFps || !Number.isFinite(sourceFps) || sourceFps <= 0) return VIDEO_FPS_FALLBACK_MAX
  return Math.max(VIDEO_FPS_MIN, Math.min(VIDEO_FPS_CAP, Math.round(sourceFps)))
}
export const MIN_TRIM_DURATION_SEC = 0.2

const IMAGE_PRESET_EDGE: Record<'optimal' | 'compact' | 'high', number> = {
  optimal: 1568,
  compact: 1024,
  high: 2560,
}

const IMAGE_PRESET_QUALITY: Record<'optimal' | 'compact' | 'high', number> = {
  optimal: 75,
  compact: 50,
  high: 88,
}

const VIDEO_PRESET_EDGE: Record<'optimal' | 'compact' | 'high', number> = {
  optimal: 1280,
  compact: 854,
  high: 1920,
}

const VIDEO_PRESET_CONFIG: Record<'optimal' | 'compact' | 'high', { quality: number; fps: number }> = {
  optimal: { quality: 60, fps: 15 },
  compact: { quality: 35, fps: 10 },
  high: { quality: 82, fps: 24 },
}

const AUDIO_PRESET_QUALITY: Record<'optimal' | 'compact' | 'high', number> = {
  optimal: 45,
  compact: 20,
  high: 85,
}

const MAX_WAVEFORM_DECODE_BYTES = 80 * 1024 * 1024
const PROBE_TIMEOUT_MS = 6000
/** One delta frame matches the complete encode's quality; each extra lead frame costs a slow source seek. */
const PREVIEW_LEAD_FRAMES = 1

export function prepMediaKind(file: Pick<File, 'type' | 'name'>): PrepMediaKind | null {
  const kind = attachmentKind(file.type || guessAttachmentMimeType(file.name), file.name)
  return kind === 'image' || kind === 'video' || kind === 'audio' ? kind : null
}

export function isVectorOrAnimatedImage(file: Pick<File, 'type' | 'name'>): boolean {
  const mime = (file.type || guessAttachmentMimeType(file.name)).toLowerCase()
  return mime === 'image/gif' || mime === 'image/svg+xml'
}

export function clampPercent(value: number, min: number, max = 100): number {
  if (!Number.isFinite(value)) return max
  return Math.max(min, Math.min(max, Math.round(value)))
}

/** Never upscales: always returns a percentage in [IMAGE_SCALE_MIN, 100]. */
export function defaultImageScalePercent(width: number, height: number, preset: 'optimal' | 'compact' | 'high' | 'original'): number {
  if (preset === 'original' || width <= 0 || height <= 0) return 100
  const maxEdge = Math.max(width, height)
  const target = IMAGE_PRESET_EDGE[preset]
  if (maxEdge <= target) return 100
  return clampPercent((target / maxEdge) * 100, IMAGE_SCALE_MIN, 100)
}

/** Never upscales: always returns a percentage in [VIDEO_SCALE_MIN, 100]. */
export function defaultVideoScalePercent(width: number, height: number, preset: 'optimal' | 'compact' | 'high' | 'original'): number {
  if (preset === 'original' || width <= 0 || height <= 0) return 100
  const maxEdge = Math.max(width, height)
  const target = VIDEO_PRESET_EDGE[preset]
  if (maxEdge <= target) return 100
  return clampPercent((target / maxEdge) * 100, VIDEO_SCALE_MIN, 100)
}

export function scaledDimensions(width: number, height: number, scalePercent: number, even = false): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 }
  const ratio = Math.max(0.05, Math.min(1, scalePercent / 100))
  if (!even) {
    return {
      width: Math.max(1, Math.round(width * ratio)),
      height: Math.max(1, Math.round(height * ratio)),
    }
  }
  const roundEven = (val: number, maxVal: number) => {
    const capped = Math.min(maxVal, val)
    const evened = Math.round(capped / 2) * 2
    return Math.max(2, evened > maxVal && maxVal >= 2 ? maxVal - (maxVal % 2) : evened)
  }
  return {
    width: roundEven(width * ratio, width),
    height: roundEven(height * ratio, height),
  }
}

export function clampTrimRange(start: number, end: number, duration: number): { trimStart: number; trimEnd: number } {
  if (!Number.isFinite(duration) || duration <= 0) return { trimStart: 0, trimEnd: 0 }
  const minSpan = Math.min(MIN_TRIM_DURATION_SEC, duration)
  let s = Number.isFinite(start) ? Math.max(0, Math.min(duration - minSpan, start)) : 0
  let e = Number.isFinite(end) ? Math.max(minSpan, Math.min(duration, end)) : duration
  if (e - s < minSpan) {
    if (s + minSpan <= duration) e = s + minSpan
    else {
      e = duration
      s = Math.max(0, duration - minSpan)
    }
  }
  return {
    trimStart: Math.round(s * 100) / 100,
    trimEnd: Math.round(e * 100) / 100,
  }
}

export function isTrimModified(start: number, end: number, duration: number): boolean {
  if (!Number.isFinite(duration) || duration <= 0) return false
  return start > 0.05 || end < duration - 0.05
}

export function createImagePresetSettings(
  preset: 'optimal' | 'compact' | 'high' | 'original',
  width: number,
  height: number,
): ImagePrepSettings {
  if (preset === 'original') {
    return { preset: 'original', scalePercent: 100, quality: 100 }
  }
  return {
    preset,
    scalePercent: defaultImageScalePercent(width, height, preset),
    quality: IMAGE_PRESET_QUALITY[preset],
  }
}

export function createVideoPresetSettings(
  preset: 'optimal' | 'compact' | 'high' | 'original',
  width: number,
  height: number,
  duration: number,
  previous?: Partial<Pick<VideoPrepSettings, 'speed' | 'mute' | 'trimStart' | 'trimEnd'>>,
): VideoPrepSettings {
  const { trimStart, trimEnd } = clampTrimRange(previous?.trimStart ?? 0, previous?.trimEnd ?? duration, duration)
  const speed = previous?.speed ?? 1
  const mute = previous?.mute ?? false
  if (preset === 'original') {
    return { preset: 'original', scalePercent: 100, quality: 100, fps: 30, speed, mute, trimStart, trimEnd }
  }
  const cfg = VIDEO_PRESET_CONFIG[preset]
  return {
    preset,
    scalePercent: defaultVideoScalePercent(width, height, preset),
    quality: cfg.quality,
    fps: cfg.fps,
    speed,
    mute,
    trimStart,
    trimEnd,
  }
}

export function createAudioPresetSettings(
  preset: 'optimal' | 'compact' | 'high' | 'original',
  duration: number,
  previous?: Partial<Pick<AudioPrepSettings, 'trimStart' | 'trimEnd'>>,
): AudioPrepSettings {
  const { trimStart, trimEnd } = clampTrimRange(previous?.trimStart ?? 0, previous?.trimEnd ?? duration, duration)
  if (preset === 'original') {
    return { preset: 'original', quality: 100, trimStart, trimEnd }
  }
  return {
    preset,
    quality: AUDIO_PRESET_QUALITY[preset],
    trimStart,
    trimEnd,
  }
}

export function videoBitrateForSettings(width: number, height: number, fps: number, quality: number): number {
  const clampedQ = clampPercent(quality, QUALITY_MIN, 100)
  const t = (clampedQ - QUALITY_MIN) / (100 - QUALITY_MIN)
  // Smooth curve from 0.03 bpp (compact) to 0.16 bpp (high quality)
  const bpp = 0.03 + t * t * 0.13
  const pixelsPerSec = Math.max(1, width) * Math.max(1, height) * Math.max(1, fps)
  return Math.round(Math.max(120_000, Math.min(4_000_000, pixelsPerSec * bpp)))
}

export function audioBitrateForQuality(quality: number): number {
  const clampedQ = clampPercent(quality, QUALITY_MIN, 100)
  const t = (clampedQ - QUALITY_MIN) / (100 - QUALITY_MIN)
  return Math.round((16 + t * 80) * 1000)
}

export function wavSampleRateForQuality(quality: number): number {
  if (quality <= 30) return 12000
  if (quality <= 65) return 16000
  if (quality <= 85) return 24000
  return 32000
}

export function estimateVideoOutputBytes(
  fileSize: number,
  probe: Pick<MediaProbeInfo, 'width' | 'height' | 'duration' | 'decodable'>,
  settings: VideoPrepSettings,
): number {
  const trimmed = isTrimModified(settings.trimStart, settings.trimEnd, probe.duration)
  if (!probe.decodable || probe.duration <= 0) return fileSize
  if (settings.preset === 'original' && !trimmed && !settings.mute && settings.speed === 1) return fileSize
  const span = (settings.trimEnd - settings.trimStart) / settings.speed
  const dims = scaledDimensions(probe.width, probe.height, settings.scalePercent, true)
  const vBps = videoBitrateForSettings(dims.width || 640, dims.height || 360, settings.fps, settings.quality)
  const aBps = settings.mute ? 0 : (settings.quality >= 75 ? 48_000 : 24_000)
  const estimated = Math.round(((vBps + aBps) / 8) * span * 1.05)
  if (!trimmed && !settings.mute && settings.speed === 1) return Math.min(fileSize, estimated)
  return Math.max(1024, estimated)
}

export function estimateAudioOutputBytes(
  fileSize: number,
  probe: Pick<MediaProbeInfo, 'duration' | 'decodable'>,
  settings: AudioPrepSettings,
  opusSupported: boolean,
): number {
  const trimmed = isTrimModified(settings.trimStart, settings.trimEnd, probe.duration)
  if (!probe.decodable || probe.duration <= 0) return fileSize
  if (settings.preset === 'original' && !trimmed) return fileSize
  const span = Math.max(0.1, settings.trimEnd - settings.trimStart)
  const estimated = opusSupported
    ? Math.round((audioBitrateForQuality(settings.quality) / 8) * span * 1.06)
    : Math.round(wavSampleRateForQuality(settings.quality) * 2 * span + 44)
  if (!trimmed) return Math.min(fileSize, estimated)
  return Math.max(512, estimated)
}

export function renameExtension(name: string, ext: string): string {
  const clean = ext.replace(/^\./, '')
  const next = name.replace(/\.[^.]+$/, '')
  return `${next || 'media'}.${clean}`
}

export function formatMediaBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(2) : mb.toFixed(1)} MB`
  return `${(mb / 1024).toFixed(2)} GB`
}

export function formatMediaDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00.0'
  const totalTenths = Math.round(seconds * 10)
  const tenths = totalTenths % 10
  const totalSec = Math.floor(totalTenths / 10)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${mins}:${secs.toString().padStart(2, '0')}.${tenths}`
}

export function reductionPercent(originalBytes: number, nextBytes: number): number {
  if (!Number.isFinite(originalBytes) || originalBytes <= 0) return 0
  return Math.round(((nextBytes - originalBytes) / originalBytes) * 100)
}

export function extractWaveformPeaks(buffer: AudioBuffer, bars = 72): number[] {
  const length = buffer.length
  if (length === 0 || bars <= 0) return []
  const channels = buffer.numberOfChannels
  const channelData: Float32Array[] = []
  for (let c = 0; c < channels; c++) channelData.push(buffer.getChannelData(c))
  const step = Math.max(1, Math.floor(length / bars))
  const peaks: number[] = []
  let maxPeak = 0
  for (let i = 0; i < bars; i++) {
    const start = Math.floor((i * length) / bars)
    const end = Math.min(length, Math.max(start + 1, start + step))
    const stride = Math.max(1, Math.floor((end - start) / 128))
    let peak = 0
    for (let s = start; s < end; s += stride) {
      let sum = 0
      for (let c = 0; c < channels; c++) sum += Math.abs(channelData[c][s])
      const avg = sum / channels
      if (avg > peak) peak = avg
    }
    peaks.push(peak)
    if (peak > maxPeak) maxPeak = peak
  }
  const scale = maxPeak > 0.0001 ? 1 / maxPeak : 1
  return peaks.map(p => Math.max(0.06, Math.min(1, p * scale)))
}

/** Encodes mono 16-bit signed PCM RIFF/WAVE bytes. */
export function encodeMonoWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const numSamples = samples.length
  const dataBytes = numSamples * 2
  const out = new Uint8Array(44 + dataBytes)
  const view = new DataView(out.buffer)
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i)
  }
  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // Mono
  view.setUint32(24, Math.round(sampleRate), true)
  view.setUint32(28, Math.round(sampleRate) * 2, true) // Byte rate
  view.setUint16(32, 2, true) // Block align
  view.setUint16(34, 16, true) // Bits per sample
  writeAscii(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767), true)
  }
  return out
}

export async function isOpusAudioEncoderSupported(): Promise<boolean> {
  if (typeof AudioEncoder !== 'function' || typeof AudioData !== 'function') return false
  try {
    const support = await AudioEncoder.isConfigSupported({
      codec: 'opus',
      sampleRate: 48000,
      numberOfChannels: 1,
      bitrate: 24_000,
    })
    return !!support.supported
  } catch {
    return false
  }
}

export async function probeMediaFile(file: File): Promise<MediaProbeInfo> {
  const kind = prepMediaKind(file)
  if (kind === 'image') return probeImageFile(file)
  if (kind === 'video') return probeVideoFile(file)
  return probeAudioFile(file)
}

async function probeImageFile(file: File): Promise<MediaProbeInfo> {
  const animatedOrVector = isVectorOrAnimatedImage(file)
  if (typeof createImageBitmap === 'function' && !animatedOrVector) {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      const info: MediaProbeInfo = {
        kind: 'image',
        width: bitmap.width,
        height: bitmap.height,
        duration: 0,
        decodable: bitmap.width > 0 && bitmap.height > 0,
        animatedOrVector,
        waveform: null,
      }
      bitmap.close()
      return info
    } catch {
      // Fall through to HTMLImageElement fallback
    }
  }
  if (typeof Image === 'function' && typeof URL?.createObjectURL === 'function') {
    const url = URL.createObjectURL(file)
    try {
      const dims = await new Promise<{ width: number; height: number } | null>(resolve => {
        const img = new Image()
        const timer = setTimeout(() => resolve(null), PROBE_TIMEOUT_MS)
        img.onload = () => {
          clearTimeout(timer)
          resolve({ width: img.naturalWidth, height: img.naturalHeight })
        }
        img.onerror = () => {
          clearTimeout(timer)
          resolve(null)
        }
        img.src = url
      })
      if (dims && dims.width > 0 && dims.height > 0) {
        return {
          kind: 'image',
          width: dims.width,
          height: dims.height,
          duration: 0,
          decodable: true,
          animatedOrVector,
          waveform: null,
        }
      }
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  return { kind: 'image', width: 0, height: 0, duration: 0, decodable: false, animatedOrVector, waveform: null }
}

async function probeVideoFile(file: File): Promise<MediaProbeInfo> {
  if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') {
    return { kind: 'video', width: 0, height: 0, duration: 0, decodable: false, animatedOrVector: false, waveform: null }
  }
  const url = URL.createObjectURL(file)
  try {
    const meta = await new Promise<{ width: number; height: number; duration: number } | null>(resolve => {
      const video = document.createElement('video')
      video.preload = 'metadata'
      video.muted = true
      video.playsInline = true
      const timer = setTimeout(() => resolve(null), PROBE_TIMEOUT_MS)
      const finish = (value: { width: number; height: number; duration: number } | null) => {
        clearTimeout(timer)
        video.onloadedmetadata = null
        video.ondurationchange = null
        video.onerror = null
        video.src = ''
        resolve(value)
      }
      video.onloadedmetadata = () => {
        const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0
        finish({ width: video.videoWidth, height: video.videoHeight, duration })
      }
      video.onerror = () => finish(null)
      video.src = url
    })
    if (meta && (meta.width > 0 || meta.duration > 0)) {
      const fps = await measureVideoFps(url)
      return {
        fps,
        kind: 'video',
        width: meta.width,
        height: meta.height,
        duration: meta.duration,
        decodable: true,
        animatedOrVector: false,
        waveform: null,
      }
    }
  } finally {
    URL.revokeObjectURL(url)
  }
  return { kind: 'video', width: 0, height: 0, duration: 0, decodable: false, animatedOrVector: false, waveform: null }
}

/**
 * Measure source fps from consecutive requestVideoFrameCallback mediaTime deltas.
 * ponytail: samples the first ~12 frames; variable-rate video reports its early rate.
 */
async function measureVideoFps(url: string): Promise<number> {
  const video = document.createElement('video') as HTMLVideoElement & {
    requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number
  }
  if (typeof video.requestVideoFrameCallback !== 'function') return 0
  video.muted = true
  video.playsInline = true
  video.src = url
  return new Promise<number>(resolve => {
    const times: number[] = []
    const done = (fps: number) => {
      clearTimeout(timer)
      video.pause()
      video.removeAttribute('src')
      video.load()
      resolve(fps)
    }
    const timer = setTimeout(() => done(fpsFromMediaTimes(times)), 1500)
    const onFrame = (_now: number, meta: { mediaTime: number }) => {
      times.push(meta.mediaTime)
      if (times.length >= 12) return done(fpsFromMediaTimes(times))
      video.requestVideoFrameCallback!(onFrame)
    }
    video.requestVideoFrameCallback(onFrame)
    video.play().catch(() => done(0))
  })
}

/** Smallest positive frame interval wins (dropped frames only lengthen intervals). */
export function fpsFromMediaTimes(times: number[]): number {
  let minDelta = Infinity
  for (let i = 1; i < times.length; i++) {
    const d = times[i] - times[i - 1]
    if (d > 0.001 && d < minDelta) minDelta = d
  }
  return Number.isFinite(minDelta) ? Math.round(1 / minDelta) : 0
}

async function decodeAudioBufferFromFile(file: File): Promise<AudioBuffer | null> {
  const Ctor = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
    ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (typeof Ctor !== 'function') return null
  const ctx = new Ctor()
  try {
    const raw = await file.arrayBuffer()
    if (raw.byteLength === 0) return null
    return await ctx.decodeAudioData(raw.slice(0))
  } catch {
    return null
  } finally {
    await ctx.close().catch(() => {})
  }
}

async function probeAudioFile(file: File): Promise<MediaProbeInfo> {
  let duration = 0
  let decodable = false
  if (typeof document !== 'undefined' && typeof URL?.createObjectURL === 'function') {
    const url = URL.createObjectURL(file)
    try {
      const metaDuration = await new Promise<number | null>(resolve => {
        const audio = document.createElement('audio')
        audio.preload = 'metadata'
        const timer = setTimeout(() => resolve(null), PROBE_TIMEOUT_MS)
        const finish = (value: number | null) => {
          clearTimeout(timer)
          audio.onloadedmetadata = null
          audio.onerror = null
          audio.src = ''
          resolve(value)
        }
        audio.onloadedmetadata = () => finish(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0)
        audio.onerror = () => finish(null)
        audio.src = url
      })
      if (metaDuration !== null) {
        duration = metaDuration
        decodable = true
      }
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  let waveform: number[] | null = null
  if (file.size > 0 && file.size <= MAX_WAVEFORM_DECODE_BYTES) {
    const decoded = await decodeAudioBufferFromFile(file)
    if (decoded && decoded.duration > 0) {
      if (duration <= 0) duration = decoded.duration
      decodable = true
      waveform = extractWaveformPeaks(decoded, 72)
    }
  }
  return { kind: 'audio', width: 0, height: 0, duration, decodable, animatedOrVector: false, waveform }
}

async function renderCanvasBlob(
  source: CanvasImageSource,
  width: number,
  height: number,
  type: ImageOutputType,
  quality: number,
): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    if (type === 'image/jpeg') {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, width, height)
    }
    ctx.drawImage(source, 0, 0, width, height)
    return canvas.convertToBlob({ type, quality })
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    if (type === 'image/jpeg') {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, width, height)
    }
    ctx.drawImage(source, 0, 0, width, height)
    return new Promise(resolve => canvas.toBlob(blob => resolve(blob), type, quality))
  }
  return null
}

async function decodeImageSource(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void } | null> {
  if (typeof createImageBitmap === 'function' && !isVectorOrAnimatedImage(file)) {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
    } catch {
      // Fallback to <img>
    }
  }
  if (typeof Image === 'function' && typeof URL?.createObjectURL === 'function') {
    const url = URL.createObjectURL(file)
    const img = await new Promise<HTMLImageElement | null>(resolve => {
      const el = new Image()
      const timer = setTimeout(() => resolve(null), PROBE_TIMEOUT_MS)
      el.onload = () => { clearTimeout(timer); resolve(el) }
      el.onerror = () => { clearTimeout(timer); resolve(null) }
      el.src = url
    })
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) }
    }
    URL.revokeObjectURL(url)
  }
  return null
}

export type ImageOutputType = 'image/webp' | 'image/jpeg' | 'image/png'

export async function processAgentImage(
  file: File,
  settings: ImagePrepSettings,
  preserveType?: ImageOutputType,
): Promise<ProcessedMediaResult> {
  const original = settings.preset === 'original'
  if (original && (!preserveType || preserveType === file.type)) {
    const probe = await probeImageFile(file)
    return { file, width: probe.width, height: probe.height, duration: 0, keptOriginal: true }
  }
  const decoded = await decodeImageSource(file)
  if (!decoded) {
    return { file, width: 0, height: 0, duration: 0, keptOriginal: true }
  }
  try {
    const scale = original ? 100 : clampPercent(settings.scalePercent, IMAGE_SCALE_MIN, 100)
    const dims = scaledDimensions(decoded.width, decoded.height, scale, false)
    const q = clampPercent(settings.quality, QUALITY_MIN, QUALITY_MAX) / 100
    let targetType: ImageOutputType = preserveType ?? 'image/webp'
    let blob = await renderCanvasBlob(decoded.source, dims.width, dims.height, targetType, original ? 1 : q)
    if (preserveType && blob?.type !== preserveType) throw new Error('Image encoding failed')
    if (!blob || blob.type !== targetType) {
      targetType = 'image/jpeg'
      blob = await renderCanvasBlob(decoded.source, dims.width, dims.height, 'image/jpeg', q)
    }
    if (!blob) {
      return { file, width: decoded.width, height: decoded.height, duration: 0, keptOriginal: true }
    }
    const sourceMime = (file.type || guessAttachmentMimeType(file.name)).toLowerCase()
    const sourceSupportedByAgent = AGENT_IMAGE_MIME_TYPES.has(sourceMime)
    // Never inflate an already-optimal image when keeping 100% resolution and the original is inline-compatible.
    if ((!preserveType || sourceMime === preserveType) && scale === 100 && sourceSupportedByAgent && blob.size >= file.size) {
      return {
        file,
        width: decoded.width,
        height: decoded.height,
        duration: 0,
        keptOriginal: true,
        originalWasSmaller: true,
      }
    }
    const ext = targetType === 'image/jpeg' ? 'jpg' : targetType.slice(6)
    const outFile = new File([blob], renameExtension(file.name, ext), {
      type: targetType,
      lastModified: file.lastModified,
    })
    return { file: outFile, width: dims.width, height: dims.height, duration: 0, keptOriginal: false }
  } finally {
    decoded.close()
  }
}

async function resampleMonoSegment(
  buffer: AudioBuffer,
  trimStart: number,
  trimEnd: number,
  targetSampleRate: number,
  speed = 1,
): Promise<Float32Array> {
  const duration = buffer.duration
  const { trimStart: start, trimEnd: end } = clampTrimRange(trimStart, trimEnd, duration)
  const span = Math.max(0.05, end - start)
  const targetLength = Math.max(1, Math.round(span * targetSampleRate / speed))
  if (typeof OfflineAudioContext === 'function') {
    const offline = new OfflineAudioContext(1, targetLength, targetSampleRate)
    const src = offline.createBufferSource()
    src.buffer = buffer
    src.playbackRate.value = speed
    src.connect(offline.destination)
    src.start(0, start, span)
    const rendered = await offline.startRendering()
    return rendered.getChannelData(0)
  }
  // Linear resampling fallback if OfflineAudioContext is unavailable
  const startIdx = Math.floor(start * buffer.sampleRate)
  const endIdx = Math.min(buffer.length, Math.ceil(end * buffer.sampleRate))
  const srcLen = Math.max(1, endIdx - startIdx)
  const out = new Float32Array(targetLength)
  const channels = buffer.numberOfChannels
  for (let i = 0; i < targetLength; i++) {
    const pos = startIdx + (i / targetLength) * srcLen
    const idx = Math.min(buffer.length - 1, Math.floor(pos))
    let sum = 0
    for (let c = 0; c < channels; c++) sum += buffer.getChannelData(c)[idx]
    out[i] = sum / channels
  }
  return out
}

async function encodeOpusFromAudioBuffer(
  buffer: AudioBuffer,
  trimStart: number,
  trimEnd: number,
  bitrate: number,
  signal?: AbortSignal,
  onProgress?: (ratio: number) => void,
  speed = 1,
): Promise<{ blocks: WebmBlock[]; durationMs: number } | null> {
  if (!(await isOpusAudioEncoderSupported())) return null
  const sampleRate = 48000
  const samples = await resampleMonoSegment(buffer, trimStart, trimEnd, sampleRate, speed)
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

  const blocks: WebmBlock[] = []
  let encodeError: Error | null = null
  const encoder = new AudioEncoder({
    output: chunk => {
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      blocks.push({
        track: 'audio',
        timestampMs: Math.round(chunk.timestamp / 1000),
        isKey: chunk.type === 'key',
        data,
      })
    },
    error: err => { encodeError = err instanceof Error ? err : new Error(String(err)) },
  })
  try {
    encoder.configure({
      codec: 'opus',
      sampleRate,
      numberOfChannels: 1,
      bitrate,
    })
    const frameSamples = 960 // 20ms at 48kHz
    const totalFrames = Math.ceil(samples.length / frameSamples)
    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      if (encodeError) throw encodeError
      const offset = i * frameSamples
      const slice = samples.subarray(offset, Math.min(samples.length, offset + frameSamples))
      const frameBuf = slice.length === frameSamples ? new Float32Array(slice) : (() => {
        const padded = new Float32Array(frameSamples)
        padded.set(slice)
        return padded
      })()
      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: frameSamples,
        numberOfChannels: 1,
        timestamp: Math.round((offset / sampleRate) * 1_000_000),
        data: frameBuf,
      })
      encoder.encode(audioData)
      audioData.close()
      if (i % 25 === 0) onProgress?.(Math.min(0.95, (i + 1) / totalFrames))
    }
    await encoder.flush()
    if (encodeError) throw encodeError
    onProgress?.(1)
    return { blocks, durationMs: Math.round((samples.length / sampleRate) * 1000) }
  } finally {
    try { encoder.close() } catch { /* ignore */ }
  }
}

export async function processAgentAudio(
  file: File,
  settings: AudioPrepSettings,
  options?: { onProgress?: (ratio: number) => void; signal?: AbortSignal },
): Promise<ProcessedMediaResult> {
  const signal = options?.signal
  const onProgress = options?.onProgress
  const decoded = await decodeAudioBufferFromFile(file)
  if (!decoded || decoded.duration <= 0) {
    return { file, width: 0, height: 0, duration: 0, keptOriginal: true }
  }
  const { trimStart, trimEnd } = clampTrimRange(settings.trimStart, settings.trimEnd, decoded.duration)
  const trimmed = isTrimModified(trimStart, trimEnd, decoded.duration)
  if (settings.preset === 'original' && !trimmed) {
    onProgress?.(1)
    return { file, width: 0, height: 0, duration: decoded.duration, keptOriginal: true }
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

  const effectiveQuality = settings.preset === 'original' ? 95 : settings.quality
  const span = Math.max(0.1, trimEnd - trimStart)
  const opusResult = await encodeOpusFromAudioBuffer(
    decoded,
    trimStart,
    trimEnd,
    audioBitrateForQuality(effectiveQuality),
    signal,
    onProgress,
  ).catch(err => {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    return null
  })

  if (opusResult && opusResult.blocks.length > 0) {
    const bytes = muxWebm({
      audio: { sampleRate: 48000, channels: 1, preSkip: 312 },
      blocks: opusResult.blocks,
      durationMs: opusResult.durationMs,
    })
    if (!trimmed && bytes.byteLength >= file.size) {
      return { file, width: 0, height: 0, duration: decoded.duration, keptOriginal: true, originalWasSmaller: true }
    }
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    const outFile = new File([copy.buffer], renameExtension(file.name, 'weba'), {
      type: 'audio/webm',
      lastModified: file.lastModified,
    })
    return { file: outFile, width: 0, height: 0, duration: span, keptOriginal: false }
  }

  // Fallback when WebCodecs AudioEncoder is unavailable (e.g. non-secure HTTP LAN): resampled mono WAV.
  const rate = wavSampleRateForQuality(effectiveQuality)
  const mono = await resampleMonoSegment(decoded, trimStart, trimEnd, rate)
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  onProgress?.(0.9)
  const wav = encodeMonoWav(mono, rate)
  onProgress?.(1)
  if (!trimmed && wav.byteLength >= file.size) {
    return { file, width: 0, height: 0, duration: decoded.duration, keptOriginal: true, originalWasSmaller: true }
  }
  const copy = new Uint8Array(wav.byteLength)
  copy.set(wav)
  const outFile = new File([copy.buffer], renameExtension(file.name, 'wav'), {
    type: 'audio/wav',
    lastModified: file.lastModified,
  })
  return { file: outFile, width: 0, height: 0, duration: span, keptOriginal: false }
}

async function selectWebCodecsVideoCodec(
  width: number,
  height: number,
  bitrate: number,
  framerate: number,
): Promise<{ webCodec: string; webmCodec: 'V_VP9' | 'V_VP8' } | null> {
  if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function') return null
  const candidates: { webCodec: string; webmCodec: 'V_VP9' | 'V_VP8' }[] = [
    { webCodec: 'vp09.00.10.08', webmCodec: 'V_VP9' },
    { webCodec: 'vp8', webmCodec: 'V_VP8' },
  ]
  for (const candidate of candidates) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec: candidate.webCodec,
        width,
        height,
        bitrate,
        framerate,
      })
      if (support.supported) return candidate
    } catch {
      // Try next codec
    }
  }
  return null
}

function seekVideoElement(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise(resolve => {
    const target = Math.max(0, timeSec)
    if (Math.abs(video.currentTime - target) <= 0.002 && video.readyState >= 2) {
      resolve()
      return
    }
    const timer = setTimeout(() => {
      video.onseeked = null
      resolve()
    }, 2000)
    video.onseeked = () => {
      clearTimeout(timer)
      video.onseeked = null
      resolve()
    }
    video.currentTime = target
  })
}

/** Output size, rate and codec shared by the complete encode and its single-frame preview. */
async function planVideoEncode(probe: MediaProbeInfo, settings: VideoPrepSettings) {
  const dims = scaledDimensions(probe.width, probe.height, clampPercent(settings.scalePercent, VIDEO_SCALE_MIN, 100), true)
  if (dims.width < 2 || dims.height < 2) return null
  const fps = Math.max(1, Math.min(VIDEO_FPS_CAP, Math.round(settings.fps)))
  const effectiveQuality = settings.preset === 'original' ? 90 : settings.quality
  const bitrate = videoBitrateForSettings(dims.width, dims.height, fps, effectiveQuality)
  const codec = await selectWebCodecsVideoCodec(dims.width, dims.height, bitrate, fps)
  if (!codec) return null
  const { trimStart, trimEnd } = clampTrimRange(settings.trimStart, settings.trimEnd, probe.duration)
  const span = (trimEnd - trimStart) / settings.speed
  return {
    dims, fps, effectiveQuality, codec, trimStart, trimEnd, span,
    totalFrames: Math.max(1, Math.floor(span * fps)),
    keyInterval: Math.max(1, fps * 2),
    config: { codec: codec.webCodec, width: dims.width, height: dims.height, bitrate, framerate: fps },
  }
}

function loadVideoSource(video: HTMLVideoElement, url: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Video load timeout')), PROBE_TIMEOUT_MS)
    video.onloadeddata = () => { clearTimeout(timer); resolve() }
    video.onerror = () => { clearTimeout(timer); reject(new Error('Video load failed')) }
    video.src = url
  })
}

/**
 * Output frames to encode for a still at `timeSec`: the frame itself plus a short lead-in,
 * starting no earlier than the key frame the complete encode would use.
 */
export function previewFrameRange(
  timeSec: number,
  plan: { trimStart: number; fps: number; totalFrames: number; keyInterval: number },
  speed: number,
): { first: number; last: number } {
  // A player shows the latest frame at or before the playhead; the margin absorbs float and ms rounding.
  const index = Math.floor(((timeSec - plan.trimStart) / speed) * plan.fps + 0.05)
  const last = Math.max(0, Math.min(plan.totalFrames - 1, Number.isFinite(index) ? index : 0))
  const keyFrame = last - (last % plan.keyInterval)
  return { first: Math.max(keyFrame, last - PREVIEW_LEAD_FRAMES), last }
}

/**
 * Compresses and decodes the frame at `timeSec` with the real codec and settings.
 * Returns null when WebCodecs is unavailable. The caller closes the frame.
 * ponytail: rate control sees only the lead-in, so quality approximates the complete encode.
 */
export async function renderCompressedVideoFrame(
  file: File,
  probe: MediaProbeInfo,
  settings: VideoPrepSettings,
  timeSec: number,
  signal?: AbortSignal,
): Promise<VideoFrame | null> {
  if (typeof VideoDecoder !== 'function') return null
  const plan = await planVideoEncode(probe, settings)
  if (!plan) return null
  const { first, last } = previewFrameRange(timeSec, plan, settings.speed)
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  let latest: VideoFrame | null = null
  let failure: unknown = null
  const onError = (err: unknown) => { failure = err }
  const decoder = new VideoDecoder({
    output: frame => { latest?.close(); latest = frame },
    error: onError,
  })
  const encoder = new VideoEncoder({
    output: chunk => {
      if (failure) return
      try { decoder.decode(chunk as EncodedVideoChunk) } catch (err) { onError(err) }
    },
    error: onError,
  })
  let done = false
  try {
    await loadVideoSource(video, url)
    signal?.throwIfAborted()
    decoder.configure({ codec: plan.config.codec, codedWidth: plan.dims.width, codedHeight: plan.dims.height })
    encoder.configure(plan.config)
    const canvas = document.createElement('canvas')
    canvas.width = plan.dims.width
    canvas.height = plan.dims.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    const maxSeekTime = Math.max(0, probe.duration - 0.002)
    for (let i = first; i <= last; i++) {
      await seekVideoElement(video, Math.min(maxSeekTime, plan.trimStart + (i / plan.fps) * settings.speed))
      signal?.throwIfAborted()
      if (failure) throw failure
      ctx.drawImage(video, 0, 0, plan.dims.width, plan.dims.height)
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round(((i - first) / plan.fps) * 1_000_000),
        duration: Math.round(1_000_000 / plan.fps),
      })
      encoder.encode(frame, { keyFrame: i === first })
      frame.close()
    }
    await encoder.flush()
    if (failure) throw failure
    await decoder.flush()
    if (failure) throw failure
    signal?.throwIfAborted()
    done = true
    return latest
  } finally {
    if (!done) (latest as VideoFrame | null)?.close()
    try { encoder.close() } catch { /* ignore */ }
    try { decoder.close() } catch { /* ignore */ }
    video.src = ''
    URL.revokeObjectURL(url)
  }
}

async function encodeVideoWithWebCodecs(
  file: File,
  probe: MediaProbeInfo,
  settings: VideoPrepSettings,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal,
): Promise<File | null> {
  // Use real-time capture when the audio exceeds the offline decoding budget.
  if (settings.speed !== 1 && !settings.mute && file.size > MAX_WAVEFORM_DECODE_BYTES) return null
  const plan = await planVideoEncode(probe, settings)
  if (!plan) return null
  const { dims, fps, effectiveQuality, codec, trimStart, trimEnd, span, totalFrames, keyInterval } = plan
  const frameStep = 1 / fps

  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'

  const blocks: WebmBlock[] = []
  let encodeError: Error | null = null
  const encoder = new VideoEncoder({
    output: chunk => {
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      blocks.push({
        track: 'video',
        timestampMs: Math.round(chunk.timestamp / 1000),
        isKey: chunk.type === 'key',
        data,
      })
    },
    error: err => { encodeError = err instanceof Error ? err : new Error(String(err)) },
  })

  try {
    await loadVideoSource(video, url)
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

    encoder.configure(plan.config)

    const canvas = document.createElement('canvas')
    canvas.width = dims.width
    canvas.height = dims.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'

    const maxSeekTime = Math.max(0, (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : probe.duration) - 0.002)
    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      if (encodeError) throw encodeError
      const timeSec = Math.min(maxSeekTime, trimStart + i * frameStep * settings.speed)
      await seekVideoElement(video, timeSec)
      ctx.drawImage(video, 0, 0, dims.width, dims.height)
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round(i * frameStep * 1_000_000),
        duration: Math.round(frameStep * 1_000_000),
      })
      while (encoder.encodeQueueSize > 6) {
        if (signal?.aborted) {
          frame.close()
          throw new DOMException('Aborted', 'AbortError')
        }
        await new Promise(resolve => setTimeout(resolve, 4))
      }
      encoder.encode(frame, { keyFrame: i % keyInterval === 0 })
      frame.close()
      onProgress?.(Math.min(0.85, ((i + 1) / totalFrames) * 0.85))
    }
    await encoder.flush()
    if (encodeError) throw encodeError
    if (blocks.length === 0) return null

    let hasAudio = false
    if (!settings.mute && file.size <= MAX_WAVEFORM_DECODE_BYTES) {
      const audioBuf = await decodeAudioBufferFromFile(file)
      if (audioBuf && audioBuf.duration > 0) {
        const audioBitrate = effectiveQuality >= 75 ? 48_000 : 24_000
        const encodedAudio = await encodeOpusFromAudioBuffer(audioBuf, trimStart, trimEnd, audioBitrate, signal, undefined, settings.speed).catch(err => {
          if (err instanceof DOMException && err.name === 'AbortError') throw err
          return null
        })
        if (encodedAudio && encodedAudio.blocks.length > 0) {
          blocks.push(...encodedAudio.blocks)
          hasAudio = true
        } else if (settings.speed !== 1) {
          return null
        }
      }
    }
    onProgress?.(0.96)

    const bytes = muxWebm({
      video: { codec: codec.webmCodec, width: dims.width, height: dims.height },
      audio: hasAudio ? { sampleRate: 48000, channels: 1, preSkip: 312 } : undefined,
      blocks,
      durationMs: Math.round(span * 1000),
    })
    onProgress?.(1)
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    return new File([copy.buffer], renameExtension(file.name, 'webm'), {
      type: 'video/webm',
      lastModified: file.lastModified,
    })
  } finally {
    try { encoder.close() } catch { /* ignore */ }
    video.src = ''
    URL.revokeObjectURL(url)
  }
}

async function encodeVideoWithMediaRecorder(
  file: File,
  probe: MediaProbeInfo,
  settings: VideoPrepSettings,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal,
): Promise<File | null> {
  if (typeof MediaRecorder !== 'function' || typeof document === 'undefined') return null
  const dims = scaledDimensions(probe.width, probe.height, clampPercent(settings.scalePercent, VIDEO_SCALE_MIN, 100), true)
  if (dims.width < 2 || dims.height < 2) return null
  const fps = Math.max(1, Math.min(VIDEO_FPS_CAP, Math.round(settings.fps)))
  const effectiveQuality = settings.preset === 'original' ? 90 : settings.quality
  const bitrate = videoBitrateForSettings(dims.width, dims.height, fps, effectiveQuality)
  const mimeCandidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
  const mimeType = mimeCandidates.find(m => MediaRecorder.isTypeSupported(m))
  if (!mimeType) return null

  const { trimStart, trimEnd } = clampTrimRange(settings.trimStart, settings.trimEnd, probe.duration)
  const span = Math.max(0.1, trimEnd - trimStart)
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.playsInline = true
  video.preload = 'auto'
  video.muted = settings.mute

  const canvas = document.createElement('canvas')
  canvas.width = dims.width
  canvas.height = dims.height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    URL.revokeObjectURL(url)
    return null
  }
  const capture = (canvas as HTMLCanvasElement & { captureStream?: (rate?: number) => MediaStream }).captureStream
  if (typeof capture !== 'function') {
    URL.revokeObjectURL(url)
    return null
  }

  let audioCtx: AudioContext | null = null
  try {
    await loadVideoSource(video, url)
    await seekVideoElement(video, trimStart)
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

    const stream = capture.call(canvas, fps)
    if (!settings.mute) {
      const Ctor = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
        ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (typeof Ctor === 'function') {
        try {
          audioCtx = new Ctor()
          const source = audioCtx.createMediaElementSource(video)
          const dest = audioCtx.createMediaStreamDestination()
          source.connect(dest)
          for (const track of dest.stream.getAudioTracks()) stream.addTrack(track)
        } catch {
          // Proceed video-only if audio capture fails
        }
      }
    }

    const chunks: Blob[] = []
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitrate })
    recorder.ondataavailable = ev => { if (ev.data.size > 0) chunks.push(ev.data) }

    const stopped = new Promise<void>((resolve, reject) => {
      recorder.onstop = () => resolve()
      recorder.onerror = () => reject(new Error('MediaRecorder failed'))
    })

    let rafId = 0
    const stopAll = () => {
      cancelAnimationFrame(rafId)
      video.pause()
      if (recorder.state !== 'inactive') recorder.stop()
    }
    const onAbort = () => stopAll()
    signal?.addEventListener('abort', onAbort, { once: true })

    video.preservesPitch = false
    video.playbackRate = settings.speed
    recorder.start(200)
    await video.play()
    const tick = () => {
      if (signal?.aborted) return
      ctx.drawImage(video, 0, 0, dims.width, dims.height)
      const elapsed = Math.max(0, video.currentTime - trimStart)
      onProgress?.(Math.min(0.98, elapsed / span))
      if (video.currentTime >= trimEnd - 0.03 || video.ended) {
        stopAll()
        return
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    await stopped
    signal?.removeEventListener('abort', onAbort)
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    onProgress?.(1)
    const blob = new Blob(chunks, { type: mimeType.split(';')[0] })
    if (blob.size === 0) return null
    const ext = blob.type.includes('mp4') ? 'mp4' : 'webm'
    return new File([blob], renameExtension(file.name, ext), { type: blob.type, lastModified: file.lastModified })
  } finally {
    video.pause()
    video.src = ''
    URL.revokeObjectURL(url)
    await audioCtx?.close().catch(() => {})
  }
}

export async function processAgentVideo(
  file: File,
  probe: MediaProbeInfo,
  settings: VideoPrepSettings,
  options?: { onProgress?: (ratio: number) => void; signal?: AbortSignal },
): Promise<ProcessedMediaResult> {
  const signal = options?.signal
  const onProgress = options?.onProgress
  const { trimStart, trimEnd } = clampTrimRange(settings.trimStart, settings.trimEnd, probe.duration)
  const trimmed = isTrimModified(trimStart, trimEnd, probe.duration)
  if (!probe.decodable || probe.width <= 0 || probe.height <= 0 || probe.duration <= 0) {
    onProgress?.(1)
    return { file, width: probe.width, height: probe.height, duration: probe.duration, keptOriginal: true }
  }
  if (settings.preset === 'original' && !trimmed && !settings.mute && settings.speed === 1) {
    onProgress?.(1)
    return { file, width: probe.width, height: probe.height, duration: probe.duration, keptOriginal: true }
  }
  const span = Math.max(0.1, trimEnd - trimStart)
  const dims = scaledDimensions(probe.width, probe.height, clampPercent(settings.scalePercent, VIDEO_SCALE_MIN, 100), true)

  let encoded = await encodeVideoWithWebCodecs(file, probe, settings, onProgress, signal).catch(err => {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    return null
  })
  if (!encoded) {
    encoded = await encodeVideoWithMediaRecorder(file, probe, settings, onProgress, signal).catch(err => {
      if (err instanceof DOMException && err.name === 'AbortError') throw err
      return null
    })
  }
  if (!encoded) {
    return { file, width: probe.width, height: probe.height, duration: probe.duration, keptOriginal: true }
  }
  if (!trimmed && !settings.mute && settings.speed === 1 && encoded.size >= file.size) {
    return { file, width: probe.width, height: probe.height, duration: probe.duration, keptOriginal: true, originalWasSmaller: true }
  }
  return { file: encoded, width: dims.width, height: dims.height, duration: span / settings.speed, keptOriginal: false }
}
