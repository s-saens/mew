import test from 'node:test'
import assert from 'node:assert/strict'
import { sessionIdOf, sessionIdsExcept, withAutoLabel, withRename, withSessionId } from './agentTabs.ts'

test('사람이 붙인 이름은 대화에서 뽑은 이름이 덮지 않는다', () => {
  const tabs = [{ id: 'a', label: '새 대화' }]

  const auto = withAutoLabel(tabs, 'a', '첫 질문 한 줄')
  assert.deepEqual(auto, [{ id: 'a', label: '첫 질문 한 줄' }], '이름이 없던 탭은 대화에서 뽑아 붙인다')

  const named = withRename(auto, 'a', '  배포 작업  ')
  assert.deepEqual(named, [{ id: 'a', label: '배포 작업', renamed: true }], '앞뒤 공백은 떼고 붙인다')

  assert.equal(withAutoLabel(named, 'a', '다음 질문'), named, '그 뒤 대화에서 뽑은 이름은 무시한다')
  assert.equal(withRename(named, 'a', '   '), named, '빈 이름은 취소 — 붙어 있던 이름을 지우지 않는다')
  assert.equal(withAutoLabel(tabs, 'none', '아무거나'), tabs, '없는 탭이면 그대로 둔다')
})

test('대화를 끝쪽만 불러온 창은 이미 붙은 이름을 덮지 않는다', () => {
  const unnamed = [{ id: 'a', label: 'Claude', runtime: 'claude' }]
  const partial = withAutoLabel(unnamed, 'a', '둘째 질문', 'Claude')
  assert.equal(partial[0].label, '둘째 질문', '이름이 없으면 보이는 질문이라도 붙인다')

  const whole = withAutoLabel(partial, 'a', '첫 질문')
  assert.equal(whole[0].label, '첫 질문', '처음부터 불러온 창이 바로잡는다')
  assert.equal(withAutoLabel(whole, 'a', '둘째 질문', 'Claude'), whole, '두 창이 번갈아 덮어쓰지 않는다')
})

test('선택한 런타임 이름은 빈 대화 이벤트로 바뀌지 않는다', () => {
  const tabs = [{ id: 'a', label: 'Codex', renamed: true }]
  assert.equal(withAutoLabel(tabs, 'a', ''), tabs)
  assert.equal(withAutoLabel(tabs, 'a', '첫 질문'), tabs)
})

test('탭은 런타임·cwd별 마지막 ACP 세션을 기억한다', () => {
  const tabs = [{ id: 'a', label: '배포 작업' }]
  const claude = withSessionId(tabs, 'a', 'claude', '/work', 'claude-session')
  const codex = withSessionId(claude, 'a', 'codex', '/work', 'codex-session')

  assert.equal(sessionIdOf(codex[0], 'claude', '/work'), 'claude-session')
  assert.equal(sessionIdOf(codex[0], 'codex', '/work'), 'codex-session')
  assert.equal(sessionIdOf(codex[0], 'claude', '/other'), null)

  const cleared = withSessionId(codex, 'a', 'claude', '/work', null)
  assert.equal(sessionIdOf(cleared[0], 'claude', '/work'), null)
  assert.equal(sessionIdOf(cleared[0], 'codex', '/work'), 'codex-session')
})

test('아직 열지 않은 탭의 세션도 다른 탭에서는 점유 중이다', () => {
  const tabs = [
    { id: 'visible', label: 'A', sessionIds: { codex: 'session-a' } },
    { id: 'hidden', label: 'B', sessionIds: { codex: 'session-b', claude: 'session-c' } },
  ]

  assert.deepEqual(sessionIdsExcept(tabs, 'visible').sort(), ['session-b', 'session-c'])
  assert.deepEqual(sessionIdsExcept(tabs, 'hidden'), ['session-a'])
})

test('빈 이름은 에이전트가 정한 제목으로 되돌리고, 세션이 바뀌면 옛 제목을 버린다', () => {
  const tabs = [{ id: 'a', label: '배포 작업', renamed: true, title: '로그인 고치기' }]
  const reset = withRename(tabs, 'a', ' ', 'Claude')
  assert.equal(reset[0].label, 'Claude')
  assert.equal(reset[0].renamed, undefined)
  assert.equal(reset[0].title, '로그인 고치기')

  const first = withSessionId(reset, 'a', 'claude', '/work', 'one', 'Claude')
  assert.equal(first[0].title, '로그인 고치기', '첫 세션이 붙을 때는 제목을 유지한다')
  const second = withSessionId([{ ...first[0], label: '첫 질문' }], 'a', 'claude', '/work', 'two', 'Claude')
  assert.equal(second[0].title, undefined)
  assert.equal(second[0].label, 'Claude')
  const pinned = withSessionId(withRename(first, 'a', '직접 붙인 이름'), 'a', 'claude', '/work', 'two', 'Claude')
  assert.equal(pinned[0].label, '직접 붙인 이름')
})
