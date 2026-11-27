import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-claude-acp-auth-'))
process.env.MEW_DATA_DIR = path.join(root, 'data')
process.env.MEW_WORKSPACE = root
const adapter = path.join(root, 'adapter.mjs')
const cli = path.join(root, 'claude.mjs')
const authDir = path.join(root, 'claude-config')
const credential = path.join(authDir, 'credential')
const rpcLog = path.join(root, 'rpc.log')
const statusLog = path.join(root, 'status.log')
fs.mkdirSync(authDir)
const sdkUrl = import.meta.resolve('@agentclientprotocol/sdk')
fs.writeFileSync(adapter, `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION, RequestError } from ${JSON.stringify(sdkUrl)};
import { Readable, Writable } from 'node:stream';
import fs from 'node:fs';
import path from 'node:path';
const record = method => fs.appendFileSync(${JSON.stringify(rpcLog)}, method + '\\n')
if (process.env.CLAUDECODE) process.exit(12);
new AgentSideConnection(() => ({
 initialize: async () => ({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{loadSession:true},authMethods:[
   {id:'claude-ai-login',name:'Claude Subscription'}, {id:'console-login',name:'Anthropic Console'},
   {id:'claude-login',name:'Remote login'}
 ]}),
 newSession: async () => {record('session/new');return {sessionId:'claude-auth-ready'}},
 loadSession: async ({sessionId}) => {record('session/load:'+sessionId);return {}},
 authenticate: async () => {throw Error('OAuth must remain with the CLI')},
 prompt: async () => {
   record('session/prompt')
   if(!fs.existsSync(path.join(process.env.CLAUDE_CONFIG_DIR,'credential'))) throw RequestError.authRequired()
   return {stopReason:'end_turn'}
 }, cancel: async () => {}
}), ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
`)
fs.writeFileSync(cli, `#!${process.execPath}
import fs from 'node:fs';
import path from 'node:path';
const file = path.join(process.env.CLAUDE_CONFIG_DIR, 'credential');
if(process.env.CLAUDECODE) process.exit(12);
const args=process.argv.slice(2);
if(args[0]!=='auth')process.exit(13);
if(args[1]==='login'){
 console.log('https://claude.ai/oauth/authorize?state=fixture');
 if(fs.existsSync(path.join(process.env.CLAUDE_CONFIG_DIR,'fail')))process.exit(23);
 if(!['--claudeai','--console'].includes(args[2]))process.exit(14);
 fs.writeFileSync(file,args[2]);
}else if(args[1]==='status'){
 if(args.join(' ')!=='auth status --json')process.exit(16)
 fs.appendFileSync(${JSON.stringify(statusLog)}, process.cwd()+'\\n')
 if(process.env.MEW_TEST_CLAUDE_UNKNOWN==='1') {
   console.log(JSON.stringify({loggedIn:false}))
   process.exitCode=23;
 }else{
   const useBedrock=process.env.CLAUDE_CODE_USE_BEDROCK==='1'&&process.env.MEW_TEST_CLAUDE_BEDROCK==='1'
   const authMethod=process.env.ANTHROPIC_API_KEY==='fixture-key'?'api_key':useBedrock?'third_party':'oauth'
   const loggedIn=fs.existsSync(file)||authMethod!=='oauth';
   console.log(JSON.stringify({loggedIn,authMethod,email:'fixture@example.test',subscriptionType:'pro',accessToken:'not-public'}));
   process.exitCode=loggedIn?0:1;
 }
}else if(args[1]==='logout')fs.rmSync(file,{force:true});
else process.exit(15);
`)
fs.chmodSync(cli, 0o700)
process.env.MEW_AGENT_CMD = process.execPath
process.env.MEW_AGENT_ARGS = adapter
process.env.CLAUDECODE = 'nested-marker'

