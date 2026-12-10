export type CommandButtonResult = {
  runId?: string
  command: string
  state: 'running' | 'completed' | 'failed' | 'interrupted'
  exitCode: number | null
  error?: string
  previewTruncated?: boolean
  archived?: boolean
  text?: string
}

export type CommandButtonRun = {
  id: string
  startedAt: number
  state: Exclude<CommandButtonResult['state'], 'running'>
}

export type CommandButtonRunResult = {
  result: CommandButtonResult | null
  history?: CommandButtonRun[]
  running?: boolean
}
