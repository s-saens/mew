import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-background-session-'))
process.env.MEW_WORKSPACE = root
process.env.MEW_DATA_DIR = path.join(root, 'data')
const { AgentSession } = await import('./agentAcp.ts')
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
