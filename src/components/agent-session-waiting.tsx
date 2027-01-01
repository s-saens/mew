import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { Clock } from 'iconoir-react'
import { useOverlayDismiss } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useWorkspaceApi } from '../api/workspace-api-context'
import type { AgentScheduledPrompt } from '../api/client'
import { useAnchoredPopup } from '../hooks/use-anchored-popup'
import { useI18n } from '../i18n'
import type { SessionStore } from '../utils/agent-session-items'
import { formatTime } from '../utils/agent-time'
import { AgentMessageTags } from './agent-message-tags'
import { waitingMessages, withSchedules, type WaitingMessage } from '../utils/agent-waiting-messages'
import type { AgentTab } from '../utils/agentTabs'

type Loaded = { queue: WaitingMessage[]; jobs: AgentScheduledPrompt[]; failed: boolean }

/** Clock button of a session card. Its popup lists the session's queued and scheduled messages without opening it. */
export function AgentSessionWaiting({ tab: { id, runtime, cwd }, workspacePath, store, compact = false }: {
  tab: AgentTab
  workspacePath: string | null
  /** Queues of the sessions connected in this view; the server reports the others. */
  store: SessionStore<WaitingMessage[] | null>
  compact?: boolean
}) {
  const { t } = useI18n()
  const { fetchAgentScheduledPrompts, fetchAgentTabQueue } = useWorkspaceApi()
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null), popupRef = useRef<HTMLDivElement>(null)
  const popupId = useId()
  const live = useSyncExternalStore(store.subscribe, () => open ? store.get(id) ?? null : null)
  // Status updates republish an unchanged queue. Only a real change may have consumed a schedule.
  const liveKey = JSON.stringify(live)
  useEffect(() => {
    if (!open) return
    let alive = true
    void Promise.allSettled([
      runtime && cwd ? fetchAgentScheduledPrompts({ runtime, tab: id, cwd }) : null,
      liveKey === 'null' && workspacePath ? fetchAgentTabQueue(workspacePath, id) : null,
    ]).then(([jobs, queue]) => {
      if (!alive) return
      setLoaded({
        jobs: jobs.status === 'fulfilled' ? jobs.value?.jobs ?? [] : [],
        queue: queue.status === 'fulfilled' && queue.value?.queue ? waitingMessages(queue.value.queue) : [],
        failed: jobs.status === 'rejected' || queue.status === 'rejected',
      })
    })
    return () => { alive = false }
  }, [open, id, runtime, cwd, workspacePath, liveKey, fetchAgentScheduledPrompts, fetchAgentTabQueue])

  const close = useCallback(() => { setOpen(false); buttonRef.current?.focus({ preventScroll: true }) }, [])
  useOverlayDismiss(open && close, { outside: () => popupRef.current, outsideIgnore: () => buttonRef.current })
  const position = useAnchoredPopup(open, buttonRef, popupRef)
  const label = uiText("예약·대기 메시지")
  const items = withSchedules(live ?? loaded?.queue ?? [], loaded?.jobs ?? [])
  return <>
    <button ref={buttonRef} type="button" data-agent-session-waiting aria-label={label} data-tip={open ? undefined : label} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popupId : undefined}
      onClick={() => { if (open) close(); else { setLoaded(null); setExpanded(null); setOpen(true) } }}
      className={`flex items-center justify-center rounded hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent ${compact ? 'h-6 w-6 pointer-coarse:h-7 pointer-coarse:w-7' : 'h-7 w-6'} ${open ? 'bg-surface-hover text-ink' : 'text-ink-secondary'}`}>
      <Clock width={compact ? 14 : 16} height={compact ? 14 : 16} aria-hidden="true" />
    </button>
    {open && createPortal(<div ref={popupRef} id={popupId} role="dialog" aria-label={label} tabIndex={-1} data-agent-session-waiting-list style={position}
      className="mew-overlay-surface fixed z-[1201] w-80 overflow-y-auto overscroll-contain rounded-lg border border-edge-bright bg-surface-raised p-2 text-xs text-ink shadow-lg outline-none">
      <div className="mb-1 font-medium">{label}</div>
      {loaded?.failed && <p role="alert" className="py-1 text-danger-ink">{uiText("목록을 불러오지 못했습니다")}</p>}
      {items.length > 0 ? <ul className="divide-y divide-edge">
        {items.map((item, index) => {
          const key = item.scheduleId ?? `${index}:${item.text}`, open = expanded === key
          return <li key={key} data-waiting={item.kind} className="flex items-start gap-2 py-1.5">
            <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : key)}
              className={`min-w-0 flex-1 rounded text-left focus-visible:outline-2 focus-visible:outline-accent ${item.kind === 'cli' ? 'font-mono' : ''}`}>
              <span className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${open ? 'block select-text' : 'line-clamp-2'}`}>
                {item.kind === 'cli' ? `$ ${item.text}` : item.text.trim() ? <AgentMessageTags text={item.text.trim()} /> : uiText("(파일)")}
              </span>
            </button>
            <span className="shrink-0 tabular-nums text-ink-secondary">{item.at ? <time dateTime={item.at}>{formatTime(item.at)}</time> : uiText("대기 중")}</span>
          </li>
        })}
      </ul> : !loaded ? <p role="status" className="py-1 text-ink-secondary">{t('common.loading')}</p>
        : !loaded.failed && <p className="py-1 text-ink-secondary">{uiText("예약되거나 대기 중인 메시지가 없습니다")}</p>}
    </div>, document.body)}
  </>
}
