import type { YDoc, YTransaction, YUndoManager, YXmlFragment, YText, Awareness } from 'ywasm'

export type Yrs = typeof import('ywasm')
type Change = { added: number[]; updated: number[]; removed: number[] }
type Listener = (change: Change, origin: unknown) => void

// The wasm binding takes ownership of its document, and calls observers
// while Rust still holds a write lock. Deliver events after the call returns.
export class YrsPresence {
  readonly clientID: number
  private api: Yrs
  private state: Awareness
  private listeners = { update: new Set<Listener>(), change: new Set<Listener>() }
  private pending: { event: 'update' | 'change'; change: Change }[] = []
  private timer: ReturnType<typeof setInterval>
  private closed = false

  constructor(api: Yrs, id?: number) {
    this.api = api
    const doc = new api.YDoc(id === undefined ? undefined : { clientID: id })
    this.clientID = doc.id
    this.state = new api.Awareness(doc)
    for (const event of ['change', 'update'] as const) {
      this.state.on(event, (change: Change) => this.pending.push({ event, change }))
    }
    this.timer = setInterval(() => {
      const local = this.getLocalState()
      if (local) this.setLocalState(local)
      const expired = []
      const meta = this.state.meta
      for (const key of this.getStates().keys()) {
        if (key !== this.clientID && Date.now() - meta.get(key).last_updated > 30_000) expired.push(key)
      }
      if (expired.length) this.remove(expired)
    }, 15_000)
    const timer: unknown = this.timer
    if (typeof timer === 'object' && timer && 'unref' in timer && typeof timer.unref === 'function') timer.unref()
  }

  private flush(origin?: unknown) {
    for (const { event, change } of this.pending.splice(0)) {
      for (const callback of this.listeners[event]) callback(change, origin)
    }
  }

  getLocalState() { return this.closed ? null : this.state.getLocalState() }
  getStates(): Map<number, Record<string, any>> { return this.closed ? new Map() : this.state.getStates() }
  setLocalState(value: object | null) {
    if (this.closed) return
    this.state.setLocalState(value)
    this.flush()
  }
  setLocalStateField(key: string, value: unknown) {
    this.setLocalState({ ...this.getLocalState(), [key]: value })
  }
  on(event: 'update' | 'change', listener: Listener) { this.listeners[event].add(listener) }
  off(event: 'update' | 'change', listener: Listener) { this.listeners[event].delete(listener) }
  encode(ids: number[]) { return this.api.encodeAwarenessUpdate(this.state, ids) }
  receive(bytes: Uint8Array, origin: unknown) {
    this.api.applyAwarenessUpdate(this.state, bytes, undefined)
    this.flush(origin)
  }
  remove(ids: number[], origin?: unknown) {
    if (!ids.length) return
    this.api.removeAwarenessStates(this.state, BigUint64Array.from(ids, BigInt))
    this.flush(origin)
  }
  destroy() {
    if (this.closed) return
    clearInterval(this.timer)
    this.listeners.change.clear()
    this.listeners.update.clear()
    this.closed = true
    this.state.free()
  }
}

type Changed = (origin: unknown) => void

export class YrsDocument {
  readonly api: Yrs
  readonly raw: YDoc
  readonly awareness: YrsPresence
  private listeners = new Set<Changed>()
  private pending: Uint8Array[] = []
  private publish?: (bytes: Uint8Array) => void
  private seeding = false
  closed = false

  constructor(api: Yrs, publish?: (bytes: Uint8Array) => void) {
    this.api = api
    this.raw = new api.YDoc(undefined)
    this.awareness = new YrsPresence(api, this.raw.id)
    this.publish = publish
    this.raw.on('update', (bytes: Uint8Array) => { this.pending.push(bytes) })
  }
  getText(name: string) { return this.raw.getText(name) }
  getXmlFragment(name: string) { return this.raw.getXmlFragment(name) }
  vector() { return this.api.encodeStateVector(this.raw) }
  diff(vector?: Uint8Array) { return this.api.encodeStateAsUpdate(this.raw, vector) }
  subscribe(listener: Changed) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private flush(origin: unknown, local: boolean) {
    if (!this.pending.length) return
    const packets = this.pending
    this.pending = []
    if (local) for (const packet of packets) this.publish?.(packet)
    for (const listener of this.listeners) listener(origin)
  }
  apply(bytes: Uint8Array, local = false) {
    this.api.applyUpdate(this.raw, bytes, 'remote')
    this.flush(null, local)
  }
  seed(fn: () => void) {
    this.seeding = true
    try { fn() } finally { this.seeding = false }
  }
  edit(origin: unknown, fn: (txn: YTransaction) => void, track = true) {
    const txn = this.raw.beginTransaction(!this.seeding && track ? 'editor' : 'seed')
    try { fn(txn) } finally {
      txn.free()
      this.flush(origin, true)
    }
  }
  // Presence data comes from other clients, including older editors.
  resolve(position: unknown): number | undefined {
    try { return this.api.createAbsolutePositionFromRelativePosition(position, this.raw)?.index }
    catch { return undefined }
  }
  history(scope: YXmlFragment | YText) {
    const manager = new this.api.YUndoManager({ trackedOrigins: ['editor'] })
    manager.addToScope([scope])
    return manager
  }
  replay(manager: YUndoManager, action: 'undo' | 'redo') {
    if (this.closed || !(action === 'undo' ? manager.canUndo : manager.canRedo)) return false
    manager[action]()
    this.flush(null, true)
    return true
  }
  destroy() {
    if (this.closed) return
    this.closed = true
    this.listeners.clear()
    this.awareness.destroy()
    this.raw.free()
  }
}
