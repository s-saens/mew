import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { GitMerge, GitPullRequest, GitPullRequestClosed, NavArrowLeft, OpenNewWindow, Plus, Refresh } from 'iconoir-react'
import { HoverTipLayer, SelectField, useDialog } from '@mew/ui'
import { useUiLocale } from '@mew/ui/i18n'
import { uiText } from '@mew/ui/i18n-core'
import type { PullRequest, PullRequestAction, PullRequestDetail, PullRequestFilter, PullRequestList, PullRequestMergeMethod, PullRequestState } from '../../shared/git-pull-requests'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { GIT_CONNECTION_CHANGED } from '../api/git-auth-request'
import type { GitRepositoryInfo } from '../api/client'
import type { GitWorkbenchView } from '../utils/git-workbench-navigation'
import { relativeCommitTime } from '../utils/git-time'

const ICON_BUTTON = 'flex size-7 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:opacity-40'
const TEXT_BUTTON = 'h-7 shrink-0 rounded border border-edge-strong px-2.5 text-xs text-ink hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40'
const PRIMARY_BUTTON = 'flex h-7 shrink-0 items-center gap-1 rounded bg-accent px-2.5 text-xs font-medium text-ink-on-accent hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40'
// Match the 28px buttons beside it, including on touch, where the default field outgrows the 36px toolbar.
const SELECT = 'flex h-7 w-full min-w-0 items-center justify-between gap-1 rounded-md border border-edge bg-surface pr-1.5 pl-2 text-left text-xs text-ink hover:border-edge-strong hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60'
const FIELD = 'w-full rounded-md border border-edge bg-surface px-2 text-ink outline-none placeholder:text-ink-muted'
const MAX_MERGE_CHECKS = 5

const message = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)
const needsLogin = (cause: unknown) => (cause as { code?: string } | null)?.code === 'git-auth-required'

function stateLabel(state: PullRequestState): string {
  return { open: uiText('열림'), draft: uiText('초안'), merged: uiText('병합됨'), closed: uiText('닫힘') }[state]
}

function StateIcon({ state }: { state: PullRequestState }) {
  const Icon = state === 'merged' ? GitMerge : state === 'closed' ? GitPullRequestClosed : GitPullRequest
  const color = { open: 'text-success-ink', draft: 'text-ink-muted', merged: 'text-syntax-property', closed: 'text-danger-ink' }[state]
  return <Icon width={14} height={14} role="img" aria-label={stateLabel(state)} className={`shrink-0 ${color}`} />
}

function mergeNote(detail: PullRequestDetail): string {
  if (detail.state === 'draft') return uiText('초안은 GitHub에서 검토 준비 상태로 바꾼 뒤 병합하세요.')
  if (detail.mergeState === 'dirty' || detail.mergeable === false) return uiText('충돌을 해결해야 병합할 수 있습니다.')
  if (detail.mergeable === null) return uiText('병합 가능 여부를 확인하는 중…')
  if (detail.mergeState === 'blocked') return uiText('필수 리뷰나 검사가 끝나지 않았습니다.')
  if (detail.mergeState === 'behind') return uiText('대상 브랜치의 최신 커밋이 없습니다.')
  if (detail.mergeState === 'unstable') return uiText('통과하지 않은 검사가 있습니다.')
  return ''
}

