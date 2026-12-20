import type { Yrs } from '../runtime/yrs.ts'
import { YrsDocument } from '@mew/editor/yrs'
import type { YText, YTextEvent } from 'ywasm'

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
  private doc: YrsDocument

  constructor(doc: YrsDocument) {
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
    this.doc.edit(this, txn => {
      if (to > from) this.text.delete(from, to - from, txn)
      if (insert) this.text.insert(from, insert, undefined, txn)
    })
    this.changes = []
  }

  destroy() {
    this.listener = undefined
    this.text.free()
  }
}

export class YrsReplica extends YrsDocument {
  readonly source?: YrsSource

  constructor(api: Yrs, source: boolean, send: (update: Uint8Array) => void) {
    super(api, send)
    if (source) this.source = new YrsSource(this)
  }

  receive(update: Uint8Array) {
    this.apply(update)
    this.source?.flushRemote()
  }

  override destroy() {
    if (!this.closed) this.source?.destroy()
    super.destroy()
  }
}
