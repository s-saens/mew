import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { classifySharedMcpError, createSharedMcpConnection, recordSharedMcpFailure, rejectedSharedMcpRequest } from './shared-mcp-oauth.ts'
import { readSharedMcpConfig } from './shared-mcp.ts'
import { localLaunch } from './shared-mcp-environment.ts'
import type { SharedMcpConfig } from './shared-mcp.ts'

export function createSharedMcpLocalTransport(config: SharedMcpConfig) {
  return new StdioClientTransport({ ...localLaunch(config), stderr: 'ignore' })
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
  remote.onerror = error => {
    // HTTP transports also report recoverable events here, such as a stream they will reopen. A failed request rejects send().
    if (remote.setProtocolVersion) return
    options.onFailure?.(error); void close()
  }
  let initializeId: string | number | undefined
  local.onmessage = message => {
    // The SDK's HTTP transports speak the initialize-based protocol. Newer clients probe for the stateless
    // one first and fall back to initialize when the method is unknown.
    if (remote.setProtocolVersion && 'method' in message && 'id' in message && message.method === 'server/discover') {
      void local.send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } }).catch(() => close())
      return
    }
    if ('method' in message && 'id' in message && message.method === 'initialize') {
      initializeId = message.id
      const version = message.params?.protocolVersion
      if (typeof version === 'string') remote.setProtocolVersion?.(version)
    }
    void remote.send(message).catch(async error => {
      if (rejectedSharedMcpRequest(message, error)) {
        await local.send({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: 'The MCP server rejected this request.' } }).catch(() => close())
        return
      }
      options.onFailure?.(error)
      if ('id' in message && 'method' in message) await local.send({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: 'MCP connection unavailable. Connect the server in Mew.' } }).catch(() => {})
      await close()
    })
  }
  remote.onmessage = message => {
    // Later requests must carry the version the server chose, not the one the client proposed.
    if (initializeId !== undefined && 'result' in message && message.id === initializeId) {
      initializeId = undefined
      if (typeof message.result.protocolVersion === 'string') remote.setProtocolVersion?.(message.result.protocolVersion)
    }
    void local.send(message).catch(() => close())
  }
  try { await remote.start(); await local.start() } catch (error) { options.onFailure?.(error); await close(); throw error }
  return close
}

export async function runBridge(directory: string, name: string) {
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
