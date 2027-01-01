import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-background-session-'))
process.env.MEW_WORKSPACE = root
process.env.MEW_DATA_DIR = path.join(root, 'data')
const { AgentSession } = await import('./agentAcp.ts')
const { sharedMcpDirectory } = await import('./shared-mcp.ts')
const { markSharedMcpConnected } = await import('./shared-mcp-oauth.ts')
type AgentEvent = import('./agentAcp.ts').AgentEvent
const sdk = import.meta.resolve('@agentclientprotocol/sdk')

async function until(check: () => boolean, label: string) {
  const deadline = Date.now() + 5_000
  while (!check()) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${label}`)
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

test('background tasks keep the session alive and a runtime follow-up turn holds the FIFO queue', { timeout: 15_000 }, async t => {
  const dir = fs.mkdtempSync(path.join(root, 'case-'))
  const log = path.join(dir, 'prompts.jsonl')
  const finish = path.join(dir, 'finish')
  const release = path.join(dir, 'release')
  const stub = path.join(dir, 'adapter.mjs')
  // Mirrors the Claude preload's notifications: a background task outlives the prompt, then the
  // runtime wakes itself (running → reply → idle) without a client session/prompt.
  fs.writeFileSync(stub, `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdk)};
import { Readable, Writable } from 'node:stream';
import fs from 'node:fs';
const sessionId='bg-session';
const wait=async file=>{while(!fs.existsSync(file))await new Promise(resolve=>setTimeout(resolve,5))};
new AgentSideConnection(conn=>{
 const state=value=>conn.extNotification('_mew/session_state',{sessionId,state:value});
 const tasks=list=>conn.extNotification('_mew/background_tasks',{sessionId,tasks:list});
 const reply=text=>conn.sessionUpdate({sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}});
 return {
  initialize:async()=>({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{}}),
  newSession:async()=>({sessionId}),
  cancel:async()=>{},
  prompt:async({prompt})=>{
   fs.appendFileSync(${JSON.stringify(log)},prompt[0].text+'\\n');
   await state('running');
   if(prompt[0].text==='start'){
    await tasks([{id:'b1',kind:'local_bash',description:'npm test'}]);
    void wait(${JSON.stringify(finish)}).then(async()=>{
     await tasks([]);await state('running');await reply('follow-up');
     await wait(${JSON.stringify(release)});await state('idle');
    });
   }
   await reply('done:'+prompt[0].text);
   setTimeout(()=>void state('idle'),0);
   return {stopReason:'end_turn'};
  },
 };
},ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
`)
  const session = await AgentSession.start('codex', { cmd: process.execPath, args: [stub] }, dir, 50)
  const events: AgentEvent[] = []
  let detach = session.attach(event => events.push(event))
  t.after(async () => { detach(); await session.disposeAndWait(); fs.rmSync(dir, { recursive: true, force: true }) })
  const meta = () => {
    const event = events.findLast(event => event.type === 'meta')
    return event?.type === 'meta' ? event.meta : assert.fail('missing session meta')
  }
  const prompts = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []

  session.prompt('start')
  await until(() => !session.busy && meta().backgroundTasks?.length === 1, 'background task meta')
  assert.deepEqual(meta().backgroundTasks?.map(({ id, kind, description }) => ({ id, kind, description })),
    [{ id: 'b1', kind: 'local_bash', description: 'npm test' }])
  assert.equal(events.filter(event => event.type === 'turn_start').length, 1, 'prompt-owned running state is not a follow-up')

  detach()
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.equal(session.disposed, false, 'idle shutdown waits for live background tasks')
  detach = session.attach(event => events.push(event))

  fs.writeFileSync(finish, '')
  await until(() => meta().busy && events.filter(event => event.type === 'turn_start').length === 2, 'runtime follow-up turn')
  assert.deepEqual(meta().backgroundTasks, [])
  session.prompt('queued')
  assert.deepEqual(meta().queued, ['queued'], 'user messages wait behind the follow-up turn')
  assert.deepEqual(prompts(), ['start'])

  fs.writeFileSync(release, '')
  await until(() => !session.busy && prompts().length === 2 && meta().queued.length === 0, 'queued prompt after follow-up')
  const order = events.flatMap(event => event.type === 'turn_end' ? ['end']
    : event.type === 'update' && event.update.sessionUpdate === 'agent_message_chunk' && event.update.content.type === 'text' ? [event.update.content.text]
      : event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk' && event.update.content.type === 'text' ? [`user:${event.update.content.text}`] : [])
  assert.deepEqual(order, ['user:start', 'done:start', 'end', 'follow-up', 'end', 'user:queued', 'done:queued', 'end'])

  detach()
  await until(() => session.disposed, 'idle shutdown after background tasks end')
})

test('immediate follow-up during async prompt settings cleanup is not dropped and reports live progress', { timeout: 15_000 }, async t => {
  const dir = fs.mkdtempSync(path.join(root, 'race-'))
  const log = path.join(dir, 'prompts.jsonl')
  const finish = path.join(dir, 'finish')
  const stub = path.join(dir, 'adapter.mjs')
  fs.writeFileSync(stub, `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdk)};
