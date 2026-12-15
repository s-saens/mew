// Session-local stdio MCP relay: one private-IPC request per JSON-RPC line.
// Plain JavaScript so each relay process skips TypeScript stripping (ADR 0248).
// native/mcp-relay is the same protocol in Rust; keep them in step.
import net from 'node:net'
import path from 'node:path'
import readline from 'node:readline'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const MAX_RESPONSE = 2_000_000

function connect(endpoint, directory) {
  // Windows named pipes need the shared HMAC handshake; Unix sockets rely on 0600 permissions.
  if (process.platform === 'win32') return createRequire(import.meta.url)('./platform/common/ipc-auth.cjs').connect(endpoint, directory)
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(endpoint)
    socket.once('error', reject)
    socket.once('connect', () => { socket.off('error', reject); socket.pause(); resolve(socket) })
  })
}

/** @returns {Promise<string>} the first response line */
export async function relayLine(endpoint, line, directory = path.dirname(endpoint)) {
  const socket = await connect(endpoint, directory)
  return new Promise((resolve, reject) => {
    let buffer = ''
    const timer = setTimeout(() => socket.destroy(new Error('MEWCAT_TIMEOUT')), 65_000)
    socket.setEncoding('utf8')
    socket.write(`${line}\n`)
    socket.on('data', chunk => {
      buffer += chunk
      if (buffer.length > MAX_RESPONSE) { socket.destroy(new Error('MEWCAT_INVALID_RESPONSE')); return }
      const end = buffer.indexOf('\n')
      if (end < 0) return
      resolve(buffer.slice(0, end))
      socket.end()
    })
    socket.on('error', reject)
    socket.on('close', () => { clearTimeout(timer); reject(new Error('MEWCAT_DISCONNECTED')) })
    socket.resume()
  })
}

/** Relays stdin requests; notifications get no reply. Usage: <endpoint> [directory] [error label] */
export function runRelay([endpoint, directory, label = 'MEWCAT_DISCONNECTED'] = process.argv.slice(2)) {
  if (!endpoint) process.exit(1)
  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  input.on('line', line => {
    let request
    try { request = JSON.parse(line) } catch { return }
    if (request?.id === undefined) return
    relayLine(endpoint, line, directory || undefined).then(response => process.stdout.write(`${response}\n`)).catch(() => {
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -32603, message: label } })}\n`)
    })
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) runRelay()
