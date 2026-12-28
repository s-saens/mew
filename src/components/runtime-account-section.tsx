import { useState } from 'react'
import { ProfileCircle } from 'iconoir-react'
import { ConfirmDialog } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { SUBSCRIPTION_URLS, type RuntimeAccount } from '../../shared/agent-access'
import { AgentAccountCard } from './AgentAccountCard'

const button = 'inline-flex min-h-9 shrink-0 items-center justify-center rounded-lg border border-edge-strong px-3 text-sm font-medium text-ink hover:bg-surface-hover disabled:opacity-40'

const fallbackCopy = {
  ko: {
    loginAction: '로그인 / 전환',
    statusNote: '이 런타임은 로그인 상태를 자동 확인할 수 없습니다.',
  },
  en: {
    loginAction: 'Sign in / Switch',
    statusNote: 'This runtime does not report sign-in status.',
  },
  ja: {
    loginAction: 'ログイン / 切替',
    statusNote: 'このランタイムはログイン状態を自動確認できません。',
  },
  'zh-CN': {
    loginAction: '登录 / 切换',
    statusNote: '此运行时无法自动检查登录状态。',
  },
} as const

/** Account status with sign-in and confirmed sign-out. The caller owns the busy and error display through `perform`. */
export function RuntimeAccountSection({ runtimeId, label, logoutable, disabled, perform, onLogin, onAccount }: {
  runtimeId: string
  label: string
  logoutable: boolean
  disabled: boolean
  perform: (operation: () => Promise<void>) => Promise<void>
  /** Runs before the sign-in session opens, for example to close the surrounding dialog. */
  onLogin?: () => void
  onAccount?: (account: RuntimeAccount) => void
}) {
  const { logoutAgentRuntime } = useWorkspaceApi()
  const locale = useUiLocale()
  const fallback = fallbackCopy[locale] ?? fallbackCopy.en
  const [confirming, setConfirming] = useState(false)
  const [revision, setRevision] = useState(0)
  const login = () => {
    onLogin?.()
    window.dispatchEvent(new CustomEvent('mew:open-agent-runtime', { detail: runtimeId }))
  }
  const logout = () => {
    setConfirming(false)
    void perform(async () => {
      await logoutAgentRuntime(runtimeId)
      setRevision(value => value + 1)
    })
  }
  const askLogout = logoutable ? () => setConfirming(true) : undefined
  return <>
    {Object.hasOwn(SUBSCRIPTION_URLS, runtimeId)
      ? <AgentAccountCard key={revision} runtime={runtimeId} onAccount={onAccount} settingsActions={{ onLogin: login, onLogout: askLogout, disabled }} />
      : <section className="space-y-1.5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <ProfileCircle aria-hidden width={17} height={17} className="shrink-0 text-ink-secondary" />
          <h3 className="mr-auto text-sm font-semibold text-ink">{uiText('계정')}</h3>
          <button type="button" disabled={disabled} className={button} onClick={login}>{fallback.loginAction}</button>
          {askLogout && <button type="button" disabled={disabled} className={button} onClick={askLogout}>{uiText('로그아웃')}</button>}
        </div>
        <p className="text-xs leading-relaxed text-ink-secondary">{fallback.statusNote}</p>
      </section>}
    {confirming && <ConfirmDialog danger message={uiText('{p0}에서 로그아웃할까요?', { p0: label })} confirmLabel={uiText('로그아웃')}
      onConfirm={logout} onCancel={() => setConfirming(false)} />}
  </>
}
