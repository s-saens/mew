import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { AgentTeamStore, normalizeAgentTeamInput } from './agent-teams.ts'
import {
  AgentTeamEngine,
  formatIncompleteStepError,
  isTeamMcpTool,
  permissionPrefix,
  pickReadOnlyMode,
  renderStagePrompt,
  shouldAllowTeamPermission,
} from './agent-team-runner.ts'
import type { AgentTeamRun } from '../shared/agent-teams.ts'

async function callIpc(endpoint: string, payload: object): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(endpoint)
    socket.setEncoding('utf8')
    let buffer = ''
    socket.once('error', reject)
    socket.on('connect', () => {
      socket.write(`${JSON.stringify(payload)}\n`)
    })
    socket.on('data', chunk => {
      buffer += chunk
      const end = buffer.indexOf('\n')
      if (end < 0) return
      socket.destroy()
      resolve(JSON.parse(buffer.slice(0, end)))
    })
  })
}

test('team store validates inputs, enforces account isolation, saves with 0600 permissions, and reconciles stale runs', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-agent-teams-store-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const store = new AgentTeamStore(dir)

  assert.throws(() => normalizeAgentTeamInput({ name: '', mode: 'pipeline', members: [] }), /팀 이름/)
  assert.throws(() => normalizeAgentTeamInput({ name: 'Bad', mode: 'coordinator', members: [{ name: 'W', runtime: 'claude', modelId: '', permission: 'full', role: '' }] }), /리더/)
  assert.throws(() => normalizeAgentTeamInput({ name: 'Bad', mode: 'pipeline', members: [{ name: 'W', runtime: 'not-a-runtime', modelId: '', permission: 'full', role: '' }] }), /런타임/)

  const created = store.createTeam('owner@example.com', {
    name: 'Plan & Build',
    mode: 'pipeline',
    members: [
      { id: 'plan', name: 'Architect', runtime: 'claude', modelId: 'sonnet', permission: 'read-only', role: 'Plan {{task}}', pauseAfter: true },
      { id: 'build', name: 'Builder', runtime: 'codex', modelId: '', permission: 'full', role: 'Build from {{prev.summary}}' },
    ],
  })
  assert.equal(store.listTeams('owner@example.com').length, 1)
  assert.equal(store.listTeams('other@example.com').length, 0)

  if (process.platform !== 'win32') {
    const mode = (await fs.stat(store.teamsFile)).mode & 0o777
    assert.equal(mode, 0o600)
  }

  const updated = store.updateTeam('owner@example.com', created.id, {
    name: 'Plan & Build v2',
    mode: 'pipeline',
    members: created.members,
  })
  assert.equal(updated.name, 'Plan & Build v2')

  const staleRun: AgentTeamRun = {
    runId: 'run-stale1', teamId: created.id, teamName: updated.name, mode: 'pipeline',
    account: 'owner@example.com', workspacePath: '/ws/a', cwd: '/ws/a', task: 'Ship feature',
    state: 'running', currentStepIndex: 0,
    steps: [{ id: 's1', memberId: 'plan', memberName: 'Architect', kind: 'stage', runtime: 'claude', modelId: '', permission: 'read-only', task: 'Ship feature', state: 'running' }],
    startedAt: 100, updatedAt: 100,
  }
  const waitingRun: AgentTeamRun = {
    ...staleRun, runId: 'run-wait1', state: 'waiting_approval',
    steps: [{ ...staleRun.steps[0], state: 'succeeded', summary: 'Plan done' }],
  }
  store.saveRun(staleRun)
  store.saveRun(waitingRun)
  assert.equal(store.reconcileStaleRuns(new Set()), 1)
  assert.equal(store.getRun('owner@example.com', 'run-stale1')?.state, 'failed')
  assert.equal(store.getRun('owner@example.com', 'run-wait1')?.state, 'waiting_approval')

  store.deleteTeam('owner@example.com', created.id)
  assert.equal(store.listTeams('owner@example.com').length, 0)
})

