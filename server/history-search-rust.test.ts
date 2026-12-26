import test from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import type { AgentEvent } from './agentAcp.ts'
import type { SessionSearchResult } from '../shared/agent-session-search.ts'

const temporary = await fsp.mkdtemp(path.join(os.tmpdir(), 'mew-history-search-rust-'))
const saved = Object.fromEntries(
  ['MEW_DATA_DIR', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'MEW_AGENT_CONFIG_DIR', 'MEW_AGENT_ACCOUNT', 'MEW_HISTORY_SEARCH_RUST']
    .map((k) => [k, process.env[k]]),
)
process.env.MEW_DATA_DIR = path.join(temporary, 'data')
process.env.CODEX_HOME = path.join(temporary, 'codex')
process.env.CLAUDE_CONFIG_DIR = path.join(temporary, 'claude')
process.env.MEW_AGENT_CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR
process.env.MEW_HISTORY_SEARCH_RUST = '1'
delete process.env.MEW_AGENT_ACCOUNT

const {
  historySearchBackend,
  searchSessionHistory,
  searchLocalSessionHistory,
  closeSessionSearchWorker,
  sessionSearchWorkerRunning,
} = await import('./agent-session-search-service.ts')
const { writeAgentTranscript, closeTranscriptDatabase, transcriptKey } = await import('./agentTranscript.ts')
const { carryTranscript } = await import('./agentRuntimeCarry.ts')

const message = (role: 'user' | 'assistant', text: string): AgentEvent => ({
  type: 'update',
  update: { sessionUpdate: role === 'user' ? 'user_message_chunk' : 'agent_message_chunk', content: { type: 'text', text } },
})
const emptyList = async (): Promise<SessionSearchResult[]> => []

test('Rust history-search searches Codex/Claude JSONL + Mew transcripts with zero Node Workers', async (t) => {
  assert.equal(historySearchBackend(), 'rust')
  let workerCalls = 0
  t.mock.method(Worker.prototype, 'postMessage', () => { workerCalls++ })

  const cwd = path.join(temporary, 'proj')
  await fsp.mkdir(cwd, { recursive: true })
  assert.equal(writeAgentTranscript('codex', cwd, 'mew-tx', [message('user', '에이전트 패널 문의'), message('assistant', 'rustneedle 본문 응답')]), true)

  const codexDir = path.join(process.env.CODEX_HOME!, 'sessions/2026/12/22')
  await fsp.mkdir(codexDir, { recursive: true })
  await fsp.writeFile(
    path.join(codexDir, 'raw-codex.jsonl'),
    [
      { type: 'session_meta', payload: { id: 'raw-codex', cwd } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '원본 질문' }] } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'rustneedle in codex raw' }] } },
    ].map((e) => `${JSON.stringify(e)}\n`).join(''),
  )

  const claudeDir = path.join(process.env.CLAUDE_CONFIG_DIR!, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  await fsp.mkdir(claudeDir, { recursive: true })
  await fsp.writeFile(
    path.join(claudeDir, 'raw-claude.jsonl'),
    [
      { type: 'user', cwd, message: { content: [{ type: 'text', text: '<local-command-caveat>ignore</local-command-caveat>' }] } },
      { type: 'user', cwd, message: { content: [{ type: 'text', text: '클로드 첫 질문' }] } },
      { type: 'assistant', cwd, message: { content: [{ type: 'text', text: 'rustneedle in claude raw' }] } },
    ].map((e) => `${JSON.stringify(e)}\n`).join(''),
  )

  // Verify Codex + Mew transcript merge & concept expansion.
  const codexRes = await searchSessionHistory('codex', cwd, 'rustneedle', emptyList)
  assert.equal(codexRes.error, undefined)
  assert.deepEqual(codexRes.sessions.map((s) => s.sessionId).sort(), ['mew-tx', 'raw-codex'])

  const conceptRes = await searchSessionHistory('codex', cwd, 'agent panel', emptyList)
  assert.equal(conceptRes.sessions[0]?.sessionId, 'mew-tx')

  // Verify Claude JSONL & local-command-caveat stripping.
  const claudeRes = await searchSessionHistory('claude', cwd, 'rustneedle', emptyList)
  assert.equal(claudeRes.error, undefined)
  assert.deepEqual(claudeRes.sessions.map((s) => s.sessionId).sort(), ['mew-tx', 'raw-claude'])
  assert.equal(claudeRes.sessions.find((s) => s.sessionId === 'raw-claude')?.title, '클로드 첫 질문')

  // Verify local-only skips raw files.
  const localOnly = await searchLocalSessionHistory('codex', cwd, 'rustneedle')
  assert.deepEqual(localOnly.sessions.map((s) => s.sessionId), ['mew-tx'])

  // Verify superseded sessions stay hidden across Mew transcripts, raw JSONL, and provider lists.
  const carried = [...carryTranscript([message('user', '전환 대상 질문'), message('assistant', 'rustsupersededneedle')], 'codex'), message('user', '이어서')]
  assert.equal(writeAgentTranscript('codex', cwd, 'rust-old-codex', [message('user', '전환 대상 질문'), message('assistant', 'rustsupersededneedle')]), true)
  assert.equal(writeAgentTranscript('claude', cwd, 'rust-new-claude', carried, false, transcriptKey('codex', cwd, 'rust-old-codex')), true)
  await fsp.writeFile(
    path.join(codexDir, 'rust-old-codex.jsonl'),
    [
      { type: 'session_meta', payload: { id: 'rust-old-codex', cwd } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '전환 대상 질문' }] } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'rustsupersededneedle raw' }] } },
    ].map((e) => `${JSON.stringify(e)}\n`).join(''),
  )
  const supSearch = await searchSessionHistory('codex', cwd, 'rustsupersededneedle', async () => [
    { sessionId: 'rust-old-codex', cwd, title: 'rustsupersededneedle provider' },
  ])
  assert.deepEqual(supSearch.sessions.map((s) => [s.sessionId, s.runtime]), [['rust-new-claude', 'claude']])
  const supRecent = await searchLocalSessionHistory('codex', cwd, '')
  assert.equal(supRecent.sessions.some((s) => s.sessionId === 'rust-old-codex'), false)
  assert.equal(supRecent.sessions.some((s) => s.sessionId === 'rust-new-claude' && s.runtime === 'claude'), true)

  // Verify zero Node Worker threads were invoked.
  assert.equal(workerCalls, 0)
  assert.equal(sessionSearchWorkerRunning(), true)

  // Verify 60s idle shutdown stops the Rust helper cleanly.
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await searchLocalSessionHistory('codex', cwd, '')
  t.mock.timers.tick(59_999)
  assert.equal(sessionSearchWorkerRunning(), true)
  t.mock.timers.tick(1)
  assert.equal(sessionSearchWorkerRunning(), false)
  t.mock.timers.reset()
})

test.after(async () => {
  await closeSessionSearchWorker()
  closeTranscriptDatabase()
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  await fsp.rm(temporary, { recursive: true, force: true })
})
