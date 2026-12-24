import { useWorkspaceApi } from '../api/workspace-api-context'
import { useEffect, useState } from 'react'
import { DialogFrame, HoverTipLayer } from '@mew/ui'
import { useUiLocale } from '@mew/ui/i18n'
import { uiText } from '@mew/ui/i18n-core'
import { RefreshDouble, Terminal, Xmark } from 'iconoir-react'
import { type MewUpdateStatus } from '../api/client'
import { resolveMewcatNotice } from '../utils/mewcat-notifications'
import { batchUpdateIds, isUpdateItemBusy } from '../../shared/updates'
import type { UpdatesStatus } from '../../shared/updates'
import { useConfirmedUpdate } from '../hooks/use-confirmed-update'
import { UpdateProcessDialog } from './update-process-confirmation'
import { SessionTerminalPopup } from './SessionTerminalPopup'
import { RuntimeIssueTip } from './runtime-issue-tip'

type UpdateState = UpdatesStatus['job']['items'][number]['state']
function updateStateLabel(state: UpdateState) {
  return uiText(({ queued: '대기 중', running: '업데이트 중…', succeeded: '완료', failed: '실패' } as const)[state])
}

export function UpdatesModal({ open, mew, mewUpdating, onMewUpdate, onRefreshMew, onClose, canViewSessions = true }: {
  open: boolean; mew: MewUpdateStatus | null; mewUpdating: boolean; onMewUpdate: () => Promise<void>; onRefreshMew: () => Promise<void>; onClose: () => void; canViewSessions?: boolean
}) {
  useUiLocale()
  const { fetchUpdatesStatus } = useWorkspaceApi()
  const confirmedUpdate = useConfirmedUpdate(open)
  const [status, setStatus] = useState<UpdatesStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pendingMew, setPendingMew] = useState(false)
  const [popup, setPopup] = useState<{ id: string; label: string; session: string } | null>(null)
  const globalBusy = loading || mewUpdating || !!mew?.running
  const anyJobRunning = !!status?.job.running
  const busy = globalBusy || anyJobRunning
  const refresh = async () => {
    setLoading(true); setError(null)
    try { const [next] = await Promise.all([fetchUpdatesStatus(true), onRefreshMew()]); setStatus(next) }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setLoading(false) }
  }
  useEffect(() => {
    if (!open) return
    let alive = true
    fetchUpdatesStatus().then(value => { if (alive) { setStatus(value); setError(null) } }).catch(error => { if (alive) setError(String(error)) })
    return () => { alive = false }
  }, [open, fetchUpdatesStatus])
  useEffect(() => {
    if (!status?.job.running) return
    let alive = true
    const timer = window.setInterval(() => {
      fetchUpdatesStatus().then(next => { if (alive) setStatus(next) }).catch(error => { if (alive) setError(String(error)) })
    }, 2000)
    return () => { alive = false; clearInterval(timer) }
  }, [status?.job.running, fetchUpdatesStatus])
  useEffect(() => {
    if (!pendingMew || status?.job.running) return
    setPendingMew(false)
    if (status?.job.items.some(item => item.state === 'failed')) { setError(uiText('일부 업데이트가 실패해 Mew 업데이트를 보류했습니다. 실패 항목을 다시 시도하세요.')); return }
    void onMewUpdate()
  }, [pendingMew, status?.job.running, status?.job.items, onMewUpdate])
  const update = async (ids: string[], includeMew = false) => {
    setLoading(true); setError(null)
    try {
      if (ids.length) {
        const next = await confirmedUpdate.start(ids)
        if (next) { setStatus(next); setPendingMew(includeMew) }
      }
      else if (includeMew) await onMewUpdate()
    } catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setLoading(false) }
  }
  useEffect(() => {
    if (status && !status.items.some(item => item.available) && !mew?.available) resolveMewcatNotice('updates:available')
  }, [status, mew?.available])
  const available = batchUpdateIds(status?.items ?? []).filter(id => {
    const item = status?.items.find(row => row.id === id)
    return !item || !isUpdateItemBusy(status, item)
  })
  const button = 'whitespace-nowrap rounded border border-edge px-2 py-1 text-xs font-medium text-ink enabled:hover:bg-surface-hover disabled:opacity-45'
  const primaryButton = 'whitespace-nowrap rounded border border-transparent bg-accent px-2.5 py-1 text-xs font-medium text-ink-on-accent enabled:hover:bg-accent-strong disabled:opacity-45'
  const mewFailed = mew?.job?.state === 'failed'
  const mewReady = !!mew?.canUpdate && (!!mew.available || mewFailed)
  const currentVersion = mew?.currentVersion ?? mew?.localHash
  const latestVersion = mew?.latestVersion ?? mew?.remoteHash
  const showManualUpdate = !!mew?.available && !mew.canUpdate && !!mew.updateInstruction
  const instruction = showManualUpdate || mew?.error ? mew?.updateInstruction : null
  const updateUrl = mew?.updateUrl?.match(/^https:\/\/github\.com\/s-saens\/mew\/releases(?:\/tag\/[a-zA-Z0-9][a-zA-Z0-9.-]*)?$/)?.[0]
  const mewNote = mew?.error ?? ((mew?.available || mewFailed) && !mew?.canUpdate && !instruction ? uiText('터미널에서 업데이트해 주세요.') : null)
  const mewIssue = [...new Set([mewNote, instruction].filter(Boolean))].join('\n\n') || null
  const mewIssueLink = instruction && updateUrl ? { href: updateUrl, label: uiText('다운로드') } : undefined
  const popupJob = status?.job.items.find(item => item.id === popup?.id)
  const popupItem = status?.items.find(item => item.id === popup?.id)
  const popupState = popup?.id === 'mew' ? mew?.job?.state : popupJob?.state
  const popupSession = popup?.id === 'mew' ? mew?.session : popupJob ? popupJob.session : popupItem?.session
  const showSession = (id: string, label: string, session: string) => setPopup({ id, label, session })
  if (!open) return null
  if (popup && canViewSessions && (popupSession === popup.session || popup.id === 'mew' && popupState === 'succeeded')) return <SessionTerminalPopup
    key={popup.session}
    title={popup.label}
    session={popup.session}
    running
    canStop={false}
    statusNote={popupState && updateStateLabel(popupState)}
    statusTone={popupState === 'failed' ? 'danger' : popupState === 'succeeded' ? 'success' : 'muted'}
    onRun={async () => {}}
    onChanged={() => {}}
    onClose={() => setPopup(null)}
    zIndex={1300}
    footerActions={popup.id === 'mew' && popupState === 'succeeded' ? <ReloadButton /> : undefined}
  />
  return <DialogFrame labelledBy="updates-title" onClose={onClose} className="max-w-3xl max-h-[90dvh] flex flex-col">
    <HoverTipLayer className="contents">
    <header className="flex items-center gap-1.5 border-b border-edge px-3 py-2.5 sm:px-4">
      <h2 id="updates-title" className="flex-1 text-sm font-semibold">{uiText('업데이트')}</h2>
      <button type="button" className={button} disabled={busy} onClick={() => void refresh()}>{uiText('다시 확인')}</button>
      <button type="button" className={primaryButton} disabled={globalBusy || (!available.length && !mewReady)} onClick={() => void update(available, mewReady)}>{uiText('일괄 업데이트')}</button>
      {mew?.job?.state === 'succeeded' && <ReloadButton />}
      <button type="button" className="rounded p-1.5 hover:bg-surface-hover" aria-label={uiText('닫기')} data-tip={uiText('닫기')} onClick={onClose}><Xmark aria-hidden width={18} height={18} /></button>
    </header>
    {error && <p role="alert" className="border-b border-edge px-3 py-2 text-xs text-danger sm:px-4">{error}</p>}
    {mewFailed && <div role="alert" className="border-b border-edge px-3 py-2 text-xs text-danger sm:px-4">
      <p>{uiText('업데이트에 실패했습니다. 실행 로그를 확인하세요.')}</p>
      {mew.job?.message && <details className="mt-1"><summary className="cursor-pointer">{uiText('실행 로그')}</summary><pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all text-ink-secondary">{mew.job.message}</pre></details>}
    </div>}
    <div className="overflow-auto px-3 pb-3 sm:px-4" aria-busy={busy}>
      <table className="w-full table-fixed text-left text-xs">
        <thead className="sticky top-0 z-10 border-b border-edge bg-surface text-ink-muted"><tr>
          <th className="w-[26%] py-2 pr-2 font-medium sm:w-[34%]">{uiText('항목')}</th>
          <th className="w-[15%] py-2 pr-2 font-medium sm:w-[18%]">{uiText('현재 버전')}</th>
          <th className="w-[15%] py-2 pr-2 font-medium sm:w-[18%]">{uiText('최신 버전')}</th>
          <th className="w-[44%] py-2 text-right font-medium sm:w-[30%]">{uiText('업데이트')}</th>
        </tr></thead>
        <tbody>
          <tr className="border-t border-edge align-middle">
            <td className="py-1.5 pr-2">
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span className="font-medium text-ink">Mew</span>
                {mew?.job && <UpdateProgress state={mew.job.state} percent={mew.job.progress?.phase === 'downloading' ? mew.job.progress.percent : null} />}
              </div>
            </td>
            <td className={`py-1.5 pr-2 break-all tabular-nums ${currentVersion ? 'text-ink-secondary' : 'text-ink-muted'}`}>{currentVersion ?? '—'}</td>
            <td className={`py-1.5 pr-2 break-all tabular-nums ${latestVersion ? (mew?.available ? 'font-medium text-ink' : 'text-ink-secondary') : 'text-ink-muted'}`}>{latestVersion ?? '—'}</td>
            <td className="py-1.5"><div className="flex flex-wrap items-center justify-end gap-0.5">
              {mewIssue && <RuntimeIssueTip tone={mewFailed ? 'danger' : 'warning'} message={mewIssue} link={mewIssueLink} />}
              {showManualUpdate
                ? <button type="button" className={button} disabled>{uiText('수동 업데이트')}</button>
                : <button type="button" className={button} disabled={busy || !mewReady} onClick={() => void update([], true)}>{uiText(mewUpdating || mew?.running ? '업데이트 중…' : mewFailed ? '다시 시도' : mew?.available ? '업데이트' : currentVersion && latestVersion && !mew?.error ? '최신' : '확인 불가')}</button>}
              {canViewSessions && <SessionButton label="Mew" session={mew?.session} onOpen={session => showSession('mew', 'Mew', session)} />}
            </div></td>
          </tr>
          {(['agent', 'system', 'dependency'] as const).map(category => <CategoryRows key={category} category={category} status={status} busy={globalBusy} button={button} update={ids => void update(ids)} showSession={canViewSessions ? showSession : undefined} />)}
        </tbody>
      </table>
      {!status && <p role="status" className="py-3 text-xs text-ink-secondary">{uiText('버전을 확인하는 중…')}</p>}
    </div>
    </HoverTipLayer>
    {confirmedUpdate.challenge && <UpdateProcessDialog challenge={confirmedUpdate.challenge} onAnswer={confirmedUpdate.answer} />}
  </DialogFrame>
}
function CategoryRows({ category, status, busy, button, update, showSession }: { category: 'agent' | 'system' | 'dependency'; status: UpdatesStatus | null; busy: boolean; button: string; update: (ids: string[]) => void; showSession?: (id: string, label: string, session: string) => void }) {
  const rows = status?.items.filter(item => item.category === category) ?? []
  if (!rows.length) return null
  return <>
    <tr><th colSpan={4} className="pt-3.5 pb-1.5 text-[11px] font-semibold text-ink-muted">{uiText(category === 'agent' ? '에이전트 런타임' : category === 'system' ? '시스템 도구' : '의존성')}</th></tr>
    {rows.map(item => {
      const job = status?.job.items.find(job => job.id === item.id)
      const jobFailed = job?.state === 'failed'
      const finished = job?.state === 'succeeded' && (status?.checkedAt === 0 || !item.available)
      const issue = (jobFailed ? job.error : null) || item.error
      const rowBusy = busy || isUpdateItemBusy(status, item)
      return <tr key={item.id} className="border-t border-edge align-middle">
        <td className="py-1.5 pr-2 break-words">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="font-medium text-ink">{item.label}</span>
            {job && <UpdateProgress state={job.state} />}
          </div>
        </td>
        <td className={`py-1.5 pr-2 break-all tabular-nums ${item.current ? 'text-ink-secondary' : 'text-ink-muted'}`}>{item.current ?? '—'}</td>
        <td className={`py-1.5 pr-2 break-all tabular-nums ${item.latest ? (item.available ? 'font-medium text-ink' : 'text-ink-secondary') : 'text-ink-muted'}`}>{item.latest ?? '—'}</td>
        <td className="py-1.5"><div className="flex flex-wrap items-center justify-end gap-0.5">
          {issue && <RuntimeIssueTip tone={jobFailed ? 'danger' : 'warning'} message={issue} />}
          <button type="button" className={button} disabled={rowBusy || finished || !item.canUpdate} onClick={() => update([item.id])}>{uiText(jobFailed && item.canUpdate ? '다시 시도' : item.available && !finished ? '업데이트' : item.latest && item.current ? '최신' : '확인 불가')}</button>
          {category !== 'dependency' && showSession && <SessionButton label={item.label} session={job?.state === 'succeeded' ? null : item.session ?? job?.session} onOpen={session => showSession(item.id, item.label, session)} />}
        </div></td>
      </tr>
    })}
  </>
}

