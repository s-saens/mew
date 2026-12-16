import { useCallback, useEffect, useState } from 'react'
import { useWorkspaceApi } from '../api/workspace-api-context'
import type { AgentChoice } from '../../shared/agent-choice'

/** Resolve a task binding each time the configuration changes. */
export function useAgentTaskChoice(task: 'assistant' | 'projectCreation') {
  const api = useWorkspaceApi()
  const [state, setState] = useState<{ loaded: boolean; choice: AgentChoice | null }>({ loaded: false, choice: null })
  useEffect(() => {
    let active = true, revision = 0
    const load = () => {
      const current = ++revision
      void api.fetchAgentTaskBindings().then(({ bindings }) => {
        if (active && revision === current) setState({ loaded: true, choice: bindings[task] ?? null })
      }).catch(() => { if (active && revision === current) setState({ loaded: true, choice: null }) })
    }
    load()
    if (task === 'assistant') window.addEventListener('mew:agent-task-bindings-changed', load)
    return () => { active = false; window.removeEventListener('mew:agent-task-bindings-changed', load) }
  }, [api, task])
  return state
}

/** Manual assistant choices take precedence until the task configuration changes. */
export function useAssistantTaskChoice() {
  const { choice, loaded } = useAgentTaskChoice('assistant')
  const [override, setOverride] = useState(false)
  useEffect(() => {
    const reset = () => setOverride(false)
    window.addEventListener('mew:agent-task-bindings-changed', reset)
    return () => window.removeEventListener('mew:agent-task-bindings-changed', reset)
  }, [])
  return {
    choice: override ? null : choice, loaded,
    override: useCallback(() => setOverride(true), []),
    reset: useCallback(() => setOverride(false), []),
  }
}