export function GitPullRequests({ project, repositoryPath, info, view, visible, disabled, onView, onBack, onNotice }: {
  project: string
  repositoryPath: string
  info: GitRepositoryInfo
  view: GitWorkbenchView
  visible: boolean
  disabled: boolean
  onView: (view: GitWorkbenchView) => void
  onBack: () => void
  onNotice: (message: string) => void
}) {
  useUiLocale()
  const { fetchGitPulls, fetchGitPull, createGitPull, runGitPullAction, fetchGitBranches } = useWorkspaceApi()
  const dialogs = useDialog()
  const active = visible && (view.kind === 'pulls' || view.kind === 'pull' || view.kind === 'pull-create')
  const number = view.kind === 'pull' ? view.number : null
  const creating = view.kind === 'pull-create'
  const [filter, setFilter] = useState<PullRequestFilter>('open')
  const [revision, setRevision] = useState(0)
  const [list, setList] = useState<PullRequestList | null>(null)
  const [detail, setDetail] = useState<PullRequestDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [detailLoading, setDetailLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [listError, setListError] = useState<unknown>(null)
  const [error, setError] = useState<string | null>(null)
  const [method, setMethod] = useState<PullRequestMergeMethod>('merge')
  const loadedKey = useRef('')
  const listVersion = useRef(0)
  const loadedPage = useRef(1)
  const mergeChecks = useRef(0)
  const reload = useCallback(() => { mergeChecks.current = 0; setRevision(value => value + 1) }, [])

  useEffect(() => {
    window.addEventListener(GIT_CONNECTION_CHANGED, reload)
    return () => window.removeEventListener(GIT_CONNECTION_CHANGED, reload)
  }, [reload])

  const loadList = useCallback(async (page = 1, login = false) => {
    const version = ++listVersion.current
    setLoading(true)
    setListError(null)
    try {
      const next = await fetchGitPulls(repositoryPath, project, filter, page, login)
      if (version !== listVersion.current) return
      loadedPage.current = page
      setList(current => {
        if (page === 1 || !current) return next
        const known = new Set(current.pulls.map(pull => pull.number))
        return { ...next, pulls: [...current.pulls, ...next.pulls.filter(pull => !known.has(pull.number))] }
      })
    } catch (cause) {
      if (version === listVersion.current) setListError(cause)
    } finally {
      if (version === listVersion.current) setLoading(false)
    }
  }, [fetchGitPulls, repositoryPath, project, filter])

  // GitHub has no live feed here: load once per filter, repository, and explicit refresh.
  const key = JSON.stringify([info.workspace, project, repositoryPath, info.originUrl, filter, revision])
  useEffect(() => {
    if (!active || loadedKey.current === key) return
    loadedKey.current = key
    void loadList()
  }, [active, key, loadList])

  useEffect(() => { setDetail(null); setError(null); mergeChecks.current = 0 }, [number, creating])
  useEffect(() => {
    if (!visible || number === null) return
    let alive = true
    setDetailLoading(true)
    fetchGitPull(repositoryPath, number, project)
      .then(next => { if (alive) { setDetail(next); setError(null) } })
      .catch((cause: unknown) => { if (alive) setError(message(cause)) })
      .finally(() => { if (alive) setDetailLoading(false) })
    return () => { alive = false }
  }, [visible, number, revision, repositoryPath, project, fetchGitPull])

  // The first read asks GitHub to compute mergeability; check back a few times for the answer.
  useEffect(() => {
    if (!visible || number === null || detail?.state !== 'open' || detail.mergeable !== null || mergeChecks.current >= MAX_MERGE_CHECKS) return
    const timer = window.setTimeout(() => {
      mergeChecks.current++
      fetchGitPull(repositoryPath, number, project).then(next => setDetail(current => current?.number === next.number ? next : current), () => {})
    }, 2000)
    return () => window.clearTimeout(timer)
  }, [visible, number, detail, repositoryPath, project, fetchGitPull])

  const methods = list?.mergeMethods ?? []
  const mergeMethod = methods.includes(method) ? method : methods[0]
  const methodLabels: Record<PullRequestMergeMethod, string> = { merge: uiText('병합 커밋'), squash: 'Squash', rebase: 'Rebase' }

  const act = async (action: PullRequestAction) => {
    if (!detail || busy || !info.workspace) return
    const title = `#${detail.number} ${detail.title}`
    const confirmed = action === 'reopen' || await dialogs.confirm(action === 'merge'
      ? { message: uiText('{base}에 병합할까요?', { base: detail.base }), detail: [title, methodLabels[mergeMethod], mergeNote(detail)].filter(Boolean).join('\n'), confirmLabel: uiText('병합') }
      : { message: uiText('이 PR을 병합하지 않고 닫을까요?'), detail: title, confirmLabel: uiText('PR 닫기'), danger: true })
    if (!confirmed) return
    setBusy(true)
    setError(null)
    try {
      await runGitPullAction(repositoryPath, project, info.workspace, { number: detail.number, action, ...(action === 'merge' ? { method: mergeMethod, sha: detail.headSha } : {}) })
      onNotice(action === 'merge' ? uiText('PR을 병합했습니다') : action === 'close' ? uiText('PR을 닫았습니다') : uiText('PR을 다시 열었습니다'))
      reload()
    } catch (cause) { setError(message(cause)) }
    finally { setBusy(false) }
  }

  const back = <button type="button" onClick={onBack} aria-label={uiText('뒤로 가기')} data-tip={uiText('뒤로 가기')} className={ICON_BUTTON}><NavArrowLeft width={16} height={16} aria-hidden="true" /></button>
  const refresh = <button type="button" onClick={reload} disabled={loading || detailLoading || busy} aria-label={uiText('새로고침')} data-tip={uiText('새로고침')} className={ICON_BUTTON}><Refresh width={14} height={14} aria-hidden="true" /></button>
  const alert = error && <div role="alert" className="shrink-0 select-text break-words border-b border-edge bg-danger/10 px-3 py-2 text-xs text-danger">{error}</div>

  return <>
    {dialogs.dialog}
    <div className={view.kind === 'pull' || creating ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>
      <HoverTipLayer className="flex h-9 shrink-0 items-center gap-1.5 border-b border-edge px-2 text-xs @min-[400px]:px-3">
        <SelectField label={uiText('PR 상태')} compact className="w-20 shrink-0" triggerClassName={SELECT} popupWidth={112} value={filter} onChange={value => { setList(null); setFilter(value as PullRequestFilter) }}
          options={[{ value: 'open', label: uiText('열림') }, { value: 'closed', label: uiText('닫힘') }]} />
        <span className="min-w-0 flex-1 truncate text-ink-muted" title={list?.repository}>{list?.repository}</span>
        {refresh}
        <button type="button" onClick={() => onView({ kind: 'pull-create' })} disabled={!list || disabled || info.detached || !info.branch} aria-label={uiText('PR 만들기')} data-tip={uiText('PR 만들기')} className={ICON_BUTTON}><Plus width={16} height={16} aria-hidden="true" /></button>
      </HoverTipLayer>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-git-scroll="pulls">
        {listError ? <div role="alert" className="p-5 text-center text-xs text-ink-secondary">
          <p className="select-text break-words">{needsLogin(listError) ? uiText('PR을 보려면 GitHub에 로그인하세요.') : message(listError)}</p>
          <button type="button" onClick={() => void loadList(1, needsLogin(listError))} className={`${TEXT_BUTTON} mt-3`}>{needsLogin(listError) ? uiText('GitHub 로그인') : uiText('다시 시도')}</button>
        </div> : !list ? <div role="status" className="p-5 text-center text-xs text-ink-muted">{uiText('PR을 불러오는 중…')}</div>
          : list.pulls.length === 0 && !list.more ? <div role="status" className="p-5 text-center text-xs text-ink-muted">{filter === 'open' ? uiText('열린 PR이 없습니다') : uiText('닫힌 PR이 없습니다')}</div>
            : list.pulls.map(pull => <PullRow key={pull.number} pull={pull} onOpen={() => onView({ kind: 'pull', number: pull.number })} />)}
        {!listError && list?.more && <div className="p-2 text-center"><button type="button" disabled={loading} className={TEXT_BUTTON}
          onClick={() => void loadList(loadedPage.current + 1)}>{loading ? uiText('불러오는 중…') : uiText('더 보기')}</button></div>}
      </div>
    </div>

    {view.kind === 'pull' && <div className="flex min-h-0 flex-1 flex-col">
      <HoverTipLayer className="flex h-9 shrink-0 items-center gap-1 border-b border-edge px-2">
        {back}
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">#{view.number}</span>
        {refresh}
        {detail && <a href={detail.url} target="_blank" rel="noopener noreferrer" aria-label={uiText('GitHub에서 열기')} data-tip={uiText('GitHub에서 열기')} className={ICON_BUTTON}><OpenNewWindow width={14} height={14} aria-hidden="true" /></a>}
      </HoverTipLayer>
      {alert}
      {!detail ? detailLoading && <div role="status" className="p-5 text-center text-xs text-ink-muted">{uiText('PR을 불러오는 중…')}</div> : <>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="space-y-1.5 border-b border-edge p-3 text-xs text-ink-secondary">
            <h3 className="select-text break-words text-sm font-medium text-ink">{detail.title}</h3>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="flex items-center gap-1"><StateIcon state={detail.state} /><span aria-hidden="true">{stateLabel(detail.state)}</span></span>
              <span className="min-w-0 break-all font-mono text-[11px]">{detail.head} → {detail.base}</span>
              <span>{detail.author}</span><time dateTime={detail.updatedAt}>{relativeCommitTime(detail.updatedAt)}</time>
            </div>
            {detail.body && <div className="select-text whitespace-pre-wrap break-words pt-1">{detail.body}</div>}
          </div>
          <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] text-ink-muted"><span>{uiText('변경 파일 {count}개', { count: detail.changedFiles })}</span><Changes additions={detail.additions} deletions={detail.deletions} /></div>
          <ul className="divide-y divide-edge border-t border-edge">
            {detail.files.map(file => <li key={file.path} className="flex items-center gap-2 px-3 py-1.5 text-xs text-ink-secondary">
              <span className="min-w-0 flex-1 truncate" title={`${file.path} (${file.status})`}>{file.path}</span><Changes additions={file.additions} deletions={file.deletions} />
            </li>)}
          </ul>
          {detail.changedFiles > detail.files.length && <p className="px-3 py-2 text-center text-[11px] text-ink-muted">{uiText('나머지 파일은 GitHub에서 확인하세요.')}</p>}
        </div>
        {detail.state !== 'merged' && <div className="shrink-0 space-y-1.5 border-t border-edge bg-surface-deep p-2 @min-[400px]:px-3">
          {detail.state !== 'closed' && mergeNote(detail) && <p role="status" className="text-xs text-ink-secondary">{mergeNote(detail)}</p>}
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <button type="button" disabled={busy || disabled} onClick={() => void act(detail.state === 'closed' ? 'reopen' : 'close')} className={TEXT_BUTTON}>{detail.state === 'closed' ? uiText('다시 열기') : uiText('PR 닫기')}</button>
            {detail.state !== 'closed' && mergeMethod && <>
              <SelectField label={uiText('병합 방식')} compact className="w-24 shrink-0" triggerClassName={SELECT} popupWidth={128} value={mergeMethod} disabled={busy || disabled} onChange={value => setMethod(value as PullRequestMergeMethod)} options={methods.map(value => ({ value, label: methodLabels[value] }))} />
              <button type="button" disabled={busy || disabled || detail.state === 'draft' || detail.mergeable !== true} onClick={() => void act('merge')} className={PRIMARY_BUTTON}><GitMerge width={14} height={14} aria-hidden="true" />{uiText('병합')}</button>
            </>}
          </div>
        </div>}
      </>}
    </div>}

    {creating && <div className="flex min-h-0 flex-1 flex-col">
      <HoverTipLayer className="flex h-9 shrink-0 items-center gap-1 border-b border-edge px-2">{back}<span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{uiText('PR 만들기')}</span></HoverTipLayer>
      {alert}
      {list && <CreateForm key={`${project}:${repositoryPath}`} info={info} defaultBranch={list.defaultBranch} disabled={busy || disabled} busy={busy}
        loadBranches={() => fetchGitBranches(repositoryPath, project)}
        onSubmit={async draft => {
          if (!info.workspace) return
          setBusy(true)
          setError(null)
          try {
            const created = await createGitPull(repositoryPath, project, info.workspace, draft)
            onNotice(uiText('PR을 만들었습니다'))
            setFilter('open')
            reload()
            onView({ kind: 'pull', number: created.number })
          } catch (cause) { setError(message(cause)) }
          finally { setBusy(false) }
        }} />}
    </div>}
  </>
}

function Changes({ additions, deletions }: { additions: number; deletions: number }) {
  return <span className="shrink-0 font-mono text-[11px] tabular-nums"><span className="text-success-ink">+{additions}</span> <span className="text-danger-ink">−{deletions}</span></span>
}

function PullRow({ pull, onOpen }: { pull: PullRequest; onOpen: () => void }) {
  useUiLocale()
  return <button type="button" onClick={onOpen} data-git-pull title={`#${pull.number} ${pull.title}`}
    className="flex w-full min-w-0 items-start gap-2 border-b border-edge px-3 py-1.5 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
    <span className="mt-0.5"><StateIcon state={pull.state} /></span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[13px] text-ink">{pull.title}</span>
      <span className="flex min-w-0 gap-1.5 text-[11px] text-ink-muted">
        <span className="shrink-0">#{pull.number}</span><span className="min-w-0 truncate">{pull.head} → {pull.base}</span>
        <span className="max-w-24 shrink-0 truncate">{pull.author}</span><time dateTime={pull.updatedAt} className="shrink-0">{relativeCommitTime(pull.updatedAt)}</time>
      </span>
    </span>
  </button>
}

function CreateForm({ info, defaultBranch, disabled, busy, loadBranches, onSubmit }: {
  info: GitRepositoryInfo; defaultBranch: string; disabled: boolean; busy: boolean
  loadBranches: () => Promise<{ branches: { name: string; kind: string }[] }>
  onSubmit: (draft: { title: string; body: string; head: string; base: string; draft: boolean }) => Promise<void>
}) {
  useUiLocale()
  const head = info.detached ? '' : info.branch ?? ''
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [draft, setDraft] = useState(false)
  const [base, setBase] = useState(defaultBranch)
  const [branches, setBranches] = useState<string[]>([])
  const load = useRef(loadBranches)
  useEffect(() => {
    let alive = true
    // The default branch stays selectable even if the local remote refs cannot be read.
    load.current().then(result => { if (alive) setBranches(result.branches.filter(branch => branch.kind === 'remote').map(branch => branch.name.slice(branch.name.indexOf('/') + 1))) }, () => {})
    return () => { alive = false }
  }, [])
  const same = head === base
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!disabled && title.trim() && head && !same) void onSubmit({ title, body, head, base, draft })
  }
  return <form aria-label={uiText('PR 만들기')} onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3 text-xs text-ink-secondary">
    <div className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink" title={head}>{head}</span><span aria-hidden="true">→</span>
      <SelectField label={uiText('대상 브랜치')} compact className="min-w-0 flex-1" triggerClassName={SELECT} value={base} disabled={disabled} onChange={setBase}
        options={[...new Set([defaultBranch, ...branches])].map(value => ({ value, label: value }))} />
    </div>
    {same ? <p role="status">{uiText('대상 브랜치와 다른 브랜치로 전환한 뒤 만드세요.')}</p>
      : !!info.ahead && <p role="status">{uiText('Push하지 않은 커밋 {count}개는 PR에 포함되지 않습니다.', { count: info.ahead })}</p>}
    <input value={title} disabled={disabled} onChange={event => setTitle(event.target.value)} maxLength={256} placeholder={uiText('제목')} aria-label={uiText('제목')} className={`${FIELD} h-8 shrink-0 text-sm`} />
    <textarea value={body} disabled={disabled} onChange={event => setBody(event.target.value)} maxLength={65_536} placeholder={uiText('설명 (선택)')} aria-label={uiText('설명 (선택)')} className={`${FIELD} min-h-32 flex-1 resize-none py-1.5`} />
    <div className="flex shrink-0 items-center justify-between gap-2">
      <label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={draft} disabled={disabled} onChange={event => setDraft(event.target.checked)} className="size-4 accent-accent" />{uiText('초안으로 만들기')}</label>
      <button type="submit" disabled={disabled || !title.trim() || !head || same} className={PRIMARY_BUTTON}>{busy ? uiText('만드는 중…') : uiText('만들기')}</button>
    </div>
  </form>
}
