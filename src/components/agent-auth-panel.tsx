import { useId, useState, type ReactNode } from 'react'
import { NavArrowLeft, NavArrowRight, OpenNewWindow } from 'iconoir-react'
import type { AgentAuthTerminalStatus } from '../api/client'
import { hasUiMessage, uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import type { AgentAuthState, AgentAuthUrl } from '../utils/agentFold'
import { CopyButton } from './copy-button'

const actionClass = 'min-h-10 shrink-0 rounded-md bg-accent px-3 py-2 text-sm text-ink-on-accent hover:bg-accent-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40'
const inputClass = 'min-h-10 min-w-0 flex-1 rounded-md border border-edge-strong bg-surface-deep px-3 py-2 text-sm text-ink placeholder:text-ink-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent'
const secondaryClass = 'min-h-10 rounded-md border border-edge-strong px-3 py-2 text-sm text-ink hover:bg-surface-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40'

export type AuthActionFeedback = { role: 'status' | 'alert'; message: string }

function authMethodText(value: string) {
  return hasUiMessage(value) ? uiText(value) : value
}

function usesHostLoopback(url: URL): boolean {
  const isLoopback = (hostname: string) => hostname === 'localhost' || hostname.endsWith('.localhost') || /^127\./.test(hostname) || hostname === '[::1]'
  if (isLoopback(url.hostname)) return true
  const redirect = url.searchParams.get('redirect_uri')
  if (!redirect) return false
  try { return isLoopback(new URL(redirect).hostname) } catch { return false }
}

export function AgentAuthPanel({
  runtime,
  glyph,
  state,
  urlRequest,
  onAuthenticate,
  onOpenUrl,
  onCancelUrl,
  onBackToPicker,
  browserJob,
  authActionPending,
  authActionFeedback,
  onCancelBrowserLogin,
  onSubmitBrowserLoginInput,
  onOpenTerminal,
  onStartBrowserLogin,
}: {
  glyph: ReactNode
  runtime: string
  state: AgentAuthState
  urlRequest: AgentAuthUrl | null
  onAuthenticate: (methodId: string, secret?: string) => void
  onOpenUrl: (request: AgentAuthUrl) => void
  onCancelUrl: (id: string) => void
  onBackToPicker: () => void
  browserJob: (AgentAuthTerminalStatus & { methodId: string }) | null
  authActionPending: boolean
  authActionFeedback: AuthActionFeedback | null
  onCancelBrowserLogin: () => void
  onSubmitBrowserLoginInput: (input: string) => Promise<void>
  onOpenTerminal: (methodId: string) => void
  onStartBrowserLogin: (methodId: string) => void
}) {
  useUiLocale()
  const [apiKeys, setApiKeys] = useState<Record<string, string>>({})
  const inputId = useId()
  const browserLoginRunning = browserJob?.state === 'running'
  const method = state.methods.find(method => method.id === browserJob?.methodId)
  const disabled = state.authenticating || authActionPending || browserLoginRunning || browserJob?.state === 'succeeded'
  const backToPicker = () => {
    // URL 인증 요청을 열린 채로 두면 ACP 쪽이 사용자 응답을 계속 기다린다.
    if (urlRequest) onCancelUrl(urlRequest.id)
    onBackToPicker()
  }

  const loginPanel = (content: ReactNode) => (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
      <button type="button" onClick={backToPicker} disabled={authActionPending} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-ink-secondary hover:bg-surface-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent" aria-label={uiText("에이전트 목록으로 돌아가기")} title={uiText("에이전트 목록으로 돌아가기")}><NavArrowLeft width={18} height={18} aria-hidden="true" /></button>
      <section className="mx-auto my-auto w-full max-w-md rounded-2xl border border-edge bg-surface shadow-sm">
        <header className="flex items-center gap-3 rounded-t-2xl border-b border-edge bg-gradient-to-r from-accent/10 to-transparent px-4 py-4">
          <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl border border-accent/20 bg-surface text-accent [&_span]:size-6 [&_svg]:size-6">{glyph}</span>
          <h2 className="min-w-0 break-words text-lg font-semibold tracking-tight text-ink">{uiText("{p0} 로그인", { p0: runtime })}</h2>
        </header>
        <div className="p-4">{content}</div>
      </section>
    </div>
  )

  if (urlRequest) {
    const url = new URL(urlRequest.url)
    const loopback = usesHostLoopback(url)
    return loginPanel(
      <>
        <p className="mt-2 break-all text-sm text-ink-secondary">{url.host}</p>
        {loopback && <p className="mt-2 text-sm text-ink-secondary">{uiText("이 로그인 주소는 Mew 호스트의 브라우저에서 열어야 합니다.")}</p>}
        {urlRequest.message && <p className="mt-3 whitespace-pre-wrap break-words text-sm text-ink-secondary">{urlRequest.message}</p>}
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onCancelUrl(urlRequest.id)}
            className="min-h-10 rounded-md border border-edge-strong px-3 py-2 text-sm text-ink-secondary hover:bg-surface-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            {uiText("취소")}</button>
          <a href={url.href} target="_blank" rel="noopener noreferrer" onClick={() => onOpenUrl(urlRequest)} className={actionClass}>
            {uiText("로그인 페이지 열기")}</a>
          {loopback && <CopyButton text={url.href} label={uiText("주소 복사")} onCopy={() => onOpenUrl(urlRequest)} />}
        </div>
      </>
    )
  }

  return loginPanel(
    <>
      <div className="space-y-3">
        {state.methods.map((method) => (
          <div key={method.id}>
            {method.kind !== 'api-key' ? (
              <>
                <button
                  type="button"
                  onClick={() => method.kind === 'agent' ? onAuthenticate(method.id) : method.surface === 'browser' ? onStartBrowserLogin(method.id) : onOpenTerminal(method.id)}
                  disabled={disabled}
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-edge bg-surface-raised px-3 py-2.5 text-left text-sm text-ink hover:border-accent/50 hover:bg-accent/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40"
                >
                  <span className="min-w-0 break-words">{authMethodText(method.name)}</span>
                  <NavArrowRight className="shrink-0 text-ink-secondary" width={18} height={18} aria-hidden="true" />
                </button>
                {method.kind === 'terminal' && method.description && (method.surface !== 'browser' || method.id === browserJob?.methodId && browserJob.state === 'failed') &&
                  <p className="mt-2 text-xs text-ink-secondary">{authMethodText(method.description)}</p>}
              </>
              ) : (
                <form
                  className="space-y-2 rounded-xl border border-edge bg-surface-deep/50 p-3"
                  onSubmit={(event) => {
                    event.preventDefault()
                    const value = apiKeys[method.id]?.trim()
                    if (!value) return
                    onAuthenticate(method.id, value)
                    setApiKeys((current) => ({ ...current, [method.id]: '' }))
                  }}
                >
                  <label htmlFor={`${inputId}-${method.id}`} className="block text-sm text-ink">{authMethodText(method.name)}</label>
                  <div className="flex gap-2">
                    <input
                      id={`${inputId}-${method.id}`}
                      type="password"
                      value={apiKeys[method.id] ?? ''}
                      onChange={(event) => setApiKeys((current) => ({ ...current, [method.id]: event.target.value }))}
                      autoComplete="off"
                      placeholder={uiText("API 키")}
                      className={inputClass}
                    />
                    <button
                      type="submit"
                      disabled={disabled || !apiKeys[method.id]?.trim()}
                      className={actionClass}
                    >
                      {uiText("연결")}</button>
                  </div>
                </form>
              )}
            </div>
          ))}
        </div>
        {browserJob && (
          <BrowserSignIn key={browserJob.methodId}
            job={browserJob}
            needsInput={browserJob.acceptsCode ?? method?.browserInput === 'authorization-code'} pending={authActionPending}
            onCancel={onCancelBrowserLogin} onSubmitCode={onSubmitBrowserLoginInput}
          />
        )}
        {authActionFeedback && <p role={authActionFeedback.role} className={`mt-4 break-words text-sm ${authActionFeedback.role === 'alert' ? 'text-danger-ink' : 'text-ink-secondary'}`}>{authActionFeedback.message}</p>}
        {state.authenticating && !browserLoginRunning && <p className="mt-4 text-sm text-ink-secondary" role="status">{uiText("로그인 확인 중…")}</p>}
        {state.error && <p className="mt-4 whitespace-pre-wrap break-words text-sm text-danger-ink" role="alert">{state.error}</p>}
    </>
  )
}

