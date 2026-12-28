import { HoverTipLayer, SelectField } from '@mew/ui'
import { ArrowLeft, ArrowRight, Undo } from 'iconoir-react'
import { useI18n } from '../i18n'
import { resetDockPreferences, setDockOrder, setDockPanelVisible, setDockPosition, useDockPreferences } from '../hooks/use-dock-preferences'
import { DOCK_POSITIONS, MOBILE_DOCK_ORDER, moveDockPanel, visibleDockPanels, type DockPosition, type MobileDockPanel } from '../utils/mobile-dock'
import { dockIcons, useDockLabel } from './dock-items'

const defaultAvailable = MOBILE_DOCK_ORDER
const actionClass = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-25 disabled:hover:bg-transparent'

export function DockSettingsPanel({ available = defaultAvailable, portalContainer }: { available?: readonly MobileDockPanel[]; portalContainer?: HTMLElement | null }) {
  const { t } = useI18n()
  const labelFor = useDockLabel()
  const { order, hidden, positions } = useDockPreferences()
  const items = order.filter(id => available.includes(id))
  const visible = visibleDockPanels(order, available, hidden)
  const customized = hidden.length > 0 || order.some((id, index) => id !== MOBILE_DOCK_ORDER[index]) || positions.desktop !== 'left' || positions.mobile !== 'bottom'
  const positionOptions = DOCK_POSITIONS.map(value => ({ value, label: t(`dock.position.${value}`) }))
  return <div data-dock-settings><HoverTipLayer className="flex flex-col gap-3" portalTarget={portalContainer}>
    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
      {(['desktop', 'mobile'] as const).map(device => <div key={device} className="contents">
        <label htmlFor={`dock-position-${device}`} className="text-sm text-ink">{t(`dock.${device}Position`)}</label>
        <SelectField id={`dock-position-${device}`} label={t(`dock.${device}Position`)} value={positions[device]} options={positionOptions} portalContainer={portalContainer} onChange={value => setDockPosition(device, value as DockPosition)} />
      </div>)}
    </div>
    <div className="border-t border-edge pt-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-ink">{t('dock.preview')}</h3>
        <button type="button" className={actionClass} disabled={!customized} aria-label={t('common.reset')} data-tip={t('common.reset')} onClick={resetDockPreferences}><Undo width={18} height={18} aria-hidden="true" /></button>
      </div>
      <div className="flex min-h-16 items-center justify-center rounded-lg bg-surface-raised px-2 py-3">
        {visible.length ? <div className="flex flex-wrap justify-center gap-1" aria-label={t('dock.preview')}>
          {visible.map(id => { const Icon = dockIcons[id]; return <span key={id} data-dock-preview={id} data-tip={labelFor(id)} className="flex h-10 w-10 items-center justify-center rounded-md bg-surface text-ink"><Icon width={22} height={22} strokeWidth={1.7} aria-hidden="true" /><span className="sr-only">{labelFor(id)}</span></span> })}
        </div> : <p className="text-sm text-ink-secondary" role="status">{t('dock.empty')}</p>}
      </div>
    </div>
    <div className="border-t border-edge pt-3">
      <h3 className="mb-2 text-xs font-semibold text-ink">{t('dock.items')}</h3>
      <div className="divide-y divide-edge">
        {items.map((id, index) => {
          const Icon = dockIcons[id], label = labelFor(id), enabled = !hidden.includes(id)
          return <div key={id} data-dock-setting={id} className="flex min-h-13 items-center gap-1 py-1">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md py-2 pr-2 has-focus-visible:outline-2 has-focus-visible:outline-accent">
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md ${enabled ? 'bg-accent/10 text-accent' : 'bg-surface-raised text-ink-muted'}`}><Icon width={20} height={20} strokeWidth={1.7} aria-hidden="true" /></span>
              <span className={`min-w-0 flex-1 text-sm ${enabled ? 'text-ink' : 'text-ink-secondary'}`}>{label}</span>
              <input type="checkbox" role="switch" aria-label={label} checked={enabled} onChange={event => setDockPanelVisible(id, event.target.checked)} className="dock-setting-switch shrink-0" />
            </label>
            <button type="button" className={actionClass} disabled={index === 0} aria-label={t('dock.moveLeft', { name: label })} data-tip={t('dock.moveLeft', { name: label })} onClick={() => setDockOrder(moveDockPanel(order, id, items[index - 1]))}><ArrowLeft width={16} height={16} aria-hidden="true" /></button>
            <button type="button" className={actionClass} disabled={index === items.length - 1} aria-label={t('dock.moveRight', { name: label })} data-tip={t('dock.moveRight', { name: label })} onClick={() => setDockOrder(moveDockPanel(order, id, items[index + 1]))}><ArrowRight width={16} height={16} aria-hidden="true" /></button>
          </div>
        })}
      </div>
    </div>
  </HoverTipLayer></div>
}
