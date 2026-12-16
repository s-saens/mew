import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-antigravity-test-'))
process.env.MEW_DATA_DIR = path.join(root, 'data')
process.env.MEW_WORKSPACE = root
const { antigravityAuthUrl, antigravityDistribution, antigravityCommand, antigravityInstallSupported, antigravityQuotaNotice } = await import('./antigravityAcp.ts')
const { agentReplyExcerpt } = await import('../shared/agent-reply.ts')
const { restoreUserPrompt } = await import('../shared/agent-user-message.ts')
const { resolvedSpec, acpSurfaceRuntimeList } = await import('./agentRuntimes.ts')
const { writeAgentSetting } = await import('./agentSettings.ts')
const { AgentSession } = await import('./agentAcp.ts')
const { installAntigravityAcp } = await import('./installAntigravityAcp.ts')
const { uninstallRuntime, installRuntime } = await import('./agentRuntimeInstall.ts')
type AgentEvent = import('./agentAcp.ts').AgentEvent
test.after(() => fs.rmSync(root, { recursive: true, force: true }))

test('official distribution selects supported architectures and ignores saved agy TUI commands', () => {
  for (const [platform, arch, target] of [['linux', 'x64', 'linux-x86_64'], ['linux', 'arm64', 'linux-arm64'], ['darwin', 'arm64', 'darwin-arm64']] as const) {
    const { url, args } = antigravityDistribution(platform, arch)
    assert.equal(antigravityInstallSupported(platform, arch), true)
    assert.equal(new URL(url).hostname, 'dl.google.com')
    assert.ok(url.endsWith(`1.1.1-${target}.zip`))
    assert.deepEqual(args, platform === 'linux' ? ['--uid='] : [])
  }
  assert.throws(() => antigravityDistribution('darwin', 'x64'), /공식 배포본/)
  assert.equal(antigravityInstallSupported('darwin', 'x64'), false)
  assert.equal(antigravityInstallSupported('win32', 'x64'), false)
  process.env.MEW_AGENT_ANTIGRAVITY_CMD = '/old/agy'
  process.env.MEW_AGENT_ANTIGRAVITY_ARGS = '--agent old-tui'
  writeAgentSetting('antigravity', { cmd: '/old/custom-agy', extraArgs: ['--agent', 'saved-tui'], env: { GEMINI_HOME: path.join(root, 'gemini') } })
  assert.equal(resolvedSpec('antigravity')?.cmd, antigravityCommand())
  assert.deepEqual(resolvedSpec('antigravity')?.args, process.platform === 'linux' ? ['--uid='] : [])
  assert.equal(resolvedSpec('antigravity')?.env?.GEMINI_HOME, path.join(root, 'gemini'))
  assert.ok(acpSurfaceRuntimeList().some(({ id }) => id === 'antigravity'))
  delete process.env.MEW_AGENT_ANTIGRAVITY_CMD
  delete process.env.MEW_AGENT_ANTIGRAVITY_ARGS
})

test('OAuth stderr URL rejects spoofed hosts, credentials, ports and unrelated Google pages', () => {
  assert.equal(antigravityAuthUrl('Open: https://accounts.google.com/o/oauth2/auth?state=fixture'), 'https://accounts.google.com/o/oauth2/auth?state=fixture')
  for (const url of ['https://accounts.google.com.evil.test/o/oauth2/auth', 'http://accounts.google.com/o/oauth2/auth', 'https://user@accounts.google.com/o/oauth2/auth', 'https://accounts.google.com:8443/o/oauth2/auth', 'https://accounts.google.com/unrelated', 'http://127.0.0.1:1234']) {
    assert.equal(antigravityAuthUrl(url), null, url)
  }
})

test('installer checks for unzip before requesting the archive', { skip: !antigravityInstallSupported() }, async t => {
  const previousPath = process.env.PATH
  process.env.PATH = path.join(root, 'missing-bin')
  t.after(() => { if (previousPath === undefined) delete process.env.PATH; else process.env.PATH = previousPath })
  const download = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected download') })
  await assert.rejects(installAntigravityAcp(), /unzip/)
  assert.equal(download.mock.callCount(), 0)
})

