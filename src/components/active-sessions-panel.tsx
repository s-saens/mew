import { useCallback, useId, useMemo, useState } from 'react'
import { DialogFrame } from '@mew/ui'
import { ClockRotateRight, Laptop, SmartphoneDevice, Sparks, User, Xmark } from 'iconoir-react'
import { deferredComponent } from './deferred-component'
import type { ActiveMewSessions } from '../../shared/active-sessions'
import { useI18n } from '../i18n'
import { collabColorFor } from '../utils/collabColor'

const SessionHistory = deferredComponent(async () => ({ default: (await import('./session-history')).SessionHistory }))

type Session = ActiveMewSessions['sessions'][number]

function PersonAvatar({ email, name }: { email: string | null; name: string }) {
  // The same hue marks this person's cursor and file dots.
  const color = email ? collabColorFor(email) : 'var(--color-ink-muted)'
  return <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-ink"
    style={{ backgroundColor: `color-mix(in srgb, ${color} 28%, transparent)`, boxShadow: `inset 0 0 0 1.5px ${color}` }}>
    {email ? [...name][0]?.toLocaleUpperCase() : <User width={15} height={15} />}
  </span>
}

function SessionRow({ session, current }: { session: Session; current: boolean }) {
  const { t, formatDate } = useI18n()
  const DeviceIcon = /iPhone|iPad|Android/i.test(session.device ?? '') ? SmartphoneDevice : Laptop
  const today = new Date(session.connectedAt).toDateString() === new Date().toDateString()
  const time = formatDate(session.connectedAt, { ...(today ? {} : { month: 'numeric', day: 'numeric' }), hour: '2-digit', minute: '2-digit' })
  const slash = session.path?.lastIndexOf('/') ?? -1
  const workspace = [session.workspaceLabel, session.project === 'docs' ? t('project.documents') : ''].filter(Boolean).join(' · ')
  const running = session.agents?.running ?? 0
  return <li className="flex gap-2.5 px-2.5 py-2">
    <span className={`relative mt-0.5 flex h-6 w-8 shrink-0 items-center justify-center ${session.visible ? 'text-ink' : 'text-ink-muted'}`}>
      <DeviceIcon width={18} height={18} aria-hidden="true" />
      <span aria-hidden="true" className={`absolute bottom-0 right-1 h-2 w-2 rounded-full ring-2 ring-surface ${session.visible ? 'bg-success' : 'bg-ink-muted'}`} />
    </span>
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-1.5 text-xs">
        <span className="min-w-0 truncate font-medium text-ink">{[session.browser, session.device].filter(Boolean).join(' · ') || t('sessions.browser')}</span>
        {current && <span className="shrink-0 rounded-full bg-accent/20 px-1.5 text-[11px] leading-4 text-ink">{t('sessions.current')}</span>}
        {!session.visible && <span className="shrink-0 text-[11px] text-ink-secondary">{t('sessions.background')}</span>}
        <time dateTime={new Date(session.connectedAt).toISOString()} title={formatDate(session.connectedAt, { dateStyle: 'short', timeStyle: 'short' })}
          className="ml-auto shrink-0 text-[11px] tabular-nums text-ink-secondary">{t('sessions.since', { time })}</time>
      </div>
      {(workspace || session.path || running > 0) && <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-secondary">
        {workspace && <span className={`truncate ${session.path ? 'max-w-[45%] shrink-0' : 'min-w-0'}`}>{workspace}</span>}
        {workspace && session.path && <span aria-hidden="true" className="text-ink-muted">/</span>}
        {session.path && <span title={session.path} className="flex min-w-0 select-text">
          {slash >= 0 && <span className="min-w-0 truncate text-ink-muted">{session.path.slice(0, slash + 1)}</span>}
          <span className="max-w-full shrink-0 truncate text-ink">{session.path.slice(slash + 1)}</span>
        </span>}
        {running > 0 && <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-success/15 px-1.5 leading-4 tabular-nums text-ink">
          <Sparks width={11} height={11} aria-hidden="true" />{t('sessions.runningAgents', { count: running })}
        </span>}
      </div>}
    </div>
  </li>
}

/** Active-session roster shown inside the system resources popup; history opens in a wider stacked dialog. */
export function ActiveSessionsPanel({ presence }: { presence: ActiveMewSessions | null }) {
  const { t } = useI18n()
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
  return <section data-active-sessions aria-labelledby={titleId} className="space-y-2 border-t border-edge pt-3">
    <div className="flex items-center justify-between gap-2">
      <h3 id={titleId} className="text-sm font-semibold text-ink">{t('sessions.title')}{count !== undefined && <span data-active-sessions-count className="ml-1.5 font-normal tabular-nums text-ink-secondary">{count}</span>}</h3>
      <button type="button" onClick={() => setHistoryOpen(true)} aria-haspopup="dialog"
        className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-xs text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"><ClockRotateRight width={13} height={13} aria-hidden="true" />{t('sessions.history.history')}</button>
    </div>
    {!presence ? <p role="status" className="py-4 text-center text-[11px] text-ink-secondary">{t('sessions.connecting')}</p>
      : groups.length === 0 ? <p className="py-4 text-center text-[11px] text-ink-secondary">{t('sessions.empty')}</p>
        : <div className="space-y-2">{groups.map(sessions => {
          const { email, displayName } = sessions[0]
          const name = displayName ?? email ?? t('sessions.guest')
          return <section key={email ?? 'guest'} className="overflow-hidden rounded-md border border-edge bg-surface">
            <div className="flex items-center gap-2.5 border-b border-edge px-2.5 py-2">
              <PersonAvatar email={email} name={name} />
              <div className="min-w-0 flex-1">
                <h4 className="truncate text-xs font-semibold text-ink">{name}</h4>
                {email && email !== name && <p title={email} className="select-text truncate text-[11px] text-ink-secondary">{email}</p>}
              </div>
              {sessions.length > 1 && <span className="shrink-0 text-[11px] tabular-nums text-ink-secondary">{t('sessions.history.connectionCount', { count: sessions.length })}</span>}
            </div>
            <ul className="divide-y divide-edge">{sessions.map(session => <SessionRow key={session.id} session={session} current={session.id === presence.selfId} />)}</ul>
          </section>
        })}</div>}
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
