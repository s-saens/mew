import { useEffect, useRef, useState } from 'react'
import { scopedBrowserStorage } from '@mew/ui/browser-storage-scope'
import type { AntigravityInstructionsState } from '../../shared/antigravity-instructions.ts'
import { fetchAntigravityInstructions, saveAntigravityInstructions } from '../api/antigravity-instructions.ts'
import { createAntigravityInstructionsSync } from '../utils/antigravity-instructions.ts'

function readChoice(key: string | null): boolean | undefined {
  if (!key) return undefined
  try {
    const value = scopedBrowserStorage().getItem(key)
    if (value === 'disable') return true
    if (value === 'keep') return false
  } catch { /* Storage can be unavailable in this browser. */ }
}

function writeChoice(key: string, disable: boolean) {
  try { scopedBrowserStorage().setItem(key, disable ? 'disable' : 'keep') } catch { /* The current conversation can still use its in-memory choice. */ }
}

export interface AntigravityInstructionsTransport {
  read: () => Promise<AntigravityInstructionsState | null>
  write: (state: AntigravityInstructionsState, initialize: boolean) => Promise<AntigravityInstructionsState>
}

const defaultTransport: AntigravityInstructionsTransport = {
  read: () => fetchAntigravityInstructions(),
  write: (state, initialize) => saveAntigravityInstructions(state, initialize),
}

export function useAntigravityInstructions(
  runtime: string,
  account: string,
  cwd: string,
  tabId: string,
  sessionId: string | null,
  historyDisabled: boolean | undefined,
  transport: AntigravityInstructionsTransport = defaultTransport,
) {
  const active = runtime === 'antigravity'
  const tab = active ? JSON.stringify([account, cwd, tabId]) : null
  const accountKey = active ? `mew:antigravity-instructions:${JSON.stringify(account)}` : null
  const sessionKey = active && sessionId ? `mew:antigravity-instructions:${JSON.stringify([account, cwd, sessionId])}` : null
  const syncAccount = active && account !== 'guest' ? account : null
  const syncRef = useRef<ReturnType<typeof createAntigravityInstructionsSync> | null>(null)
  const transportRef = useRef(transport)
  transportRef.current = transport

  function load(pending?: boolean, previous?: { accountKey: string | null; remembered: boolean | undefined; settled: boolean }) {
    const sameAccount = previous && previous.accountKey === accountKey
    const remembered = sameAccount && previous.remembered !== undefined ? previous.remembered : readChoice(accountKey)
    const settled = !syncAccount || remembered !== undefined || Boolean(sameAccount && previous.settled)
    return { accountKey, tab, sessionKey, selected: readChoice(sessionKey) ?? pending, remembered, settled }
  }

  const [saved, setSaved] = useState(() => load())
  let current = saved
  if (saved.accountKey !== accountKey || saved.tab !== tab || saved.sessionKey !== sessionKey) {
    // Carry a choice made during ACP startup into the first assigned session.
    current = load(saved.tab === tab && saved.sessionKey === null ? saved.selected : undefined, saved)
    setSaved(current)
  }
  const { selected, remembered, settled } = current
  useEffect(() => {
    if (sessionKey && selected !== undefined) writeChoice(sessionKey, selected)
  }, [sessionKey, selected])

  useEffect(() => {
    if (!syncAccount || !accountKey) {
      syncRef.current = null
      return
    }
    const controller = createAntigravityInstructionsSync(readChoice(accountKey), {
      read: () => transportRef.current.read(),
      write: (state, initialize) => transportRef.current.write(state, initialize),
      apply: (value, nextSettled) => {
        if (value !== undefined) writeChoice(accountKey, value)
        setSaved(prev => prev.accountKey !== accountKey ? prev : { ...prev, remembered: value, settled: nextSettled })
      },
      onError: () => {
        setSaved(prev => prev.accountKey !== accountKey || prev.settled ? prev : { ...prev, settled: true })
      },
    })
    syncRef.current = controller
    const refresh = () => controller.refresh()
    const onVisible = () => { if (document.visibilityState !== 'hidden') refresh() }
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) refresh() }
    refresh()
    window.addEventListener('mew:antigravity-instructions-changed', refresh)
    window.addEventListener('mew:permissions-changed', refresh)
    window.addEventListener('online', refresh)
    window.addEventListener('pageshow', onPageShow)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      if (syncRef.current === controller) syncRef.current = null
      controller.dispose()
      window.removeEventListener('mew:antigravity-instructions-changed', refresh)
      window.removeEventListener('mew:permissions-changed', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [accountKey, syncAccount])

  const disabled = selected ?? historyDisabled ?? remembered
  function choose(disable: boolean, remember: boolean) {
    if (remember && accountKey) {
      writeChoice(accountKey, disable)
      syncRef.current?.save(disable)
    }
    setSaved(prev => ({
      ...current,
      selected: disable,
      remembered: remember ? disable : prev.remembered,
      settled: remember ? true : prev.settled,
    }))
  }
  return {
    disableMewInstructions: active && disabled === true,
    showAntigravityInstructionPrompt: active && disabled === undefined && settled,
    chooseAntigravityInstructions: choose,
  }
}
