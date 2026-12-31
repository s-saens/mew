import { useState, type MouseEvent } from 'react'
import { ActionMenu, ActionMenuItem, HoverTipLayer } from '@mew/ui'
import { Check, Minus, Plus, NavArrowRight, Settings, WarningTriangle, Xmark } from 'iconoir-react'
import { useI18n } from '../i18n'
import { uiText } from '@mew/ui/i18n-core'
import { clearMewcatNotices, dismissMewcatNotice, openMewcatNotice, type MewcatNotice } from '../utils/mewcat-notifications'
import { noticeText, orderMenuNotices } from './header-notifications'
import type { HeaderMenuItem } from './HeaderMenu'
import { loadWorkspaceZoom, setWorkspaceZoom, stepWorkspaceZoom } from '../utils/workspace-zoom'
import './workspace-menu.css'

export type HeaderMenuAccount = {
  email: string
  displayName: string | null
  avatarDataUrl: string | null
  mfaMissing?: boolean
  onSelect: () => void
}

type HeaderMenuPopupProps = {
  x: number
  y: number
  label: string
  trigger: HTMLButtonElement | null
  items: HeaderMenuItem[]
  account?: HeaderMenuAccount
  notices?: readonly MewcatNotice[]
  onViewNotifications?: () => void
  onOpenNotificationSettings?: () => void
  onClose: () => void
}

function AccountCard({ account }: { account: HeaderMenuAccount }) {
  const { t } = useI18n()
  const [failedAvatar, setFailedAvatar] = useState<string | null>(null)
  const name = account.displayName || account.email.split('@')[0]
  const label = account.mfaMissing ? `${t('settings.account')}: ${name} (${t('auth.mfaNotRegisteredNotice')})` : `${t('settings.account')}: ${name}`
  return <HoverTipLayer className="contents"><ActionMenuItem data-workspace-row="profile" aria-label={label} onClick={account.onSelect}>
    <span className="mew-workspace-menu-avatar" aria-hidden="true">
      {account.avatarDataUrl && failedAvatar !== account.avatarDataUrl
        ? <img src={account.avatarDataUrl} alt="" onError={() => setFailedAvatar(account.avatarDataUrl)} />
        : name.trim().slice(0, 2).toUpperCase()}
    </span>
    <span className="mew-workspace-menu-profile-copy"><span className="mew-workspace-menu-profile-name">{name}</span><span className="mew-workspace-menu-profile-email">{account.email}</span></span>
    {account.mfaMissing && (
      <span data-account-mfa-warning data-tip={t('auth.mfaWarningTooltip')} className="mew-workspace-menu-mfa-warning">
        <WarningTriangle width={13} height={13} aria-hidden="true" />
      </span>
    )}
    <NavArrowRight width={14} height={14} className="shrink-0 text-ink-muted" aria-hidden="true" />
  </ActionMenuItem></HoverTipLayer>
}

function MenuNotice({ notice }: { notice: MewcatNotice }) {
  const { t } = useI18n()
  const Icon = notice.level === 'success' ? Check : WarningTriangle
  const { label, text } = noticeText(notice, t)
  const dismiss = (event: MouseEvent<HTMLButtonElement>) => {
    const row = event.currentTarget.closest('[data-menu-notice]')
    const items = Array.from(event.currentTarget.closest('[role="menu"]')?.querySelectorAll<HTMLButtonElement>('[data-action-menu-item]:not(:disabled)') ?? [])
    const index = items.indexOf(event.currentTarget)
    const next = [...items.slice(index + 1), ...items.slice(0, index).reverse()].find(item => !row?.contains(item))
    dismissMewcatNotice(notice.id)
    requestAnimationFrame(() => { if (next?.isConnected) next.focus({ preventScroll: true }) })
  }
  return <div data-menu-notice><HoverTipLayer className="mew-workspace-menu-notice">
    <ActionMenuItem data-workspace-row="notice-main" closeOnSelect={!!notice.target}
      onClick={() => { if (notice.target) openMewcatNotice(notice) }}
      icon={<Icon className={notice.level === 'danger' ? 'text-danger' : notice.level === 'warning' ? 'text-warning' : 'text-success'} />}>
      <span className="mew-workspace-menu-notice-copy"><span className="mew-workspace-menu-notice-source">{label}</span><span>{text}</span></span>
    </ActionMenuItem>
    <ActionMenuItem data-workspace-row="dismiss" closeOnSelect={false} aria-label={`${t('mewcat.dismiss')}: ${label}`} data-tip={t('mewcat.dismiss')} onClick={dismiss} icon={<Xmark />} />
  </HoverTipLayer></div>
}


