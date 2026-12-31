import { useId } from 'react'
import { Check, Settings, WarningTriangle, Xmark } from 'iconoir-react'
import { DialogFrame, HoverTipLayer } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useI18n } from '../i18n'
import { noticeProject } from '../../shared/notifications'
import { clearMewcatNotices, dismissMewcatNotice, openMewcatNotice, useMewcatNotices, type MewcatNotice } from '../utils/mewcat-notifications'

export function orderMenuNotices(notices: readonly MewcatNotice[]) {
  return [...notices].sort((a, b) => ({ danger: 2, warning: 1, success: 0 }[b.level] - { danger: 2, warning: 1, success: 0 }[a.level]) || b.id - a.id)
}

/** Project (or source) as the small label, then the reply sentence or localized status. */
export function noticeText(notice: MewcatNotice, t: ReturnType<typeof useI18n>['t']) {
  if (notice.kind === 'test') return { label: uiText('알림'), text: t('mewcat.testBody') }
  return {
    label: typeof notice.target === 'object' ? noticeProject(notice.target) : notice.source,
    text: notice.summary || t(`mewcat.${notice.kind}`),
  }
}

export function NotificationHistoryDialog({ onClose, onOpenSettings }: { onClose: () => void; onOpenSettings?: () => void }) {
  const notices = useMewcatNotices()
  const { t } = useI18n()
  const titleId = useId()
  const ordered = orderMenuNotices(notices)
  return <DialogFrame labelledBy={titleId} onClose={onClose} className="max-w-md max-h-[85dvh] flex flex-col">
      <HoverTipLayer className="contents">
      <header className="flex shrink-0 items-center gap-1.5 border-b border-edge px-3 py-2">
        <h2 id={titleId} className="min-w-0 flex-1 text-sm font-medium text-ink">{uiText('알림')}</h2>
        <button type="button" className="rounded px-2 py-1 text-xs text-ink-secondary hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-accent" onClick={() => clearMewcatNotices()}>{t('mewcat.clear')}</button>
        {onOpenSettings && <button type="button" aria-label={t('menu.notificationSettings')} data-tip={t('menu.notificationSettings')} className="flex h-7 w-7 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent" onClick={onOpenSettings}><Settings width={15} height={15} aria-hidden="true" /></button>}
        <button type="button" aria-label={t('common.close')} data-dialog-autofocus className="flex h-7 w-7 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-accent" onClick={onClose}><Xmark width={16} height={16} aria-hidden="true" /></button>
      </header>
      </HoverTipLayer>
      {!ordered.length && <p className="px-3 py-4 text-xs text-ink-muted">{t('menu.noNotifications')}</p>}
      <ul className="min-h-0 overflow-y-auto divide-y divide-edge px-3">
        {ordered.map(notice => {
          const Icon = notice.level === 'success' ? Check : WarningTriangle
          const { label, text } = noticeText(notice, t)
          const body = <><span className="block break-words text-[11px] leading-4 text-ink-secondary">{label}</span><span className="block break-words text-xs leading-5 text-ink">{text}</span></>
          return <li key={notice.id} className="flex items-start gap-2 py-2">
            <Icon width={16} height={16} aria-hidden="true" className={`mt-0.5 shrink-0 ${notice.level === 'danger' ? 'text-danger' : notice.level === 'warning' ? 'text-warning' : 'text-success'}`} />
            {notice.target ? <button type="button" className="min-w-0 flex-1 rounded text-left hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-accent" onClick={() => { onClose(); openMewcatNotice(notice) }}>{body}</button> : <div className="min-w-0 flex-1">{body}</div>}
            <button type="button" aria-label={`${t('mewcat.dismiss')}: ${label}`} className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-accent" onClick={() => dismissMewcatNotice(notice.id)}><Xmark width={14} height={14} aria-hidden="true" /></button>
          </li>
        })}
      </ul>
    </DialogFrame>
}
