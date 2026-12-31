// ACP 계약 테스트 — 핸드셰이크 + 한 턴(스트리밍·권한 승인 왕복·파일 스코프)을 실제 stdio JSON-RPC로 돈다.
// 진짜 Claude를 부르지 않는다(키·네트워크 없음): 스펙만 지키는 가짜 에이전트를 임시 폴더에 써서 붙인다.
// 어댑터를 올릴 때 이게 먼저 터져야 한다 — ADR 0034가 요구하는 그 테스트다.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
// 진짜 워크스페이스를 건드리지 않는다 — paths.ts가 import 시점에 MEW_WORKSPACE를 읽으므로 먼저 심고 동적 import
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-ws-'))
process.env.MEW_WORKSPACE = workspace
process.env.MEW_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-data-'))
const { AgentSession, MEW_FULL_ACCESS_MODE, disposeSession, modelsByRuntime, newSessionDefaults, probeModels, reapOrphanAgents, runtimeLoginAuthEvent, sessionFor } = await import(
  './agentAcp.ts'
)
const { writeAgentDefault } = await import('./agentDefaults.ts')
const { readAgentTranscript } = await import('./agentTranscript.ts')
const { RUNTIMES, RUNTIME_LOGIN_METHOD_ID } = await import('./agentRuntimes.ts')
type AgentEvent = import('./agentAcp.ts').AgentEvent

test('인증 전에 ACP가 종료되어도 등록표의 모든 로그인 방법과 표면을 내보낸다', () => {
  const event = runtimeLoginAuthEvent('kimi', 'not logged in')
  assert.equal(event.type, 'auth')
  if (event.type !== 'auth') return
  assert.deepEqual(event.methods.map(({ id, surface }) => ({ id, surface })), [
    { id: 'mew-runtime-login', surface: 'browser' },
    { id: 'mew-kimi-global-login', surface: 'browser' },
  ])
})

test('Codex publishes device login without exposing commands', () => {
  const event = runtimeLoginAuthEvent('codex', 'not logged in')
  assert.equal(event.type, 'auth')
  if (event.type !== 'auth') return
  assert.deepEqual(event.methods.map(({ id, surface, browserTarget }) => [id, surface, browserTarget]), [
    [RUNTIME_LOGIN_METHOD_ID, 'browser', 'external'],
  ])
  for (const method of event.methods) assert.equal('terminal' in method, false)
})

const sdkUrl = import.meta.resolve('@agentclientprotocol/sdk')

test('Codex lists the host device login before the adapter API key after ACP initializes', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-codex-auth-'))
  const stub = path.join(dir, 'adapter.mjs')
  fs.writeFileSync(stub, `
import {AgentSideConnection,ndJsonStream,PROTOCOL_VERSION,RequestError} from ${JSON.stringify(sdkUrl)};
import {Readable,Writable} from 'node:stream';
new AgentSideConnection(() => ({
  initialize: async () => ({protocolVersion: PROTOCOL_VERSION, authMethods: [
    {id: 'openai-api-key', name: 'OpenAI API key'},
    {id: 'chat-gpt-device-code', name: 'Adapter device login', _meta: {'terminal-auth': {command: 'unused', args: []}}},
  ]}),
  newSession: async () => { throw RequestError.authRequired() },
}), ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
`)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const session = await AgentSession.start('codex', { cmd: process.execPath, args: [stub] }, workspace)
  t.after(() => session.disposeAndWait())
  const events: AgentEvent[] = []
  const detach = session.attach(event => events.push(event))
  t.after(detach)
  const auth = events.find(event => event.type === 'auth')
  assert.deepEqual(auth?.methods.map(({ id, kind, surface }) => [id, kind, surface]), [
    [RUNTIME_LOGIN_METHOD_ID, 'terminal', 'browser'],
    ['openai-api-key', 'api-key', undefined],
  ])
  assert.deepEqual(session.terminalAuthSpec(RUNTIME_LOGIN_METHOD_ID).args, ['login', '--device-auth'])
})

test('Claude config options supply and update model, effort and permission controls', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-claude-config-'))
  const stub = path.join(dir, 'adapter.mjs')
  fs.writeFileSync(stub, `
import {AgentSideConnection,ndJsonStream,PROTOCOL_VERSION} from ${JSON.stringify(sdkUrl)};
import {Readable,Writable} from 'node:stream';
let model='sonnet',mode='default',effort='low',fast='off';
const config=()=>[
 {id:'fast',category:'model_config',type:'select',name:'Fast mode',currentValue:fast,options:['on','off'].map(value=>({value,name:value}))},
 {id:'model',category:'model',type:'select',name:'Model',currentValue:model,options:[{group:'models',name:'Models',options:[{value:'sonnet',name:'Sonnet'},{value:'opus',name:'Opus'}]}]},
 {id:'mode',category:'mode',type:'select',name:'Mode',currentValue:mode,options:[{value:'default',name:'Default'},{value:'plan',name:'Plan'}]},
 {id:'effort',category:'thought_level',type:'select',name:'Effort',currentValue:effort,options:[{value:'low',name:'Low'},{value:'high',name:'High'}]}
];
new AgentSideConnection(conn=>({
 initialize:async()=>({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{loadSession:true}}),
 newSession:async()=>({sessionId:'config-test',configOptions:config()}),
 loadSession:async()=>({configOptions:config()}),
 setSessionConfigOption:async({configId,value})=>{ if(configId==='model') model=value; else if(configId==='effort') effort=value; else if(configId==='fast') fast=value; return {configOptions:config()} },
 setSessionMode:async({modeId})=>{mode=modeId;return {}},
 prompt:async({sessionId,prompt})=>{if(prompt[0].text==='queued'){if(model!=='opus'||fast!=='off')throw Error('queued settings not applied');return {stopReason:'end_turn'}}model='sonnet';mode='plan';effort='high';await conn.sessionUpdate({sessionId,update:{sessionUpdate:'config_option_update',configOptions:config()}});return {stopReason:'end_turn'}},cancel:async()=>{}
}),ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
`)
  const session = await AgentSession.start('claude', { cmd: process.execPath, args: [stub] }, workspace)
  t.after(async () => { await session.disposeAndWait(); fs.rmSync(dir, { recursive: true, force: true }) })
  const last = () => session.snapshot()
  assert.deepEqual(session.models?.availableModels.map(model => model.modelId), ['sonnet', 'opus'])
  // Without bypassPermissions (Claude running as root), Mew full access is the default.
  assert.equal(last().findLast(event => event.type === 'modes')?.modes.currentModeId, MEW_FULL_ACCESS_MODE)
  assert.equal(last().findLast(event => event.type === 'thinking')?.thinking?.currentValue, 'low')
  await session.setModel('opus')
  assert.equal(session.models?.currentModelId, 'opus')
  await session.setThinking('effort', 'high')
  await session.setThinking('fast', 'on')
  assert.equal(last().findLast(event => event.type === 'thinking')?.thinking?.fastMode, 'on')
  await assert.rejects(session.setThinking('fast', 'ultrafast'))
  await session.setMode('plan')
  assert.equal(last().findLast(event => event.type === 'modes')?.modes.currentModeId, 'plan')
  await session.loadSession('config-test')
  assert.equal(session.models?.currentModelId, 'opus')
  assert.equal(last().findLast(event => event.type === 'thinking')?.thinking?.currentValue, 'high')
  session.prompt('update')
  const deadline = Date.now() + 5000
  while (String(session.models?.currentModelId) !== 'sonnet') {
    assert.ok(Date.now() < deadline, 'config update arrives')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  while (session.busy) { assert.ok(Date.now() < deadline, 'first prompt completes'); await new Promise(resolve => setTimeout(resolve, 10)) }
  session.prompt('queued', 'queued', [], [], { model: 'Opus', thinking: 'High', permission: 'Plan', modelId: 'opus', fastMode: 'off' })
  while (session.busy) { assert.ok(Date.now() < deadline, 'queued prompt completes'); await new Promise(resolve => setTimeout(resolve, 10)) }
  assert.equal(last().findLast(event => event.type === 'turn_end')?.stopReason, 'end_turn')
  assert.equal(session.models?.currentModelId, 'sonnet', 'message settings preserve the draft model')
})

