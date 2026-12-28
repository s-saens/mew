// SQLite contains Mew's display transcript; ACP remains the runtime context authority.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { DATA_DIR, readJsonFile } from './dataDir.ts'
import { transcriptKey } from './agent-transcript-key.ts'
import type { AgentEvent } from './agentAcp.ts'
import { isMcpStartupEvent } from '../shared/agent-display.ts'
import { restoreUserPrompt } from '../shared/agent-user-message.ts'
import { stripMewContext } from './project-context-text.ts'
import { isHarnessNotice } from './agentSessionList.ts'
import { mergeSessionSearchResults, type SessionSearchResult } from '../shared/agent-session-search.ts'
import {
  initializeAgentSessionSearch, queryAgentSessionSearch, readAgentSessionSearchState,
  removeAgentSessionSearch, updateAgentSessionSearch, type SessionSearchSource, type SessionSearchText,
} from './agent-transcript-search.ts'

const TRANSCRIPT_DIR = path.join(DATA_DIR, 'agent-transcripts')
let database: DatabaseSync | null = null
const statements = new Map<string, StatementSync>()
const written = new WeakMap<AgentEvent[], { key: string; count: number; revision: string }>()

export { transcriptKey }

function db(): DatabaseSync {
  if (database) return database
  fs.mkdirSync(TRANSCRIPT_DIR, { recursive: true, mode: 0o700 })
  const file = path.join(TRANSCRIPT_DIR, 'transcripts.sqlite')
  const opened = new DatabaseSync(file)
  try {
    fs.chmodSync(file, 0o600)
    const version = Number(opened.prepare('PRAGMA user_version').get()?.user_version ?? 0)
    if (version > 1) throw new Error('지원하지 않는 전사 DB 버전')
    opened.exec(`PRAGMA busy_timeout=1000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS sessions (
        key TEXT PRIMARY KEY, runtime TEXT NOT NULL, cwd TEXT NOT NULL, session_id TEXT NOT NULL,
        revision TEXT NOT NULL, count INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events (
        session_key TEXT NOT NULL, seq INTEGER NOT NULL, payload TEXT NOT NULL,
        PRIMARY KEY (session_key, seq)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS session_continuations (
        source_key TEXT NOT NULL, target_key TEXT NOT NULL,
        PRIMARY KEY (source_key, target_key)
      );
      CREATE INDEX IF NOT EXISTS session_continuations_source ON session_continuations(source_key);
      CREATE INDEX IF NOT EXISTS session_continuations_target ON session_continuations(target_key);
      CREATE TABLE IF NOT EXISTS session_continuation_migrations (name TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS deleted_sessions (
        key TEXT PRIMARY KEY, runtime TEXT NOT NULL, cwd TEXT NOT NULL, session_id TEXT NOT NULL, deleted_at INTEGER NOT NULL
      );
      PRAGMA user_version=1;`)
    initializeAgentSessionSearch(opened)
    backfillLegacyContinuations(opened)
    database = opened
    return opened
  } catch (error) { opened.close(); throw error }
}

const LEGACY_CONTINUATION_MIGRATION = 'legacy-carried-v1'

function sessionRootIdentity(store: DatabaseSync, key: string): { rootId: string; carried: boolean } | null {
  const rows = store.prepare('SELECT seq, payload FROM events WHERE session_key=? AND seq<32 ORDER BY seq').all(key) as Array<{ seq: number; payload: string }>
  let firstUserText: string | null = null
  let firstTurnStart: { startedAt: number; carried: boolean } | null = null
  for (const row of rows) {
    let event: Record<string, unknown>
    try { event = JSON.parse(row.payload) as Record<string, unknown> } catch { continue }
    if (!event || typeof event !== 'object') continue
    const carried = event.carried === true
    if (typeof event.bubbleId === 'string' && event.bubbleId) {
      return { rootId: `bubble:${event.bubbleId}`, carried }
    }
    if (firstUserText === null && event.type === 'update' && event.update && typeof event.update === 'object') {
      const update = event.update as { sessionUpdate?: unknown; content?: { type?: unknown; text?: unknown } }
      if (update.sessionUpdate === 'user_message_chunk' && update.content?.type === 'text' && typeof update.content.text === 'string') {
        firstUserText = update.content.text.slice(0, 128)
      }
    }
    if (firstTurnStart === null && event.type === 'turn_start' && typeof event.startedAt === 'number' && Number.isFinite(event.startedAt)) {
      firstTurnStart = { startedAt: event.startedAt, carried }
    }
  }
  if (firstTurnStart && firstUserText !== null) {
    return { rootId: `start:${firstTurnStart.startedAt}:${firstUserText}`, carried: firstTurnStart.carried }
  }
  return null
}

