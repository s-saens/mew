import { useEffect, useState } from 'react'
import { Terminal } from 'iconoir-react'
import { HoverTipLayer } from '@mew/ui'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { uiText } from '@mew/ui/i18n-core'
import { isUpdateItemBusy, type UpdatesStatus } from '../../shared/updates'
import type { AgentRuntimeStatus } from '../api/client'
import { canInstallRuntime, type useRuntimeInstall } from '../hooks/use-runtime-install'
import { RuntimeInstallAction } from './RuntimeInstallProgress'
import { RuntimeIssueTip } from './runtime-issue-tip'
import { useConfirmedUpdate } from '../hooks/use-confirmed-update'
import { UpdateProcessDialog } from './update-process-confirmation'
import { SessionTerminalPopup } from './SessionTerminalPopup'

const updateStateLabels = { queued: '대기 중', running: '업데이트 중…', succeeded: '완료', failed: '실패' } as const
const actionClass = 'grid h-7 shrink-0 place-items-center rounded px-2.5 text-xs text-accent hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 aria-disabled:opacity-40'

/** Update entries of one runtime: Codex and Claude have a host CLI beside the bundled connector. */
export const runtimeUpdateIds = (runtimeId: string) => runtimeId === 'codex' || runtimeId === 'claude'
  ? [`cli:${runtimeId}`, `agent:${runtimeId}`]
  : [`agent:${runtimeId}`]

