import { useMemo, useState, type ReactNode } from 'react'
import { Cpu, NavArrowRight, Server, Terminal } from 'iconoir-react'
import type { ProcStat, SystemStats } from '../api/client'
import type { MewProcess } from '../../shared/mew-process'
import { useI18n } from '../i18n'
import { formatMb, groupProcesses, processLabel, type SortKey, type Usage } from '../utils/process-groups'
import { RUNTIMES } from './agentRuntimes'

const BYTES_PER_MB = 1024 ** 2
const percent = (value: number) => `${value.toFixed(1)}%`
const rowClassName = 'flex w-full items-center gap-1.5 rounded px-1 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:gap-2 [@media(pointer:coarse)]:min-h-11'

function useGroupName() {
  const { t } = useI18n()
  return ({ kind, runtime, workspace }: MewProcess) => {
    if (kind === 'server') return { label: t('system.mewServer'), detail: '', Glyph: Server }
    if (kind === 'terminal') return { label: t('system.mewTerminals'), detail: '', Glyph: Terminal }
    const known = RUNTIMES.find(item => item.id === runtime)
    return { label: known?.label ?? runtime ?? '', detail: workspace?.split(/[\\/]/).filter(Boolean).pop() ?? '', Glyph: known?.Glyph ?? Cpu }
  }
}

/** Mew's part and the remaining usage of one machine resource, in percent of its capacity. */
function Allocation({ label, value, detail, mew, used }: { label: string; value: string; detail?: string; mew: number; used: number }) {
  const own = Math.min(100, Math.max(0, mew))
  const rest = Math.min(100 - own, Math.max(0, used - own))
  return <div className="min-w-0">
    <div className="flex flex-wrap items-baseline gap-x-1.5">
      <span className="text-xs text-ink-secondary">{label}</span>
      <span className="ml-auto text-lg font-semibold leading-6 tabular-nums text-ink">{value}</span>
      {detail && <span className="text-[11px] tabular-nums text-ink-secondary">{detail}</span>}
    </div>
    <div className="mt-1 flex h-2 overflow-hidden rounded-full bg-ink/10" aria-hidden="true">
      <div className="bg-accent transition-[width] duration-500" style={{ width: `${own}%` }} />
      <div className="bg-ink/30 transition-[width] duration-500" style={{ width: `${rest}%` }} />
    </div>
  </div>
}

function Measurements({ row, gpu }: { row: Usage; gpu: boolean }) {
  return <>
    <span className="w-11 shrink-0 text-right tabular-nums text-ink">{percent(row.cpu)}</span>
    <span className="w-14 shrink-0 text-right tabular-nums text-ink">{formatMb(row.memMb)}</span>
    {gpu && <span className="w-14 shrink-0 text-right tabular-nums text-ink-secondary">{row.gpuMemMb > 0 ? formatMb(row.gpuMemMb) : '—'}</span>}
  </>
}

function ProcessRows({ rows, gpu, onPick }: { rows: ProcStat[]; gpu: boolean; onPick: (pid: number) => void }) {
  return <ul>{rows.map(row => <li key={row.pid}>
    <button type="button" onClick={() => onPick(row.pid)} title={row.cmd || row.name} className={`${rowClassName} py-1 text-[11px]`}>
      <span className="min-w-0 flex-1 truncate pl-5 text-ink-secondary">{processLabel(row)} <span className="tabular-nums text-ink-muted">{row.pid}</span></span>
      <Measurements row={row} gpu={gpu} />
    </button>
  </li>)}</ul>
}

function Disclosure({ open, onToggle, summary, children, title }: { open: boolean; onToggle: () => void; summary: ReactNode; children: ReactNode; title?: string }) {
  return <li>
    <button type="button" aria-expanded={open} onClick={onToggle} title={title} className={`${rowClassName} py-1.5 text-xs`}>
      <NavArrowRight width={14} height={14} aria-hidden="true" className={`shrink-0 text-ink-muted transition-transform ${open ? 'rotate-90' : ''}`} />
      {summary}
    </button>
    {open && children}
  </li>
}

