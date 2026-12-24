import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { UpdateCandidate } from './updates.ts'
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-update-test-'))
process.env.MEW_DATA_DIR = dataDir
test.after(() => fs.rm(dataDir, { recursive: true, force: true }))
const { newer, selectUpdates, runUpdateQueue, updatesStatus } = await import('./updates.ts')
import type { UpdateJob } from '../shared/updates.ts'
test('version ordering avoids downgrades and compares prerelease identifiers numerically', () => {
  for (const [current, latest, result] of [['1.9.0', '1.10.0', true], ['2.0.0', '1.9.0', false], ['1.0.0', '1.0.0-beta', false], ['1.0.0-beta.2', '1.0.0-beta.10', true], ['1.0.0-beta', '1.0.0', true], ['1.0.0', '1.0.0', false], [null, '1.0.0', false], ['unknown', '1.0.0', false], ['2026.09.20-ab12', '2026.09.28-cd34', true]] as const) assert.equal(newer(current, latest), result)
})

test('the runtime picker catalog offers the official standalone Codex update', { skip: process.platform === 'win32' }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-codex-update-'))
  const previous = process.env.MEW_AGENT_CODEX_CLI_CMD
  t.after(async () => {
    if (previous === undefined) delete process.env.MEW_AGENT_CODEX_CLI_CMD
    else process.env.MEW_AGENT_CODEX_CLI_CMD = previous
    await fs.rm(dir, { recursive: true, force: true })
  })
  const standalone = path.join(dir, 'packages', 'standalone')
  const release = path.join(standalone, 'releases', '0.169.0-linux')
  await fs.mkdir(path.join(release, 'bin'), { recursive: true })
  const binary = path.join(release, 'bin', 'codex')
  await fs.writeFile(binary, '#!/bin/sh\nif [ "$1" = --version ]; then echo "codex-cli 0.169.0"; else [ "$1 $2" = "update --help" ]; fi\n', { mode: 0o755 })
  await fs.symlink(release, path.join(standalone, 'current'))
  const launcher = path.join(dir, 'codex')
  await fs.symlink(path.join(standalone, 'current', 'bin', 'codex'), launcher)
  process.env.MEW_AGENT_CODEX_CLI_CMD = launcher
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === 'https://releases.openai.com/codex/channels/latest') return Response.json({ tag_name: 'rust-v0.170.0' })
    if (url === 'https://registry.npmjs.org/%40agentclientprotocol%2Fcodex-acp/latest') return Response.json({ version: '99.0.0' })
    if (url === 'https://registry.npmjs.org/%40openai%2Fcodex/latest') return Response.json({ version: '0.169.0' })
    return new Response(null, { status: 404 })
  })
  const { items } = await updatesStatus(true)
  const adapter = items.find(row => row.id === 'agent:codex')
  assert.equal(adapter?.label, 'Codex ACP')
  assert.equal(adapter?.canUpdate, true)
  const standaloneStatus = items.find(row => row.id === 'cli:codex')
  assert.deepEqual(standaloneStatus, {
    id: 'cli:codex', label: 'Codex CLI', category: 'agent', lane: 'runtime:codex', current: '0.169.0',
    latest: '0.170.0', available: true, canUpdate: true, error: null, session: null,
  })
  assert.ok(fetch.mock.calls.some(call => call.arguments[0] === 'https://releases.openai.com/codex/channels/latest'))

  process.env.MEW_AGENT_CODEX_CLI_CMD = binary
  const pinnedStatus = (await updatesStatus(true)).items.find(row => row.id === 'cli:codex')
  assert.equal(pinnedStatus?.canUpdate, false)
  assert.equal(pinnedStatus?.latest, '0.169.0')
})
const row = (id: string): UpdateCandidate => ({ id, label: id, category: 'agent', current: '1.0.0', latest: '2.0.0', available: true, canUpdate: true, error: null, command: { cmd: 'test', args: [id] } })
test('update requests accept registered installed updatable ids only and deduplicate', () => {
  const catalog = [row('a'), { ...row('b'), canUpdate: false }]
  assert.deepEqual(selectUpdates(catalog, ['a', 'a']).map(row => row.id), ['a'])
  for (const ids of [[], null, 'a', [1], ['b'], ['unknown'], ['a; touch /tmp/no']]) assert.throws(() => selectUpdates(catalog, ids))
})
test('batch queue runs serially, retains per-item failures and continues remaining items', async () => {
  const rows = [row('a'), row('b'), row('c')]
  const job: UpdateJob = { running: true, items: rows.map(row => ({ id: row.id, state: 'queued', error: null })) }
  const order: string[] = []
  let active = 0
  await runUpdateQueue(rows, job, async spec => {
    assert.equal(++active, 1)
    const id = spec.args[0]; order.push(id)
    await Promise.resolve(); active--
    if (id === 'b') throw new Error('permission denied')
  })
  assert.deepEqual(order, ['a', 'b', 'c'])
  assert.deepEqual(job.items.map(item => item.state), ['succeeded', 'failed', 'succeeded'])
  assert.equal(job.items[1].error, 'permission denied')
  assert.equal(job.running, false)
})