test('installer stages the official archive, cleans failures and preserves an existing installation', { skip: !antigravityInstallSupported() }, async (t) => {
  // A stored ZIP with two inert files named like the distribution (never executable test code).
  const zip = Buffer.from('UEsDBBQAAAAAAJMKL11lSM2QGAAAABgAAAASAAAAYWd5X2FjcF9zZXJ2ZXIucGFyZml4dHVyZSwgZG8gbm90IGV4ZWN1dGUKUEsDBBQAAAAAAJMKL11lSM2QGAAAABgAAAAVAAAAbG9jYWxoYXJuZXNzX2V4dGVybmFsZml4dHVyZSwgZG8gbm90IGV4ZWN1dGUKUEsBAhQDFAAAAAAAkwovXWVIzZAYAAAAGAAAABIAAAAAAAAAAAAAAIABAAAAAGFneV9hY3Bfc2VydmVyLnBhclBLAQIUAxQAAAAAAJMKL11lSM2QGAAAABgAAAAVAAAAAAAAAAAAAACAAUgAAABsb2NhbGhhcm5lc3NfZXh0ZXJuYWxQSwUGAAAAAAIAAgCDAAAAkwAAAAAA', 'base64')
  const output: string[] = []
  t.mock.method(console, 'log', (message: string) => output.push(message))
  let broken = true
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, antigravityDistribution().url)
    assert.equal(options.redirect, 'error')
    return new Response(broken ? 'invalid zip' : zip, { headers: { 'content-length': String(zip.length) } })
  })
  const destination = path.dirname(antigravityCommand())
  const parent = path.dirname(destination)
  await assert.rejects(installAntigravityAcp())
  assert.equal(fs.existsSync(destination), false)
  assert.deepEqual(fs.readdirSync(parent), [])
  broken = false
  output.length = 0
  await installAntigravityAcp()
  assert.ok(output.some(line => /다운로드:.*100%/.test(line)))
  assert.ok(output.some(line => line.includes('배포 파일 검사')))
  assert.ok(output.some(line => line.includes('압축 해제')))
  assert.ok(output.some(line => line.includes('실행 파일 확인')))
  assert.match(output.at(-1)!, /설치했습니다/)

  assert.match(fs.readFileSync(antigravityCommand(), 'utf8'), /fixture/)
  assert.equal(fs.statSync(path.join(destination, 'localharness_external')).mode & 0o777, 0o700)
  fs.writeFileSync(antigravityCommand(), 'existing installation')
  await assert.rejects(installAntigravityAcp())
  assert.equal(fs.readFileSync(antigravityCommand(), 'utf8'), 'existing installation')
  assert.deepEqual(fs.readdirSync(parent), [path.basename(destination)])
  const removed = await uninstallRuntime('antigravity')
  assert.equal(removed.status.removal, 'uninstalled')
  assert.equal(fs.existsSync(antigravityCommand()), false)
  await installAntigravityAcp()
  assert.equal((await installRuntime('antigravity')).status.installed, true)
  assert.match(fs.readFileSync(antigravityCommand(), 'utf8'), /fixture/)
})

const fixture = path.join(root, 'agent.mjs')
fs.writeFileSync(fixture, `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION, RequestError } from ${JSON.stringify(import.meta.resolve('@agentclientprotocol/sdk'))};
import { Readable, Writable } from 'node:stream';
import fs from 'node:fs';
let signedIn=false;
new AgentSideConnection(conn => ({
 initialize: async () => ({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{loadSession:true},authMethods:[
  {id:'oauth-personal',name:'Log in with Google'}, {id:'oauth-business',name:'Gemini Enterprise'},
  {id:'gemini-api-key',name:'Gemini API key'}, {id:'agent-platform',name:'Agent Platform'}
 ]}),
 newSession: async () => {if(!signedIn)throw RequestError.authRequired();return {sessionId:'antigravity-ready',models:{currentModelId:'fixture',availableModels:[{modelId:'fixture',name:'Fixture'}]}}},
 authenticate: async (params) => {
  if(params.methodId==='gemini-api-key') {
   if(params._meta)throw Error('API key must come from process environment');
   signedIn=true;return {};
  }
  const action=fs.readFileSync(process.env.FIXTURE_ACTION,'utf8');
  process.stderr.write('ignore https://accounts.google.com.evil.test/o/oauth2/auth?state=bad\\n');
  process.stderr.write('Open the following link to authenticate the ACP server: https://accounts.goo');
  await new Promise(r=>setTimeout(r,20));
  process.stderr.write('gle.com/o/oauth2/auth?state=ephemeral-fixture\\n');
  if(action==='wait')await new Promise(()=>{});
  await new Promise(r=>setTimeout(r,100));
  if(action==='fail')throw Error('Account ineligible');
  signedIn=true;return {};
 },
 prompt: async ({prompt,sessionId}) => {
  if(process.env.FIXTURE_PROMPTS) fs.appendFileSync(process.env.FIXTURE_PROMPTS, JSON.stringify(prompt)+'\\n');
  if(prompt[0].text==='quota request') {
   const message=process.env.FIXTURE_QUOTA;
   if(message==='rpc') throw new RequestError(-32000,'Authentication required: Individual quota reached.');
   if(message==='generic') throw new RequestError(-32000,'RESOURCE_EXHAUSTED (code 429): Resource has been exhausted (e.g. check quota).');
   if(message==='stream') {
    for(const text of ['Partial response.\\n⚠ RESOURCE_EXHAUSTED (code 429): Individual ', 'quota reached. Resets in 2h.']) {
     await conn.sessionUpdate({sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}});
    }
   }
  }
  return {stopReason:'end_turn'};
 }, cancel: async () => {}
}),ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
`)

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 8_000
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for Antigravity fixture')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

