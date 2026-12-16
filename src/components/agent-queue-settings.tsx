import { uiText } from '@mew/ui/i18n-core'
import type { AgentMessageSettings } from '../utils/agentFold'
import { runtimeOf } from './agentRuntimes'

/** 펼친 대기 메시지의 실행 설정 줄 — 런타임 아이콘 · 모델 · 사고 · 권한. */
export function AgentQueueSettings({ settings, runtime }: { settings?: Partial<AgentMessageSettings> | null; runtime: string }) {
  const { Glyph, label } = runtimeOf(settings?.runtime ?? runtime)
  const model = settings?.model ?? '—', thinking = settings?.thinking ?? '—', permission = settings?.permission ?? '—'
  return <span data-queue-settings className="flex min-w-0 items-center gap-1 text-[11px] leading-4 text-ink-muted break-words"
    aria-label={uiText("실행 설정: {p0} · {p1} · {p2} · {p3}", { p0: label, p1: model, p2: thinking, p3: permission })}>
    <span title={label} className="inline-flex shrink-0 [&>span]:size-3 [&>span]:text-[12px] [&_svg]:size-3"><Glyph /></span>
    <span className="min-w-0">{model} · {thinking} · {permission}</span>
  </span>
}