function BrowserSignIn({ job, needsInput, pending, onCancel, onSubmitCode }: {
  job: AgentAuthTerminalStatus
  needsInput: boolean
  pending: boolean
  onCancel: () => void
  onSubmitCode: (value: string) => Promise<void>
}) {
  if (job.state === 'failed' || job.state === 'interrupted') {
    const message = job.state === 'failed'
      ? uiText("로그인하지 못했습니다. 다시 시도하세요.")
      : uiText("로그인이 중단됐습니다. 다시 시도하세요.")
    return <p className="mt-4 break-words text-sm text-danger-ink" role="alert">{job.errorMessage ?? message}</p>
  }

  const url = job.state === 'running' ? job.verificationUrl : null
  return (
    <div className="mt-4 space-y-3 rounded-xl border border-accent/20 bg-accent/5 p-3">
      {url && job.verificationCode && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-ink">
          <span className="text-ink-secondary">{uiText("승인 코드")}</span>
          <code className="min-w-0 select-all break-all rounded-md border border-edge bg-surface px-2 py-1 font-mono font-semibold tracking-wider">{job.verificationCode}</code>
          <CopyButton key={job.verificationCode} text={job.verificationCode} label={uiText("승인 코드 복사")} />
        </div>
      )}
      <p className="text-sm text-ink-secondary" role="status">{job.state === 'succeeded'
        ? uiText("로그인 확인 중…")
        : url ? uiText("승인 대기") : uiText("로그인 준비 중…")}</p>
      {url && !pending && (
        <a href={url} target="_blank" rel="noopener noreferrer" className={actionClass + ' inline-flex items-center gap-2'}>
          {uiText("내 브라우저에서 로그인")}
          <OpenNewWindow width={16} height={16} aria-hidden="true" />
        </a>
      )}
      {url && needsInput && <AuthorizationCodeForm key={url} pending={pending} onSubmitCode={onSubmitCode} />}
      <div className="flex flex-wrap gap-2">
        {job.state === 'running' && <button type="button" className={secondaryClass} disabled={pending} onClick={onCancel}>
          {uiText("로그인 취소")}
        </button>}
      </div>
    </div>
  )
}

function AuthorizationCodeForm({ pending, onSubmitCode }: { pending: boolean; onSubmitCode: (value: string) => Promise<void> }) {
  const id = useId()
  const [value, setValue] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <form onSubmit={event => {
      event.preventDefault()
      const code = value.trim()
      if (!code || pending || submitting) return
      setSubmitting(true)
      setError(null)
      void onSubmitCode(code)
        .then(() => setValue(''))
        .catch((error: unknown) => setError(error instanceof Error ? error.message : String(error)))
        .finally(() => setSubmitting(false))
    }}>
      <label className="text-xs text-ink-secondary" htmlFor={id}>{uiText("브라우저에 표시된 인증 코드")}</label>
      <div className="mt-1.5 flex gap-2">
        <input id={id} type="password" value={value} onChange={event => setValue(event.target.value)}
          autoComplete="off" placeholder={uiText("인증 코드 붙여넣기")} className={inputClass} />
        <button type="submit" disabled={!value.trim() || pending || submitting} className={actionClass}>
          {submitting ? uiText("전송 중…") : uiText("코드 전송")}
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-danger-ink" role="alert">{error}</p>}
    </form>
  )
}