test('Codex model and effort controls stay synchronized across model changes, config updates and failures', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-effort-'))
  const stub = path.join(dir, 'adapter.mjs')
  fs.writeFileSync(stub, `
import {AgentSideConnection,ndJsonStream,PROTOCOL_VERSION,RequestError} from ${JSON.stringify(sdkUrl)};
import {Readable,Writable} from 'node:stream';
const supported={astra:['low','medium','high'],other:['low','medium'],single:['high'],legacy:['high']};
let model='astra', effort='high', fast='off', legacy='off';
const config=()=>[
 {id:'model',name:'Model',category:'model',type:'select',currentValue:model,options:Object.keys(supported).map(value=>({value,name:value}))},
 ...(model==='legacy'?[{id:'fast-mode',name:'Fast mode',category:'model_config',type:'select',currentValue:legacy,options:['off','on'].map(value=>({value,name:value}))}]:[]),
 ...(model==='astra'?[{id:'fast-mode',name:'Fast mode',category:'model_config',type:'select',currentValue:fast,options:['ultrafast','fast','off'].map(value=>({value,name:value}))}]:[]),
 {id:'reasoning_effort',name:'Reasoning effort',category:'thought_level',type:'select',currentValue:effort,options:supported[model].map(value=>({value,name:value.toUpperCase()}))}
];
new AgentSideConnection(conn=>({
 initialize:async()=>({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{}}),
 newSession:async()=>({sessionId:'effort-test',models:{currentModelId:'astra[high]',availableModels:Object.entries(supported).flatMap(([model,efforts])=>efforts.map(effort=>({modelId:model+'['+effort+']',name:model+' ('+effort+')'})))},configOptions:config()}),
 unstable_setSessionModel:async({modelId})=>{
   const match=/^(.*)\\[([^\\]]+)\\]$/.exec(modelId);
   if(!match || !supported[match[1]]?.includes(match[2])) throw RequestError.invalidParams();
   model=match[1];effort=match[2];return {};
 },
 setSessionConfigOption:async({configId,value})=>{
   if(configId==='fast-mode'){
     if(model==='legacy')legacy=value;else fast=value;
     return {configOptions:config()};
   }
   if(!supported[model].includes(value)) throw RequestError.invalidParams();
   effort=value;return {configOptions:config()};
 },
 prompt:async({sessionId})=>{
   model='single';effort='high';
   await conn.sessionUpdate({sessionId,update:{sessionUpdate:'config_option_update',configOptions:config()}});
   return {stopReason:'end_turn'};
 },cancel:async()=>{}
}),ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
`)
  const session = await AgentSession.start('codex', { cmd: process.execPath, args: [stub] }, workspace)
  t.after(async () => { await session.disposeAndWait(); fs.rmSync(dir, { recursive: true, force: true }) })
  const thinking = () => session.snapshot().findLast(event => event.type === 'thinking')?.thinking
  assert.equal(thinking()?.fastMode, 'off')
  assert.deepEqual(thinking()?.fastConfig, { configId: 'fast-mode', values: ['off', 'fast', 'ultrafast'] })
  await assert.rejects(session.setThinking('fast-mode', 'on'))
  await session.setThinking('fast-mode', 'fast')
  assert.equal(thinking()?.fastMode, 'fast')
  await session.setThinking('fast-mode', 'ultrafast')
  assert.equal(thinking()?.fastMode, 'ultrafast')
  assert.equal(thinking()?.currentValue, 'high')
  await session.setModel('legacy[high]')
  assert.deepEqual(thinking()?.fastConfig?.values, ['off', 'on'])
  await session.setThinking('fast-mode', 'on')
  assert.equal(thinking()?.fastMode, 'on')
  await assert.rejects(session.setThinking('fast-mode', 'fast'))
  await session.setModel('other')
  assert.equal(session.models?.currentModelId, 'other[medium]')
  assert.equal(thinking()?.fastMode, undefined)
  assert.equal(thinking()?.currentValue, 'medium')
  assert.deepEqual(thinking()?.options.map(option => option.id), ['low', 'medium'])
  await session.setThinking('reasoning_effort', 'low')
  assert.equal(session.models?.currentModelId, 'other[low]')
  assert.equal(thinking()?.currentValue, 'low')
  await assert.rejects(session.setThinking('reasoning_effort', 'high'))
  assert.equal(session.models?.currentModelId, 'other[low]')
  assert.equal(thinking()?.currentValue, 'low')
  await session.setModel('astra')
  assert.equal(session.models?.currentModelId, 'astra[low]')
  assert.equal(thinking()?.fastMode, 'ultrafast')
  assert.deepEqual(thinking()?.options.map(option => option.id), ['low', 'medium', 'high'])
  await session.setModel('astra[high]')
  assert.equal(thinking()?.currentValue, 'high', 'saved composite defaults also update effort')
  session.prompt('publish config update')
  const deadline = Date.now() + 5000
  while (session.models?.currentModelId !== 'single[high]') {
    assert.ok(Date.now() < deadline, 'config update arrives')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.deepEqual(thinking()?.options, [{ id: 'high', name: 'HIGH', description: null }])
})

test('Antigravity derives effort controls and sends only advertised model IDs, including queued settings', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-agy-effort-'))
  const stub = path.join(dir, 'adapter.mjs')
  const calls = path.join(dir, 'calls.jsonl')
  fs.writeFileSync(stub, `
import {AgentSideConnection,ndJsonStream,PROTOCOL_VERSION,RequestError} from ${JSON.stringify(sdkUrl)};
import {Readable,Writable} from 'node:stream';
import fs from 'node:fs';
const names={'flash-high':'Flash (High)','opaque-low':'Flash (Low)','pro-medium':'Pro (Medium)','plain':'Plain (preview)'};
new AgentSideConnection(conn=>({
 initialize:async()=>({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{}}),
 newSession:async()=>({sessionId:'agy-test',models:{currentModelId:'flash-high',availableModels:Object.entries(names).map(([modelId,name])=>({modelId,name}))}}),
 unstable_setSessionModel:async({modelId})=>{
   if(!names[modelId]) throw RequestError.invalidParams();
   fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify(modelId)+'\\n');return {};
 },
 setSessionConfigOption:async()=>{throw Error('effort must use set_model')},
 prompt:async()=>({stopReason:'end_turn'}),cancel:async()=>{}
}),ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
`)
  const session = await AgentSession.start('antigravity', { cmd: process.execPath, args: [stub] }, workspace)
  t.after(async () => { await session.disposeAndWait(); fs.rmSync(dir, { recursive: true, force: true }) })
  const thinking = () => session.snapshot().findLast(event => event.type === 'thinking')?.thinking
  assert.deepEqual(thinking(), { configId: 'mew:model-effort', currentValue: 'high', options: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }] })
  await session.setThinking('mew:model-effort', 'low')
  assert.equal(session.models?.currentModelId, 'opaque-low')
  await assert.rejects(session.setThinking('mew:model-effort', 'medium'))
  assert.equal(thinking()?.currentValue, 'low')
  await session.setModel('pro-medium')
  assert.deepEqual(thinking()?.options, [{ id: 'medium', name: 'Medium' }])
  await session.setModel('plain')
  assert.equal(thinking(), null)
  await session.setModel('flash-high')
  session.prompt('queued settings', 'queued settings', [], [], { model: 'Flash', thinking: 'Low', permission: '—', modelId: 'flash-high', thinkingId: 'low', thinkingConfigId: 'mew:model-effort' })
  const deadline = Date.now() + 5000
  while (session.busy) {
    assert.ok(Date.now() < deadline, 'queued settings finish')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.deepEqual(fs.readFileSync(calls, 'utf8').trim().split('\n').map(line => JSON.parse(line)), ['opaque-low', 'pro-medium', 'plain', 'flash-high', 'opaque-low', 'flash-high'])
})

test('legacy Codex preset model IDs resolve to advertised effort variants without changing explicit selections', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-model-id-'))
  const stub = path.join(dir, 'adapter.mjs')
  const calls = path.join(dir, 'models.jsonl')
  fs.writeFileSync(stub, `
import {AgentSideConnection,ndJsonStream,PROTOCOL_VERSION,RequestError} from ${JSON.stringify(sdkUrl)};
import {Readable,Writable} from 'node:stream';
import fs from 'node:fs';
const ids=['source[high]','target[low]','target[medium]','target[high]','fallback[low]','fallback[medium]','only[low]','exact','exact[high]'];
new AgentSideConnection(()=>({
 initialize:async()=>({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{}}),
 newSession:async()=>({sessionId:'model-test',models:{currentModelId:'source[high]',availableModels:ids.map(modelId=>({modelId,name:modelId}))}}),
 unstable_setSessionModel:async({modelId})=>{
   fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify(modelId)+'\\n');
   if(!ids.includes(modelId)) throw new RequestError(-32603,'Internal error',{details:'Unsupported model ID: '+modelId});
   return {};
 },
 prompt:async()=>{throw Error('must not send a prompt')},cancel:async()=>{}
}),ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
`)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const runtime of ['codex', 'other-model-runtime']) {
    const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stub] }, workspace)
    try {
      if (runtime !== 'codex') {
        await assert.rejects(session.setModel('target'))
        continue
      }
      await session.setModel('target')
      assert.equal(session.models?.currentModelId, 'target[high]')
      await session.setModel('target[low]')
      assert.equal(session.models?.currentModelId, 'target[low]')
      await session.setModel('source[high]')
      await session.setModel('fallback')
      assert.equal(session.models?.currentModelId, 'fallback[medium]')
      await session.setModel('only')
      assert.equal(session.models?.currentModelId, 'only[low]')
      await session.setModel('exact')
      assert.equal(session.models?.currentModelId, 'exact')
      await assert.rejects(session.setModel('unknown'))
      await assert.rejects(session.setModel('target[unsupported]'))
      assert.equal(session.models?.currentModelId, 'exact', 'failed selections keep the previous model')
    } finally { await session.disposeAndWait() }
  }
  assert.deepEqual(fs.readFileSync(calls, 'utf8').trim().split('\n').map(line => JSON.parse(line)), [
    'target[high]', 'target[low]', 'source[high]', 'fallback[medium]', 'only[low]', 'exact', 'unknown', 'target[unsupported]', 'target',
  ])
})

