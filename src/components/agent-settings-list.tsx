import type { ComponentType, ReactNode, Ref, SVGProps } from 'react'
import { NavArrowRight, Search, Xmark } from 'iconoir-react'
import { selectedPillTab, unselectedPillTab } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'

/** Popup, tab, search and row parts shared by agent guidance, skills and MCP. They follow the agent conversation popup. */
type Icon = ComponentType<SVGProps<SVGSVGElement>>

export const popupBox = 'rounded-lg border border-edge bg-surface/75'
/** List beside the details when the popup is wide; one screen at a time when it is narrow. */
export const popupList = (showingDetail: boolean) => `min-h-0 min-w-0 flex-col gap-2 ${showingDetail ? 'hidden @2xl:flex @2xl:w-80 @2xl:shrink-0' : 'flex w-full'}`
/** Sits directly on the popup; a line separates it from a list beside it. */
export const popupDetail = 'flex min-h-0 min-w-0 flex-1 flex-col @2xl:border-l @2xl:border-edge'
export const settingsInput = 'min-h-8 min-w-0 rounded border border-edge-strong bg-surface-deep/75 px-2.5 text-xs text-ink placeholder:text-ink-secondary dark:bg-surface pointer-coarse:min-h-9'
export const settingsTextarea = 'w-full resize-y rounded border border-edge-strong bg-surface-deep/75 p-2 font-mono text-xs leading-relaxed text-ink focus:outline-2 focus:outline-accent dark:bg-surface'
export const roundButton = 'flex size-7 shrink-0 items-center justify-center rounded-full border border-edge/70 bg-surface-deep/90 text-ink-secondary hover:border-edge-bright/80 hover:bg-surface-raised/95 hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:opacity-40 pointer-coarse:size-8'

export function SettingsTabs<T extends string>({ label, value, options, disabled, onChange, className = '' }: {
  label: string
  value: T
  options: readonly { value: T; label: string; icon?: Icon; count?: number; disabled?: boolean }[]
  disabled?: boolean
  onChange: (value: T) => void
  className?: string
}) {
  return <div role="group" aria-label={label} className={`flex min-w-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] ${className}`}>
    {options.map(({ icon: TabIcon, ...option }) => <button key={option.value} type="button" aria-label={option.label} aria-pressed={value === option.value} disabled={disabled || option.disabled} onClick={() => onChange(option.value)}
      className={`flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:opacity-40 pointer-coarse:h-8 ${value === option.value ? selectedPillTab : unselectedPillTab}`}>
      {TabIcon && <TabIcon width={14} height={14} className="shrink-0" aria-hidden />}
      {option.label}
      {option.count !== undefined && <span className="text-[11px] text-ink-muted tabular-nums">{option.count}</span>}
    </button>)}
  </div>
}

export function SettingsSearch({ inputRef, label, placeholder = label, value, onChange }: { inputRef: Ref<HTMLInputElement>; label: string; placeholder?: string; value: string; onChange: (value: string) => void }) {
  return <div className="flex h-9 min-w-0 flex-1 items-center rounded-full bg-ink/5 px-0.5 text-xs">
    <span className={`flex size-8 shrink-0 items-center justify-center ${value ? 'text-accent' : 'text-ink-secondary'}`}><Search width={16} height={16} aria-hidden /></span>
    <input ref={inputRef} value={value} aria-label={label} placeholder={placeholder} onChange={event => onChange(event.target.value)} className="h-full min-w-0 flex-1 bg-transparent pr-2 text-ink placeholder:text-ink-secondary" />
    {value && <button type="button" aria-label={uiText('검색 지우기')} onClick={() => onChange('')} className="flex size-8 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:bg-accent/10 hover:text-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"><Xmark width={16} height={16} aria-hidden /></button>}
  </div>
}