/** One-time backfill for pre-migration runtime switches that already carried events without a link row. */
function backfillLegacyContinuations(store: DatabaseSync): void {
  if (store.prepare('SELECT 1 FROM session_continuation_migrations WHERE name=?').get(LEGACY_CONTINUATION_MIGRATION)) return
  store.exec('BEGIN IMMEDIATE')
  try {
    if (store.prepare('SELECT 1 FROM session_continuation_migrations WHERE name=?').get(LEGACY_CONTINUATION_MIGRATION)) {
      store.exec('COMMIT')
      return
    }
    const carriedCwds = new Set(
      (store.prepare(`SELECT DISTINCT s.cwd FROM sessions s
        JOIN events e ON e.session_key=s.key AND e.seq=0
        WHERE json_valid(e.payload) AND json_extract(e.payload,'$.carried')=1`).all() as Array<{ cwd: string }>)
        .map(row => row.cwd.toLocaleLowerCase()),
    )
    if (carriedCwds.size > 0) {
      const sessions = store.prepare('SELECT key, cwd, count, updated_at FROM sessions').all() as Array<{
        key: string; cwd: string; count: number; updated_at: number
      }>
      const groups = new Map<string, Array<{ key: string; count: number; updatedAt: number; carried: boolean }>>()
      for (const session of sessions) {
        const normalizedCwd = session.cwd.toLocaleLowerCase()
        if (!carriedCwds.has(normalizedCwd)) continue
        const identity = sessionRootIdentity(store, session.key)
        if (!identity) continue
        const groupKey = `${normalizedCwd}\0${identity.rootId}`
        let group = groups.get(groupKey)
        if (!group) { group = []; groups.set(groupKey, group) }
        group.push({ key: session.key, count: session.count, updatedAt: session.updated_at, carried: identity.carried })
      }
      const insert = store.prepare('INSERT OR IGNORE INTO session_continuations(source_key,target_key) VALUES(?,?)')
      for (const group of groups.values()) {
        if (group.length < 2 || !group.some(item => item.carried)) continue
        group.sort((left, right) =>
          left.updatedAt - right.updatedAt
          || Number(left.carried) - Number(right.carried)
          || left.count - right.count
          || left.key.localeCompare(right.key))
        for (let i = 0; i < group.length - 1; i++) {
          const successor = group.slice(i + 1).find(item => item.carried)
          if (successor && successor.key !== group[i].key) insert.run(group[i].key, successor.key)
        }
      }
    }
    store.prepare('INSERT OR IGNORE INTO session_continuation_migrations(name) VALUES(?)').run(LEGACY_CONTINUATION_MIGRATION)
    store.exec('COMMIT')
  } catch (error) { store.exec('ROLLBACK'); throw error }
}

export function closeTranscriptDatabase(): void { statements.clear(); database?.close(); database = null }

function prepare(store: DatabaseSync, sql: string): StatementSync {
  let statement = statements.get(sql)
  if (!statement) { statement = store.prepare(sql); statements.set(sql, statement) }
  return statement
}

/** Same append-only array: serialize/insert only its new tail. A restored array replaces atomically. */
/** How many leading events of this buffer the database holds; appends never rewrite them. */
export const persistedTranscriptCount = (events: AgentEvent[]): number => written.get(events)?.count ?? 0