test('pipeline mode runs stages sequentially, hands off templates, pauses for approval, and resumes with notes', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-agent-teams-pipe-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const store = new AgentTeamStore(dir)
  const broadcasts: object[] = []
  const seenPrompts: Array<{ memberId: string; cwd: string; prompt: string }> = []

  const engine = new AgentTeamEngine({
    store,
    acquireSlot: async ({ workspacePath }) => ({ cwd: `${workspacePath}/.worktrees/_pool/slot-1`, slotId: 'slot-1' }),
    collectFiles: async () => ['src/login.ts'],
    broadcast: (_account, msg) => broadcasts.push(msg),
    executeTurn: async ({ member, cwd, prompt, onOutput }) => {
      seenPrompts.push({ memberId: member.id, cwd, prompt })
      onOutput(`live output from ${member.id}`)
      return {
        summary: `${member.id} completed`,
        outputTail: `${member.id} completed`,
      }
    },
  })

  const team = engine.createTeam('owner@example.com', {
    name: '3-Step Pipeline',
    mode: 'pipeline',
    isolateWorktree: true,
    members: [
      { id: 'plan', name: 'Architect', runtime: 'claude', modelId: '', permission: 'read-only', pauseAfter: true, role: 'Design plan for {{task}}' },
      { id: 'impl', name: 'Implementer', runtime: 'codex', modelId: '', permission: 'full', role: 'Implement {{prev.summary}} with note: {{approval.note}} on {{git.changedFiles}}' },
    ],
  })

  const started = await engine.startRun('owner@example.com', team.id, {
    workspacePath: '/ws/demo',
    task: 'Add password reset',
  })
  await engine.waitForIdle(started.runId)

  const paused = engine.getRun('owner@example.com', started.runId)!
  assert.equal(paused.state, 'waiting_approval')
  assert.equal(paused.slotId, 'slot-1')
  assert.equal(paused.steps[0].state, 'succeeded')
  assert.equal(paused.steps[1].state, 'pending')
  assert.equal(seenPrompts.length, 1)
  assert.equal(seenPrompts[0].prompt, 'Design plan for Add password reset')

  await engine.resumeRun('owner@example.com', started.runId, 'Keep tokens short-lived')
  await engine.waitForIdle(started.runId)

  const done = engine.getRun('owner@example.com', started.runId)!
  assert.equal(done.state, 'succeeded', done.error)
  assert.equal(done.finalSummary, 'impl completed')
  assert.equal(seenPrompts.length, 2)
  assert.equal(seenPrompts[1].cwd, '/ws/demo/.worktrees/_pool/slot-1')
  assert.match(seenPrompts[1].prompt, /plan completed/)
  assert.match(seenPrompts[1].prompt, /Keep tokens short-lived/)
  assert.match(seenPrompts[1].prompt, /src\/login\.ts/)
  assert.ok(broadcasts.length >= 3)

  // Default prompt fallback without explicit template vars still includes goal and previous summary.
  const fallbackPrompt = renderStagePrompt(
    { id: 'rev', name: 'Reviewer', runtime: 'claude', modelId: '', permission: 'read-only', role: 'Review carefully.' },
    done,
    done.steps[1],
    ['src/login.ts'],
  )
  assert.match(fallbackPrompt, /Add password reset/)
  assert.match(fallbackPrompt, /impl completed/)
})