/** Update discovery runs independently of runtime presence and never delays the picker. */
export function useRuntimeUpdates(active: boolean) {
  const { fetchUpdatesStatus } = useWorkspaceApi()
  const confirmedUpdate = useConfirmedUpdate(active)
  const [status, setStatus] = useState<UpdatesStatus | null>(null)
  const [startingIds, setStartingIds] = useState<string[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const jobRunning = !!status?.job.running
  const needsVersionCheck = status?.checkedAt === 0 && !jobRunning

  useEffect(() => {
    if (!active) return
    let alive = true
    const refresh = () => fetchUpdatesStatus().then(next => { if (alive) setStatus(next) }).catch(() => { /* No system permission or network: keep the picker usable. */ })
    void refresh()
    const timer = jobRunning ? window.setInterval(() => void refresh(), 1500) : undefined
    return () => { alive = false; window.clearInterval(timer) }
  }, [active, fetchUpdatesStatus, jobRunning, needsVersionCheck])

  const start = (id: string) => {
    setStartingIds(prev => prev.includes(id) ? prev : [...prev, id])
    setErrors(prev => { if (!(id in prev)) return prev; const next = { ...prev }; delete next[id]; return next })
    void confirmedUpdate.start([id]).then(next => { if (next) setStatus(next) }).catch((err: unknown) => {
      setErrors(prev => ({ ...prev, [id]: err instanceof Error ? err.message : String(err) }))
    }).finally(() => setStartingIds(prev => prev.filter(item => item !== id)))
  }
  return { status, startingIds, errors, start, confirmation: confirmedUpdate.challenge, answer: confirmedUpdate.answer }
}

export function RuntimeUpdateAction({ runtimeId, runtimeLabel, installed, canViewSessions, updates, installation }: {
  runtimeId: string
  runtimeLabel: string
  installed: boolean
  canViewSessions: boolean
  updates: ReturnType<typeof useRuntimeUpdates>
  installation?: { status?: AgentRuntimeStatus | null } & ReturnType<typeof useRuntimeInstall>
}) {
  const [openedSession, setOpenedSession] = useState<string | null>(null)
  const candidateIds = runtimeUpdateIds(runtimeId)
  const id = candidateIds.find(cid => updates.startingIds.includes(cid))
    ?? candidateIds.find(cid => {
      const entry = updates.status?.job.items.find(row => row.id === cid)
      return !!updates.status?.job.running && (entry?.state === 'queued' || entry?.state === 'running')
    })
    ?? candidateIds.find(cid => !!updates.errors[cid] || updates.status?.job.items.find(row => row.id === cid)?.state === 'failed')
    ?? candidateIds.find(cid => {
      const row = updates.status?.items.find(candidate => candidate.id === cid && candidate.category === 'agent')
      const entry = updates.status?.job.items.find(candidate => candidate.id === cid)
      return Boolean(row?.available && row.canUpdate && (entry?.state !== 'succeeded' || updates.status?.checkedAt !== 0))
    })
    ?? candidateIds[0]
  const item = updates.status?.items.find(row => row.id === id && row.category === 'agent')
  const job = updates.status?.job.items.find(row => row.id === id)
  const session = (job ? job.session : item?.session) ?? null
  const starting = updates.startingIds.includes(id)
  const lane = item?.lane
  const laneStarting = updates.startingIds.some(sid => sid === id || (lane && updates.status?.items.find(row => row.id === sid)?.lane === lane))
  const busy = laneStarting || isUpdateItemBusy(updates.status, { id, lane })
  const running = starting || !!updates.status?.job.running && (job?.state === 'queued' || job?.state === 'running')
  const error = running ? null : updates.errors[id] ?? (job?.state === 'failed' ? job.error : null)
  const installing = installation?.installing === runtimeId || !!installation?.status?.installing
  const canUpdate = installed && !installing && item?.available && item.canUpdate && (job?.state !== 'succeeded' || updates.status?.checkedAt !== 0)
  const completed = job?.state === 'succeeded' && !canUpdate
  const canInstall = canInstallRuntime(installation?.status)
  const failedSession = job?.state === 'failed' && !!job.session
  const showTerminal = canViewSessions && (running || failedSession && !installing && !canInstall)
  const popupSession = canViewSessions && !completed && openedSession === session ? openedSession : null
  const mainDisabled = showTerminal ? !session || starting : busy
  const label = item?.label ?? runtimeLabel
  const actionText = uiText(error ? '다시 시도' : '업데이트')
  const popupState = job?.session === openedSession ? job?.state : undefined

  if (openedSession && !popupSession) setOpenedSession(null)

  return <>
    {installation && <RuntimeInstallAction runtimeId={runtimeId} label={runtimeLabel} {...installation}
      hideOutput={canUpdate || running || !installing && installed && !!(job || item?.session)} />}
    {(showTerminal || canUpdate || running) && <HoverTipLayer className="relative flex shrink-0 items-center">
      <button
        type="button"
        className={actionClass}
        aria-label={showTerminal ? uiText('{p0} 터미널 세션', { p0: label }) : undefined}
        aria-busy={running || undefined}
        aria-disabled={mainDisabled || undefined}
        data-tip={showTerminal
          ? uiText(mainDisabled ? '업데이트 중…' : '터미널 세션 보기')
          : candidateIds.length > 1 && item?.label
            ? `${item.label} ${uiText('업데이트')}`
            : undefined}
        onClick={() => {
          if (mainDisabled) return
          if (showTerminal) setOpenedSession(session)
          else updates.start(id)
        }}
      >{showTerminal ? <>
        <span aria-hidden="true" className="invisible col-start-1 row-start-1">{uiText('업데이트')}</span>
        <Terminal aria-hidden="true" width={16} height={16} className="col-start-1 row-start-1 justify-self-end" />
      </> : running ? uiText('업데이트 중…') : actionText}</button>
      {showTerminal && canUpdate && !running && <button type="button" disabled={busy} className={actionClass} onClick={() => updates.start(id)}>{actionText}</button>}
    </HoverTipLayer>}
    {starting && updates.confirmation && <UpdateProcessDialog challenge={updates.confirmation} onAnswer={updates.answer} />}
    {error && <RuntimeIssueTip tone="danger" message={error} />}
    {popupSession && <SessionTerminalPopup
      key={popupSession}
      title={label}
      session={popupSession}
      running
      canStop={false}
      statusNote={popupState && uiText(updateStateLabels[popupState])}
      statusTone={popupState === 'failed' ? 'danger' : popupState === 'succeeded' ? 'success' : 'muted'}
      onRun={async () => {}}
      onChanged={() => {}}
      onClose={() => setOpenedSession(null)}
      zIndex={1300}
    />}
  </>
}