export function writeAgentTranscript(
  runtime: string,
  cwd: string,
  sessionId: string,
  events: AgentEvent[],
  onlyIfMissing = false,
  continuedFromKey?: string | null,
): boolean {
  if (!sessionId) return false
  try {
    const store = db(), key = transcriptKey(runtime, cwd, sessionId)
    const previous = written.get(events)
    store.exec('BEGIN IMMEDIATE')
    let count = 0, revision = crypto.randomUUID() as string
    try {
      const current = prepare(store, 'SELECT count, revision, updated_at FROM sessions WHERE key=?').get(key)
      if (onlyIfMissing && current) { store.exec('COMMIT'); return true }
      if (previous?.key === key && current && (current.revision !== previous.revision || current.count !== previous.count)) {
        throw new Error('다른 writer가 변경한 전사를 오래된 버퍼로 덮어쓸 수 없습니다')
      }
      if (previous?.key === key && previous.count <= events.length
        && current?.revision === previous.revision && current?.count === previous.count) {
        count = previous.count
        revision = previous.revision
        if (count === events.length) {
          if (continuedFromKey && continuedFromKey !== key) {
            prepare(store, 'INSERT OR IGNORE INTO session_continuations(source_key,target_key) VALUES(?,?)').run(continuedFromKey, key)
          }
          store.exec('COMMIT')
          return true
        }
      } else {
        prepare(store, 'DELETE FROM events WHERE session_key=?').run(key)
      }
      const insert = prepare(store, 'INSERT INTO events(session_key,seq,payload) VALUES(?,?,?)')
      for (let i = count; i < events.length; i++) insert.run(key, i, JSON.stringify(events[i]))
      const updatedAt = !current || (count > 0 && hasChatMessage(events, count))
        ? Date.now()
        : Number(current.updated_at)
      prepare(store, `INSERT INTO sessions VALUES(?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET
        revision=excluded.revision, count=excluded.count, updated_at=excluded.updated_at`)
        .run(key, runtime, cwd, sessionId, revision, events.length, updatedAt)
      if (continuedFromKey && continuedFromKey !== key) {
        prepare(store, 'INSERT OR IGNORE INTO session_continuations(source_key,target_key) VALUES(?,?)').run(continuedFromKey, key)
      }
      prepare(store, 'DELETE FROM deleted_sessions WHERE key=?').run(key)
      const indexed = readAgentSessionSearchState(store, key)
      const searchStart = indexed?.revision === revision && indexed.count <= events.length ? indexed.count : 0
      updateAgentSessionSearch(store, { key, runtime, cwd, sessionId, revision, count: events.length, updatedAt },
        searchText(events, searchStart), searchStart)
      store.exec('COMMIT')
      written.set(events, { key, count: events.length, revision })
      return true
    } catch (error) { store.exec('ROLLBACK'); throw error }
  } catch (error) {
    console.error('[mew:agent] 전사 저장 실패:', error)
    return false
  }
}

function hasChatMessage(events: AgentEvent[], start: number): boolean {
  for (let i = start; i < events.length; i++) {
    const event = events[i]
    if (event.type === 'update' && (event.update.sessionUpdate === 'user_message_chunk' || event.update.sessionUpdate === 'agent_message_chunk')) {
      return true
    }
  }
  return false
}

function* searchText(events: AgentEvent[], start: number): Iterable<SessionSearchText> {
  for (let i = start; i < events.length; i++) {
    const event = events[i]
    if (event.type === 'turn_end') { yield { role: null }; continue }
    if (event.type !== 'update') continue
    const update = event.update
    if (update.sessionUpdate !== 'user_message_chunk' && update.sessionUpdate !== 'agent_message_chunk' || update.content.type !== 'text') continue
    yield {
      role: update.sessionUpdate === 'user_message_chunk' ? 'user' : 'assistant',
      text: update.content.text,
      ...('messageId' in update && typeof update.messageId === 'string' ? { messageId: update.messageId } : {}),
    }
  }
}

type SearchSourceRow = {
  key: string; runtime: string; cwd: string; session_id: string; revision: string; count: number; updated_at: number
}

