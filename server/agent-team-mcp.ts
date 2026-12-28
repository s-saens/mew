import path from 'node:path'
import { createHash } from 'node:crypto'
import type { Socket } from 'node:net'
import type { McpServerStdio } from '@agentclientprotocol/sdk'
import { DATA_DIR } from './dataDir.ts'
import { lineRelayMcpServer } from './mcp-line-relay-config.ts'
import { createPrivateIpcServer, ipcEndpoint, listenPrivateIpc, removeIpcEndpoint } from './platform/ipc.ts'

export interface TeamMcpHandlers {
  listMembers: () => unknown
  dispatch: (args: { memberId: string; task: string; parallel?: boolean; isolated?: boolean }) => Promise<unknown>
  wait: (args: { dispatchIds?: string[]; timeoutSec?: number }) => Promise<unknown>
  status: () => unknown
}

const listMembersTool = {
  name: 'team_list_members',
  description: 'List the worker agents in this team with their id, name, runtime, model, permission level, role, and remaining dispatch budget.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}

const dispatchTool = {
  name: 'team_dispatch',
  description: 'Assign a subtask to a worker agent in this team. Set parallel=true to launch multiple workers concurrently and wait with team_wait; parallel=false awaits completion (up to 45s per call).',
  inputSchema: {
    type: 'object',
    properties: {
      memberId: { type: 'string', description: 'Worker member id from team_list_members.' },
      task: { type: 'string', description: 'Clear, self-contained task prompt for the worker.' },
      parallel: { type: 'boolean', description: 'Run asynchronously so other workers can run in parallel (default false).' },
      isolated: { type: 'boolean', description: 'Use a dedicated isolated worktree slot for parallel write workers (default true).' },
    },
    required: ['memberId', 'task'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
}

const waitTool = {
  name: 'team_wait',
  description: 'Wait for running parallel worker dispatches to finish and return their results, summaries, and changed files. Waits up to 45 seconds per call; call again if timedOut is true.',
  inputSchema: {
    type: 'object',
    properties: {
      dispatchIds: { type: 'array', items: { type: 'string' }, description: 'Optional subset of dispatch IDs to wait for; omit to wait for all pending dispatches.' },
      timeoutSec: { type: 'number', description: 'Maximum seconds to wait in this call (1 to 45, default 45).' },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}

const statusTool = {
  name: 'team_status',
  description: 'Inspect the current status, summary, and changed files of all worker dispatches in this team run.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}

const TOOLS = [listMembersTool, dispatchTool, waitTool, statusTool]

const INSTRUCTIONS = [
  'You are the Lead Coordinator of a Mew Agent Team.',
  'Call team_list_members first to inspect available worker agents and their permissions.',
  'Use team_dispatch to delegate subtasks to workers (use parallel=true for independent tasks, then team_wait to collect results).',
  'After gathering worker results, synthesize a concise, accurate final summary for the user.',
].join(' ')

async function handleRpcLine(line: string, handlers: TeamMcpHandlers, isActive: () => boolean) {
  const req = JSON.parse(line) as { jsonrpc?: unknown; id?: unknown; method?: string; params?: { name?: string; arguments?: Record<string, unknown> } }
  const response = { jsonrpc: '2.0', id: req.id }
  try {
    if (req.jsonrpc !== '2.0') throw new Error('Invalid JSON-RPC')
    if (!isActive()) throw new Error('Team run is no longer active')
    if (req.method === 'initialize') {
      return { ...response, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'mew-team', version: '1' }, instructions: INSTRUCTIONS } }
    }
    if (req.method === 'ping') return { ...response, result: {} }
    if (req.method === 'tools/list') return { ...response, result: { tools: TOOLS } }
    if (req.method !== 'tools/call') throw new Error('Unknown method')

    const name = req.params?.name
    const args = req.params?.arguments ?? {}
    let payload: unknown
    if (name === listMembersTool.name) {
      payload = handlers.listMembers()
    } else if (name === statusTool.name) {
      payload = handlers.status()
    } else if (name === dispatchTool.name) {
      if (typeof args.memberId !== 'string' || !args.memberId.trim()) throw new Error('memberId is required')
      if (typeof args.task !== 'string' || !args.task.trim()) throw new Error('task is required')
      payload = await handlers.dispatch({
        memberId: args.memberId.trim(),
        task: args.task.trim(),
        parallel: args.parallel === true,
        isolated: args.isolated !== false,
      })
    } else if (name === waitTool.name) {
      const dispatchIds = Array.isArray(args.dispatchIds) ? args.dispatchIds.filter((id): id is string => typeof id === 'string') : undefined
      const timeoutSec = typeof args.timeoutSec === 'number' && Number.isFinite(args.timeoutSec) ? args.timeoutSec : undefined
      payload = await handlers.wait({ dispatchIds, timeoutSec })
    } else {
      throw new Error(`Unknown tool: ${String(name)}`)
    }
    return { ...response, result: { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] } }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return req.method === 'tools/call'
      ? { ...response, result: { isError: true, content: [{ type: 'text', text: message }] } }
      : { ...response, error: { code: -32603, message } }
  }
}

export interface BoundAgentTeamMcp {
  config: McpServerStdio
  endpoint: string
  close: () => void
}

export async function bindAgentTeamMcp(
  runId: string,
  account: string,
  handlers: TeamMcpHandlers,
  ipcDir = path.join(DATA_DIR, 'agent-teams', 'ipc'),
): Promise<BoundAgentTeamMcp> {
  const hash = createHash('sha256').update(JSON.stringify([runId, account, process.pid])).digest('hex').slice(0, 24)
  const endpoint = ipcEndpoint(path.join(ipcDir, `${hash}.sock`))
  const sockets = new Set<Socket>()
  let active = true

  const server = createPrivateIpcServer(endpoint, ipcDir, socket => {
    if (!active || sockets.size >= 32) { socket.destroy(); return }
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    socket.on('error', () => {})
    socket.setTimeout(55_000, () => socket.destroy())
    socket.setEncoding('utf8')
    let buffer = ''
    socket.on('data', chunk => {
      buffer += chunk
      if (buffer.length > 512_000) { socket.destroy(); return }
      const end = buffer.indexOf('\n')
      if (end < 0) return
      socket.pause()
      void handleRpcLine(buffer.slice(0, end), handlers, () => active)
        .then(value => socket.end(`${JSON.stringify(value)}\n`))
        .catch(() => socket.destroy())
    })
  })

  await listenPrivateIpc(server, endpoint)
  server.unref()
  const config = lineRelayMcpServer('mew-team', endpoint, ipcDir)

  return {
    config,
    endpoint,
    close() {
      active = false
      for (const socket of sockets) socket.destroy()
      server.close()
      removeIpcEndpoint(endpoint)
    },
  }
}
