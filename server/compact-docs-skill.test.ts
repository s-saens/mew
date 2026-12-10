import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { SkillLibraryStore } from './skill-library.ts'
import { listSkills } from './skills.ts'

const name = 'compact-docs'

function fixture(t: test.TestContext) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-compact-docs-skill-'))
  const cwd = path.join(directory, 'project'), home = path.join(directory, 'home')
  fs.mkdirSync(path.join(cwd, '.git'), { recursive: true }); fs.mkdirSync(home)
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const environment = { home, env: {}, runtimeEnvs: {}, libraryDir: path.join(directory, 'library') }
  const store = new SkillLibraryStore(environment)
  const row = () => {
    const item = store.list(cwd).items.find(item => item.name === name)
    assert.ok(item, 'compact-docs must be registered as a default skill')
    return item
  }
  return { cwd, home, store, row, environment }
}

test('compact-docs is an enabled bundled skill available to every runtime without native installation', t => {
  const { cwd, home, store, row } = fixture(t)
  const item = row()
  assert.equal(item.source, 'builtin')
  assert.equal(item.enabled, true)
  assert.equal(item.editable, false)
  assert.ok(store.detail(cwd, item.id).files.includes('agents/openai.yaml'))
  for (const runtime of ['codex', 'claude', 'hermes', 'cursor', 'prime', 'opencode', 'openclaw', 'antigravity', 'kimi']) {
    const matches = listSkills(cwd, runtime, home, {}).filter(skill => skill.name === name)
    assert.equal(matches.length, 1, runtime)
    assert.equal(matches[0].path, item.path)
  }
  assert.equal(fs.existsSync(path.join(home, '.codex')), false)
  assert.equal(fs.existsSync(path.join(cwd, '.mew')), false)
})

test('compact-docs respects persistent disable, removal, restoration, and project customization', t => {
  const { cwd, store, row, environment } = fixture(t)
  let item = row()
  store.mutate({ cwd, action: 'toggle', id: item.id, revision: item.revision, scope: 'project', enabled: false })
  assert.equal(new SkillLibraryStore(environment).resolve(cwd).some(skill => skill.name === name), false)
  item = row()
  store.mutate({ cwd, action: 'reset', id: item.id, revision: item.revision, scope: 'project' })
  item = row()
  store.mutate({ cwd, action: 'delete', id: item.id, revision: item.revision })
  const reloaded = new SkillLibraryStore(environment)
  assert.equal(reloaded.resolve(cwd).some(skill => skill.name === name), false)
  assert.ok(reloaded.policy(cwd).disabledNames.includes(name))
  assert.equal(reloaded.list(cwd).defaults.find(skill => skill.name === name)?.installed, false)
  reloaded.mutate({ cwd, action: 'restore', name })
  assert.equal(reloaded.resolve(cwd).some(skill => skill.name === name), true)
  const content = `---\nname: ${name}\ndescription: Project-specific compression rules\n---\nUse custom table layout.\n`
  reloaded.mutate({ cwd, action: 'create', scope: 'project', name, content })
  const override = new SkillLibraryStore(environment).resolve(cwd).find(skill => skill.name === name)!
  assert.equal(override.scope, 'project')
  assert.equal(override.editable, true)
  assert.equal(reloaded.detail(cwd, override.id).content, content)
})

test('compact-docs defines lossless compression rules, document-type intensity, and verification checks', t => {
  const { store, cwd, row } = fixture(t)
  const content = store.detail(cwd, row().id).content
  assert.match(content, /subject\/scope.*conditions.*exceptions/i)
  assert.match(content, /rationale/i)
  assert.match(content, /scoped links/i)
  assert.match(content, /Protected verbatim elements/i)
  assert.match(content, /unmeasured/i)
  assert.match(content, /npm run check:docs/)
})
