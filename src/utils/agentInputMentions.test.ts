import assert from 'node:assert/strict'
import test from 'node:test'
import { agentInputMentionOptions, agentInputProjectMentionOptions } from './agentInputMentions.ts'

test('@ 멘션은 하위 프로젝트, 폴더, 파일 순으로 가나다 정렬한다', () => {
  const options = agentInputMentionOptions(
    [
      { name: '하위', path: '하위', type: 'dir', project: true },
      { name: '가이드', path: '가이드', type: 'dir' },
      { name: '나.md', path: '나.md', type: 'file' },
      { name: '가.md', path: '가.md', type: 'file' },
    ],
    'mew',
  )

  const shown = options
    .sort((a, b) => (a.sortPriority! - b.sortPriority!) || a.label.localeCompare(b.label, 'ko-KR'))
    .map((option) => [option.label, option.insert, option.insertSuffix])

  assert.deepEqual(shown, [
    ['하위', '[하위]', '\n'],
    ['가이드', '[[mew:가이드]]', undefined],
    ['가.md', '[[mew:가.md]]', undefined],
    ['나.md', '[[mew:나.md]]', undefined],
  ])
})

test('@ 멘션은 마지막 포커스 파일을 하위 프로젝트보다 먼저 보인다', () => {
  const options = agentInputMentionOptions(
    [
      { name: 'med-app', path: 'med-app', type: 'dir', project: true },
      { name: 'notes.md', path: 'notes.md', type: 'file' },
    ],
    'mew',
    'notes.md',
  )

  const shown = options
    .sort((a, b) => (a.sortPriority! - b.sortPriority!) || a.label.localeCompare(b.label, 'ko-KR'))
    .map((option) => [option.label, option.hint, option.insert, option.insertSuffix])

  assert.deepEqual(shown, [
    ['notes.md', 'notes.md', '[[mew:notes.md]]', undefined],
    ['med-app', '하위 프로젝트', '[med-app]', '\n'],
  ])
})

test('@ includes nested Documents and distinguishes identical project-relative paths', () => {
  const options = agentInputMentionOptions(
    [{ name: 'README.md', path: 'README.md', type: 'file' }], '.workspace', 'README.md',
    [{ name: 'README.md', path: 'README.md', type: 'file' },
      { name: 'guides', path: 'guides', type: 'dir', children: [{ name: 'setup.md', path: 'guides/setup.md', type: 'file' }] }],
  )
  assert.equal(new Set(options.map(option => option.id)).size, options.length)
  assert.deepEqual(options.filter(option => option.label === 'README.md').map(option => [option.hint, option.insert, option.sortPriority]), [
    ['README.md', '[[.workspace:README.md]]', -1],
    ['Documents/README.md', '[[docs:README.md]]', 2],
  ])
  assert.ok(options.some(option => option.hint === 'Documents/guides/' && option.insert === '[[docs:guides]]'))
  assert.ok(options.some(option => option.insert === '[[docs:guides/setup.md]]'))
})

test('editing Documents deduplicates loaded files and preserves the focused document priority', () => {
  const file = { name: 'notes.md', path: 'notes.md', type: 'file' as const }
  const options = agentInputMentionOptions([file], 'docs', 'notes.md', [file])
  assert.equal(options.length, 1)
  assert.equal(options[0].insert, '[[docs:notes.md]]')
  assert.equal(options[0].hint, 'Documents/notes.md')
  assert.equal(options[0].sortPriority, -1)
})

test('# project mentions prioritize the current project, deduplicate paths, and include discovered subprojects', () => {
  const options = agentInputProjectMentionOptions(
    [
      { path: '/repo/beta', name: 'beta' },
      { path: '/repo/alpha', name: 'alpha' },
      { path: '/repo/alpha', name: 'alpha-dup' },
    ],
    '/repo/alpha',
    [
      { name: 'sub-app', path: 'sub-app', type: 'dir', project: true },
      { name: 'beta', path: 'beta', type: 'dir', project: true },
      { name: 'docs', path: 'docs', type: 'dir' },
    ],
  )

  const shown = options
    .sort((a, b) => (a.sortPriority! - b.sortPriority!) || a.label.localeCompare(b.label, 'ko-KR'))
    .map(option => [option.label, option.hint, option.insert, option.sortPriority])

  assert.deepEqual(shown, [
    ['alpha', '/repo/alpha', '[[mew-project:%2Frepo%2Falpha|alpha]]', 0],
    ['beta', '/repo/beta', '[[mew-project:%2Frepo%2Fbeta|beta]]', 1],
    ['beta', '/repo/alpha/beta', '[[mew-project:%2Frepo%2Falpha%2Fbeta|beta]]', 2],
    ['sub-app', '/repo/alpha/sub-app', '[[mew-project:%2Frepo%2Falpha%2Fsub-app|sub-app]]', 2],
  ])
})
