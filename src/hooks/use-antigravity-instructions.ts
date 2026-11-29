import { useEffect, useState } from 'react'
import { scopedBrowserStorage } from '@mew/ui/browser-storage-scope'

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

export function useAntigravityInstructions(runtime: string, account: string, cwd: string, tabId: string, sessionId: string | null, historyDisabled: boolean | undefined) {
  const active = runtime === 'antigravity'
  const tab = active ? JSON.stringify([account, cwd, tabId]) : null
  const accountKey = active ? `mew:antigravity-instructions:${JSON.stringify(account)}` : null
  const sessionKey = active && sessionId ? `mew:antigravity-instructions:${JSON.stringify([account, cwd, sessionId])}` : null
  function load(pending?: boolean) {
    return { tab, sessionKey, selected: readChoice(sessionKey) ?? pending, remembered: readChoice(accountKey) }
  }
  const [saved, setSaved] = useState(() => load())
  let current = saved
  if (saved.tab !== tab || saved.sessionKey !== sessionKey) {
    // Carry a choice made during ACP startup into the first assigned session.
    current = load(saved.tab === tab && saved.sessionKey === null ? saved.selected : undefined)
    setSaved(current)
  }
  const { selected, remembered } = current
  useEffect(() => {
    if (sessionKey && selected !== undefined) writeChoice(sessionKey, selected)
  }, [sessionKey, selected])

  const disabled = selected ?? historyDisabled ?? remembered
  function choose(disable: boolean, remember: boolean) {
    if (remember && accountKey) writeChoice(accountKey, disable)
    setSaved({ ...current, selected: disable })
  }
  return {
    disableMewInstructions: active && disabled === true,
    showAntigravityInstructionPrompt: active && disabled === undefined,
    chooseAntigravityInstructions: choose,
  }
}
