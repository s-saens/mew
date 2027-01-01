import { useEffect, useSyncExternalStore } from 'react'
import type { SkillSummary } from '../api/client'

export type FetchSkills = (cwd?: string, runtime?: string) => Promise<{ skills: SkillSummary[] }>

export interface SkillSource {
  /** Last known rows. The reference changes only when the rows do. */
  current: () => SkillSummary[]
  subscribe: (listener: () => void) => () => void
  refresh: () => Promise<void>
}

// Keyed by the client's fetch function, so scoped clients never share rows.
const sources = new WeakMap<FetchSkills, Map<string, SkillSource>>()

function createSkillSource(load: () => ReturnType<FetchSkills>): SkillSource {
  const listeners = new Set<() => void>()
  let skills: SkillSummary[] = [], started = 0, applied = 0
  return {
    current: () => skills,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    async refresh() {
      const request = ++started
      let next: SkillSummary[]
      try { next = (await load()).skills } catch { return } // Known rows stay usable; the next `/` retries.
      if (request < applied) return
      applied = request
      if (JSON.stringify(next) === JSON.stringify(skills)) return
      skills = next
      listeners.forEach(listener => listener())
    },
  }
}

/** Rows shared by every session of one client with the same working directory and runtime. */
export function skillSource(fetch: FetchSkills, cwd: string, runtime: string): SkillSource {
  let byTarget = sources.get(fetch)
  if (!byTarget) sources.set(fetch, byTarget = new Map())
  const key = JSON.stringify([cwd, runtime])
  let source = byTarget.get(key)
  if (!source) byTarget.set(key, source = createSkillSource(() => fetch(cwd, runtime)))
  return source
}

/** Show known skills at once; reread them on mount, on library changes, and each time the `/` menu opens. */
export function useSkillSuggestions(fetch: FetchSkills, cwd: string, runtime: string, menuOpen: boolean): SkillSummary[] {
  const source = skillSource(fetch, cwd, runtime)
  useEffect(() => {
    void source.refresh()
    window.addEventListener('mew:harness-changed', source.refresh)
    return () => window.removeEventListener('mew:harness-changed', source.refresh)
  }, [source])
  useEffect(() => { if (menuOpen) void source.refresh() }, [source, menuOpen])
  return useSyncExternalStore(source.subscribe, source.current)
}