test('coordinator mode exposes private mew-team MCP for sequential and parallel dispatch with guardrails', { skip: process.platform === 'win32' }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-agent-teams-coord-'))
  const ipcDir = path.join(dir, 'ipc')
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const store = new AgentTeamStore(dir)
  let slotCounter = 0
  const workerCwds: Record<string, string> = {}
  let workerConcurrent = 0
  let maxObservedConcurrent = 0

  const engine = new AgentTeamEngine({
    store,
    ipcDir,
    acquireSlot: async ({ workspacePath }) => {
      const slotId = `slot-${++slotCounter}`
      return { cwd: `${workspacePath}/.worktrees/_pool/${slotId}`, slotId }
    },
    collectFiles: async cwd => [path.basename(cwd)],
    broadcast: () => {},
    executeTurn: async ({ member, cwd, mcpServers }) => {
      if (member.id === 'lead') {
        assert.equal(mcpServers?.length, 1)
        const stdio = mcpServers![0] as { name: string; args: string[] }
        assert.equal(stdio.name, 'mew-team')
        const endpoint = stdio.args.find(arg => arg.endsWith('.sock'))!
        assert.ok(endpoint, `expected .sock endpoint in args: ${JSON.stringify(stdio.args)}`)

        const init = await callIpc(endpoint, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
        assert.equal(init.result.serverInfo.name, 'mew-team')

        const listed = await callIpc(endpoint, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'team_list_members', arguments: {} } })
        const listData = JSON.parse(listed.result.content[0].text)
        assert.equal(listData.members.length, 2)
        assert.equal(listData.maxParallel, 2)

        // Launch two parallel dispatches: one read-only (shares run cwd) and one full-access (gets isolated slot).
        const d1 = await callIpc(endpoint, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'team_dispatch', arguments: { memberId: 'researcher', task: 'Inspect API', parallel: true } } })
        const d2 = await callIpc(endpoint, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'team_dispatch', arguments: { memberId: 'builder', task: 'Edit code', parallel: true } } })
        const first = JSON.parse(d1.result.content[0].text)
        const second = JSON.parse(d2.result.content[0].text)
        assert.equal(first.state, 'running')
        assert.equal(second.state, 'running')

        // Exceeding maxParallel (2) is rejected cleanly.
        const overCap = await callIpc(endpoint, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'team_dispatch', arguments: { memberId: 'researcher', task: 'Too many', parallel: true } } })
        assert.equal(overCap.result.isError, true)
        assert.match(overCap.result.content[0].text, /동시 실행/)

        const waited = await callIpc(endpoint, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'team_wait', arguments: { dispatchIds: [first.dispatchId, second.dispatchId] } } })
        const waitData = JSON.parse(waited.result.content[0].text)
        assert.equal(waitData.timedOut, false)
        assert.equal(waitData.dispatches.length, 2)
        assert.ok(waitData.dispatches.every((item: any) => item.state === 'succeeded'))

        // Third sequential call succeeds within maxDispatches=3, fourth call is rejected.
        const d3 = await callIpc(endpoint, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'team_dispatch', arguments: { memberId: 'researcher', task: 'Verify final' } } })
        assert.equal(JSON.parse(d3.result.content[0].text).state, 'succeeded')
        const overTotal = await callIpc(endpoint, { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'team_dispatch', arguments: { memberId: 'researcher', task: 'Fourth call' } } })
        assert.equal(overTotal.result.isError, true)
        assert.match(overTotal.result.content[0].text, /최대 워커 호출/)

        return { summary: 'Lead synthesized researcher and builder', outputTail: 'done' }
      }

      // Workers never receive mew-team MCP (enforcing depth 1).
      assert.equal(mcpServers, undefined)
      workerCwds[member.id] = cwd
      workerConcurrent++
      maxObservedConcurrent = Math.max(maxObservedConcurrent, workerConcurrent)
      await new Promise(resolve => setTimeout(resolve, 60))
      workerConcurrent--
      return { summary: `${member.id} finished`, outputTail: `${member.id} finished` }
    },
  })

  const team = engine.createTeam('owner@example.com', {
    name: 'Dynamic Squad',
    mode: 'coordinator',
    maxDispatches: 3,
    maxParallel: 2,
    isolateWorktree: true,
    lead: { id: 'lead', name: 'Lead', runtime: 'claude', modelId: '', permission: 'read-only', role: 'Coordinate' },
    members: [
      { id: 'researcher', name: 'Researcher', runtime: 'claude', modelId: '', permission: 'read-only', role: 'Read' },
      { id: 'builder', name: 'Builder', runtime: 'codex', modelId: '', permission: 'full', role: 'Write' },
    ],
  })

  const started = await engine.startRun('owner@example.com', team.id, {
    workspacePath: '/ws/coord',
    task: 'Refactor auth flow',
  })
  await engine.waitForIdle(started.runId)

  const done = engine.getRun('owner@example.com', started.runId)!
  assert.equal(done.state, 'succeeded', done.error)
  assert.equal(done.finalSummary, 'Lead synthesized researcher and builder')
  assert.equal(done.steps.length, 4) // lead + 3 dispatches
  assert.equal(maxObservedConcurrent, 2)
  assert.equal(workerCwds.researcher, '/ws/coord/.worktrees/_pool/slot-1')
  assert.equal(workerCwds.builder, '/ws/coord/.worktrees/_pool/slot-2')
})

