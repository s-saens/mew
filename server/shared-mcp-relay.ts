import { spawnSync } from 'node:child_process'
import path from 'node:path'

export const SHARED_RELAY_PROTOCOL = 'mew-shared-mcp-v1'
export const SHARED_RELAY_BINARY = path.resolve(import.meta.dirname, '../native/shared-mcp-relay/mew-shared-mcp-relay')

export function preferSharedRelay(setting: string | undefined, bundled: boolean, platform = process.platform, arch = process.arch): boolean {
  return platform === 'linux' && (setting === '1' || (setting === undefined && bundled && arch === 'x64'))
}

/** Probe only the installation's optional binary, before handing a binding to ACP. */
export function compatibleSharedRelay(binary = SHARED_RELAY_BINARY): boolean {
  if (process.platform !== 'linux') return false
  const probe = spawnSync(binary, ['--protocol'], {
    encoding: 'utf8', timeout: 500, killSignal: 'SIGKILL', maxBuffer: 128, stdio: ['ignore', 'pipe', 'ignore'],
  })
  return probe.status === 0 && probe.stdout.trim() === SHARED_RELAY_PROTOCOL
}
