import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import test, { after } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { foldEvents } from '../src/utils/agentFold.ts'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-agent-transcript-'))
process.env.MEW_DATA_DIR = dataDir

const { carryTranscript, carriedContext, recordCarry } = await import('./agentRuntimeCarry.ts')
const { readAgentTranscript, readAgentTranscriptRange, reconcileAgentTranscript, assignAgentBubbleIds, writeAgentTranscript, transcriptKey, closeTranscriptDatabase } = await import('./agentTranscript.ts')
after(() => { closeTranscriptDatabase(); fs.rmSync(dataDir, { recursive: true, force: true }) })

type AgentEvent = import('./agentAcp.ts').AgentEvent

const message = (role: 'user' | 'agent', text: string): AgentEvent => ({ type: 'update', update: { sessionUpdate: role === 'user' ? 'user_message_chunk' : 'agent_message_chunk', content: { type: 'text', text } } })
const savedTurn: AgentEvent[] = [message('user', '원래 질문'), { type: 'turn_start', startedAt: 100 }, message('agent', '원래 '), message('agent', '답변'), { type: 'turn_end', stopReason: 'end_turn', durationMs: 1200 }]

const settingsA = { model: 'model-a', thinking: 'high', permission: '전체 허용' }
const settingsB = { ...settingsA, thinking: 'low' }
const configuredUser = (text: string, settings = settingsA): AgentEvent => ({ ...message('user', text), settings } as AgentEvent)
const userSettings = (events: AgentEvent[]) => events.flatMap(event =>
  event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk' ? [event.settings] : [])

test('saved bubble IDs and reply references survive ACP chunk coalescing and changed prefixes', () => {
  const sourceId = '1633eecd-9caa-49bf-a894-b4a62c53e1d0'
  const userId = '60850159-2b52-4635-b5af-b862893a02fb'
  const answerId = '0c80bbdf-fc3a-4b5f-a160-7e4ee93d949f'
  const reply = { targetId: sourceId, kind: 'turn' as const, excerpt: 'Original answer' }
  const saved = [
    ...savedTurn,
    message('user', 'Source message'),
    { ...message('agent', 'Original answer'), bubbleId: sourceId } as AgentEvent,
    { ...message('user', 'Reply message'), bubbleId: userId, reply } as AgentEvent,
    { type: 'turn_start', startedAt: 1, bubbleId: answerId } as AgentEvent,
    message('agent', 'Part one.'), message('agent', 'Part two.'),
    { type: 'turn_end', stopReason: 'end_turn', durationMs: 42 } as AgentEvent,
  ]
  const loaded = [message('user', 'External prefix'), message('agent', 'External answer'),
    message('user', 'Source message'), message('agent', 'Original answer'),
    message('user', 'Reply message'), message('agent', 'Part one.Part two.')]
  assert.equal(writeAgentTranscript('codex', '/work', 'reply-id', saved), true)
  const restored = assignAgentBubbleIds(reconcileAgentTranscript(readAgentTranscript('codex', '/work', 'reply-id'), loaded))
  assert.deepEqual(restored.slice(3, 6), [
    { ...loaded[3], bubbleId: sourceId },
    { ...loaded[4], bubbleId: userId, reply },
    { ...loaded[5], bubbleId: answerId },
  ])
  assert.ok(restored[0].type === 'update' && restored[0].bubbleId)
  assert.ok(restored[1].type === 'update' && restored[1].bubbleId)
  assert.deepEqual(assignAgentBubbleIds(restored), restored)
})

test('old image links reconcile to the same question, attachments and settings on replay', () => {
  const question = { ...configuredUser('Look at this'), bubbleId: '1633eecd-9caa-49bf-a894-b4a62c53e1d0' } as AgentEvent
  const attachments: AgentEvent = { type: 'user_attachments', attachments: [
    { project: '.workspace', path: '.mew/temp/assets/screenshot.png', mimeType: 'image/png' },
  ] }
  const answer = message('agent', 'Reviewed')
  const end: AgentEvent = { type: 'turn_end', stopReason: 'end_turn', durationMs: 100 }
  const saved = [question, attachments, message('user', '[@image](data:image/png;base64,ZmFrZQ==)'), answer, end]
  const loaded = [message('user', 'Look at this'), message('user', ''), answer]
  assert.equal(writeAgentTranscript('codex', '/work', 'image-replay', saved), true)
  const restored = reconcileAgentTranscript(readAgentTranscript('codex', '/work', 'image-replay'), loaded)
  assert.deepEqual(restored, [question, attachments, message('user', ''), answer, end])
})

test('reconciliation unwraps old reply and skill lengths before cleaning image links and preserves raw reads', () => {
  const marker = '[@image](data:image/png;base64,ZmFrZQ==)'
  const reply = { targetId: 'm0', kind: 'user', excerpt: 'Earlier question' }
  const quote = '> Earlier question ' + marker
  const skill = '<mew-context version="1">' + marker + '</mew-context>'
  const wrapped = `<mew-reply version="1" ref="${encodeURIComponent(JSON.stringify(reply))}" length="${quote.length}">\n${quote}\n</mew-reply>\n\nUser request:\n`
    + `<mew-selected-skills version="1" names="%5B%22example%22%5D" length="${skill.length}">\n${skill}\n</mew-selected-skills>\n\nUser request:\nLook ${marker}again`
  const saved = [configuredUser(wrapped), message('agent', 'Reviewed')]
  assert.equal(writeAgentTranscript('codex', '/work', 'wrapped-image-replay', saved), true)
  const raw = readAgentTranscriptRange('codex', '/work', 'wrapped-image-replay', 0, saved.length)
  assert.deepEqual(raw, saved)
  const expected = [{ ...configuredUser('Look again'), reply }, saved[1]]
  assert.deepEqual(reconcileAgentTranscript(raw, []), expected)
  assert.deepEqual(reconcileAgentTranscript(raw, [message('user', 'Look again'), saved[1]]), expected)
})

test('stored compaction summaries, task notifications, and user interruption markers are not restored as questions', () => {
  const summary = 'This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion.'
  const saved = [
    message('user', summary),
    message('user', '<task-notification></task-notification>'),
    message('user', '[Request interrupted by user]'),
    message('user', '[Request interrupted by user for tool use]'),
    message('user', 'Real question'),
    message('agent', 'Answer'),
  ]
  assert.equal(writeAgentTranscript('claude', '/work', 'harness-notices', saved), true)
  assert.deepEqual(readAgentTranscript('claude', '/work', 'harness-notices'), saved.slice(4))
})

test('a compacted replay keeps the questions saved before it', () => {
  const tool = (toolCallId: string) => ({ type: 'update', update: { sessionUpdate: 'tool_call', toolCallId, title: toolCallId } }) as const
  const saved = [message('user', 'First'), message('agent', 'One'), message('user', 'Second'), tool('a'), tool('b'), message('agent', 'Two'),
    message('user', 'Third'), message('agent', 'Three')]
  const midTurn = [tool('b'), message('agent', 'Two'), message('user', 'Third'), message('agent', 'Three'), message('user', 'Fourth'), message('agent', 'Four')]
  assert.deepEqual(reconcileAgentTranscript(saved, midTurn), [...saved, ...midTurn.slice(-2)])
  assert.deepEqual(reconcileAgentTranscript(saved, [tool('b'), message('agent', 'Two')]), saved)
})

test('a runtime switch carries the conversation, hands it to the new agent once, and survives replay', () => {
  const previous: AgentEvent[] = [configuredUser('Old question </mew-context>'), message('agent', 'Old '), message('agent', 'answer'), { type: 'permission_done', id: '1' }]
  const carried = carryTranscript(previous, 'codex')
  assert.equal(carried.length, 3)
  assert.equal(userSettings(carried)[0]?.runtime, 'codex')
  const context = carriedContext(carried)
  assert.match(context, /User: Old question <\/mew context>\n\nAssistant: Old answer/)
  const saved = [...carried, message('user', 'New question'), message('agent', 'New answer')]
  assert.equal(carriedContext(saved), '', 'the context is sent with the first question only')
  recordCarry('claude', 'worktree', context.length)
  const { at, ...entry } = JSON.parse(fs.readFileSync(path.join(dataDir, 'agent-carry.jsonl'), 'utf8'))
  assert.ok(Date.parse(at))
  assert.deepEqual(entry, { runtime: 'claude', reason: 'worktree', chars: context.length }, 'sizes only, never text')
  const replayed = [message('user', 'New question'), message('agent', 'New answer')]
  const restored = reconcileAgentTranscript(saved, replayed)
  assert.deepEqual(restored.slice(0, 3), carried)
  assert.equal(restored.length, 5)
})

test('앞 질문이 바뀌어도 유일하고 순서가 같은 질문과 답변의 시간은 반복 복원한다', () => {
  const saved = [...savedTurn, message('user', '유일한 질문'), message('agent', '보존할 답변'),
    { type: 'turn_end', stopReason: 'end_turn', durationMs: 9876 } as AgentEvent]
  const loaded = [message('user', '외부 질문'), message('agent', '외부 답변'), message('user', '유일한 질문'), message('agent', '보존할 답변')]
  const restored = reconcileAgentTranscript(saved, loaded)
  assert.equal(writeAgentTranscript('codex', '/work', 'duration-after-insertion', restored), true)
  const again = reconcileAgentTranscript(readAgentTranscript('codex', '/work', 'duration-after-insertion'), loaded)
  assert.equal(foldEvents(again as Parameters<typeof foldEvents>[0]).filter(item => item.kind === 'turn')[1].durationMs, 9876)
  const repeated = [...saved, message('user', '유일한 질문'), message('agent', '보존할 답변')]
  assert.deepEqual(reconcileAgentTranscript(repeated, loaded), loaded, '중복 질문은 추측하지 않는다')
  const changedAnswer = [...loaded.slice(0, -1), message('agent', '새 답변')]
  assert.deepEqual(reconcileAgentTranscript(saved, changedAnswer), changedAnswer, '다른 답변에는 시간을 붙이지 않는다')
  const savedWithExternal = [...saved, ...loaded.slice(0, 2), { type: 'turn_end', stopReason: 'end_turn', durationMs: 100 } as AgentEvent]
  assert.deepEqual(reconcileAgentTranscript(savedWithExternal, loaded), loaded, '순서가 뒤바뀐 질문에는 시간을 붙이지 않는다')
})

test('답변이 달라지거나 생략되어도 같은 질문의 중단 상태는 저장·반복 복원 뒤 유지한다', () => {
  const cancelled: AgentEvent = { type: 'turn_end', stopReason: 'cancelled', durationMs: 500 }
  const saved = [configuredUser('중단할 질문'), ...savedTurn.slice(1, -1), cancelled]
  for (const reply of [[], [message('agent', '복원된 중간 답변')]]) {
    const loaded = [message('user', '중단할 질문'), ...reply]
    const expected: AgentEvent[] = [configuredUser('중단할 질문'), ...reply, cancelled]
    const restored = reconcileAgentTranscript(saved, loaded)
    assert.deepEqual(restored, expected)
    const turns = foldEvents(restored as Parameters<typeof foldEvents>[0]).filter(item => item.kind === 'turn')
    assert.equal(turns.length, 1)
    assert.equal(turns[0].done, true)
    assert.equal(turns[0].stopReason, 'cancelled', '답변 버블이 완료 대신 중단 상태를 받는다')
    assert.equal(writeAgentTranscript('codex', '/work', 'cancelled', restored), true)
    assert.deepEqual(reconcileAgentTranscript(readAgentTranscript('codex', '/work', 'cancelled'), loaded), expected)
  }
})

test('작업 도중 감독이 죽어 시작만 저장된 턴은 중단으로 복원하고, 다시 저장해도 그대로다', () => {
  const startedAt = Date.now() - 5000
  const cut: AgentEvent[] = [...savedTurn, message('user', '끊긴 질문'), { type: 'turn_start', startedAt }, message('agent', '하던 중')]
  assert.equal(writeAgentTranscript('claude', '/work', 'cut-off', cut), true)
  const saved = readAgentTranscript('claude', '/work', 'cut-off')!
  const end = saved.at(-1)!
  assert.deepEqual(saved.slice(0, -1), cut)
  assert.ok(end.type === 'turn_end' && end.stopReason === 'cancelled')
  assert.ok(end.durationMs >= 5000 && end.durationMs < 60_000, '걸린 시간은 마지막 저장까지다')
  assert.equal(end.endedAt, startedAt + end.durationMs)
  assert.deepEqual(readAgentTranscriptRange('claude', '/work', 'cut-off', 0, 100), cut, '살아 있는 감독이 읽는 원본 구간은 바꾸지 않는다')
  // ACP는 turn_start·turn_end를 재생하지 않고, 저장된 것보다 긴 답변을 돌려줄 수도 있다
  for (const reply of ['하던 중', '하던 중에 더 쓴 답변']) {
    const loaded = [message('user', '원래 질문'), message('agent', '원래 답변'), message('user', '끊긴 질문'), message('agent', reply)]
    const turns = foldEvents(reconcileAgentTranscript(saved, loaded) as Parameters<typeof foldEvents>[0]).filter(item => item.kind === 'turn')
    assert.deepEqual(turns.map(turn => [turn.done, turn.stopReason]), [[true, 'end_turn'], [true, 'cancelled']])
  }
  assert.equal(writeAgentTranscript('claude', '/work', 'cut-off', saved), true)
  assert.deepEqual(readAgentTranscript('claude', '/work', 'cut-off'), saved)
  // 런타임이 스스로 시작한 턴에는 메시지가 없어 저장 시각이 시작보다 이르다
  const later = Date.now() + 60_000
  assert.equal(writeAgentTranscript('claude', '/work', 'follow-up', [...savedTurn, { type: 'turn_start', startedAt: later }]), true)
  assert.deepEqual(readAgentTranscript('claude', '/work', 'follow-up')!.at(-1), { type: 'turn_end', stopReason: 'cancelled', durationMs: 0, endedAt: later })
})

test('앞선 답변이 바뀌어도 설정이 없는 다음 중단 턴의 종료 상태는 보존한다', () => {
  const cancelled: AgentEvent = { type: 'turn_end', stopReason: 'cancelled', durationMs: 500 }
  const saved = [...savedTurn, message('user', '다음 질문'), message('agent', '중간 응답'), cancelled]
  const loaded = [message('user', '원래 질문'), message('agent', '바뀐 답변'), message('user', '다음 질문')]
  assert.deepEqual(reconcileAgentTranscript(saved, loaded), [...loaded.slice(0, 2), savedTurn.at(-1), ...loaded.slice(2), cancelled])
})

test('질문이 달라진 뒤의 반복 질문과 외부 추가 질문에는 중단 상태를 붙이지 않는다', () => {
  const cancelled: AgentEvent = { type: 'turn_end', stopReason: 'cancelled', durationMs: 500 }
  const saved = [...savedTurn, message('user', '반복 질문'), message('agent', '중간 응답'), cancelled]
  const changed = [message('user', '다른 질문'), message('agent', '응답'), message('user', '반복 질문')]
  assert.deepEqual(reconcileAgentTranscript(saved, changed), changed)
  const appended = [...saved, message('user', '반복 질문'), message('agent', '외부 응답')]
  assert.deepEqual(reconcileAgentTranscript(saved, appended), appended)
})

test('복원된 답변이 달라도 같은 질문의 설정은 유지해 같은 조합의 다음 메시지와 비교한다', () => {
  const saved = [configuredUser('원래 질문'), ...savedTurn.slice(1)]
  const loaded = [message('user', '원래 질문'), message('agent', '복원 시 달라진 답변')]
  const restored = reconcileAgentTranscript(saved, loaded)
  assert.deepEqual(restored, [configuredUser('원래 질문'), loaded[1], savedTurn.at(-1)], '최신 답변에 설정과 완료 시간을 복원한다')
  assert.deepEqual(userSettings([...restored, configuredUser('한 시간 뒤 같은 설정')]), [settingsA, settingsA])
  assert.deepEqual(userSettings([...restored, configuredUser('바꾼 설정', settingsB)]), [settingsA, settingsB])
  assert.deepEqual(reconcileAgentTranscript(restored, loaded), restored, 'turn_end 없는 전사를 다시 복원해도 설정을 잃지 않는다')
})

test('앞선 답변 불일치 뒤에도 질문 순서가 같으면 각 턴의 설정 변경을 보존한다', () => {
  const saved = [configuredUser('첫 질문'), message('agent', '중간 안내와 답변'), configuredUser('둘째 질문', settingsB), message('agent', '둘째 답변')]
  const loaded = [message('user', '첫 질문'), message('agent', '최종 답변'), message('user', '둘째 질문'), message('agent', '둘째 답변')]
  assert.deepEqual(userSettings(reconcileAgentTranscript(saved, loaded)), [settingsA, settingsB])
})

test('질문이 달라진 뒤의 반복 질문이나 외부 추가 질문에는 이전 설정을 붙이지 않는다', () => {
  const saved = [configuredUser('첫 질문'), message('agent', '답변'), configuredUser('반복 질문', settingsB), message('agent', '답변')]
  const loaded = [message('user', '다른 질문'), message('agent', '답변'), message('user', '반복 질문'), message('agent', '답변')]
  assert.deepEqual(reconcileAgentTranscript(saved, loaded), loaded)
  const appended = [...saved, message('user', '반복 질문'), message('agent', '외부 답변')]
  assert.deepEqual(userSettings(reconcileAgentTranscript(saved, appended)), [settingsA, settingsB, undefined])
  assert.deepEqual(reconcileAgentTranscript(null, loaded), loaded, '새 세션에 이전 설정이 섞이지 않는다')
})

test('외부에서 resume한 새 대화는 보존하고 같은 기존 턴은 시간과 원본 청크를 유지한다', () => {
  const tail = [message('user', '외부 추가 질문'), message('agent', '외부 추가 답변')]
  const loaded = [message('user', '원래 질문'), message('agent', '원래 답변'), ...tail]
  assert.deepEqual(reconcileAgentTranscript(savedTurn, loaded), [...savedTurn, ...tail])
  assert.deepEqual(reconcileAgentTranscript([...savedTurn, ...tail], loaded), [...savedTurn, ...tail], '다시 불러와도 중복되지 않는다')
})

test('히스토리가 바뀌거나 줄었으면 캐시의 다른 내용과 꼬리를 되살리지 않는다', () => {
  const changed = [message('user', '원래 질문'), message('agent', '새로 생성한 답변')]
  assert.deepEqual(reconcileAgentTranscript(savedTurn, changed), [...changed, savedTurn.at(-1)])
  assert.deepEqual(reconcileAgentTranscript([...savedTurn, message('user', '삭제된 질문'), message('agent', '삭제된 답변')], [message('user', '원래 질문'), message('agent', '원래 답변')]), savedTurn)
  const unrelated = [message('user', '다른 질문'), message('agent', '다른 답변')]
  assert.deepEqual(reconcileAgentTranscript(savedTurn, unrelated), unrelated)
})

test('changed and omitted ACP answers retain each saved duration through repeated disk restoration', () => {
  const end = (durationMs: number): AgentEvent => ({ type: 'turn_end', stopReason: 'end_turn', durationMs })
  const saved = [...savedTurn, message('user', 'second'), message('agent', 'intermediate and final'), end(9876)]
  const loaded = [message('user', '원래 질문'), message('agent', 'final answer'), message('user', 'second')]
  const expected = [...loaded.slice(0, 2), savedTurn.at(-1), loaded[2], end(9876)]
  const restored = reconcileAgentTranscript(saved, loaded)
  assert.deepEqual(restored, expected)
  assert.deepEqual(foldEvents(restored as Parameters<typeof foldEvents>[0]).filter(item => item.kind === 'turn').map(item => item.durationMs), [1200, 9876])
  assert.equal(writeAgentTranscript('codex', '/work', 'duration-restore', restored), true)
  closeTranscriptDatabase()
  assert.deepEqual(reconcileAgentTranscript(readAgentTranscript('codex', '/work', 'duration-restore'), loaded), expected)
  const replacementEnd = end(55)
  assert.deepEqual(reconcileAgentTranscript(savedTurn, [...loaded.slice(0, 2), replacementEnd]), [...loaded.slice(0, 2), replacementEnd])
  assert.deepEqual(reconcileAgentTranscript([message('agent', 'old'), end(5)], [message('agent', 'new')]), [message('agent', 'new')])
})

test('텍스트 없이 컨텍스트만 복원하는 ACP는 저장된 전사를 계속 사용한다', () => {
  assert.deepEqual(reconcileAgentTranscript(savedTurn, []), savedTurn)
  assert.deepEqual(reconcileAgentTranscript(null, [message('agent', 'CLI 기록')]), [message('agent', 'CLI 기록')])
})

test('완료되지 않은 동일 문구와 반복 질문은 다른 턴의 소요 시간을 가져오지 않는다', () => {
  const fresh = [message('user', '원래 질문'), message('agent', '원래 답변'), message('user', '원래 질문'), message('agent', '원래 답변')]
  assert.deepEqual(reconcileAgentTranscript(savedTurn, fresh), [...savedTurn, ...fresh.slice(2)])
  assert.deepEqual(reconcileAgentTranscript(savedTurn.slice(0, -1), fresh.slice(0, 2)), fresh.slice(0, 2))
})

test('완료 전사는 런타임·경로·세션별로 보존하고 정확히 같은 키에서만 복원한다', () => {
  const events: AgentEvent[] = [
    { type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '작업해' } } },
    { type: 'turn_start' as const, startedAt: 100 },
    { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '끝냈어' } } },
    { type: 'turn_end' as const, stopReason: 'end_turn', durationMs: 12_345 },
  ]
  writeAgentTranscript('codex', '/work', 'session-a', events)

  assert.deepEqual(readAgentTranscript('codex', '/work', 'session-a'), events)
  assert.equal(readAgentTranscript('codex', '/work', 'session-b'), null)
  assert.equal(readAgentTranscript('claude', '/work', 'session-a'), null)
})