/** Existing or older supervisors' transcripts are projected once per changed revision/count. */
function backfillTranscriptSearch(store: DatabaseSync, runtime: string, cwd: string): void {
  const sources = prepare(store, `SELECT s.key,s.runtime,s.cwd,s.session_id,s.revision,s.count,s.updated_at
    FROM sessions s LEFT JOIN history_search_sessions h ON h.key=s.key
    WHERE s.runtime=? AND (h.key IS NULL OR h.revision<>s.revision OR h.count<>s.count)`).all(runtime) as SearchSourceRow[]
  for (const source of sources) {
    if (source.cwd.toLocaleLowerCase() !== cwd.toLocaleLowerCase()) continue
    store.exec('BEGIN IMMEDIATE')
    try {
      const current = prepare(store, 'SELECT * FROM sessions WHERE key=?').get(source.key) as SearchSourceRow | undefined
      if (current) {
        const indexed = readAgentSessionSearchState(store, current.key)
        const start = indexed?.revision === current.revision && indexed.count <= current.count ? indexed.count : 0
        const rows = prepare(store, `SELECT
          CASE WHEN json_valid(payload) THEN json_extract(payload,'$.type') END AS type,
          CASE WHEN json_valid(payload) AND json_extract(payload,'$.type')='update'
            AND json_extract(payload,'$.update.sessionUpdate') IN ('user_message_chunk','agent_message_chunk')
            AND json_extract(payload,'$.update.content.type')='text'
          THEN json_extract(payload,'$.update.sessionUpdate','$.update.content.text','$.update.messageId') END AS message
          FROM events WHERE session_key=? AND seq>=? ORDER BY seq`).iterate(current.key, start)
        const records = function* (): Iterable<SessionSearchText> {
          for (const row of rows) {
            if (row.type === 'turn_end') { yield { role: null }; continue }
            if (typeof row.message !== 'string') continue
            const [role, text, messageId] = JSON.parse(row.message) as [string, unknown, unknown]
            if (typeof text !== 'string') continue
            yield { role: role === 'user_message_chunk' ? 'user' : 'assistant', text,
              ...(typeof messageId === 'string' ? { messageId } : {}) }
          }
        }
        const input: SessionSearchSource = { key: current.key, runtime: current.runtime, cwd: current.cwd,
          sessionId: current.session_id, revision: current.revision, count: current.count, updatedAt: current.updated_at }
        updateAgentSessionSearch(store, input, records(), start)
      }
      store.exec('COMMIT')
    } catch (error) { store.exec('ROLLBACK'); throw error }
  }
}

/** Session IDs for a runtime/cwd whose conversation was continued into a later session in the same project. */
export function supersededAgentSessionIds(runtime: string, cwd: string): Set<string> {
  const store = db()
  const normalizedCwd = cwd.toLocaleLowerCase()
  const rows = prepare(store, `SELECT s.session_id, s.cwd
    FROM sessions s
    WHERE s.runtime=?
      AND EXISTS (
        SELECT 1 FROM session_continuations c
        JOIN sessions t ON t.key=c.target_key
        LEFT JOIN history_search_sessions th ON th.key=t.key
        WHERE c.source_key=s.key
          AND (th.key IS NULL OR th.title IS NOT NULL)
      )`).all(runtime) as Array<{ session_id: string; cwd: string }>
  const ids = new Set<string>()
  for (const row of rows) {
    if (row.cwd.toLocaleLowerCase() === normalizedCwd) ids.add(row.session_id)
  }
  return ids
}

/** Session keys deleted by the user from Mew history for a given project. */
export function deletedAgentSessionKeys(cwd: string): Set<string> {
  const store = db()
  const normalizedCwd = cwd.toLocaleLowerCase()
  const rows = prepare(store, 'SELECT runtime, session_id, cwd FROM deleted_sessions').all() as Array<{
    runtime: string; session_id: string; cwd: string
  }>
  const keys = new Set<string>()
  for (const row of rows) {
    if (row.cwd.toLocaleLowerCase() === normalizedCwd) keys.add(JSON.stringify([row.runtime, row.session_id]))
  }
  return keys
}

