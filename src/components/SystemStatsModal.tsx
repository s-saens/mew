import { useWorkspaceApi } from '../api/workspace-api-context'
// 서버가 도는 기계의 CPU·메모리·GPU 사용량과 온도, 그리고 프로세스별 점유를 보는 팝업 —
// 도구 줄의 계기판 아이콘으로 연다. 2초마다 다시 읽는다(CPU 사용률은 서버가 이 호출 간격을
// 구간으로 삼아 계산한다). 추이 그래프는 팝업이 열려 있는 동안 클라이언트가 모은 표본만 쓴다 —
// 서버는 링버퍼를 두지 않으므로 닫으면 이력도 사라진다.
import { NetworkUsagePanel } from './network-usage-panel'
import { ActiveSessionsPanel } from './active-sessions-panel'
import type { ActiveMewSessions } from '../../shared/active-sessions'
import { useEffect, useState } from 'react'
import { Xmark } from 'iconoir-react'
import { useOverlayDismiss } from '@mew/ui'
import { type ProcStat, type SystemStats } from '../api/client'
import { useI18n } from '../i18n'
import { formatMb as mb, processLabel } from '../utils/process-groups'
import { SystemProcesses } from './system-processes'

const POLL_MS = 2000
/** 표본 보관 개수 — 2분치 */
const HISTORY_MAX = 60

interface Sample {
  t: number
  stats: SystemStats
}

const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(1)
const pct = (v: number | null) => (v === null ? '—' : `${v.toFixed(0)}%`)

type Translate = ReturnType<typeof useI18n>['t']

function uptimeText(seconds: number, t: Translate) {
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (d > 0) return t('system.uptimeDaysHours', { days: d, hours: h })
  if (h > 0) return t('system.uptimeHoursMinutes', { hours: h, minutes: m })
  return t('system.uptimeMinutes', { minutes: m })
}

interface Series {
  label: string
  /** 리터럴이어야 Tailwind가 클래스를 생성한다 — 동적 조합 금지 */
  stroke: string
  text: string
  points: (number | null)[]
  format: (v: number) => string
}

/**
 * 시간-점유율 꺾은선. x는 표본 순서(왼쪽이 과거), y는 0..max.
 * 표본이 두 개 미만이면 선이 안 그려진다 — 팝업을 연 직후 몇 초는 빈 판이다.
 */
