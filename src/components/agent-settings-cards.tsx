import type { ComponentType, ReactNode, SVGProps } from 'react'
import { NavArrowRight } from 'iconoir-react'

/** Card, group and tab parts shared by agent guidance, skills and MCP. They follow the agent session grid. */
type Icon = ComponentType<SVGProps<SVGSVGElement>>

export function SettingsTabs<T extends string>({ label, value, options, disabled, onChange, className = '' }: {
  label: string
  value: T
  options: readonly { value: T; label: string; icon?: Icon; count?: number; disabled?: boolean }[]
  disabled?: boolean
  onChange: (value: T) => void
  className?: string
}) {
  return <div role="group" aria-label={label} className={`flex min-w-0 gap-0.5 rounded-lg border border-edge bg-surface p-0.5 ${className}`}>
    {options.map(({ icon: TabIcon, ...option }) => <button key={option.value} type="button" aria-label={option.label} aria-pressed={value === option.value} disabled={disabled || option.disabled} onClick={() => onChange(option.value)}
      className={`flex min-h-7 min-w-0 flex-auto items-center justify-center gap-1.5 rounded-md px-2 text-xs whitespace-nowrap focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 pointer-coarse:min-h-8 ${value === option.value ? 'bg-surface-raised font-medium text-ink' : 'text-ink-secondary hover:bg-surface-raised hover:text-ink'}`}>
      {TabIcon && <TabIcon width={14} height={14} className="shrink-0" aria-hidden />}
      <span className="truncate">{option.label}</span>
      {option.count !== undefined && <span className="shrink-0 text-[11px] text-ink-secondary tabular-nums">{option.count}</span>}
    </button>)}
  </div>
}

/** Group heading with a trailing rule. Passing `toggle` makes the heading collapse its cards. */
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
    {GroupIcon && <GroupIcon width={14} height={14} className="shrink-0" aria-hidden />}
    <span className="min-w-0 truncate">{label}</span>
    {meta !== undefined && <span className="shrink-0 text-[11px] font-normal text-ink-secondary tabular-nums">{meta}</span>}
  </>
  return <section role={role} aria-label={label} className="flex min-w-0 flex-col gap-1.5">
    <div className="flex min-h-6 items-center gap-1">
      <h3 className="flex min-w-0 text-xs font-semibold text-ink">{toggle
        ? <button type="button" aria-label={toggle.label} aria-expanded={toggle.expanded} aria-controls={toggle.controls} onClick={toggle.onToggle}
          className="flex min-h-6 min-w-0 items-center gap-1.5 rounded px-1 text-left hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-h-8">{heading}</button>
        : <span className="flex min-w-0 items-center gap-1.5 px-1">{heading}</span>}</h3>
      <span className="h-px min-w-2 flex-1 bg-edge" aria-hidden="true" />
      {actions}
    </div>
    <div id={toggle?.controls} hidden={toggle && !toggle.expanded}>{children}</div>
  </section>
}

export function SettingsCardGrid({ rows = 'auto-rows-fr', children }: { rows?: string; children: ReactNode }) {
  return <ul className={`grid grid-cols-2 gap-2 md:grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] ${rows}`}>{children}</ul>
}

/** Card opened by pressing anywhere on it, with separate controls in the footer. */
export function SettingsCard({ icon: CardIcon, iconClassName, title, label = title, selected, dimmed, onOpen, children, footer }: {
  icon: Icon
  iconClassName: string
  title: string
  label?: string
  selected: boolean
  dimmed?: boolean
  onOpen: () => void
  children?: ReactNode
  footer: ReactNode
}) {
  return <li className={`relative flex min-w-0 flex-col justify-between gap-1.5 rounded-lg border bg-surface p-2 text-xs ${selected ? 'border-accent/40' : 'border-edge hover:border-edge-bright'}`}>
    <button type="button" aria-label={label} aria-pressed={selected} onClick={onOpen}
      className="flex min-w-0 flex-col gap-1 text-left outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:outline-2 focus-visible:after:outline-accent">
      <span className="flex h-5 w-full min-w-0 items-center gap-1.5">
        <CardIcon width={16} height={16} className={`shrink-0 ${iconClassName}`} aria-hidden />
        <span title={title} className={`min-w-0 truncate font-medium ${dimmed ? 'text-ink-secondary' : 'text-ink'}`}>{title}</span>
      </span>
      {children}
    </button>
    <div className="pointer-events-none relative flex min-h-6 items-center justify-between gap-1">{footer}</div>
  </li>
}

export function SettingsChip({ children }: { children: ReactNode }) {
  return <span className="min-w-0 truncate rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary">{children}</span>
}

export function SettingsSwitch({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: () => void }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={onChange}
    className="pointer-events-auto flex h-7 shrink-0 items-center rounded px-1 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 pointer-coarse:h-9">
    <span aria-hidden className={`flex h-4 w-7 items-center rounded-full px-0.5 ${checked ? 'justify-end bg-accent' : 'justify-start bg-edge-strong'}`}><span className="h-3 w-3 rounded-full bg-surface" /></span>
  </button>
}
