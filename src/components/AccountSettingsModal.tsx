import { useWorkspaceApi } from '../api/workspace-api-context'
import { useId, useState, type FormEvent } from 'react'
import { Lock, LogOut, Xmark } from 'iconoir-react'
import { DialogFrame, HoverTipLayer } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'

import { useI18n } from '../i18n'
import { requestMewlinkLogout } from '../utils/remote-app'
import { AccountProfileForm } from './account-profile-form'
import { MewlinkAccountConnection } from './mewlink-account-connection'
import { MewlinkAccessSettings } from './mewlink-access-settings'
import { TwoFactorSettings } from './two-factor-settings'
import { SignedInDevices } from './signed-in-devices'

const PASSWORD_MIN_LENGTH = 10

interface AccountSettingsModalProps {
  email: string
  displayName: string | null
  avatarDataUrl: string | null
  hasPassword?: boolean
  authenticationMethod?: 'password' | 'mewlink' | null
  onClose: () => void
  onLoggedOut: () => void
  onProfileChanged: (profile: { displayName: string; avatarDataUrl: string | null }) => void
  onMfaChanged?: (enabled: boolean) => void
}

export function AccountSettingsModal({ email, displayName, avatarDataUrl, hasPassword = true, authenticationMethod, onClose, onLoggedOut, onProfileChanged, onMfaChanged }: AccountSettingsModalProps) {
  const { logout } = useWorkspaceApi()
  useUiLocale()
  const { t } = useI18n()
  const titleId = useId()
  const [linkRevision, setLinkRevision] = useState(0)
  const linksChanged = () => setLinkRevision(value => value + 1)
  const [loggingOut, setLoggingOut] = useState(false)

  async function handleLogout() {
    if (loggingOut) return
    setLoggingOut(true)
    try { await logout() }
    catch { /* Local logout still succeeds when the server cannot be reached. */ }
    if (authenticationMethod === 'mewlink' && requestMewlinkLogout()) return
    onLoggedOut()
  }

  return <DialogFrame labelledBy={titleId} onClose={onClose} busy={loggingOut} className="flex max-h-[90dvh] max-w-[520px] flex-col">
    <HoverTipLayer className="contents">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-edge px-3.5 py-2">
        <h2 id={titleId} className="text-sm font-semibold text-ink-bright">{t('settings.myAccount')}</h2>
        <button type="button" onClick={onClose} disabled={loggingOut} aria-label={t('settings.close')} data-tip={t('settings.close')}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-secondary outline-none transition-colors hover:bg-surface-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40">
          <Xmark width={17} height={17} aria-hidden="true" />
        </button>
      </header>
      <div className="min-h-0 space-y-2 overflow-y-auto p-2.5">
        <AccountProfileForm email={email} displayName={displayName} avatarDataUrl={avatarDataUrl} hasPassword={hasPassword} onProfileChanged={onProfileChanged} />
        <MewlinkAccountConnection email={email} authenticationMethod={authenticationMethod} revision={linkRevision} onLinked={linksChanged} />
        <MewlinkAccessSettings email={email} revision={linkRevision} onUnlinked={linksChanged} />
        <TwoFactorSettings mode="settings" hasPassword={hasPassword} onMfaChanged={onMfaChanged} />
        <SignedInDevices onLoggedOut={onLoggedOut} />
        {hasPassword && <PasswordForm />}
      </div>
      <footer className="flex shrink-0 justify-end border-t border-edge px-3.5 py-2">
        <button type="button" onClick={() => void handleLogout()} disabled={loggingOut}
          className="inline-flex items-center gap-1.5 rounded-lg border border-edge-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink outline-none transition-colors hover:border-danger/40 hover:bg-danger-surface hover:text-danger-ink focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40">
          <LogOut width={14} height={14} aria-hidden="true" />{t('settings.logout')}
        </button>
      </footer>
    </HoverTipLayer>
  </DialogFrame>
}

function PasswordForm() {
  const { changePassword } = useWorkspaceApi()
  const { t } = useI18n()
  const titleId = useId()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [busy, setBusy] = useState(false)

  async function handleChangePassword(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setError(null)
    setSuccess(false)
    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      setError(uiText('비밀번호는 {p0}자 이상이어야 합니다', { p0: PASSWORD_MIN_LENGTH }))
      return
    }
    if (newPassword !== confirmPassword) {
      setError(uiText('새 비밀번호가 서로 다릅니다'))
      return
    }
    setBusy(true)
    try {
      await changePassword(currentPassword, newPassword)
      setSuccess(true)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      setError(err instanceof Error ? err.message : uiText('비밀번호 변경에 실패했습니다'))
    } finally { setBusy(false) }
  }

  const inputClass = 'min-w-0 w-full rounded-lg border border-edge-strong bg-surface px-2.5 py-1.5 text-sm text-ink outline-none placeholder:text-ink-faint disabled:opacity-40'

  return <form onSubmit={handleChangePassword} aria-labelledby={titleId} className="flex flex-col gap-2 rounded-xl border border-edge bg-surface-raised p-2.5">
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-edge bg-surface text-ink-secondary" aria-hidden="true">
          <Lock width={14} height={14} />
        </span>
        <h3 id={titleId} className="truncate text-sm font-semibold text-ink-bright">{t('settings.changePassword')}</h3>
      </div>
      <button type="submit" disabled={busy || !currentPassword || !newPassword || !confirmPassword}
        className="shrink-0 rounded-lg bg-accent px-3 py-1 text-xs font-medium text-ink-on-accent outline-none transition-colors hover:bg-accent-strong focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-40">
        {busy ? t('settings.changing') : t('settings.change')}
      </button>
    </div>
    <div className="flex flex-col gap-2">
      <input type="password" aria-label={t('settings.currentPassword')} value={currentPassword} onChange={event => setCurrentPassword(event.target.value)}
        placeholder={t('settings.currentPassword')} autoComplete="current-password" required disabled={busy} className={inputClass} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <input type="password" aria-label={t('settings.newPassword')} value={newPassword} onChange={event => setNewPassword(event.target.value)}
          placeholder={`${t('settings.newPassword')} (${PASSWORD_MIN_LENGTH}+)`} autoComplete="new-password" required disabled={busy} className={inputClass} />
        <input type="password" aria-label={t('settings.confirmPassword')} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)}
          placeholder={t('settings.confirmPassword')} autoComplete="new-password" required disabled={busy} className={inputClass} />
      </div>
    </div>
    {error && <div role="alert" className="select-text text-xs text-danger-ink">{error}</div>}
    {success && <div role="status" className="text-xs text-success-ink">{uiText('비밀번호 변경 완료 · 다른 기기에서 다시 로그인 필요')}</div>}
  </form>
}