function Plot({ series, max, className }: { series: Pick<Series, 'stroke' | 'points'>[]; max: number; className: string }) {
  const n = Math.max(...series.map((s) => s.points.length), 0)
  const line = (points: (number | null)[]) =>
    n < 2
      ? ''
      : points
          .map((v, i) =>
            v === null
              ? null
              : `${(i / (n - 1)) * 100},${100 - Math.min(100, Math.max(0, (v / max) * 100))}`,
          )
          .filter((p): p is string => p !== null)
          .join(' ')

  return (
    <svg className={className} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
      <line
        x1="0"
        y1="50"
        x2="100"
        y2="50"
        className="stroke-edge-strong"
        strokeDasharray="3 3"
        vectorEffect="non-scaling-stroke"
      />
      {series.map((s) => (
        <polyline
          key={s.stroke}
          points={line(s.points)}
          fill="none"
          className={s.stroke}
          strokeWidth={1.5}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  )
}

function Chart({ series, max, span }: { series: Series[]; max: number; span: string }) {
  return (
    <div>
      <div className="h-20 w-full overflow-hidden rounded bg-surface">
        <Plot series={series} max={max} className="h-full w-full" />
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3 text-[11px]">
        {series.map((s) => {
          const last = [...s.points].reverse().find((v) => v !== null && v !== undefined)
          return (
            <span key={s.label} className={`${s.text} tabular-nums`}>
              {s.label} {last === undefined || last === null ? '—' : s.format(last)}
            </span>
          )
        })}
        <span className="ml-auto text-ink-faint">{span}</span>
      </div>
    </div>
  )
}

/** 자원 하나의 현재 사용률과 추이 */
function Tile({ label, usage, points, temperature, detail, title }: {
  label: string
  usage: number | null
  points: (number | null)[]
  temperature?: number | null
  detail: string
  title?: string
}) {
  return (
    <div className="min-w-0 rounded-md border border-edge bg-surface p-2 sm:p-2.5" title={title}>
      <div className="flex items-baseline justify-between gap-1 text-[11px] text-ink-secondary">
        <span className="truncate">{label}</span>
        {temperature != null && <span className="shrink-0 tabular-nums">{temperature.toFixed(0)}℃</span>}
      </div>
      <div className={`text-xl font-semibold leading-7 tabular-nums ${(usage ?? 0) >= 90 ? 'text-danger' : 'text-ink'}`}>{pct(usage)}</div>
      <Plot series={[{ stroke: 'stroke-link', points }]} max={100} className="my-1 h-7 w-full" />
      <div className="truncate text-[11px] tabular-nums text-ink-secondary">{detail}</div>
    </div>
  )
}

/** 축 상한 — 최댓값보다 살짝 위로 잡아 선이 천장에 붙지 않게 한다 */
const axisMax = (values: number[], floor: number) =>
  Math.max(floor, Math.ceil(Math.max(0, ...values) * 1.2) || floor)

const spanText = (history: Sample[], t: Translate) => {
  if (history.length < 2) return t('system.collectingSamples')
  const seconds = Math.round((history[history.length - 1].t - history[0].t) / 1000)
  return t('system.elapsedSeconds', { seconds })
}

/** 프로세스 하나의 추이 — 목록에서 행을 누르면 위에 겹쳐 뜬다 */
function ProcessDetailModal({
  pid,
  history,
  onClose,
}: {
  pid: number
  history: Sample[]
  onClose: () => void
}) {
  const { t } = useI18n()
  useOverlayDismiss(onClose)

  const rows = history.map((s) => s.stats.processes.find((p) => p.pid === pid) ?? null)
  const latest = [...rows].reverse().find((p): p is ProcStat => p !== null)
  const cpuPoints = rows.map((p) => (p ? p.cpu : null))
  const memPoints = rows.map((p) => (p ? p.memMb : null))
  const gpuPoints = rows.map((p) => (p ? p.gpuMemMb : null))
  const hasGpu = gpuPoints.some((v) => v !== null && v > 0)
  const span = spanText(history, t)

  return (
    <div
      className="fixed inset-0 z-[1110] flex items-center justify-center bg-black/40 p-4"
      onMouseDown={onClose}
    >
      <div
        className="max-h-[80vh] w-full max-w-md overflow-y-auto rounded-lg border border-edge-bright bg-surface-raised p-4 shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate text-sm font-semibold text-ink">
            {latest ? processLabel(latest) : t('system.unknownProcess')}
          </span>
          <span className="shrink-0 text-[11px] tabular-nums text-ink-muted">pid {pid}</span>
        </div>
        <div className="mb-3 break-all text-[11px] text-ink-faint">{latest?.cmd || '—'}</div>

        {rows[rows.length - 1] === null && (
          <div className="mb-3 text-[11px] text-warning">{t('system.processEnded')}</div>
        )}

        <div className="space-y-3">
          <Chart
            series={[
              {
                label: 'CPU',
                stroke: 'stroke-link',
                text: 'text-link',
                points: cpuPoints,
                format: (v) => `${v.toFixed(1)}%`,
              },
            ]}
            max={axisMax(cpuPoints.filter((v): v is number => v !== null), 10)}
            span={span}
          />
          <Chart
            series={[
              {
                label: t('system.memory'),
                stroke: 'stroke-success-ink',
                text: 'text-success-ink',
                points: memPoints,
                format: mb,
              },
              ...(hasGpu
                ? [
                    {
                      label: t('system.gpuMemory'),
                      stroke: 'stroke-warning-ink',
                      text: 'text-warning-ink',
                      points: gpuPoints,
                      format: mb,
                    },
                  ]
                : []),
            ]}
            max={axisMax(
              [...memPoints, ...(hasGpu ? gpuPoints : [])].filter((v): v is number => v !== null),
              64,
            )}
            span={span}
          />
        </div>
      </div>
    </div>
  )
}

/** `presence` undefined hides the session roster (guests); null means the roster is still connecting. */
export function SystemStatsModal({ onClose, presence }: { onClose: () => void; presence?: ActiveMewSessions | null }) {
  const { fetchSystemStats } = useWorkspaceApi()
  const { t } = useI18n()
  const [history, setHistory] = useState<Sample[]>([])
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<number | null>(null)

  useEffect(() => {
    const previous = document.activeElement
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus() }
  }, [])

  useEffect(() => {
    let cancelled = false
    const load = () =>
      fetchSystemStats()
        .then((s) => {
          if (cancelled) return
          // 서버는 코어 하나를 100%로 센다 — 전체 사용률과 더하고 비교할 수 있게 기계 전체 기준으로 바꾼다
          const stats = { ...s, processes: s.processes.map((p) => ({ ...p, cpu: p.cpu / s.cpu.cores })) }
          setHistory((prev) => [...prev, { t: Date.now(), stats }].slice(-HISTORY_MAX))
          setError(null)
        })
        .catch((e) => {
          if (!cancelled) setError(e instanceof Error ? e.message : t('system.resourceLoadFailed'))
        })
    load()
    const timer = setInterval(load, POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [t, fetchSystemStats])

  useOverlayDismiss(onClose)

  const stats = history[history.length - 1]?.stats ?? null
  return (
    <>
      <div
        className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/40 p-2 sm:p-4"
        onMouseDown={onClose}
      >
        <div
          role="dialog" aria-modal="true" aria-label={t('system.title')}
          className="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-lg border border-edge-bright bg-surface-raised p-3 shadow-xl sm:max-h-[85dvh] sm:p-4"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="shrink-0 text-sm font-semibold text-ink">{t('system.title')}</span>
            <span className="min-w-0 flex-1 truncate text-right text-[11px] text-ink-muted">
              {stats ? `${stats.hostname} · ${t('system.running', { uptime: uptimeText(stats.uptime, t) })}` : ''}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
            >
              <Xmark width={18} height={18} aria-hidden="true" />
            </button>
          </div>

          {error && <div role="alert" className="select-text py-2 text-center text-xs text-danger-strong">{error}</div>}
          {!stats ? !error && (
            <div className="py-6 text-center text-xs text-ink-muted">{t('system.loading')}</div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                <Tile
                  label="CPU"
                  usage={stats.cpu.usage}
                  points={history.map((s) => s.stats.cpu.usage)}
                  temperature={stats.cpu.temperature}
                  detail={t('system.cpuCores', { count: stats.cpu.cores })}
                  title={`${stats.cpu.model}\n${t('system.loadAverage', { value: stats.cpu.loadavg.map((l) => l.toFixed(2)).join(' · ') })}`}
                />
                <Tile
                  label={t('system.memory')}
                  usage={(stats.memory.used / stats.memory.total) * 100}
                  points={history.map((s) => (s.stats.memory.used / s.stats.memory.total) * 100)}
                  detail={`${gb(stats.memory.used)} / ${gb(stats.memory.total)} GB`}
                />
                {stats.gpus.length === 0 && <Tile label="GPU" usage={null} points={[]} detail={t('system.noGpu')} />}
                {stats.gpus.map((g, i) => (
                  <Tile
                    key={`${g.name}-${i}`}
                    label={stats.gpus.length > 1 ? `GPU ${i + 1}` : 'GPU'}
                    usage={g.utilization}
                    points={history.map((s) => s.stats.gpus[i]?.utilization ?? null)}
                    temperature={g.temperature}
                    detail={g.memoryUsedMb !== null && g.memoryTotalMb !== null
                      ? `${(g.memoryUsedMb / 1024).toFixed(1)} / ${(g.memoryTotalMb / 1024).toFixed(1)} GB` : g.name}
                    title={g.name}
                  />
                ))}
              </div>
              <SystemProcesses stats={stats} onPick={setSelected} />
            </div>
          )}
          <NetworkUsagePanel />
          {presence !== undefined && <div className="mt-4"><ActiveSessionsPanel presence={presence} /></div>}
        </div>
      </div>

      {selected !== null && (
        <ProcessDetailModal pid={selected} history={history} onClose={() => setSelected(null)} />
      )}
    </>
  )
}