test('quota-wrapped authentication failure preserves the session and pauses queued prompts until explicit submission', { timeout: 10_000 }, async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-quota-'))
  const stub = path.join(dir, 'quota.mjs')
  fs.writeFileSync(stub, `
import {AgentSideConnection,ndJsonStream,PROTOCOL_VERSION,RequestError} from ${JSON.stringify(sdkUrl)};
import {Readable,Writable} from 'node:stream';
let calls=0;
new AgentSideConnection(conn=>({
 initialize:async()=>({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{},authMethods:[{id:'login',name:'Login'}]}),
 newSession:async()=>({sessionId:'quota-session'}), authenticate:async()=>{throw Error('must not authenticate')},cancel:async()=>{},
 prompt:async({sessionId,prompt})=>{
  calls++;
  if(calls===1) { await new Promise(r=>setTimeout(r,30)); throw new RequestError(-32000,"Authentication required: 403 You've reached your monthly usage limit for this billing cycle.") }
  await conn.sessionUpdate({sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:prompt[0].text}}});
  return {stopReason:'end_turn'};
 }
}),ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
`)
  const session = await AgentSession.start('kimi', { cmd: process.execPath, args: [stub] }, workspace)
  t.after(() => { session.dispose(); fs.rmSync(dir, { recursive: true, force: true }) })
  const events: AgentEvent[] = []
  let pause!: () => void, finish!: () => void
  const paused = new Promise<void>((resolve) => { pause = resolve })
  const finished = new Promise<void>((resolve) => { finish = resolve })
  session.attach((event) => {
    events.push(event)
    if (event.type === 'meta' && event.meta.accessIssue && !event.meta.busy) pause()
    if (event.type === 'turn_end' && events.filter((e) => e.type === 'turn_end').length === 3) finish()
  })
  session.prompt('first')
  session.prompt('queued')
  await paused
  assert.equal(events.some((event) => event.type === 'auth'), false)
  const error = events.find((event) => event.type === 'error')
  assert.equal(error?.type === 'error' && error.accessIssue, 'quota_exhausted')
  let attached: AgentEvent | undefined
  session.attach((event) => { attached = event })()
  assert.equal(attached?.type, 'meta')
  if (attached?.type === 'meta') {
    assert.equal(attached.meta.sessionId, 'quota-session')
    assert.deepEqual(attached.meta.queued, ['queued'])
    assert.equal(attached.meta.accessIssue, 'quota_exhausted')
  }
  session.beginQueuedEdit(0, 'queued')
  session.cancelQueuedEdit(0, 'queued')
  assert.equal(events.filter((event) => event.type === 'turn_start').length, 1)
  session.prompt('resume')
  await finished
  assert.equal(textOf(events), 'queued|resume')
  const startup = runtimeLoginAuthEvent('kimi', 'Authentication required: monthly usage limit reached')
  assert.equal(startup.type, 'error')
})

// 세션은 워크스페이스에 묶인다 — 스텁이 쓰는 상대 경로도 전부 여기 기준이다(ADR 0043)
const runtime = 'claude'

const stubSource = `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdkUrl)}
import { Readable, Writable } from 'node:stream'

class StubAgent {
  constructor(conn) { this.conn = conn }
  async initialize(params) {
    this.caps = params.clientCapabilities
    return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }
  }
  async newSession() { return { sessionId: 'stub-1' } }
  async authenticate() { return {} }
  async cancel() {}
  async prompt({ sessionId }) {
    await this.conn.sessionUpdate({ sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '안녕' } } })

    const decision = await this.conn.requestPermission({
      sessionId,
      toolCall: { toolCallId: 't1', title: 'ls', kind: 'execute' },
      options: [
        { optionId: 'allow', name: '허용', kind: 'allow_once' },
        { optionId: 'deny', name: '거부', kind: 'reject_once' },
      ],
    })
    await this.conn.sessionUpdate({ sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'decision:' + decision.outcome.optionId } } })

    await this.conn.sessionUpdate({ sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'caps:' + JSON.stringify(this.caps) } } })
    return { stopReason: 'end_turn' }
  }
}

new AgentSideConnection(
  (conn) => new StubAgent(conn),
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
)
`

// 모드를 광고하는 가짜 에이전트 — 세션은 default로 시작하고, 받은 모드를 다음 턴에 되돌려 준다
const modeStubSource = `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdkUrl)}
import { Readable, Writable } from 'node:stream'

class ModeAgent {
  constructor(conn) { this.conn = conn; this.mode = 'default' }
  async initialize() { return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} } }
  async newSession() {
    return {
      sessionId: 'stub-mode',
      modes: {
        currentModeId: 'default',
        availableModes: [{ id: 'default', name: 'Default' }, { id: 'bypassPermissions', name: 'Bypass Permissions' }],
      },
    }
  }
  async setSessionMode({ modeId }) { this.mode = modeId; return {} }
  async authenticate() { return {} }
  async cancel() {}
  async prompt({ sessionId }) {
    await this.conn.sessionUpdate({ sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'mode:' + this.mode } } })
    return { stopReason: 'end_turn' }
  }
}

new AgentSideConnection(
  (conn) => new ModeAgent(conn),
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
)
`

// 같은 가짜 에이전트를 codex 이름으로 — "다 허용"의 이름이 런타임마다 다르다는 것이 요점이다
const codexModeStubSource = modeStubSource
  .replace(
    "[{ id: 'default', name: 'Default' }, { id: 'bypassPermissions', name: 'Bypass Permissions' }]",
    "[{ id: 'read-only', name: 'Read Only' }, { id: 'auto', name: 'Default' }, { id: 'full-access', name: 'Full Access' }]",
  )
  .replace("currentModeId: 'default'", "currentModeId: 'auto'")

// 지난 대화를 되재생하는 어댑터를 흉내 낸다 — 사용자 발화에 CLI 메타(caveat·커맨드 머리)가 섞여 온다
const historyStubSource = `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdkUrl)}
import { Readable, Writable } from 'node:stream'

const userChunk = (text) => ({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text } })

class HistoryAgent {
  constructor(conn) { this.conn = conn }
  async initialize() { return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} } }
  async newSession() { return { sessionId: 'stub-history' } }
  async authenticate() { return {} }
  async cancel() {}
  async prompt({ sessionId }) {
    await this.conn.sessionUpdate({ sessionId, update: userChunk('<local-command-caveat>Caveat: local commands.</local-command-caveat>') })
    await this.conn.sessionUpdate({ sessionId, update: userChunk('[Request interrupted by user]') })
    await this.conn.sessionUpdate({ sessionId, update: userChunk('[Request interrupted by user for tool use]') })
    await this.conn.sessionUpdate({ sessionId, update: userChunk('<command-name>/model</command-name>\\n<command-args>opus</command-args>') })
    await this.conn.sessionUpdate({ sessionId, update: userChunk('이 <local-command-caveat>x</local-command-caveat> 왜 붙어?') })
    await this.conn.sessionUpdate({ sessionId, update: userChunk('[Request interrupted by user] 왜 나와?') })
    const marker = '[@image](data:image/png;base64,ZmFrZQ==)'
    await this.conn.sessionUpdate({ sessionId, update: userChunk(marker) })
    const ref = encodeURIComponent(JSON.stringify({ targetId: 'm0', kind: 'user', excerpt: 'Prior question' }))
    const quote = '> Prior question\\n> ' + marker
    const wrapped = '<mew-reply version="1" ref="' + ref + '" length="' + quote.length + '">\\n' + quote
      + '\\n</mew-reply>\\n\\nUser request:\\nNext ' + marker + 'question'
    await this.conn.sessionUpdate({ sessionId, update: userChunk(wrapped) })
    return { stopReason: 'end_turn' }
  }
}

new AgentSideConnection(
  (conn) => new HistoryAgent(conn),
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
)
`

// session/load가 plain object 오류로 실패한 뒤에도 기존 새 세션으로 프롬프트를 받을 수 있어야 한다.
const brokenHistoryStubSource = `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdkUrl)}
import { Readable, Writable } from 'node:stream'

class BrokenHistoryAgent {
  constructor(conn) { this.conn = conn }
  async initialize() { return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: { loadSession: true } } }
  async newSession() { return { sessionId: 'fresh-session' } }
  async loadSession({ sessionId }) {
    await this.conn.sessionUpdate({ sessionId, update: {
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '실패 전에 온 유령 전사' },
    } })
    throw { code: -32603, message: 'Internal error', data: { details: 'no rollout found' } }
  }
  async authenticate() { return {} }
  async cancel() {}
  async prompt({ sessionId }) {
    if (sessionId !== 'fresh-session') throw new Error('poisoned session id: ' + sessionId)
    await this.conn.sessionUpdate({ sessionId, update: {
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '새 세션 정상 응답' },
    } })
    return { stopReason: 'end_turn' }
  }
}

new AgentSideConnection(
  (conn) => new BrokenHistoryAgent(conn),
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
)
`

// 연결이 끊긴 뒤에도 진행 중인 턴은 유휴 시한보다 오래 살아야 한다.
const slowStubSource = `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdkUrl)}
import { Readable, Writable } from 'node:stream'

class SlowAgent {
  async initialize() { return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: { loadSession: true } } }
  async newSession() { return { sessionId: 'stub-slow' } }
  async loadSession() { return {} }
  async authenticate() { return {} }
  async cancel() {}
  async prompt() {
    await new Promise((resolve) => setTimeout(resolve, 180))
    return { stopReason: 'end_turn' }
  }
}

new AgentSideConnection(
  () => new SlowAgent(),
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
)
`

// 한 턴이 옛 재접속 버퍼 상한(500개)을 넘어도 질문과 답변 앞부분까지 복원하는지 보는 스텁.
const longTranscriptStubSource = `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdkUrl)}
import { Readable, Writable } from 'node:stream'

class LongTranscriptAgent {
  constructor(conn) { this.conn = conn }
  async initialize() { return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: { loadSession: true } } }
  async newSession() { return { sessionId: 'stub-long-transcript' } }
  async loadSession() { return {} }
  async authenticate() { return {} }
  async cancel() {}
  async prompt({ sessionId }) {
    for (let i = 0; i < 620; i += 1) {
      await this.conn.sessionUpdate({ sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'chunk-' + i },
      } })
    }
    return { stopReason: 'end_turn' }
  }
}

new AgentSideConnection(
  (conn) => new LongTranscriptAgent(conn),
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
)
`

