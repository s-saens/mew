import assert from 'node:assert/strict'
import test from 'node:test'
import { Window } from 'happy-dom'
import { act, createElement, useEffect } from 'react'
import { useAntigravityInstructions } from './use-antigravity-instructions.ts'

test('a restored Antigravity chat keeps its choice across tabs, account defaults and project switches', async t => {
  const win = new Window()
  for (const name of ['window', 'document', 'localStorage'] as const) {
    Object.defineProperty(globalThis, name, { configurable: true, value: win[name] })
  }
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true })
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.createElement('div'))
  t.after(async () => { await act(() => root.unmount()); await win.happyDOM.close() })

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
