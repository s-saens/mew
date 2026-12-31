import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_NOTIFICATION_DELIVERY_SETTINGS as defaults, serverNotificationMessage, type ServerNotificationItem } from '../shared/notifications.ts'
import { agentPushText, firstSentence } from './agent-push-text.ts'

const notice: ServerNotificationItem = {
  id: '1', key: 'k', createdAt: 0, kind: 'complete', level: 'success',
  source: 'Codex · slot-1', target: { tabId: 't', cwd: '/work/mew/.worktrees/slot-1', workspacePath: '/work/mew' },
}

test('push shows only the project name and the first reply sentence', () => {
  assert.equal(firstSentence('알림을 고쳤습니다. 테스트도 통과했습니다.\n\n다음 문단'), '알림을 고쳤습니다.')
  assert.deepEqual(agentPushText({ ...notice, summary: '알림을 고쳤습니다.' }, defaults), {
    title: 'mew', body: '알림을 고쳤습니다.',
  })
  assert.equal(agentPushText({ ...notice, target: { tabId: 't', cwd: '/work/app' } }, defaults).title, 'app')
  assert.equal(firstSentence('server/notifications.ts를 v3.5로 올림. 끝'), 'server/notifications.ts를 v3.5로 올림.')
  assert.equal(firstSentence('수정함(테스트 포함). server/a.ts 참고'), '수정함(테스트 포함).')
  assert.equal(firstSentence('See e.g. the docs. Next.'), 'See e.g. the docs.')
  assert.equal(firstSentence('가'.repeat(300)), '가'.repeat(159) + '…')
})

test('push sentence drops Markdown structure', () => {
  assert.equal(firstSentence('## 결과\n\n- **완료**했습니다.\u{1f600} 다음'), '완료했습니다.')
  assert.equal(firstSentence('```ts\nconst a = 1\n```\n[문서](/a/b.md)와 `코드`를 *수정*함'), '문서와 코드를 수정함')
  assert.equal(firstSentence('| a | b |\n|---|---|\n\n---\n1. 첫 항목'), '첫 항목')
  assert.equal(firstSentence('# 제목만'), '제목만')
  assert.equal(firstSentence('```\n끝나지 않은 코드'), '')
  assert.equal(agentPushText(notice, defaults).body, serverNotificationMessage('ko', 'complete'))
})

test('privacy toggles hide the project and reply; other pushes show their status', () => {
  assert.deepEqual(agentPushText({ ...notice, summary: 'private' }, { ...defaults, pushShowSource: false, pushShowPreview: false }), {
    title: 'mew', body: serverNotificationMessage('ko', 'complete'),
  })
  for (const kind of ['permission', 'stopped', 'error'] as const) {
    assert.deepEqual(agentPushText({ ...notice, kind }, defaults), {
      title: 'mew', body: serverNotificationMessage('ko', kind),
    })
  }
})