import { Readable, Writable } from 'node:stream';
import fs from 'node:fs';
const sessionId='race-session';
const wait=async file=>{while(!fs.existsSync(file))await new Promise(resolve=>setTimeout(resolve,5))};
let setModelCalls=0;
new AgentSideConnection(conn=>{
 const state=value=>conn.extNotification('_mew/session_state',{sessionId,state:value});
 const tasks=list=>conn.extNotification('_mew/background_tasks',{sessionId,tasks:list});
 const progress=patch=>conn.extNotification('_mew/background_task_progress',{sessionId,...patch});
 const reply=text=>conn.sessionUpdate({sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}});
 return {
  initialize:async()=>({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{}}),
  newSession:async()=>({
   sessionId,
   models:{currentModelId:'default',availableModels:[{modelId:'default',name:'Default'},{modelId:'fast',name:'Fast'}]},
  }),
  unstable_setSessionModel:async()=>{
   setModelCalls++;
   if(setModelCalls===2){
    // Simulate async settings restoration in #run().finally() while the runtime immediately wakes for a follow-up!
    await new Promise(resolve=>setTimeout(resolve,60));
   }
   return {};
  },
  cancel:async()=>{},
  prompt:async({prompt})=>{
   fs.appendFileSync(${JSON.stringify(log)},prompt[0].text+'\\n');
   await state('running');
   if(prompt[0].text==='start'){
    await tasks([{id:'t1',kind:'local_agent',description:'Run browser UI test'}]);
    await progress({id:'t1',lastTool:'Bash',progress:'Running Playwright checks',toolUses:2});
    setTimeout(async()=>{
     await state('running');
     await reply('follow-up-during-finally');
     await wait(${JSON.stringify(finish)});
     await tasks([]);
     await state('idle');
    },10);
   }
   await reply('done:'+prompt[0].text);
   return {stopReason:'end_turn'};
  },
 };
},ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
`)
  const session = await AgentSession.start('codex', { cmd: process.execPath, args: [stub] }, dir, 500)
  const events: AgentEvent[] = []
  const detach = session.attach(event => events.push(event))
  t.after(async () => { detach(); await session.disposeAndWait(); fs.rmSync(dir, { recursive: true, force: true }) })
  const meta = () => {
    const event = events.findLast(event => event.type === 'meta')
    return event?.type === 'meta' ? event.meta : assert.fail('missing session meta')
  }
  const prompts = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []

  // Override model so #run() enters async settings restoration in finally().
  session.prompt('start', undefined, undefined, undefined, { model: 'Fast', modelId: 'fast', thinking: '', permission: '' })
  await until(() => events.filter(event => event.type === 'turn_start').length === 2, 'follow-up turn during finally')
  assert.equal(meta().busy, true)
  assert.equal(meta().backgroundTasks?.[0]?.lastTool, 'Bash')
  assert.equal(meta().backgroundTasks?.[0]?.progress, 'Running Playwright checks')
  assert.equal(meta().backgroundTasks?.[0]?.toolUses, 2)

  // Queued prompt must wait behind the follow-up turn even after finally() resolves.
  session.prompt('next')
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.deepEqual(prompts(), ['start'])

  fs.writeFileSync(finish, '')
  await until(() => !session.busy && prompts().length === 2, 'queued prompt after race follow-up')
  const order = events.flatMap(event => event.type === 'turn_end' ? ['end']
    : event.type === 'update' && event.update.sessionUpdate === 'agent_message_chunk' && event.update.content.type === 'text' ? [event.update.content.text]
      : event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk' && event.update.content.type === 'text' ? [`user:${event.update.content.text}`] : [])
  assert.deepEqual(order, ['user:start', 'done:start', 'end', 'follow-up-during-finally', 'end', 'user:next', 'done:next', 'end'])
})

test('unsolicited between-turn updates without session_state form an implicit follow-up turn and hold the queue', { timeout: 15_000 }, async t => {
  const dir = fs.mkdtempSync(path.join(root, 'implicit-'))
  const log = path.join(dir, 'prompts.jsonl')
  const trigger = path.join(dir, 'trigger')
  const stub = path.join(dir, 'adapter.mjs')
  fs.writeFileSync(stub, `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdk)};
