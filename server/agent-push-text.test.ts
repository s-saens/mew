import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_NOTIFICATION_DELIVERY_SETTINGS as defaults, serverNotificationMessage, type ServerNotificationItem } from '../shared/notifications.ts'
import { agentPushText } from './agent-push-text.ts'

const notice: ServerNotificationItem = {
  id: '1', key: 'k', createdAt: 0, kind: 'complete', level: 'success',
  source: 'Codex · slot-1', target: { tabId: 't', cwd: '/work/mew/.worktrees/slot-1', workspacePath: '/work/mew' },
}
const body = (answer: string) => agentPushText(notice, defaults, answer).body

test('push shows only the project name and the first reply sentence', () => {
  assert.deepEqual(agentPushText(notice, defaults, '알림을 고쳤습니다. 테스트도 통과했습니다.\n\n다음 문단'), {
    title: 'mew', body: '알림을 고쳤습니다.',
  })
  assert.equal(agentPushText({ ...notice, target: { tabId: 't', cwd: '/work/app' } }, defaults, '완료').title, 'app')
  assert.equal(body('server/notifications.ts를 v3.5로 올림. 끝'), 'server/notifications.ts를 v3.5로 올림.')
  assert.equal(body('가'.repeat(300)), '가'.repeat(159) + '…')
})

test('push sentence drops Markdown structure', () => {
  assert.equal(body('## 결과\n\n- **완료**했습니다.\u{1f600} 다음'), '완료했습니다.')
  assert.equal(body('```ts\nconst a = 1\n```\n[문서](/a/b.md)와 `코드`를 *수정*함'), '문서와 코드를 수정함')
  assert.equal(body('| a | b |\n|---|---|\n\n---\n1. 첫 항목'), '첫 항목')
  assert.equal(body('# 제목만'), '제목만')
  assert.equal(body('```\n끝나지 않은 코드'), serverNotificationMessage('ko', 'complete'))
})

test('privacy toggles and non-completion pushes never expose reply text', () => {
  assert.deepEqual(agentPushText(notice, { ...defaults, pushShowSource: false, pushShowPreview: false }, 'private'), {
    title: 'mew', body: serverNotificationMessage('ko', 'complete'),
  })
  for (const kind of ['permission', 'stopped', 'error'] as const) {
    assert.deepEqual(agentPushText({ ...notice, kind }, defaults, 'private'), {
      title: 'mew', body: serverNotificationMessage('ko', kind),
    })
  }
})