const { writeAgentSetting } = await import('./agentSettings.ts')
const { RUNTIMES, resolvedSpec, claudeCliSpec, RUNTIME_LOGIN_METHOD_ID, CLAUDE_CONSOLE_LOGIN_METHOD_ID } = await import('./agentRuntimes.ts')
const { AgentSession } = await import('./agentAcp.ts')
const { connectAgentHost, shutdownAgentHostsForWorkspace } = await import('./agentHost.ts')
const { readRuntimeAccount, runtimeAccountSpec } = await import('./agentAccount.ts')
const { sessionDirPath } = await import('./agentUsage.ts')
const { prepareAgentAuthTerminal, readAgentAuthTerminalStatus, browserLoginDetailsFromOutput } = await import('./agentAuthTerminal.ts')
type AgentEvent = import('./agentAcp.ts').AgentEvent
test.after(() => fs.rmSync(root, { recursive: true, force: true }))

test('Claude CLI 설정을 ACP 엔진·로그인·계정 조회·로그아웃에 일관되게 적용하고 실패 뒤 복구한다', async (t) => {
  writeAgentSetting('claude', { cmd: cli, extraArgs: ['--old-tui-only'], env: { CLAUDE_CONFIG_DIR: authDir } })
  const spec = resolvedSpec('claude')!
  assert.equal(spec.cmd, process.execPath, '저장된 CLI 경로가 ACP 어댑터를 덮어쓰지 않는다')
  assert.deepEqual(spec.args, [adapter], '옛 TUI 인자는 ACP로 전달하지 않는다')
  assert.equal(spec.env?.CLAUDE_CODE_EXECUTABLE, cli)
  assert.equal(spec.env?.CLAUDECODE, undefined)
  assert.equal(sessionDirPath(root), path.join(authDir, 'projects', root.replace(/[^a-zA-Z0-9]/g, '-')), '히스토리와 사용량도 같은 인증 환경을 읽는다')

  const session = await AgentSession.start('claude', spec, root)
  t.after(() => session.dispose())
  const events: AgentEvent[] = []
  session.attach((event) => events.push(event))
  const auth = events.find((event) => event.type === 'auth')
  assert.ok(auth?.type === 'auth')
  assert.deepEqual(auth.methods.map(({ id, surface, browserInput }) => ({ id, surface, browserInput })), [
    { id: RUNTIME_LOGIN_METHOD_ID, surface: 'browser', browserInput: 'authorization-code' },
    { id: CLAUDE_CONSOLE_LOGIN_METHOD_ID, surface: 'browser', browserInput: 'authorization-code' },
  ])
  assert.equal(JSON.stringify(auth).includes(authDir), false, '공개 인증 상태에 서버 경로를 노출하지 않는다')
  assert.equal(fs.existsSync(rpcLog), false, '로그아웃 시 세션 생성도 첫 프롬프트도 서버에 보내지 않는다')
  assert.equal(fs.readFileSync(statusLog, 'utf8').trim(), root)
  const login = session.terminalAuthSpec(RUNTIME_LOGIN_METHOD_ID)
  assert.equal(login.cmd, cli)
  assert.deepEqual(login.args, ['auth', 'login', '--claudeai'])
  assert.equal(login.env?.CLAUDE_CONFIG_DIR, authDir)

  fs.writeFileSync(path.join(authDir, 'fail'), '')
  const failed = prepareAgentAuthTerminal('claude', 'test-tab', RUNTIME_LOGIN_METHOD_ID, login)
  execFileSync('bash', ['-c', failed])
  assert.deepEqual(readAgentAuthTerminalStatus('claude', 'test-tab', RUNTIME_LOGIN_METHOD_ID, true), { state: 'failed', exitCode: 23 })
  await assert.rejects(session.retryAuthentication())
  assert.equal(events.some((event) => event.type === 'auth_complete'), false)

  fs.rmSync(path.join(authDir, 'fail'))
  const success = prepareAgentAuthTerminal('claude', 'test-tab', RUNTIME_LOGIN_METHOD_ID, login)
  const output = execFileSync('bash', ['-c', success], { encoding: 'utf8' })
  assert.equal(browserLoginDetailsFromOutput(output, ['claude.ai']).verificationUrl, 'https://claude.ai/oauth/authorize?state=fixture')
  assert.deepEqual(readAgentAuthTerminalStatus('claude', 'test-tab', RUNTIME_LOGIN_METHOD_ID, true), { state: 'succeeded', exitCode: 0 })
  await session.retryAuthentication()
  assert.ok(events.some((event) => event.type === 'auth_complete'))
  assert.ok(events.some((event) => event.type === 'meta' && event.meta.sessionId === 'claude-auth-ready'))
  assert.equal(fs.readFileSync(rpcLog, 'utf8').trim(), 'session/new')

  assert.equal(runtimeAccountSpec('claude')?.cmd, cli)
  const account = await readRuntimeAccount('claude')
  assert.equal(account.authentication, 'connected')
  assert.equal(account.account, 'fixture@example.test')
  assert.equal(JSON.stringify(account).includes('not-public'), false)
  const logout = RUNTIMES.claude.logout!()
  assert.equal(logout.cmd, cli)
  execFileSync(logout.cmd, logout.args, { env: { ...process.env, ...logout.env } })
  assert.equal((await readRuntimeAccount('claude')).authentication, 'signed_out')

  const consoleLogin = session.terminalAuthSpec(CLAUDE_CONSOLE_LOGIN_METHOD_ID)
  execFileSync(consoleLogin.cmd, consoleLogin.args, { env: { ...process.env, ...consoleLogin.env } })
  assert.equal(fs.readFileSync(path.join(authDir, 'credential'), 'utf8'), '--console')
})

