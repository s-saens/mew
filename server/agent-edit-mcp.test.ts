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
  assert.equal((await call('tools/list')).result.tools[0].name, 'replace_text')
  const edit = (expected: string, replacement: string) => call('tools/call', { name: 'replace_text', arguments: { path: 'test.txt', expected, replacement } })
  assert.deepEqual((await edit('old', 'new')).result.content, [{ type: 'text', text: 'Applied' }])
  mode.current = 'read-only'
  assert.equal((await edit('new', 'forbidden')).result.content[0].text, 'Permission mode blocks edits')
  mode.current = 'agent-full-access'
  auth = null
  assert.match((await edit('new', 'forbidden')).result.content[0].text, /authenticated/)
  assert.equal(fs.readFileSync(file, 'utf8'), 'new')
})
