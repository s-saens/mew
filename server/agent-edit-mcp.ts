import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { Socket } from 'node:net'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { McpServer } from '@agentclientprotocol/sdk'
import type { RequestAuth } from './reqAuth.ts'
import { canUse } from './access-policy.ts'
import { DATA_DIR } from './dataDir.ts'
import { workspacePaths } from './paths.ts'
import { editAgentText } from './agent-text-edit.ts'
import { createPrivateIpcServer, ipcEndpoint, listenPrivateIpc, removeIpcEndpoint } from './platform/ipc.ts'

const tool = {
  name: 'replace_text',
  description: 'Edit an existing UTF-8 workspace file. Use a unique exact passage from your read and its replacement. On conflict reread the affected lines.',
  inputSchema: { type: 'object', properties: { path: { type: 'string' }, expected: { type: 'string' }, replacement: { type: 'string' } }, required: ['path', 'expected', 'replacement'], additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: true },
}

type Check = (write: boolean) => Promise<RequestAuth | null>
async function request(line: string, check: Check) {
  const req = JSON.parse(line)
  const response = { jsonrpc: '2.0', id: req.id }
  try {
    const auth = await check(req.method === 'tools/call')
    if (!auth || auth.role !== 'owner' || auth.mustChangePassword || !canUse(auth, 'agent') || !canUse(auth, 'collaboration')) throw new Error('Edit access expired')
    if (req.jsonrpc !== '2.0') throw new Error('Invalid JSON-RPC')
    if (req.method === 'initialize') return { ...response, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'mew-edit', version: '1' }, instructions: 'Use replace_text for edits to existing workspace text. Read with your normal tools. On conflict reread before retrying. Follow session permissions.' } }
    if (req.method === 'ping') return { ...response, result: {} }
    if (req.method === 'tools/list') return { ...response, result: { tools: [tool] } }
    if (req.method !== 'tools/call' || req.params?.name !== tool.name) throw new Error('Unknown method or tool')
    const args = req.params.arguments
    const text = editAgentText(auth, args?.path, args?.expected, args?.replacement)
    return { ...response, result: { content: [{ type: 'text', text }] } }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Edit failed'
    return req.method === 'tools/call'
      ? { ...response, result: { isError: true, content: [{ type: 'text', text: message }] } }
      : { ...response, error: { code: -32603, message } }
  }
}

const directory = path.join(DATA_DIR, 'agent-edit')
const bindings = new Map<string, ReturnType<typeof createBinding>>()
function createBinding(id: string) {
  const inWorkspace = AsyncLocalStorage.snapshot()
  const checks = new Set<Check>()
  const sockets = new Set<Socket>()
  const endpoint = ipcEndpoint(path.join(directory, id + '.sock'))
  const server = createPrivateIpcServer(endpoint, directory, socket => {
    if (sockets.size >= 32) { socket.destroy(); return }
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    socket.on('error', () => {})
    socket.setTimeout(10000, () => socket.destroy())
    socket.setEncoding('utf8')
    let buffer = ''
    socket.on('data', chunk => {
      buffer += chunk
      if (buffer.length > 512_000) { socket.destroy(); return }
      const end = buffer.indexOf('\n')
      if (end < 0) return
      socket.pause()
      try {
        void inWorkspace(request, buffer.slice(0, end), async (write: boolean) => {
          for (const check of checks) { const auth = await check(write); if (auth && checks.has(check)) return auth }
          return null
        }).then(value => socket.end(JSON.stringify(value) + '\n')).catch(() => socket.destroy())
      } catch { socket.destroy() }
    })
  })
  const ready = listenPrivateIpc(server, endpoint)
  server.unref()
  const config: McpServer = { name: 'mew-edit', command: process.execPath, args: [fileURLToPath(new URL('./mewcat-mcp-stdio.ts', import.meta.url)), endpoint, directory], env: [] }
  return { config, ready, checks, close() {
    for (const socket of sockets) socket.destroy()
    server.close()
    removeIpcEndpoint(endpoint)
  } }
}

/** Reconnected tabs recover the endpoint already passed to their persistent agent host. */
export async function bindAgentEdit(account: string, runtime: string, tab: string, check: Check) {
  const id = createHash('sha256').update(JSON.stringify([workspacePaths.root, account, runtime, tab])).digest('hex').slice(0, 24)
  let binding = bindings.get(id)
  if (!binding) {
    if (bindings.size >= 200) throw new Error('Agent edit connection limit')
    binding = createBinding(id)
    bindings.set(id, binding)
  }
  const run = AsyncLocalStorage.snapshot()
  const scoped = (write: boolean) => run(check, write)
  binding.checks.add(scoped)
  try { await binding.ready } catch (error) {
    if (bindings.get(id) === binding) bindings.delete(id)
    throw error
  }
  return { config: binding.config, close() {
    if (!binding.checks.delete(scoped) || binding.checks.size) return
    bindings.delete(id)
    binding.close()
  } }
}
