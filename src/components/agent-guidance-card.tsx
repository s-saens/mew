import type { ComponentType, ReactNode, SVGProps } from 'react'

/** Card heading for one guidance setting: its icon turns accent once the setting overrides the default. */
export function GuidanceCardTitle({ icon: Icon, label, active }: { icon: ComponentType<SVGProps<SVGSVGElement>>; label: string; active: boolean }) {
  return <span className="flex h-5 w-full min-w-0 items-center gap-1.5">
    <Icon width={16} height={16} className={`shrink-0 ${active ? 'text-accent' : 'text-ink-secondary'}`} aria-hidden />
    <span data-guidance-label className="min-w-0 truncate font-medium text-ink">{label}</span>
  </span>
}

export const guidanceCard = 'flex w-full min-w-0 flex-col gap-1.5 rounded-lg border border-edge bg-surface p-2 text-left text-xs hover:border-edge-bright'

export function GuidanceHint({ children }: { children: ReactNode }) {
  return <p className="mt-1.5 px-1 text-[11px] leading-4 text-ink-secondary">{children}</p>
}
