import { useEffect, useState } from 'react'
import { uiText } from '@mew/ui/i18n-core'
import { useWorkspaceApi } from '../api/workspace-api-context'
import type { AgentChoice } from '../../shared/agent-choice'
import type { AgentTask, AgentTaskBindings as Bindings } from '../../shared/agent-task-bindings'
import { AgentChoiceFields } from './AgentChoiceFields'

const tasks = [
  { id: 'assistant', label: 'Mew 도우미' },
  { id: 'gitCommit', label: 'AI 커밋' },
  { id: 'schedule', label: '예약 작업' },
  { id: 'projectCreation', label: 'Create with AI' },
] as const satisfies readonly { id: AgentTask; label: string }[]

export function AgentTaskBindings() {
  const { fetchAgentTaskBindings, saveAgentTaskBindings } = useWorkspaceApi()
  const [bindings, setBindings] = useState<Bindings | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    void fetchAgentTaskBindings().then(result => { if (active) setBindings(result.bindings) })
      .catch(err => { if (active) setError(err instanceof Error ? err.message : String(err)) })
    return () => { active = false }
  }, [fetchAgentTaskBindings])
  const change = async (task: AgentTask, value: AgentChoice | null) => {
    if (!bindings || busy) return
    setBusy(true); setError(null)
    try {
      const next = { ...bindings, [task]: value ?? undefined }
      setBindings((await saveAgentTaskBindings(next)).bindings)
      window.dispatchEvent(new Event('mew:agent-task-bindings-changed'))
    }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  return <section className="mt-5">
    <h3 className="mb-2 text-sm text-ink">{uiText('작업별 에이전트')}</h3>
    <div className="grid gap-4 sm:grid-cols-2">{tasks.map(task => <div key={task.id} role="group" aria-label={uiText(task.label)}>
      <div className="mb-1 text-sm text-ink">{uiText(task.label)}</div>
      <AgentChoiceFields label={uiText(task.label)} value={bindings?.[task.id] ?? null} unsetLabel={uiText('직접 선택')} disabled={!bindings || busy} onChange={value => void change(task.id, value)} />
    </div>)}</div>
    {error && <div role="alert" className="mt-2 text-xs text-danger">{error}</div>}
  </section>
}