test('500개가 넘는 완료 전사도 앞부분을 자르지 않는다', () => {
  const events: AgentEvent[] = Array.from({ length: 620 }, (_, index) => ({
    type: 'update' as const,
    update: { sessionUpdate: 'agent_message_chunk' as const, content: { type: 'text', text: `chunk-${index}` } },
  }))
  writeAgentTranscript('codex', '/work', 'session-long', events)

  assert.deepEqual(readAgentTranscript('codex', '/work', 'session-long'), events)
})

test('최근 500개만 저장하던 v1 전사는 무시하고 ACP 원본 복원으로 폴백한다', () => {
  const events: AgentEvent[] = [
    { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '끝부분만' } } },
  ]
  const dir = path.join(dataDir, 'agent-transcripts')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${transcriptKey('codex', '/work', 'session-v1')}.json`)
  fs.writeFileSync(file, JSON.stringify({ version: 1, runtime: 'codex', cwd: '/work', sessionId: 'session-v1', events }))
  assert.equal(readAgentTranscript('codex', '/work', 'session-v1'), null)
})

test('v2 JSON imports without deleting its source; SQLite persists after reopening', () => {
  const file = path.join(dataDir, 'agent-transcripts', `${transcriptKey('codex', '/work', 'legacy')}.json`)
  fs.writeFileSync(file, JSON.stringify({ version: 2, runtime: 'codex', cwd: '/work', sessionId: 'legacy', events: savedTurn }))
  assert.deepEqual(readAgentTranscript('codex', '/work', 'legacy'), savedTurn)
  assert.ok(fs.existsSync(file))
  closeTranscriptDatabase()
  assert.deepEqual(readAgentTranscript('codex', '/work', 'legacy'), savedTurn)
})

test('append writes only new rows, ranges are indexed, replacement removes old tail', () => {
  const events = [...savedTurn]
  assert.equal(writeAgentTranscript('codex', '/work', 'incremental', events), true)
  const db = new DatabaseSync(path.join(dataDir, 'agent-transcripts', 'transcripts.sqlite'))
  try {
    db.exec(`CREATE TABLE writes(kind TEXT); CREATE TRIGGER observe_insert AFTER INSERT ON events BEGIN INSERT INTO writes VALUES('insert'); END;
      CREATE TRIGGER observe_delete AFTER DELETE ON events BEGIN INSERT INTO writes VALUES('delete'); END;`)
    events.push(message('user', 'next'), message('agent', 'reply'))
    writeAgentTranscript('codex', '/work', 'incremental', events)
    assert.deepEqual(db.prepare('SELECT kind FROM writes').all().map(row => row.kind), ['insert', 'insert'])
    assert.deepEqual(readAgentTranscriptRange('codex', '/work', 'incremental', 5, 7), events.slice(5))
    const replacement = [message('user', 'changed')]
    writeAgentTranscript('codex', '/work', 'incremental', replacement)
    assert.deepEqual(readAgentTranscript('codex', '/work', 'incremental'), replacement)
    db.exec('DROP TRIGGER observe_insert; DROP TRIGGER observe_delete; DROP TABLE writes')
  } finally { db.close() }
})

test('failed transaction leaves complete previous transcript intact', () => {
  const events = [...savedTurn]
  writeAgentTranscript('codex', '/work', 'rollback', events)
  const db = new DatabaseSync(path.join(dataDir, 'agent-transcripts', 'transcripts.sqlite'))
  db.exec(`CREATE TRIGGER fail_write BEFORE INSERT ON events WHEN NEW.seq=2 BEGIN SELECT RAISE(ABORT, 'injected'); END;`)
  try {
    assert.equal(writeAgentTranscript('codex', '/work', 'rollback', [...savedTurn, message('agent', 'new')]), false)
    assert.deepEqual(readAgentTranscript('codex', '/work', 'rollback'), savedTurn)
  } finally { db.exec('DROP TRIGGER fail_write'); db.close() }
})

test('separate supervisors can append independent sessions in the same WAL database', async () => {
  const source = new URL('./agentTranscript.ts', import.meta.url).href
  await Promise.all([0, 1, 2].map(index => promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    import {writeAgentTranscript,closeTranscriptDatabase} from ${JSON.stringify(source)};
    const events=[];
    for(let i=0;i<30;i++){events.push({type:'error',message:String(i)});if(!writeAgentTranscript('codex','/parallel','worker-${index}',events))process.exit(1)}
    closeTranscriptDatabase();
  `], { env: { ...process.env, MEW_DATA_DIR: dataDir } })))
  for (let index = 0; index < 3; index++) assert.equal(readAgentTranscript('codex', '/parallel', `worker-${index}`)?.length, 30)
})


test('a stale append buffer cannot overwrite a newly restored transcript', () => {
  const stale = [...savedTurn]
  writeAgentTranscript('codex', '/work', 'conflict', stale)
  const fresh = [message('user', 'external update')]
  writeAgentTranscript('codex', '/work', 'conflict', fresh)
  stale.push(message('agent', 'late response'))
  assert.equal(writeAgentTranscript('codex', '/work', 'conflict', stale), false)
  assert.deepEqual(readAgentTranscript('codex', '/work', 'conflict'), fresh)
})
