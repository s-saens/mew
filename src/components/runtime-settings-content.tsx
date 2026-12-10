import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { HoverTipLayer } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'

export function RuntimeSettingsContent({ children }: { children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const inner = content.current!
    const frame = inner.parentElement!
    const measure = () => { frame.style.height = inner.getBoundingClientRect().height + 'px' }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(inner)
    return () => observer.disconnect()
  }, [])
  return <div className="runtime-settings-size">
    <div ref={content} className="runtime-settings-content">
      <HoverTipLayer className="flex min-h-0 flex-col">{children}</HoverTipLayer>
    </div>
  </div>
}

export function RuntimeSettingsSkeleton({ label = uiText('불러오는 중…') }: { label?: string }) {
  return <div role="status" className="space-y-3 py-4">
    <span className="sr-only">{label}</span>
    <div aria-hidden="true" className="h-3 w-1/3 rounded bg-surface-hover" />
    <div aria-hidden="true" className="space-y-2 rounded-lg border border-edge p-3">
      <div className="h-2.5 w-4/5 rounded bg-surface-hover" />
      <div className="h-2.5 w-3/5 rounded bg-surface-hover" />
    </div>
  </div>
}
