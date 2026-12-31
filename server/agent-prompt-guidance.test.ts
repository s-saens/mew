import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { DATA_DIR } from './dataDir.ts'
import { readAgentContext } from './agent-context.ts'
import { agentGuidanceSettings, updateAgentGuidance } from './agent-guidance.ts'
import { promptGuidance } from './agent-prompt-guidance.ts'
import { contextBlock, fullProjectContext, stripMewContext } from './project-context-text.ts'
import { currentSkillPolicy, skillLibraryPrompt } from './skill-runtime-policy.ts'
import { guidanceOptions } from '../shared/agent-guidance.ts'

const root = path.join(DATA_DIR, 'project')
const binding = { projectRoot: root, docsRoot: path.join(root, 'docs') }
fs.mkdirSync(root)
const policy = currentSkillPolicy(root)
const project = () => readAgentContext(binding, root, 'ko', policy.enabled)!

function inspect(text: string) {
  const file = JSON.parse(text.split('lines from ')[1].split(' unless')[0])
  const body = fs.readFileSync(file, 'utf8')
  const range = (name: string) => {
    const [first, last] = text.split(name + ' ')[1].split(/,|\n/)[0].split('-').map(Number)
    return body.split('\n').slice(first - 1, last).join('\n')
  }
  return { file, body, range, revision: text.match(/revision ([a-f0-9]+)/)![1] }
}

test('default ACP injection is under a tenth of the expanded context with scoped, readable rules', t => {
  for (const [key, value] of [['language', 'mew'], ['commit', 'always']]) {
    updateAgentGuidance({ key, value, revision: agentGuidanceSettings().revision })
  }
  const parts = project()
  const full = contextBlock(fullProjectContext(parts)) + contextBlock(skillLibraryPrompt(root, policy))
  const turn = promptGuidance(parts, policy)
  t.after(turn.dispose)
  const { text } = turn
  assert.ok(text.length * 12 <= full.length, text.length + ' / ' + full.length)
  assert.equal(stripMewContext('message' + text), 'message')
  assert.match(text, /Reply in Korean/)
  assert.match(text, /Commit task files/)
  assert.match(text, /push\/build\/deploy/)
  assert.doesNotMatch(text, /mew:agent-setting|SKILL\.md|Change intent recorder:/)
  const { file, range, body } = inspect(text)
  assert.ok(body.length * 2 <= full.length, body.length + ' / ' + full.length)
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  const start = range('Start')
  assert.ok(start.includes(binding.docsRoot))
  assert.match(start, /Build\/deploy only on current request/)
  assert.match(start, /MOCs optional/)
  assert.doesNotMatch(start, /Change intent recorder|auto-stash|pending paths/)
  const edits = range('Edits')
  assert.match(edits, /proceed on current branch without asking, noting the branch name/)
  assert.match(edits, /never auto-stash\/reset\/clean\/overwrite\/delete/)
  assert.match(edits, /update canonical docs/)
  assert.match(edits, /keep superseded/)
  assert.match(start, /사용된 스킬/)
  assert.match(range('Code'), /regression tests for fixes/)
  assert.match(range('Docs'), /default source Korean/)
  const finish = range('Finish')
  assert.match(finish, /English title\/body/)
  assert.match(finish, /Change intent recorder:/)
  assert.match(finish, /task-exclusive pending paths/)
  assert.ok(finish.includes(parts.recorderCommand))
  assert.match(finish, /read commit skill/)
  const skills = range('Skills')
  for (const { name, path: file } of policy.enabled) {
    assert.ok(skills.includes(name))
    assert.ok(skills.replace('<name>', name).includes(JSON.stringify(file)))
  }
  assert.ok(skills.length * 2 <= skillLibraryPrompt(root, policy).length)
})

