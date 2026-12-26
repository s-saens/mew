import path from 'node:path'
import { createHash } from 'node:crypto'
import type { Socket } from 'node:net'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { RequestAuth } from './reqAuth.ts'
import { canUse } from './access-policy.ts'
import { DATA_DIR } from './dataDir.ts'
import { lineRelayMcpServer } from './mcp-line-relay-config.ts'
import { workspacePaths } from './paths.ts'
import { editAgentText, validateAgentTextEdit } from './agent-text-edit.ts'
import { agentDatabaseRequest, readDatabaseTool, updateCellsTool } from './agent-database.ts'
import { broadcastAccount } from './presence.ts'
import { writeAgentTabTitle } from './userUiState.ts'
import { createPrivateIpcServer, ipcEndpoint, listenPrivateIpc, removeIpcEndpoint } from './platform/ipc.ts'

const textTool = {
  name: 'replace_text',
  description: 'Edit an existing UTF-8 workspace file. Use a unique exact passage from your read and its replacement. On conflict reread the affected lines.',
  inputSchema: { type: 'object', properties: { path: { type: 'string' }, expected: { type: 'string' }, replacement: { type: 'string' } }, required: ['path', 'expected', 'replacement'], additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: true },
}

const MAX_TITLE = 60
const titleTool = {
  name: 'set_session_title',
  description: `Name this conversation in Mew's session grid. Call it once per reply, before the final answer, with a short title for the whole conversation in the user's language (up to ${MAX_TITLE} characters). Do not mention it in the reply.`,
  inputSchema: { type: 'object', properties: { title: { type: 'string', maxLength: MAX_TITLE } }, required: ['title'], additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}

type Session = { account: string; tab: string; titleOnly?: boolean }
type Check = (rel?: string) => Promise<RequestAuth | null>

const instructions = [
  'Use replace_text for existing workspace text, including files the user is editing. Read with your normal tools. Replace only the intended passage.',
  'For data-mew-db blocks, use read_database and update_database_cells with the Markdown path and databaseId. Never edit SQLite directly.',
  'On conflict, wait for autosave and reread before retrying. Respect permission denials.',
  'Once per reply, call set_session_title before the final answer. Never retry it.',
].join(' ')

async function callTool(name: string, args: Record<string, unknown>, check: Check) {
  const authorize = async (label?: string) => requireEditAccess(await check(label))
  if (name === readDatabaseTool.name || name === updateCellsTool.name) {
    return agentDatabaseRequest(args, name === updateCellsTool.name, authorize)
  }
  if (name !== textTool.name) throw new Error('Unknown tool')
  const { path, expected, replacement } = args
  if (typeof path !== 'string' || typeof expected !== 'string' || typeof replacement !== 'string') throw new Error('Invalid text edit')
  validateAgentTextEdit(path, expected, replacement)
  return editAgentText(await authorize(path), path, expected, replacement)
}

function setTitle(args: Record<string, unknown>, { account, tab }: Session) {
  const title = typeof args.title === 'string' ? args.title.replace(/\s+/g, ' ').trim() : ''
  if (!title) throw new Error('A title is required')
  const workspacePath = writeAgentTabTitle(account, tab, [...title].slice(0, MAX_TITLE).join(''))
  if (workspacePath) broadcastAccount(account, { type: 'agent-tabs', workspacePath })
  return 'Saved'
}

function requireAgentAccess(auth: RequestAuth | null) {
  if (!auth) throw new Error('No active authenticated agent connection')
  if (auth.mustChangePassword || !canUse(auth, 'agent')) throw new Error('Agent access is required')
  return auth
}

function canEdit(auth: RequestAuth) {
  return auth.role === 'owner' && !auth.mustChangePassword && canUse(auth, 'agent') && canUse(auth, 'collaboration')
}

function requireEditAccess(auth: RequestAuth | null) {
  if (!auth) throw new Error('No active authenticated agent connection')
  if (!canEdit(auth)) {
    throw new Error('Editing requires owner access with agent and collaboration enabled')
  }
  return auth
}

async function request(line: string, check: Check, session: Session) {
  const req = JSON.parse(line)
  const response = { jsonrpc: '2.0', id: req.id }
  try {
    if (req.jsonrpc !== '2.0') throw new Error('Invalid JSON-RPC')
    const auth = requireAgentAccess(await check())
    if (req.method === 'initialize') return { ...response, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'mew-edit', version: '1' }, instructions } }
    if (req.method === 'ping') return { ...response, result: {} }
    if (req.method === 'tools/list') return { ...response, result: { tools: !session.titleOnly && canEdit(auth) ? [textTool, readDatabaseTool, updateCellsTool, titleTool] : [titleTool] } }
    if (req.method !== 'tools/call') throw new Error('Unknown method')
    const args = req.params?.arguments ?? {}
    if (session.titleOnly && req.params?.name !== titleTool.name) throw new Error('File tools are restricted to the primary workspace root; edit files directly inside this worktree')
    const text = req.params?.name === titleTool.name ? setTitle(args, session) : await callTool(req.params?.name, args, check)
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
function createBinding(id: string, session: Session) {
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
        // Leave time for one approval before the stdio relay's 65-second deadline.
        socket.setTimeout(60_000)
        void inWorkspace(request, buffer.slice(0, end), async (rel?: string) => {
          for (const check of checks) {
            const auth = await check(rel)
            if (socket.destroyed || !checks.has(check)) return null
            if (auth) return auth
          }
          return null
        }, session).then(value => socket.end(JSON.stringify(value) + '\n')).catch(() => socket.destroy())
      } catch { socket.destroy() }
    })
  })
  const ready = listenPrivateIpc(server, endpoint)
  server.unref()
  const config = lineRelayMcpServer('mew-edit', endpoint, directory)
  return { config, ready, checks, close() {
    for (const socket of sockets) socket.destroy()
    server.close()
    removeIpcEndpoint(endpoint)
  } }
}

/** Reconnected tabs recover the endpoint already passed to their persistent agent host. */
export async function bindAgentEdit(account: string, runtime: string, tab: string, check: Check, options: { titleOnly?: boolean } = {}) {
  const titleOnly = options.titleOnly === true
  const id = createHash('sha256').update(JSON.stringify([workspacePaths.root, account, runtime, tab, titleOnly])).digest('hex').slice(0, 24)
  let binding = bindings.get(id)
  if (!binding) {
    if (bindings.size >= 200) throw new Error('Agent edit connection limit')
    binding = createBinding(id, { account, tab, titleOnly })
    bindings.set(id, binding)
  }
  const run = AsyncLocalStorage.snapshot()
  const scoped: Check = rel => run(check, rel)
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
