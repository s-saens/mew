import { landingLabel } from './landing-status'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { GitBranch, GitCommit, RefreshDouble, WarningTriangle, Xmark } from 'iconoir-react'
import { ConfirmDialog, DialogFrame, HoverTipLayer, LoadingIndicator, PanelNotice, SelectField } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import { useWorkspaceApi } from '../api/workspace-api-context'
import type { WorktreeIntegrateResult, WorktreeSlotDiff, WorktreeSlotStatus } from '../../shared/worktree-pool'

export function WorktreeSlotDialog({
  slotId,
  project,
  workspacePath,
  slot,
  defaultBranch,
  verified = false,
  agentBusy = false,
  onClose,
  onRefreshPool,
  onSendRepairPrompt,
  onSlotReleased,
}: {
  slotId: string
  project: string
  workspacePath: string | null
  slot: WorktreeSlotStatus | null
  defaultBranch: string
  /** Landing takes unselected files off the disk while its check runs, so it must not race the slot's own agent. */
  verified?: boolean
  agentBusy?: boolean
  onClose: () => void
  onRefreshPool: () => void
  onSendRepairPrompt?: (prompt: string) => void
  onSlotReleased?: (slotId: string) => void
}) {
  useUiLocale()
  const titleId = useId()
  const leaseRef = useRef<string | undefined>(slot?.lease)
  useEffect(() => {
    if (!leaseRef.current && slot?.lease) leaseRef.current = slot.lease
  }, [slot?.lease])
  const dialogRef = useRef<HTMLDivElement>(null)
  const {
    fetchWorktreeSlotDiff,
    fetchCmdButtons,
    integrateWorktreeSlot,
    publishWorktreeSlotBranch,
    releaseWorktreeSlot,
  } = useWorkspaceApi()

  const [diff, setDiff] = useState<WorktreeSlotDiff | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [showDiff, setShowDiff] = useState(false)
  const [squash, setSquash] = useState(false)
  const [message, setMessage] = useState('')
  const [verifyCommand, setVerifyCommand] = useState('')
  const [commands, setCommands] = useState<Array<{ name: string; command: string }>>([])
  const [integrateOutcome, setIntegrateOutcome] = useState<WorktreeIntegrateResult | null>(null)
  const [branchMode, setBranchMode] = useState(false)
  const [branchName, setBranchName] = useState('')
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(() => new Set())

  const load = useCallback(() => {
    setLoading(true)
    setError(null)
    void Promise.all([
      fetchWorktreeSlotDiff(slotId),
      fetchCmdButtons(project).catch(() => []),
    ])
      .then(([slotDiff, cmdButtons]) => {
        setDiff(slotDiff)
        // Auto-select normal changed files; auto-uncheck risky temporary/debug files.
        setSelectedFiles(new Set(slotDiff.files.filter(file => !file.risky).map(file => file.path)))
        setCommands(Array.isArray(cmdButtons) ? cmdButtons : [])
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => setLoading(false))
  }, [fetchCmdButtons, fetchWorktreeSlotDiff, project, slotId])

  const job = slot?.landing
  const reserved = !!job && !['integrated', 'interrupted', 'attention'].includes(job.phase)
  const protectedSlot = reserved || job?.reason === 'recovery'
    || !!(verified && slot?.ownerTabId?.startsWith('team-run-') && job?.phase !== 'interrupted' && job?.phase !== 'attention')
  useEffect(load, [load, job?.commit])

  const hasChanges = (diff?.files.length ?? slot?.changedFiles.length ?? 0) > 0 || (slot?.aheadCommits ?? 0) > 0
  const selectedFileList = diff ? diff.files.filter(file => selectedFiles.has(file.path)).map(file => file.path) : []
  const canSubmitChanges = !protectedSlot && hasChanges && (!diff || diff.files.length === 0 || selectedFileList.length > 0 || (slot?.aheadCommits ?? 0) > 0)
  const overlaps = slot?.overlappingSlots ?? []

  const toggleFile = (filePath: string) => {
    setSelectedFiles(previous => {
      const next = new Set(previous)
      if (next.has(filePath)) next.delete(filePath)
      else next.add(filePath)
      return next
    })
  }

  const runIntegrate = async () => {
    setBusy(true)
    setError(null)
    setNotice(null)
    setIntegrateOutcome(null)
    try {
      const result = await integrateWorktreeSlot({
        slotId, lease: leaseRef.current ?? slot?.lease,
        squash,
        message: message.trim() || undefined,
        files: diff && diff.files.length > 0 ? selectedFileList : undefined,
        verifyCommand: verified ? undefined : verifyCommand || undefined,
        workspace: workspacePath ?? undefined,
        release: true,
      })
      setIntegrateOutcome(result)
      onRefreshPool()
      if (result.ok && result.released) {
        onSlotReleased?.(slotId)
        onClose()
        return
      }
      if (result.ok) setNotice(uiText('반영했습니다. 선택하지 않은 파일 {p0}개는 슬롯에 남아 있습니다.', { p0: result.remainingFiles?.length ?? 0 }))
      load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const runPublishBranch = async (explicitName?: string) => {
    const trimmed = (explicitName ?? branchName).trim()
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await publishWorktreeSlotBranch(slotId, trimmed, {
        lease: leaseRef.current ?? slot?.lease,
        workspace: workspacePath ?? undefined,
        files: diff && diff.files.length > 0 ? selectedFileList : undefined,
        message: message.trim() || undefined,
      })
      setBranchMode(false)
      setBranchName('')
      setNotice(uiText('브랜치 {p0}를 생성했습니다', { p0: result.branch }))
      onRefreshPool()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const runDiscard = async (force: boolean) => {
    setBusy(true)
    setError(null)
    try {
      await releaseWorktreeSlot(slotId, { force, lease: leaseRef.current ?? slot?.lease })
      setConfirmDiscard(false)
      onRefreshPool()
      onSlotReleased?.(slotId)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const verifyOptions = verified ? [{ value: '', label: uiText('프로젝트 필수 검사') }] : [
    { value: '', label: uiText('검증 없이 바로 반영') },
    ...commands.map(cmd => ({ value: cmd.command, label: `${cmd.name} (${cmd.command})` })),
  ]

  return (
    <>
      <DialogFrame
        labelledBy={titleId}
        onClose={onClose}
        busy={busy}
        className="flex max-h-[88dvh] max-w-xl flex-col"
      >
        <div ref={dialogRef} data-worktree-slot-dialog={slotId} className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-edge px-3 py-2">
            <GitBranch width={15} height={15} className="shrink-0 text-accent" aria-hidden="true" />
            <h2 id={titleId} className="min-w-0 truncate text-sm font-medium text-ink">{slotId}</h2>
            <span className="rounded bg-surface-raised px-1.5 py-0.5 text-[11px] text-ink-secondary">{defaultBranch}</span>
            {slot && (
              <span className="rounded bg-surface-raised px-1.5 py-0.5 text-[11px] tabular-nums text-ink-muted">
                {slot.bootstrapStrategy} · {Math.round(slot.bootstrapMs)}ms · PORT+{slot.portOffset}
              </span>
            )}
            <div className="ml-auto flex items-center gap-1">
              <HoverTipLayer className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={loading || busy}
                  onClick={load}
                  aria-label={uiText('새로고침')}
                  data-tip={uiText('새로고침')}
                  className="flex h-6 w-6 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink disabled:opacity-50"
                >
                  <RefreshDouble width={14} height={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onClose}
                  aria-label={uiText('닫기')}
                  data-tip={uiText('닫기')}
                  className="flex h-6 w-6 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink disabled:opacity-50"
                >
                  <Xmark width={14} height={14} aria-hidden="true" />
                </button>
              </HoverTipLayer>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3 text-xs">
            {job && <div role="status" data-landing-status={job.phase} className="space-y-1 rounded-md border border-edge bg-surface-raised px-2.5 py-2 text-ink-secondary">
              <div className="font-medium text-ink">{landingLabel(job)} {job.commit && <code>{job.commit.slice(0, 10)}</code>}</div>
              <div>{uiText('검사 {p0}개 통과 · 복구 {p1}회', { p0: String(job.checks), p1: String(job.repairs) })}</div>
              {job.reason && <div>{job.reason === 'baseline' ? uiText('기준 브랜치의 검사도 실패했습니다. 변경되면 다시 검사합니다.')
                : job.reason === 'main_changes' ? uiText('main에서 같은 부분을 수정 중입니다. 커밋하면 자동으로 합칩니다')
                  : job.phase === 'attention' && !protectedSlot ? uiText('변경을 보관했습니다. 차이를 검토한 뒤 다시 통합하세요.') : null} <code>{job.reason}</code></div>}
            </div>}
            {overlaps.length > 0 && (
              <div data-worktree-overlap-warning className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-ink">
                <WarningTriangle width={15} height={15} className="mt-0.5 shrink-0 text-amber-500" aria-hidden="true" />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="font-medium">{uiText('동시 수정 파일 겹침')}</div>
                  {overlaps.map(item => (
                    <div key={item.slotId} className="truncate text-ink-secondary">
                      {item.slotId}: {item.files.join(', ')}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {error && <PanelNotice>{error}</PanelNotice>}
            {notice && <div data-worktree-notice className="rounded-md border border-edge bg-surface-raised px-2.5 py-1.5 text-ink">{notice}</div>}
            {agentBusy && <div data-worktree-agent-busy className="rounded-md border border-edge bg-surface-raised px-2.5 py-1.5 text-ink-secondary">{uiText('에이전트가 작업을 마치면 반영할 수 있습니다')}</div>}

            {integrateOutcome && !integrateOutcome.ok && integrateOutcome.conflict && (
              <div data-worktree-integrate-failure className="space-y-2 rounded-md border border-danger/40 bg-danger/10 p-2.5">
                <div className="font-medium text-danger">{integrateOutcome.conflict.summary}</div>
                {integrateOutcome.verified && !integrateOutcome.verified.ok && (
                  <pre className="max-h-36 overflow-auto rounded bg-surface-deep p-2 font-mono text-[11px] text-ink-secondary whitespace-pre-wrap">
                    {integrateOutcome.verified.outputTail}
                  </pre>
                )}
                {onSendRepairPrompt && (
                  <button
                    type="button"
                    data-worktree-repair-btn
                    onClick={() => {
                      onSendRepairPrompt(integrateOutcome.conflict!.repairPrompt)
                      onClose()
                    }}
                    className="rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-ink-on-accent hover:bg-accent-strong"
                  >
                    {uiText('에이전트에게 수리 요청')}
                  </button>
                )}
              </div>
            )}

            {loading ? (
              <div className="flex items-center justify-center py-6"><LoadingIndicator /></div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-ink">
                    {uiText('변경 파일 {p0}개', { p0: diff?.files.length ?? 0 })}
                    {(slot?.aheadCommits ?? 0) > 0 && ` · ${uiText('커밋 {p0}개', { p0: slot!.aheadCommits })}`}
                  </span>
                  {diff && diff.diff.trim().length > 0 && (
                    <button
                      type="button"
                      data-worktree-diff-toggle
                      onClick={() => setShowDiff(prev => !prev)}
                      className="rounded px-2 py-0.5 text-ink-secondary hover:bg-surface-hover hover:text-ink"
                    >
                      {showDiff ? uiText('Diff 숨기기') : uiText('Diff 보기')}
                    </button>
                  )}
                </div>

                {diff && diff.files.length > 0 ? (
                  <ul data-worktree-changed-files className="max-h-36 space-y-0.5 overflow-y-auto rounded-md border border-edge bg-surface-deep p-1.5">
                    {diff.files.map(file => {
                      // Slot commits land as a whole, so a file that is only in a commit cannot be left out here.
                      const checked = file.committed || selectedFiles.has(file.path)
                      return (
                        <li key={file.path} data-worktree-file-row={file.path} data-worktree-risky={file.risky ? 'true' : undefined} className="flex items-center gap-2 rounded px-1.5 py-0.5 hover:bg-surface-raised">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={busy || file.committed}
                            aria-label={file.path}
                            onChange={() => toggleFile(file.path)}
                            className="shrink-0 accent-accent"
                          />
                          <span className="w-5 shrink-0 font-mono text-[11px] text-ink-muted">{file.status}</span>
                          <span className={`min-w-0 flex-1 truncate font-mono text-[11px] ${checked ? 'text-ink' : 'text-ink-muted line-through'}`}>{file.path}</span>
                          {file.committed && <span data-worktree-committed-badge className="shrink-0 rounded bg-surface-raised px-1 py-0.5 text-[10px] text-ink-secondary">{uiText('커밋됨')}</span>}
                          {file.risky && (
                            <span data-worktree-risky-badge className="shrink-0 rounded bg-amber-500/15 px-1 py-0.5 text-[10px] text-amber-500" title={file.riskReason}>
                              {uiText('임시 파일')}
                            </span>
                          )}
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-emerald-500">+{file.additions}</span>
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-rose-500">-{file.deletions}</span>
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <div className="rounded-md border border-edge bg-surface-deep px-2.5 py-3 text-center text-ink-muted">
                    {uiText('변경된 파일이 없습니다.')}
                  </div>
                )}

                {showDiff && diff && (
                  <pre data-worktree-diff-body className="max-h-56 overflow-auto rounded-md border border-edge bg-surface-deep p-2 font-mono text-[11px] leading-relaxed text-ink whitespace-pre">
                    {diff.diff}
                  </pre>
                )}

                {hasChanges && (
                  <div className="space-y-2 rounded-md border border-edge bg-surface p-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="min-w-0 flex-1 space-y-1">
                        <span className="block text-[11px] text-ink-secondary">{uiText('반영 전 검증')}</span>
                        <SelectField
                          compact
                          label={uiText('반영 전 검증')}
                          value={verified ? '' : verifyCommand}
                          disabled={busy || verified}
                          portalContainer={dialogRef.current}
                          options={verifyOptions}
                          onChange={setVerifyCommand}
                        />
                      </label>
                      <label className="mt-4 flex shrink-0 cursor-pointer items-center gap-1.5 text-ink-secondary">
                        <input
                          type="checkbox"
                          checked={squash}
                          disabled={busy}
                          onChange={event => setSquash(event.target.checked)}
                          className="accent-accent"
                        />
                        <span>Squash</span>
                      </label>
                    </div>
                    <input
                      type="text"
                      value={message}
                      disabled={busy}
                      onChange={event => setMessage(event.target.value)}
                      placeholder={uiText('커밋 메시지 (비우면 자동 생성)')}
                      aria-label={uiText('커밋 메시지')}
                      className="w-full rounded-md border border-edge bg-surface-deep px-2 py-1 text-xs text-ink placeholder:text-ink-muted outline-none"
                    />
                  </div>
                )}

                {branchMode && (
                  <div className="flex items-center gap-1.5 rounded-md border border-edge bg-surface p-2">
                    <GitCommit width={14} height={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
                    <input
                      type="text"
                      autoFocus
                      value={branchName}
                      disabled={busy}
                      onChange={event => setBranchName(event.target.value)}
                      onKeyDown={event => {
                        if (event.key === 'Enter') { event.preventDefault(); void runPublishBranch() }
                        if (event.key === 'Escape') { event.preventDefault(); setBranchMode(false) }
                      }}
                      placeholder={uiText('브랜치 이름 (비우면 자동 생성)')}
                      aria-label={uiText('브랜치 이름')}
                      className="min-w-0 flex-1 rounded bg-surface-deep px-2 py-1 text-xs text-ink outline-none"
                    />
                    <button
                      type="button"
                      data-worktree-branch-confirm-btn
                      disabled={busy}
                      onClick={() => void runPublishBranch()}
                      className="rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-50"
                    >
                      {uiText('생성')}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-edge px-3 py-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-worktree-discard-btn
                disabled={busy || protectedSlot}
                onClick={() => {
                  if (hasChanges || job?.phase === 'attention') setConfirmDiscard(true)
                  else void runDiscard(false)
                }}
                className="rounded-md border border-edge px-2.5 py-1 text-xs text-danger hover:bg-surface-hover disabled:opacity-50"
              >
                {uiText('초기화')}
              </button>
              <button
                type="button"
                data-worktree-branch-btn
                disabled={busy || !canSubmitChanges}
                onClick={() => setBranchMode(prev => !prev)}
                className="rounded-md border border-edge px-2.5 py-1 text-xs text-ink-secondary hover:bg-surface-hover hover:text-ink disabled:opacity-50"
              >
                {uiText('PR 브랜치 저장')}
              </button>
            </div>
            <button
              type="button"
              data-worktree-integrate-btn
              disabled={busy || agentBusy || !canSubmitChanges}
              onClick={() => void runIntegrate()}
              className="rounded-md bg-accent px-3 py-1 text-xs font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-50"
            >
              {uiText('{p0}에 반영', { p0: defaultBranch })}
            </button>
          </div>
        </div>
      </DialogFrame>

      {confirmDiscard && (
        <ConfirmDialog
          message={uiText('격리 슬롯을 초기화할까요?')}
          detail={uiText('{p0}의 반영되지 않은 변경사항이 모두 삭제되고 대기 풀로 돌아갑니다.', { p0: slotId })}
          confirmLabel={uiText('초기화')}
          danger
          onConfirm={() => void runDiscard(true)}
          onCancel={() => setConfirmDiscard(false)}
        />
      )}
    </>
  )
}