test('concurrent turns have independent files and reuse only matching revisions', t => {
  const parts = project()
  const first = promptGuidance(parts, policy)
  const second = promptGuidance(parts, policy)
  const changed = promptGuidance({ ...parts, project: 'Custom rule\r\nsecond line' }, policy)
  const disabled = promptGuidance(readAgentContext(binding, root, 'ko', []), { ...policy, enabled: [] })
  for (const turn of [first, second, changed, disabled]) t.after(turn.dispose)
  const a = inspect(first.text), b = inspect(second.text)
  assert.equal(a.revision, b.revision)
  assert.notEqual(a.file, b.file)
  assert.notEqual(a.revision, inspect(changed.text).revision)
  const empty = inspect(disabled.text)
  assert.notEqual(a.revision, empty.revision)
  assert.match(empty.body, /No skills are enabled/)
  assert.doesNotMatch(empty.body, /listed commit skill|technical-docs/)
  assert.match(inspect(changed.text).range('Start'), /Custom rule\nsecond line/)
  first.dispose()
  assert.equal(fs.existsSync(a.file), false)
  assert.equal(fs.readFileSync(b.file, 'utf8'), b.body)
})

test('preserve custom rules, project-only choices and damaged markers without inferring defaults', t => {
  const parts = project()
  const guidance = parts.guidance.replace(guidanceOptions.testing.required, guidanceOptions.testing.project)
    .replace(guidanceOptions.codeQuality.required, 'Handwritten quality policy')
  const turn = promptGuidance({ ...parts, guidance }, policy)
  t.after(turn.dispose)
  const { range, body } = inspect(turn.text)
  assert.ok(range('Code').includes(guidanceOptions.testing.project))
  assert.doesNotMatch(body, /Include a regression test/)
  assert.match(range('Start'), /Handwritten quality policy/)
  const damaged = guidance + '\n<!-- mew:agent-setting:testing -->\nKeep me'
  const preserved = promptGuidance({ ...parts, guidance: damaged }, policy)
  t.after(preserved.dispose)
  assert.ok(inspect(preserved.text).range('Start').includes(damaged))
})

