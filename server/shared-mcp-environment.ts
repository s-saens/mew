import type { SharedMcpConfig } from './shared-mcp.ts'

export class SharedMcpEnvError extends Error {
  readonly code = 'MCP_ENV_MISSING'
  readonly variable?: string
  constructor(message: string, variable?: string) { super(message); this.variable = variable }
}

export function expandSharedMcpValue(value: string, environment: NodeJS.ProcessEnv = process.env): string {
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, key: string) => {
    const expanded = environment[key]
    if (expanded === undefined) throw new SharedMcpEnvError('A required MCP environment variable is unavailable.', key)
    return expanded
  })
}
export function sharedMcpEnvironment(config: SharedMcpConfig): Record<string, string> {
  const environment = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  const definitions = config.env ?? {}, resolved = new Map<string, string>()
  const resolve = (key: string, trail: string[]): string => {
    if (resolved.has(key)) return resolved.get(key)!
    if (trail.includes(key)) throw new SharedMcpEnvError('MCP environment variables contain a circular reference.')
    if (!Object.hasOwn(definitions, key)) {
      if (process.env[key] === undefined) throw new SharedMcpEnvError('A required MCP environment variable is unavailable.', key)
      return process.env[key]!
    }
    const value = definitions[key].replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, reference: string) => {
      if (reference === key && process.env[key] !== undefined) return process.env[key]!
      return resolve(reference, [...trail, key])
    })
    resolved.set(key, value)
    return value
  }
  for (const key of Object.keys(definitions)) Object.defineProperty(environment, key, { value: resolve(key, []), enumerable: true, writable: true, configurable: true })
  return environment
}

export function localLaunch(config: SharedMcpConfig) {
  if (!config.command) throw new Error('Select a local MCP server.')
  const environment = sharedMcpEnvironment(config)
  return { command: expandSharedMcpValue(config.command, environment),
    args: (config.args ?? []).map(arg => expandSharedMcpValue(arg, environment)), env: environment, cwd: config.cwd }
}
