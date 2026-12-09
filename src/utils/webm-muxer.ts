// Minimal spec-compliant WebM (EBML) muxer for browser-encoded VP8/VP9 video and Opus audio.

export interface WebmVideoTrack {
  codec: 'V_VP8' | 'V_VP9'
  width: number
  height: number
}

export interface WebmAudioTrack {
  sampleRate: number
  channels: number
  preSkip?: number
}

export interface WebmBlock {
  track: 'video' | 'audio'
  timestampMs: number
  isKey: boolean
  data: Uint8Array
}

export interface MuxWebmOptions {
  video?: WebmVideoTrack
  audio?: WebmAudioTrack
  blocks: WebmBlock[]
  durationMs?: number
}

const MAX_CLUSTER_DURATION_MS = 4000
const OPUS_CODEC_DELAY_NS = 6_500_000
const OPUS_SEEK_PREROLL_NS = 80_000_000

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0
  for (const part of parts) total += part.length
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function encodeId(id: number): Uint8Array {
  if (id < 0x100) return new Uint8Array([id])
  if (id < 0x10000) return new Uint8Array([(id >>> 8) & 0xff, id & 0xff])
  if (id < 0x1000000) return new Uint8Array([(id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff])
  return new Uint8Array([(id >>> 24) & 0xff, (id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff])
}

export function encodeVint(value: number): Uint8Array {
  if (value < 0) throw new Error('EBML VINT value must be non-negative')
  if (value <= 0x7e) return new Uint8Array([0x80 | value])
  if (value <= 0x3ffe) return new Uint8Array([0x40 | (value >>> 8), value & 0xff])
  if (value <= 0x1ffffe) return new Uint8Array([0x20 | (value >>> 16), (value >>> 8) & 0xff, value & 0xff])
  if (value <= 0x0ffffffe) {
    return new Uint8Array([
      0x10 | (value >>> 24),
      (value >>> 16) & 0xff,
      (value >>> 8) & 0xff,
      value & 0xff,
    ])
  }
  // 5–8 byte VINT via BigInt for sizes above 256 MiB
  const big = BigInt(Math.floor(value))
  for (let width = 5; width <= 8; width++) {
    const max = (1n << BigInt(width * 7)) - 2n
    if (big <= max) {
      const out = new Uint8Array(width)
      for (let i = width - 1; i >= 0; i--) {
        out[i] = Number((big >> BigInt((width - 1 - i) * 8)) & 0xffn)
      }
      out[0] |= 1 << (8 - width)
      return out
    }
  }
  throw new Error('EBML VINT value overflow')
}

function encodeUint(value: number): Uint8Array {
  if (value <= 0) return new Uint8Array([0])
  const bytes: number[] = []
  let current = Math.floor(value)
  while (current > 0) {
    bytes.unshift(current & 0xff)
    current = Math.floor(current / 256)
  }
  return new Uint8Array(bytes)
}

function encodeFloat64(value: number): Uint8Array {
  const buf = new ArrayBuffer(8)
  new DataView(buf).setFloat64(0, value, false)
  return new Uint8Array(buf)
}

function encodeAscii(value: string): Uint8Array {
  const out = new Uint8Array(value.length)
  for (let i = 0; i < value.length; i++) out[i] = value.charCodeAt(i) & 0x7f
  return out
}

function element(id: number, payload: Uint8Array): Uint8Array {
  const idBytes = encodeId(id)
  const sizeBytes = encodeVint(payload.length)
  const out = new Uint8Array(idBytes.length + sizeBytes.length + payload.length)
  out.set(idBytes, 0)
  out.set(sizeBytes, idBytes.length)
  out.set(payload, idBytes.length + sizeBytes.length)
  return out
}

function master(id: number, children: Uint8Array[]): Uint8Array {
  return element(id, concatBytes(children))
}

function uintElement(id: number, value: number): Uint8Array {
  return element(id, encodeUint(value))
}

function floatElement(id: number, value: number): Uint8Array {
  return element(id, encodeFloat64(value))
}

function stringElement(id: number, value: string): Uint8Array {
  return element(id, encodeAscii(value))
}

export function buildOpusHead(sampleRate: number, channels: number, preSkip = 312): Uint8Array {
  const out = new Uint8Array(19)
  out.set(encodeAscii('OpusHead'), 0)
  const view = new DataView(out.buffer)
  view.setUint8(8, 1) // Version
  view.setUint8(9, channels)
  view.setUint16(10, preSkip, true)
  view.setUint32(12, Math.round(sampleRate), true)
  view.setInt16(16, 0, true) // Output gain
  view.setUint8(18, 0) // Mapping family
  return out
}

function buildSimpleBlock(trackNumber: number, relativeTimestampMs: number, isKey: boolean, payload: Uint8Array): Uint8Array {
  const trackVint = encodeVint(trackNumber)
  const header = new Uint8Array(trackVint.length + 3)
  header.set(trackVint, 0)
  const view = new DataView(header.buffer)
  view.setInt16(trackVint.length, Math.max(-32768, Math.min(32767, relativeTimestampMs)), false)
  header[trackVint.length + 2] = isKey ? 0x80 : 0x00
  const blockData = new Uint8Array(header.length + payload.length)
  blockData.set(header, 0)
  blockData.set(payload, header.length)
  return element(0xa3, blockData)
}

export function muxWebm({ video, audio, blocks, durationMs }: MuxWebmOptions): Uint8Array {
  if (!video && !audio) throw new Error('WebM muxer requires at least one track')
  const videoTrackNumber = video ? 1 : 0
  const audioTrackNumber = audio ? (video ? 2 : 1) : 0

  const ebmlHeader = master(0x1a45dfa3, [
    uintElement(0x4286, 1), // EBMLVersion
    uintElement(0x42f7, 1), // EBMLReadVersion
    uintElement(0x42f2, 4), // EBMLMaxIDLength
    uintElement(0x42f3, 8), // EBMLMaxSizeLength
    stringElement(0x4282, 'webm'), // DocType
    uintElement(0x4287, 4), // DocTypeVersion
    uintElement(0x4285, 2), // DocTypeReadVersion
  ])

  const filtered = blocks
    .filter(block => (block.track === 'video' ? !!video : !!audio) && block.data.length > 0)
    .map(block => ({ ...block, timestampMs: Math.max(0, Math.round(block.timestampMs)) }))
    .sort((a, b) => a.timestampMs - b.timestampMs || (a.track === b.track ? 0 : a.track === 'video' ? -1 : 1))

  const baseMs = filtered.length > 0 ? filtered[0].timestampMs : 0
  const normalized = filtered.map(block => ({ ...block, timestampMs: block.timestampMs - baseMs }))
  const lastMs = normalized.length > 0 ? normalized[normalized.length - 1].timestampMs : 0
  const totalDurationMs = Math.max(durationMs ?? 0, lastMs)

  const infoChildren = [
    uintElement(0x2ad7b1, 1_000_000), // TimestampScale = 1ms
    stringElement(0x4d80, 'mew'), // MuxingApp
    stringElement(0x5741, 'mew'), // WritingApp
  ]
  if (totalDurationMs > 0) infoChildren.push(floatElement(0x4489, totalDurationMs))
  const info = master(0x1549a966, infoChildren)

  const trackEntries: Uint8Array[] = []
  if (video) {
    trackEntries.push(master(0xae, [
      uintElement(0xd7, videoTrackNumber), // TrackNumber
      uintElement(0x73c5, videoTrackNumber), // TrackUID
      uintElement(0x83, 1), // TrackType: video
      stringElement(0x86, video.codec), // CodecID
      master(0xe0, [
        uintElement(0xb0, Math.max(2, Math.round(video.width))), // PixelWidth
        uintElement(0xba, Math.max(2, Math.round(video.height))), // PixelHeight
      ]),
    ]))
  }
  if (audio) {
    trackEntries.push(master(0xae, [
      uintElement(0xd7, audioTrackNumber), // TrackNumber
      uintElement(0x73c5, audioTrackNumber), // TrackUID
      uintElement(0x83, 2), // TrackType: audio
      stringElement(0x86, 'A_OPUS'), // CodecID
      element(0x63a2, buildOpusHead(audio.sampleRate, audio.channels, audio.preSkip ?? 312)), // CodecPrivate
      uintElement(0x56aa, OPUS_CODEC_DELAY_NS), // CodecDelay
      uintElement(0x56bb, OPUS_SEEK_PREROLL_NS), // SeekPreRoll
      master(0xe1, [
        floatElement(0xb5, audio.sampleRate), // SamplingFrequency
        uintElement(0x9f, audio.channels), // Channels
      ]),
    ]))
  }
  const tracks = master(0x1654ae6b, trackEntries)

  // Group SimpleBlocks into Clusters and record Cue points for fast seeking.
  const clusterElements: Uint8Array[] = []
  const cuePoints: { timeMs: number; trackNumber: number; offsetInSegment: number }[] = []
  let segmentBodyOffset = info.length + tracks.length

  let clusterStartMs = 0
  let clusterBlocks: Uint8Array[] = []
  let clusterCueTrack = video ? videoTrackNumber : audioTrackNumber

  const flushCluster = () => {
    if (clusterBlocks.length === 0) return
    const cluster = master(0x1f43b675, [
      uintElement(0xe7, clusterStartMs), // Timestamp
      ...clusterBlocks,
    ])
    cuePoints.push({
      timeMs: clusterStartMs,
      trackNumber: clusterCueTrack,
      offsetInSegment: segmentBodyOffset,
    })
    segmentBodyOffset += cluster.length
    clusterElements.push(cluster)
    clusterBlocks = []
  }

  for (const block of normalized) {
    const trackNumber = block.track === 'video' ? videoTrackNumber : audioTrackNumber
    const isVideoKey = block.track === 'video' && block.isKey
    const exceedsCluster = clusterBlocks.length > 0 && (
      block.timestampMs - clusterStartMs >= MAX_CLUSTER_DURATION_MS
      || (isVideoKey && block.timestampMs > clusterStartMs)
    )
    if (exceedsCluster) flushCluster()
    if (clusterBlocks.length === 0) {
      clusterStartMs = block.timestampMs
      clusterCueTrack = video ? videoTrackNumber : audioTrackNumber
    }
    const relMs = block.timestampMs - clusterStartMs
    clusterBlocks.push(buildSimpleBlock(trackNumber, relMs, block.isKey, block.data))
  }
  flushCluster()

  const segmentChildren: Uint8Array[] = [info, tracks, ...clusterElements]
  if (cuePoints.length > 0) {
    const cues = master(0x1c53bb6b, cuePoints.map(cue => master(0xbb, [
      uintElement(0xb3, cue.timeMs), // CueTime
      master(0xb7, [
        uintElement(0xf7, cue.trackNumber), // CueTrack
        uintElement(0xf1, cue.offsetInSegment), // CueClusterPosition
      ]),
    ])))
    segmentChildren.push(cues)
  }

  const segment = master(0x18538067, segmentChildren)
  return concatBytes([ebmlHeader, segment])
}