test('custom prose, lookalike settings and managed skill overrides retain their exact meaning', t => {
  const parts = project()
  const custom = 'Keep this preface.\n\n' + parts.guidance.split('<!-- mew:agent-setting:')[0].trim()
  const instructions = 'Only run tests for changed modules.\n- Keep the second condition.'
  const guidance = ('Keep this preface.\n\n' + parts.guidance).replace(guidanceOptions.testing.required, instructions)
  const override = { name: 'english-technical-docs', source: 'managed' as const, description: 'Only review release notes', path: '/custom docs/SKILL.md' }
  const common = { name: 'commit', source: 'builtin' as const, description: 'Group reviewed commits', path: '/edited/commit/SKILL.md' }
  const turn = promptGuidance({ ...parts, guidance, project: instructions }, { ...policy, enabled: [override, common] })
  t.after(turn.dispose)
  const { range } = inspect(turn.text)
  assert.ok(range('Start').includes(custom))
  assert.ok(range('Start').includes(instructions))
  assert.doesNotMatch(range('Code'), /regression tests/)
  const skills = range('Skills')
  assert.ok(skills.includes(common.description))
  assert.ok(skills.includes(JSON.stringify(common.path)))
  assert.ok(skills.includes(override.description))
  assert.ok(skills.includes(JSON.stringify(override.path)))
  assert.doesNotMatch(skills, /en docs\/trans|Bundled "/)
})

test('expanded preview and scoped rules preserve the project file and report missing entries', t => {
  const instructions = 'Keep exactly this project rule.'
  const settings = path.join(root, '.mew', 'agent-context.json')
  fs.mkdirSync(path.dirname(settings), { recursive: true })
  const raw = JSON.stringify({ version: 1, enabled: true, docsDir: 'docs', entrypoints: ['absent.md'], instructions })
  fs.writeFileSync(settings, raw, { flag: 'wx' })
  t.after(() => fs.unlinkSync(settings))
  const parts = project()
  const turn = promptGuidance(parts, policy)
  t.after(turn.dispose)
  const start = inspect(turn.text).range('Start')
  assert.ok(start.includes(instructions))
  assert.match(start, /Report missing entrypoint: "absent.md"/)
  assert.ok(fullProjectContext(parts).includes(guidanceOptions.testing.required))
  assert.ok(fullProjectContext(parts).includes(instructions))
  assert.equal(fs.readFileSync(settings, 'utf8'), raw)
})

test('only sessions that can store a title are asked for one', t => {
  const plain = promptGuidance(project(), policy), titled = promptGuidance(project(), policy, true)
  t.after(() => { plain.dispose(); titled.dispose() })
  assert.doesNotMatch(plain.text, /set_session_title/)
  assert.match(titled.text, /Once per reply.*set_session_title/)
})

test('per-message build and deploy toggles are injected inline into compact prompt guidance', t => {
  const buildOnly = promptGuidance(project(), policy, false, { build: true, deploy: false })
  const deployOnly = promptGuidance(project(), policy, false, { build: false, deploy: true })
  t.after(() => { buildOnly.dispose(); deployOnly.dispose() })
  assert.match(buildOnly.text, /Execution toggles.*Build on:.*Deploy off:/)
  assert.match(buildOnly.text, /Preserve work; push needs explicit request\./)
  assert.match(deployOnly.text, /Execution toggles.*Build off:.*Deploy on:/)
})

test('root README.md is omitted from entrypoints when agent entrypoints exist, kept as fallback or when configured', t => {
  const dir = fs.mkdtempSync(path.join(DATA_DIR, 'readme-entry-'))
  const localBinding = { projectRoot: dir, docsRoot: path.join(dir, 'docs') }
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'README.md'), '# Product')

  const fallback = promptGuidance(readAgentContext(localBinding, dir, 'ko', policy.enabled)!, policy)
  t.after(fallback.dispose)
  assert.match(inspect(fallback.text).range('Start'), /Entries: README\.md/)

  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents')
  fs.mkdirSync(localBinding.docsRoot, { recursive: true })
  fs.writeFileSync(path.join(localBinding.docsRoot, 'README.md'), '# Doc rules')
  const withDocReadme = promptGuidance(readAgentContext(localBinding, dir, 'ko', policy.enabled)!, policy)
  t.after(withDocReadme.dispose)
  assert.match(inspect(withDocReadme.text).range('Start'), /Entries: AGENTS\.md, docs\/README\.md/)

  fs.writeFileSync(path.join(localBinding.docsRoot, 'AGENT.md'), '# Agent boot')
  const withAgents = promptGuidance(readAgentContext(localBinding, dir, 'ko', policy.enabled)!, policy)
  t.after(withAgents.dispose)
  const startWithAgents = inspect(withAgents.text).range('Start')
  assert.match(startWithAgents, /Entries: AGENTS\.md, docs\/AGENT\.md\b/)
  assert.doesNotMatch(startWithAgents, /docs\/README\.md/)
  assert.match(startWithAgents, /skip root README\.md unless listed or overview\/setup needed/)

  const settings = path.join(dir, '.mew', 'agent-context.json')
  fs.mkdirSync(path.dirname(settings), { recursive: true })
  fs.writeFileSync(settings, JSON.stringify({ version: 1, enabled: true, docsDir: 'docs', entrypoints: ['README.md'], instructions: '' }))
  const configured = promptGuidance(readAgentContext(localBinding, dir, 'ko', policy.enabled)!, policy)
  t.after(configured.dispose)
  assert.match(inspect(configured.text).range('Start'), /Entries: AGENTS\.md, docs\/AGENT\.md, README\.md/)
})

test('an unavailable reference directory falls back to complete inline guidance', t => {
  const directory = path.join(DATA_DIR, 'prompt-guidance')
  if (fs.existsSync(directory)) fs.rmdirSync(directory)
  fs.writeFileSync(directory, 'occupied', { flag: 'wx' })
  t.after(() => fs.unlinkSync(directory))
  const parts = project()
  const result = promptGuidance(parts, policy)
  assert.ok(result.text.includes(fullProjectContext(parts)))
  assert.ok(result.text.includes(skillLibraryPrompt(root, policy)))
  assert.match(result.text, /wait or status tool/)
  result.dispose()
  assert.equal(fs.readFileSync(directory, 'utf8'), 'occupied')
})

test('a managed slot replaces only the default main checkout rule for this turn', t => {
  const isolated = promptGuidance(project(), policy, false, undefined, true)
  const ordinary = promptGuidance(project(), policy)
  t.after(() => { isolated.dispose(); ordinary.dispose() })
  assert.match(inspect(isolated.text).body, /Work only in the assigned slot/)
  assert.doesNotMatch(inspect(isolated.text).body, /proceed on current branch without asking/)
  assert.match(inspect(ordinary.text).body, /proceed on current branch without asking, noting the branch name/)
})
