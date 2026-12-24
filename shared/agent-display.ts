import type { HistoryPage, HistoryPosition, HistoryPreview, HistoryWorkPending } from './agent-history.ts'

export type ToolDiffSummary = { added: number; removed: number }

export type ToolDisplayMeta = {
  summary?: string
  path?: string
  line?: number
  endLine?: number
  query?: string
  command?: string
  diff?: ToolDiffSummary
  exitCode?: number
}

type DisplayEvent = { type: string; update?: { sessionUpdate: string } }
type DisplayMessage = DisplayEvent & {
  page?: HistoryPage<DisplayEvent> | null
  preview?: HistoryPreview<DisplayEvent> | null
  events?: DisplayEvent[]
  event?: DisplayEvent
  position?: HistoryPosition
}

const TOOL_FIELDS = new Set(['sessionUpdate', 'toolCallId', 'title', 'status', 'kind', 'display'])
const MAX_TITLE_LENGTH = 400
const MAX_SUMMARY_LENGTH = 140
const MAX_QUERY_LENGTH = 100
const MAX_PATH_LENGTH = 300
const MAX_COMMAND_LENGTH = 140
const MAX_RAW_INPUT_JSON = 512 * 1024
const MAX_PLAN_ENTRIES = 50
const MAX_PLAN_CONTENT = 200

const IGNORED_OUTPUT_SUMMARIES = new Set([
  'tool execution failed',
  'response received',
  'ok',
  'success',
  'done',
  'completed',
  'true',
  'false',
  'null',
  'undefined',
])

function singleLine(value: string, max: number): string {
  const collapsed = value.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= max) return collapsed
  return `${collapsed.slice(0, Math.max(1, max - 1)).trimEnd()}…`
}

function asPositiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

function asInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function parseRawInput(rawInput: unknown): Record<string, unknown> | null {
  const obj = asRecord(rawInput)
  if (obj) return obj
  if (typeof rawInput === 'string' && rawInput.length <= MAX_RAW_INPUT_JSON) {
    const trimmed = rawInput.trim()
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        return asRecord(JSON.parse(trimmed))
      } catch {
        return null
      }
    }
  }
  return null
}