/** Delete a session's Mew transcript and search index, and hide it from provider history lists. */
export function deleteAgentHistorySession(runtime: string, cwd: string, sessionId: string): boolean {
  if (!sessionId) return false
  const store = db()
  const key = transcriptKey(runtime, cwd, sessionId)
  const normalizedCwd = cwd.toLocaleLowerCase()
  store.exec('BEGIN IMMEDIATE')
  try {
    const matching = prepare(store, 'SELECT key, runtime, cwd, session_id FROM sessions WHERE runtime=? AND session_id=?').all(runtime, sessionId) as Array<{
      key: string; runtime: string; cwd: string; session_id: string
    }>
    const keys = new Set<string>([key])
    for (const row of matching) {
      if (row.cwd.toLocaleLowerCase() === normalizedCwd) keys.add(row.key)
    }
    for (const targetKey of keys) {
      prepare(store, 'DELETE FROM events WHERE session_key=?').run(targetKey)
      removeAgentSessionSearch(store, targetKey)
      prepare(store, 'DELETE FROM session_continuations WHERE source_key=? OR target_key=?').run(targetKey, targetKey)
      prepare(store, 'DELETE FROM sessions WHERE key=?').run(targetKey)
      prepare(store, 'INSERT OR REPLACE INTO deleted_sessions(key, runtime, cwd, session_id, deleted_at) VALUES(?,?,?,?,?)')
        .run(targetKey, runtime, cwd, sessionId, Date.now())
    }
    store.exec('COMMIT')
    for (const targetKey of keys) {
      try { fs.unlinkSync(path.join(TRANSCRIPT_DIR, `${targetKey}.json`)) } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('[mew:agent] 이전 전사 파일 삭제 실패:', error)
      }
    }
    return true
  } catch (error) {
    store.exec('ROLLBACK')
    throw error
  }
}

/** Mew transcripts from every runtime in the project; each result names the runtime that owns it. */
export function searchAgentTranscripts(cwd: string, query: string): SessionSearchResult[] {
  const store = db()
  const deleted = deletedAgentSessionKeys(cwd)
  if (!query.trim()) {
    const rows = prepare(store, `SELECT s.runtime,s.session_id,s.cwd,s.updated_at,h.title
      FROM sessions s LEFT JOIN history_search_sessions h ON h.key=s.key
      -- Indexed sessions without a user message were never sent to the runtime and cannot be loaded.
      WHERE (h.key IS NULL OR h.title IS NOT NULL)
        AND NOT EXISTS (
          SELECT 1 FROM session_continuations c
          JOIN sessions t ON t.key=c.target_key
          LEFT JOIN history_search_sessions th ON th.key=t.key
          WHERE c.source_key=s.key
            AND (th.key IS NULL OR th.title IS NOT NULL)
        )
      ORDER BY s.updated_at DESC`).iterate()
    const recent: SessionSearchResult[] = []
    for (const row of rows) {
      if (String(row.cwd).toLocaleLowerCase() !== cwd.toLocaleLowerCase()) continue
      if (deleted.has(JSON.stringify([String(row.runtime), String(row.session_id)]))) continue
      recent.push({ sessionId: String(row.session_id), cwd, runtime: String(row.runtime),
        title: typeof row.title === 'string' ? row.title : null,
        updatedAt: new Date(Number(row.updated_at)).toISOString() })
      if (recent.length === 50) break
    }
    return recent
  }
  const runtimes = prepare(store, 'SELECT DISTINCT runtime FROM sessions').all().map(row => String(row.runtime))
  return mergeSessionSearchResults(runtimes.flatMap(runtime => {
    backfillTranscriptSearch(store, runtime, cwd)
    return queryAgentSessionSearch(store, runtime, cwd, query, true)
      .filter(result => !deleted.has(JSON.stringify([runtime, result.sessionId])))
      .map(result => ({ ...result, runtime }))
  }), query)
}

function importLegacy(runtime: string, cwd: string, sessionId: string): void {
  const key = transcriptKey(runtime, cwd, sessionId)
  if (prepare(db(), 'SELECT key FROM sessions WHERE key=?').get(key)) return
  const value = readJsonFile<unknown>(path.join(TRANSCRIPT_DIR, `${key}.json`))
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const stored = value as { version?: number; runtime?: string; cwd?: string; sessionId?: string; events?: AgentEvent[] }
  // v1 was truncated. Never promote it to a complete transcript.
  if (stored.version !== 2 || stored.runtime !== runtime || stored.cwd !== cwd || stored.sessionId !== sessionId
    || !Array.isArray(stored.events) || !stored.events.every(event => event && typeof event.type === 'string')) return
  if (!writeAgentTranscript(runtime, cwd, sessionId, stored.events, true)) throw new Error('기존 전사 이전 실패')
}

