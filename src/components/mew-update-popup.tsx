import { Download, RefreshDouble, Xmark } from 'iconoir-react'
import { HoverTipLayer } from '@mew/ui'
import type { MewUpdatePhase, MewUpdateStatus } from '../api/client'
import { useI18n } from '../i18n'

interface MewUpdatePopupProps {
  mew: MewUpdateStatus
  updating: boolean
  awaitingReload: boolean
  reconnecting?: boolean
  onUpdate: () => void
  onOpenDetails: () => void
  onDismiss: () => void
}

function phaseLabelKey(phase: MewUpdatePhase | undefined) {
  switch (phase) {
    case 'checking': return 'updatePopup.checking' as const
    case 'downloading': return 'updatePopup.downloading' as const
    case 'verifying': return 'updatePopup.verifying' as const
    case 'extracting': return 'updatePopup.extracting' as const
    case 'installing': return 'updatePopup.installing' as const
    case 'building': return 'updatePopup.building' as const
    case 'switching':
    case 'restarting': return 'updatePopup.restarting' as const
    default: return 'updatePopup.updating' as const
  }
}

export function MewUpdatePopup({
  mew,
  updating,
  awaitingReload,
  reconnecting = false,
  onUpdate,
  onOpenDetails,
  onDismiss,
}: MewUpdatePopupProps) {
  const { t } = useI18n()
  const isRunning = updating || mew.running || mew.job?.state === 'queued' || mew.job?.state === 'running'
  const isFailed = !isRunning && !awaitingReload && mew.job?.state === 'failed'
  const version = mew.latestVersion ? `v${mew.latestVersion}` : mew.remoteHash ?? ''
  const progress = mew.job?.progress ?? null
  const phase: MewUpdatePhase | undefined = reconnecting ? 'restarting' : progress?.phase
  const percent = reconnecting ? 100 : progress?.percent ?? null
  const indeterminate = isRunning && !reconnecting && percent === null
  const phaseText = t(phaseLabelKey(phase))
  const progressLabel = percent !== null && phase === 'downloading' ? `${phaseText} ${percent}%` : phaseText

  return (
    <aside
      aria-label={t('updatePopup.title')}
      data-mew-update-popup
      className="pointer-events-auto fixed right-[max(0.75rem,env(safe-area-inset-right))] bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-[900] flex w-auto min-w-[236px] max-w-[min(340px,calc(100vw-1.5rem))] items-center gap-2 rounded-lg border border-edge-strong bg-surface-deep/95 px-2.5 py-2 text-ink shadow-lg backdrop-blur-sm"
    >
      <HoverTipLayer className="contents">
        <button
          type="button"
          onClick={onOpenDetails}
          className="flex min-w-0 flex-1 items-center gap-2 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span className={`flex size-6 shrink-0 items-center justify-center rounded-md ${isFailed ? 'bg-danger/15 text-danger' : awaitingReload ? 'bg-success/15 text-success' : 'bg-accent/15 text-accent'}`}>
            {awaitingReload ? <RefreshDouble width={14} height={14} aria-hidden="true" /> : <Download width={14} height={14} aria-hidden="true" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-medium text-ink-bright">
              {awaitingReload ? t('updatePopup.done') : isFailed ? t('updatePopup.failed') : t('updatePopup.title')}
            </span>
            {version && !awaitingReload && (
              <span className="block truncate font-mono text-[11px] text-ink-secondary">{version}</span>
            )}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {awaitingReload ? (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md bg-success px-2.5 text-xs font-medium text-white outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-accent"
            >
              <RefreshDouble width={13} height={13} aria-hidden="true" />
              {t('updatePopup.reload')}
            </button>
          ) : isRunning ? (
            <div
              role="progressbar"
              aria-label={progressLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              {...(percent !== null ? { 'aria-valuenow': percent } : {})}
              className="relative flex h-7 min-w-[104px] items-center justify-center overflow-hidden rounded-md border border-edge-strong bg-surface-raised px-2 text-[11px] font-medium text-ink-bright"
            >
              <span
                aria-hidden="true"
                className={`absolute inset-y-0 left-0 bg-accent/45 transition-[width] duration-150 ${indeterminate ? 'mew-update-progress-indeterminate' : ''}`}
                style={indeterminate ? undefined : { width: `${Math.max(4, percent ?? 0)}%` }}
              />
              <span className="relative z-10 whitespace-nowrap tabular-nums">{progressLabel}</span>
            </div>
          ) : mew.canUpdate ? (
            <button
              type="button"
              onClick={onUpdate}
              className="inline-flex h-7 items-center whitespace-nowrap rounded-md bg-accent px-2.5 text-xs font-medium text-ink-on-accent outline-none hover:bg-accent-strong focus-visible:ring-2 focus-visible:ring-accent"
            >
              {isFailed ? t('updatePopup.retry') : t('updatePopup.action')}
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenDetails}
              className="inline-flex h-7 items-center whitespace-nowrap rounded-md border border-edge-strong px-2.5 text-xs font-medium text-ink outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-accent"
            >
              {t('updatePopup.guide')}
            </button>
          )}

          {!isRunning && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={t('common.close')}
              data-tip={t('common.close')}
              className="flex size-6 shrink-0 items-center justify-center rounded text-ink-secondary outline-none hover:bg-surface-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent"
            >
              <Xmark width={14} height={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </HoverTipLayer>
    </aside>
  )
}
