import type { ProcStat } from '../api/client'
import type { MewProcess } from '../../shared/mew-process'

export type SortKey = 'cpu' | 'memMb' | 'gpuMemMb'
export type Usage = Record<SortKey, number>
export interface ProcessGroup extends Usage { mew: MewProcess; processes: ProcStat[] }

const total = (rows: Usage[]): Usage => ({
  cpu: rows.reduce((sum, row) => sum + row.cpu, 0),
  memMb: rows.reduce((sum, row) => sum + row.memMb, 0),
  gpuMemMb: rows.reduce((sum, row) => sum + row.gpuMemMb, 0),
})

/** Splits processes into Mew's groups and everything else, each ordered by the chosen measurement. */
export function groupProcesses(processes: ProcStat[], sort: SortKey) {
  const byId = new Map<string, { mew: MewProcess; processes: ProcStat[] }>()
  const others: ProcStat[] = []
  for (const row of [...processes].sort((a, b) => b[sort] - a[sort])) {
    if (!row.mew) { others.push(row); continue }
    const group = byId.get(row.mew.id)
    if (group) group.processes.push(row)
    else byId.set(row.mew.id, { mew: row.mew, processes: [row] })
  }
  const groups: ProcessGroup[] = [...byId.values()].map(group => ({ ...group, ...total(group.processes) }))
  return { groups: groups.sort((a, b) => b[sort] - a[sort]), others, mew: total(groups) }
}

const baseName = (path = '') => path.split(/[\\/]/).pop() ?? ''

/** Node names its main thread "MainThread" and Linux cuts names at 15 characters; the command line says more. */
export function processLabel({ name, cmd }: Pick<ProcStat, 'name' | 'cmd'>): string {
  const [command, ...args] = cmd.split(' ')
  const executable = baseName(command)
  if (/^node(\.exe)?$/i.test(executable)) {
    const script = args.find(arg => !/^--?[\w-]+=/.test(arg))
    return script && !script.startsWith('-') ? baseName(script) || executable : executable
  }
  return name.length === 15 && executable.startsWith(name) ? executable : name
}

export const formatMb = (value: number) => value >= 1024 ? `${(value / 1024).toFixed(1)} GB` : `${value.toFixed(0)} MB`