/** Mew's total allocation, its processes by server, conversation and terminal, then the rest of the machine. */
export function SystemProcesses({ stats, onPick }: { stats: SystemStats; onPick: (pid: number) => void }) {
  const { t } = useI18n()
  const groupName = useGroupName()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SortKey>('memMb')
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set())

  const all = useMemo(() => groupProcesses(stats.processes, sort), [stats.processes, sort])
  const needle = query.trim().toLowerCase()
  const shown = needle ? groupProcesses(stats.processes.filter(row => {
    const group = row.mew && groupName(row.mew)
    return [row.name, row.cmd, String(row.pid), group?.label, row.mew?.workspace].some(text => text?.toLowerCase().includes(needle))
  }), sort) : all

  const gpu = stats.processes.some(row => row.gpuMemMb > 0)
  const attributed = all.groups.length > 0
  const mewCount = stats.processes.length - all.others.length
  const totalMb = stats.memory.total / BYTES_PER_MB
  const memoryShare = all.mew.memMb / totalMb * 100
  // A server older than the attribution sends no groups; its list then starts open.
  const isOpen = (id: string, initially = false) => needle !== '' || toggled.has(id) !== initially
  const toggle = (id: string) => setToggled(previous => {
    const next = new Set(previous)
    if (!next.delete(id)) next.add(id)
    return next
  })
  const othersOpen = isOpen('others', !attributed)

  const column = (key: SortKey, label: string, width: string) => <button type="button" aria-pressed={sort === key} onClick={() => setSort(key)}
    className={`${width} shrink-0 whitespace-nowrap rounded text-right focus-visible:outline-2 focus-visible:outline-accent ${sort === key ? 'font-medium text-ink' : 'text-ink-muted hover:text-ink'}`}>
    {label}{sort === key && <span aria-hidden="true"> ↓</span>}
  </button>

  return <section aria-label={t('system.processes')} className="space-y-2">
    {attributed && <div data-mew-allocation className="rounded-md border border-edge bg-surface p-2.5">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">{t('system.mewTotal')}</h3>
        <span className="text-[11px] tabular-nums text-ink-secondary">{t('system.processCount', { count: mewCount })}</span>
      </div>
      <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
        <Allocation label="CPU" value={percent(all.mew.cpu)} mew={all.mew.cpu} used={stats.cpu.usage ?? 0} />
        <Allocation label={t('system.memory')} value={formatMb(all.mew.memMb)} detail={percent(memoryShare)}
          mew={memoryShare} used={stats.memory.used / stats.memory.total * 100} />
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 text-[11px] text-ink-secondary">
        {([['bg-accent', 'Mew'], ['bg-ink/30', t('system.otherUsage')], ['bg-ink/10', t('system.free')]] as const).map(([color, label]) =>
          <span key={label} className="inline-flex items-center gap-1"><span aria-hidden="true" className={`h-2 w-2 rounded-full ${color}`} />{label}</span>)}
      </div>
    </div>}

    <input value={query} onChange={event => setQuery(event.target.value)} aria-label={t('system.processSearch')} placeholder={t('system.processSearch')}
      className="w-full rounded border border-edge bg-surface px-2 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:outline-none" />

    <div>
      <div className="flex items-center gap-1.5 border-b border-edge px-1 pb-1 text-[11px] text-ink-muted sm:gap-2">
        <span className="min-w-0 flex-1">{t('system.name')}</span>
        {column('cpu', 'CPU', 'w-11')}
        {column('memMb', t('system.memory'), 'w-14')}
        {gpu && column('gpuMemMb', 'GPU', 'w-14')}
      </div>
      {shown.groups.length + shown.others.length === 0
        ? <p className="py-4 text-center text-[11px] text-ink-muted">{t('system.noMatchingProcesses')}</p>
        : <ul className="pt-1">
          {shown.groups.map(group => {
            const { label, detail, Glyph } = groupName(group.mew)
            const share = all.mew[sort] > 0 ? group[sort] / all.mew[sort] * 100 : 0
            return <Disclosure key={group.mew.id} open={isOpen(group.mew.id)} onToggle={() => toggle(group.mew.id)} title={group.mew.workspace} summary={<>
              <span className="flex h-4 w-4 shrink-0 items-center justify-center text-ink-secondary"><Glyph width={15} height={15} aria-hidden="true" /></span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-1.5">
                  <span className="max-w-full shrink-0 truncate font-medium text-ink">{label}</span>
                  {detail && <span className="min-w-0 truncate text-ink-secondary">{detail}</span>}
                </span>
                <span className="mt-1 flex items-center gap-2">
                  <span aria-hidden="true" className="h-1 min-w-4 flex-1 overflow-hidden rounded-full bg-ink/10"><span className="block h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${share}%` }} /></span>
                  <span className="w-20 shrink-0 text-[11px] leading-none tabular-nums text-ink-secondary">{t('system.shareOfMew', { value: `${share.toFixed(0)}%` })}</span>
                </span>
              </span>
              <Measurements row={group} gpu={gpu} />
            </>}>
              <ProcessRows rows={group.processes} gpu={gpu} onPick={onPick} />
            </Disclosure>
          })}
          {shown.others.length > 0 && <Disclosure open={othersOpen} onToggle={() => toggle('others')} summary={<>
            <span className="min-w-0 flex-1 truncate font-medium text-ink">{t(attributed ? 'system.otherProcesses' : 'system.processes')}</span>
            <span className="shrink-0 tabular-nums text-ink-secondary">{shown.others.length}</span>
          </>}>
            <div className="max-h-60 overflow-y-auto rounded border border-edge bg-surface"><ProcessRows rows={shown.others} gpu={gpu} onPick={onPick} /></div>
          </Disclosure>}
        </ul>}
    </div>
  </section>
}
