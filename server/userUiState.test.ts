import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-user-ui-state-'))
process.env.MEW_DATA_DIR = dir

const { readAccountAntigravityInstructions, readAgentSessionClaims, readAgentTabs, readEditorTabs, readRootProjects, readWorkspaceUi, writeAccountAntigravityInstructions, writeAgentTabs, writeEditorTabs, writeRootProjects, writeWorkspaceUi } = await import('./userUiState.ts')

test('계정마다 루트 프로젝트 탭과 아이콘을 분리해 영속화한다', () => {
  const saved = writeRootProjects('You@Example.com', {
    paths: ['/work/liiiiv', '/work/ardt'],
    icons: { '/work/liiiiv': 'i:notes', '/work/ardt': '🌱' },
  })
  assert.deepEqual(saved, {
    paths: ['/work/liiiiv', '/work/ardt'],
    icons: { '/work/liiiiv': 'i:notes', '/work/ardt': '🌱' },
  })
  assert.deepEqual(readRootProjects('you@example.com'), saved)
  assert.equal(readRootProjects('other@example.com'), null)
})

test('루트별 에이전트 탭과 ACP 세션 포인터를 계정 상태로 복원한다', () => {
  const saved = writeAgentTabs('you@example.com', '/work/liiiiv', {
    activeId: 'alpha',
    tabs: [{
      id: 'alpha',
      label: '현재 작업',
      runtime: 'codex',
      cwd: '/work/liiiiv',
      sessionIds: { '["codex","/work/liiiiv"]': 'session-123' },
      preset: { id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', name: '코드 작업', modelId: 'gpt-5.4', role: '코드를 고친다' },
    }],
  })
  assert.deepEqual(readAgentTabs('you@example.com', '/work/liiiiv'), saved)
  assert.equal(readAgentTabs('you@example.com', '/work/ardt'), null)

  const file = JSON.parse(fs.readFileSync(path.join(dir, 'user-ui-state.json'), 'utf8'))
  assert.equal(file['you@example.com'].agentTabs['/work/liiiiv'].tabs[0].sessionIds['["codex","/work/liiiiv"]'], 'session-123')
  assert.equal(file['you@example.com'].agentTabs['/work/liiiiv'].tabs[0].preset.name, '코드 작업')
})

test('다른 워크스페이스 화면의 숨은 탭까지 세션 점유로 조회한다', () => {
  writeAgentTabs('claims@example.com', '/work/one', {
    tabs: [{ id: 'one', label: 'One', sessionIds: { codex: 'session-one' } }],
    activeId: 'one',
  })
  writeAgentTabs('claims@example.com', '/work/two', {
    tabs: [{ id: 'two', label: 'Two', sessionIds: { codex: 'session-two' } }],
    activeId: 'two',
  })

  assert.deepEqual(readAgentSessionClaims('claims@example.com'), [
    { workspacePath: '/work/one', tabId: 'one', sessionId: 'session-one' },
    { workspacePath: '/work/two', tabId: 'two', sessionId: 'session-two' },
  ])
})

test('작업 화면 상태는 계정·루트 경로별로 분리한다', () => {
  const saved = writeWorkspaceUi('you@example.com', '/work/liiiiv', {
    sidebar: { docsExpanded: true, expandedSubprojects: ['mew'] },
    trees: { root: { openDirs: ['src'], scrollTop: 420, centerAnchor: { tree: 'docs', path: 'guide.md', fraction: 0.5 }, directoryChildren: {} } },
    tocOpen: false,
  })
  assert.deepEqual(readWorkspaceUi('you@example.com', '/work/liiiiv'), saved)
  assert.equal(readWorkspaceUi('you@example.com', '/work/other'), null)
  assert.equal(readWorkspaceUi('other@example.com', '/work/liiiiv'), null)
})

test('project tab groups persist per account and prune closed or duplicate members', () => {
  const saved = writeRootProjects('groups@example.com', {
    paths: ['/a', '/b', '/c', '/d'], icons: {},
    groups: [{ id: 'one', paths: ['/c', '/a', '/missing'], collapsed: true }, { id: 'two', paths: ['/a', '/b', '/d'] }],
  })
  assert.deepEqual(saved.paths, ['/a', '/c', '/b', '/d'])
  assert.deepEqual(saved.groups, [{ id: 'one', paths: ['/a', '/c'], collapsed: true }, { id: 'two', paths: ['/b', '/d'], collapsed: false }])
  assert.deepEqual(readRootProjects('GROUPS@example.com'), saved)
  assert.equal(readRootProjects('no-groups@example.com'), null)
  const closed = writeRootProjects('groups@example.com', { ...saved, paths: ['/a', '/b'] })
  assert.deepEqual(closed.groups, [])
})

test('editor tabs are shared per account and workspace while project writes preserve sibling projects', () => {
  const email = 'Editor-Tabs@example.com', root = '/work/editor-tabs'
  assert.deepEqual(readEditorTabs(email, root), { state: null, revision: 0 })
  const docs = { panes: [{ id: 'main', tabs: [{ path: 'README.md' }], activePath: 'README.md' }] }
  const files = { panes: [{ id: 'main', tabs: [{ path: 'src/index.ts' }], activePath: 'src/index.ts' }] }
  assert.deepEqual(writeEditorTabs(email, root, 'docs', docs), { state: { docs }, revision: 1 })
  assert.deepEqual(writeEditorTabs(email, root, '.workspace', files), { state: { docs, '.workspace': files }, revision: 2 })
  assert.deepEqual(readEditorTabs(email.toLowerCase(), root), { state: { docs, '.workspace': files }, revision: 2 })
  assert.deepEqual(readEditorTabs('other-editor@example.com', root), { state: null, revision: 0 })
  assert.deepEqual(readEditorTabs(email, '/work/other-editor-tabs'), { state: null, revision: 0 })

  const empty = { panes: [{ id: 'main', tabs: [], activePath: null }] }
  assert.deepEqual(writeEditorTabs(email, root, 'docs', empty), { state: { docs: empty, '.workspace': files }, revision: 3 })
  writeWorkspaceUi(email, root, { tabs: { docs }, marker: 'stale device layout' })
  assert.deepEqual(readEditorTabs(email, root), { state: { docs: empty, '.workspace': files }, revision: 3 }, 'whole-workspace saves cannot reopen closed editor tabs')
})

test('antigravity instructions choice persists per account and initialize never overwrites an existing choice', () => {
  const email = 'Antigravity@example.com'
  assert.equal(readAccountAntigravityInstructions(email), null)
  assert.deepEqual(writeAccountAntigravityInstructions(email, { disableMewInstructions: true }, true), { disableMewInstructions: true })
  assert.deepEqual(readAccountAntigravityInstructions(email.toLowerCase()), { disableMewInstructions: true })
  assert.deepEqual(writeAccountAntigravityInstructions(email, { disableMewInstructions: false }, true), { disableMewInstructions: true })
  assert.deepEqual(writeAccountAntigravityInstructions(email, { disableMewInstructions: false }, false), { disableMewInstructions: false })
  assert.equal(readAccountAntigravityInstructions('other-antigravity@example.com'), null)
})

test('editor tabs freeze legacy migration and initialize each project only once', () => {
  const email = 'editor-migration@example.com', root = '/work/editor-migration'
  const oldTabs = { tabs: [{ path: 'legacy.md' }], activePath: 'legacy.md' }
  const staleTabs = { tabs: [{ path: 'stale.md' }], activePath: 'stale.md' }
  writeWorkspaceUi(email, root, { tabs: { docs: oldTabs } })
  assert.deepEqual(readEditorTabs(email, root), { state: { docs: oldTabs }, revision: 0 })
  writeWorkspaceUi(email, root, { tabs: { docs: staleTabs } })
  assert.deepEqual(readEditorTabs(email, root), { state: { docs: oldTabs }, revision: 0 })
  assert.deepEqual(writeEditorTabs(email, root, 'docs', staleTabs, true), { state: { docs: oldTabs }, revision: 0 })
  assert.deepEqual(writeEditorTabs(email, root, '.workspace', staleTabs, true), { state: { docs: oldTabs, '.workspace': staleTabs }, revision: 1 })
  assert.deepEqual(writeEditorTabs(email, root, '.workspace', oldTabs, true), { state: { docs: oldTabs, '.workspace': staleTabs }, revision: 1 })

  const directRoot = '/work/editor-direct-migration'
  writeWorkspaceUi(email, directRoot, { tabs: { docs: oldTabs } })
  assert.deepEqual(writeEditorTabs(email, directRoot, 'docs', staleTabs, true), { state: { docs: oldTabs }, revision: 0 })
  writeWorkspaceUi(email, directRoot, { tabs: { docs: staleTabs } })
  assert.deepEqual(readEditorTabs(email, directRoot), { state: { docs: oldTabs }, revision: 0 }, 'initialize also freezes a legacy project when GET was skipped')
})

test('invalid editor tab updates do not alter canonical tabs or revision', () => {
  const email = 'editor-validation@example.com', root = '/work/editor-validation'
  const saved = writeEditorTabs(email, root, 'docs', { panes: [] })
  for (const [workspacePath, project, state] of [
    ['relative', 'docs', {}], [root, '', {}], [root, 'docs', []],
    [root, 'docs', { large: 'x'.repeat(512 * 1024) }],
  ] as const) assert.throws(() => writeEditorTabs(email, workspacePath, project, state))
  assert.throws(() => readEditorTabs(email, 'relative'))
  assert.deepEqual(readEditorTabs(email, root), saved)
})
