import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clampTrimRange,
  createAudioPresetSettings,
  createImagePresetSettings,
  createVideoPresetSettings,
  defaultImageScalePercent,
  defaultVideoScalePercent,
  encodeMonoWav,
  QUALITY_MAX,
  estimateAudioOutputBytes,
  estimateVideoOutputBytes,
  formatMediaBytes,
  formatMediaDuration,
  isTrimModified,
  prepMediaKind,
  renameExtension,
  scaledDimensions,
} from './agent-media-compress.ts'

test('video speed persists across presets and scales the trimmed output estimate', () => {
  const probe = { width: 1280, height: 720, duration: 10, decodable: true }
  const original = createVideoPresetSettings('original', 1280, 720, 10)
  assert.equal(original.speed, 1)
  assert.equal(estimateVideoOutputBytes(2048, probe, original), 2048)
  assert.ok(estimateVideoOutputBytes(2048, probe, { ...original, speed: 2 }) > 2048)

  const clip = createVideoPresetSettings('optimal', 1280, 720, 10, { speed: 2, trimStart: 2, trimEnd: 8 })
  const high = createVideoPresetSettings('high', 1280, 720, 10, clip)
  assert.deepEqual([high.speed, high.trimStart, high.trimEnd], [2, 2, 8])
  const estimate = (speed: number) => estimateVideoOutputBytes(20_000_000, probe, { ...high, speed })
  assert.ok(Math.abs(estimate(2) * 2 - estimate(1)) <= 1)
  assert.ok(Math.abs(estimate(0.5) - estimate(1) * 2) <= 1)
})

test('prepMediaKind identifies images, videos, and audio and excludes non-media files', () => {
  assert.equal(prepMediaKind({ name: 'photo.png', type: 'image/png' }), 'image')
  assert.equal(prepMediaKind({ name: 'clip.mp4', type: 'video/mp4' }), 'video')
  assert.equal(prepMediaKind({ name: 'voice.weba', type: 'audio/webm' }), 'audio')
  assert.equal(prepMediaKind({ name: 'voice.mp3', type: '' }), 'audio')
  assert.equal(prepMediaKind({ name: 'notes.pdf', type: 'application/pdf' }), null)
  assert.equal(prepMediaKind({ name: 'readme.md', type: 'text/markdown' }), null)
})

test('percentage scale defaults never upscale small media', () => {
  // Small 400x300 photo stays at 100% even under optimal or compact presets
  assert.equal(defaultImageScalePercent(400, 300, 'optimal'), 100)
  assert.equal(defaultImageScalePercent(400, 300, 'compact'), 100)
  assert.equal(defaultImageScalePercent(400, 300, 'high'), 100)
  // Large 4000x3000 photo computes exact downscale percentage <= 100
  assert.equal(defaultImageScalePercent(4000, 3000, 'optimal'), 39)
  assert.equal(defaultImageScalePercent(4000, 3000, 'compact'), 26)
  assert.equal(defaultImageScalePercent(4000, 3000, 'high'), 64)
  assert.equal(defaultImageScalePercent(4000, 3000, 'original'), 100)

  // Small 640x360 video stays at 100%
  assert.equal(defaultVideoScalePercent(640, 360, 'optimal'), 100)
  assert.equal(defaultVideoScalePercent(640, 360, 'compact'), 100)
  // 4K video scales cleanly down
  assert.equal(defaultVideoScalePercent(3840, 2160, 'optimal'), 33)
  assert.equal(defaultVideoScalePercent(3840, 2160, 'high'), 50)
})

test('scaledDimensions enforces <= 100% and even dimensions for video codecs', () => {
  assert.deepEqual(scaledDimensions(400, 300, 100), { width: 400, height: 300 })
  assert.deepEqual(scaledDimensions(400, 300, 150), { width: 400, height: 300 })
  assert.deepEqual(scaledDimensions(400, 300, 50), { width: 200, height: 150 })

  const videoEven = scaledDimensions(1920, 1080, 67, true)
  assert.equal(videoEven.width % 2, 0)
  assert.equal(videoEven.height % 2, 0)
  assert.ok(videoEven.width <= 1920 && videoEven.height <= 1080)
})

