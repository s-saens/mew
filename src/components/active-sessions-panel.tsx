import { useCallback, useId, useMemo, useState } from 'react'
import { DialogFrame } from '@mew/ui'
import { Xmark } from 'iconoir-react'
import { deferredComponent } from './deferred-component'
import type { ActiveMewSessions } from '../../shared/active-sessions'
import { useI18n } from '../i18n'

const SessionHistory = deferredComponent(async () => ({ default: (await import('./session-history')).SessionHistory }))

/** Active-session roster shown inside the system resources popup; history opens in a wider stacked dialog. */
export function ActiveSessionsPanel({ presence }: { presence: ActiveMewSessions | null }) {
  const { t, formatDate } = useI18n()
  const [historyOpen, setHistoryOpen] = useState(false)
  const titleId = useId()
  const historyTitleId = useId()
  const closeHistory = useCallback(() => setHistoryOpen(false), [])
  const groups = useMemo(() => {
    const result = new Map<string, ActiveMewSessions['sessions']>()
    for (const session of presence?.sessions ?? []) {
      const key = session.email ?? ''
      if (!result.has(key)) result.set(key, [])
      result.get(key)!.push(session)
    }
    return [...result.values()]
  }, [presence])

  const count = presence?.sessions.length
  return <section data-active-sessions aria-labelledby={titleId} className="space-y-1.5">
    <div className="flex items-center justify-between gap-2">
      <h3 id={titleId} className="text-sm font-semibold text-ink">{t('sessions.title')}{count !== undefined && <span data-active-sessions-count className="ml-1.5 font-normal tabular-nums text-ink-secondary">{count}</span>}</h3>
      <button type="button" onClick={() => setHistoryOpen(true)} aria-haspopup="dialog"
        className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">{t('sessions.history.history')}</button>
    </div>
    <div className="max-h-60 overflow-y-auto rounded bg-surface px-2 py-1">
      {!presence ? <p role="status" className="py-4 text-center text-[11px] text-ink-faint">{t('sessions.connecting')}</p>
        : groups.length === 0 ? <p className="py-4 text-center text-[11px] text-ink-faint">{t('sessions.empty')}</p>
          : <div className="space-y-3 py-1">{groups.map(sessions => {
            const user = sessions[0]
            return <section key={user.email ?? 'guest'}>
              <div className="flex items-baseline gap-2">
                <h4 className="min-w-0 break-words text-xs font-medium text-ink">{user.displayName ?? t('sessions.guest')}</h4>
                <span className="shrink-0 text-[11px] tabular-nums text-ink-faint">{sessions.length}</span>
              </div>
              {user.email && <p className="select-text break-all text-[11px] text-ink-faint">{user.email}</p>}
              <ul className="divide-y divide-edge">{sessions.map(session => <li key={session.id} className="py-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                  <span className="font-medium text-ink-secondary">{[session.browser, session.device].filter(Boolean).join(' · ') || t('sessions.browser')}</span>
                  {session.id === presence.selfId && <span className="rounded bg-surface-raised px-1 text-ink">{t('sessions.current')}</span>}
                  {!session.visible && <span className="text-ink-faint">{t('sessions.background')}</span>}
                  <time dateTime={new Date(session.connectedAt).toISOString()} className="ml-auto text-ink-faint" title={formatDate(session.connectedAt, { dateStyle: 'short', timeStyle: 'short' })}>{t('sessions.since', { time: formatDate(session.connectedAt, { hour: '2-digit', minute: '2-digit' }) })}</time>
                </div>
                {session.workspaceLabel && <p className="break-words text-[11px] text-ink-faint">{session.workspaceLabel}{session.project === 'docs' ? ` · ${t('project.documents')}` : ''}</p>}
                <p className={`break-all text-[11px] text-ink-faint ${session.path ? 'select-text' : ''}`}>{session.path ?? t('sessions.noFile')}</p>
                <p className="text-[11px] tabular-nums text-ink-faint" title={session.agents ? formatDate(session.agents.reportedAt, { timeStyle: 'medium' }) : t('sessions.agentsUnavailable')}>
                  {t('sessions.runningAgents', { count: session.agents?.running ?? '—' })}
                </p>
              </li>)}</ul>
            </section>
          })}</div>}
    </div>
    {historyOpen && <DialogFrame labelledBy={historyTitleId} onClose={closeHistory} className="flex max-h-[85dvh] max-w-4xl flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b border-edge px-4 py-2">
        <h2 id={historyTitleId} className="min-w-0 flex-1 text-sm font-semibold text-ink">{t('sessions.title')} · {t('sessions.history.history')}</h2>
        <button data-dialog-autofocus type="button" onClick={closeHistory} aria-label={t('common.close')}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink">
          <Xmark width={16} height={16} aria-hidden="true" />
        </button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col"><SessionHistory /></div>
    </DialogFrame>}
  </section>
}