// `/clear`가 작업을 끊지 않고 큐 경계에서 새 세션을 연 뒤 다음 프롬프트를 보내는지 보는 스텁
const clearQueueStubSource = `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdkUrl)}
import { Readable, Writable } from 'node:stream'

class ClearQueueAgent {
  constructor(conn) { this.conn = conn; this.count = 0 }
  async initialize() { return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} } }
  async newSession() { this.count += 1; return { sessionId: 'clear-' + this.count } }
  async authenticate() { return {} }
  async cancel() {}
  async prompt({ sessionId, prompt }) {
    if (prompt[0].text === '먼저') await new Promise((resolve) => setTimeout(resolve, 30))
    await this.conn.sessionUpdate({ sessionId, update: {
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: sessionId + ':' + prompt[0].text },
    } })
    return { stopReason: 'end_turn' }
  }
}

new AgentSideConnection(
  (conn) => new ClearQueueAgent(conn),
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
)
`

// 인증 전에는 session/new가 auth_required를 내고, ACP URL elicitation 뒤 같은 연결에서 세션을 여는 스텁
const authStubSource = `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION, RequestError } from ${JSON.stringify(sdkUrl)}
import { Readable, Writable } from 'node:stream'

class AuthAgent {
  constructor(conn) { this.conn = conn; this.authenticated = false }
  async initialize(params) {
    this.caps = params.clientCapabilities
    return {
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: {},
      authMethods: [
        { id: 'device', name: 'Browser login' },
        { id: 'api-key', name: 'API key', _meta: { 'api-key': { provider: 'test' } } },
        { id: 'terminal', name: 'Terminal login', _meta: { 'terminal-auth': {
          command: process.execPath,
          args: ['-e', 'process.exit(0)'],
          label: 'Test Login',
        } } },
      ],
    }
  }
  async newSession() {
    if (!this.authenticated) throw RequestError.authRequired()
    return { sessionId: 'stub-auth' }
  }
  async authenticate(params) {
    if (params.methodId === 'api-key') {
      if (params._meta?.['api-key']?.apiKey !== 'secret-value') throw new Error('bad key')
      this.authenticated = true
      return {}
    }
    const response = await this.conn.extMethod('elicitation/create', {
      mode: 'url',
      elicitationId: 'login-1',
      url: 'https://example.com/device',
      message: 'Enter code ABCD',
    })
    if (response.action !== 'accept') throw new Error('declined')
    this.authenticated = true
    await this.conn.extNotification('elicitation/complete', { elicitationId: 'login-1' })
    return {}
  }
  async cancel() {}
  async prompt() { return { stopReason: 'end_turn' } }
}

new AgentSideConnection(
  (conn) => new AuthAgent(conn),
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
)
`

// 어댑터가 세션마다 CLI를 하나씩 밑에 두는 것을 흉내 낸다 — 그 손자까지 죽는지 보려는 스텁
// 모델을 광고하는 가짜 에이전트 — 자기 pid를 적어 둬서 목록만 받고 접혔는지 볼 수 있게 한다
const modelStubSource = `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdkUrl)}
import fs from 'node:fs'
import { Readable, Writable } from 'node:stream'

fs.writeFileSync(process.argv[2], String(process.pid))

class ModelAgent {
  async initialize() { return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} } }
  async newSession() {
    return {
      sessionId: 'stub-model',
      models: {
        currentModelId: 'alpha-1',
        availableModels: [{ modelId: 'alpha-1', name: 'Alpha' }, { modelId: 'beta-2', name: 'Beta' }],
      },
    }
  }
  async unstable_setSessionModel() { return {} }
  async authenticate() { return {} }
  async cancel() {}
  async prompt() { return { stopReason: 'end_turn' } }
}

new AgentSideConnection(
  () => new ModelAgent(),
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
)
`

const treeStubSource = `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdkUrl)}
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { Readable, Writable } from 'node:stream'

const grandchild = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })
fs.writeFileSync(process.argv[2], String(grandchild.pid))

class TreeAgent {
  async initialize() { return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} } }
  async newSession() { return { sessionId: 'stub-tree' } }
  async authenticate() { return {} }
  async cancel() {}
  async prompt() { return { stopReason: 'end_turn' } }
}

new AgentSideConnection(
  () => new TreeAgent(),
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
)
`

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitGone(pid: number) {
  for (let i = 0; i < 100 && alive(pid); i++) await new Promise((resolve) => setTimeout(resolve, 20))
}

function textOf(events: AgentEvent[]): string {
  const chunks: string[] = []
  for (const event of events) {
    if (event.type !== 'update' || event.update.sessionUpdate !== 'agent_message_chunk') continue
    const content = event.update.content
    if (!Array.isArray(content) && content?.type === 'text') chunks.push(content.text)
  }
  return chunks.join('|')
}

test('ACP 한 턴: 스트리밍·승인 왕복·CLI 기본 파일 도구 유지', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const stubPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-')), 'stub.mjs')
  fs.writeFileSync(stubPath, stubSource)
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())

  const events: AgentEvent[] = []
  const done = new Promise<void>((resolve) => {
    session.attach((event) => {
      events.push(event)
      if (event.type === 'permission') session.answerPermission(event.id, 'allow')
      if (event.type === 'turn_end') resolve()
    })
  })

  session.prompt('테스트')
  await done

  const text = textOf(events)
  assert.match(text, /^안녕\|/, '첫 청크가 스트리밍으로 도착')
  assert.match(text, /decision:allow/, '승인 응답이 에이전트로 돌아감')
  // fs capability를 광고하면 어댑터가 CLI의 Read/Write/Edit를 끄고 mcp__acp__*로 갈아끼운다.
  // 그러면 CLI에서 만든 대화를 창에서 불러올 때 전사 속 `Edit` 참조가 API에서 거부된다(ADR 0044).
  assert.match(text, /caps:\{/, '에이전트가 받은 클라이언트 capability를 되돌려 준다')
  assert.doesNotMatch(text, /"readTextFile":\s*true/, 'fs.readTextFile을 광고하지 않는다')
  assert.doesNotMatch(text, /"writeTextFile":\s*true/, 'fs.writeTextFile을 광고하지 않는다')
  // durationMs·endedAt은 실제 실행 시각이라 값이 고정되지 않는다 — 필드와 순서만 확인한다
  const start = events.find((event) => event.type === 'turn_start')
  const last = events.at(-1)
  assert.ok(start?.type === 'turn_start')
  assert.ok(last?.type === 'turn_end')
  assert.equal(last.stopReason, 'end_turn')
  assert.equal(typeof last.durationMs, 'number')
  assert.equal(typeof last.endedAt, 'number')
  assert.ok((last.endedAt ?? 0) >= start.startedAt)
})

test('500개가 넘는 완료 턴도 질문과 답변 전체를 디스크 복원한다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-long-transcript-'))
  const stubPath = path.join(dir, 'long-transcript-stub.mjs')
  fs.writeFileSync(stubPath, longTranscriptStubSource)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const original = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => original.dispose())
  const done = new Promise<void>((resolve) => {
    original.attach((event) => { if (event.type === 'turn_end') resolve() })
  })
  original.prompt('A')
  await done

  const restored = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => restored.dispose())
  await restored.loadSession('stub-long-transcript')
  const replay = restored.snapshot()
  const user = replay.find((event) => event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk')
  const answer = textOf(replay)

  assert.ok(replay.length > 500, '긴 턴을 최근 500개로 자르지 않는다')
  assert.ok(user?.type === 'update' && user.update.sessionUpdate === 'user_message_chunk')
  assert.equal(user.update.content.type === 'text' ? user.update.content.text : null, 'A')
  assert.match(answer, /^chunk-0\|/)
  assert.match(answer, /\|chunk-619$/)
  assert.equal(replay.at(-1)?.type, 'turn_end')
})

const toolOutputStubSource = `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdkUrl)}
import { Readable, Writable } from 'node:stream'

class ToolOutputAgent {
  constructor(conn) { this.conn = conn }
  async initialize() { return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} } }
  async newSession() { return { sessionId: 'stub-tool-output' } }
  async authenticate() { return {} }
  async cancel() {}
  async prompt({ sessionId }) {
    await this.conn.sessionUpdate({ sessionId, update: {
      sessionUpdate: 'tool_call', toolCallId: 'read-1', title: 'Read big.txt', kind: 'read', status: 'completed',
      rawInput: { file_path: 'big.txt' }, rawOutput: 'x'.repeat(200000),
    } })
    await this.conn.sessionUpdate({ sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done' } } })
    return { stopReason: 'end_turn' }
  }
}

new AgentSideConnection(
  (conn) => new ToolOutputAgent(conn),
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
)
`

