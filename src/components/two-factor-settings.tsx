import { useCallback, useEffect, useId, useState, type FormEvent } from 'react'
import { Check, Copy, ShieldCheck, WarningTriangle } from 'iconoir-react'
import {
  disableMfa,
  fetchMfaStatus,
  finishTotpSetup,
  regenerateMfaRecoveryCodes,
  startTotpSetup,
  type MfaStatusResponse,
  type TotpEnrollmentStart,
} from '../api/auth'
import { useI18n } from '../i18n'

interface TwoFactorSettingsProps {
  mode: 'onboarding' | 'settings'
  hasPassword: boolean
  headingId?: string
  onComplete?: () => void
  onSkip?: () => void
  onMfaChanged?: (enabled: boolean) => void
}

export function TwoFactorSettings({ mode, hasPassword, headingId, onComplete, onSkip, onMfaChanged }: TwoFactorSettingsProps) {
  const { t } = useI18n()
  const generatedId = useId()
  const titleId = headingId ?? generatedId
  const Heading = mode === 'onboarding' ? 'h1' : 'h3'
  const [status, setStatus] = useState<MfaStatusResponse | null>(null)
  const [enrollment, setEnrollment] = useState<TotpEnrollmentStart | null>(null)
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)
  const [code, setCode] = useState('')
  const [confirmAction, setConfirmAction] = useState<'disable' | 'regenerate' | null>(null)
  const [confirmPassword, setConfirmPassword] = useState('')
  const [copied, setCopied] = useState<'secret' | 'codes' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const loadStatus = useCallback(async () => {
    try {
      const next = await fetchMfaStatus()
      setStatus(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auth.mfaLoadFailed'))
    }
  }, [t])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  async function copyText(text: string, target: 'secret' | 'codes') {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(target)
      window.setTimeout(() => setCopied(current => (current === target ? null : current)), 2000)
    } catch {
      setError(t('auth.copyFailed'))
    }
  }

  async function handleStartEnrollment() {
    setBusy(true)
    setError('')
    try {
      setEnrollment(await startTotpSetup())
      setCode('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auth.mfaStartFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function handleVerifyEnrollment(event: FormEvent) {
    event.preventDefault()
    if (!enrollment || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await finishTotpSetup(enrollment.challengeId, code.trim())
      setEnrollment(null)
      setCode('')
      setRecoveryCodes(result.recoveryCodes)
      onMfaChanged?.(true)
      await loadStatus()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auth.mfaInvalidCode'))
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirmAction(event: FormEvent) {
    event.preventDefault()
    if (!confirmAction || busy) return
    setBusy(true)
    setError('')
    try {
      if (confirmAction === 'disable') {
        await disableMfa({ password: confirmPassword })
        setRecoveryCodes(null)
        onMfaChanged?.(false)
      } else {
        const result = await regenerateMfaRecoveryCodes({ password: confirmPassword })
        setRecoveryCodes(result.recoveryCodes)
      }
      setConfirmAction(null)
      setConfirmPassword('')
      await loadStatus()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auth.mfaActionFailed'))
    } finally {
      setBusy(false)
    }
  }

  const inputClass = 'min-w-0 w-full rounded-lg border border-edge-strong bg-surface px-2.5 py-1.5 text-sm text-ink outline-none placeholder:text-ink-faint disabled:opacity-40'
  const isMewlinkManaged = !hasPassword || status?.managedBy === 'mewlink'
  const mfaMissing = mode === 'settings' && !!status && !isMewlinkManaged && !status.enabled
  const wrapperClass = mode === 'settings'
    ? `flex flex-col gap-2 rounded-xl border bg-surface-raised p-2.5 ${mfaMissing ? 'border-warning/40' : 'border-edge'}`
    : 'flex flex-col gap-3'

  const statusBadge = mode === 'settings' && status && !isMewlinkManaged ? (
    status.enabled ? (
      <span className="shrink-0 whitespace-nowrap rounded-full bg-success-surface px-2 py-0.5 text-[11px] font-medium leading-none text-success-ink">
        {t('auth.mfaEnabled')}
      </span>
    ) : (
      <span
        data-mfa-warning-badge
        data-tip={t('auth.mfaNotRegisteredNotice')}
        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-warning/35 bg-warning/15 px-2 py-0.5 text-[11px] font-medium leading-none text-warning-ink"
      >
        <WarningTriangle width={11} height={11} className="shrink-0 text-warning" aria-hidden="true" />
        {t('auth.mfaDisabled')}
      </span>
    )
  ) : null

  const shieldBadge = (
    <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${status?.enabled ? 'bg-success-surface text-success-ink' : mfaMissing ? 'border border-warning/35 bg-warning/15 text-warning' : 'border border-edge bg-surface text-ink-secondary'}`} aria-hidden="true">
      {mfaMissing ? <WarningTriangle width={14} height={14} /> : <ShieldCheck width={14} height={14} />}
    </span>
  )

  if (recoveryCodes) {
    return <section aria-labelledby={titleId} className={wrapperClass}>
      <div className="flex items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-success-surface text-success-ink" aria-hidden="true">
          <ShieldCheck width={14} height={14} />
        </span>
        <Heading id={titleId} className="text-sm font-semibold text-ink-bright">{t('auth.mfaRecoveryTitle')}</Heading>
      </div>
      <p className="text-xs text-ink-secondary">{t('auth.mfaRecoveryHint')}</p>
      <ul className="grid grid-cols-2 gap-1.5 rounded-lg border border-edge bg-surface p-2 font-mono text-xs text-ink">
        {recoveryCodes.map(item => <li key={item} className="select-text text-center">{item}</li>)}
      </ul>
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={() => void copyText(recoveryCodes.join('\n'), 'codes')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-edge-strong bg-surface px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-hover">
          {copied === 'codes' ? <Check width={14} height={14} aria-hidden="true" /> : <Copy width={14} height={14} aria-hidden="true" />}
          {copied === 'codes' ? t('auth.copied') : t('auth.mfaCopyCodes')}
        </button>
        <button type="button" onClick={() => { setRecoveryCodes(null); onComplete?.() }}
          className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-ink-on-accent transition-colors hover:bg-accent-strong">
          {mode === 'onboarding' ? t('auth.mfaDoneStart') : t('common.close')}
        </button>
      </div>
    </section>
  }

  if (enrollment) {
    return <section aria-labelledby={titleId} className={wrapperClass}>
      <div className="flex items-center gap-2">
        {shieldBadge}
        <Heading id={titleId} className="text-sm font-semibold text-ink-bright">{t('auth.mfaSetupTitle')}</Heading>
      </div>
      <p className="text-xs text-ink-secondary">{t('auth.mfaScanHint')}</p>
      <div className="flex justify-center rounded-lg border border-edge bg-white p-2.5">
        <img src={enrollment.qr} alt={t('auth.mfaQrAlt')} width={180} height={180} className="h-[180px] w-[180px]" />
      </div>
      <div className="flex items-center gap-2 rounded-lg border border-edge bg-surface px-2.5 py-1.5">
        <code className="min-w-0 flex-1 select-all break-all font-mono text-xs text-ink">{enrollment.secret}</code>
        <button type="button" onClick={() => void copyText(enrollment.secret, 'secret')}
          aria-label={t('auth.mfaCopySecret')}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-ink-secondary hover:bg-surface-hover hover:text-ink">
          {copied === 'secret' ? <Check width={14} height={14} aria-hidden="true" /> : <Copy width={14} height={14} aria-hidden="true" />}
        </button>
      </div>
      <form onSubmit={handleVerifyEnrollment} className="flex flex-col gap-2">
        <input
          type="text"
          inputMode="numeric"
          pattern="[0-9]{6}"
          maxLength={6}
          autoComplete="one-time-code"
          value={code}
          onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder={t('auth.mfaCodePlaceholder')}
          aria-label={t('auth.mfaCodePlaceholder')}
          required
          disabled={busy}
          className={`${inputClass} text-center font-mono tracking-widest`}
        />
        {error && <p role="alert" className="select-text text-xs text-danger-ink">{error}</p>}
        <div className="flex items-center justify-end gap-2">
          <button type="button" disabled={busy} onClick={() => { setEnrollment(null); setError('') }}
            className="rounded-lg border border-edge-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-40">
            {t('common.cancel')}
          </button>
          <button type="submit" disabled={busy || code.length !== 6}
            className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-ink-on-accent transition-colors hover:bg-accent-strong disabled:opacity-40">
            {busy ? t('auth.checking') : t('auth.mfaVerifyEnable')}
          </button>
        </div>
      </form>
    </section>
  }

  if (mode === 'settings' && !confirmAction) {
    return <section aria-labelledby={titleId} className={wrapperClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {shieldBadge}
            <Heading id={titleId} className="text-sm font-semibold text-ink-bright">{t('auth.mfaTitle')}</Heading>
            {statusBadge}
          </div>
          <p className={`mt-1 text-xs leading-snug ${mfaMissing ? 'font-medium text-warning-ink' : 'text-ink-secondary'}`}>
            {isMewlinkManaged
              ? t('auth.mfaMewlinkManaged')
              : status?.enabled
                ? t('auth.mfaRecoveryCount', { count: status.recoveryCodeCount })
                : mfaMissing
                  ? t('auth.mfaNotRegisteredNotice')
                  : t('auth.mfaDescription')}
          </p>
          {mfaMissing && (
            <p className="mt-0.5 text-xs leading-snug text-ink-secondary">
              {t('auth.mfaDescription')}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {isMewlinkManaged ? (
            <a href={status?.settingsUrl ?? 'https://link.mew.run/account#two-factor'} target="_blank" rel="noopener noreferrer"
              className="rounded-lg border border-edge-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-hover">
              {t('auth.mfaOpenMewlink')}
            </a>
          ) : status?.enabled ? <>
            <button type="button" onClick={() => { setConfirmAction('regenerate'); setError('') }}
              className="rounded-lg border border-edge-strong bg-surface px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-hover">
              {t('auth.mfaRegenerate')}
            </button>
            <button type="button" onClick={() => { setConfirmAction('disable'); setError('') }}
              className="rounded-lg border border-edge-strong bg-surface px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-danger/40 hover:bg-danger-surface hover:text-danger-ink">
              {t('auth.mfaDisable')}
            </button>
          </> : (
            <button type="button" disabled={busy} onClick={() => void handleStartEnrollment()}
              className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-ink-on-accent outline-none transition-colors hover:bg-accent-strong focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-40">
              {t('auth.mfaEnable')}
            </button>
          )}
        </div>
      </div>
      {error && <p role="alert" className="select-text text-xs text-danger-ink">{error}</p>}
    </section>
  }

  return <section aria-labelledby={titleId} className={wrapperClass}>
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        {shieldBadge}
        <Heading id={titleId} className={mode === 'onboarding' ? 'text-base font-semibold text-ink-bright' : 'text-sm font-semibold text-ink-bright'}>{t('auth.mfaTitle')}</Heading>
        {statusBadge}
      </div>
    </div>

    {isMewlinkManaged ? <>
      <p className="text-xs text-ink-secondary">{t('auth.mfaMewlinkManaged')}</p>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <a href={status?.settingsUrl ?? 'https://link.mew.run/account#two-factor'} target="_blank" rel="noopener noreferrer"
          className="rounded-lg border border-edge-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-hover">
          {t('auth.mfaOpenMewlink')}
        </a>
        {mode === 'onboarding' && (
          <button type="button" onClick={onSkip}
            className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-ink-on-accent hover:bg-accent-strong">
            {t('auth.mfaSkipStart')}
          </button>
        )}
      </div>
    </> : status?.enabled ? <>
      <p className="text-xs text-ink-secondary">{t('auth.mfaRecoveryCount', { count: status.recoveryCodeCount })}</p>
      {confirmAction ? (
        <form onSubmit={handleConfirmAction} className="flex flex-col gap-2 rounded-lg border border-edge bg-surface p-2.5">
          <p className="text-xs text-ink-secondary">
            {confirmAction === 'disable' ? t('auth.mfaConfirmDisable') : t('auth.mfaConfirmRegenerate')}
          </p>
          <input
            type="password"
            value={confirmPassword}
            onChange={event => setConfirmPassword(event.target.value)}
            placeholder={t('settings.currentPassword')}
            aria-label={t('settings.currentPassword')}
            autoComplete="current-password"
            required
            disabled={busy}
            className={inputClass}
          />
          {error && <p role="alert" className="select-text text-xs text-danger-ink">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => { setConfirmAction(null); setConfirmPassword(''); setError('') }}
              className="rounded-lg border border-edge-strong bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface-hover">
              {t('common.cancel')}
            </button>
            <button type="submit" disabled={busy || !confirmPassword}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40 ${confirmAction === 'disable' ? 'bg-danger text-ink-on-danger hover:bg-danger-strong' : 'bg-accent text-ink-on-accent hover:bg-accent-strong'}`}>
              {confirmAction === 'disable' ? t('auth.mfaDisable') : t('auth.mfaRegenerate')}
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => { setConfirmAction('regenerate'); setError('') }}
            className="rounded-lg border border-edge-strong bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-surface-hover">
            {t('auth.mfaRegenerate')}
          </button>
          <button type="button" onClick={() => { setConfirmAction('disable'); setError('') }}
            className="rounded-lg border border-edge-strong bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:border-danger/40 hover:bg-danger-surface hover:text-danger-ink">
            {t('auth.mfaDisable')}
          </button>
        </div>
      )}
    </> : <>
      <p className="text-xs text-ink-secondary">{t('auth.mfaDescription')}</p>
      {error && <p role="alert" className="select-text text-xs text-danger-ink">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {mode === 'onboarding' && (
          <button type="button" disabled={busy} onClick={onSkip}
            className="rounded-lg border border-edge-strong bg-surface px-3 py-1.5 text-sm text-ink hover:bg-surface-hover disabled:opacity-40">
            {t('auth.mfaSkip')}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => void handleStartEnrollment()}
          className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-40">
          {mode === 'onboarding' ? t('auth.mfaEnableNow') : t('auth.mfaEnable')}
        </button>
      </div>
    </>}
  </section>
}
