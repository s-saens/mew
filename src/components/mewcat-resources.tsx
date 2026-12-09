import type { RefObject, ReactNode } from 'react'
import { useMewcatBubble } from '../hooks/use-mewcat-bubble'
import { useOverlayDismiss } from '@mew/ui'
import { Settings, Xmark } from 'iconoir-react'
import { useI18n } from '../i18n'

export function MewcatResources({ anchorRef, onClose, assistant, onOpenSettings }: { onOpenSettings?: () => void; assistant: ReactNode; anchorRef: RefObject<HTMLDivElement | null>; onClose: () => void }) {
  const bubbleRef = useMewcatBubble(anchorRef, true, 340)
  const { t } = useI18n()
  useOverlayDismiss(onClose)

  return <aside ref={bubbleRef} className="mewcat-notifications mewcat-notifications-with-cat" aria-label={t('mewcat.assistant.title')}>
    <div className="mewcat-notifications-content">
      <header className="mewcat-notification-header">
        <h2 className="text-xs font-medium text-ink">{t('mewcat.assistant.title')}</h2>
        <div className="flex items-center gap-1">
          {onOpenSettings && <button type="button" className="mewcat-notification-button shrink-0 text-ink-secondary" onClick={onOpenSettings} aria-label={t('settings.mewcat')} data-tip={t('settings.mewcat')}><Settings width={16} height={16} aria-hidden="true" /></button>}
          <button type="button" className="mewcat-notification-button shrink-0 text-ink-secondary" onClick={onClose} aria-label={t('common.close')}><Xmark width={16} height={16} aria-hidden="true" /></button>
        </div>
      </header>
      {assistant}
    </div>
  </aside>
}
