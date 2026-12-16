import test from 'node:test'
import assert from 'node:assert/strict'
import { clipboardFiles } from './clipboard-files.ts'

test('clipboard files keep every copied file, including videos, without duplicating file items', () => {
  const photo = new File(['one'], 'one.png', { type: 'image/png' })
  const video = new File(['two'], 'clip.mp4', { type: 'video/mp4' })
  const unknown = new File(['three'], 'clip.mkv', { type: '' })
  const data = {
    files: [photo, video, unknown],
    items: [{ kind: 'file', type: 'image/png', getAsFile: () => photo }],
  } as unknown as DataTransfer
  assert.deepEqual(clipboardFiles(data), [photo, video, unknown])
})

test('clipboard files fall back to file items, ignoring missing files and text', () => {
  const video = new File(['video'], 'clip.webm', { type: 'video/webm' })
  const data = {
    files: [],
    items: [
      { kind: 'string', type: 'text/plain', getAsFile: () => null },
      { kind: 'file', type: 'image/png', getAsFile: () => null },
      { kind: 'file', type: 'video/webm', getAsFile: () => video },
    ],
  } as unknown as DataTransfer
  assert.deepEqual(clipboardFiles(data), [video])
  assert.deepEqual(clipboardFiles(null), [])
})
