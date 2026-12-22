import { createHash, randomBytes } from 'node:crypto'
import { encodedCommand, windowsShell } from './backends/psmux.ts'
import { findHerdrCoreExecutable, herdrRequest, launchHerdrTerminal, runHerdrCommand } from './herdr-core.ts'
import { createTmuxManager, isValidSessionName, TmuxError, type TmuxManager } from './tmux.ts'

const SESSION_LABEL = 'mew-session'
const OWNER_LABEL = 'mew-terminal'
// herdr-core addresses are base-36 ids such as t7, t1h and t2p.
export const HERDR_ADDRESS = /^t[1-9a-z][0-9a-z]*$/

interface HerdrRecord {
  address: string
  name: string | null
  state: string
  pid: number | null
  created_ms: number
  labels: Record<string, string>
}

export function managedHerdrEnv(): NodeJS.ProcessEnv {
  const { HC_SOCKET: _socket, ...env } = process.env
  const id = createHash('sha256').update(env.MEW_DATA_DIR || 'default').digest('hex').slice(0, 12)
  return { ...env, HC_SESSION: env.MEW_HC_SESSION || `mew-${id}` }
}

function managedName(session: string): string {
  return `mew-${createHash('sha256').update(session).digest('hex').slice(0, 28)}`
}

export function pickHerdrTerminalName(
  session: string,
  liveNames: Iterable<string>,
  randomName: () => string = () => `mew-${randomBytes(14).toString('hex')}`,
): string {
  const used = new Set(liveNames)
  const requested = managedName(session)
  return used.has(requested) ? randomName() : requested
}

export function isHerdrNameConflict(error: unknown): boolean {
  return error instanceof Error && /a live terminal is already named\b/i.test(error.message)
}

function commandArgs(command?: string): string[] {
  return command === undefined ? [] : process.platform === 'win32'
    ? [windowsShell(), ...encodedCommand(command)]
    : ['/bin/sh', '-c', command]
}

async function listHerdrTerminals(executable: string, labels?: Record<string, string>): Promise<HerdrRecord[]> {
  const { terminals } = await herdrRequest<{ terminals: HerdrRecord[] }>(
    executable, 'terminal.list', labels ? { labels } : {}, managedHerdrEnv(),
  )
  return terminals.filter(row => row.state === 'live')
}

async function listHerdr(executable: string, session?: string): Promise<HerdrRecord[]> {
  const labels = { [OWNER_LABEL]: '1', ...(session ? { [SESSION_LABEL]: session } : {}) }
  const terminals = await listHerdrTerminals(executable, labels)
  return terminals.filter(row => HERDR_ADDRESS.test(row.address) && isValidSessionName(row.labels?.[SESSION_LABEL] ?? ''))
}

function hasManagedSession(rows: HerdrRecord[], session: string): boolean {
  return rows.some(row => row.labels?.[OWNER_LABEL] === '1' && row.labels?.[SESSION_LABEL] === session)
}

async function herdrTarget(session: string) {
  const executable = findHerdrCoreExecutable()
  if (!executable) return null
  const row = (await listHerdr(executable, session)).find(row => row.labels[SESSION_LABEL] === session)
  return row ? { executable, address: row.address } : null
}

export async function managedHerdrAttach(session: string) {
  const target = await herdrTarget(session)
  return target && {
    command: target.executable,
    args: ['attach', '--history', '500', target.address],
    env: managedHerdrEnv(),
  }
}

function assertSession(session: string) {
  if (!isValidSessionName(session)) throw new TmuxError('Invalid terminal session name')
}