export function readAgentTranscript(runtime: string, cwd: string, sessionId: string): AgentEvent[] | null {
  try {
    importLegacy(runtime, cwd, sessionId)
    const session = prepare(db(), 'SELECT updated_at FROM sessions WHERE key=?').get(transcriptKey(runtime, cwd, sessionId))
    if (!session) return null
    return endCutOffTurn(readAgentTranscriptRange(runtime, cwd, sessionId, 0, Number.MAX_SAFE_INTEGER), Number(session.updated_at))
  } catch (error) {
    console.error('[mew:agent] 전사 읽기 실패:', error)
    return null
  }
}

/** A finished turn saves its end at once, so a start without an end was cut off with its supervisor. */
function endCutOffTurn(events: AgentEvent[], updatedAt: number): AgentEvent[] {
  const last = events.findLast(event => event.type === 'turn_start' || event.type === 'turn_end')
  if (last?.type !== 'turn_start') return events
  // The session time moves only with chat messages, which a turn started by the runtime may not have yet.
  const endedAt = Math.max(last.startedAt, updatedAt)
  return [...events, { type: 'turn_end', stopReason: 'cancelled', durationMs: endedAt - last.startedAt, endedAt }]
}

/** Indexed half-open range, without parsing the rest of the conversation. */
export function readAgentTranscriptRange(runtime: string, cwd: string, sessionId: string, start: number, end: number): AgentEvent[] {
  return prepare(db(), 'SELECT payload FROM events WHERE session_key=? AND seq>=? AND seq<? ORDER BY seq')
    .all(transcriptKey(runtime, cwd, sessionId), start, end).map(row => JSON.parse(String(row.payload)) as AgentEvent)
    // 예전에 저장된 CLI 주입문(압축 요약 등)은 말풍선으로 되살리지 않는다.
    .filter(event => !(event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk'
      && event.update.content.type === 'text' && isHarnessNotice(event.update.content.text)))
}

function restoreSavedImagePrompt(event: AgentEvent): AgentEvent {
  if (event.type !== 'update' || event.update.sessionUpdate !== 'user_message_chunk') return event
  const content = event.update.content
  if (content.type !== 'text' || !content.text.includes('[@image](data:image/')) return event
  const prompt = restoreUserPrompt(content.text, stripMewContext)
  const text = prompt?.text ?? ''
  if (text === content.text) return event
  return {
    ...event, update: { ...event.update, content: { ...content, text } },
    ...(prompt?.reply ? { reply: prompt.reply } : {}),
  }
}

/** Old transcripts receive stable addresses when the authoritative history is restored. */
export function assignAgentBubbleIds(events: AgentEvent[]): AgentEvent[] {
  let lastUser = false, messageId: string | undefined, turnAddressed = false
  return events.map(event => {
    if (isMcpStartupEvent(event)) return event
    if (event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk') {
      const id = (event.update as { messageId?: string }).messageId
      const first = !lastUser || !!id && id !== messageId
      if (first) messageId = id
      lastUser = true
      turnAddressed = false
      return first && !event.bubbleId ? { ...event, bubbleId: crypto.randomUUID() } : event
    }
    if (event.type === 'turn_end') turnAddressed = false
    if (event.type === 'turn_start' || event.type === 'update' && event.update.sessionUpdate === 'agent_message_chunk') {
      lastUser = false
      const first = !turnAddressed
      turnAddressed = true
      return first && !event.bubbleId ? { ...event, bubbleId: crypto.randomUUID() } : event
    }
    if (event.type === 'turn_end' || event.type === 'work_pending' || event.type === 'permission' || event.type === 'error'
      || event.type === 'update' && (event.update.sessionUpdate === 'agent_thought_chunk' || event.update.sessionUpdate === 'tool_call')) lastUser = false
    return event
  })
}

