import type { Yrs } from '../runtime/yrs.ts'
import type { YDoc, YText, YTextEvent } from 'ywasm'

type Change = { retain?: number; insert?: string; delete?: number }
export type SourceEdit = { from: number; to: number; insert: string }

function betweenSurrogates(value: string, offset: number) {
  return offset > 0 && offset < value.length && /[\uDC00-\uDFFF]/.test(value[offset])
}

// Yrs indexes UTF-16 like the editor. A shared high or low surrogate is not
// an independently editable prefix or suffix.
export function sourceEdit(before: string, after: string, offset = 0): SourceEdit {
  let start = 0, end = before.length, nextEnd = after.length
  while (start < end && before[start] === after[start]) start++
  if (betweenSurrogates(before, start)) start--
  while (end > start && nextEnd > start && before[end - 1] === after[nextEnd - 1]) { end--; nextEnd-- }
  if (betweenSurrogates(before, end)) { end++; nextEnd++ }
  return { from: offset + start, to: offset + end, insert: after.slice(start, nextEnd) }
}

export class YrsSource {
  private seeded = false
  private text: YText
  private changes: Change[] = []
  private listener?: (edits: SourceEdit[]) => void
  private doc: YDoc

  constructor(doc: YDoc) {
    this.doc = doc
    this.text = doc.getText('content')
    this.text.observe((event: YTextEvent) => {
      if (this.listener) this.changes = event.delta
    })
  }

  read() { return this.text.toString(undefined) }

  initialize(local: string, needsSeed: boolean) {
    if (!this.seeded && needsSeed && !this.text.length(undefined)) {
      this.seeded = true
      this.edit({ from: 0, to: 0, insert: local })
      return local
    }
    this.seeded = true
    return this.read()
  }

  subscribe(listener: (edits: SourceEdit[]) => void) {
    this.listener = listener
    return () => { if (this.listener === listener) this.listener = undefined }
  }

  // Notify React only after the WebAssembly transaction has released its lock.
  flushRemote() {
    const changes = this.changes
    this.changes = []
    if (!changes.length) return
    let cursor = 0
    const edits: SourceEdit[] = []
    for (const change of changes) {
      cursor += change.retain ?? 0
      if (change.delete || change.insert) {
        const insert = change.insert ?? ''
        edits.push({ from: cursor, to: cursor + (change.delete ?? 0), insert })
        cursor += insert.length
      }
    }
    if (edits.length) this.listener?.(edits)
  }

  edit({ from, to, insert }: SourceEdit) {
    if (from === to && !insert) return
    const txn = this.doc.beginTransaction('editor')
    try {
      if (to > from) this.text.delete(from, to - from, txn)
      if (insert) this.text.insert(from, insert, undefined, txn)
    } finally {
      txn.free()
      this.changes = []
    }
  }

  destroy() {
    this.listener = undefined
    this.text.free()
  }
}

// File sync vectors, reconnect diffs and incoming updates all use the same
// Yrs store. Only bindings requiring Y.Doc receive a local projection.
export class YrsReplica {
  private api: Yrs
  private doc: YDoc
  readonly source?: YrsSource
  private receiving = false

  constructor(api: Yrs, source: boolean, send: (update: Uint8Array) => void) {
    this.api = api
    this.doc = new api.YDoc(undefined)
    if (source) this.source = new YrsSource(this.doc)
    this.doc.on('update', (bytes: Uint8Array) => {
      if (!this.receiving) send(bytes)
    })
  }

  vector() { return this.api.encodeStateVector(this.doc) }
  diff(vector: Uint8Array) { return this.api.encodeStateAsUpdate(this.doc, vector) }
  local(update: Uint8Array) { this.api.applyUpdate(this.doc, update, 'binding') }
  receive(update: Uint8Array) {
    this.receiving = true
    try { this.api.applyUpdate(this.doc, update, 'remote') }
    finally { this.receiving = false }
    this.source?.flushRemote()
  }
  destroy() {
    this.source?.destroy()
    this.doc.free()
  }
}