test('cancelling a running team aborts the active turn cleanly', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-agent-teams-cancel-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const store = new AgentTeamStore(dir)
  let aborted = false

  const engine = new AgentTeamEngine({
    store,
    acquireSlot: async ({ workspacePath }) => ({ cwd: workspacePath, slotId: null }),
    collectFiles: async () => [],
    broadcast: () => {},
    executeTurn: async ({ signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        aborted = true
        reject(new Error('aborted'))
      }, { once: true })
    }),
  })

  const team = engine.createTeam('owner@example.com', {
    name: 'Long Team',
    mode: 'pipeline',
    members: [{ id: 'w1', name: 'Worker', runtime: 'claude', modelId: '', permission: 'full', role: 'Work' }],
  })
  const run = await engine.startRun('owner@example.com', team.id, { workspacePath: '/ws/cancel', task: 'Wait forever' })
  await new Promise(resolve => setTimeout(resolve, 25))
  const cancelled = engine.cancelRun('owner@example.com', run.runId)
  await engine.waitForIdle(run.runId)
  assert.equal(aborted, true)
  assert.equal(cancelled.state, 'cancelled')
  assert.equal(engine.getRun('owner@example.com', run.runId)?.state, 'cancelled')
})

test('team icon, team role, multi-turn tabId sessions, live activity tracking, and clearing tab runs work end-to-end', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-agent-teams-multi-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const store = new AgentTeamStore(dir)
  const prompts: string[] = []

  const engine = new AgentTeamEngine({
    store,
    acquireSlot: async ({ workspacePath }) => ({ cwd: workspacePath, slotId: null }),
    collectFiles: async () => [],
    broadcast: () => {},
    executeTurn: async ({ prompt, onActivity, onOutput }) => {
      prompts.push(prompt)
      onActivity?.({ label: 'Read src/app.ts', toolCount: 2 })
      onOutput('Working...')
      return { summary: `Reply #${prompts.length}`, outputTail: `Reply #${prompts.length}` }
    },
  })

  const team = engine.createTeam('owner@example.com', {
    name: 'UI Specialists',
    icon: 'palette',
    role: 'Focus on crisp layout and accessibility.',
    mode: 'pipeline',
    isolateWorktree: false,
    members: [
      { id: 'design', name: 'Designer', runtime: 'claude', modelId: '', permission: 'full', role: 'Apply UI improvements.' },
    ],
  })
  assert.equal(team.icon, 'palette')
  assert.equal(team.role, 'Focus on crisp layout and accessibility.')

  const turn1 = await engine.startRun('owner@example.com', team.id, {
    workspacePath: '/ws/ui',
    task: 'Refine header spacing',
    tabId: 'team-tab-1',
    execution: { build: false, deploy: false },
  })
  await engine.waitForIdle(turn1.runId)
  const done1 = engine.getRun('owner@example.com', turn1.runId)!
  assert.equal(done1.tabId, 'team-tab-1')
  assert.equal(done1.turnIndex, 1)
  assert.equal(done1.teamIcon, 'palette')
  assert.equal(done1.steps[0].toolCount, 2)
  assert.match(prompts[0], /Focus on crisp layout and accessibility/)
  assert.match(prompts[0], /Build off: skip/)

  const turn2 = await engine.startRun('owner@example.com', team.id, {
    workspacePath: '/ws/ui',
    task: 'Make the mobile gap tighter too',
    tabId: 'team-tab-1',
  })
  await engine.waitForIdle(turn2.runId)
  const done2 = engine.getRun('owner@example.com', turn2.runId)!
  assert.equal(done2.turnIndex, 2)
  assert.match(prompts[1], /이전 대화 맥락/)
  assert.match(prompts[1], /Refine header spacing/)
  assert.match(prompts[1], /Reply #1/)
  assert.equal(engine.listRuns('owner@example.com', '/ws/ui', 'team-tab-1').length, 2)

  const cleared = engine.clearTabRuns('owner@example.com', 'team-tab-1')
  assert.equal(cleared, 2)
  assert.equal(engine.listRuns('owner@example.com', '/ws/ui', 'team-tab-1').length, 0)
})

