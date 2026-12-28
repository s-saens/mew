import { ACP_RUNTIMES, runtimeIdsInOrder } from '../utils/agent-runtime-options'
import { uiText } from '@mew/ui/i18n-core'
/**
 * 창에서 고를 수 있는 에이전트 런타임 — 서버의 RUNTIMES(server/agentRuntimes.ts)와 id가 같아야 한다.
 * 목록이 양쪽에 있는 것은 **브랜드 아이콘 때문**이다(서버는 spawn 명령만 안다). 판정은 언제나 서버가 한다.
 *
 * 실제 제품 SVG 렌더링은 agentRuntimeIcons.tsx 한 곳에 있다.
 */
import {
  AntigravityGlyph,
  ClaudeCodeGlyph,
  CodexGlyph,
  CursorGlyph,
  HermesAgentGlyph,
  KimiGlyph,
  OpenClawGlyph,
  OpenCodeGlyph,
  PrimeAgentGlyph,
} from './agentRuntimeIcons'
import { Terminal } from 'iconoir-react'

const glyphs = {
  claude: ClaudeCodeGlyph,
  antigravity: AntigravityGlyph,
  codex: CodexGlyph,
  hermes: HermesAgentGlyph,
  kimi: KimiGlyph,
  openclaw: OpenClawGlyph,
  opencode: OpenCodeGlyph,
  cursor: CursorGlyph,
  prime: PrimeAgentGlyph,
}

export const RUNTIMES = [
  { id: 'shell', get label() { return uiText('시스템 셸') }, surface: 'terminal' as const, Glyph: Terminal },
  { id: 'zellij', label: 'Zellij', surface: 'terminal' as const, Glyph: Terminal },
  { id: 'screen', label: 'GNU Screen', surface: 'terminal' as const, Glyph: Terminal },
  { id: 'hc', label: 'herdr-core (hc)', surface: 'terminal' as const, Glyph: Terminal },
  { id: 'tmux', get label() { return uiText("tmux 터미널") }, surface: 'terminal' as const, Glyph: Terminal },
  ...ACP_RUNTIMES.map(({ id, label }) => ({ id: String(id), label, surface: 'acp' as const, Glyph: glyphs[id] })),
]

/** 표시 순서와 무관한 기존 탭의 안전한 기본 런타임. */
export const DEFAULT_RUNTIME_ID = 'claude'
export const runtimeOf = (id: string) => RUNTIMES.find((runtime) => runtime.id === id)
  ?? RUNTIMES.find((runtime) => runtime.id === DEFAULT_RUNTIME_ID)!

export const isTerminalRuntime = (id: string | null | undefined): boolean =>
  id === 'shell' || id === 'tmux' || id === 'zellij' || id === 'screen' || id === 'hc'

/** Agent runtimes in the order of the new-session list. */
export const orderAgentRuntimes = (order: string[]) =>
  runtimeIdsInOrder(order).flatMap(id => RUNTIMES.filter(runtime => runtime.id === id && runtime.surface === 'acp'))