/** ACP may replay whole messages while the saved transcript contains streaming chunks. */
function conversationTurns(events: AgentEvent[]): { events: AgentEvent[]; identity: string; userIdentity: string }[] {
  const turns: { events: AgentEvent[]; identity: string; userIdentity: string }[] = []
  let group: AgentEvent[] = [], messages: { role: string; content: unknown[] }[] = [], hasUser = false, replied = false
  let userMessageId: string | undefined
  const flush = () => {
    if (group.length) turns.push({
      events: group,
      identity: JSON.stringify(messages),
      userIdentity: JSON.stringify(messages.filter(message => message.role === 'user_message_chunk')),
    })
    group = []; messages = []; hasUser = false; replied = false; userMessageId = undefined
  }
  for (const event of events) {
    const update = event.type === 'update' ? event.update : null
    const user = update?.sessionUpdate === 'user_message_chunk'
    const messageId = user ? (update as { messageId?: string }).messageId : undefined
    if (user && hasUser && (replied || messageId && messageId !== userMessageId)) flush()
    group.push(event)
    if (user) {
      if (!hasUser) userMessageId = messageId
      hasUser = true
    }
    else if (event.type === 'turn_end' || update && ['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update'].includes(update.sessionUpdate)) replied = true
    if (update?.sessionUpdate !== 'user_message_chunk' && update?.sessionUpdate !== 'agent_message_chunk') continue
    const role = update.sessionUpdate
    let message = messages.at(-1)
    if (!message || message.role !== role) { message = { role, content: [] }; messages.push(message) }
    const content = update.content
    if (content.type === 'text') {
      const last = message.content.at(-1)
      if (typeof last === 'string') message.content[message.content.length - 1] = last + content.text
      else message.content.push(content.text)
    } else message.content.push(content)
  }
  flush()
  return turns
}

const isUserMessage = (event: AgentEvent) => event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk'

function toolCallId(event: AgentEvent): string[] {
  return event.type === 'update' && (event.update.sessionUpdate === 'tool_call' || event.update.sessionUpdate === 'tool_call_update')
    ? [event.update.toolCallId] : []
}