test('Google OAuth handles chunked URL, reconnect, cancellation, failure and successful retry without persisting URL', async (t) => {
  const action = path.join(root, 'action')
  fs.writeFileSync(action, 'wait')
  const session = await AgentSession.start('antigravity', { cmd: process.execPath, args: [fixture], env: { FIXTURE_ACTION: action } }, root)
  t.after(() => session.dispose())
  const events: AgentEvent[] = []
  session.attach((event) => events.push(event))
  const auth = events.find((event) => event.type === 'auth')
  assert.ok(auth?.type === 'auth')
  assert.deepEqual(auth.methods.map(({ id }) => id), ['oauth-personal', 'oauth-business', 'gemini-api-key', 'agent-platform'])
  assert.equal(auth.methods.find(({ id }) => id === 'gemini-api-key')?.kind, 'agent', 'no unsupported API-key _meta input')
  const cancelled = assert.rejects(session.authenticate('oauth-personal'), /취소/)
  await until(() => events.some((event) => event.type === 'auth_url'))
  const url = events.find((event) => event.type === 'auth_url')!
  assert.ok(url.type === 'auth_url')
  assert.equal(new URL(url.url).hostname, 'accounts.google.com')
  const replay: AgentEvent[] = []
  const detach = session.attach((event) => replay.push(event))
  assert.ok(replay.some((event) => event.type === 'auth_url' && event.id === url.id))
  detach()
  session.answerElicitation(url.id, 'cancel')
  await cancelled
  assert.equal(session.disposed, false)
  assert.ok(events.some((event) => event.type === 'auth_url_done' && event.id === url.id))
  fs.writeFileSync(action, 'fail')
  await assert.rejects(session.authenticate('oauth-personal'), (error: unknown) => JSON.stringify(error).includes('Account ineligible'))
  fs.writeFileSync(action, 'success')
  await session.authenticate('oauth-personal')
  assert.equal(session.sessionId, 'antigravity-ready')
  assert.ok(events.some((event) => event.type === 'auth_complete'))
  assert.equal(JSON.stringify(session.snapshot()).includes('ephemeral-fixture'), false)
  const attached: AgentEvent[] = []
  session.attach((event) => attached.push(event))
  assert.equal(attached.some((event) => event.type === 'auth_url'), false)
})

test('Gemini API key authentication uses the configured environment and plain method request', async (t) => {
  const session = await AgentSession.start('antigravity', { cmd: process.execPath, args: [fixture], env: { GEMINI_API_KEY: 'fixture-key' } }, root)
  t.after(() => session.dispose())
  await session.authenticate('gemini-api-key')
  assert.equal(session.sessionId, 'antigravity-ready')
})

test('Antigravity sends only the user prompt with no Mew context or skill instructions for opted-out prompts', async t => {
  const { defaultAgentSettings, writeProjectAgentSettings } = await import('./project-agent-settings.ts')
  const { composeRuntimePrompt } = await import('./agentRuntimes.ts')
  const cwd = fs.mkdtempSync(path.join(root, 'project-'))
  writeProjectAgentSettings(cwd, { ...defaultAgentSettings(), instructions: 'Preserve project-specific rules.' })
  const log = path.join(cwd, 'prompts.jsonl')
  const session = await AgentSession.start('antigravity', { cmd: process.execPath, args: [fixture], env: { FIXTURE_PROMPTS: log } }, cwd)
  t.after(() => session.disposeAndWait())
  await session.authenticate('gemini-api-key')
  const settings = { model: '', thinking: '', permission: '', disableMewInstructions: true }
  session.prompt('First request')
  const text = 'Read the attachment\n[[.workspace:.mew/assets/input.pdf]]'
  session.prompt('Read the attachment', text, [], [], settings)
  const wrapped = composeRuntimePrompt('antigravity', '/commit Check changes', [{ name: 'commit', description: 'Commit helper', path: '/tmp/commit/SKILL.md' }])
  session.prompt('/commit Check changes', wrapped, [], [], settings)
  await until(() => !session.busy)
  const [normal, reduced, unwrapped] = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line) as { text: string }[])
  assert.equal(normal.length, 2)
  assert.match(normal[1].text, /Change intent recorder:/)
  assert.match(normal[1].text, /<!-- mew:agent-setting:/)
  assert.match(normal[1].text, /Preserve project-specific rules/)
  assert.match(normal[1].text, /Documents folder:/)
  assert.match(normal[1].text, /Mew skills policy for this request:/)
  assert.deepEqual(reduced, [{ type: 'text', text }])
  assert.deepEqual(unwrapped, [{ type: 'text', text: '/commit Check changes' }])
  for (const omitted of [/<mew-context/, /<mew-selected-skills/, /<!-- mew:agent-setting:/, /Change intent recorder:/, /Preserve project-specific rules/, /Documents folder:/, /Mew skills policy for this request:/]) {
    assert.doesNotMatch(JSON.stringify(reduced), omitted)
    assert.doesNotMatch(JSON.stringify(unwrapped), omitted)
  }
})

