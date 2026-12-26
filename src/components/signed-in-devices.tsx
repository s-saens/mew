import { useCallback, useEffect, useId, useState } from 'react'
import { Computer, LogOut, RefreshDouble, SmartphoneDevice } from 'iconoir-react'
import { HoverTipLayer } from '@mew/ui'
import { fetchSessions, revokeOtherSessions, revokeSession, type SessionDevice } from '../api/auth'
import { useI18n } from '../i18n'

interface SignedInDevicesProps {
  onLoggedOut: () => void
}

function isMobileOs(os: string) {
  return os === 'iPhone' || os === 'iPad' || os === 'Android'
}

export function SignedInDevices({ onLoggedOut }: SignedInDevicesProps) {
  const { t, locale } = useI18n()
  const titleId = useId()
  const [sessions, setSessions] = useState<SessionDevice[] | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const result = await fetchSessions()
      setSessions(result.sessions)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auth.devicesLoadFailed'))
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  async function handleRevoke(session: SessionDevice) {
    setBusyId(session.id)
    setError('')
    try {
      const result = await revokeSession(session.id)
      if (result.loggedOutCurrent) {
        onLoggedOut()
        return
      }
      setSessions(current => current?.filter(item => item.id !== session.id) ?? null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auth.devicesRevokeFailed'))
    } finally {
      setBusyId(null)
    }
  }

  async function handleRevokeOthers() {
    setBusyId('others')
    setError('')
    try {
      await revokeOtherSessions()
      setSessions(current => current?.filter(item => item.current) ?? null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auth.devicesRevokeFailed'))
    } finally {
      setBusyId(null)
    }
  }

  const formatTime = (timestamp: number) => {
    try {
      return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(timestamp))
    } catch {
      return new Date(timestamp).toLocaleString()
    }
  }

  const hasOthers = (sessions?.filter(item => !item.current).length ?? 0) > 0

  return <section aria-labelledby={titleId} className="flex flex-col gap-2 rounded-xl border border-edge bg-surface-raised p-2.5">
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-edge bg-surface text-ink-secondary" aria-hidden="true">
          <Computer width={14} height={14} />
        </span>
        <h3 id={titleId} className="truncate text-sm font-semibold text-ink-bright">{t('auth.devicesTitle')}</h3>
        {sessions && sessions.length > 0 && (
          <span className="shrink-0 rounded-full border border-edge bg-surface px-1.5 py-0.5 text-[11px] font-medium leading-none text-ink-secondary">
            {sessions.length}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {hasOthers && (
          <button type="button" disabled={busyId !== null} onClick={() => void handleRevokeOthers()}
            className="hidden whitespace-nowrap rounded-lg border border-edge-strong bg-surface px-2.5 py-1 text-xs font-medium text-ink outline-none transition-colors hover:border-danger/40 hover:bg-danger-surface hover:text-danger-ink focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 sm:inline-flex">
            {t('auth.devicesRevokeOthers')}
          </button>
        )}
        <HoverTipLayer>
          <span data-tip={t('common.refresh')}>
            <button type="button" disabled={busyId !== null} onClick={() => void load()} aria-label={t('common.refresh')}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-transparent text-ink-secondary outline-none transition-colors hover:border-edge hover:bg-surface hover:text-ink focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40">
              <RefreshDouble width={14} height={14} aria-hidden="true" />
            </button>
          </span>
        </HoverTipLayer>
      </div>
    </div>
    {hasOthers && (
      <button type="button" disabled={busyId !== null} onClick={() => void handleRevokeOthers()}
        className="w-full rounded-lg border border-edge-strong bg-surface px-2.5 py-1.5 text-center text-xs font-medium text-ink outline-none transition-colors hover:border-danger/40 hover:bg-danger-surface hover:text-danger-ink focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 sm:hidden">
        {t('auth.devicesRevokeOthers')}
      </button>
    )}

    {error && <p role="alert" className="select-text text-xs text-danger-ink">{error}</p>}
    {!sessions && !error && <p role="status" className="text-xs text-ink-secondary">{t('common.loading')}</p>}
    {sessions && sessions.length === 0 && <p className="text-xs text-ink-secondary">{t('auth.devicesEmpty')}</p>}
    {sessions && sessions.length > 0 && (
      <ul className="flex flex-col gap-1.5">
        {sessions.map(session => {
          const Icon = isMobileOs(session.os) ? SmartphoneDevice : Computer
          return (
            <li key={session.id} className={`flex items-center justify-between gap-2.5 rounded-lg border bg-surface px-2.5 py-2 ${session.current ? 'border-accent/35' : 'border-edge'}`}>
              <div className="flex min-w-0 items-center gap-2.5">
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${session.current ? 'border-accent/25 bg-accent/12 text-accent' : 'border-edge bg-surface-raised text-ink-secondary'}`} aria-hidden="true">
                  <Icon width={16} height={16} />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-sm text-ink">
                    <span className="truncate font-medium">{session.deviceLabel}</span>
                    {session.current && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-medium leading-none text-accent">{t('auth.devicesCurrent')}</span>}
                    {session.trustedDevice && <span className="rounded-full border border-edge bg-surface-raised px-2 py-0.5 text-[11px] leading-none text-ink-secondary">{t('auth.devicesTrusted')}</span>}
                  </div>
                  <div className="mt-0.5 text-xs text-ink-secondary">
                    {session.authenticationMethod === 'mewlink' ? 'Mewlink' : t('auth.devicesLocal')}
                    {' · '}
                    {formatTime(session.lastActiveAt)}
                  </div>
                </div>
              </div>
              <HoverTipLayer>
                <span data-tip={t('settings.logout')}>
                  <button type="button" disabled={busyId !== null} onClick={() => void handleRevoke(session)}
                    aria-label={`${session.deviceLabel} ${t('settings.logout')}`}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-transparent text-ink-secondary outline-none transition-colors hover:border-danger/30 hover:bg-danger-surface hover:text-danger-ink focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40">
                    <LogOut width={14} height={14} aria-hidden="true" />
                  </button>
                </span>
              </HoverTipLayer>
            </li>
          )
        })}
      </ul>
    )}
  </section>
}
