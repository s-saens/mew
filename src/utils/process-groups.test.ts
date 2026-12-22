import test from 'node:test'
import assert from 'node:assert/strict'
import { groupProcesses, processLabel } from './process-groups.ts'

const agent = { id: 'agent:claude:a:/work', kind: 'agent' as const, runtime: 'claude', workspace: '/work' }
const server = { id: 'server', kind: 'server' as const }
const row = (pid: number, cpu: number, memMb: number, mew?: typeof agent | typeof server) =>
  ({ pid, name: `p${pid}`, cmd: '', cpu, memMb, gpuMemMb: 0, mew })

test('groups add up to the Mew total and follow the chosen measurement', () => {
  const processes = [row(1, 5, 100, server), row(2, 1, 200, agent), row(3, 2, 50, agent), row(4, 9, 900)]
  const byMemory = groupProcesses(processes, 'memMb')
  assert.deepEqual(byMemory.groups.map(group => [group.mew.id, group.memMb, group.processes.map(item => item.pid)]),
    [[agent.id, 250, [2, 3]], ['server', 100, [1]]])
  assert.deepEqual(byMemory.mew, { cpu: 8, memMb: 350, gpuMemMb: 0 })
  assert.deepEqual(byMemory.others.map(item => item.pid), [4])
  const byCpu = groupProcesses(processes, 'cpu')
  assert.deepEqual(byCpu.groups.map(group => [group.mew.id, group.processes.map(item => item.pid)]), [['server', [1]], [agent.id, [3, 2]]])
})

test('process labels name the script or full executable instead of a thread or cut name', () => {
  assert.equal(processLabel({ name: 'MainThread', cmd: '/usr/bin/node --max-semi-space-size=4 server/start.mjs' }), 'start.mjs')
  assert.equal(processLabel({ name: 'MainThread', cmd: 'node -e setInterval(()=>{},1)' }), 'node')
  assert.equal(processLabel({ name: 'docker-desktop-', cmd: '/mnt/docker-desktop-user-distro proxy' }), 'docker-desktop-user-distro')
  assert.equal(processLabel({ name: 'claude', cmd: '/home/me/.local/bin/claude' }), 'claude')
  assert.equal(processLabel({ name: 'kworker', cmd: '' }), 'kworker')
})
