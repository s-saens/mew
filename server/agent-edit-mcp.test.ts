import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { RequestAuth } from './reqAuth.ts'

test('the agent stdio edit tool uses its bound workspace, rechecks access, and survives a tab reconnect', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-mcp-'))
  process.env.MEW_DATA_DIR = path.join(dir, 'state')
  const root = path.join(dir, 'workspace')
  fs.mkdirSync(root)
  const file = path.join(root, 'test.txt')
  fs.writeFileSync(file, 'old')
  const { pathsForWorkspace, workspaceContext } = await import('./paths.ts')
  const { bindAgentEdit } = await import('./agent-edit-mcp.ts')
  let auth: RequestAuth | null = { role: 'owner', email: 'owner@test.local', mustChangePassword: false }
  const mode = { current: 'agent-full-access' }
  const connect = () => workspaceContext.run(pathsForWorkspace(root, auth?.email ?? null), () =>
    bindAgentEdit('owner@test.local', 'codex', 'tab1', async rel => {
      if (rel && mode.current !== 'agent-full-access') throw new Error('Permission mode blocks edits')
      return auth
    }))
  const binding = await connect()
  const second = await connect()
  t.after(() => { binding.close(); second.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  binding.close()
  assert.deepEqual(binding.config, second.config)
  const config = second.config
  if (!('command' in config)) assert.fail('expected stdio')
  async function call(method: string, params = {}) {
    const child = spawn(config.command, config.args, { stdio: ['pipe', 'pipe', 'inherit'] })
    const done = new Promise<void>((resolve, reject) => {
      child.on('error', reject)
      child.on('close', code => code === 0 ? resolve() : reject(new Error('stdio exit ' + code)))
    })
    child.stdin.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n')
    let output = ''
    for await (const chunk of child.stdout) output += chunk
    await done
    return JSON.parse(output)
  }
  const tools = async () => (await call('tools/list')).result.tools.map((tool: { name: string }) => tool.name)
  assert.deepEqual(await tools(), ['replace_text', 'read_database', 'update_database_cells', 'set_session_title'])
  const { readAgentTabs, writeAgentTabs } = await import('./userUiState.ts')
  const setTitle = async (title: unknown) => (await call('tools/call', { name: 'set_session_title', arguments: { title } })).result.content[0].text
  assert.match(await setTitle('Early'), /no longer open/)
  writeAgentTabs('owner@test.local', root, { activeId: 'tab1', tabs: [{ id: 'other', label: 'Other' }, { id: 'tab1', label: 'Mine', renamed: true }] })
  assert.equal(await setTitle('  Fix\n login  '), 'Saved')
  assert.deepEqual(readAgentTabs('owner@test.local', root)?.tabs, [{ id: 'other', label: 'Other' }, { id: 'tab1', label: 'Mine', renamed: true, title: 'Fix login' }])
  assert.equal(await setTitle('가'.repeat(80)), 'Saved')
  assert.equal(readAgentTabs('owner@test.local', root)?.tabs[1].title, '가'.repeat(60))
  assert.match(await setTitle(' '), /title is required/)
  const edit = (expected: string, replacement: string) => call('tools/call', { name: 'replace_text', arguments: { path: 'test.txt', expected, replacement } })
  assert.deepEqual((await edit('old', 'new')).result.content, [{ type: 'text', text: 'Applied' }])
  mode.current = 'read-only'
  assert.equal((await edit('new', 'forbidden')).result.content[0].text, 'Permission mode blocks edits')
  mode.current = 'agent-full-access'
  auth = { role: 'owner', email: 'owner@test.local', mustChangePassword: true }
  assert.match((await call('tools/list')).error.message, /Agent access/)
  auth = null
  assert.match(await setTitle('Denied'), /authenticated/)
  assert.match((await edit('new', 'forbidden')).result.content[0].text, /authenticated/)
  assert.equal(fs.readFileSync(file, 'utf8'), 'new')
})

test('titleOnly worktree slot bindings allow set_session_title and block primary file edits', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-mcp-wt-'))
  process.env.MEW_DATA_DIR = path.join(dir, 'state')
  const root = path.join(dir, 'workspace')
  fs.mkdirSync(root)
  const file = path.join(root, 'test.txt')
  fs.writeFileSync(file, 'primary')
  const { pathsForWorkspace, workspaceContext } = await import('./paths.ts')
  const { bindAgentEdit } = await import('./agent-edit-mcp.ts')
  const { readAgentTabs, writeAgentTabs } = await import('./userUiState.ts')
  const auth: RequestAuth = { role: 'owner', email: 'slot@test.local', mustChangePassword: false }
  const binding = await workspaceContext.run(pathsForWorkspace(root, auth.email), () =>
    bindAgentEdit('slot@test.local', 'codex', 'slot-tab', async () => auth, { titleOnly: true }))
  t.after(() => { binding.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  if (!('command' in binding.config)) assert.fail('expected stdio')
  async function call(method: string, params = {}) {
    const child = spawn(binding.config.command, binding.config.args, { stdio: ['pipe', 'pipe', 'inherit'] })
    const done = new Promise<void>((resolve, reject) => {
      child.on('error', reject)
      child.on('close', code => code === 0 ? resolve() : reject(new Error('stdio exit ' + code)))
    })
    child.stdin.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n')
    let output = ''
    for await (const chunk of child.stdout) output += chunk
    await done
    return JSON.parse(output)
  }
  const tools = (await call('tools/list')).result.tools.map((tool: { name: string }) => tool.name)
  assert.deepEqual(tools, ['set_session_title'])
  writeAgentTabs('slot@test.local', root, { activeId: 'slot-tab', tabs: [{ id: 'slot-tab', label: 'Codex', worktreeSlot: 'slot-1' }] })
  assert.equal((await call('tools/call', { name: 'set_session_title', arguments: { title: 'Slot work' } })).result.content[0].text, 'Saved')
  assert.equal(readAgentTabs('slot@test.local', root)?.tabs[0].title, 'Slot work')
  const blocked = await call('tools/call', { name: 'replace_text', arguments: { path: 'test.txt', expected: 'primary', replacement: 'mutated' } })
  assert.equal(blocked.result.isError, true)
  assert.equal(fs.readFileSync(file, 'utf8'), 'primary')
})
