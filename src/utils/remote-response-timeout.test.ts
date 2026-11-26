import test from 'node:test'
import assert from 'node:assert/strict'
import { DataChannelTransport } from './remote-transport.ts'
import type { RemoteFrame } from '../../shared/remote-access.ts'

class Wire extends EventTarget {
  readyState = 'open'
  bufferedAmount = 0
  frames: RemoteFrame[] = []
  send(data: string) { this.frames.push(JSON.parse(data)) }
  close() { this.readyState = 'closed' }
}

const settle = async (predicate: () => boolean) => {
  for (let i = 0; i < 40 && !predicate(); i++) await new Promise(resolve => setImmediate(resolve))
  assert.equal(predicate(), true)
}

test('remote requests enforce the standard response deadline and retain explicit cancellation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL('https://mew.example/') })
  const wire = new Wire(), transport = new DataChannelTransport(wire as never)
  t.after(() => { transport.close(); if (previous) Object.defineProperty(globalThis, 'location', previous); else Reflect.deleteProperty(globalThis, 'location') })
  const controller = new AbortController()
  let cancelledFinished = false, timedOut = false
  const cancelled = transport.fetch('/api/one', { method: 'POST', body: 'one', signal: controller.signal }).catch(() => { cancelledFinished = true })
  const pending = transport.fetch('/api/two', { method: 'POST', body: 'two' }).catch(() => { timedOut = true })
  await settle(() => wire.frames.filter(frame => frame.type === 'end').length === 2)
  controller.abort()
  await cancelled
  assert.equal(cancelledFinished, true)
  t.mock.timers.tick(29_999)
  assert.equal(timedOut, false)
  t.mock.timers.tick(1)
  await pending
  assert.equal(timedOut, true)
  await settle(() => wire.frames.filter(frame => frame.type === 'cancel').length === 2)
})