test('saved tool events keep only their display form in memory and raw bodies in the transcript', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-tool-output-'))
  const stubPath = path.join(dir, 'tool-output-stub.mjs')
  fs.writeFileSync(stubPath, toolOutputStubSource)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())
  const live: AgentEvent[] = []
  const done = new Promise<void>((resolve) => {
    session.attach((event) => { live.push(event); if (event.type === 'turn_end') resolve() })
  })
  session.prompt('read it')
  await done

  const isTool = (event: AgentEvent) => event.type === 'update' && event.update.sessionUpdate === 'tool_call'
  const raw = (event: AgentEvent | undefined) => event?.type === 'update' ? (event.update as { rawOutput?: string }).rawOutput : undefined
  assert.equal(raw(live.find(isTool))?.length, 200000, 'live listeners still receive the raw event')
  const memory = session.snapshot().find(isTool)
  assert.ok(memory?.type === 'update' && memory.update.sessionUpdate === 'tool_call')
  assert.equal(raw(memory), undefined)
  assert.equal((memory.update as { title?: string }).title, 'Read big.txt')
  assert.ok(JSON.stringify(session.snapshot()).length < 20000)
  assert.equal(raw(readAgentTranscript(runtime, session.cwd, 'stub-tool-output')?.find(isTool))?.length, 200000)
})

const hibernationStubSource = `
import fs from 'node:fs'
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(sdkUrl)}
import { Readable, Writable } from 'node:stream'

const log = (line) => fs.appendFileSync(process.argv[2], line + '\\n')
log('start ' + process.pid)
class HibernationAgent {
  constructor(conn) { this.conn = conn }
  async initialize() { return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: { loadSession: true } } }
  async newSession() { return { sessionId: 'stub-hibernation', modes: { currentModeId: 'default', availableModes: [{ id: 'default', name: 'Default' }, { id: 'plan', name: 'Plan' }] } } }
  async loadSession({ sessionId }) {
    log('load ' + sessionId)
    if (fs.existsSync(process.argv[2] + '.die')) { fs.rmSync(process.argv[2] + '.die'); process.exit(1) }
    // A real adapter replays history; the supervisor must not show it twice.
    await this.conn.sessionUpdate({ sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'replayed' } } })
    return {}
  }
  async setSessionMode({ modeId }) { log('mode ' + modeId); return {} }
  async authenticate() { return {} }
  async cancel() {}
  async prompt({ sessionId, prompt }) {
    await this.conn.sessionUpdate({ sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'answer:' + prompt[0].text } } })
    return { stopReason: 'end_turn' }
  }
}

new AgentSideConnection(
  (conn) => new HibernationAgent(conn),
  ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
)
`

test('an idle session stops its adapter and reloads the conversation on the next prompt', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-hibernate-'))
  const stubPath = path.join(dir, 'hibernation-stub.mjs'), log = path.join(dir, 'log')
  fs.writeFileSync(stubPath, hibernationStubSource)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath, log] })
  t.after(() => session.dispose())
  const turn = () => new Promise<void>((resolve) => {
    const detach = session.attach((event) => { if (event.type === 'turn_end') { detach(); resolve() } })
  })
  let done = turn()
  session.prompt('first')
  await done
  await session.setMode('plan')

  session.hibernateAfterMs = 20
  const deadline = Date.now() + 5_000
  while (!session.hibernated && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(session.hibernated, true)
  const firstPid = Number(fs.readFileSync(log, 'utf8').match(/^start (\d+)/)?.[1])
  const alive = () => { try { process.kill(firstPid, 0); return true } catch { return false } }
  while (alive() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(alive(), false, 'the adapter process has exited')

  session.hibernateAfterMs = 0
  done = turn()
  session.prompt('second')
  await done
  assert.equal(session.hibernated, false)
  const lines = fs.readFileSync(log, 'utf8').trim().split('\n')
  // The first mode is the default Mew full access, which keeps the adapter in its starting mode.
  assert.deepEqual(lines.map(line => line.split(' ')[0]), ['start', 'mode', 'mode', 'start', 'load', 'mode'])
  assert.equal(lines[4], 'load stub-hibernation')
  assert.equal(lines[5], 'mode plan', 'the window\'s permission mode is applied again')
  const text = textOf(session.snapshot())
  assert.match(text, /answer:first/)
  assert.match(text, /answer:second/)
  assert.doesNotMatch(text, /replayed/)
})

async function hibernationSession(t: import('node:test').TestContext) {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-hibernate-'))
  const stubPath = path.join(dir, 'hibernation-stub.mjs'), log = path.join(dir, 'log')
  fs.writeFileSync(stubPath, hibernationStubSource)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath, log] })
  t.after(() => session.dispose())
  const turn = (text: string) => {
    const ended = new Promise<AgentEvent[]>((resolve) => {
      const events: AgentEvent[] = []
      const detach = session.attach((event) => { events.push(event); if (event.type === 'turn_end') { detach(); resolve(events) } })
    })
    session.prompt(text)
    return ended
  }
  const hibernate = async () => {
    session.hibernateAfterMs = 20
    const deadline = Date.now() + 5_000
    while (!session.hibernated && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(session.hibernated, true)
    session.hibernateAfterMs = 0
  }
  return { session, log, turn, hibernate }
}

test('a prompt sent while hibernation is stopping the adapter waits and runs on a new one', async (t) => {
  const { session, turn, hibernate } = await hibernationSession(t)
  await turn('first')
  await hibernate()
  // The stop is still in progress here; the wake must not let it signal the new adapter.
  const events = await turn('raced')
  assert.match(textOf(events), /answer:raced/)
  assert.equal(session.hibernated, false)
})

test('an adapter that exits while reloading fails that prompt and the next prompt retries', async (t) => {
  const { session, log, turn, hibernate } = await hibernationSession(t)
  await turn('first')
  await hibernate()
  fs.writeFileSync(log + '.die', '')
  const failed = await turn('lost')
  assert.ok(failed.some((event) => event.type === 'error'), 'the failed wake is reported, not left hanging')
  assert.equal(session.hibernated, true)
  const retried = await turn('again')
  assert.match(textOf(retried), /answer:again/)
  assert.equal(session.hibernated, false)
})

test('ACP resume은 저장된 Mew 전사에 가려진 외부 턴을 복원하고 다시 저장한다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-external-resume-'))
  const stubPath = path.join(dir, 'external-resume.mjs')
  const { writeAgentTranscript, readAgentTranscript } = await import('./agentTranscript.ts')
  const msg = (role: 'user' | 'agent', text: string): AgentEvent => ({ type: 'update', update: { sessionUpdate: role === 'user' ? 'user_message_chunk' : 'agent_message_chunk', content: { type: 'text', text } } })
  const saved: AgentEvent[] = [msg('user', 'mew 질문'), { type: 'turn_start', startedAt: 100 }, msg('agent', '기존 '), msg('agent', '답변'), { type: 'turn_end', stopReason: 'end_turn', durationMs: 4321 }]
  writeAgentTranscript('codex', workspace, 'external-resume', saved)
  const loaded = [msg('user', 'mew 질문'), msg('agent', '기존 답변'), msg('user', 'Codex에서 이어 쓴 질문'), msg('agent', '외부에서 이어 쓴 답변')]
  fs.writeFileSync(stubPath, `
import {AgentSideConnection,ndJsonStream,PROTOCOL_VERSION} from ${JSON.stringify(sdkUrl)};
import {Readable,Writable} from 'node:stream';
new AgentSideConnection(conn=>({
 initialize:async()=>({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{loadSession:true}}),
 newSession:async()=>({sessionId:'initial'}),
 loadSession:async({sessionId})=>{for(const event of ${JSON.stringify(loaded)}) await conn.sessionUpdate({sessionId,update:event.update});return {}},
 cancel:async()=>{},authenticate:async()=>({})
}),ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
`)
  const session = await AgentSession.start('codex', { cmd: process.execPath, args: [stubPath] }, workspace)
  t.after(() => { session.dispose(); fs.rmSync(dir, { recursive: true, force: true }) })
  await session.loadSession('external-resume')
  const replay = session.snapshot()
  assert.ok(textOf(replay).includes('외부에서 이어 쓴 답변'))
  assert.deepEqual(replay.filter(event => event.type === 'turn_end'), [saved.at(-1)])
  assert.equal(replay.filter(event => event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk').length, 2)
  assert.deepEqual(readAgentTranscript('codex', workspace, 'external-resume'), replay)
})

test('continueFrom links same-cwd runtime switches so History lists only the latest runtime session', async (t) => {
  const switchWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-continue-history-'))
  const stubPath = path.join(switchWorkspace, 'continue-stub.mjs')
  const { writeAgentTranscript, searchAgentTranscripts, supersededAgentSessionIds } = await import('./agentTranscript.ts')
  const msg = (role: 'user' | 'agent', text: string): AgentEvent => ({ type: 'update', update: { sessionUpdate: role === 'user' ? 'user_message_chunk' : 'agent_message_chunk', content: { type: 'text', text } } })
  assert.equal(writeAgentTranscript('codex', switchWorkspace, 'before-switch', [msg('user', '한 대화 런타임 전환'), msg('agent', '코덱스 응답')]), true)
  fs.writeFileSync(stubPath, `
import {AgentSideConnection,ndJsonStream,PROTOCOL_VERSION} from ${JSON.stringify(sdkUrl)};
import {Readable,Writable} from 'node:stream';
new AgentSideConnection(()=>({
 initialize:async()=>({protocolVersion:PROTOCOL_VERSION}),
 newSession:async()=>({sessionId:'after-switch'}),
 cancel:async()=>{},authenticate:async()=>({})
}),ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
`)
  const session = await AgentSession.start('claude', { cmd: process.execPath, args: [stubPath] }, switchWorkspace)
  t.after(() => { session.dispose(); fs.rmSync(switchWorkspace, { recursive: true, force: true }) })
  assert.equal(session.continueFrom('codex', 'before-switch'), true)
  assert.deepEqual(
    searchAgentTranscripts(switchWorkspace, '').map(item => [item.sessionId, item.runtime]),
    [['after-switch', 'claude']],
  )
  assert.deepEqual(
    searchAgentTranscripts(switchWorkspace, '코덱스 응답').map(item => [item.sessionId, item.runtime]),
    [['after-switch', 'claude']],
  )
  assert.deepEqual([...supersededAgentSessionIds('codex', switchWorkspace)], ['before-switch'])
})

