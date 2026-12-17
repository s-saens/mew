import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-usage-limit-'))
process.env.MEW_WORKSPACE = root
process.env.MEW_DATA_DIR = path.join(root, 'data')
const { AgentSession } = await import('./agentAcp.ts')
const { runWithAgentAccount } = await import('./agent-account-settings.ts')
const { addScheduledPrompt, readScheduledPrompts, removeScheduledPrompt, writeScheduledPrompts } = await import('./agent-scheduled-store.ts')
const { terminalUsageLimitMessage, usageLimitContinuationPrompt, usageLimitResetAt } = await import('./agent-usage-limit.ts')
const { accessIssueFromError } = await import('../shared/agent-access.ts')
const sdk = import.meta.resolve('@agentclientprotocol/sdk')
type AgentEvent = import('./agentAcp.ts').AgentEvent

const codexLimit = "You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again in 2 hours 5 minutes."

test('reset times are read from Codex and Claude usage-limit messages', () => {
  const now = new Date(2026, 11, 17, 15, 0, 30)
  const at = (text: string) => usageLimitResetAt(text, now)?.getTime() ?? null
  const local = (...parts: number[]) => new Date(parts[0], parts[1], parts[2], parts[3], parts[4]).getTime() + 60_000
  assert.equal(at("You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 5:20 PM."), local(2026, 11, 17, 17, 20))
  assert.equal(at("You've hit your usage limit. Try again at Dec 19th, 2026 9:05 AM."), local(2026, 11, 19, 9, 5))
  assert.equal(at('You’ve hit your limit · resets 5pm (Asia/Seoul)'), local(2026, 11, 17, 17, 0))
  assert.equal(at('5-hour limit reached ∙ resets 2am'), local(2026, 11, 18, 2, 0), 'an earlier clock time is tomorrow')
  assert.equal(at('try again at 2:40 PM'), now.getTime() + 60_000, 'a slightly stale time retries now')
  assert.equal(at(codexLimit), now.getTime() + (2 * 60 + 5) * 60_000 + 60_000)
  assert.equal(at('Claude AI usage limit reached|1798000000'), 1798000000_000 + 60_000)
  assert.equal(at("You've hit your usage limit. Try again later."), null)
  assert.equal(at('usage limit reached on 3 projects'), null, 'a bare number is not a clock time')
})

test('usage-limit wording maps to quota_exhausted and standalone notices are detected', () => {
  assert.equal(accessIssueFromError({ code: -32603, message: 'Internal error', data: { message: codexLimit, codexErrorInfo: 'usageLimitExceeded' } }), 'quota_exhausted')
  assert.equal(accessIssueFromError('You’ve hit your limit · resets 5pm'), 'quota_exhausted')
  assert.equal(accessIssueFromError('rate limit reached'), null)
  assert.equal(terminalUsageLimitMessage('Working…\nYou’ve hit your limit · resets 5pm'), 'You’ve hit your limit · resets 5pm')
  assert.equal(terminalUsageLimitMessage('The CLI said "You\'ve hit your usage limit" earlier.'), null)
})

