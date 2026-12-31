import { noticeProject, serverNotificationMessage, type NotificationDeliverySettings, type ServerNotificationItem } from '../shared/notifications.ts'

function compact(value: string, limit: number) {
  const chars = Array.from(value.replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}]|\u200d|\ufe0f|\u20e3/gu, '').replace(/\s+/g, ' ').trim())
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : chars.join('')
}

/** First prose sentence of a Markdown reply. Headings count only when nothing else is readable. */
export function firstSentence(markdown: string) {
  const lines = markdown
    .replace(/^[ \t]*(`{3,}|~{3,})[^]*?(?:^[ \t]*\1.*$|(?![^]))/gm, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|~~|`/g, '')
    .replace(/(?<![\w*])\*(\S[^*\n]*)\*/g, '$1')
    .split('\n')
    .filter(line => !/^\s*(?:\||(?:[-*_]\s*){3,}$)/.test(line))
  const read = (line: string) => compact(line.replace(/^[\s>]*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)?/, ''), 1000)
  const line = lines.filter(item => !/^\s*#{1,6}\s/.test(item)).map(read).find(Boolean) ?? lines.map(read).find(Boolean) ?? ''
  const [first] = new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(line)
  const sentence = first?.segment ?? ''
  // Unicode rules join "고쳤습니다. foo.ts" because the next word is lowercase; caseless scripts have no such abbreviations.
  return compact(sentence.match(/^.*?\p{Lo}[)\]"'”’]*[.!?]+(?=\s)/u)?.[0] ?? sentence, 160)
}

export function agentPushText(notice: ServerNotificationItem, settings: NotificationDeliverySettings) {
  const { locale, pushShowSource, pushShowPreview } = settings
  const { kind, target } = notice
  const message = serverNotificationMessage(locale, kind)
  if (!target || kind === 'test') {
    const source = pushShowSource ? compact(notice.source, 100) : ''
    return { title: source ? `mew · ${source}` : 'mew', body: message }
  }
  const project = pushShowSource ? compact(noticeProject(target), 70) : ''
  return { title: project || 'mew', body: (pushShowPreview && notice.summary) || message }
}
