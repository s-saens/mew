import test from 'node:test'
import assert from 'node:assert/strict'
import { buildOpusHead, encodeVint, muxWebm } from './webm-muxer.ts'

function containsBytes(haystack: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer
    }
    return true
  }
  return false
}

test('encodeVint encodes boundary lengths without reserved all-ones values', () => {
  assert.deepEqual([...encodeVint(0)], [0x80])
  assert.deepEqual([...encodeVint(0x7e)], [0xfe])
  // 0x7f must expand to 2-byte VINT because 0xff means unknown size in EBML
  assert.deepEqual([...encodeVint(0x7f)], [0x40, 0x7f])
  assert.deepEqual([...encodeVint(0x3ffe)], [0x7f, 0xfe])
  assert.deepEqual([...encodeVint(0x3fff)], [0x20, 0x3f, 0xff])
})

test('buildOpusHead produces 19-byte RFC 7845 OpusHead header', () => {
  const head = buildOpusHead(48000, 1, 312)
  assert.equal(head.length, 19)
  assert.equal(Buffer.from(head.subarray(0, 8)).toString('ascii'), 'OpusHead')
  const view = new DataView(head.buffer)
  assert.equal(view.getUint8(8), 1)
  assert.equal(view.getUint8(9), 1)
  assert.equal(view.getUint16(10, true), 312)
  assert.equal(view.getUint32(12, true), 48000)
})

test('muxWebm builds valid EBML header, tracks, clusters, and cues for video+audio', () => {
  const webm = muxWebm({
    video: { codec: 'V_VP9', width: 640, height: 360 },
    audio: { sampleRate: 48000, channels: 1 },
    durationMs: 4500,
    blocks: [
      { track: 'video', timestampMs: 0, isKey: true, data: new Uint8Array([1, 2, 3, 4]) },
      { track: 'audio', timestampMs: 20, isKey: true, data: new Uint8Array([5, 6, 7]) },
      { track: 'video', timestampMs: 4200, isKey: true, data: new Uint8Array([8, 9, 10, 11]) },
    ],
  })

  // EBML header magic 0x1A45DFA3
  assert.deepEqual([...webm.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3])
  // DocType "webm", codecs "V_VP9" and "A_OPUS", OpusHead
  assert.equal(containsBytes(webm, Buffer.from('webm')), true)
  assert.equal(containsBytes(webm, Buffer.from('V_VP9')), true)
  assert.equal(containsBytes(webm, Buffer.from('A_OPUS')), true)
  assert.equal(containsBytes(webm, Buffer.from('OpusHead')), true)
  // Cues element ID 0x1C53BB6B
  assert.equal(containsBytes(webm, new Uint8Array([0x1c, 0x53, 0xbb, 0x6b])), true)
})

test('muxWebm supports audio-only streams for .weba output', () => {
  const weba = muxWebm({
    audio: { sampleRate: 48000, channels: 1 },
    durationMs: 1000,
    blocks: [
      { track: 'audio', timestampMs: 0, isKey: true, data: new Uint8Array([0xaa, 0xbb]) },
      { track: 'audio', timestampMs: 20, isKey: true, data: new Uint8Array([0xcc, 0xdd]) },
    ],
  })
  assert.deepEqual([...weba.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3])
  assert.equal(containsBytes(weba, Buffer.from('A_OPUS')), true)
  assert.equal(containsBytes(weba, Buffer.from('V_VP9')), false)
})