test('app dependencies and bundled ACP adapters cannot be updated even with stale executable catalog entries', () => {
  for (const candidate of [row('npm:root:react'), row('npm:root:@agentclientprotocol/codex-acp'), row('npm:packages/editor:@tiptap/core'), { ...row('legacy-dependency'), category: 'dependency' as const }]) {
    assert.throws(() => selectUpdates([row('cli:codex'), candidate], ['cli:codex', candidate.id]))
  }
  assert.deepEqual(selectUpdates([row('cli:codex')], ['cli:codex']).map(item => item.id), ['cli:codex'])
})

test('release distribution keeps bundled tmux immutable while host agent updates remain available', () => {
  const previous = process.env.MEW_DISTRIBUTION
  process.env.MEW_DISTRIBUTION = 'release'
  try {
    const tmux = { ...row('system:tmux'), category: 'system' as const }
    assert.throws(() => selectUpdates([tmux], [tmux.id]), /install\.sh/)
    assert.deepEqual(selectUpdates([row('cli:codex')], ['cli:codex']).map(item => item.id), ['cli:codex'])
  } finally {
    if (previous === undefined) delete process.env.MEW_DISTRIBUTION
    else process.env.MEW_DISTRIBUTION = previous
  }
})

test('batch policy includes updatable agents and system tools while excluding app dependencies', async () => {
  const { batchUpdateIds } = await import('../shared/updates.ts')
  assert.deepEqual(batchUpdateIds([row('cli:codex'), { ...row('npm:root:react'), category: 'dependency' }, { ...row('system:uv'), category: 'system' }, { ...row('system:node'), category: 'system', canUpdate: false }]), ['cli:codex', 'system:uv'])
})
test('Prime release lookup follows the official installer channel and validates responses', async () => {
  const { primeReleaseUrl, primeReleaseVersion } = await import('./update-policy.ts')
  const installer = 'prime_agent_base_url="${PRIME_AGENT_DOWNLOAD_BASE_URL:-https://releases.example.com}"'
  assert.equal(primeReleaseUrl(installer), 'https://releases.example.com/stable')
  assert.equal(primeReleaseUrl(installer, 'https://mirror.example.com/', 'beta'), 'https://mirror.example.com/beta')
  assert.equal(primeReleaseVersion('v0.9.8\n'), '0.9.8')
  assert.throws(() => primeReleaseUrl('missing'))
  assert.throws(() => primeReleaseUrl(installer, undefined, 'invalid'))
  assert.throws(() => primeReleaseVersion('<html>error</html>'))
})
test('running agent detection includes detached hosts, configured paths and script CLIs', async () => {
  const { agentProcessRunning } = await import('./update-policy.ts')
  assert.equal(agentProcessRunning('/usr/bin/node /app/server/agentHost.ts --host prime tab /workspace', 'prime', ['prime-agent']), true)
  assert.equal(agentProcessRunning('/usr/bin/node /app/server/agentHost.bundle.mjs --host prime tab /workspace', 'prime', ['prime-agent']), true)
  assert.equal(agentProcessRunning('/opt/bin/prime-agent --mode rpc', 'prime', ['prime-agent']), true)
  assert.equal(agentProcessRunning('node /opt/npm/prime-agent/dist/cli.js --mode rpc', 'prime', ['/opt/npm/prime-agent/dist/cli.js']), true)
  assert.equal(agentProcessRunning('/usr/bin/node /app/server/agentHost.ts --host codex tab /workspace', 'prime', ['prime-agent']), false)
  assert.equal(agentProcessRunning('node server/updates.test.ts', 'prime', ['prime-agent']), false)
})

