// Chooses how a runtime launches Mew's session-local stdio MCP relay. ADR 0248.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { McpServerStdio } from '@agentclientprotocol/sdk'

export const NATIVE_RELAY = fileURLToPath(new URL('../native/mcp-relay/mew-mcp-relay', import.meta.url))
const SCRIPT_RELAY = fileURLToPath(new URL('./mcp-line-relay.mjs', import.meta.url))

/** The native relay (about 2 MB resident) speaks Unix sockets only; Windows and installs without it use the script. */
export function nativeRelayAvailable(file = NATIVE_RELAY): boolean {
  if (process.platform === 'win32') return false
  try { fs.accessSync(file, fs.constants.X_OK); return true } catch { return false }
}

export function lineRelayMcpServer(name: string, endpoint: string, directory: string, label?: string): McpServerStdio {
  const args = [endpoint, directory, ...(label ? [label] : [])]
  return nativeRelayAvailable()
    ? { name, command: NATIVE_RELAY, args, env: [] }
    : { name, command: process.execPath, args: [SCRIPT_RELAY, ...args], env: [] }
}
