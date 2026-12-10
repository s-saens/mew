import { useI18n } from '../i18n'
import type { AgentBackgroundTask } from '../../shared/agent-background-task'
import { formatDuration } from '../utils/agentFold'

const copy = {
  ko: { label: '백그라운드 작업', resume: '끝나면 이어서 진행', agent: '하위 에이전트', fallback: '백그라운드 작업' },
  en: { label: 'Background tasks', resume: 'continues when done', agent: 'Subagent', fallback: 'Background task' },
  ja: { label: 'バックグラウンド作業', resume: '完了後に続行', agent: 'サブエージェント', fallback: 'バックグラウンド作業' },
  'zh-CN': { label: '后台任务', resume: '完成后继续', agent: '子代理', fallback: '后台任务' },
}

/** Runtime-owned work that keeps running between turns; the agent resumes when each one finishes. */
export function AgentBackgroundTasks({ tasks, now }: { tasks: readonly AgentBackgroundTask[]; now: number }) {
  const { locale } = useI18n(), text = copy[locale]
  if (tasks.length === 0) return null
  return <div data-agent-background-tasks role="status" aria-label={text.label}
    className="max-h-24 shrink-0 overflow-y-auto overscroll-contain border-t border-edge px-3 py-1 text-xs text-ink-secondary">
    <div className="truncate text-[11px] leading-4 text-ink-muted">{text.label} <span className="tabular-nums">{tasks.length}</span> · {text.resume}</div>
    {tasks.map(task => <div key={task.id} data-agent-background-task={task.id} className="flex items-center gap-2 leading-5">
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent motion-reduce:animate-none" />
      <span className="min-w-0 flex-1 truncate" title={task.description || undefined}>
        {task.kind.endsWith('agent') ? `${text.agent} · ` : ''}{task.description || text.fallback}
      </span>
      <span className="shrink-0 tabular-nums text-ink-muted">{formatDuration(Math.max(0, now - task.startedAt))}</span>
    </div>)}
  </div>
}
