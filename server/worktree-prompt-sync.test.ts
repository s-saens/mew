import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { WebSocket } from 'ws'

// paths.ts and dataDir.ts read these on import.
const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-prompt-sync-')))
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-prompt-sync-data-'))
process.env.MEW_WORKSPACE = repo
process.env.MEW_DATA_DIR = dataDir
const stub = path.join(dataDir, 'stub.mjs')
fs.writeFileSync(stub, `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(import.meta.resolve('@agentclientprotocol/sdk'))}
import fs from 'node:fs'
import { Readable, Writable } from 'node:stream'
class Agent {
  constructor(conn) { this.conn = conn }
  async initialize() { return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} } }
  async newSession() { return { sessionId: 'sync' } }
  async authenticate() { return {} }
  async cancel() {}
  async prompt({ sessionId, prompt }) {
    const text = JSON.stringify({ prompt: prompt[0].text, file: fs.readFileSync('a.txt', 'utf8') })
    await this.conn.sessionUpdate({ sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } })
    return { stopReason: 'end_turn' }
  }
}
new AgentSideConnection(conn => new Agent(conn), ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)))
`)
process.env.MEW_AGENT_CMD = process.execPath
process.env.MEW_AGENT_ARGS = stub

const { AGENT_WS_PATH, attachAgentWebSocket } = await import('./agentWs.ts')
const { shutdownAgentHostsForWorkspace } = await import('./agentHost.ts')
const { closeTranscriptDatabase } = await import('./agentTranscript.ts')
const { acquireWorktreeSlot } = await import('./git-worktree-pool.ts')
const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@example.test', ...args], { encoding: 'utf8', stdio: 'pipe' })

test('a prompt reaches the agent after its slot is current, in order, with one short notice', { timeout: 60_000 }, async t => {
  git('init', '-b', 'main')
  fs.writeFileSync(path.join(repo, '.gitignore'), '/.worktrees/\n')
  fs.writeFileSync(path.join(repo, 'a.txt'), 'old')
  git('add', '.'); git('commit', '-m', 'Initial')
  const { slot } = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'sync-tab' })
  const server = http.createServer()
  attachAgentWebSocket(server)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    closeTranscriptDatabase()
    shutdownAgentHostsForWorkspace(repo)
    server.close()
    await new Promise(resolve => setTimeout(resolve, 300))
    for (const dir of [repo, dataDir]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const { port } = server.address() as { port: number }
  const ws = new WebSocket(`ws://127.0.0.1:${port}${AGENT_WS_PATH}?tab=sync-tab&cwd=${encodeURIComponent(slot!.path)}`)
  const answers: Array<{ prompt: string; file: string }> = []
  const shown: string[] = []
  let idle = false
  ws.on('message', raw => {
    const event = JSON.parse(raw.toString())
    if (event.type === 'meta') idle = !!event.meta.sessionId && !event.meta.busy && event.meta.queued.length === 0
    const text = event.type === 'update' ? event.update.content?.text : undefined
    if (event.update?.sessionUpdate === 'agent_message_chunk') answers.push(JSON.parse(text))
    if (event.update?.sessionUpdate === 'user_message_chunk') shown.push(text)
  })
  const until = async (ready: () => boolean) => { while (!ready()) await new Promise(resolve => setTimeout(resolve, 20)) }
  const prompt = (text: string) => ws.send(JSON.stringify({ type: 'prompt', text }))
  await until(() => idle)

  fs.writeFileSync(path.join(repo, 'a.txt'), 'new')
  git('commit', '-am', 'Other work')
  prompt('first'); prompt('second')
  await until(() => answers.length === 2 && idle)
  assert.deepEqual(answers.map(item => item.file), ['new', 'new'])
  assert.match(answers[0].prompt, /^first\n\n<mew-context version="1">\nOther work has landed[^\n]*: a\.txt\n<\/mew-context>$/)
  assert.equal(answers[1].prompt, 'second')
  assert.deepEqual(shown, ['first', 'second'], 'the notice is not part of the visible message')

  // Closing the window right after sending must not lose the message.
  fs.writeFileSync(path.join(repo, 'a.txt'), 'newest')
  git('commit', '-am', 'More work')
  prompt('third')
  ws.close()
  const again = new WebSocket(`ws://127.0.0.1:${port}${AGENT_WS_PATH}?tab=sync-tab&cwd=${encodeURIComponent(slot!.path)}`)
  t.after(() => again.terminate())
  let replayed = ''
  again.on('message', raw => { replayed += raw.toString() })
  await until(() => replayed.includes('newest'))
  assert.match(replayed, /third/)
})