export function createTerminalManager({ cwd }: { cwd: string }): TmuxManager {
  const legacy = createTmuxManager({ cwd })
  const starting = new Set<string>()
  const run = (executable: string, args: string[], timeout?: number) =>
    runHerdrCommand(executable, args, { env: managedHerdrEnv(), timeout })
  const activeHerdr = () => {
    const executable = findHerdrCoreExecutable()
    return executable ? listHerdr(executable) : Promise.resolve([])
  }

  async function start(session: string, directory: string, command?: string) {
    assertSession(session)
    if (starting.has(session)) throw new TmuxError('Terminal session already exists')
    const executable = findHerdrCoreExecutable()
    if (!executable) throw new TmuxError('herdr-core (hc) is required. Install it from the Terminal picker.')
    starting.add(session)
    try {
      const allLive = await listHerdrTerminals(executable)
      if (hasManagedSession(allLive, session)) throw new TmuxError('Terminal session already exists')
      const name = pickHerdrTerminalName(session, allLive.flatMap(row => row.name ? [row.name] : []))
      const env = managedHerdrEnv()
      const labels = { [OWNER_LABEL]: '1', [SESSION_LABEL]: session }
      try {
        await launchHerdrTerminal(executable, name, directory, commandArgs(command), env, labels)
      } catch (error) {
        if (!isHerdrNameConflict(error)) throw error
        const latest = await listHerdrTerminals(executable)
        if (hasManagedSession(latest, session)) throw new TmuxError('Terminal session already exists')
        await launchHerdrTerminal(executable, `mew-${randomBytes(14).toString('hex')}`, directory, commandArgs(command), env, labels)
      }
    } finally {
      starting.delete(session)
    }
  }

  const manager: TmuxManager = {
    cwd,
    async list() {
      const [herdr, tmux] = await Promise.all([activeHerdr(), legacy.list()])
      const current = herdr.map(row => ({
        name: row.labels[SESSION_LABEL], createdAt: Math.floor(row.created_ms / 1000), attached: false, windows: 1,
      }))
      const names = new Set(current.map(row => row.name))
      return [...current, ...tmux.filter(row => !names.has(row.name))]
    },
    async listPanePids() {
      const [herdr, tmux] = await Promise.all([activeHerdr(), legacy.listPanePids().catch(() => [])])
      const names = new Set(herdr.map(row => row.labels[SESSION_LABEL]))
      return [
        ...herdr.flatMap(row => row.pid ? [{ session: row.labels[SESSION_LABEL], pid: row.pid }] : []),
        ...tmux.filter(row => !names.has(row.session)),
      ]
    },
    create: (name, directory) => start(name, directory ?? manager.cwd),
    startCommand: (name, command, directory) => start(name, directory, command),
    async runCommand(name, command, directory) {
      await start(name, directory, command)
    },
    async kill(name) {
      assertSession(name)
      const target = await herdrTarget(name)
      if (!target) return legacy.kill(name)
      try { await run(target.executable, ['kill', target.address]) }
      catch (error) { if (await herdrTarget(name)) throw error }
    },
    async rename(name, next) {
      assertSession(name)
      assertSession(next)
      if (name === next) return
      if ((await manager.list()).some(row => row.name === next)) throw new TmuxError('Terminal session already exists')
      const target = await herdrTarget(name)
      if (!target) return legacy.rename(name, next)
      await run(target.executable, ['label', target.address, `${SESSION_LABEL}=${next}`])
    },
    async sendKey(name, key) {
      assertSession(name)
      const target = await herdrTarget(name)
      if (!target) return legacy.sendKey(name, key)
      await run(target.executable, ['keys', target.address, 'esc'])
    },
    async sendInput(name, input) {
      assertSession(name)
      const target = await herdrTarget(name)
      if (!target) return legacy.sendInput(name, input)
      await run(target.executable, ['send', '--force', target.address, '--', input])
    },
    async capture(name, lines = 200, timeout) {
      assertSession(name)
      const target = await herdrTarget(name)
      if (!target) return legacy.capture(name, lines, timeout)
      return (await run(target.executable, ['read', '--lines', String(Math.min(500, Math.max(1, lines))), target.address], timeout)).stdout
    },
  }
  return manager
}
