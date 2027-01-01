import assert from 'node:assert/strict'
import test from 'node:test'
import type { SkillSummary } from '../api/client'
import { skillSource, type FetchSkills } from './skill-suggestions-cache.ts'

const skill = (name: string): SkillSummary => ({ name, description: '', path: `/${name}/SKILL.md` })
const names = (skills: SkillSummary[]) => skills.map(row => row.name)

test('sessions share rows per client, working directory and runtime', async () => {
  const fetch: FetchSkills = async cwd => ({ skills: [skill(cwd!.slice(1))] })
  const other: FetchSkills = async () => ({ skills: [] })
  await skillSource(fetch, '/a', 'claude').refresh()
  assert.deepEqual(names(skillSource(fetch, '/a', 'claude').current()), ['a'], 'a later session starts with known rows')
  assert.deepEqual(skillSource(fetch, '/b', 'claude').current(), [])
  assert.deepEqual(skillSource(fetch, '/a', 'codex').current(), [])
  assert.deepEqual(skillSource(other, '/a', 'claude').current(), [])
})

test('a refresh keeps known rows until they change and survives a failure', async () => {
  let respond: () => Promise<{ skills: SkillSummary[] }> = async () => ({ skills: [skill('commit')] })
  const source = skillSource(() => respond(), '/a', 'claude')
  let changes = 0
  const unsubscribe = source.subscribe(() => { changes++ })
  await source.refresh()
  const known = source.current()
  await source.refresh()
  assert.equal(source.current(), known, 'identical rows keep their reference')
  respond = async () => { throw new Error('offline') }
  await source.refresh()
  assert.equal(source.current(), known)
  respond = async () => ({ skills: [skill('commit'), skill('korean-writing')] })
  const pending = source.refresh()
  assert.equal(source.current(), known, 'known rows stay visible while loading')
  await pending
  assert.deepEqual(names(source.current()), ['commit', 'korean-writing'])
  assert.equal(changes, 2)
  unsubscribe()
})

test('a late older response never replaces newer rows', async () => {
  const responses: ((skills: SkillSummary[]) => void)[] = []
  const source = skillSource(() => new Promise(resolve => responses.push(skills => resolve({ skills }))), '/a', 'claude')
  const older = source.refresh(), newer = source.refresh()
  responses[1]([skill('new')])
  await newer
  responses[0]([skill('old')])
  await older
  assert.deepEqual(names(source.current()), ['new'])
})
