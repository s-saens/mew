import { useState, type ReactNode, type RefObject } from 'react'
import { Download, Expand, Xmark } from 'iconoir-react'
import { useShortcutBindings } from '@mew/shortcuts'
import { requestFullscreenWithKeyboard } from '@mew/ui/virtual-keyboard'
import { useMewcatBubble } from '../hooks/use-mewcat-bubble'
import { useI18n } from '../i18n'
import { promptAppInstall, type AppInstallState } from '../utils/app-install'

type GuideProps = { saving?: boolean; saveFailed?: boolean; anchorRef?: RefObject<HTMLDivElement | null>; onClose: () => void; hidden: boolean; onHiddenChange: (value: boolean) => void }

function GuideBubble({ saving, saveFailed, anchorRef, onClose, hidden, onHiddenChange, message, children }: GuideProps & { message: string; children?: ReactNode }) {
  const { t } = useI18n()
  const bubbleRef = useMewcatBubble(anchorRef, !!anchorRef, 300, false)
  return <aside ref={bubbleRef} className={`mewcat-notifications mewcat-notifications-auto${anchorRef ? ' mewcat-notifications-with-cat' : ''}`} aria-label={t('settings.mewcat')}>
    <div className="mewcat-notifications-content px-3 pt-2 pb-1">
      <div className="flex items-start gap-2">
        <p role="status" className="min-w-0 flex-1 py-1 text-[13px] leading-5 text-ink">{message}</p>
        <button type="button" className="mewcat-notification-button -mr-1 shrink-0 text-ink-secondary" aria-label={t('mewcat.dismiss')} onClick={onClose}><Xmark width={16} height={16} aria-hidden="true" /></button>
      </div>
      {children}
      <label className="mt-1 flex min-h-7 w-fit cursor-pointer items-center gap-1.5 text-xs text-ink-secondary hover:text-ink pointer-coarse:mt-0 pointer-coarse:min-h-11">
        <input type="checkbox" className="size-3.5 shrink-0 accent-accent" disabled={saving} checked={hidden} onChange={event => onHiddenChange(event.target.checked)} />
        {t('mewcat.guideDontShowAgain')}
      </label>
      {saveFailed && <p role="alert" className="text-xs text-danger">{t('comment.saveFailed')}</p>}
    </div>
  </aside>
}

function GuideAction({ pending, onClick, label, shortcut, children }: {
  pending: boolean; onClick: () => void; label: string; shortcut?: string; children: ReactNode
}) {
  return <button type="button" disabled={pending} onClick={onClick}
    aria-label={shortcut ? `${label} (${shortcut})` : label}
    className="group mt-1 flex min-h-7 max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-md text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-link disabled:opacity-50 pointer-coarse:mt-0 pointer-coarse:min-h-11">
    <span className="inline-flex min-h-7 items-center gap-1.5 rounded-md bg-link/10 px-2 py-1 font-medium text-link group-hover:bg-link/15 group-active:bg-link/20">
      {children}{label}
    </span>
    {shortcut && <kbd className="rounded border border-edge px-1 font-sans text-[11px] leading-4 text-ink-secondary">{shortcut}</kbd>}
  </button>
}

export function MewcatInstallGuide({ install, onInstalled, ...props }: GuideProps & { install: AppInstallState; onInstalled: () => void }) {
  const { t } = useI18n()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [manual, setManual] = useState(false)
  const enter = async () => {
    setPending(true)
    setFailed(false)
    try {
      const outcome = await promptAppInstall()
      if (outcome === 'accepted') onInstalled()
      else { setManual(true); setFailed(outcome === 'error') }
    } finally { setPending(false) }
  }
  return <GuideBubble {...props} message={t('mewcat.installGuide')}>
    {install.available && <GuideAction pending={pending} onClick={enter} label={t('mewcat.installApp')}>
      <Download width={14} height={14} aria-hidden="true" />
    </GuideAction>}
    {(!install.available || manual) && <p className="mt-2 text-xs leading-5 text-ink-secondary">{t(install.platform === 'ios' ? 'mewcat.installIos' : 'mewcat.installBrowser')}</p>}
    {failed && <p role="alert" className="mt-2 text-xs leading-4 text-danger">{t('mewcat.installFailed')}</p>}
  </GuideBubble>
}

export function MewcatFullscreenGuide(props: GuideProps) {
  const { t } = useI18n()
  const bindings = useShortcutBindings()
  const shortcut = /Mac/i.test(navigator.platform || navigator.userAgent)
    ? bindings.fullscreen.replace(/\bAlt\b/g, 'Option').replace(/\bCtrl\b/g, 'Cmd') : bindings.fullscreen
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(false)
  const enter = async () => {
    setFailed(false)
    setPending(true)
    try {
      if (!document.fullscreenElement) await requestFullscreenWithKeyboard(document.documentElement)
      props.onClose()
    } catch { setFailed(true) }
    finally { setPending(false) }
  }
  return <GuideBubble {...props} message={t('mewcat.fullscreenGuide')}>
      <GuideAction pending={pending} onClick={enter} label={t('mewcat.fullscreenEnter')} shortcut={shortcut}>
        <Expand width={14} height={14} aria-hidden="true" />
      </GuideAction>
      {failed && <p role="alert" className="mt-2 text-xs leading-4 text-danger">{t('mewcat.fullscreenFailed')}</p>}
  </GuideBubble>
}
