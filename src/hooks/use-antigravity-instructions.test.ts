import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { act, createElement, useEffect } from 'react'
import type { AntigravityInstructionsState } from '../../shared/antigravity-instructions.ts'
import { useAntigravityInstructions, type AntigravityInstructionsTransport } from './use-antigravity-instructions.ts'

async function withDom(t: test.TestContext) {
  const win = new Window()
  for (const name of ['window', 'document', 'localStorage', 'Event'] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, value: win[name] })
  }
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true })
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.createElement('div'))
  t.after(async () => { await act(() => root.unmount()); await win.happyDOM.close() })
  return { win, root }
}

test('a restored Antigravity chat keeps its choice across tabs, account defaults and project switches', async t => {
  const { root } = await withDom(t)
  const defaults = { account: 'first', cwd: '/one', tab: 'first-tab', runtime: 'antigravity' }
  type Props = typeof defaults & { session: string | null; historyDisabled?: boolean }
  let choice!: ReturnType<typeof useAntigravityInstructions>
  function Fixture({ runtime, account, cwd, tab, session, historyDisabled }: Props) {
    const current = useAntigravityInstructions(runtime, account, cwd, tab, session, historyDisabled)
    useEffect(() => { choice = current }, [current])
    return null
  }
  const open = async (session: string | null, props: Partial<Props> = {}) => {
    await act(() => root.render(createElement(Fixture, { ...defaults, session, ...props })))
  }

  await open(null)
  await act(() => choice.chooseAntigravityInstructions(false, false))
  await open('first-session')
  await open('second-session')
  assert.equal(choice.showAntigravityInstructionPrompt, true)
  await act(() => choice.chooseAntigravityInstructions(true, true))
  await open('first-session', { tab: 'restored-tab' })
  assert.equal(choice.showAntigravityInstructionPrompt, false)
  assert.equal(choice.disableMewInstructions, false)
  await open('third-session', { cwd: '/two' })
  assert.equal(choice.disableMewInstructions, true)
  await open('old-chat', { historyDisabled: false })
  assert.equal(choice.disableMewInstructions, false, 'a legacy conversation retains its prompt settings')
  await open('separate-chat', { account: 'second' })
  assert.equal(choice.showAntigravityInstructionPrompt, true)
  await open('second-session', { runtime: 'codex' })
  assert.equal(choice.showAntigravityInstructionPrompt, false)
  assert.equal(choice.disableMewInstructions, false)
})

test('account choice syncs across devices without prompt flash, migrates legacy cache, and reacts to presence updates', async t => {
  const { win, root } = await withDom(t)
  let server: AntigravityInstructionsState | null = null
  const writes: Array<{ state: AntigravityInstructionsState; initialize: boolean }> = []
  let pendingResolve: ((value: AntigravityInstructionsState | null) => void) | null = null
  let holdInitialRead = true
  let reads = 0

  const transport: AntigravityInstructionsTransport = {
    read: async () => {
      reads += 1
      if (holdInitialRead) {
        holdInitialRead = false
        return new Promise<AntigravityInstructionsState | null>(resolve => { pendingResolve = resolve })
      }
      return server
    },
    write: async (state, initialize) => {
      writes.push({ state, initialize })
      if (!initialize || !server) server = state
      return server
    },
  }

  type Props = { account: string; tab?: string; session?: string | null }
  let choice!: ReturnType<typeof useAntigravityInstructions>
  function Fixture({ account, tab = 'tab-1', session = null }: Props) {
    const current = useAntigravityInstructions('antigravity', account, '/project', tab, session, undefined, transport)
    useEffect(() => { choice = current }, [current])
    return null
  }
  const render = (props: Props) => act(async () => {
    root.render(createElement(Fixture, props))
    await Promise.resolve()
    await Promise.resolve()
  })

  // Device 2 starts with empty localStorage while server already saved disableMewInstructions: true.
  server = { disableMewInstructions: true }
  await render({ account: 'alice@example.com' })
  assert.equal(choice.showAntigravityInstructionPrompt, false, 'prompt must not flash while initial account sync is pending')
  assert.equal(choice.disableMewInstructions, false)

  await act(async () => {
    pendingResolve?.(server)
    await Promise.resolve()
    await Promise.resolve()
  })
  assert.equal(choice.showAntigravityInstructionPrompt, false)
  assert.equal(choice.disableMewInstructions, true)
  assert.equal(win.localStorage.getItem('mew:antigravity-instructions:"alice@example.com"'), 'disable')

  // Legacy device with cached local choice migrates to an account with no server record yet.
  server = null
  win.localStorage.setItem('mew:antigravity-instructions:"legacy@example.com"', 'keep')
  await render({ account: 'legacy@example.com' })
  assert.deepEqual(writes, [{ state: { disableMewInstructions: false }, initialize: true }])
  assert.deepEqual(server, { disableMewInstructions: false })
  assert.equal(choice.showAntigravityInstructionPrompt, false)
  assert.equal(choice.disableMewInstructions, false)

  // A fresh account with no server record sees the prompt, and another device saving dismisses it live.
  server = null
  await render({ account: 'bob@example.com' })
  assert.equal(choice.showAntigravityInstructionPrompt, true)
  server = { disableMewInstructions: true }
  await act(async () => {
    win.dispatchEvent(new win.Event('mew:antigravity-instructions-changed'))
    await Promise.resolve()
    await Promise.resolve()
  })
  assert.equal(choice.showAntigravityInstructionPrompt, false)
  assert.equal(choice.disableMewInstructions, true)

  // Guest accounts skip server requests and evaluate locally.
  const readsBeforeGuest = reads
  await render({ account: 'guest' })
  assert.equal(reads, readsBeforeGuest)
  assert.equal(choice.showAntigravityInstructionPrompt, true)
})