import { Readable, Writable } from 'node:stream';
import fs from 'node:fs';
const sessionId='implicit-session';
const wait=async file=>{while(!fs.existsSync(file))await new Promise(resolve=>setTimeout(resolve,5))};
new AgentSideConnection(conn=>{
 const reply=text=>conn.sessionUpdate({sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}});
 return {
  initialize:async()=>({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{}}),
  newSession:async()=>({sessionId}),
  cancel:async()=>{},
  prompt:async({prompt})=>{
   fs.appendFileSync(${JSON.stringify(log)},prompt[0].text+'\\n');
   if(prompt[0].text==='kick'){
    if (!prompt.some(block=>block.text?.includes('wait or status tool'))) throw new Error('missing background completion guidance');
    void wait(${JSON.stringify(trigger)}).then(async()=>{
     await conn.sessionUpdate({sessionId,update:{sessionUpdate:'tool_call',toolCallId:'open',kind:'execute',title:'background check',status:'in_progress'}});
     await reply('async-part-1');
     await new Promise(resolve=>setTimeout(resolve,40));
     await reply('async-part-2');
    });
   }
   await reply('ack:'+prompt[0].text);
   return {stopReason:'end_turn'};
  },
 };
},ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
`)
  const session = await AgentSession.start('codex', { cmd: process.execPath, args: [stub] }, dir, 500)
  session.implicitFollowUpIdleMs = 120
  const events: AgentEvent[] = []
  const detach = session.attach(event => events.push(event))
  t.after(async () => { detach(); await session.disposeAndWait(); fs.rmSync(dir, { recursive: true, force: true }) })
  const prompts = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []

  session.prompt('kick')
  await until(() => !session.busy, 'initial turn done')
  fs.writeFileSync(trigger, '')
  await until(() => events.filter(event => event.type === 'turn_start').length === 2, 'implicit follow-up started')
  assert.equal(session.busy, true)
  session.prompt('after')
  assert.deepEqual(prompts(), ['kick'], 'queued prompt waits for implicit follow-up quiescence')

  await until(() => !session.busy && prompts().length === 2, 'implicit follow-up settled and drained queue')
  const order = events.flatMap(event => event.type === 'turn_end' ? ['end']
    : event.type === 'update' && event.update.sessionUpdate === 'agent_message_chunk' && event.update.content.type === 'text' ? [event.update.content.text]
      : event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk' && event.update.content.type === 'text' ? [`user:${event.update.content.text}`] : [])
  assert.deepEqual(order, ['user:kick', 'ack:kick', 'end', 'async-part-1', 'async-part-2', 'end', 'user:after', 'ack:after', 'end'])
})

test('persisted Antigravity execute tools stay visible across turn_end and block hibernation until completion', { timeout: 15_000 }, async t => {
  const dir = fs.mkdtempSync(path.join(root, 'agy-bg-'))
  const finish = path.join(dir, 'finish')
  const stub = path.join(dir, 'adapter.mjs')
  fs.writeFileSync(stub, `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdk)};
