import test from 'node:test'
import assert from 'node:assert/strict'
import { mewProcesses, type ProcessRow } from './mew-processes.ts'

const session = 'mew-0123456789ab'
const attribute = (rows: ProcessRow[], serverPid = 100) =>
  mewProcesses(rows, { serverPid, terminalSession: session, isTerminalDaemon: pid => pid === 300 })
const kinds = (rows: ProcessRow[], serverPid?: number) =>
  Object.fromEntries([...attribute(rows, serverPid)].map(([pid, group]) => [pid, group.id]))

test('server children, agent conversations, and terminals form separate groups', () => {
  assert.deepEqual(kinds([
    { pid: 1, ppid: 0, cmd: '/sbin/init' },
    { pid: 100, ppid: 1, cmd: 'node server/start.mjs' },
    { pid: 101, ppid: 100, cmd: 'node /mew/server/remote-access-rtc.mjs' },
    { pid: 102, ppid: 100, cmd: '/home/me/.local/bin/herdr-core attach --history 500 t7' },
    { pid: 110, ppid: 100, cmd: 'node /mew/server/agentHost.bundle.mjs --host claude tab1 /work/my app' },
    { pid: 111, ppid: 110, cmd: 'node /mew/.data/claude-agent-acp' },
    { pid: 112, ppid: 111, cmd: 'claude' },
    { pid: 120, ppid: 100, cmd: 'node /mew/server/agentHost.ts --host claude tab2 /work/my app' },
    { pid: 300, ppid: 1, cmd: '/home/me/.local/bin/herdr-core serve' },
    { pid: 301, ppid: 1, cmd: `/home/me/.local/bin/herdr-core hold --socket /run/herdr-core/${session}.holder.a.sock` },
    { pid: 302, ppid: 301, cmd: '/usr/bin/zsh -l' },
    { pid: 303, ppid: 302, cmd: 'npm run dev' },
  ]), {
    100: 'server', 101: 'server', 102: 'terminal',
    110: 'agent:claude:tab1:/work/my app', 111: 'agent:claude:tab1:/work/my app', 112: 'agent:claude:tab1:/work/my app',
    120: 'agent:claude:tab2:/work/my app',
    300: 'terminal', 301: 'terminal', 302: 'terminal', 303: 'terminal',
  })
})

test('a supervisor that outlived its server and older release folder stays grouped', () => {
  const groups = attribute([
    { pid: 100, ppid: 1, cmd: 'node server/cli-host.js' },
    { pid: 500, ppid: 1, cmd: '"C:\\Program Files\\nodejs\\node.exe" "C:\\mew\\0.1.15\\server\\agentHost.bundle.mjs" --host codex tab9 "C:\\Users\\me\\my app"' },
    { pid: 501, ppid: 500, cmd: 'codex.exe app-server' },
  ])
  assert.deepEqual(groups.get(501), { id: 'agent:codex:tab9:C:\\Users\\me\\my app', kind: 'agent', runtime: 'codex', workspace: 'C:\\Users\\me\\my app' })
})

test('processes outside Mew stay unattributed, including the terminal that launched it', () => {
  assert.deepEqual(kinds([
    { pid: 10, ppid: 1, cmd: '/usr/bin/zsh' },
    { pid: 100, ppid: 10, cmd: 'node server/start.mjs' },
    { pid: 20, ppid: 1, cmd: 'herdr-core hold --socket /run/herdr-core/default.holder.b.sock' },
    { pid: 21, ppid: 20, cmd: '/usr/bin/zsh' },
    { pid: 22, ppid: 21, cmd: 'herdr-core attach t1' },
    { pid: 23, ppid: 1, cmd: 'herdr-core serve' },
  ]), { 100: 'server' })
})

test('an agent command that mentions a supervisor or runs its own server keeps the outer conversation', () => {
  const agent = 'agent:claude:tab1:/work'
  assert.deepEqual(kinds([
    { pid: 100, ppid: 1, cmd: 'node server/start.mjs' },
    { pid: 110, ppid: 100, cmd: 'node /mew/server/agentHost.bundle.mjs --host claude tab1 /work' },
    { pid: 111, ppid: 110, cmd: 'zsh -c grep agentHost.bundle.mjs --host codex other /elsewhere' },
    { pid: 112, ppid: 111, cmd: 'node server/start.mjs' },
  ]), { 100: 'server', 110: agent, 111: agent, 112: agent })
})

test('a parent cycle from reused pids ends without a group', () => {
  assert.deepEqual(kinds([{ pid: 7, ppid: 8, cmd: 'a' }, { pid: 8, ppid: 7, cmd: 'b' }]), {})
})