test('opted-out Antigravity replies send the excerpt and preserve the reply reference', async t => {
  const cwd = fs.mkdtempSync(path.join(root, 'reply-'))
  const log = path.join(cwd, 'prompts.jsonl')
  const session = await AgentSession.start('antigravity', { cmd: process.execPath, args: [fixture], env: { FIXTURE_PROMPTS: log } }, cwd)
  t.after(() => session.disposeAndWait())
  await session.authenticate('gemini-api-key')
  const text = 'Source text. '.repeat(100) + 'End of the source.'
  const settings = { model: '', thinking: '', permission: '', disableMewInstructions: true }
  session.prompt(text, text, [], [], settings)
  await until(() => !session.busy)
  const source = session.snapshot().find(event => event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk')
  assert.ok(source?.type === 'update' && source.bubbleId)
  const reply = { targetId: source.bubbleId, kind: 'user' as const, excerpt: agentReplyExcerpt(text), sessionId: session.sessionId }
  session.prompt('Full quote', 'Full quote', [], [], undefined, false, undefined, reply)
  session.prompt('Brief quote', 'Brief quote', [], [], settings, false, undefined, reply)
  await until(() => !session.busy)
  const [, full, brief] = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line) as { text: string }[])
  assert.ok(full[0].text.includes('End of the source.'))
  assert.ok(brief[0].text.includes('\n> ' + reply.excerpt + '\n'))
  assert.equal(brief.length, 1)
  assert.ok(!brief[0].text.includes('End of the source.'))
  assert.deepEqual(restoreUserPrompt(brief[0].text), { text: 'Brief quote', reply })
})

test('Antigravity recognizes explicit terminal quota notices without treating generic rate limits or quotations as quota', () => {
  for (const notice of ['Usage Limit Reached', 'You have exhausted your quota on this model.', '⚠ API error (attempt 3): RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 2h.']) {
    assert.equal(antigravityQuotaNotice(notice), notice)
  }
  for (const text of ['⚠ RESOURCE_EXHAUSTED (code 429): Resource has been exhausted (e.g. check quota).', 'The error was "Usage Limit Reached".', 'Usage Limit Reached. This is an example.', 'These words were printed:\nUsage Limit Reached', '⚠ Individual quota reached.\nTask completed.']) {
    assert.equal(antigravityQuotaNotice(text), null)
  }
})

test('Antigravity quota failures hold scheduled prompts until the user submits a new message', async t => {
  for (const variant of ['rpc', 'stream', 'generic']) await t.test(variant, async child => {
    const cwd = fs.mkdtempSync(path.join(root, 'quota-'))
    const log = path.join(cwd, 'prompts.jsonl')
    const session = await AgentSession.start('antigravity', {
      cmd: process.execPath, args: [fixture], env: { FIXTURE_PROMPTS: log, FIXTURE_QUOTA: variant },
    }, cwd)
    child.after(() => session.disposeAndWait())
    await session.authenticate('gemini-api-key')
    const events: AgentEvent[] = []
    session.attach(event => events.push(event))
    const prompts = () => fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)[0].text)
    const settings = { model: '', thinking: '', permission: '', disableMewInstructions: true }
    session.prompt('quota request', 'quota request', [], [], settings)
    if (variant === 'stream') session.prompt('already queued', 'already queued', [], [], settings)
    await until(() => !session.busy)
    const error = events.find(event => event.type === 'error')
    assert.ok(error?.type === 'error')
    assert.equal(error.accessIssue, variant === 'generic' ? undefined : 'quota_exhausted')
    assert.equal(events.some(event => event.type === 'auth' || event.type === 'meta' && event.meta.capacityRetry !== null), false)
    assert.deepEqual(prompts(), ['quota request'])
    if (variant === 'generic') return

    session.prompt('scheduled', 'scheduled', [], [], settings, true)
    assert.equal(session.busy, false)
    assert.deepEqual(prompts(), ['quota request'])
    session.prompt('resume', 'resume', [], [], settings)
    await until(() => !session.busy)
    const queued = variant === 'stream' ? ['already queued'] : []
    assert.deepEqual(prompts(), ['quota request', ...queued, 'scheduled', 'resume'])
  })
})
