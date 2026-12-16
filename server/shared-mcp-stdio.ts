import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUNDLES } from './bundle-freshness.mjs'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { classifySharedMcpError, createSharedMcpConnection, expandSharedMcpValue, recordSharedMcpFailure, sharedMcpEnvironment } from './shared-mcp-oauth.ts'
import { readSharedMcpConfig, sharedMcpConfigIdentity } from './shared-mcp.ts'
import { SHARED_RELAY_PROTOCOL } from './shared-mcp-relay.ts'
import type { SharedMcpConfig } from './shared-mcp.ts'

function localLaunch(config: SharedMcpConfig) {
  if (!config.command) throw new Error('Select a local MCP server.')
  const environment = sharedMcpEnvironment(config)
  return { command: expandSharedMcpValue(config.command, environment),
    args: (config.args ?? []).map(arg => expandSharedMcpValue(arg, environment)), env: environment, cwd: config.cwd }
}

export function createSharedMcpLocalTransport(config: SharedMcpConfig) {
  return new StdioClientTransport({ ...localLaunch(config), stderr: 'ignore' })
}

/** Private, one-shot child of the Linux relay. Never send a launch plan over MCP stdio. */
function nativeControl(directory: string, name: string) {
  if (!fs.fstatSync(0).isFIFO() || !fs.fstatSync(1).isFIFO()) throw new Error('Expected private pipes')
  const request = JSON.parse(fs.readFileSync(0, 'utf8'))
  if (request.protocol !== SHARED_RELAY_PROTOCOL) throw new Error('Incompatible relay')
  const config = readSharedMcpConfig(directory, name)
  if (!config.command) throw new Error('Expected a local command')
  const identity = sharedMcpConfigIdentity(config)
  if (request.op === 'launch') {
    return { protocol: SHARED_RELAY_PROTOCOL, identity, ...localLaunch(config) }
  }
  if (request.op === 'failure' && request.identity === identity) {
    const classified = classifySharedMcpError({ code: request.timeout ? 'ETIMEDOUT' : 'EPIPE' }, 'stdio')
    recordSharedMcpFailure(directory, name, classified.status, classified.message, identity)
  }
  return { protocol: SHARED_RELAY_PROTOCOL }
}

/** Forward protocol messages in both directions, including notifications and server requests. */
export async function relaySharedMcp(local: Transport, remote: Transport, options: { onFailure?: (error: unknown) => void } = {}) {
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    await Promise.allSettled([local.close(), remote.close()])
  }
  local.onclose = () => { void close() }
  remote.onclose = () => { void close() }
  local.onerror = () => { void close() }
  remote.onerror = error => { options.onFailure?.(error); void close() }
  local.onmessage = message => {
    if ('method' in message && message.method === 'initialize') {
      const version = message.params?.protocolVersion
      if (typeof version === 'string') remote.setProtocolVersion?.(version)
    }
    void remote.send(message).catch(async error => {
      options.onFailure?.(error)
      if ('id' in message && 'method' in message) await local.send({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: 'MCP connection unavailable. Connect the server in Mew.' } }).catch(() => {})
      await close()
    })
  }
  remote.onmessage = message => { void local.send(message).catch(() => close()) }
  try { await remote.start(); await local.start() } catch (error) { options.onFailure?.(error); await close(); throw error }
  return close
}

// The bundle keeps this module's source location, so accept either file as the entry.
const entries = [fileURLToPath(import.meta.url), path.join(import.meta.dirname, BUNDLES.sharedMcp.bundle)]
if (process.argv[1] && entries.includes(path.resolve(process.argv[1]))) {
  // An older script rejects the empty directory without starting a server.
  if (process.argv[2] === '' && process.argv[3] === SHARED_RELAY_PROTOCOL) {
    try {
      const reply = nativeControl(process.argv[4], process.argv[5])
      process.stdout.write(JSON.stringify(reply), () => process.exit(0))
    } catch { process.exit(1) }
  } else {
    await runBridge(process.argv[2], process.argv[3])
  }
}

async function runBridge(directory: string, name: string) {
  if (!directory || !name) process.exit(1)
  let kind: 'remote' | 'stdio' = 'remote'
  let degraded = false
  const degrade = (error: unknown) => {
    if (degraded) return
    degraded = true
    const classified = classifySharedMcpError(error, kind)
    recordSharedMcpFailure(directory, name, classified.status, classified.message)
  }
  try {
    const config = readSharedMcpConfig(directory, name)
    kind = config.command ? 'stdio' : 'remote'
    const transport = config.command ? createSharedMcpLocalTransport(config) : undefined
    const connection = transport ? { transport, close: () => transport.close() } : createSharedMcpConnection(directory, name)
    const close = await relaySharedMcp(new StdioServerTransport(), connection.transport, { onFailure: degrade })
    process.stdin.once('end', () => { void close().finally(() => connection.close()) })
    process.once('SIGTERM', () => { void close().finally(() => connection.close()) })
    process.once('SIGINT', () => { void close().finally(() => connection.close()) })
  } catch (error) {
    degrade(error)
    process.stderr.write('MCP connection unavailable. Connect the server in Mew.\n')
    process.exitCode = 1
  }
}