function UpdateProgress({ state, percent }: { state: UpdateState; percent?: number | null }) {
  const label = state === 'running' && typeof percent === 'number' ? `${updateStateLabel(state)} ${percent}%` : updateStateLabel(state)
  return <span className={`text-[11px] tabular-nums ${state === 'failed' ? 'text-danger' : 'text-ink-secondary'}`} role="status">{label}</span>
}

function SessionButton({ label, session, onOpen }: { label: string; session?: string | null; onOpen: (session: string) => void }) {
  return <button type="button" className="grid size-7 shrink-0 place-items-center rounded text-ink-secondary enabled:hover:bg-surface-hover enabled:hover:text-ink disabled:opacity-40"
    disabled={!session} aria-label={uiText('{p0} 터미널 세션', { p0: label })} data-tip={uiText('터미널 세션 보기')}
    onClick={() => { if (session) onOpen(session) }}><Terminal aria-hidden width={16} height={16} /></button>
}

function ReloadButton() {
  return <HoverTipLayer className="contents"><button type="button" className="shrink-0 rounded p-1.5 hover:bg-surface-hover"
    aria-label={uiText('새로고침')} data-tip={uiText('새로고침')} onClick={() => window.location.reload()}><RefreshDouble aria-hidden width={18} height={18} /></button></HoverTipLayer>
}
