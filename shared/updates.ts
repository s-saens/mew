export interface UpdateItem {
  id: string
  label: string
  category: 'dependency' | 'agent' | 'system'
  lane?: string
  current: string | null
  latest: string | null
  available: boolean
  canUpdate: boolean
  error: string | null
  session?: string | null
}
export interface UpdateProcessConfirmation {
  code: 'runtime_processes_running'
  error: string
  confirmation: string
  processes: { pid: number; label: string }[]
}

export interface UpdateJob {
  running: boolean
  items: { id: string; state: 'queued' | 'running' | 'succeeded' | 'failed'; error: string | null; session?: string | null }[]
}
export interface UpdatesStatus { items: UpdateItem[]; checkedAt: number; job: UpdateJob }

export function batchUpdateIds(items: UpdateItem[]): string[] {
  return items.filter(item => item.canUpdate && (item.category === 'system' || item.category === 'agent')).map(item => item.id)
}

export function isUpdateItemBusy(status: UpdatesStatus | null | undefined, item: Pick<UpdateItem, 'id' | 'lane'>): boolean {
  if (!status?.job.running) return false
  const lane = item.lane ?? status.items.find(row => row.id === item.id)?.lane
  return status.job.items.some(entry => {
    if (entry.state !== 'queued' && entry.state !== 'running') return false
    if (entry.id === item.id) return true
    if (!lane) return false
    return status.items.find(row => row.id === entry.id)?.lane === lane
  })
}