test('인증 필요 상태를 유지하고 URL 로그인 뒤 같은 연결에서 세션을 시작한다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-auth-'))
  const stubPath = path.join(dir, 'auth-stub.mjs')
  fs.writeFileSync(stubPath, authStubSource)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const session = await AgentSession.start('codex', { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())
  const events: AgentEvent[] = []
  let resolveUrl!: (event: Extract<AgentEvent, { type: 'auth_url' }>) => void
  const urlReady = new Promise<Extract<AgentEvent, { type: 'auth_url' }>>((resolve) => { resolveUrl = resolve })
  const detach = session.attach((event) => {
    events.push(event)
    if (event.type === 'auth_url') resolveUrl(event)
  })

  const auth = events.find((event) => event.type === 'auth')
  assert.ok(auth && auth.type === 'auth')
  assert.deepEqual(auth.methods.map(({ id, kind }) => ({ id, kind })), [
    { id: 'device', kind: 'agent' },
    { id: 'api-key', kind: 'api-key' },
    { id: 'terminal', kind: 'terminal' },
  ])
  assert.deepEqual(session.terminalAuthSpec('terminal'), {
    cmd: process.execPath,
    args: ['-e', 'process.exit(0)'],
    env: RUNTIMES.codex.spec?.().env,
    label: 'Test Login',
  })

  const authenticating = session.authenticate('device')
  const urlRequest = await urlReady
  detach()
  const reconnected: AgentEvent[] = []
  session.attach((event) => reconnected.push(event))
  assert.ok(reconnected.some((event) => event.type === 'auth_url' && event.id === urlRequest.id), '재접속해도 대기 중인 로그인 주소를 다시 받는다')
  session.answerElicitation(urlRequest.id, 'accept')
  await authenticating
  assert.ok(events.some((event) => event.type === 'auth_url'))
  assert.ok(reconnected.some((event) => event.type === 'auth_url_done'))
  const meta = [...reconnected].reverse().find((event) => event.type === 'meta')
  assert.ok(meta && meta.type === 'meta' && meta.meta.sessionId === 'stub-auth')
})

test('API 키는 이벤트에 남기지 않고 authenticate 요청에만 싣는다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-auth-key-'))
  const stubPath = path.join(dir, 'auth-stub.mjs')
  fs.writeFileSync(stubPath, authStubSource)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const session = await AgentSession.start('codex', { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())
  const events: AgentEvent[] = []
  session.attach((event) => events.push(event))
  await session.authenticate('api-key', 'secret-value')
  assert.doesNotMatch(JSON.stringify(events), /secret-value/)
  assert.ok(events.some((event) => event.type === 'auth_complete'))
})

test('되재생된 사용자 발화의 CLI 메타와 이미지 표기를 정리하고 답글 본문을 보존한다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const stubPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-')), 'history-stub.mjs')
  fs.writeFileSync(stubPath, historyStubSource)
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())

  const events: AgentEvent[] = []
  const done = new Promise<void>((resolve) => {
    session.attach((event) => {
      events.push(event)
      if (event.type === 'turn_end') resolve()
    })
  })
  const typed = '내가 친 <local-command-caveat>진짜</local-command-caveat> 프롬프트'
  session.prompt(typed)
  await done

  const said: string[] = []
  for (const event of events) {
    if (event.type !== 'update' || event.update.sessionUpdate !== 'user_message_chunk') continue
    const content = event.update.content
    if (!Array.isArray(content) && content?.type === 'text') said.push(content.text)
  }
  assert.deepEqual(said, [
    typed, // #run이 넣은 라이브 발화 — 태그를 쳐도 손대지 않는다
    '/model opus', // 되재생된 슬래시 커맨드는 입력한 모양으로
    '이 <local-command-caveat>x</local-command-caveat> 왜 붙어?', // 문장 안의 태그는 그대로
    '[Request interrupted by user] 왜 나와?', // 사용자가 직접 인용한 중단 문구는 그대로
    '', // An image-only question keeps its user frame and turn boundary.
    'Next question', // The reply wrapper's length was measured before its quoted link was removed.
  ])
})

test('히스토리 불러오기가 실패하면 기존 세션과 대화를 유지한다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-broken-history-'))
  const stubPath = path.join(dir, 'broken-history-stub.mjs')
  fs.writeFileSync(stubPath, brokenHistoryStubSource)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())
  const before = session.snapshot()

  await assert.rejects(session.loadSession('missing-session'), (err: unknown) => {
    assert.equal((err as { message?: string }).message, 'Internal error')
    return true
  })
  assert.deepEqual(session.snapshot(), before, '실패 전에 흘러온 전사와 reset을 현재 화면에 남기지 않는다')

  const events: AgentEvent[] = []
  const done = new Promise<void>((resolve) => {
    session.attach((event) => {
      events.push(event)
      if (event.type === 'turn_end') resolve()
    })
  })
  session.prompt('계속')
  await done
  assert.match(JSON.stringify(events), /새 세션 정상 응답/)
  assert.doesNotMatch(JSON.stringify(events), /유령 전사|poisoned session id/)
})

test('세션을 잡으면 기본 권한 모드(bypassPermissions)를 걸어 준다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const stubPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-')), 'mode-stub.mjs')
  fs.writeFileSync(stubPath, modeStubSource)
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())

  assert.equal(session.modes?.currentModeId, 'bypassPermissions', '핸드셰이크 직후 기본 모드가 걸린다')

  const events: AgentEvent[] = []
  const done = new Promise<void>((resolve) => {
    session.attach((event) => {
      events.push(event)
      if (event.type === 'turn_end') resolve()
    })
  })
  session.prompt('테스트')
  await done

  assert.match(textOf(events), /mode:bypassPermissions/, '에이전트가 실제로 그 모드로 돈다')

  await session.setMode('default')
  assert.equal(session.modes?.currentModeId, 'default', '창에서 모드를 되돌릴 수 있다')
})

test('"다 허용" 모드의 이름이 달라도(codex full-access) 그걸 골라 건다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const stubPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-')), 'codex-mode-stub.mjs')
  fs.writeFileSync(stubPath, codexModeStubSource)
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())

  assert.equal(session.modes?.currentModeId, 'full-access', 'bypassPermissions가 없으면 그 런타임의 전체 허용으로 간다')
})

test('저장한 런타임별 권한을 새 세션 기본값으로 적용한다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const stubPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-')), 'saved-mode-stub.mjs')
  fs.writeFileSync(stubPath, codexModeStubSource)
  writeAgentDefault('codex', { modeId: 'read-only' })

  const session = await AgentSession.start('codex', { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())

  assert.equal(session.modes?.currentModeId, 'read-only')
})

test('저장한 런타임별 모델을 새 세션 기본값으로 적용한다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const stubPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-')), 'saved-model-stub.mjs')
  fs.writeFileSync(stubPath, modelStubSource)
  writeAgentDefault('codex', { modelId: 'beta-2' })

  const session = await AgentSession.start('codex', { cmd: process.execPath, args: [stubPath, path.join(os.tmpdir(), 'unused-pid')] })
  t.after(() => session.dispose())

  assert.equal(session.models?.currentModelId, 'beta-2')
})

test('취소하면 대기 중인 승인 요청이 cancelled로 닫힌다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, 'inside.txt'), 'ok')
  const stubPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-')), 'stub.mjs')
  fs.writeFileSync(stubPath, stubSource)
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())

  const events: AgentEvent[] = []
  const done = new Promise<void>((resolve) => {
    session.attach((event) => {
      events.push(event)
      if (event.type === 'permission') session.cancel()
      if (event.type === 'turn_end') resolve()
    })
  })

  session.prompt('테스트')
  await done

  assert.ok(
    events.some((e) => e.type === 'permission_done'),
    '취소가 대기 중 승인을 닫는다',
  )
  assert.match(textOf(events), /decision:undefined/, '에이전트는 cancelled outcome을 받는다')
})

test('재접속하면 지나간 이벤트를 되돌려 받는다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, 'inside.txt'), 'ok')
  const stubPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-')), 'stub.mjs')
  fs.writeFileSync(stubPath, stubSource)
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())

  const first: AgentEvent[] = []
  const done = new Promise<void>((resolve) => {
    const detach = session.attach((event) => {
      first.push(event)
      if (event.type === 'permission') session.answerPermission(event.id, 'allow')
      if (event.type === 'turn_end') {
        detach()
        resolve()
      }
    })
  })
  session.prompt('테스트')
  await done

  // 지나간 대화는 스냅샷 한 덩어리로 간다(창이 통째로 갈아끼운다). attach는 그 뒤부터의 것만 흘린다
  const fresh: AgentEvent[] = []
  session.attach((event) => fresh.push(event))
  // meta는 이벤트 흐름이 아니라 현재 상태 스냅샷이라 붙을 때마다 새로 온다 — 대화 비교에서는 뺀다
  const conversation = (events: AgentEvent[]) => events.filter((e) => e.type !== 'meta')
  assert.deepEqual(session.snapshot(), conversation(first), '새로 붙은 창이 같은 대화를 그대로 본다')
  assert.ok(fresh.some((e) => e.type === 'meta'), '붙자마자 세션 상태를 받는다')
  assert.deepEqual(conversation(fresh), [], '지나간 대화가 attach로 두 번 오지 않는다')
})