/** Group heading above its rows. Passing `toggle` makes the heading collapse them. */
export function SettingsGroup({ label, icon: GroupIcon, meta, toggle, actions, role = 'group', children }: {
  label: string
  icon?: Icon
  meta?: ReactNode
  toggle?: { expanded: boolean; label: string; controls: string; onToggle: () => void }
  actions?: ReactNode
  role?: 'group' | 'region'
  children: ReactNode
}) {
  const heading = <>
    {toggle && <NavArrowRight width={12} height={12} aria-hidden className={`shrink-0 text-ink-muted transition-transform duration-200 motion-reduce:transition-none ${toggle.expanded ? 'rotate-90' : ''}`} />}
    {GroupIcon && <GroupIcon width={14} height={14} className="shrink-0 text-ink-secondary" aria-hidden />}
    <span className="min-w-0 truncate">{label}</span>
    {meta !== undefined && <span className="shrink-0 text-[11px] font-normal text-ink-secondary tabular-nums">{meta}</span>}
  </>
  return <section role={role} aria-label={label} className="flex min-w-0 flex-col gap-1">
    <div className="flex min-h-7 items-center justify-between gap-1 pr-1.5">
      <h3 className="flex min-w-0 text-xs font-semibold text-ink">{toggle
        ? <button type="button" aria-label={toggle.label} aria-expanded={toggle.expanded} aria-controls={toggle.controls} onClick={toggle.onToggle}
          className="flex min-h-7 min-w-0 items-center gap-1.5 rounded px-1 text-left hover:bg-ink/10 focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-h-8">{heading}</button>
        : <span className="flex min-w-0 items-center gap-1.5 px-1">{heading}</span>}</h3>
      {actions && <span className="flex shrink-0 items-center">{actions}</span>}
    </div>
    <div id={toggle?.controls} hidden={toggle && !toggle.expanded}>{children}</div>
  </section>
}

export function SettingsList({ children }: { children: ReactNode }) {
  return <ul className="flex shrink-0 flex-col gap-0.5 text-xs">{children}</ul>
}

/** Row opened by pressing anywhere on it, with separate controls at its end. */
export function SettingsRow({ icon: RowIcon, title, label = title, selected, dimmed, onOpen, children, end }: {
  icon: Icon
  title: string
  label?: string
  selected?: boolean
  dimmed?: boolean
  onOpen?: () => void
  children?: ReactNode
  end?: ReactNode
}) {
  const content = <>
    <RowIcon width={16} height={16} className={`shrink-0 ${dimmed ? 'text-ink-muted' : 'text-ink-secondary'}`} aria-hidden />
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span title={title} className={`truncate font-medium ${dimmed ? 'text-ink-secondary' : 'text-ink'}`}>{title}</span>
      {children}
    </span>
  </>
  const layout = 'flex min-w-0 flex-1 items-center gap-2.5 text-left'
  return <li className={`relative flex min-h-9 items-center gap-2 rounded-lg px-2.5 py-2 ${selected ? 'bg-ink/10' : onOpen ? 'hover:bg-ink/10' : ''}`}>
    {onOpen ? <button type="button" aria-label={label} aria-pressed={selected} onClick={onOpen}
      className={`${layout} outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent`}>{content}</button> : <div className={layout}>{content}</div>}
    {end && <span className="pointer-events-none relative flex shrink-0 items-center gap-1 text-[11px] text-ink-secondary">{end}</span>}
  </li>
}

export function SettingsHint({ children }: { children: ReactNode }) {
  return <p className="px-1 pt-1 text-[11px] leading-4 text-ink-secondary">{children}</p>
}

export function SettingsSwitch({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: () => void }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={onChange}
    className="pointer-events-auto flex h-7 shrink-0 items-center rounded px-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:opacity-40 pointer-coarse:h-9">
    <span aria-hidden className={`flex h-4 w-7 items-center rounded-full px-0.5 ${checked ? 'justify-end bg-accent' : 'justify-start bg-edge-strong'}`}><span className="h-3 w-3 rounded-full bg-surface" /></span>
  </button>
}