function WorkspaceZoom() {
  const { t } = useI18n()
  const [zoom, setZoom] = useState(loadWorkspaceZoom)
  const change = (value: number) => { setWorkspaceZoom(value); setZoom(value) }
  return <HoverTipLayer className="mew-workspace-menu-zoom">
    <span>{t('pdf.zoom')}</span>
    <ActionMenuItem data-workspace-row="zoom" closeOnSelect={false} disabled={zoom === 50} aria-label={t('pdf.zoomOut')} data-tip={t('pdf.zoomOut')} onClick={() => change(stepWorkspaceZoom(zoom, -1))} icon={<Minus />} />
    <ActionMenuItem data-workspace-row="zoom-value" closeOnSelect={false} aria-label={uiText('확대 비율 초기화')} data-tip={uiText('확대 비율 초기화')} onClick={() => change(100)}>{zoom}%</ActionMenuItem>
    <ActionMenuItem data-workspace-row="zoom" closeOnSelect={false} disabled={zoom === 200} aria-label={t('pdf.zoomIn')} data-tip={t('pdf.zoomIn')} onClick={() => change(stepWorkspaceZoom(zoom, 1))} icon={<Plus />} />
    <ActionMenuItem data-workspace-row="close" aria-label={t('common.close')} data-tip={t('common.close')} icon={<Xmark />} />
  </HoverTipLayer>
}

const renderItem = (item: HeaderMenuItem) => <ActionMenuItem key={item.id} data-header-menu-item
    disabled={item.disabled} checked={item.active} icon={item.icon} hint={item.hint} onClick={item.onSelect}>
    <span className="mew-action-menu-label">{item.label}</span>
  </ActionMenuItem>

function WorkspaceMenuSections({ items, account, notices, onViewNotifications, onOpenNotificationSettings }: Pick<HeaderMenuPopupProps, 'items' | 'account' | 'notices' | 'onViewNotifications' | 'onOpenNotificationSettings'>) {
  const { t } = useI18n()
  return <>
      <div className="mew-workspace-menu-section" data-workspace-zoom-section><WorkspaceZoom /></div>
      <div className="mew-workspace-menu-body">
        {(account || items.some(item => item.group === 'account')) && <div className="mew-workspace-menu-section" role="group" aria-label={t('menu.userAccount')}>
          <div className="mew-workspace-menu-heading">{t('menu.userAccount')}</div>
          {account && <AccountCard account={account} />}
          {items.filter(item => item.group === 'account').map(renderItem)}
        </div>}
        {notices !== undefined && <div className="mew-workspace-menu-section" role="group" aria-label={t('menu.notifications')}>
          <div className="mew-workspace-menu-heading"><span>{t('menu.notifications')}{notices.length > 0 && ` · ${notices.length}`}</span>
            <HoverTipLayer className="mew-workspace-menu-heading-actions">
              <ActionMenuItem data-workspace-row="view-all" onClick={onViewNotifications}>{t('menu.viewAll')}</ActionMenuItem>
              <ActionMenuItem data-workspace-row="clear-all" closeOnSelect={false} disabled={!notices.length} onClick={() => clearMewcatNotices()}>{t('mewcat.clear')}</ActionMenuItem>
              {onOpenNotificationSettings && <ActionMenuItem data-workspace-row="notification-settings" aria-label={t('menu.notificationSettings')} data-tip={t('menu.notificationSettings')} onClick={onOpenNotificationSettings} icon={<Settings width={13} height={13} aria-hidden="true" />} />}
            </HoverTipLayer>
          </div>
          {notices.length ? orderMenuNotices(notices).slice(0, 4).map(notice => <MenuNotice key={notice.id} notice={notice} />)
            : <p className="mew-workspace-menu-empty">{t('menu.noNotifications')}</p>}
        </div>}
        {(['tools', 'mew'] as const).map(group => {
          const actions = items.filter(item => (item.group ?? 'tools') === group)
          return actions.length > 0 && <div className="mew-workspace-menu-section" key={group} role="group" aria-label={group === 'mew' ? 'Mew' : t('menu.tools')}>
            <div className="mew-workspace-menu-heading">{group === 'mew' ? 'Mew' : t('menu.tools')}</div>{actions.map(renderItem)}
          </div>
        })}
      </div>
    </>
}

export function HeaderMenuPopup({ x, y, onClose, items, label, trigger, account, notices, onViewNotifications, onOpenNotificationSettings }: HeaderMenuPopupProps) {
  const grouped = !!account || notices !== undefined || items.some(item => item.group)

  return <ActionMenu variant="header" x={x} y={y} label={label} trigger={trigger} onClose={onClose}
    ref={element => { if (element && grouped) element.dataset.workspaceMenu = '' }}>
    {grouped ? <WorkspaceMenuSections items={items} account={account} notices={notices} onViewNotifications={onViewNotifications} onOpenNotificationSettings={onOpenNotificationSettings} /> : items.map(renderItem)}
  </ActionMenu>
}