test('clampTrimRange preserves minimum span and detects trim edits', () => {
  assert.deepEqual(clampTrimRange(-1, 20, 10), { trimStart: 0, trimEnd: 10 })
  assert.deepEqual(clampTrimRange(5, 5.05, 10), { trimStart: 5, trimEnd: 5.2 })
  assert.deepEqual(clampTrimRange(9.95, 10, 10), { trimStart: 9.8, trimEnd: 10 })
  assert.equal(isTrimModified(0, 10, 10), false)
  assert.equal(isTrimModified(1.5, 10, 10), true)
  assert.equal(isTrimModified(0, 8.5, 10), true)
})

test('presets and size estimates respond to trimming and compression', () => {
  const imgOpt = createImagePresetSettings('optimal', 400, 300)
  assert.equal(imgOpt.scalePercent, 100)
  assert.equal(imgOpt.quality, 75)

  const vidOpt = createVideoPresetSettings('optimal', 1920, 1080, 10)
  assert.equal(vidOpt.scalePercent, 67)
  const fullEst = estimateVideoOutputBytes(20_000_000, { width: 1920, height: 1080, duration: 10, decodable: true }, vidOpt)
  const halfEst = estimateVideoOutputBytes(20_000_000, { width: 1920, height: 1080, duration: 10, decodable: true }, { ...vidOpt, trimStart: 2, trimEnd: 7 })
  assert.ok(fullEst < 20_000_000)
  assert.ok(halfEst < fullEst)

  const audOpt = createAudioPresetSettings('optimal', 30)
  const opusEst = estimateAudioOutputBytes(5_000_000, { duration: 30, decodable: true }, audOpt, true)
  const trimmedEst = estimateAudioOutputBytes(5_000_000, { duration: 30, decodable: true }, { ...audOpt, trimStart: 5, trimEnd: 15 }, true)
  assert.ok(opusEst < 5_000_000)
  assert.ok(trimmedEst < opusEst)
})

test('encodeMonoWav outputs valid 44-byte RIFF/WAVE header plus 16-bit PCM payload', () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1])
  const wav = encodeMonoWav(samples, 16000)
  assert.equal(wav.length, 44 + samples.length * 2)
  assert.equal(Buffer.from(wav.subarray(0, 4)).toString('ascii'), 'RIFF')
  assert.equal(Buffer.from(wav.subarray(8, 12)).toString('ascii'), 'WAVE')
  const view = new DataView(wav.buffer)
  assert.equal(view.getUint16(22, true), 1)
  assert.equal(view.getUint32(24, true), 16000)
  assert.equal(view.getUint32(40, true), samples.length * 2)
})

test('helpers format names, sizes, and durations cleanly', () => {
  assert.equal(renameExtension('clip.mov', 'webm'), 'clip.webm')
  assert.equal(renameExtension('voice.m4a', 'weba'), 'voice.weba')
  assert.equal(renameExtension('blob', 'webp'), 'blob.webp')
  assert.equal(formatMediaBytes(512), '512 B')
  assert.equal(formatMediaBytes(2048), '2.0 KB')
  assert.equal(formatMediaDuration(65.4), '1:05.4')
})

test('media quality slider reaches 100 percent', () => {
  assert.equal(QUALITY_MAX, 100)
})

test('source fps detection caps the frame slider', async () => {
  const { fpsFromMediaTimes, videoMaxFps } = await import('./agent-media-compress.ts')
  assert.equal(fpsFromMediaTimes([0, 1 / 60, 3 / 60, 4 / 60]), 60)
  assert.equal(fpsFromMediaTimes([0.5]), 0)
  assert.equal(videoMaxFps(0), 30)
  assert.equal(videoMaxFps(24), 24)
  assert.equal(videoMaxFps(120), 60)
})

test('preview frames follow the displayed output frame and stay inside its key-frame group', async () => {
  const { previewFrameRange } = await import('./agent-media-compress.ts')
  const plan = { trimStart: 2, fps: 10, totalFrames: 50, keyInterval: 20 }
  assert.deepEqual(previewFrameRange(2, plan, 1), { first: 0, last: 0 })
  assert.deepEqual(previewFrameRange(3.59, plan, 1), { first: 14, last: 15 })
  assert.deepEqual(previewFrameRange(4, plan, 1), { first: 20, last: 20 })
  assert.deepEqual(previewFrameRange(4, plan, 2), { first: 9, last: 10 })
  assert.deepEqual(previewFrameRange(99, plan, 1), { first: 48, last: 49 })
  assert.deepEqual(previewFrameRange(0, plan, 1), { first: 0, last: 0 })
})