/** Fresh history wins; matching questions also keep Mew's settings and completion. */
export function reconcileAgentTranscript(saved: AgentEvent[] | null, loaded: AgentEvent[]): AgentEvent[] {
  if (!saved?.length) return loaded
  saved = saved.map(restoreSavedImagePrompt)
  // Some ACP adapters restore context without replaying conversation messages.
  if (!loaded.some(event => event.type === 'update' && ['user_message_chunk', 'agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update'].includes(event.update.sessionUpdate))) return saved
  // The runtime's own replay never contains what was carried over from another runtime.
  const carried = saved.findLastIndex(event => event.carried)
  if (carried >= 0) return [...saved.slice(0, carried + 1), ...reconcileAgentTranscript(saved.slice(carried + 1), loaded)]
  // A compacted session replays only its tail, starting mid-answer. Keep the saved history up to the turn it
  // continues, matched by tool call ID, instead of overwriting the earlier questions.
  const firstUser = loaded.findIndex(isUserMessage)
  const headTools = new Set(loaded.slice(0, firstUser < 0 ? loaded.length : firstUser).flatMap(toolCallId))
  const overlap = saved.findLastIndex(event => toolCallId(event).some(id => headTools.has(id)))
  if (overlap >= 0) {
    const next = saved.findIndex((event, index) => index > overlap && isUserMessage(event))
    const cut = next < 0 ? saved.length : next
    return [...saved.slice(0, cut), ...reconcileAgentTranscript(saved.slice(cut), firstUser < 0 ? [] : loaded.slice(firstUser))]
  }
  const cached = conversationTurns(saved), fresh = conversationTurns(loaded)
  const uniqueIndex = (turns: typeof cached) => {
    const indices = new Map<string, number>()
    for (const [index, turn] of turns.entries()) {
      if (turn.userIdentity === '[]') continue
      indices.set(turn.userIdentity, indices.has(turn.userIdentity) ? -1 : index)
    }
    return indices
  }
  const cachedUsers = uniqueIndex(cached), freshUsers = uniqueIndex(fresh)
  const anchors = fresh.flatMap((turn, index) => {
    const savedIndex = cachedUsers.get(turn.userIdentity)
    return freshUsers.get(turn.userIdentity) === index && savedIndex !== undefined && savedIndex >= 0
      && cached[savedIndex].identity === turn.identity
      && turn.events.some(event => event.type === 'update' && event.update.sessionUpdate === 'agent_message_chunk')
      && cached[savedIndex].events.some(event => event.type === 'turn_end' && typeof event.durationMs === 'number'
        || (event.type === 'turn_start' || event.type === 'update') && !!event.bubbleId)
      ? [{ index, savedIndex }] : []
  })
  const orderedAnchors = new Map<number, number>()
  let greatest = -1
  const preceding = anchors.map(anchor => { const value = greatest; greatest = Math.max(greatest, anchor.savedIndex); return value })
  let least = Infinity
  for (let i = anchors.length - 1; i >= 0; i--) {
    const anchor = anchors[i]
    if (preceding[i] < anchor.savedIndex && anchor.savedIndex < least) orderedAnchors.set(anchor.index, anchor.savedIndex)
    least = Math.min(least, anchor.savedIndex)
  }
  let matching = true
  let matchingUsers = true
  return fresh.flatMap((turn, index) => {
    const prefix = cached[index]
    matching = matching && !!prefix && prefix.identity === turn.identity && prefix.events.some(event => event.type === 'turn_end')
    matchingUsers = matchingUsers && !!prefix && prefix.userIdentity === turn.userIdentity
    const anchor = orderedAnchors.get(index)
    const previous = matchingUsers ? prefix : anchor !== undefined ? cached[anchor] : undefined
    if (matching) return prefix.events
    // ACP can omit intermediate replies or replay different answer text. Settings belong to
    // the submitted question, so retain them independently of answer/turn_end equality.
    // After a changed prefix, require a unique question, matching answer, and preserved order.
    if (!previous) return turn.events
    // ACP can omit intermediate answers and turn_end. Retain the recorded ending
    // for the same question, unless ACP supplies an ending of its own.
    const ending = turn.userIdentity !== '[]' ? previous.events.findLast(event =>
      event.type === 'turn_end' && (matchingUsers || typeof event.durationMs === 'number')) : undefined
    const events = ending && !turn.events.some(event => event.type === 'turn_end')
      ? [...turn.events, ending] : turn.events
    const previousUser = previous.events.find(event => event.type === 'update'
      && event.update.sessionUpdate === 'user_message_chunk' && (event.bubbleId || event.reply))
    const previousAnswer = previous.events.find(event => (event.type === 'turn_start'
      || event.type === 'update' && event.update.sessionUpdate === 'agent_message_chunk') && event.bubbleId)
    const settings = matchingUsers ? previous.events.flatMap(event =>
      event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk' && event.settings ? [event.settings] : [])
      : []
    const first = settings[0]
    const agreedSettings = first && settings.every(value => value.model === first.model && value.thinking === first.thinking && value.permission === first.permission) ? first : undefined
    let addressedUser = false, addressedAnswer = false
    return events.map(event => {
      if (event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk') {
        const address = !addressedUser && previousUser?.type === 'update' ? previousUser : null
        addressedUser = true
        return address || agreedSettings && !event.settings ? {
          ...event,
          ...(!event.settings && agreedSettings ? { settings: agreedSettings } : {}),
          ...(!event.bubbleId && address?.bubbleId ? { bubbleId: address.bubbleId } : {}),
          ...(!event.reply && address?.reply ? { reply: address.reply } : {}),
        } : event
      }
      if (!addressedAnswer && (event.type === 'turn_start' || event.type === 'update' && event.update.sessionUpdate === 'agent_message_chunk')) {
        addressedAnswer = true
        if (!event.bubbleId && previousAnswer && 'bubbleId' in previousAnswer) return { ...event, bubbleId: previousAnswer.bubbleId }
      }
      return event
    })
  })
}
