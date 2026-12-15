import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { NATIVE_RELAY, nativeRelayAvailable } from './mcp-line-relay-config.ts'

const script = fileURLToPath(new URL('./mcp-line-relay.mjs', import.meta.url))
const relays: [string, string, string[]][] = [['script', process.execPath, [script]]]
if (nativeRelayAvailable()) relays.push(['native', NATIVE_RELAY, []])
else test('native relay', { skip: 'native/mcp-relay is not built' }, () => {})

for (const [kind, command, prefix] of relays) test(`${kind} relay answers requests concurrently, skips notifications and reports disconnects`, { skip: process.platform === 'win32' }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-relay-'))
  const endpoint = path.join(directory, 'relay.sock')
  const seen: string[] = []
  const server = net.createServer(socket => {
    readline.createInterface({ input: socket }).once('line', line => {
      const request = JSON.parse(line)
      seen.push(request.method)
      if (request.method === 'drop') { socket.destroy(); return }
      // The slow request must not delay the fast one.
      setTimeout(() => socket.end(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, result: request.method })}\n`), request.method === 'slow' ? 300 : 0)
    })
  })
  await new Promise<void>(resolve => server.listen(endpoint, resolve))
  const child = spawn(command, [...prefix, endpoint, directory, 'TEST_DISCONNECTED'], { stdio: ['pipe', 'pipe', 'inherit'] })
  const replies: unknown[] = []
  readline.createInterface({ input: child.stdout }).on('line', line => replies.push(JSON.parse(line)))
  for (const message of [{ id: 1, method: 'slow' }, { method: 'notify' }, 'not json', { id: 'b', method: 'fast' }, { id: 3, method: 'drop' }])
    child.stdin.write(`${typeof message === 'string' ? message : JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  child.stdin.end()
  await new Promise(resolve => child.once('exit', resolve))
  server.close(); fs.rmSync(directory, { recursive: true, force: true })
  assert.deepEqual(seen.sort(), ['drop', 'fast', 'slow'])
  assert.deepEqual(replies.at(-1), { jsonrpc: '2.0', id: 1, result: 'slow' })
  assert.deepEqual((replies.slice(0, 2) as { id: unknown }[]).sort((a, b) => String(a.id).localeCompare(String(b.id))), [
    { jsonrpc: '2.0', id: 3, error: { code: -32603, message: 'TEST_DISCONNECTED' } },
    { jsonrpc: '2.0', id: 'b', result: 'fast' },
  ])
})