function firstString(record: Record<string, unknown> | null, keys: readonly string[]): string | undefined {
  if (!record) return undefined
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

function unwrapShellCommand(raw: string): string {
  let command = raw.trim()
  // Strip common shell wrappers like "/bin/bash -lc '...'" or "/usr/bin/zsh -lc \"...\""
  const shellPrefix = command.match(/^(?:\/\S+\/)?(?:ba|z|da|k|fi|a)?sh\s+-(?:l?c|c)\s+([\s\S]+)$/)
  if (shellPrefix) {
    const inner = shellPrefix[1].trim()
    if ((inner.startsWith('"') && inner.endsWith('"')) || (inner.startsWith("'") && inner.endsWith("'"))) {
      command = inner.slice(1, -1)
    } else {
      command = inner
    }
  }
  const lines = command.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (lines.length === 0) return ''
  const meaningful = lines.find(line => !line.startsWith('#') && !/^echo\s+["']?===/.test(line)) ?? lines[0]
  return singleLine(meaningful, MAX_COMMAND_LENGTH)
}

function countDiffLines(oldText: string, newText: string): ToolDiffSummary {
  const oldLines = oldText ? oldText.split(/\r?\n/) : []
  const newLines = newText ? newText.split(/\r?\n/) : []
  let start = 0
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start++
  let oldEnd = oldLines.length - 1
  let newEnd = newLines.length - 1
  while (oldEnd >= start && newEnd >= start && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd--
    newEnd--
  }
  const oldMid = oldLines.slice(start, oldEnd + 1)
  const newMid = newLines.slice(start, newEnd + 1)
  if (oldMid.length === 0 || newMid.length === 0) {
    return { added: newMid.length, removed: oldMid.length }
  }
  if (oldMid.length * newMid.length <= 20_000) {
    let prev = new Uint32Array(newMid.length + 1)
    let curr = new Uint32Array(newMid.length + 1)
    for (let i = 0; i < oldMid.length; i++) {
      const line = oldMid[i]
      for (let j = 0; j < newMid.length; j++) {
        curr[j + 1] = line === newMid[j] ? prev[j] + 1 : Math.max(prev[j + 1], curr[j])
      }
      const next = prev
      prev = curr
      curr = next
      curr.fill(0)
    }
    const common = prev[newMid.length]
    return { added: newMid.length - common, removed: oldMid.length - common }
  }
  const counts = new Map<string, number>()
  for (const line of oldMid) counts.set(line, (counts.get(line) ?? 0) + 1)
  let shared = 0
  for (const line of newMid) {
    const remaining = counts.get(line) ?? 0
    if (remaining > 0) {
      shared++
      counts.set(line, remaining - 1)
    }
  }
  return { added: newMid.length - shared, removed: oldMid.length - shared }
}

function extractDiffSummary(content: unknown): { diff?: ToolDiffSummary; path?: string } {
  if (!Array.isArray(content)) return {}
  let added = 0
  let removed = 0
  let path: string | undefined
  for (const item of content) {
    const entry = asRecord(item)
    if (!entry || entry.type !== 'diff') continue
    if (!path && typeof entry.path === 'string' && entry.path.trim()) path = entry.path.trim()
    const oldText = typeof entry.oldText === 'string' ? entry.oldText : ''
    const newText = typeof entry.newText === 'string' ? entry.newText : ''
    if (oldText || newText) {
      const counts = countDiffLines(oldText, newText)
      added += counts.added
      removed += counts.removed
    }
  }
  return {
    ...(added > 0 || removed > 0 ? { diff: { added, removed } } : {}),
    ...(path ? { path } : {}),
  }
}

function extractOutputSummary(rawOutput: unknown): string | undefined {
  if (typeof rawOutput !== 'string') return undefined
  const trimmed = rawOutput.trim()
  if (!trimmed || trimmed.length > MAX_SUMMARY_LENGTH || trimmed.includes('\n')) return undefined
  if (IGNORED_OUTPUT_SUMMARIES.has(trimmed.toLowerCase())) return undefined
  if (/^[{[<]/.test(trimmed)) return undefined
  return singleLine(trimmed, MAX_SUMMARY_LENGTH)
}

/** Extract bounded, display-only metadata from a raw ACP tool_call or tool_call_update payload. */
export function extractToolDisplay(source: Record<string, unknown>): ToolDisplayMeta | undefined {
  const existing = asRecord(source.display)
  if (existing && Object.keys(source).every(key => TOOL_FIELDS.has(key))) {
    return existing as ToolDisplayMeta
  }
  const input = parseRawInput(source.rawInput)
  const output = asRecord(source.rawOutput)
  const meta = asRecord(source._meta)
  const terminalExit = asRecord(meta?.terminal_exit)
  const kind = typeof source.kind === 'string' ? source.kind : undefined
  const title = typeof source.title === 'string' ? source.title : undefined

  const locations = Array.isArray(source.locations) ? source.locations : []
  const firstLocation = asRecord(locations[0])
  const diffInfo = extractDiffSummary(source.content)

  const rawPath = (typeof firstLocation?.path === 'string' && firstLocation.path.trim())
    || diffInfo.path
    || firstString(input, [
      'AbsolutePath', 'absolute_path', 'TargetFile', 'target_file',
      'file_path', 'filePath', 'SearchDirectory', 'search_directory',
      'directory_path', 'SearchPath', 'search_path', 'DirectoryPath', 'path',
    ])
  const path = rawPath ? rawPath.slice(0, MAX_PATH_LENGTH) : undefined

  const line = asPositiveInt(firstLocation?.line)
    ?? asPositiveInt(input?.StartLine)
    ?? asPositiveInt(input?.start_line)
    ?? asPositiveInt(input?.line)
  const endLine = asPositiveInt(input?.EndLine) ?? asPositiveInt(input?.end_line)

  const rawSummary = firstString(input, ['toolSummary', 'toolAction', 'Description', 'description'])
    ?? extractOutputSummary(source.rawOutput)
  const summary = rawSummary ? singleLine(rawSummary, MAX_SUMMARY_LENGTH) : undefined

  const rawQuery = firstString(input, ['Query', 'query', 'Pattern', 'pattern', 'Url', 'url', 'glob', 'regex'])
  const query = rawQuery && rawQuery !== '*' ? singleLine(rawQuery, MAX_QUERY_LENGTH) : undefined

  const rawCommand = firstString(input, ['CommandLine', 'command_line', 'command'])
    ?? (typeof output?.commandLine === 'string' && output.commandLine.trim() ? output.commandLine : undefined)
    ?? (kind === 'execute' && title ? title : undefined)
  const command = rawCommand ? unwrapShellCommand(rawCommand) : undefined

  const exitCode = asInteger(output?.exitCode)
    ?? asInteger(output?.exit_code)
    ?? asInteger(terminalExit?.exit_code)

  const display: ToolDisplayMeta = {}
  if (summary && summary !== title) display.summary = summary
  if (path) display.path = path
  if (line != null) display.line = line
  if (endLine != null && (line == null || endLine >= line)) display.endLine = endLine
  if (query) display.query = query
  if (command && (kind === 'execute' || !path)) display.command = command
  if (diffInfo.diff) display.diff = diffInfo.diff
  if (exitCode != null) display.exitCode = exitCode

  return Object.keys(display).length > 0 ? display : undefined
}

/** Codex ACP uses this reserved ID for asynchronous MCP startup diagnostics. */
export function isMcpStartupEvent(event: DisplayEvent): boolean {
  if (event.type !== 'update' || !event.update
    || !['tool_call', 'tool_call_update'].includes(event.update.sessionUpdate)) return false
  const id = (event.update as Record<string, unknown>).toolCallId
  return typeof id === 'string' && id.startsWith('mcp_startup.')
}

/** ACP adapters title MCP calls differently; only an exact name of Mew's own tool matches. */
export function isSessionTitleTool(title: unknown): boolean {
  return typeof title === 'string' && /^(?:mcp__mew-edit__|mcp\.mew-edit\.|mew-edit(?:: |[./]))set_session_title$/.test(title)
}

/** Session naming runs on every reply and is shown as the session's title, not as work. */
export function isSessionTitleEvent(event: DisplayEvent): boolean {
  return event.type === 'update' && event.update?.sessionUpdate === 'tool_call'
    && isSessionTitleTool((event.update as Record<string, unknown>).title)
}

export function isHistoryWorkEvent(event: DisplayEvent): boolean {
  return event.type === 'update' && !!event.update
    && ['agent_thought_chunk', 'tool_call', 'plan'].includes(event.update.sessionUpdate)
    && !isMcpStartupEvent(event) && !isSessionTitleEvent(event)
}

/** Defer historical work only; visible replies, approvals and sequence positions remain intact. */
export function compactHistoryWork<T extends DisplayEvent>(events: readonly (T | HistoryWorkPending)[]): (T | HistoryWorkPending)[] {
  const compacted: (T | HistoryWorkPending)[] = []
  for (const event of events) {
    if (event.type === 'work_pending' && 'count' in event || isHistoryWorkEvent(event)) {
      const count = event.type === 'work_pending' && 'count' in event ? event.count : 1
      const last = compacted.at(-1)
      if (last?.type === 'work_pending' && 'count' in last) compacted[compacted.length - 1] = { type: 'work_pending', count: last.count + count }
      else compacted.push({ type: 'work_pending', count })
    } else compacted.push(agentDisplayEvent(event))
  }
  return compacted
}

function projectPlanEvent<T extends DisplayEvent>(event: T): T {
  const source = event.update as Record<string, unknown>
  if (!Array.isArray(source.entries)) return event
  const entries = source.entries
  const needsTrim = Object.keys(source).some(key => key !== 'sessionUpdate' && key !== 'entries')
    || entries.length > MAX_PLAN_ENTRIES
    || entries.some(entry => {
      const rec = asRecord(entry)
      return !rec || typeof rec.content !== 'string' || rec.content.length > MAX_PLAN_CONTENT
        || Object.keys(rec).some(k => k !== 'content' && k !== 'status' && k !== 'priority')
    })
  if (!needsTrim) return event
  const projectedEntries = entries.slice(0, MAX_PLAN_ENTRIES).flatMap(entry => {
    const rec = asRecord(entry)
    if (!rec || typeof rec.content !== 'string') return []
    const status = rec.status === 'completed' || rec.status === 'in_progress' || rec.status === 'pending'
      ? rec.status : 'pending'
    return [{
      content: singleLine(rec.content, MAX_PLAN_CONTENT),
      status,
      ...(typeof rec.priority === 'string' ? { priority: rec.priority } : {}),
    }]
  })
  return { ...event, update: { sessionUpdate: 'plan', entries: projectedEntries } }
}

/** Bound oversized tool titles (e.g. raw multi-line shell scripts) without mutating normal titles. */
export function normalizeToolTitle(title: string): string {
  return title.length > MAX_TITLE_LENGTH ? singleLine(title, MAX_TITLE_LENGTH) : title
}

/** Keep storage and ACP records intact; the conversation UI reads tool identity, state and compact display metadata. */
export function agentDisplayEvent<T extends DisplayEvent>(event: T): T {
  if (!event || typeof event !== 'object' || event.type !== 'update' || !event.update || typeof event.update !== 'object') return event
  try {
    if (event.update.sessionUpdate === 'plan') return projectPlanEvent(event)
    if (!['tool_call', 'tool_call_update'].includes(event.update.sessionUpdate)) return event
    const source = event.update as Record<string, unknown>
    const oversizedTitle = typeof source.title === 'string' && source.title.length > MAX_TITLE_LENGTH
    if (Object.keys(source).every(key => TOOL_FIELDS.has(key)) && !oversizedTitle) return event
    const update = Object.fromEntries(Object.entries(source).filter(([key]) => TOOL_FIELDS.has(key)))
    if (oversizedTitle && typeof source.title === 'string') {
      update.title = normalizeToolTitle(source.title)
    }
    const display = extractToolDisplay(source)
    if (display) update.display = display
    return { ...event, update }
  } catch {
    return event
  }
}

/** Apply the same display contract to paged, preview, live and legacy WS messages. */
export function agentDisplayMessage<T extends DisplayMessage>(message: T): T {
  if ((message.type === 'history' || message.type === 'history_target') && message.page) return {
    ...message, page: { ...message.page, events: message.page.events.map(agentDisplayEvent), controls: message.page.controls.map(agentDisplayEvent) },
  }
  if ((message.type === 'history_preview' || message.type === 'session_preview') && message.preview) return {
    ...message, preview: { ...message.preview, events: message.preview.events.map(agentDisplayEvent) },
  }
  if (message.type === 'replay' && message.events) return { ...message, events: message.events.map(agentDisplayEvent) }
  if ((message.type === 'history_event' || message.type === 'event') && message.event) return { ...message, event: agentDisplayEvent(message.event) }
  return agentDisplayEvent(message)
}
