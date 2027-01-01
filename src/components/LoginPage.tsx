import { canAutoFocusInput } from '@mew/ui/input-focus'
import { globalSessionStorage } from '@mew/ui/browser-storage-scope'
import { HoverTipLayer } from '@mew/ui/hover-tip-layer'
import { uiText } from '@mew/ui/i18n-core'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Xmark } from 'iconoir-react'
import { useOverlayDismiss } from '@mew/ui/overlay-dismiss'
import type { MewlinkAccessStatus } from '../../shared/mewlink-identity.ts'
import { isDirectPreviewEntry } from '../../shared/port-preview.ts'
import { changePassword, fetchAuthStatus, login, verifyLoginMfa, type AuthStatus } from '../api/auth'
import { useI18n } from '../i18n'
import { requestMewlinkLogin } from '../utils/remote-app.ts'
import { isRemoteMode, mewFetch } from '../utils/remote-transport.ts'

const PASSWORD_MIN_LENGTH = 10

interface LoginPageProps {
  onClose?: () => void
  onSuccess: (status: AuthStatus) => void
  initialMustChangePassword?: boolean
  passwordOnly?: boolean
}

function MewlinkLogin({ onSuccess }: Pick<LoginPageProps, 'onSuccess'>) {
  const [status, setStatus] = useState<MewlinkAccessStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(false)

  async function request(method = 'GET', suffix = '') {
    const response = await mewFetch(`/api/auth/mewlink${suffix}`, { method })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || uiText('Mewlink 접근 상태를 확인하지 못했습니다.'))
    return result as MewlinkAccessStatus
  }

  async function enter() {
    setBusy(true)
    setError('')
    try {
      await request('POST', '/login')
      const auth = await fetchAuthStatus()
      if (mounted.current) onSuccess(auth)
    } catch (error) {
      if (mounted.current) setError(error instanceof Error ? error.message : uiText('로그인하지 못했습니다. 다시 시도하세요.'))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  useEffect(() => {
    mounted.current = true
    let active = true
    void request().then(result => {
      if (active) setStatus(result)
    }).catch(error => {
      if (active) setError(error instanceof Error ? error.message : uiText('Mewlink 접근 상태를 확인하지 못했습니다.'))
    })
    return () => { mounted.current = false; active = false }
  }, [])

  const identity = status?.identity
  if (identity && status.state !== 'approved') return null
  return <section className="mb-3 border-b border-edge pb-3" aria-label={uiText('Mewlink 계정')}>
    {identity ? <>
      <div className="mb-2 min-w-0 text-sm">
        <div className="break-words font-medium text-ink-bright">{identity.displayName}</div>
        <div className="break-words text-xs text-ink-secondary">{identity.provider}{identity.username ? ` · ${identity.username}` : ''}</div>
      </div>
      <button type="button" disabled={busy} onClick={() => void enter()} className="w-full rounded bg-accent px-3 py-2 text-sm font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-40">{busy ? uiText('로그인 중…') : uiText('Mewlink로 로그인')}</button>
    </> : <button type="button" disabled={busy} onClick={() => {
      setError('')
      try { requestMewlinkLogin() } catch (error) { setError(error instanceof Error ? error.message : uiText('로그인 페이지를 열지 못했습니다')) }
    }} className="w-full rounded border border-edge-strong px-3 py-2 text-sm font-medium text-ink hover:bg-surface-raised disabled:opacity-40">{uiText('Mewlink로 로그인')}</button>}
    {error && <p role="alert" className="mt-2 select-text text-sm text-danger">{error}</p>}
  </section>
}

const DIRECT_LOGIN_HASH = 'mewlink-login='
const PREVIEW_RETURN_KEY = 'mew:direct-preview-return'

function directLoginToken() {
  if (isDirectPreviewEntry(location.pathname)) return ''
  return location.hash.startsWith(`#${DIRECT_LOGIN_HASH}`) ? location.hash.slice(DIRECT_LOGIN_HASH.length + 1) : ''
}

// Central sign-in returns to the origin root. Only resume a preview in this tab.
function takePreviewReturn(): string | null {
  try {
    const storage = globalSessionStorage()
    const saved = storage.getItem(PREVIEW_RETURN_KEY)
    storage.removeItem(PREVIEW_RETURN_KEY)
    if (!saved?.startsWith('/') || saved.startsWith('//')) return null
    const url = new URL(saved, location.origin)
    return url.origin === location.origin && isDirectPreviewEntry(url.pathname) ? url.href : null
  } catch { return null }
}

/** Direct browser access signs in through the central page, which returns a one-time assertion in the fragment. */
function DirectMewlinkLogin({ onSuccess }: Pick<LoginPageProps, 'onSuccess'>) {
  const [available, setAvailable] = useState(false)
  const [busy, setBusy] = useState(() => !!directLoginToken())
  const [error, setError] = useState('')
  const finish = useEffectEvent((status: AuthStatus) => onSuccess(status))

  async function post(path: string, body?: unknown) {
    const response = await mewFetch(`/api/auth/mewlink/direct${path}`, { method: 'POST', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(result.error || uiText('로그인하지 못했습니다. 다시 시도하세요.'))
    return result
  }

  useEffect(() => {
    let active = true
    const token = directLoginToken()
    if (token) {
      history.replaceState(null, '', location.pathname + location.search)
      const preview = takePreviewReturn()
      void post('/complete', { token }).then(() => fetchAuthStatus()).then(status => {
        if (!active) return
        if (preview && status.authenticated) location.replace(preview)
        else finish(status)
      }).catch(reason => {
        if (active) { setError(reason instanceof Error ? reason.message : uiText('로그인하지 못했습니다. 다시 시도하세요.')); setBusy(false) }
      })
    }
    void mewFetch('/api/auth/mewlink/direct').then(response => response.ok ? response.json() : null).then(result => {
      if (active) setAvailable(result?.available === true)
    }).catch(() => {})
    return () => { active = false }
  }, [])

  if (!available && !error) return null
  return <section className="mb-3 border-b border-edge pb-3" aria-label={uiText('Mewlink 계정')}>
    {available && <button type="button" disabled={busy} onClick={() => {
      setBusy(true)
      setError('')
      void post('').then(result => {
        try {
          const storage = globalSessionStorage()
          if (isDirectPreviewEntry(location.pathname)) storage.setItem(PREVIEW_RETURN_KEY, location.pathname + location.search + location.hash)
          else storage.removeItem(PREVIEW_RETURN_KEY)
        } catch { /* Sign-in still works when tab storage is unavailable. */ }
        location.assign(result.url)
      }).catch(reason => {
        setError(reason instanceof Error ? reason.message : uiText('로그인 페이지를 열지 못했습니다'))
        setBusy(false)
      })
    }} className="w-full rounded border border-edge-strong px-3 py-2 text-sm font-medium text-ink hover:bg-surface-raised disabled:opacity-40">{busy ? uiText('로그인 중…') : uiText('Mewlink로 로그인')}</button>}
    {error && <p role="alert" className="mt-2 select-text text-sm text-danger">{error}</p>}
  </section>
}

export function LoginPage({ onClose, onSuccess, initialMustChangePassword = false, passwordOnly = false }: LoginPageProps) {
  const { t } = useI18n()
  const [step, setStep] = useState<'credentials' | 'mfa' | 'change'>(initialMustChangePassword ? 'change' : 'credentials')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [mfaToken, setMfaToken] = useState('')
  const [mfaCode, setMfaCode] = useState('')
  const [useRecovery, setUseRecovery] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useOverlayDismiss(onClose ?? null)

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const result = await login(email, password)
      if (result.mfaRequired) {
        setMfaToken(result.mfaToken)
        setMfaCode('')
        setUseRecovery(false)
        setStep('mfa')
      } else if (result.mustChangePassword) {
        setStep('change')
      } else {
        onSuccess(await fetchAuthStatus())
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.loginFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function handleMfa(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const result = await verifyLoginMfa(mfaToken, mfaCode.trim())
      if (!result.mfaRequired && result.mustChangePassword) {
        setStep('change')
      } else {
        onSuccess(await fetchAuthStatus())
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.mfaInvalidCode'))
    } finally {
      setBusy(false)
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      setError(t('auth.passwordTooShort', { length: PASSWORD_MIN_LENGTH }))
      return
    }
    if (newPassword !== confirmPassword) {
      setError(t('auth.passwordMismatch'))
      return
    }
    setBusy(true)
    try {
      await changePassword(password, newPassword)
      onSuccess(await fetchAuthStatus())
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.passwordChangeFailed'))
    } finally {
      setBusy(false)
    }
  }

  const inputClass =
    'w-full rounded border border-edge-strong bg-surface px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-faint'

  const content = (
    <>
      <div className="mb-4 flex items-center justify-between">
        <div className="text-lg font-semibold text-ink-bright">mew</div>
        {onClose && <HoverTipLayer><span data-tip={t('common.close')}><button
          type="button"
          onClick={onClose}
          className="flex h-7 w-7 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink"
          aria-label={t('common.close')}
        >
          <Xmark width={16} height={16} aria-hidden="true" />
        </button></span></HoverTipLayer>}
      </div>
      {step === 'credentials' ? (
        <>
          {!passwordOnly && (isRemoteMode() ? <MewlinkLogin onSuccess={onSuccess} /> : <DirectMewlinkLogin onSuccess={onSuccess} />)}
          <p className="mb-3 text-sm text-ink-muted">{t('auth.ownerSignIn')}</p>
          <form onSubmit={handleLogin} className="flex flex-col gap-3">
            <input
              type="text"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('auth.loginId')}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus={canAutoFocusInput()}
              required
              className={inputClass}
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('auth.password')}
              autoComplete="current-password"
              required
              className={inputClass}
            />
            {error && <div role="alert" className="select-text text-sm text-danger">{error}</div>}
            <button
              type="submit"
              disabled={busy || !email || !password}
              className="mt-1 rounded bg-accent py-2 text-sm font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-40"
            >
              {busy ? t('auth.checking') : t('common.login')}
            </button>
          </form>
        </>
      ) : step === 'mfa' ? (
        <>
          <h2 className="mb-1 text-base font-semibold text-ink-bright">{t('auth.mfaTitle')}</h2>
          <p className="mb-3 text-sm text-ink-muted">
            {useRecovery ? t('auth.mfaRecoveryPrompt') : t('auth.mfaLoginPrompt')}
          </p>
          <form onSubmit={handleMfa} className="flex flex-col gap-3">
            <input
              type="text"
              value={mfaCode}
              onChange={(e) => setMfaCode(useRecovery ? e.target.value : e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder={useRecovery ? t('auth.mfaRecoveryPlaceholder') : t('auth.mfaCodePlaceholder')}
              inputMode={useRecovery ? 'text' : 'numeric'}
              autoComplete={useRecovery ? 'off' : 'one-time-code'}
              autoFocus={canAutoFocusInput()}
              required
              className={`${inputClass} ${useRecovery ? '' : 'text-center font-mono tracking-widest'}`}
            />
            {error && <div role="alert" className="select-text text-sm text-danger">{error}</div>}
            <button
              type="submit"
              disabled={busy || (useRecovery ? !mfaCode.trim() : mfaCode.length !== 6)}
              className="mt-1 rounded bg-accent py-2 text-sm font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-40"
            >
              {busy ? t('auth.checking') : t('common.login')}
            </button>
            <div className="flex items-center justify-between text-xs text-ink-secondary">
              <button type="button" onClick={() => { setUseRecovery(value => !value); setMfaCode(''); setError(null) }} className="hover:text-ink">
                {useRecovery ? t('auth.mfaUseTotp') : t('auth.mfaUseRecovery')}
              </button>
              <button type="button" onClick={() => { setStep('credentials'); setMfaToken(''); setMfaCode(''); setError(null) }} className="hover:text-ink">
                {t('settings.back')}
              </button>
            </div>
          </form>
        </>
      ) : (
        <>
          <p className="mb-5 text-sm text-ink-muted">
            {t('auth.temporaryPasswordNotice', { length: PASSWORD_MIN_LENGTH })}
          </p>
          <form onSubmit={handleChangePassword} className="flex flex-col gap-3">
            {initialMustChangePassword && <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('settings.currentPassword')}
              autoComplete="current-password"
              autoFocus={canAutoFocusInput()}
              required
              className={inputClass}
            />}
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={t('settings.newPassword')}
              autoComplete="new-password"
              autoFocus={!initialMustChangePassword && canAutoFocusInput()}
              required
              className={inputClass}
            />
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder={t('settings.confirmPassword')}
              autoComplete="new-password"
              required
              className={inputClass}
            />
            {error && <div role="alert" className="select-text text-sm text-danger">{error}</div>}
            <button
              type="submit"
              disabled={busy || !newPassword || !confirmPassword || (initialMustChangePassword && !password)}
              className="mt-1 rounded bg-accent py-2 text-sm font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-40"
            >
              {busy ? t('settings.changing') : t('auth.finishPasswordChange')}
            </button>
          </form>
        </>
      )}
    </>
  )

  if (!onClose) return (
    <main aria-label={t('common.login')} className="fixed inset-0 flex items-center justify-center overflow-y-auto bg-surface px-4 text-ink">
      <div className="my-auto w-full max-w-sm py-4">{content}</div>
    </main>
  )

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t('common.login')} className="max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-lg border border-edge bg-surface-deep p-4" onClick={event => event.stopPropagation()}>
        {content}
      </div>
    </div>
  )
}
