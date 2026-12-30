import type { AgentTabState } from '../shared/agent-tabs.ts'
import { serverNotificationMessage, type NotificationDeliverySettings, type ServerNotificationItem } from '../shared/notifications.ts'

const status = {
  ko: { complete: '작업 완료', question: '답변 대기', permission: '승인 대기', stopped: '작업 중단', error: '작업 오류' },
  en: { complete: 'Complete', question: 'Awaiting reply', permission: 'Approval needed', stopped: 'Stopped', error: 'Error' },
  ja: { complete: '作業完了', question: '回答待ち', permission: '承認待ち', stopped: '作業停止', error: 'エラー' },
  'zh-CN': { complete: '任务完成', question: '等待回复', permission: '等待审批', stopped: '任务中断', error: '任务出错' },
}

function compact(value: string, limit: number) {
  const chars = Array.from(value.replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}]|\u200d|\ufe0f|\u20e3/gu, '').replace(/\s+/g, ' ').trim())
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : chars.join('')
}

export function agentPushText(notice: ServerNotificationItem, settings: NotificationDeliverySettings, tab?: AgentTabState, answer = '') {
  const { locale, pushShowSource, pushShowPreview } = settings
  const source = pushShowSource ? compact(notice.source, 100) : ''
  const { kind } = notice
  if (!notice.target || kind === 'test') {
    return { title: source ? `mew · ${source}` : 'mew', body: serverNotificationMessage(locale, kind) }
  }

  // Automatic labels can contain the first user prompt. Only use explicit titles.
  const name = pushShowSource && tab ? compact(tab.renamed ? tab.label : tab.title || '', 70) : ''
  const reply = kind === 'complete' ? compact(answer, 1000) : ''
  // ACP reports a normal turn end for conversational questions.
  const awaiting = /[?？][*_~"”’)]*$/.test(reply)
  const state = status[locale][awaiting ? 'question' : kind]
  const title = [state, name || source || 'mew'].join(' · ')
  const preview = pushShowPreview ? compact(reply, 160) : ''
  const body = [name && source, preview].filter(Boolean).join('\n')
  return { title, body: body || (awaiting ? state : serverNotificationMessage(locale, kind)) }
}