import { Readable, Writable } from 'node:stream';
import fs from 'node:fs';
const sessionId='agy-session';
const wait=async file=>{while(!fs.existsSync(file))await new Promise(resolve=>setTimeout(resolve,5))};
new AgentSideConnection(conn=>{
 return {
  initialize:async()=>({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{loadSession:true}}),
  newSession:async()=>({sessionId}),
  loadSession:async()=>({}),
  cancel:async()=>{},
  prompt:async()=>{
   await conn.sessionUpdate({sessionId,update:{sessionUpdate:'tool_call',toolCallId:'exec-1',kind:'execute',title:'npm run test:e2e',status:'in_progress'}});
   await conn.sessionUpdate({sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Running tests in background.'}}});
   void wait(${JSON.stringify(finish)}).then(async()=>{
    await conn.sessionUpdate({sessionId,update:{sessionUpdate:'tool_call_update',toolCallId:'exec-1',status:'completed'}});
   });
   return {stopReason:'end_turn'};
  },
 };
},ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
`)
  const session = await AgentSession.start('antigravity', { cmd: process.execPath, args: [stub] }, dir, 500)
  session.hibernateAfterMs = 60
  const events: AgentEvent[] = []
  const detach = session.attach(event => events.push(event))
  t.after(async () => { detach(); await session.disposeAndWait(); fs.rmSync(dir, { recursive: true, force: true }) })
  const meta = () => {
    const event = events.findLast(event => event.type === 'meta')
    return event?.type === 'meta' ? event.meta : assert.fail('missing session meta')
  }

  session.prompt('run')
  await until(() => !session.busy, 'prompt finished')
  const turnEnd = events.findLast(event => event.type === 'turn_end')
  assert.equal(turnEnd?.type, 'turn_end')
  assert.deepEqual(turnEnd?.type === 'turn_end' ? turnEnd.activeBackgroundToolIds : [], ['exec-1'])
  assert.deepEqual(meta().backgroundTasks?.map(({ id, description }) => ({ id, description })), [
    { id: 'exec-1', description: 'npm run test:e2e' },
  ])

  // A Mew MCP change would restart the adapter for the next prompt, but not while it owns a task.
  const registry = sharedMcpDirectory()
  fs.mkdirSync(registry, { recursive: true })
  fs.writeFileSync(path.join(registry, 'servers.json'), JSON.stringify({ mcpServers: { late: { url: 'https://late.example.test/mcp' } } }))
  t.after(() => fs.rmSync(registry, { recursive: true, force: true }))
  markSharedMcpConnected(registry, 'late')
  session.prompt('again')
  await until(() => events.filter(event => event.type === 'turn_end').length === 2 && !session.busy, 'second prompt finished')
  assert.deepEqual(meta().mcpServers, [], 'the adapter and its background task are kept')

  // Wait past hibernateAfterMs: persisted execute tool must keep adapter alive.
  await new Promise(resolve => setTimeout(resolve, 150))
  assert.equal(session.hibernated, false, 'persisted background execute tool blocks hibernation')

  // Completing the background tool clears meta.backgroundTasks and allows hibernation without spawning a fake turn.
  fs.writeFileSync(finish, '')
  await until(() => (meta().backgroundTasks?.length ?? 0) === 0, 'background execute tool completed')
  assert.equal(events.filter(event => event.type === 'turn_start').length, 2, 'completing a background tool alone does not open an empty turn')
  await until(() => session.hibernated, 'hibernates once background tool finishes')
})
