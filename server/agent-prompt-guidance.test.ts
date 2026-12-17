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
  assert.ok(text.length * 10 <= full.length, text.length + ' / ' + full.length)
  assert.equal(stripMewContext('message' + text), 'message')
  assert.match(text, /Respond to the user in Korean/)
  assert.match(text, /Commit only task files/)
  assert.match(text, /Push\/build\/deploy/)
  assert.doesNotMatch(text, /mew:agent-setting|SKILL\.md|Change intent recorder:/)
  const { file, range } = inspect(text)
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  const start = range('Before any work')
  assert.ok(start.includes(binding.docsRoot))
  assert.match(start, /Do not run project builds or deployments/)
  assert.match(start, /Never automatically stash/)
  assert.match(start, /사용된 스킬/)
  assert.ok(range('Code/tests/debug').includes(guidanceOptions.testing.required))
  assert.ok(range('Changes/ADRs/logs').includes(guidanceOptions.documentation.required))
  assert.match(range('Docs'), /Default documentation source language: Korean/)
  const finish = range('Before commit or finishing edits')
  assert.ok(finish.includes(guidanceOptions.commitLanguage.en))
  assert.match(finish, /Change intent recorder:/)
  assert.match(finish, /Mew commit skill:/)
  assert.equal(range('Skills'), skillLibraryPrompt(root, policy))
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
  assert.doesNotMatch(empty.body, /Mew commit skill:|technical-docs/)
  assert.match(inspect(changed.text).range('Before any work'), /Custom rule\nsecond line/)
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
  assert.ok(range('Code/tests/debug').includes(guidanceOptions.testing.project))
  assert.doesNotMatch(body, /Include a regression test/)
  assert.match(range('Before any work'), /Handwritten quality policy/)
  const damaged = guidance + '\n<!-- mew:agent-setting:testing -->\nKeep me'
  const preserved = promptGuidance({ ...parts, guidance: damaged }, policy)
  t.after(preserved.dispose)
  assert.ok(inspect(preserved.text).range('Before any work').includes(damaged))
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
