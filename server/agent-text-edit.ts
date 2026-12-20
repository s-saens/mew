import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { TextDecoder } from 'node:util'
import { fileAccess } from './access-policy.ts'
import type { RequestAuth } from './reqAuth.ts'
import { resolveProjectPath, WORKSPACE_PROJECT, workspacePaths } from './paths.ts'
import { activeFileRoom } from './collab.ts'
import { markdownRoomEdit } from './collabAgent.ts'
import * as Y from 'ywasm'

const MAX_BYTES = 1024 * 1024
const MAX_PASSAGE = 32768

function locate(text: string, expected: string) {
  const start = text.indexOf(expected)
  if (start === -1 || text.indexOf(expected, start + 1) !== -1) throw new Error('CONFLICT: reread the passage and supply unique context')
  return start
}

function replaceOnDisk(file: string, before: Buffer, next: string, mode: number) {
  const temp = path.join(path.dirname(file), '.mew-edit-' + randomUUID())
  const fd = fs.openSync(temp, 'wx', 0o600)
  try {
    try {
      fs.writeFileSync(fd, next)
      fs.fchmodSync(fd, mode & 0o777)
    } finally { fs.closeSync(fd) }
    if (!fs.readFileSync(file).equals(before)) throw new Error('CONFLICT: file changed')
    fs.renameSync(temp, file)
  } finally { fs.rmSync(temp, { force: true }) }
}

export function validateAgentPath(rel: unknown): asserts rel is string {
  if (typeof rel !== 'string' || !rel || path.isAbsolute(rel) || rel.includes('\\') ||
      rel.split('/').some(s => !s || s === '..' || s === '.' || s.toLowerCase() === '.git')) throw new Error('Invalid workspace-relative path')
}

export function validateAgentTextEdit(rel: string, expected: string, replacement: string) {
  validateAgentPath(rel)
  if (typeof expected !== 'string' || !expected || typeof replacement !== 'string' ||
      Math.max(expected.length, replacement.length) > MAX_PASSAGE) throw new Error('Supply a nonempty expected passage and a bounded replacement')
}

/** No awaits between verification, rename and room publication. Other Mew edits cannot interleave. */
export function editAgentText(auth: RequestAuth, rel: string, expected: string, replacement: string) {
  validateAgentTextEdit(rel, expected, replacement)
  if (!fileAccess(auth, WORKSPACE_PROJECT, rel).edit) throw new Error('File access denied')
  const file = resolveProjectPath(WORKSPACE_PROJECT, rel)
  if (fs.realpathSync(file).split(path.sep).includes('archives')) throw new Error('Archived file is read-only')
  if (fs.realpathSync(file) !== path.join(fs.realpathSync(workspacePaths.root), rel)) throw new Error('Unsupported symbolic link')
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_BYTES) throw new Error('Expected a regular text file up to 1 MiB')
  const before = fs.readFileSync(file)
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(before)
  if (text.includes('\0') || replacement.includes('\0') || Buffer.from(replacement).toString('utf8') !== replacement) throw new Error('Expected UTF-8 text')
  const offset = locate(text, expected)
  const next = text.slice(0, offset) + replacement + text.slice(offset + expected.length)
  if (Buffer.byteLength(next) > MAX_BYTES) throw new Error('Result exceeds 1 MiB')
  const room = activeFileRoom(file)
  let publish: (() => void) | undefined
  if (room && !room.source && file.endsWith('.md')) {
    publish = markdownRoomEdit(room.key, text, next)
  } else if (room) {
    const doc = new Y.YDoc(undefined)
    try {
      Y.applyUpdate(doc, room.snapshot(), 'remote')
      const shared = doc.getText('content')
      if (shared.toString(undefined) !== text) throw new Error('CONFLICT: editor and disk differ; retry after saving')
      const baseline = Y.encodeStateVector(doc)
      const txn = doc.beginTransaction('agent')
      try {
        shared.delete(offset, expected.length, txn)
        if (replacement) shared.insert(offset, replacement, undefined, txn)
      } finally { txn.free(); shared.free() }
      const update = Y.encodeStateAsUpdate(doc, baseline)
      publish = () => room.publish(update)
    } finally { doc.free() }
  }
  if (next !== text) {
    replaceOnDisk(file, before, next, stat.mode)
    publish?.()
  }
  return 'Applied'
}
