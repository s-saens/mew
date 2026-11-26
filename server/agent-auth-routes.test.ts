import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { AddressInfo } from 'node:net'
import express from 'express'
import type { TmuxManager } from '@mew/tmux-term/server'
import { once } from 'node:events'

const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-auth-routes-'))
process.env.MEW_DATA_DIR = path.join(workspace, 'data')
process.env.MEW_WORKSPACE = workspace
const { createAgentAuthRouter } = await import('./agent-auth-routes.ts')
const { RUNTIME_LOGIN_METHOD_ID } = await import('./agentRuntimes.ts')
const { workspaceContext, pathsForWorkspace } = await import('./paths.ts')
const { browserLoginJob } = await import('./browser-login-jobs.ts')
test.after(() => fs.rmSync(workspace, { recursive: true, force: true }))

test('agent auth sends external login instructions only to the owning account and cancels that job', async (t) => {
  const authPanes = new Map<string, string>()
  const sent: { session: string; input: string }[] = []
  let output = ''
  let starts = 0
  let terminalStarts = 0
  const manager = {
    list: async () => [...authPanes.keys()].map(name => ({ name, windows: 1, attached: false, createdAt: 0 })),
    kill: async (session: string) => { authPanes.delete(session) },
    startCommand: async (session: string) => {
      starts++
      authPanes.set(session, output)
    },
    runCommand: async (session: string) => {
      terminalStarts++
      authPanes.set(session, output)
    },
    capture: async (session: string) => authPanes.get(session) ?? '',
    sendInput: async (session: string, input: string) => { sent.push({ session, input }) },
  } satisfies Pick<TmuxManager, 'list' | 'kill' | 'startCommand' | 'runCommand' | 'capture' | 'sendInput'>
  const app = express()
  app.use(express.json())
  app.use((req, _res, next) => {
    req.auth = { role: 'owner', email: req.get('x-fixture-account') ?? 'one@example.test', mustChangePassword: false }
    workspaceContext.run({ ...pathsForWorkspace(workspace, req.auth.email), projectPath: req.get('x-fixture-project') }, next)
  })
  app.use('/agent-runtimes', createAgentAuthRouter(manager, async () => ({ cmd: 'fixture', args: [], label: 'Fixture' })))
  const server = app.listen(0, '127.0.0.1')
  t.after(() => { server.close(); server.closeAllConnections() })
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const base = (runtime: string) => `${origin}/agent-runtimes/${runtime}/auth/${RUNTIME_LOGIN_METHOD_ID}`
  const request = (runtime: string, endpoint: string, method = 'POST', input?: string, account = 'one@example.test', project = '/original') =>
    fetch(base(runtime) + endpoint, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-fixture-account': account, 'x-fixture-project': project },
      body: method === 'GET' ? undefined : JSON.stringify({ tab: 'same-tab', input }),
    })

  output = 'https://auth.openai.com/codex/device\nEnter this one-time code (expires in 15 minutes)\nABCD-EFGH'
  const [first, duplicate] = await Promise.all([request('codex', '/run'), request('codex', '/run')])
  assert.equal(first.status, 200)
  assert.equal(duplicate.status, 200)
  assert.equal(starts, 1)
  const status = await request('codex', '/status?tab=same-tab', 'GET')
  assert.equal(status.headers.get('Cache-Control'), 'private, no-store')
  assert.deepEqual(await status.json(), {
    state: 'running', exitCode: null, browserTarget: 'external',
    verificationUrl: 'https://auth.openai.com/codex/device',
    verificationCode: 'ABCD-EFGH', errorMessage: null,
  })
  assert.equal((await request('codex', '/browser')).status, 400)
  assert.equal((await request('codex', '/input', 'POST', 'ABCD-EFGH')).status, 400)
  const otherStatus = await request('codex', '/status?tab=same-tab', 'GET', undefined, 'two@example.test')
  assert.equal((await otherStatus.json() as { verificationUrl: string | null }).verificationUrl, null)
  assert.equal((await request('codex', '/run', 'DELETE', undefined, 'two@example.test')).status, 200)
  const otherProject = await request('codex', '/status?tab=same-tab', 'GET', undefined, 'one@example.test', '/different')
  assert.equal((await otherProject.json() as { verificationUrl: string | null }).verificationUrl, null)
  assert.equal((await request('codex', '/run', 'DELETE', undefined, 'one@example.test', '/different')).status, 200)
  assert.equal(authPanes.size, 1)
  assert.equal((await request('codex', '/run', 'DELETE')).status, 200)
  assert.equal(authPanes.size, 0)
  const canceled = await request('codex', '/status?tab=same-tab', 'GET')
  assert.equal((await canceled.json() as { state: string }).state, 'interrupted')

  const claudeUrl = 'https://claude.ai/oauth/authorize?state=fixture'
  output = claudeUrl
  const started = await request('claude', '/run')
  const { session } = await started.json() as { session: string }
  assert.equal((await request('claude', '/input', 'POST', 'browser-code')).status, 409)
  const waiting = await request('claude', '/status?tab=same-tab', 'GET')
  assert.equal((await waiting.json() as { acceptsCode: boolean }).acceptsCode, false)
  authPanes.set(session, claudeUrl + '\nPaste code here if prompted > ')
  const ready = await request('claude', '/status?tab=same-tab', 'GET')
  assert.deepEqual(await ready.json(), {
    state: 'running', exitCode: null, browserTarget: 'external', acceptsCode: true,
    verificationUrl: claudeUrl, verificationCode: null, errorMessage: null,
  })
  const hostBrowser = process.platform === 'linux' ? await request('claude', '/browser') : null
  let binding: string | null = null
  if (hostBrowser) {
    assert.equal(hostBrowser.status, 200)
    const { streamUrl } = await hostBrowser.json() as { streamUrl: string }
    binding = new URL(streamUrl, origin).searchParams.get('login')
    assert.ok(binding && browserLoginJob(binding, 'one@example.test'))
  }
  assert.equal((await request('claude', '/input', 'POST', 'browser-code', 'two@example.test')).status, 409)
  assert.equal((await request('claude', '/input', 'POST', 'browser-code')).status, 200)
  assert.deepEqual(sent, [{ session, input: 'browser-code' }])
  assert.equal((await request('claude', '/run', 'DELETE')).status, 200)
  if (binding) assert.equal(browserLoginJob(binding, 'one@example.test'), undefined)
  assert.equal((await request('claude', '/input', 'POST', 'browser-code')).status, 409)
  assert.equal(terminalStarts, 0, 'browser authentication never starts an interactive shell')

  output = 'interactive setup fixture'
  const terminal = await request('hermes', '/run')
  const initial = await terminal.json() as { session: string }
  assert.ok(authPanes.delete(initial.session))
  assert.equal((await request('hermes', '/run')).status, 200)
  assert.equal(terminalStarts, 2)
  assert.ok(authPanes.has(initial.session))
})
