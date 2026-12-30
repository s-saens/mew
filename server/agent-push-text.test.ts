import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_NOTIFICATION_DELIVERY_SETTINGS as defaults, type ServerNotificationItem } from '../shared/notifications.ts'
import { agentPushText } from './agent-push-text.ts'

const notice: ServerNotificationItem = {
  id: '1', key: 'k', createdAt: 0, kind: 'complete', level: 'success',
  source: 'Codex · mew', target: { tabId: 't', cwd: '/project' },
}
const tab = { id: 't', label: 'first prompt', title: '모바일 알림' }
const enabled = { ...defaults, pushShowPreview: true }

test('push distinguishes questions and suppresses private content by default', () => {
  assert.deepEqual(agentPushText(notice, defaults, tab, '계속할까요?'), {
    title: '답변 대기 · 모바일 알림', body: notice.source,
  })
  assert.deepEqual(agentPushText(notice, enabled, { ...tab, renamed: true, label: '직접 지정' }, '완료\n했습니다.\u{1f600}'), {
    title: '작업 완료 · 직접 지정', body: 'Codex · mew\n완료 했습니다.',
  })
  assert.equal(agentPushText(notice, enabled, { ...tab, title: undefined }, '내용').title, '작업 완료 · Codex · mew')
  assert.equal(agentPushText(notice, { ...enabled, pushShowSource: false }, tab, '계속할까요？').title, '답변 대기 · mew')
  assert.equal(agentPushText(notice, enabled, tab, '가'.repeat(300)).body, notice.source + '\n' + '가'.repeat(159) + '…')
})

test('approval, stopped and error pushes never use previous reply text', () => {
  for (const [kind, label] of [['permission', '승인 대기'], ['stopped', '작업 중단'], ['error', '작업 오류']] as const) {
    assert.deepEqual(agentPushText({ ...notice, kind }, enabled, tab, 'private?'), {
      title: label + ' · 모바일 알림', body: notice.source,
    })
  }
})