test('read-only team mode avoids interactive plan mode, allows mew-team MCP for leads, and reports clear failure reasons', async t => {
  // Claude-style modes must fall back to ask-permission `default`, never interactive `plan`.
  assert.equal(
    pickReadOnlyMode([{ id: 'default' }, { id: 'acceptEdits' }, { id: 'plan' }, { id: 'bypassPermissions' }]),
    'default',
  )
  // Codex-style native read-only mode is preferred directly.
  assert.equal(
    pickReadOnlyMode([{ id: 'read-only' }, { id: 'auto' }, { id: 'full-access' }]),
    'read-only',
  )
  assert.equal(pickReadOnlyMode([{ id: 'plan' }, { id: 'bypassPermissions' }]), null)

  // Coordinator lead with read-only permission can call mew-team MCP tools and read/search, but cannot edit/execute.
  assert.equal(isTeamMcpTool('mcp__mew-team__team_dispatch'), true)
  assert.equal(isTeamMcpTool('mew-team: team_wait'), true)
  assert.equal(isTeamMcpTool('echo mcp__mew-team__team_dispatch'), false)
  assert.equal(
    shouldAllowTeamPermission('read-only', { kind: 'other', title: 'mcp__mew-team__team_dispatch' }, true),
    true,
  )
  assert.equal(
    shouldAllowTeamPermission('read-only', { kind: 'other', title: 'Dispatch', _meta: { claudeCode: { toolName: 'mcp__mew-team__team_list_members' } } }, true),
    true,
  )
  assert.equal(
    shouldAllowTeamPermission('read-only', { kind: 'other', title: 'mcp__mew-team__team_dispatch' }, false),
    false,
  )
  assert.equal(shouldAllowTeamPermission('read-only', { kind: 'read', title: 'Read src/app.ts' }, true), true)
  assert.equal(shouldAllowTeamPermission('read-only', { kind: 'execute', title: 'rm -rf .' }, true), false)
  assert.equal(shouldAllowTeamPermission('read-only', { kind: 'edit', title: 'Edit file' }, true), false)
  assert.equal(shouldAllowTeamPermission('full', { kind: 'execute', title: 'npm test' }, false), true)

  // Read-only lead prompt instructs delegation instead of "report findings only".
  assert.match(permissionPrefix('read-only', true), /team_dispatch/)
  assert.doesNotMatch(permissionPrefix('read-only', true), /report findings only/)
  assert.match(permissionPrefix('read-only', false), /read\/search tools/)

  // Clear failure reasons replace generic errors.
  assert.match(formatIncompleteStepError('cancelled', null), /취소/)
  assert.match(formatIncompleteStepError('max_tokens', null), /응답 길이/)
  assert.match(formatIncompleteStepError('end_turn', 'background_tasks'), /백그라운드/)
  assert.match(formatIncompleteStepError('end_turn', 'auth_required'), /인증/)

  // Structured tool timeline and thought updates persist and settle cleanly on step end.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-agent-teams-tools-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const store = new AgentTeamStore(dir)
  const engine = new AgentTeamEngine({
    store,
    acquireSlot: async ({ workspacePath }) => ({ cwd: workspacePath, slotId: null }),
    collectFiles: async () => [],
    broadcast: () => {},
    executeTurn: async ({ onActivity }) => {
      onActivity?.({
        label: 'Read src/index.ts',
        toolCount: 2,
        thought: 'Inspecting project entry point',
        tools: [
          { id: 't1', title: 'Read', kind: 'read', status: 'completed', display: { path: '/ws/tools/src/index.ts' } },
          { id: 't2', title: 'Edit', kind: 'edit', status: 'in_progress', display: { path: '/ws/tools/src/app.ts', diff: { added: 10, removed: 2 } } },
        ],
      })
      return { summary: 'Done', outputTail: 'Done' }
    },
  })
  const team = engine.createTeam('owner@example.com', {
    name: 'Tool Trace Team',
    mode: 'pipeline',
    isolateWorktree: false,
    members: [{ id: 'dev', name: 'Dev', runtime: 'claude', modelId: '', permission: 'full', role: 'Build' }],
  })
  const run = await engine.startRun('owner@example.com', team.id, { workspacePath: '/ws/tools', task: 'Trace tools' })
  await engine.waitForIdle(run.runId)
  const finished = engine.getRun('owner@example.com', run.runId)!
  assert.equal(finished.state, 'succeeded')
  assert.equal(finished.steps[0].thought, undefined)
  assert.equal(finished.steps[0].tools?.length, 2)
  assert.equal(finished.steps[0].tools?.[1].status, 'completed')
})
