import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-agent-auth-terminal-'))
process.env.MEW_DATA_DIR = dataDir
const {
  authFailureMessageFromOutput,
  authorizationCodePromptReady,
  browserLoginDetailsFromOutput,
  browserLoginUrlFromOutput,
  prepareAgentAuthTerminal,
  readAgentAuthTerminalStatus,
} = await import('./agentAuthTerminal.ts')
test.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))

test('terminal auth 명령의 성공·실패 exit code를 원자적으로 기록한다', () => {
  const success = prepareAgentAuthTerminal('kimi', 'tab', 'login', {
    cmd: process.execPath,
    args: ['-e', 'process.exit(0)'],
    label: 'Kimi login',
  })
  execFileSync('bash', ['-lc', success])
  assert.deepEqual(readAgentAuthTerminalStatus('kimi', 'tab', 'login', true), {
    state: 'succeeded', exitCode: 0,
  })

  const failure = prepareAgentAuthTerminal('kimi', 'tab', 'login', {
    cmd: process.execPath,
    args: ['-e', 'process.exit(23)'],
    label: 'Kimi login',
  })
  execFileSync('bash', ['-lc', failure])
  assert.deepEqual(readAgentAuthTerminalStatus('kimi', 'tab', 'login', true), {
    state: 'failed', exitCode: 23,
  })
})

test('결과 없이 tmux가 사라지면 중단으로 구분한다', () => {
  prepareAgentAuthTerminal('kimi', 'interrupted-tab', 'login', {
    cmd: process.execPath,
    args: ['-e', 'setTimeout(() => {}, 1000)'],
    label: 'Kimi login',
  })
  assert.deepEqual(readAgentAuthTerminalStatus('kimi', 'interrupted-tab', 'login', false), {
    state: 'interrupted', exitCode: null,
  })
})

test('허용한 Kimi OAuth URL만 브라우저 로그인으로 추출한다', () => {
  const output = 'Visit https://auth.kimi.com/device?code=abc&state=xyz to continue'
  assert.equal(browserLoginUrlFromOutput(output, ['auth.kimi.com']), 'https://auth.kimi.com/device?code=abc&state=xyz')
  assert.equal(browserLoginUrlFromOutput('https://example.com/login', ['auth.kimi.com']), null)
})

test('tmux가 줄바꿈한 Kimi OAuth URL을 복원한다', () => {
  const output = 'Opening browser: https://\nwww.kimi.com/code/authorize_device?user_code=DV\n5A-BCRC\nWaiting…'
  assert.equal(
    browserLoginUrlFromOutput(output, ['www.kimi.com']),
    'https://www.kimi.com/code/authorize_device?user_code=DV5A-BCRC',
  )
})

test('global Kimi 로그인의 kimi.ai URL도 줄바꿈 뒤 복원한다', () => {
  const output = 'Opening browser: https://www.kimi.ai/code/authorize_device?user_code=AB\nCD-EF12\nWaiting…'
  assert.equal(
    browserLoginUrlFromOutput(output, ['www.kimi.ai']),
    'https://www.kimi.ai/code/authorize_device?user_code=ABCD-EF12',
  )
})

test('Codex device URL과 일회용 코드를 같이 추출한다', () => {
  assert.deepEqual(
    browserLoginDetailsFromOutput(
      'Open https://auth.openai.com/codex/device\nEnter this one-time code:\nABCD-EFGH',
      ['auth.openai.com'],
    ),
    { verificationUrl: 'https://auth.openai.com/codex/device', verificationCode: 'ABCD-EFGH' },
  )
})

test('Codex device login recognizes an expiration hint and preserves the complete one-time code', () => {
  const output = '1. Open this link in your browser and sign in to your account\n   \u001b[94mhttps://auth.openai.com/codex/device\u001b[0m\n\n2. Enter this one-time code \u001b[90m(expires in 15 minutes)\u001b[0m\n   \u001b[94mABCD-12345\u001b[0m'
  assert.deepEqual(browserLoginDetailsFromOutput(output, ['auth.openai.com']), {
    verificationUrl: 'https://auth.openai.com/codex/device',
    verificationCode: 'ABCD-12345',
  })
  assert.deepEqual(browserLoginDetailsFromOutput(output, ['claude.ai']), {
    verificationUrl: null,
    verificationCode: null,
  })
})

test('browser sign-in rejects URL credentials and alternate ports', () => {
  const details = browserLoginDetailsFromOutput(
    'https://guest:secret@auth.openai.com/codex/device\nhttps://auth.openai.com:8443/codex/device',
    ['auth.openai.com'],
  )
  assert.deepEqual(details, { verificationUrl: null, verificationCode: null })
})

