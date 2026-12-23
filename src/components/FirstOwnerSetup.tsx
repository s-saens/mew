import { canAutoFocusInput } from '@mew/ui/input-focus'
import { useEffect, useState, type FormEvent } from 'react'
import {
  createFirstOwner,
  fetchAuthStatus,
  startMewlinkSetup,
  verifySetupToken,
  type AuthStatus,
} from '../api/auth'
import { ApiResponseError } from '../api/response'
import { useI18n } from '../i18n'
import { TwoFactorSettings } from './two-factor-settings'

interface FirstOwnerSetupProps {
  token: string | null
  initialMfaAuth?: AuthStatus | null
  initialError?: string
  onSuccess: (status: AuthStatus) => void
  onInitialized: (status: AuthStatus) => void
}

type SetupStep = 'token' | 'account' | 'mfa'

export function FirstOwnerSetup({ token, initialMfaAuth = null, initialError = '', onSuccess, onInitialized }: FirstOwnerSetupProps) {
  const { t } = useI18n()
  const [step, setStep] = useState<SetupStep>(initialMfaAuth ? 'mfa' : 'token')
  const [tokenInput, setTokenInput] = useState(token ?? '')
  const [verifiedToken, setVerifiedToken] = useState<string | null>(null)
  const [verifyingInitial, setVerifyingInitial] = useState(Boolean(token && !initialMfaAuth))
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [createdAuth, setCreatedAuth] = useState<AuthStatus | null>(initialMfaAuth)
  const [error, setError] = useState(initialError)
  const [busy, setBusy] = useState(false)

  const inputClass = 'w-full rounded border border-edge-strong bg-surface px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-faint disabled:opacity-40'

  useEffect(() => {
    if (!token || initialMfaAuth) return
    let active = true
    setVerifyingInitial(true)
    setError('')
    void verifySetupToken(token).then(() => {
      if (!active) return
      setVerifiedToken(token)
      setStep('account')
    }).catch(async (cause) => {
      if (!active) return
      if (cause instanceof ApiResponseError && cause.status === 409) {
        try {
          const status = await fetchAuthStatus()
          if (!status.setupRequired) { onInitialized(status); return }
        } catch { /* Fall through to token input error. */ }
      }
      setError(t(cause instanceof ApiResponseError && cause.status === 429 ? 'auth.setupRateLimited' : 'auth.setupTokenInvalid'))
      setStep('token')
    }).finally(() => {
      if (active) setVerifyingInitial(false)
    })
    return () => { active = false }
  }, [initialMfaAuth, onInitialized, t, token])

  async function submitToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = tokenInput.trim()
    if (!trimmed || busy) return
    setError('')
    setBusy(true)
    try {
      await verifySetupToken(trimmed)
      setVerifiedToken(trimmed)
      setStep('account')
    } catch (cause) {
      if (cause instanceof ApiResponseError && cause.status === 409) {
        try {
          const status = await fetchAuthStatus()
          if (!status.setupRequired) { onInitialized(status); return }
          setError(t('auth.setupFailed'))
        } catch { setError(t('auth.setupFailed')) }
      } else {
        setError(t(cause instanceof ApiResponseError && cause.status === 429 ? 'auth.setupRateLimited' : 'auth.setupTokenInvalid'))
      }
    } finally {
      setBusy(false)
    }
  }

  async function startMewlink() {
    if (!verifiedToken || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await startMewlinkSetup(verifiedToken)
      window.location.assign(result.url)
    } catch (cause) {
      if (cause instanceof ApiResponseError && cause.status === 403) {
        setVerifiedToken(null)
        setStep('token')
        setError(t('auth.setupTokenInvalid'))
      } else {
        setError(cause instanceof Error ? cause.message : t('auth.setupFailed'))
      }
      setBusy(false)
    }
  }

  async function submitAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!verifiedToken || busy) return
    setError('')
    if (password.length < 10) { setError(t('auth.passwordTooShort', { length: 10 })); return }
    if (password !== confirmation) { setError(t('auth.setupPasswordMismatch')); return }
    if (password.toLowerCase() === email.trim().toLowerCase()) { setError(t('auth.setupPasswordId')); return }
    setBusy(true)
    try {
      const status = await createFirstOwner(verifiedToken, email.trim(), password)
      setPassword('')
      setConfirmation('')
      setCreatedAuth(status)
      setStep('mfa')
    } catch (cause) {
      if (cause instanceof ApiResponseError && cause.status === 403) {
        setPassword('')
        setConfirmation('')
        setVerifiedToken(null)
        setStep('token')
        setError(t('auth.setupTokenInvalid'))
      } else if (cause instanceof ApiResponseError && cause.status === 409) {
        try {
          const status = await fetchAuthStatus()
          if (!status.setupRequired) { onInitialized(status); return }
          setError(t('auth.setupFailed'))
        } catch { setError(t('auth.setupFailed')) }
      } else {
        setError(t(cause instanceof ApiResponseError && cause.status === 429 ? 'auth.setupRateLimited' : cause instanceof ApiResponseError && cause.status === 400 ? 'auth.setupInvalidFields' : 'auth.setupFailed'))
      }
    } finally {
      setBusy(false)
    }
  }

  function finishOnboarding() {
    if (createdAuth) onSuccess(createdAuth)
  }

  return <main className="fixed inset-0 flex items-center justify-center overflow-y-auto bg-surface p-3 text-ink">
    <section aria-labelledby="first-owner-title" className="my-auto w-full max-w-sm rounded-lg border border-edge bg-surface-deep p-4">
      <div className="mb-3 text-lg font-semibold text-ink-bright">mew</div>

      {step === 'token' && <>
        <h1 id="first-owner-title" className="text-base font-semibold text-ink-bright">{t('auth.setupTokenTitle')}</h1>
        <p className="mb-3 mt-1 text-sm text-ink-secondary">{t('auth.setupTokenDescription')}</p>
        {verifyingInitial ? (
          <p role="status" className="text-sm text-ink-secondary">{t('auth.checking')}</p>
        ) : (
          <form onSubmit={submitToken} className="flex flex-col gap-3" aria-busy={busy}>
            <label className="flex flex-col gap-1 text-sm">
              {t('auth.setupTokenLabel')}
              <input
                name="setupToken"
                type="text"
                value={tokenInput}
                onChange={event => setTokenInput(event.target.value)}
                placeholder={t('auth.setupTokenPlaceholder')}
                autoComplete="off"
                spellCheck={false}
                autoFocus={canAutoFocusInput()}
                maxLength={256}
                required
                disabled={busy}
                className={`${inputClass} font-mono`}
              />
            </label>
            <p className="text-xs text-ink-secondary">{t('auth.setupTokenHint')}</p>
            {error && <p role="alert" className="select-text text-sm text-danger">{error}</p>}
            <button type="submit" disabled={busy || !tokenInput.trim()}
              className="mt-1 rounded bg-accent px-3 py-2 text-sm font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-40">
              {busy ? t('auth.checking') : t('auth.setupTokenVerify')}
            </button>
          </form>
        )}
      </>}

      {step === 'account' && <>
        <h1 id="first-owner-title" className="text-base font-semibold text-ink-bright">{t('auth.setupTitle')}</h1>
        <p className="mb-3 mt-1 text-sm text-ink-secondary">{t('auth.setupAccountDescription')}</p>
        <button type="button" disabled={busy} onClick={() => void startMewlink()}
          className="w-full rounded border border-edge-strong px-3 py-2 text-sm font-medium text-ink hover:bg-surface-raised disabled:opacity-40">
          {t('auth.setupWithMewlink')}
        </button>
        <div className="my-3 flex items-center gap-2 text-xs text-ink-secondary">
          <span className="h-px flex-1 bg-edge" aria-hidden="true" />
          <span>{t('auth.setupOr')}</span>
          <span className="h-px flex-1 bg-edge" aria-hidden="true" />
        </div>
        <form onSubmit={submitAccount} className="flex flex-col gap-3" aria-busy={busy}>
          <label className="flex flex-col gap-1 text-sm">
            {t('auth.loginId')}
            <input name="email" type="text" value={email} onChange={event => setEmail(event.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus={canAutoFocusInput()} maxLength={254} required disabled={busy} className={inputClass} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span id="first-owner-password-label">{t('auth.password')}</span>
            <input name="password" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" aria-labelledby="first-owner-password-label" aria-describedby="first-owner-password-hint" maxLength={256} required disabled={busy} className={inputClass} />
            <span id="first-owner-password-hint" className="text-xs text-ink-secondary">{t('auth.setupPasswordHint', { length: 10 })}</span>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t('auth.setupConfirmPassword')}
            <input name="passwordConfirmation" type="password" value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="new-password" maxLength={256} required disabled={busy} className={inputClass} />
          </label>
          {error && <p role="alert" className="select-text text-sm text-danger">{error}</p>}
          <button type="submit" disabled={busy || !email.trim() || !password || !confirmation} className="mt-1 rounded bg-accent px-3 py-2 text-sm font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-40">{busy ? t('auth.setupCreating') : t('auth.setupCreate')}</button>
        </form>
      </>}

      {step === 'mfa' && createdAuth && (
        <TwoFactorSettings
          mode="onboarding"
          headingId="first-owner-title"
          hasPassword={Boolean(createdAuth.hasPassword)}
          onComplete={finishOnboarding}
          onSkip={finishOnboarding}
        />
      )}
    </section>
  </main>
}