test('API selection allows parallel runtimes, groups same-runtime CLI/ACP and shared npm prefixes, and checks the real Prime executable', async () => {
  const { runtimeStatuses } = await import('./agentRuntimeInstall.ts')
  const { groupUpdateLanes, assignUpdateLanes } = await import('./updates.ts')
  assert.deepEqual(selectUpdates([row('cli:codex'), { ...row('system:uv'), category: 'system' }], ['cli:codex', 'system:uv']).map(item => item.id), ['cli:codex', 'system:uv'])
  const sameRuntime = [row('agent:claude'), row('cli:claude'), row('agent:codex'), { ...row('system:uv'), category: 'system' as const }]
  assignUpdateLanes(sameRuntime)
  const lanes = groupUpdateLanes(sameRuntime)
  assert.deepEqual(lanes.get('runtime:claude')?.map(item => item.id), ['agent:claude', 'cli:claude'])
  assert.deepEqual(lanes.get('runtime:codex')?.map(item => item.id), ['agent:codex'])
  assert.deepEqual(lanes.get('system')?.map(item => item.id), ['system:uv'])
  const sharedGlobalPrefix = [
    { ...row('agent:kimi'), installPrefix: '/tmp/shared-npm' },
    { ...row('agent:opencode'), installPrefix: '/tmp/shared-npm' },
    { ...row('agent:codex'), installPrefix: '/tmp/codex-npm' },
  ]
  assignUpdateLanes(sharedGlobalPrefix)
  const prefixLanes = groupUpdateLanes(sharedGlobalPrefix)
  assert.equal(sharedGlobalPrefix[0].lane, sharedGlobalPrefix[1].lane)
  assert.match(sharedGlobalPrefix[0].lane!, /^prefix:/)
  assert.equal(sharedGlobalPrefix[2].lane, 'runtime:codex')
  assert.equal(prefixLanes.size, 2)
  const previous = process.env.MEW_PRIME_AGENT_EXECUTABLE
  try {
    process.env.MEW_PRIME_AGENT_EXECUTABLE = '/missing/mew-prime-executable'
    assert.equal(runtimeStatuses().find(row => row.id === 'prime')?.installed, false)
    process.env.MEW_PRIME_AGENT_EXECUTABLE = process.execPath
    assert.equal(runtimeStatuses().find(row => row.id === 'prime')?.installed, true)
  } finally {
    if (previous === undefined) delete process.env.MEW_PRIME_AGENT_EXECUTABLE
    else process.env.MEW_PRIME_AGENT_EXECUTABLE = previous
  }
})

test('independent ACP adapters (claude, codex, antigravity) are selectable together and individually, and newer managed connectors win over bundled ones', async () => {
  const { connectorStatusInfo, runtimeNpmBin, runtimeNpmPrefix, runtimeNpmPackageRoot, resolvedSpec } = await import('./agentRuntimes.ts')
  for (const id of ['agent:claude', 'agent:codex', 'agent:antigravity'] as const) {
    assert.deepEqual(selectUpdates([row(id)], [id]).map(item => item.id), [id])
  }
  assert.deepEqual(selectUpdates([row('agent:claude'), row('agent:codex')], ['agent:claude', 'agent:codex']).map(item => item.id), ['agent:claude', 'agent:codex'])

  for (const id of ['claude', 'codex'] as const) {
    const binDir = runtimeNpmBin(id)
    const bin = id === 'claude' ? 'claude-agent-acp' : 'codex-acp'
    const pkgDir = path.join(runtimeNpmPackageRoot(runtimeNpmPrefix(id)), '@agentclientprotocol', bin)
    await fs.mkdir(binDir, { recursive: true })
    await fs.mkdir(pkgDir, { recursive: true })
    const exeName = process.platform === 'win32' ? `${bin}.cmd` : bin
    const managedExe = path.join(binDir, exeName)
    await fs.writeFile(managedExe, '#!/usr/bin/env node\n', { mode: 0o755 })
    // Older managed version falls back to bundled
    await fs.writeFile(path.join(pkgDir, 'package.json'), JSON.stringify({ name: `@agentclientprotocol/${bin}`, version: '0.0.1' }))
    const olderInfo = connectorStatusInfo(id)
    assert.equal(olderInfo.source, 'bundled')
    assert.notEqual(resolvedSpec(id)?.cmd, managedExe)
    // Newer managed version overrides bundled
    await fs.writeFile(path.join(pkgDir, 'package.json'), JSON.stringify({ name: `@agentclientprotocol/${bin}`, version: '99.0.0' }))
    await fs.unlink(managedExe)
    assert.equal(connectorStatusInfo(id).source, 'bundled')
    await fs.writeFile(managedExe, '#!/usr/bin/env node\n', { mode: 0o755 })
    const newerInfo = connectorStatusInfo(id)
    assert.equal(newerInfo.source, 'managed')
    assert.equal(newerInfo.version, '99.0.0')
    assert.equal(resolvedSpec(id)?.cmd, managedExe)
  }
})
