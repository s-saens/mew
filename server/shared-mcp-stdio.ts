import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUNDLES } from './bundle-freshness.mjs'
import { localLaunch } from './shared-mcp-environment.ts'
import { readSharedMcpConfig, sharedMcpConfigIdentity } from './shared-mcp.ts'
import { SHARED_RELAY_PROTOCOL } from './shared-mcp-relay.ts'

/** Private, one-shot child of the Linux relay. Never send a launch plan over MCP stdio. */
async function nativeControl(directory: string, name: string) {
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
    const { classifySharedMcpError, recordSharedMcpFailure } = await import('./shared-mcp-oauth.ts')
    const classified = classifySharedMcpError({ code: request.timeout ? 'ETIMEDOUT' : 'EPIPE' }, 'stdio')
    recordSharedMcpFailure(directory, name, classified.status, classified.message, identity)
  }
  return { protocol: SHARED_RELAY_PROTOCOL }
}

// The bundle keeps this module's source location, so accept either file as the entry.
const entries = [fileURLToPath(import.meta.url), path.join(import.meta.dirname, BUNDLES.sharedMcp.bundle)]
if (process.argv[1] && entries.includes(path.resolve(process.argv[1]))) {
  // An older script rejects the empty directory without starting a server.
  if (process.argv[2] === '' && process.argv[3] === SHARED_RELAY_PROTOCOL) {
    try {
      const reply = await nativeControl(process.argv[4], process.argv[5])
      process.stdout.write(JSON.stringify(reply), () => process.exit(0))
    } catch { process.exit(1) }
  } else {
    const { runBridge } = await import('./shared-mcp-bridge.ts')
    await runBridge(process.argv[2], process.argv[3])
  }
}
