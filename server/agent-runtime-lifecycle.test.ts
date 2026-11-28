import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-runtime-lifecycle-'))
process.env.MEW_DATA_DIR = directory
const { installRuntime, previewRuntimeRemoval, uninstallRuntime, runtimeInstallResult, runtimeStatuses, runtimeStatusesAsync } = await import('./agentRuntimeInstall.ts')
const { RUNTIMES } = await import('./agentRuntimes.ts')
const { AgentSession, runtimeLoginAuthEvent } = await import('./agentAcp.ts')
after(() => fs.rmSync(directory, { recursive: true, force: true }))

test('all selectable agents have removal and a supported installer; the shared terminal backend stays outside agent management', () => {
  for (const runtime of Object.values(RUNTIMES)) {
    if (runtime.surface === 'terminal') {
      assert.equal(runtime.install, undefined)
      assert.equal(runtime.uninstall, undefined)
      continue
    }
    assert.ok(runtime.uninstall, runtime.id)
    if (runtime.id !== 'antigravity' && runtime.id !== 'prime' || process.platform === 'linux' && process.arch === 'x64') {
      assert.ok(runtime.install, runtime.id)
    }
  }
})

test('disconnecting a retained installation survives fresh reads, blocks new sessions, and reconnects without running an installer', async t => {
  const original = RUNTIMES.claude
  const installer = t.mock.fn(() => { throw new Error('unexpected installation') })
  RUNTIMES.claude = { ...original, installationCommand: () => process.execPath, requiredCommand: () => undefined, uninstall: () => undefined, install: installer }
  t.after(() => { RUNTIMES.claude = original })
  const preview = await previewRuntimeRemoval('claude')
  assert.equal(preview.removesFiles, false)
  const removed = await uninstallRuntime('claude', { revision: preview.revision })
  assert.equal(removed.status.installed, false)
  assert.equal(removed.status.removal, 'disconnected')
  assert.equal(removed.status.connectorInstalled, true)
  const all = await runtimeStatusesAsync()
  assert.deepEqual(all.find(row => row.id === 'claude'), runtimeStatuses().find(row => row.id === 'claude'))
  await assert.rejects(AgentSession.start('claude'), /다시 설치/)
  assert.equal(runtimeLoginAuthEvent('claude', null).type, 'error')
  assert.equal((await uninstallRuntime('claude')).status.removal, 'disconnected')
  assert.equal((await installRuntime('claude', true)).status.installed, true)
  assert.equal(installer.mock.callCount(), 0)
  assert.equal(runtimeStatuses().find(row => row.id === 'claude')?.removal, undefined)
})

test('successful removal deletes only the selected install once, and a failed removal remains retryable', async t => {
  const executable = path.join(directory, 'agent')
  const external = path.join(directory, 'other-agent')
  fs.writeFileSync(executable, '', { mode: 0o700 })
  fs.writeFileSync(external, '', { mode: 0o700 })
  const id = 'removal-fixture'
  const fixture = RUNTIMES[id] = {
    id, label: 'Fixture', surface: 'acp', auth: { methods: () => [] },
    installationCommand: () => fs.existsSync(executable) ? executable : external,
    uninstall: () => ({ cmd: process.execPath, args: ['-e', 'process.exit(1)'] }),
  }
  t.after(() => { delete RUNTIMES[id] })
  await assert.rejects(uninstallRuntime(id))
  assert.equal(runtimeStatuses().find(row => row.id === id)?.installed, true)
  fixture.uninstall = () => ({ cmd: process.execPath, args: ['-e', 'require("fs").unlinkSync(process.argv[1])', executable] })
  const plan = await previewRuntimeRemoval(id)
  assert.equal(plan.removesFiles, true)
  await assert.rejects(uninstallRuntime(id, { revision: 'old-revision' }), /삭제 대상이 변경/)
  assert.equal(fs.existsSync(executable), true)
  await assert.rejects(uninstallRuntime(id, { revision: plan.revision, beforeRemovingFiles: async () => { throw new Error('runtime busy') } }), /runtime busy/)
  assert.equal(fs.existsSync(executable), true)
  const accepted = await uninstallRuntime(id, { revision: plan.revision, background: true, beforeRemovingFiles: async () => {} })
  assert.ok(accepted.attempt)
  assert.equal(accepted.status.removing, true)
  await assert.rejects(uninstallRuntime(id), /설치 또는 제거/)
  await assert.rejects(installRuntime(id), /설치하고 있습니다/)
  for (let i = 0; i < 300 && runtimeInstallResult(id, accepted.attempt)?.status.installing; i++) {
    await new Promise<void>(resolve => setTimeout(resolve, 10))
  }
  const result = runtimeInstallResult(id, accepted.attempt)!
  assert.equal(result.status.installing, false)
  assert.equal(result.status.removal, 'uninstalled')
  assert.equal(result.status.installed, false)
  assert.equal(fs.existsSync(executable), false)
  await uninstallRuntime(id)
  assert.equal(fs.existsSync(external), true)
  assert.equal(result.status.installable, true, 'a retained CLI can be reconnected on a platform without an installer')
  assert.equal((await installRuntime(id)).status.installed, true)
})

test('unregistered names and the terminal backend cannot change removal state', async () => {
  for (const id of ['tmux', 'constructor', '../codex']) await assert.rejects(uninstallRuntime(id))
})
