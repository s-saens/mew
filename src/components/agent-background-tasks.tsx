import { useState } from 'react'
import { useI18n } from '../i18n'
import type { AgentBackgroundTask } from '../../shared/agent-background-task'
import { formatDuration } from '../utils/agentFold'

const copy = {
  ko: {
    label: '백그라운드 작업',
    running: '진행 중',
    resume: '완료 대기 중',
    agent: '하위 에이전트',
    monitor: '모니터',
    fallback: '백그라운드 작업',
    tools: (count: number) => `도구 ${count}회`,
    collapse: '접기',
    expand: '펼치기',
  },
  en: {
    label: 'Background tasks',
    running: 'running',
    resume: 'waiting for completion',
    agent: 'Subagent',
    monitor: 'Monitor',
    fallback: 'Background task',
    tools: (count: number) => `${count} tools`,
    collapse: 'Collapse',
    expand: 'Expand',
  },
  ja: {
    label: 'バックグラウンド作業',
    running: '実行中',
    resume: '完了待ち',
    agent: 'サブエージェント',
    monitor: 'モニター',
    fallback: 'バックグラウンド作業',
    tools: (count: number) => `ツール ${count}回`,
    collapse: '折りたたむ',
    expand: '展開',
  },
  'zh-CN': {
    label: '后台任务',
    running: '进行中',
    resume: '等待完成',
    agent: '子代理',
    monitor: '监控',
    fallback: '后台任务',
    tools: (count: number) => `工具 ${count}次`,
    collapse: '收起',
    expand: '展开',
  },
}

function taskTitle(task: AgentBackgroundTask, text: (typeof copy)['ko']): string {
  const description = task.description || text.fallback
  if (task.kind.endsWith('agent')) return `${text.agent} · ${description}`
  if (task.kind === 'monitor') return `${text.monitor} · ${description}`
  return description
}

/** Runtime-owned or tool-tracked background work; displays live progress in the chat pane. */
export function AgentBackgroundTasks({ tasks, now, busy = false }: { tasks: readonly AgentBackgroundTask[]; now: number; busy?: boolean }) {
  const { locale } = useI18n(), text = copy[locale]
  const [collapsed, setCollapsed] = useState(false)
  if (tasks.length === 0) return null
  const statusHint = busy ? text.running : text.resume
  return (
    <div
      data-agent-background-tasks
      role="status"
      aria-label={text.label}
      className="relative shrink-0 border-t border-edge bg-surface/95 text-xs text-ink-secondary"
    >
      <div aria-hidden="true" className="h-0.5 w-full overflow-hidden bg-accent/15">
        <div className="h-full w-full animate-pulse bg-accent/70 motion-reduce:animate-none" />
      </div>
      <div className="flex items-center justify-between gap-2 px-3 pt-1.5 pb-1">
        <div className="flex min-w-0 items-center gap-1.5 truncate text-[11px] leading-4 text-ink-muted">
          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent motion-reduce:animate-none" />
          <span className="font-medium text-ink-secondary">{text.label}</span>
          <span className="tabular-nums">{tasks.length}</span>
          <span>·</span>
          <span className="truncate">{statusHint}</span>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          aria-expanded={!collapsed}
          className="shrink-0 rounded px-1.5 py-0.5 text-[11px] leading-4 text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink"
        >
          {collapsed ? text.expand : text.collapse}
        </button>
      </div>
      {!collapsed && (
        <div className="max-h-40 space-y-1 overflow-y-auto overscroll-contain px-3 pb-2">
          {tasks.map((task) => {
            const title = taskTitle(task, text)
            const hasProgress = Boolean(task.lastTool || task.progress)
            return (
              <div
                key={task.id}
                data-agent-background-task={task.id}
                className="rounded-md border border-edge/60 bg-surface-raised/60 px-2 py-1"
              >
                <div className="flex items-center gap-2 leading-5">
                  <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-accent motion-reduce:animate-none" />
                  <span className="min-w-0 flex-1 truncate text-ink" title={task.description || undefined}>
                    {title}
                  </span>
                  {typeof task.toolUses === 'number' && task.toolUses > 0 && (
                    <span className="shrink-0 rounded bg-surface-muted px-1.5 py-px text-[10px] leading-4 tabular-nums text-ink-muted">
                      {text.tools(task.toolUses)}
                    </span>
                  )}
                  <span className="shrink-0 tabular-nums text-ink-muted">
                    {formatDuration(Math.max(0, now - task.startedAt))}
                  </span>
                </div>
                {hasProgress && (
                  <div
                    data-agent-background-task-progress
                    className="mt-0.5 flex min-w-0 items-center gap-1.5 pl-3.5 text-[11px] leading-4 text-ink-muted"
                  >
                    {task.lastTool && (
                      <span className="shrink-0 rounded bg-surface-muted px-1 py-px font-mono text-[10px] text-ink-secondary">
                        {task.lastTool}
                      </span>
                    )}
                    {task.progress && (
                      <span className="min-w-0 flex-1 truncate" title={task.progress}>
                        {task.progress}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