test('진행 중에 보낸 메시지는 줄을 섰다가 이어서 돈다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, 'inside.txt'), 'ok')
  const stubPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-')), 'stub.mjs')
  fs.writeFileSync(stubPath, stubSource)
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())

  const prompts: string[] = []
  const done = new Promise<void>((resolve) => {
    session.attach((event) => {
      if (event.type === 'permission') session.answerPermission(event.id, 'allow')
      if (event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk') {
        const content = event.update.content
        if (!Array.isArray(content) && content?.type === 'text') prompts.push(content.text)
      }
      if (event.type === 'turn_end' && prompts.length === 2) resolve()
    })
  })

  session.prompt('첫째')
  session.prompt('둘째')
  assert.deepEqual(prompts, ['첫째'], '둘째는 아직 돌지 않는다')
  await done

  assert.deepEqual(prompts, ['첫째', '둘째'], '첫 턴이 끝나면 대기 메시지가 이어서 돈다')
})

test('큐의 /clear 뒤 메시지는 새 세션에서 실행한다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-clear-queue-'))
  const stubPath = path.join(dir, 'clear-queue-stub.mjs')
  fs.writeFileSync(stubPath, clearQueueStubSource)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())
  const events: AgentEvent[] = []
  const done = new Promise<void>((resolve) => {
    session.attach((event) => {
      events.push(event)
      if (event.type === 'turn_end' && events.some((item) => item.type === 'reset')) resolve()
    })
  })

  session.prompt('먼저')
  session.clearAfterQueue()
  session.prompt('새로')
  await done

  assert.ok(events.some((event) => event.type === 'reset'), '앞선 턴이 끝난 뒤 대화가 한 번 비워진다')
  assert.match(textOf(session.snapshot()), /clear-2:새로/, 'clear 뒤 프롬프트는 새 ACP 세션에 전달한다')
  assert.doesNotMatch(textOf(session.snapshot()), /clear-1:먼저/, '새 세션 전사는 이전 대화를 남기지 않는다')
})

test('창이 끊겨도 진행 중인 턴은 죽이지 않고, 완료된 뒤부터 유휴 시간을 센다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-idle-'))
  const stubPath = path.join(dir, 'slow-stub.mjs')
  fs.writeFileSync(stubPath, slowStubSource)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  // 실제 30분 대신 같은 상태 전이만 60ms 시한으로 검증한다. 턴은 그보다 세 배 오래 돈다.
  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] }, workspace, 60)
  t.after(() => session.dispose())
  const detach = session.attach(() => {})
  session.prompt('오래 걸리는 작업')
  detach()

  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(session.disposed, false, '연결 없는 시간이 시한을 넘어도 작업 중이면 살아 있다')
  assert.equal(session.busy, true)

  for (let i = 0; i < 30 && !session.disposed; i++) await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(session.disposed, true, '턴 완료 뒤 새로 센 유휴 시간이 지나면 정리된다')
})

test('진행 중인 턴과 히스토리 불러오기를 같은 ACP 연결에서 겹치지 않는다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-busy-load-'))
  const stubPath = path.join(dir, 'slow-stub.mjs')
  fs.writeFileSync(stubPath, slowStubSource)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())
  session.prompt('진행 중')

  await assert.rejects(session.loadSession('other-session'), /진행 중인 작업/)
  assert.equal(session.busy, true, '기존 턴은 취소하거나 다른 thread로 바꾸지 않는다')
})

test('세션을 접으면 어댑터가 밑에 둔 프로세스까지 같이 죽는다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-'))
  const stubPath = path.join(dir, 'tree-stub.mjs')
  const pidFile = path.join(dir, 'grandchild.pid')
  fs.writeFileSync(stubPath, treeStubSource)
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath, pidFile] })
  const grandchild = Number(fs.readFileSync(pidFile, 'utf8'))
  assert.ok(alive(grandchild), '손자가 떠 있다')

  session.dispose()
  await waitGone(grandchild)
  assert.equal(alive(grandchild), false, '어댑터만이 아니라 그 밑까지 정리된다')
})

test('뜰 때 부모 잃은 에이전트 프로세스를 걷어낸다', async (t) => {
  // 이 테스트가 만든 것만 넘긴다 — 전체 프로세스 목록을 넘기면 개발자가 쓰는 mew와 다른 에이전트에 신호가 간다
  const marker = `mew-reap-test-${process.pid}-${Math.random().toString(36).slice(2)}`
  const previous = process.env.MEW_AGENT_CMD
  process.env.MEW_AGENT_CMD = marker
  t.after(() => {
    if (previous === undefined) delete process.env.MEW_AGENT_CMD
    else process.env.MEW_AGENT_CMD = previous
  })

  // 주인(= 띄운 서버)이 먼저 죽고 혼자 남은 모양을 만든다 — 서버가 SIGKILL로 끊겼을 때와 같다.
  // 부트스트랩이 곧 주인 노릇을 한다: 자식을 띄우고 자기 pid를 표식으로 남긴 뒤 바로 죽는다.
  const pidFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-reap-')), 'pid')
  const bootstrap = `
    const { spawn } = require('node:child_process')
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', ${JSON.stringify(marker)}], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, MEW_AGENT_OWNER: String(process.pid) },
    })
    require('node:fs').writeFileSync(process.argv[1], String(child.pid))
    child.unref()
  `
  await new Promise((resolve) => {
    spawn(process.execPath, ['-e', bootstrap, pidFile], { stdio: 'ignore' }).on('exit', resolve)
  })
  const orphan = Number(fs.readFileSync(pidFile, 'utf8'))
  t.after(() => {
    try {
      process.kill(orphan, 'SIGKILL')
    } catch {
      /* 이미 죽었다 */
    }
  })
  assert.ok(alive(orphan), '고아가 떠 있다')

  // 같은 표식이라도 주인이 살아 있으면 지금 돌고 있는 다른 mew의 자식이다 — 건드리면 안 된다
  const attached = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', marker], {
    stdio: 'ignore',
    env: { ...process.env, MEW_AGENT_OWNER: String(process.pid) },
  })
  t.after(() => attached.kill('SIGKILL'))
  // 서버와 감독은 표식이 없고 부모도 없을 수 있다. Prime 어댑터의 실행 파일이 node라 명령 이름만으로는 갈라지지 않는다
  const server = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })
  t.after(() => server.kill('SIGKILL'))

  assert.deepEqual(reapOrphanAgents([
    { pid: orphan, ppid: 1, args: marker },
    { pid: attached.pid!, ppid: process.pid, args: marker },
    { pid: server.pid!, ppid: 1, args: `${process.execPath} --max-semi-space-size=4 server/start.mjs` },
  ]), [orphan])
  await waitGone(orphan)
  assert.equal(alive(orphan), false, '지난 실행이 남긴 프로세스를 뜰 때 정리한다')
  assert.ok(alive(attached.pid!), '주인이 살아 있는 프로세스는 남긴다')
  assert.ok(alive(server.pid!), '표식 없는 서버는 부모가 없어도 남긴다')
})

test('환경을 읽을 수 없으면 부모 없는 어댑터만 걷고 감독과 서버는 남긴다', () => {
  // Linux의 pid 최댓값보다 커서 실제 프로세스가 신호를 받을 수 없다
  const pid = 4_194_305
  const { cmd, args } = RUNTIMES.prime.spec!()
  assert.deepEqual(reapOrphanAgents([
    { pid, ppid: 1, args: `${process.execPath} /mew/server/agentHost.ts --host claude tab /work` },
    { pid: pid + 1, ppid: 1, args: `${process.execPath} --max-semi-space-size=4 server/start.mjs` },
    { pid: pid + 2, ppid: 1, args: 'ssh-agent -s' },
    { pid: pid + 3, ppid: 2, args: [cmd, ...args].join(' ') },
    { pid: pid + 4, ppid: 1, args: [cmd, ...args].join(' ') },
    { pid: pid + 5, ppid: pid + 4, args: 'prime-agent' },
    { pid: process.pid, ppid: pid + 4, args: 'mew' },
  ]), [pid + 4, pid + 5])
})

test('대기 중인 메시지를 고치면 고친 내용으로 돈다 — 원본이 어긋나면 무시한다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const stubPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-')), 'stub.mjs')
  fs.writeFileSync(stubPath, stubSource)
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())

  const prompts: string[] = []
  const done = new Promise<void>((resolve) => {
    session.attach((event) => {
      if (event.type === 'permission') session.answerPermission(event.id, 'allow')
      if (event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk') {
        const content = event.update.content
        if (!Array.isArray(content) && content?.type === 'text') prompts.push(content.text)
      }
      if (event.type === 'turn_end' && prompts.length === 2) resolve()
    })
  })

  session.prompt('첫째')
  session.prompt('둘째')
  // 창이 다른 원본을 보고 있었다 = 그 사이 큐가 당겨졌다 — 엉뚱한 항목을 덮어쓰지 않는다
  session.editQueued(0, '가로채기', '셋째')
  session.editQueued(0, '고친 둘째', '둘째')
  await done

  assert.deepEqual(prompts, ['첫째', '고친 둘째'], '고친 내용이 대기 순서 그대로 돈다')
})

