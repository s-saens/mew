// Attributes host processes to this Mew installation for the resource popup.
import type { MewProcess } from '../shared/mew-process.ts'

export interface ProcessRow { pid: number; ppid: number; cmd: string }

const SERVER: MewProcess = { id: 'server', kind: 'server' }
const TERMINAL: MewProcess = { id: 'terminal', kind: 'terminal' }
// Supervisors outlive the server and keep running from an older release folder, so match the entry name only.
const AGENT_HOST = /agentHost(?:\.bundle)?\.(?:mjs|js|ts)"? --host (\S+) (\S+) "?(.+?)"?$/
const TERMINAL_TOOL = /(?:^|[\\/])(?:herdr-core|hc)(?:\.exe)?"? (attach|hold|serve)\b/

/**
 * Each process joins the outermost Mew root above it: the server, an agent supervisor, or the terminal
 * session holder. The walk stops at the server, so whatever launched Mew never owns it.
 */
export function mewProcesses(rows: ProcessRow[], { serverPid, terminalSession, isTerminalDaemon = () => false }: {
  serverPid: number
  /** herdr-core session name of this installation; other sessions belong to the user. */
  terminalSession: string
  /** `herdr-core serve` names its session only in the environment. */
  isTerminalDaemon?: (pid: number) => boolean
}): Map<number, MewProcess> {
  const byPid = new Map(rows.map(row => [row.pid, row]))
  const agents = new Map<string, MewProcess>()

  const root = ({ pid, cmd }: ProcessRow): MewProcess | undefined => {
    const agent = AGENT_HOST.exec(cmd)
    if (agent) {
      const [, runtime, tab, workspace] = agent
      const id = `agent:${runtime}:${tab}:${workspace}`
      if (!agents.has(id)) agents.set(id, { id, kind: 'agent', runtime, workspace })
      return agents.get(id)
    }
    const tool = TERMINAL_TOOL.exec(cmd)?.[1]
    if (tool === 'hold' && cmd.includes(terminalSession)) return TERMINAL
    if (tool === 'serve' && isTerminalDaemon(pid)) return TERMINAL
  }

  const result = new Map<number, MewProcess>()
  for (const row of rows) {
    let group: MewProcess | undefined
    let attached = false
    // ponytail: Windows keeps a dead parent's pid, so a reused pid can misplace a row; compare start times if it shows up.
    const seen = new Set<number>()
    for (let at: ProcessRow | undefined = row; at && !seen.has(at.pid); at = byPid.get(at.ppid)) {
      seen.add(at.pid)
      if (at.pid === serverPid) { group ??= attached ? TERMINAL : SERVER; break }
      // The user can attach to a terminal elsewhere, so a client counts only once the server is found above it.
      attached ||= TERMINAL_TOOL.exec(at.cmd)?.[1] === 'attach'
      group = root(at) ?? group
    }
    if (group) result.set(row.pid, group)
  }
  return result
}