async function until(check: () => boolean) {
  const deadline = Date.now() + 5_000
  while (!check()) {
    assert.ok(Date.now() < deadline, 'timed out waiting for the session')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

/** The first prompt fails with Codex's usage-limit error when `limit` is true. */
async function fixture(t: test.TestContext, limit: boolean) {
  const dir = fs.mkdtempSync(path.join(root, 'case-'))
  const account = `${path.basename(dir)}@limit.test`.toLowerCase()
  const log = path.join(dir, 'prompts.jsonl')
  const stub = path.join(dir, 'adapter.mjs')
  fs.writeFileSync(stub, `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION, RequestError } from ${JSON.stringify(sdk)};
import { Readable, Writable } from 'node:stream';
import fs from 'node:fs';
let calls=0;
new AgentSideConnection(conn=>({
 initialize:async()=>({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{}}),
 newSession:async()=>({sessionId:'limit-session'}),
 authenticate:async()=>({}),cancel:async()=>{},
 prompt:async({sessionId,prompt})=>{
  calls++;fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(prompt[0].text)+'\\n');
  if(${limit} && calls===1){
    await conn.sessionUpdate({sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:${JSON.stringify(codexLimit)}}}});
    throw RequestError.internalError({message:${JSON.stringify(codexLimit)},codexErrorInfo:'usageLimitExceeded'});
  }
  return {stopReason:'end_turn'};
 }
}),ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
`)
  const budget = { source: 'fixture', total: 8 * 1024 ** 3, available: 4 * 1024 ** 3 }
  const session = await runWithAgentAccount(account, () => AgentSession.start('codex', { cmd: process.execPath, args: [stub] }, dir,
    30_000, undefined, () => [budget]))
  const events: AgentEvent[] = []
  session.attach(event => events.push(event))
  t.after(async () => { await session.disposeAndWait(); writeScheduledPrompts([]); fs.rmSync(dir, { recursive: true, force: true }) })
  const meta = () => {
    const event = events.findLast(event => event.type === 'meta')
    return event?.type === 'meta' ? event.meta : assert.fail('missing session meta')
  }
  const prompts = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as string) : []
  const schedule = (text: string, minutes: number) => addScheduledPrompt({ account, runtime: 'codex', tab: 'tab-1', cwd: dir, sessionId: 'limit-session', text, skills: [], at: new Date(Date.now() + minutes * 60_000).toISOString() })
  return { session, events, meta, prompts, schedule }
}

test('a scheduled slot holds later messages until it is sent or moved below them', { timeout: 10_000 }, async t => {
  const { session, meta, prompts, schedule } = await fixture(t, false)
  const job = schedule('K', 120)
  session.bindSchedules('tab-1')
  session.prompt('Q')
  await until(() => meta().queued.length === 2)
  assert.deepEqual(meta().queued, ['K', 'Q'])
  assert.deepEqual(meta().queuedKinds, ['scheduled', 'prompt'])
  assert.deepEqual(meta().queuedScheduled, [{ id: job.id, at: job.at }, null])
  assert.deepEqual(prompts(), [], 'Q waits behind the scheduled slot')

  session.moveQueued(1, 0)
  await until(() => prompts().length === 1 && !session.busy)
  assert.deepEqual(prompts(), ['Q'])
  assert.deepEqual(meta().queued, ['K'])

  session.prompt('R')
  // The server sends K at its time; it runs in its slot, then R follows.
  session.prompt('K', 'K', [], [], undefined, true, undefined, undefined, job.id)
  removeScheduledPrompt(job.id)
  await until(() => prompts().length === 3 && !session.busy && meta().queued.length === 0)
  assert.deepEqual(prompts(), ['Q', 'K', 'R'])

  const cancelled = schedule('later', 30)
  session.syncScheduled()
  assert.deepEqual(meta().queued, ['later'])
  session.unqueue(0)
  assert.equal(readScheduledPrompts().some(saved => saved.id === cancelled.id), false, 'removing the slot cancels the schedule')
})

test('a usage-limit failure schedules a continuation ahead of queued messages', { timeout: 10_000 }, async t => {
  const { session, events, meta, prompts } = await fixture(t, true)
  session.bindSchedules('tab-1')
  session.prompt('A')
  session.prompt('B')
  session.prompt('C')
  await until(() => !session.busy && meta().queued.length === 3)
  assert.deepEqual(prompts(), ['A'], 'B and C are not sent into the exhausted limit')
  assert.deepEqual(meta().queued, [usageLimitContinuationPrompt, 'B', 'C'])
  assert.equal(meta().accessIssue, null, 'the continuation slot holds the queue instead of a manual hold')
  const [job] = readScheduledPrompts()
  assert.equal(job.text, usageLimitContinuationPrompt)
  assert.ok(Math.abs(Date.parse(job.at) - (Date.now() + (2 * 60 + 6) * 60_000)) < 10_000)
  assert.ok(events.some(event => event.type === 'error' && event.accessIssue === 'quota_exhausted' && event.message.includes('예약했습니다')))

  session.prompt(job.text, job.text, [], [], undefined, true, undefined, undefined, job.id)
  await until(() => prompts().length === 4 && !session.busy && meta().queued.length === 0)
  assert.deepEqual(prompts(), ['A', usageLimitContinuationPrompt, 'B', 'C'])
})