test('대기 메시지를 편집하는 동안 앞 턴이 끝나도 실행하지 않고 완료 뒤 고친 내용으로 돈다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const stubPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-')), 'stub.mjs')
  fs.writeFileSync(stubPath, stubSource)
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())

  const prompts: string[] = []
  let firstDone!: () => void
  let editedDone!: () => void
  const firstFinished = new Promise<void>((resolve) => { firstDone = resolve })
  const editedFinished = new Promise<void>((resolve) => { editedDone = resolve })
  session.attach((event) => {
    if (event.type === 'permission') session.answerPermission(event.id, 'allow')
    if (event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk') {
      const content = event.update.content
      if (!Array.isArray(content) && content?.type === 'text') prompts.push(content.text)
    }
    if (event.type === 'turn_end' && prompts.length === 1) firstDone()
    if (event.type === 'turn_end' && prompts.length === 2) editedDone()
  })

  session.prompt('첫째')
  session.prompt('둘째')
  session.beginQueuedEdit(0, '둘째')
  await firstFinished
  await new Promise((resolve) => setTimeout(resolve, 30))

  assert.deepEqual(prompts, ['첫째'], '편집 잠금 중에는 원문을 실행하지 않는다')
  session.editQueued(0, '고친 둘째', '둘째')
  await editedFinished
  assert.deepEqual(prompts, ['첫째', '고친 둘째'])
})

test('대기 메시지 편집을 취소하면 원문을 유지하고 큐 실행을 재개한다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const stubPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-')), 'stub.mjs')
  fs.writeFileSync(stubPath, stubSource)
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())

  const prompts: string[] = []
  const done = new Promise<void>((resolve) => {
    session.attach((event) => {
      if (event.type === 'permission') session.answerPermission(event.id, 'allow')
      if (event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk') {
        const content = event.update.content
        if (!Array.isArray(content) && content?.type === 'text') prompts.push(content.text)
      }
      if (event.type === 'turn_end' && prompts.length === 2) resolve()
    })
  })

  session.prompt('첫째')
  session.prompt('둘째')
  session.beginQueuedEdit(0, '둘째')
  session.cancelQueuedEdit(0, '둘째')
  await done

  assert.deepEqual(prompts, ['첫째', '둘째'])
})

test('승인 대기에서 중단하면 다음 대기 메시지를 실행한다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, 'inside.txt'), 'ok')
  const stubPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-')), 'stub.mjs')
  fs.writeFileSync(stubPath, stubSource)
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }))

  const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stubPath] })
  t.after(() => session.dispose())

  const prompts: string[] = []
  let ended = 0
  const done = new Promise<void>((resolve) => {
    session.attach((event) => {
      if (event.type === 'permission') {
        if (prompts.length === 1) session.cancel()
        else session.answerPermission(event.id, event.options[0].optionId)
      }
      if (event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk') {
        const content = event.update.content
        if (!Array.isArray(content) && content?.type === 'text') prompts.push(content.text)
      }
      if (event.type === 'turn_end' && ++ended === 2) resolve()
    })
  })

  session.prompt('첫째')
  session.prompt('둘째')
  await done

  assert.deepEqual(prompts, ['첫째', '둘째'], '중단한 뒤 다음 대기 메시지가 실행된다')
})

test('탭마다 세션이 따로 뜬다 — 한 탭을 닫아도 다른 탭은 그대로다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const stubPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-')), 'tab-stub.mjs')
  fs.writeFileSync(stubPath, stubSource)
  // sessionFor는 spec을 받지 않는다(등록표에서 뽑는다) — 환경변수로 스텁을 가리킨다
  const saved = { cmd: process.env.MEW_AGENT_CMD, args: process.env.MEW_AGENT_ARGS }
  process.env.MEW_AGENT_CMD = process.execPath
  process.env.MEW_AGENT_ARGS = stubPath
  t.after(() => {
    for (const tab of ['tab-a', 'tab-b']) disposeSession(runtime, tab)
    if (saved.cmd === undefined) delete process.env.MEW_AGENT_CMD
    else process.env.MEW_AGENT_CMD = saved.cmd
    if (saved.args === undefined) delete process.env.MEW_AGENT_ARGS
    else process.env.MEW_AGENT_ARGS = saved.args
    fs.rmSync(workspace, { recursive: true, force: true })
  })

  const a = await sessionFor(runtime, 'tab-a')
  const b = await sessionFor(runtime, 'tab-b')
  assert.notEqual(a, b, '탭이 다르면 대화도 자식 프로세스도 다르다')
  assert.equal(await sessionFor(runtime, 'tab-a'), a, '같은 탭으로 다시 붙으면 하던 대화가 이어진다')

  disposeSession(runtime, 'tab-a')
  assert.equal(await sessionFor(runtime, 'tab-b'), b, '탭 하나를 닫아도 옆 탭 세션은 살아 있다')
  assert.notEqual(await sessionFor(runtime, 'tab-a'), a, '닫은 탭은 다음에 붙을 때 새로 뜬다')
})

test('모델 후보를 물어보면 세션을 잠깐 띄웠다 접는다 — 두 번째부터는 안 띄운다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-'))
  const stubPath = path.join(dir, 'model-stub.mjs')
  const pidFile = path.join(dir, 'pid')
  fs.writeFileSync(stubPath, modelStubSource)
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }))

  // 등록표에 없는 id로 돈다 — 캐시가 런타임별이라 다른 테스트의 'claude'와 섞이지 않는다
  const probeRuntime = 'probe-stub'
  const models = await probeModels(probeRuntime, { cmd: process.execPath, args: [stubPath, pidFile] })
  assert.deepEqual(
    models.map((m) => m.modelId),
    ['alpha-1', 'beta-2'],
  )
  assert.deepEqual(modelsByRuntime()[probeRuntime], models, '런타임별 후보로 남아 다음 창이 바로 쓴다')

  await waitGone(Number(fs.readFileSync(pidFile, 'utf8')))
  assert.equal(alive(Number(fs.readFileSync(pidFile, 'utf8'))), false, '목록만 받고 프로세스는 접힌다')

  // 이미 아는 런타임이면 뜨지 않는다 — 없는 실행 파일을 줘도 캐시가 그대로 돌아온다
  assert.deepEqual(await probeModels(probeRuntime, { cmd: '/nonexistent/agent', args: [] }), models)
})

test('연결 전 기본값은 새 세션이 실제로 시작할 모델·노력도·권한이다', async (t) => {
  fs.mkdirSync(workspace, { recursive: true })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-defaults-'))
  const defaultsFile = path.join(process.env.MEW_DATA_DIR!, 'agent-defaults.json')
  const before = fs.existsSync(defaultsFile) ? fs.readFileSync(defaultsFile) : null
  fs.rmSync(defaultsFile, { force: true })
  t.after(() => {
    if (before) fs.writeFileSync(defaultsFile, before)
    else fs.rmSync(defaultsFile, { force: true })
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const open = async (runtime: string, created: object) => {
    const stub = path.join(dir, `${runtime}.mjs`)
    fs.writeFileSync(stub, `
import {AgentSideConnection,ndJsonStream,PROTOCOL_VERSION} from ${JSON.stringify(sdkUrl)};
import {Readable,Writable} from 'node:stream';
const created = ${JSON.stringify(created)};
new AgentSideConnection(() => ({
  initialize: async () => ({protocolVersion: PROTOCOL_VERSION, agentCapabilities: {}}),
  newSession: async () => ({sessionId: 'defaults', ...created}),
  setSessionConfigOption: async () => ({configOptions: created.configOptions ?? []}),
  unstable_setSessionModel: async () => ({}), setSessionMode: async () => ({}),
}), ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
`)
    const session = await AgentSession.start(runtime, { cmd: process.execPath, args: [stub] }, workspace)
    await session.disposeAndWait()
  }

  await open('kimi', {
    models: { currentModelId: 'alpha', availableModels: [{ modelId: 'alpha', name: 'Alpha' }, { modelId: 'beta', name: 'Beta' }] },
    modes: { currentModeId: 'ask', availableModes: [{ id: 'ask', name: 'Ask' }, { id: 'edit', name: 'Edit' }, { id: 'bypassPermissions', name: 'Bypass' }] },
    configOptions: [{ id: 'effort', name: 'Effort', category: 'thought_level', type: 'select', currentValue: 'low', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] }],
  })
  assert.deepEqual(newSessionDefaults('kimi'), { modelId: 'alpha', thinkingId: 'low', modeId: 'bypassPermissions', modeName: 'Bypass' }, '저장값이 없으면 런타임이 연 값')
  writeAgentDefault('kimi', { modelId: 'beta', thinkingId: 'high', modeId: 'edit' })
  assert.deepEqual(newSessionDefaults('kimi'), { modelId: 'beta', thinkingId: 'high', modeId: 'edit', modeName: 'Edit' }, '나중에 바뀐 저장값도 다시 띄우지 않고 따라간다')
  writeAgentDefault('kimi', { modelId: 'gone', thinkingId: 'gone', modeId: 'gone' })
  assert.deepEqual(newSessionDefaults('kimi'), { modelId: 'alpha', thinkingId: 'low', modeId: 'bypassPermissions', modeName: 'Bypass' }, '사라진 저장값은 세션처럼 무시한다')

  await open('codex', { models: { currentModelId: 'astra[medium]', availableModels: ['astra[low]', 'astra[medium]', 'astra[max]'].map(modelId => ({ modelId, name: modelId })) } })
  assert.equal(newSessionDefaults('codex').modelId, 'astra[medium]')
  writeAgentDefault('codex', { modelId: 'astra[max]', thinkingId: 'low' })
  assert.equal(newSessionDefaults('codex').modelId, 'astra[low]', '노력도는 모델 다음에 적용된다')
  assert.equal(newSessionDefaults('codex').thinkingId, undefined)
})