test('Claude sign-in accepts code submission at the current prompt', () => {
  const url = 'https://claude.ai/oauth/authorize?redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&state=fixture'
  const output = `If the browser didn't open, visit:\n${url}\n\n\u001b[36mPaste code here if prompted > \u001b[0m\n`
  assert.equal(browserLoginDetailsFromOutput(output, ['claude.ai']).verificationUrl, url)
  assert.equal(authorizationCodePromptReady(output), true)
  assert.equal(authorizationCodePromptReady(output + 'Error: authorization failed'), false)
  assert.equal(authorizationCodePromptReady(output + 'echoed-code'), false)
})

const hasTmux = process.platform === 'linux' && spawnSync('tmux', ['-V']).status === 0
test('a fixed browser login pane handles wrapped URLs, reads one code, and writes completion', { skip: !hasTmux }, async (t) => {
  const namespace = `mew-agent-auth-test-${process.pid}`
  const previousNamespace = process.env.MEW_MULTIPLEXER_NAMESPACE
  process.env.MEW_MULTIPLEXER_NAMESPACE = namespace
  t.after(() => {
    spawnSync('tmux', ['-L', namespace, 'kill-server'])
    if (previousNamespace === undefined) delete process.env.MEW_MULTIPLEXER_NAMESPACE
    else process.env.MEW_MULTIPLEXER_NAMESPACE = previousNamespace
  })
  const { createTmuxManager } = await import('../packages/tmux-term/src/server/tmux.ts')
  const manager = createTmuxManager({ cwd: dataDir })
  const session = 'fixed-login'
  const url = 'https://claude.ai/oauth/authorize?state=' + 'fixture'.repeat(20)
  const command = prepareAgentAuthTerminal('claude', 'fixed', 'login', {
    cmd: process.execPath,
    args: ['-e', `console.log(${JSON.stringify(url)}); process.stdout.write('Paste code here if prompted > '); process.stdin.once('data', data => process.exit(data.toString().trim() === 'expected-code' ? 0 : 23))`],
    label: 'Fixture',
  }, true)
  await manager.startCommand(session, command, dataDir)
  let output = ''
  for (let i = 0; i < 80; i++) {
    output = await manager.capture(session)
    if (authorizationCodePromptReady(output)) break
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  assert.equal(browserLoginUrlFromOutput(output, ['claude.ai']), url)
  assert.equal(authorizationCodePromptReady(output), true)
  await manager.sendInput(session, 'expected-code')
  let status = readAgentAuthTerminalStatus('claude', 'fixed', 'login', true)
  for (let i = 0; i < 80 && status.state === 'running'; i++) {
    await new Promise(resolve => setTimeout(resolve, 20))
    status = readAgentAuthTerminalStatus('claude', 'fixed', 'login', true)
  }
  assert.deepEqual(status, { state: 'succeeded', exitCode: 0 })
  assert.equal(authorizationCodePromptReady(await manager.capture(session)), false)
})

test('Cursor challenge URL은 등록한 host에서만 전달한다', () => {
  const output = "Open a browser and navigate to this link: https://cursor.com/loginDeepControl?challenge=abc&uuid=123"
  assert.deepEqual(browserLoginDetailsFromOutput(output, ['cursor.com']), {
    verificationUrl: 'https://cursor.com/loginDeepControl?challenge=abc&uuid=123',
    verificationCode: null,
  })
  assert.equal(browserLoginDetailsFromOutput(output, ['auth.openai.com']).verificationUrl, null)
})

test('브라우저 로그인 실패 이유는 URL·일회용 코드를 지우고 한 줄만 보여 준다', () => {
  const output = 'Use https://auth.example.test/?token=secret\nLogin failed for code ABCD-EFGH: The server had an error'
  assert.equal(authFailureMessageFromOutput(output), 'Login failed for code [일회용 코드]: The server had an error')
  assert.equal(authFailureMessageFromOutput('\u001b[31mLogin failed: denied\u001b[0m'), 'Login failed: denied')
})

test('브라우저 로그인 실패 이유의 구분자 뒤 토큰과 bearer 값을 지운다', () => {
  assert.equal(
    authFailureMessageFromOutput('Error: token=very-secret-token Bearer abc.def.ghi'),
    'Error: token=[비밀값] Bearer [비밀값]',
  )
  assert.equal(
    authFailureMessageFromOutput('Authentication failed: api_key: sk-user-secret-value'),
    'Authentication failed: api_key: [비밀값]',
  )
})