test('Claude session startup follows API-key/cloud status and defers an unavailable status to ACP', async t => {
  fs.rmSync(credential, { force: true })
  const spec = resolvedSpec('claude')!
  for (const env of [
    { ANTHROPIC_API_KEY: 'fixture-key' },
    { CLAUDE_CODE_USE_BEDROCK: '1', MEW_TEST_CLAUDE_BEDROCK: '1' },
    { MEW_TEST_CLAUDE_UNKNOWN: '1' },
  ]) {
    const session = await AgentSession.start('claude', { ...spec, env: { ...spec.env, ...env } }, root)
    t.after(() => session.disposeAndWait())
    assert.equal(session.sessionId, 'claude-auth-ready')
    assert.equal(session.requiresAuthentication, false)
    await session.disposeAndWait()
  }
})

test('Claude host waits for sign-in and then loads the original session without creating a new one', { timeout: 10_000 }, async t => {
  fs.rmSync(credential, { force: true })
  fs.rmSync(rpcLog, { force: true })
  const events: AgentEvent[] = []
  const replays: unknown[] = []
  let reportAuth!: () => void
  let reportReady!: (id: string) => void
  const authReady = new Promise<void>(resolve => { reportAuth = resolve })
  const ready = new Promise<string>(resolve => { reportReady = resolve })
  const client = await connectAgentHost('claude', 'signed-out-restore-tab', root, {
    onEvent: event => {
      events.push(event)
      if (event.type === 'auth') reportAuth()
      if (event.type === 'meta' && event.meta.sessionId) reportReady(event.meta.sessionId)
    },
    onReplay: (...replay) => replays.push(replay),
  }, 'saved-claude-session')
  t.after(() => {
    client.send({ type: 'close_session' })
    client.close()
    shutdownAgentHostsForWorkspace(root)
  })
  await authReady
  assert.deepEqual(replays, [], 'a blank replay would clear the saved tab pointer in the browser')
  assert.equal(fs.existsSync(rpcLog), false)
  fs.writeFileSync(credential, 'signed in')
  client.send({ type: 'retry_auth', methodId: RUNTIME_LOGIN_METHOD_ID })
  assert.equal(await ready, 'saved-claude-session')
  assert.equal(fs.readFileSync(rpcLog, 'utf8').trim(), 'session/load:saved-claude-session')
  assert.ok(events.some(event => event.type === 'auth_complete'))
})

test('Bundled Claude CLI also uses the status command through the adapter', () => {
  const status = claudeCliSpec(['auth', 'status', '--json'], { cmd: 'claude-agent-acp', args: [] })
  assert.equal(status.cmd, 'claude-agent-acp')
  assert.deepEqual(status.args, ['--cli', 'auth', 'status', '--json'])
})
