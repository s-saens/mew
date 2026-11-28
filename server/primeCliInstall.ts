import os from 'node:os'
import path from 'node:path'
import { windowsShell } from '../packages/tmux-term/src/server/backends/psmux.ts'
import type { SpawnSpec } from './agentRuntimes.ts'

export function primeInstallPrefix(home = os.homedir()): string {
  return process.env.PRIME_AGENT_RUST_PREFIX || path.join(home, '.local')
}

export function primeInstallSpec(): SpawnSpec {
  return process.platform === 'win32'
    ? { cmd: windowsShell(), args: ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference = 'Stop'; Invoke-RestMethod 'https://app.primeintellect.ai/prime-agent/install.ps1' | Invoke-Expression"] }
    : {
        cmd: 'bash',
        args: ['-o', 'pipefail', '-c', 'curl -fsSL https://app.primeintellect.ai/prime-agent/install.sh | sh'],
        env: { PRIME_AGENT_PRESERVE_NPM_BRIDGE: '1' },
      }
}
