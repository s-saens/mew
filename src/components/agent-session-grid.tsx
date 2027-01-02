import { useLongPress } from '../hooks/useLongPress'
import { landingLabel } from './landing-status'
import { workspaceZoomRatio } from '../utils/workspace-zoom'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { ArrowUpRight, ChatBubbleEmpty, ChatBubbleEmptySolid, GitBranch, Group, List, NavArrowRight, Plus, ViewGrid, Xmark } from 'iconoir-react'
import { HoverTipLayer, reorderLayoutRect, useDragReorder, useReorderAnimation, type DragItemProps } from '@mew/ui'
import { scopedBrowserStorage } from '@mew/ui/browser-storage-scope'
import { writeBrowserStorage } from '@mew/ui/browser-storage'
import { uiText } from '@mew/ui/i18n-core'
import { useI18n } from '../i18n'
import type { Item } from '../utils/agentFold'
import type { AgentTab } from '../utils/agentTabs'
import type { AgentCardSnapshot } from '../../shared/agent-tabs'
import type { AgentTeamConfig, AgentTeamRun } from '../../shared/agent-teams'
import type { WorktreeSlotStatus } from '../../shared/worktree-pool'
import { AgentTeamGlyph } from './agent-team-icons'
import type { SessionItems, SessionStore } from '../utils/agent-session-items'
import type { WaitingMessage } from '../utils/agent-waiting-messages'
import { summarizeWorkDetails } from '../utils/agent-tool-format'
import { setAgentGridLayout, useAgentGridLayout, type AgentGridLayout } from '../utils/agent-grid-layout'
import { landingRepairBranch } from '../../shared/landing-repair'
import { landingRepairStatus } from './landing-repair-status'
import { lastExchange, questionText } from '../utils/agent-tab-summary'
import { hasAgentInputDraft, subscribeAgentInputDrafts, type AgentInputDraftScope } from '../utils/agentInputDrafts'
import { isCutName, messageName, messageWords } from '../utils/agent-history-display'
import { BUBBLE_LABEL, turnState, type BubbleState } from './agent-bubble-state'
import { AgentMessageTags } from './agent-message-tags'
import { AgentSessionWaiting } from './agent-session-waiting'
import { DEFAULT_RUNTIME_ID, RUNTIMES, runtimeOf } from './agentRuntimes'

/** 세션 칸이 그리는 살아 있는 값 — 대화가 아니라 상태라 localStorage에 남기지 않는다 */
export type AgentTabInfo = { busy: boolean; awaitingApproval: boolean; sessionId: string; backgroundTasks: number; pendingRuntime?: string
  connected?: boolean
  card?: AgentCardSnapshot
  model?: string
  usage?: import('../utils/agentFold').Usage | null
}

const NO_ITEMS: Item[] = []
const MAX_TITLE = 60
/** 칸에는 몇 줄만 보인다 — 긴 답변 전체를 매 프레임 다듬지 않는다. 서버가 보내는 미리보기 한도와 같다. */
const PREVIEW_CHARS = 1000
const cleanText = (text: string) => text.slice(0, PREVIEW_CHARS).replace(/[`*#>|]+/g, ' ').replace(/\s+/g, ' ')
const plainText = (text: string) => cleanText(text).trim()

/** 대화에서 뽑은 이름 — 첫 질문 한 줄 */
// eslint-disable-next-line react-refresh/only-export-components
export function labelOf(items: readonly Item[]): string {
  const first = items.find((item) => item.kind === 'user')
  return first?.kind === 'user' ? messageName(questionText(first)) : ''
}

/** Manual name, then the agent's title, then the first question, then the runtime (or team name). */
function taggedTitle(tab: AgentTab, items: readonly Item[], team?: AgentTeamConfig): string {
  if (tab.teamId) {
    return (tab.renamed && tab.label) || tab.title || tab.label || team?.name || uiText('에이전트 팀')
  }
  const own = RUNTIMES.some(runtime => runtime.label === tab.label) ? '' : tab.label
  return (tab.renamed && own) || tab.title || (isCutName(own) ? labelOf(items) : '') || own || labelOf(items) || runtimeOf(tab.runtime ?? DEFAULT_RUNTIME_ID).label
}

/** Session title as plain text. */
// eslint-disable-next-line react-refresh/only-export-components
export function sessionTitle(tab: AgentTab, items: readonly Item[] = NO_ITEMS, team?: AgentTeamConfig): string {
  return messageWords(taggedTitle(tab, items, team)) || uiText("(파일)")
}

/** Live conversation once the session was opened here, otherwise its saved preview. */
function useSessionItems(id: string, store: SessionItems, saved: Item[] | null): Item[] {
  return useSyncExternalStore(store.subscribe, () => store.get(id)) ?? saved ?? NO_ITEMS
}

type SessionSource = {
  tab: AgentTab
  team?: AgentTeamConfig
  store: SessionItems
  /** Turns read from the account transcript for sessions this view has not opened. */
  saved: Item[] | null
  onRename: (id: string, title: string) => void
}

/** Session name that turns into a text field on double-click. An empty name returns naming to the agent. */
function AgentSessionTitle({ tab, team, store, saved, onRename, onOpen, className = '' }: SessionSource & { onOpen?: () => void; className?: string }) {
  const items = useSessionItems(tab.id, store, saved)
  const title = sessionTitle(tab, items, team)
  const [draft, setDraft] = useState<string | null>(null)
  const { pressProps } = useLongPress(() => setDraft(title))
  const finish = (save: boolean) => {
    if (draft === null) return
    setDraft(null)
    if (save && draft.trim() !== title) onRename(tab.id, draft)
  }
  if (draft === null) return <button type="button" data-agent-session-title {...(onOpen ? pressProps : {})}
    data-tip={onOpen ? uiText("{p0} 대화 열기", { p0: title }) : uiText("더블클릭해서 제목 수정")}
    onClick={onOpen} onDoubleClick={onOpen ? undefined : () => setDraft(title)}
    className={`min-w-0 truncate rounded text-left hover:underline focus-visible:outline-2 focus-visible:outline-accent ${className}`}><AgentMessageTags text={taggedTitle(tab, items, team)} /></button>
  return <input autoFocus data-agent-session-title-input value={draft} maxLength={MAX_TITLE} aria-label={uiText("세션 제목")}
    onFocus={event => event.currentTarget.select()}
    onChange={event => setDraft(event.target.value)}
    onBlur={() => finish(true)}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.nativeEvent.isComposing) return
      if (event.key === 'Enter') { event.preventDefault(); finish(true) }
      if (event.key === 'Escape') { event.preventDefault(); finish(false) }
    }}
    className={`min-w-0 flex-1 rounded bg-surface-deep px-1 text-ink outline-none select-text ${className}`} />
}

/** Runtime or Agent Team icon that also carries the session's state. */
function AgentSessionIcon({ tab, team, info, state }: { tab: AgentTab; team?: AgentTeamConfig; info?: AgentTabInfo; state: BubbleState | null }) {
  const color = state === 'awaitingApproval' ? 'text-orange-500' : state === 'running' ? 'agent-tab-working text-accent' : state === 'failed' ? 'text-danger' : tab.teamId ? 'text-accent' : 'text-ink-secondary'
  if (tab.teamId) {
    const label = state && state !== 'done' ? BUBBLE_LABEL[state] : (team?.name ?? uiText('에이전트 팀'))
    return <span data-agent-session-team={tab.teamId} data-agent-session-state={state ?? undefined} role="img" aria-label={label} title={label}
      className={`flex h-4 w-4 shrink-0 items-center justify-center ${color}`}>
      <AgentTeamGlyph icon={team?.icon ?? tab.teamIcon} size={15} />
    </span>
  }
  const runtime = runtimeOf(info?.pendingRuntime ?? tab.runtime ?? DEFAULT_RUNTIME_ID)
  const label = state && state !== 'done' ? BUBBLE_LABEL[state] : runtime.label
  return <span data-agent-session-runtime={runtime.id} data-agent-session-state={state ?? undefined} role="img" aria-label={label} title={label}
    className={`flex h-4 w-4 shrink-0 items-center justify-center ${color}`}><runtime.Glyph /></span>
}

function sessionState(items: readonly Item[], info?: AgentTabInfo): BubbleState | null {
  if (info?.awaitingApproval) return 'awaitingApproval'
  if (info?.busy) return 'running'
  if (info?.card) return info.card.outcome
  const { turn } = lastExchange(items)
  return turn ? turnState(turn, false) : null
}

// eslint-disable-next-line react-refresh/only-export-components
const likelyConflicts = (slot: WorktreeSlotStatus) => [...new Set(slot.overlappingSlots.flatMap(item => item.conflicts ?? []))]

export function slotNotice(slot: WorktreeSlotStatus): string {
  if (slot.landing) return landingLabel(slot.landing)
  if (slot.blocked?.reason === 'main_changes') return uiText('main에서 같은 부분을 수정 중입니다. 커밋하면 자동으로 합칩니다')
  if (slot.blocked?.reason === 'conflict') return uiText('main과 충돌해 확인이 필요합니다')
  const conflicts = likelyConflicts(slot)
  if (conflicts.length > 0) return uiText('다른 작업과 같은 부분을 수정 중입니다: {p0}', { p0: conflicts.join(', ') })
  return uiText('아직 main에 합치지 않은 작업')
}

/** Finished work lands on main by itself, so this appears only for work that could not, or that lost its session. */
export function WorktreeSlotBadge({ slotId, slot, orphan = false, onClick }: {
  slotId: string
  slot?: WorktreeSlotStatus
  orphan?: boolean
  onClick?: () => void
}) {
  // A server started before automatic landing does not send `autoLand`. Its slots still need the button.
  if (!slot) return null
  const settled = !slot.landing && !orphan && (!slot.blocked || slot.blocked.reason === 'main_busy')
  const conflicting = settled && likelyConflicts(slot).length > 0
  if (settled && slot.autoLand && !conflicting) return null
  const label = slotNotice(slot)
  return (
    <button
      type="button"
      data-worktree-slot-badge={slotId}
      data-worktree-landing={slot.landing?.phase}
      data-worktree-blocked={slot.blocked?.reason}
      data-worktree-conflicting={conflicting || undefined}
      aria-label={label}
      data-tip={label}
      onClick={event => { event.stopPropagation(); onClick?.() }}
      className={`pointer-events-auto inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[10px] font-medium focus-visible:outline-2 focus-visible:outline-accent ${slot.landing && slot.landing.phase !== 'attention'
        ? 'bg-surface-raised text-ink-secondary hover:bg-surface-hover'
        : 'bg-amber-500/15 text-amber-700 dark:text-amber-500 hover:bg-amber-500/25'}`}
    >
      <GitBranch width={11} height={11} aria-hidden="true" />
      <span>{slot.landing ? label : conflicting ? uiText('충돌 가능') : uiText('합치기 대기')}</span>
      {slot.changedFiles.length > 0 && <span className="tabular-nums">{slot.changedFiles.length}</span>}
    </button>
  )
}

/** Icon and name at the start of an open session's toolbar. */
export function AgentSessionHeading({ info, worktreeSlot, onOpenWorktreeSlot, ...source }: SessionSource & {
  info?: AgentTabInfo
  worktreeSlot?: WorktreeSlotStatus
  onOpenWorktreeSlot?: () => void
}) {
  const items = useSessionItems(source.tab.id, source.store, source.saved)
  return <div className="flex min-w-0 items-center gap-1.5 text-xs">
    <AgentSessionIcon tab={source.tab} team={source.team} info={info} state={sessionState(items, info)} />
    <AgentSessionTitle {...source} className="font-medium text-ink" />
    {source.tab.worktreeSlot && <WorktreeSlotBadge slotId={source.tab.worktreeSlot} slot={worktreeSlot} onClick={onOpenWorktreeSlot} />}
  </div>
}

/** Switches the session overview between grid cards and compact single-line list rows. */
export function AgentGridLayoutToggle() {
  useI18n()
  const layout = useAgentGridLayout()
  return <div role="group" data-agent-grid-layout-toggle aria-label={uiText('보기 방식')}
    className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-surface p-0.5 not-dark:bg-ink/8">
    {([
      ['grid', uiText('그리드 뷰'), ViewGrid],
      ['list', uiText('리스트 뷰'), List],
    ] as const).map(([mode, label, Icon]) => {
      const active = layout === mode
      return <button key={mode} type="button" data-agent-grid-layout={mode} aria-pressed={active} aria-label={label} data-tip={label}
        onClick={() => setAgentGridLayout(mode)}
        className={`flex h-6 w-6 items-center justify-center rounded focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent pointer-coarse:h-7 pointer-coarse:w-7 ${active
          ? 'bg-surface-raised text-ink shadow-sm not-dark:bg-surface-deep/90'
          : 'text-ink-secondary hover:bg-surface-raised/50 hover:text-ink not-dark:hover:bg-surface-deep/40'}`}>
        <Icon width={14} height={14} aria-hidden="true" />
      </button>
    })}
  </div>
}

/** Speech bubble whose tail points at its speaker's top corner. */
function Bubble({ speaker, children }: { speaker: 'user' | 'agent'; children: ReactNode }) {
  return <p data-agent-session-bubble={speaker} className={`relative w-fit max-w-full rounded-lg px-2 py-1 leading-[18px] text-ink before:absolute before:top-0 before:size-1.5 before:bg-inherit ${speaker === 'user'
    ? 'ml-auto rounded-tr-none bg-surface-hover before:left-full before:[clip-path:polygon(0_0,100%_0,0_100%)]'
    : 'rounded-tl-none bg-surface-raised before:right-full before:[clip-path:polygon(0_0,100%_0,100%_100%)]'}`}>
    <span className="block truncate">{children}</span>
  </p>
}

const COLLAPSED_PROJECTS_KEY = 'mew:agent-grid-collapsed-projects'

function loadCollapsedProjects(): Set<string> {
  try {
    const raw: unknown = JSON.parse(scopedBrowserStorage().getItem(COLLAPSED_PROJECTS_KEY) ?? 'null')
    return new Set(Array.isArray(raw) ? raw.filter((value): value is string => typeof value === 'string') : [])
  } catch {
    return new Set()
  }
}

function saveCollapsedProjects(collapsed: Set<string>) {
  try {
    if (collapsed.size) writeBrowserStorage(COLLAPSED_PROJECTS_KEY, JSON.stringify([...collapsed]))
    else scopedBrowserStorage().removeItem(COLLAPSED_PROJECTS_KEY)
  } catch { /* Keep the state in memory when storage is unavailable. */ }
}

const PROJECT_ORDER_KEY = 'mew:agent-grid-project-order'

function loadProjectOrder(): string[] {
  try {
    const raw: unknown = JSON.parse(scopedBrowserStorage().getItem(PROJECT_ORDER_KEY) ?? 'null')
    return Array.isArray(raw) ? raw.filter((value): value is string => typeof value === 'string') : []
  } catch {
    return []
  }
}

/** The current open project always leads; other projects follow the saved order and unsaved ones trail. */
function orderSections(sections: AgentGridSection[], order: string[]): AgentGridSection[] {
  const rank = (section: AgentGridSection) => {
    if (section.main) return -1
    const index = order.indexOf(section.workspacePath)
    return index >= 0 ? index : order.length
  }
  return [...sections].sort((a, b) => rank(a) - rank(b))
}

/** Keeps a collapsing body mounted until its height animation finishes. */
function useCollapse(collapsed: boolean) {
  const [kept, setKept] = useState(!collapsed)
  if (!collapsed && !kept) setKept(true)
  const ref = useRef<HTMLDivElement | null>(null)
  const previous = useRef(collapsed)
  useLayoutEffect(() => {
    if (previous.current === collapsed) return
    previous.current = collapsed
    const element = ref.current
    if (!element?.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (collapsed) setKept(false)
      return
    }
    // Clip only while animating so card glows stay visible at rest.
    const frames = [{ height: '0px', opacity: 0, overflow: 'hidden' }, { height: `${element.offsetHeight}px`, opacity: 1, overflow: 'hidden' }]
    const animation = element.animate(collapsed ? frames.reverse() : frames, { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: collapsed ? 'forwards' : 'none' })
    if (collapsed) animation.onfinish = () => setKept(false)
    return () => animation.cancel()
  }, [collapsed])
  return { ref, mounted: !collapsed || kept }
}

// eslint-disable-next-line react-refresh/only-export-components
export function projectSectionLabel(projectPath: string | null): string {
  if (!projectPath) return 'Project'
  return projectPath.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) || projectPath
}

export type AgentGridSection = {
  workspacePath: string
  label: string
  main: boolean
  tabs: AgentTab[]
  infos: Record<string, AgentTabInfo>
  worktreeSlots?: Record<string, WorktreeSlotStatus>
  /** Slots holding work whose session was closed. */
  orphanSlots?: WorktreeSlotStatus[]
  onOpenSlot?: (slotId: string) => void
  store: SessionItems
  draftScope?: AgentInputDraftScope
  queues: SessionStore<WaitingMessage[] | null>
  savedItems: (tab: AgentTab) => Item[] | null
  adding?: boolean
  addingTeam?: boolean
  teamsById?: Record<string, AgentTeamConfig>
  teamRuns?: AgentTeamRun[]
  openTeamRunId?: string | null
  onOpen: (id: string) => void
  onCompose: (id: string) => void
  onClose: (id: string) => void
  onRename: (id: string, title: string) => void
  onReorder: (from: number, to: number) => void
  onAdd: () => void
  onAddTeam?: () => void
  onOpenTeamRun?: (runId: string) => void
  onDeleteTeamRun?: (runId: string) => void
  onOpenWorktreeSlot?: (tab: AgentTab) => void
  onOpenProject?: () => void
  commandMenu?: ReactNode
}

const LONG_PRESS_MS = 350
const TOUCH_SLOP_PX = 8
const MOUSE_SLOP_PX = 4
const CLICK_SUPPRESS_MS = 500
const EDGE_PX = 44
const EDGE_SCROLL_MIN_PX = 3
const EDGE_SCROLL_MAX_PX = 18

function blockGridTouchScroll(event: TouchEvent) {
  event.preventDefault()
}

function findVerticalScroller(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (node.scrollHeight <= node.clientHeight) continue
    const overflow = getComputedStyle(node).overflowY
    if (overflow === 'auto' || overflow === 'scroll') return node
  }
  return null
}

function edgeScrollSpeed(depth: number): number {
  const ratio = Math.min(depth, EDGE_PX) / EDGE_PX
  return EDGE_SCROLL_MIN_PX + (EDGE_SCROLL_MAX_PX - EDGE_SCROLL_MIN_PX) * ratio
}

/** Visual-only clone kept outside the grid scroller so dragging never clips or fights layout animations. */
function createCardDragPreview(source: HTMLElement, startX: number, startY: number) {
  const zoom = workspaceZoomRatio()
  const box = source.getBoundingClientRect()
  const preview = source.cloneNode(true) as HTMLElement
  const number = preview.querySelector('[data-agent-session-number]')
  for (const element of [preview, ...preview.querySelectorAll('*')]) {
    for (const attribute of [
      'id', 'title', 'data-tip', 'role', 'tabindex', 'aria-selected', 'aria-current',
      'data-agent-session-card', 'data-agent-session-workspace', 'data-agent-session-open', 'data-agent-session-number',
    ]) element.removeAttribute(attribute)
  }
  const style = getComputedStyle(source)
  preview.setAttribute('aria-hidden', 'true')
  preview.inert = true
  preview.dataset.agentSessionDragPreview = ''
  Object.assign(preview.style, {
    position: 'fixed', left: '0', top: '0',
    width: `${box.width / zoom}px`, height: `${box.height / zoom}px`,
    minWidth: '0', maxWidth: 'none', margin: '0', boxSizing: 'border-box',
    pointerEvents: 'none', zIndex: '1100', opacity: '0.96',
    font: style.font, color: style.color,
    background: !style.backgroundColor || style.backgroundColor === 'transparent' || style.backgroundColor === 'rgba(0, 0, 0, 0)'
      ? 'var(--color-surface-raised)'
      : style.backgroundColor,
    borderRadius: style.borderRadius || '8px',
    boxShadow: '0 10px 28px rgb(0 0 0 / 28%)',
    transition: 'none', animation: 'none', cursor: 'grabbing',
    listStyle: 'none',
  })
  document.body.append(preview)
  const move = (x: number, y: number) => {
    preview.style.transform = `translate3d(${(box.left + x - startX) / zoom}px, ${(box.top + y - startY) / zoom}px, 0)`
  }
  move(startX, startY)
  const setNumber = (value: string | null | undefined) => { if (number && value) number.textContent = value }
  return { move, setNumber, remove: () => preview.remove() }
}

type GridDragState = {
  pointerId: number
  id: string
  startX: number
  startY: number
  isTouch: boolean
  el: HTMLElement
  scroller: HTMLElement | null
  order: string[]
  phase: 'pending' | 'armed' | 'active'
}

/** Live-reordering drag hook for uniform session cards, mirroring tab-bar preview motion. */
function useSessionGridDrag(tabs: AgentTab[], onMove: (from: number, to: number) => void) {
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [draftIds, setDraftIds] = useState<string[] | null>(null)
  const cellsRef = useRef(new Map<string, HTMLElement>())
  const captureReorder = useReorderAnimation(() => cellsRef.current.values())
  const stateRef = useRef<GridDragState | null>(null)
  const previewRef = useRef<ReturnType<typeof createCardDragPreview> | null>(null)
  const longPressTimer = useRef<number | null>(null)
  const autoScrollRaf = useRef<number | null>(null)
  const pointerRef = useRef({ x: 0, y: 0 })
  const clickSuppressedAt = useRef(0)
  const tabsRef = useRef(tabs)
  const onMoveRef = useRef(onMove)
  useLayoutEffect(() => {
    tabsRef.current = tabs
    onMoveRef.current = onMove
  })

  function stopAutoScroll() {
    if (autoScrollRaf.current !== null) {
      cancelAnimationFrame(autoScrollRaf.current)
      autoScrollRaf.current = null
    }
  }

  function releaseCapture(state: GridDragState | null) {
    if (state?.el.hasPointerCapture(state.pointerId)) state.el.releasePointerCapture(state.pointerId)
  }

  function cleanup(animateRevert = false) {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
    stopAutoScroll()
    previewRef.current?.remove()
    previewRef.current = null
    document.removeEventListener('touchmove', blockGridTouchScroll)
    const state = stateRef.current
    stateRef.current = null
    releaseCapture(state)
    const changed = !!state && state.order.some((id, index) => tabsRef.current[index]?.id !== id)
    if (animateRevert && changed) captureReorder()
    setDraggingId(null)
    setDraftIds(null)
  }

  const cleanupRef = useRef(cleanup)
  useLayoutEffect(() => { cleanupRef.current = cleanup })

  function capture(state: GridDragState) {
    try { state.el.setPointerCapture(state.pointerId) } catch { /* Element may detach mid-drag. */ }
  }

  function showPreview(state: GridDragState) {
    if (previewRef.current) return
    const card = cellsRef.current.get(state.id)
    if (card) previewRef.current = createCardDragPreview(card, state.startX, state.startY)
  }

  function targetIdAt(x: number, y: number, draggedId: string): string | null {
    for (const [id, element] of cellsRef.current) {
      if (id === draggedId) continue
      const rect = reorderLayoutRect(element)
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return id
    }
    return null
  }

  function applyTarget(x: number, y: number) {
    const state = stateRef.current
    if (!state || state.phase !== 'active') return
    const hitId = targetIdAt(x, y, state.id)
    if (!hitId) return
    const from = state.order.indexOf(state.id)
    const to = state.order.indexOf(hitId)
    if (from < 0 || to < 0 || from === to) return
    const next = [...state.order]
    next.splice(to, 0, next.splice(from, 1)[0])
    // Before the commit, the hovered card still shows the number of the slot being taken.
    previewRef.current?.setNumber(cellsRef.current.get(hitId)?.querySelector('[data-agent-session-number]')?.textContent)
    captureReorder()
    state.order = next
    setDraftIds(next)
  }

  const applyTargetRef = useRef(applyTarget)
  useLayoutEffect(() => { applyTargetRef.current = applyTarget })

  function autoScrollStep() {
    autoScrollRaf.current = null
    const state = stateRef.current
    if (!state || state.phase !== 'active' || !state.scroller) return
    const box = state.scroller.getBoundingClientRect()
    const { x, y } = pointerRef.current
    let dy = 0
    if (y < box.top + EDGE_PX) dy = -edgeScrollSpeed(box.top + EDGE_PX - y)
    else if (y > box.bottom - EDGE_PX) dy = edgeScrollSpeed(y - (box.bottom - EDGE_PX))
    if (dy !== 0) {
      const before = state.scroller.scrollTop
      state.scroller.scrollTo({ top: before + dy, behavior: 'instant' })
      if (state.scroller.scrollTop !== before) applyTargetRef.current(x, y)
    }
    autoScrollRaf.current = requestAnimationFrame(autoScrollStep)
  }

  function activate(state: GridDragState) {
    state.phase = 'active'
    state.scroller = findVerticalScroller(state.el)
    showPreview(state)
    setDraggingId(state.id)
    if (state.scroller && autoScrollRaf.current === null) {
      autoScrollRaf.current = requestAnimationFrame(autoScrollStep)
    }
  }

  useLayoutEffect(() => {
    const state = stateRef.current
    if (!state) return
    if (!state.el.isConnected) { cleanupRef.current(true); return }
    if (state.phase === 'active') capture(state)
  })

  const tabSignature = tabs.map(tab => tab.id).join('\0')
  useEffect(() => {
    const state = stateRef.current
    if (!state) return
    const liveIds = tabsRef.current.map(tab => tab.id)
    if (liveIds.length !== state.order.length || !state.order.every(id => liveIds.includes(id))) {
      cleanupRef.current(false)
    }
  }, [tabSignature])

  useEffect(() => {
    const cancel = () => {
      if (!stateRef.current) return
      if (stateRef.current.phase !== 'pending') clickSuppressedAt.current = Date.now()
      cleanupRef.current(true)
    }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') cancel() }
    window.addEventListener('keydown', key)
    window.addEventListener('blur', cancel)
    window.addEventListener('resize', cancel)
    document.addEventListener('visibilitychange', cancel)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('resize', cancel)
      document.removeEventListener('visibilitychange', cancel)
      cleanupRef.current(false)
    }
  }, [])

  function onPointerDown(id: string, event: ReactPointerEvent) {
    if (tabsRef.current.length <= 1 || stateRef.current || event.button !== 0) return
    const state: GridDragState = {
      pointerId: event.pointerId,
      id,
      startX: event.clientX,
      startY: event.clientY,
      isTouch: event.pointerType === 'touch',
      el: event.currentTarget as HTMLElement,
      scroller: null,
      order: tabsRef.current.map(tab => tab.id),
      phase: 'pending',
    }
    pointerRef.current = { x: event.clientX, y: event.clientY }
    stateRef.current = state
    if (!state.isTouch) {
      capture(state)
    } else {
      longPressTimer.current = window.setTimeout(() => {
        longPressTimer.current = null
        state.phase = 'armed'
        capture(state)
        document.addEventListener('touchmove', blockGridTouchScroll, { passive: false })
        clickSuppressedAt.current = Date.now()
        showPreview(state)
        setDraggingId(state.id)
      }, LONG_PRESS_MS)
    }
  }

  function onPointerMove(event: ReactPointerEvent) {
    const state = stateRef.current
    if (!state || event.pointerId !== state.pointerId) return
    pointerRef.current = { x: event.clientX, y: event.clientY }
    const dist = Math.hypot(event.clientX - state.startX, event.clientY - state.startY)
    if (state.phase === 'pending') {
      if (state.isTouch) {
        if (dist > TOUCH_SLOP_PX) cleanup(false)
        return
      }
      if (dist <= MOUSE_SLOP_PX) return
      activate(state)
    } else if (state.phase === 'armed') {
      if (dist <= TOUCH_SLOP_PX / 2) return
      activate(state)
    }
    previewRef.current?.move(event.clientX, event.clientY)
    applyTarget(event.clientX, event.clientY)
  }

  function onPointerUp(event: ReactPointerEvent) {
    const state = stateRef.current
    if (!state || event.pointerId !== state.pointerId) return
    if (state.phase !== 'pending') clickSuppressedAt.current = Date.now()
    if (state.phase === 'active') {
      const from = tabsRef.current.findIndex(tab => tab.id === state.id)
      const to = state.order.indexOf(state.id)
      cleanup(false)
      if (from >= 0 && to >= 0 && from !== to) onMoveRef.current(from, to)
      return
    }
    cleanup(false)
  }

  function onPointerCancel(event: ReactPointerEvent) {
    const state = stateRef.current
    if (!state || event.pointerId !== state.pointerId) return
    if (state.phase !== 'pending') clickSuppressedAt.current = Date.now()
    cleanup(true)
  }

  const consumeClick = useCallback(() => {
    if (clickSuppressedAt.current === 0) return false
    const recent = Date.now() - clickSuppressedAt.current < CLICK_SUPPRESS_MS
    clickSuppressedAt.current = 0
    return recent
  }, [])

  const orderedTabs = useMemo(() => {
    if (!draftIds || draftIds.length !== tabs.length) return tabs
    const byId = new Map(tabs.map(tab => [tab.id, tab]))
    const result: AgentTab[] = []
    for (const id of draftIds) {
      const tab = byId.get(id)
      if (!tab) return tabs
      result.push(tab)
    }
    return result
  }, [draftIds, tabs])

  const registerCell = (id: string) => (element: HTMLElement | null) => {
    if (element) cellsRef.current.set(id, element)
    else cellsRef.current.delete(id)
  }

  const getTileProps = (id: string) => ({
    onPointerDown: (event: ReactPointerEvent) => onPointerDown(id, event),
    onPointerMove,
    onPointerUp,
    onPointerCancel,
  })

  return { orderedTabs, draggingId, registerCell, getTileProps, consumeClick }
}

function SessionCard({ index, info, open, highlighted, dragging, layout = 'grid', cellRef, dragProps, onOpen, onCompose, onClose, workspacePath, queues, worktreeSlot, onOpenWorktreeSlot, draftScope, ...source }: SessionSource & {
  draftScope?: AgentInputDraftScope
  workspacePath: string | null
  queues: SessionStore<WaitingMessage[] | null>
  worktreeSlot?: WorktreeSlotStatus
  onOpenWorktreeSlot?: () => void
  index: number
  info?: AgentTabInfo
  open: boolean
  /** The floating composer belongs to this session. */
  highlighted: boolean
  dragging: boolean
  layout?: AgentGridLayout
  cellRef: (element: HTMLElement | null) => void
  dragProps: React.HTMLAttributes<HTMLElement>
  onOpen: () => void
  onCompose: () => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const { tab, team } = source
  const items = useSessionItems(tab.id, source.store, source.saved)
  const drafting = useSyncExternalStore(subscribeAgentInputDrafts, () => hasAgentInputDraft(tab.id, draftScope))
  const { question, answer } = info?.card ?? lastExchange(items)
  const state = sessionState(items, info)
  const title = sessionTitle(tab, items, team)
  const teamMemberCount = team ? team.members.length + (team.mode === 'coordinator' && team.lead ? 1 : 0) : 0
  const teamEmptySummary = team
    ? (team.mode === 'pipeline'
      ? team.members.map(member => member.name).join(' → ')
      : `${team.lead?.name ?? uiText('리더')} ⇄ ${team.members.map(member => member.name).join(' · ')}`)
    : ''
  const folder = (tab.cwd || workspacePath)?.split(/[\\/]/).filter(Boolean).pop()
  const last = items.at(-1)
  const diff = last?.kind === 'turn' ? summarizeWorkDetails(last.children).diff : null
  const reply = plainText(answer)
  const repairBranch = landingRepairBranch(question ?? '')
  const asked = repairBranch === null && (info?.card ? question !== null : items.some(item => item.kind === 'user'))
  const answerContent = repairBranch !== null ? landingRepairStatus(repairBranch, state ?? 'done') : (reply || state)
    ? (state === 'awaitingApproval' ? BUBBLE_LABEL.awaitingApproval : reply
      ? <AgentMessageTags text={answer.trimStart().slice(0, 5 * PREVIEW_CHARS)} clean={cleanText} />
      : (state === 'running' ? '…' : BUBBLE_LABEL[state ?? 'done']))
    : null
  const backgroundDot = !info?.busy && !info?.awaitingApproval && (info?.backgroundTasks ?? 0) > 0 && <span role="img" className="size-1.5 shrink-0 animate-pulse rounded-full bg-accent motion-reduce:animate-none"
    aria-label={uiText('백그라운드 작업 {p0}개 실행 중', { p0: info!.backgroundTasks })} title={uiText('백그라운드 작업 {p0}개 실행 중', { p0: info!.backgroundTasks })} />
  if (layout === 'list') {
    return <li ref={cellRef} data-agent-session-card={tab.id} data-agent-session-team-card={tab.teamId || undefined} data-agent-session-layout="list" data-agent-session-workspace={workspacePath ?? undefined} data-highlighted={highlighted || undefined} data-drag-placeholder={dragging || undefined}
      onContextMenu={event => event.preventDefault()}
      className={`group relative isolate flex min-w-0 items-center rounded-lg px-1 py-1 text-xs select-none [-webkit-touch-callout:none] @sm:px-1.5 @md:px-2 ${
        dragging ? 'bg-accent/5 outline-1 -outline-offset-1 outline-dashed outline-accent' : highlighted ? 'bg-accent/10' : 'hover:bg-surface-raised/60'}`}>
      <button type="button" {...dragProps} data-agent-session-open data-numbered-tab aria-current={open || undefined} onClick={onOpen}
        aria-label={uiText("{p0} 대화 열기", { p0: title })}
        className="absolute inset-0 rounded-lg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent" />
      <div className={`pointer-events-none relative flex min-w-0 flex-1 items-center gap-1 @sm:gap-1.5 ${dragging ? 'opacity-0' : ''}`}>
        <AgentSessionIcon tab={tab} team={team} info={info} state={state} />
        {backgroundDot}
        <span data-agent-session-number className="shrink-0 tabular-nums text-[11px] text-ink-muted">{index + 1}</span>
        <div className="flex min-w-0 flex-1 items-center gap-1.5 @sm:gap-2">
          <span className="flex min-w-0 max-w-[45%] shrink items-center">
            <AgentSessionTitle {...source} onOpen={onOpen} className={dragging ? 'pointer-events-none font-medium text-ink' : 'pointer-events-auto font-medium text-ink'} />
          </span>
          {answerContent
            ? <span data-agent-session-bubble="agent" className="min-w-0 flex-1 truncate text-ink-secondary">{answerContent}</span>
            : !asked
              ? <span className="min-w-0 flex-1 truncate text-ink-muted">{teamEmptySummary || t('agent.emptyConversation')}</span>
              : <span className="min-w-0 flex-1" aria-hidden="true" />}
        </div>
        {tab.teamId && teamMemberCount > 0 && <span className="shrink-0 rounded bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent">{uiText('{p0}명', { p0: String(teamMemberCount) })}</span>}
        {tab.worktreeSlot && <WorktreeSlotBadge slotId={tab.worktreeSlot} slot={worktreeSlot} onClick={onOpenWorktreeSlot} />}
        {folder && <span data-agent-session-folder className="flex max-w-20 shrink-0 items-center gap-1 overflow-hidden rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary @sm:max-w-24 @md:max-w-36">
          <GitBranch width={12} height={12} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{folder}</span>
          {diff && diff.added > 0 && <span className="shrink-0 text-success">+{diff.added}</span>}
          {diff && diff.removed > 0 && <span className="shrink-0 text-danger">-{diff.removed}</span>}
        </span>}
        <div className={`${dragging ? 'pointer-events-none' : 'pointer-events-auto'} flex shrink-0 items-center`}>
          {!tab.teamId && <AgentSessionWaiting tab={tab} workspacePath={workspacePath} store={queues} compact />}
          <button type="button" onClick={onCompose} aria-pressed={highlighted} aria-label={uiText("메시지 입력")} data-tip={uiText("메시지 입력")} data-agent-session-compose data-draft={drafting || undefined} aria-description={drafting ? uiText("작성 중인 메시지 있음") : undefined}
            className={`relative flex h-6 w-6 items-center justify-center rounded hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:h-7 pointer-coarse:w-7 ${highlighted ? 'text-accent' : 'text-ink-secondary hover:text-ink'}`}>
            {highlighted ? <ChatBubbleEmptySolid width={14} height={14} aria-hidden="true" /> : <ChatBubbleEmpty width={14} height={14} aria-hidden="true" />}
            {drafting && <svg width={14} height={14} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={`absolute ${highlighted ? 'text-surface' : ''}`}>
              <circle cx="7.5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="16.5" cy="12" r="1.5" />
            </svg>}
          </button>
          <button type="button" onClick={onClose} aria-label={uiText("세션 닫기")} data-tip={uiText("세션 닫기")}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:h-7 pointer-coarse:w-7">
            <Xmark width={14} height={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    </li>
  }
  return <li ref={cellRef} data-agent-session-card={tab.id} data-agent-session-team-card={tab.teamId || undefined} data-agent-session-layout="grid" data-agent-session-workspace={workspacePath ?? undefined} data-highlighted={highlighted || undefined} data-drag-placeholder={dragging || undefined}
    onContextMenu={event => event.preventDefault()}
    className={`group relative isolate flex min-w-0 flex-col gap-1.5 overflow-hidden rounded-lg border p-2 text-xs select-none [-webkit-touch-callout:none] ${
      dragging ? 'border-dashed border-accent bg-accent/5' : highlighted ? 'border-accent/40 bg-surface shadow-[0_0_6px_0px] shadow-accent-glow/60 dark:border-edge dark:shadow-[0_0_8px_1px] dark:shadow-accent-glow/45' : 'border-edge bg-surface hover:border-edge-bright'}`}>
    <button type="button" {...dragProps} data-agent-session-open data-numbered-tab aria-current={open || undefined} onClick={onOpen}
      aria-label={uiText("{p0} 대화 열기", { p0: title })}
      className="absolute inset-0 rounded-lg hover:bg-surface-raised/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent" />
    <div className={`pointer-events-none relative flex h-6 shrink-0 items-center gap-1.5 ${dragging ? 'opacity-0' : ''}`}>
      <AgentSessionIcon tab={tab} team={team} info={info} state={state} />
      {backgroundDot}
      <span className="flex min-w-0 flex-1"><AgentSessionTitle {...source} onOpen={onOpen} className={dragging ? 'pointer-events-none font-medium text-ink' : 'pointer-events-auto font-medium text-ink'} /></span>
      {tab.worktreeSlot && <WorktreeSlotBadge slotId={tab.worktreeSlot} slot={worktreeSlot} onClick={onOpenWorktreeSlot} />}
      <button type="button" onClick={onClose} aria-label={uiText("세션 닫기")} data-tip={uiText("세션 닫기")}
        className={`${dragging ? 'pointer-events-none' : 'pointer-events-auto'} -mr-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent`}>
        <Xmark width={14} height={14} aria-hidden="true" />
      </button>
    </div>
    <div className={`pointer-events-none relative flex min-h-0 flex-1 flex-col gap-1.5 px-1.5 ${dragging ? 'opacity-0' : ''}`}>
      {asked && <Bubble speaker="user">{question ? <AgentMessageTags text={question.slice(0, 5 * PREVIEW_CHARS)} clean={cleanText} /> : uiText("(파일)")}</Bubble>}
      {answerContent && <Bubble speaker="agent">{answerContent}</Bubble>}
      {!asked && !answerContent && (
        <p className="m-auto line-clamp-2 text-center text-ink-muted">
          {teamEmptySummary || t('agent.emptyConversation')}
        </p>
      )}
    </div>
    <div className={`pointer-events-none relative flex shrink-0 items-center gap-2 pl-1 ${dragging ? 'opacity-0' : ''}`}>
      <span data-agent-session-number className="shrink-0 tabular-nums text-ink-muted">{index + 1}</span>
      <div className="flex min-w-0 flex-1 items-center gap-1">
        {tab.teamId && teamMemberCount > 0 && (
          <span className="shrink-0 rounded bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent">
            {uiText('{p0}명', { p0: String(teamMemberCount) })}
          </span>
        )}
        {folder && <span data-agent-session-folder className="flex w-fit max-w-full items-center gap-1 overflow-hidden rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary">
          <GitBranch width={12} height={12} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{folder}</span>
          {diff && diff.added > 0 && <span className="text-success">+{diff.added}</span>}
          {diff && diff.removed > 0 && <span className="text-danger">-{diff.removed}</span>}
        </span>}
      </div>
      <div className={`${dragging ? 'pointer-events-none' : 'pointer-events-auto'} flex shrink-0`}>
        {!tab.teamId && <AgentSessionWaiting tab={tab} workspacePath={workspacePath} store={queues} />}
        <button type="button" onClick={onCompose} aria-pressed={highlighted} aria-label={uiText("메시지 입력")} data-tip={uiText("메시지 입력")} data-agent-session-compose data-draft={drafting || undefined} aria-description={drafting ? uiText("작성 중인 메시지 있음") : undefined}
          className={`relative flex h-7 w-7 items-center justify-center rounded hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent ${highlighted ? 'text-accent' : 'text-ink-secondary hover:text-ink'}`}>
          {highlighted ? <ChatBubbleEmptySolid width={16} height={16} aria-hidden="true" /> : <ChatBubbleEmpty width={16} height={16} aria-hidden="true" />}
          {drafting && <svg width={16} height={16} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={`absolute ${highlighted ? 'text-surface' : ''}`}>
            <circle cx="7.5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="16.5" cy="12" r="1.5" />
          </svg>}
        </button>
      </div>
    </div>
  </li>
}

function teamStateMeta(state: AgentTeamRun['state']): { label: string; dotClass: string; textClass: string } {
  if (state === 'running') return { label: uiText('실행 중'), dotClass: 'bg-accent animate-pulse motion-reduce:animate-none', textClass: 'text-accent' }
  if (state === 'waiting_approval') return { label: uiText('승인 대기'), dotClass: 'bg-orange-500', textClass: 'text-orange-500' }
  if (state === 'succeeded') return { label: uiText('완료'), dotClass: 'bg-emerald-500', textClass: 'text-emerald-500' }
  if (state === 'failed') return { label: uiText('실패'), dotClass: 'bg-danger', textClass: 'text-danger' }
  return { label: uiText('취소됨'), dotClass: 'bg-ink-muted', textClass: 'text-ink-muted' }
}

function TeamRunCard({ run, open, layout = 'grid', onOpen, onDelete }: {
  run: AgentTeamRun
  open: boolean
  layout?: AgentGridLayout
  onOpen: () => void
  onDelete?: () => void
}) {
  const status = teamStateMeta(run.state)
  const modeLabel = run.mode === 'pipeline' ? uiText('순차') : uiText('동적')
  const completedSteps = run.steps.filter(step => step.state === 'succeeded').length
  const activeStep = run.steps.find(step => step.state === 'running') ?? run.steps[run.currentStepIndex] ?? run.steps.at(-1)
  const preview = run.error || activeStep?.summary || activeStep?.outputTail || run.finalSummary || ''
  const closeLabel = run.state === 'running' ? uiText('팀 실행 중단 및 닫기') : uiText('팀 실행 닫기')
  if (layout === 'list') {
    return <li className="flex min-w-0">
      <div
        role="button"
        tabIndex={0}
        data-agent-team-card={run.runId}
        data-team-state={run.state}
        onClick={onOpen}
        onKeyDown={event => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          onOpen()
        }}
        className={`group flex w-full min-w-0 cursor-pointer items-center gap-1 rounded-lg px-1 py-1 text-left text-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent @sm:gap-1.5 @sm:px-1.5 @md:px-2 ${open
          ? 'bg-accent/10'
          : 'hover:bg-surface-raised/60'}`}
      >
        <span className="relative flex size-4 shrink-0 items-center justify-center rounded bg-accent/12 text-accent">
          <Group width={12} height={12} aria-hidden="true" />
          <span className={`absolute -right-0.5 -top-0.5 size-1.5 rounded-full ring-1 ring-surface ${status.dotClass}`} aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="min-w-0 max-w-[45%] shrink truncate font-medium text-ink">{run.teamName}</span>
          <span className="min-w-0 flex-1 truncate text-ink-secondary">{run.task || preview || status.label}</span>
        </div>
        <span className="shrink-0 rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary">{modeLabel}</span>
        <span data-team-landing={run.landing?.phase} className={`shrink-0 text-[10px] font-medium ${status.textClass}`}>{run.landing ? landingLabel(run.landing) : status.label}</span>
        <span className="shrink-0 text-[10px] tabular-nums text-ink-muted">
          {run.mode === 'pipeline'
            ? `${completedSteps}/${run.steps.length}`
            : `${Math.max(0, run.steps.length - 1)} ${uiText('워커')}`}
        </span>
        {onDelete && <button
          type="button"
          aria-label={closeLabel}
          data-tip={closeLabel}
          onClick={event => { event.stopPropagation(); onDelete() }}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:h-7 pointer-coarse:w-7"
        ><Xmark width={14} height={14} aria-hidden="true" /></button>}
      </div>
    </li>
  }
  return <li className="flex min-w-0">
    <div
      role="button"
      tabIndex={0}
      data-agent-team-card={run.runId}
      data-team-state={run.state}
      onClick={onOpen}
      onKeyDown={event => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        onOpen()
      }}
      className={`group flex h-full w-full min-w-0 cursor-pointer flex-col rounded-lg border bg-surface p-2 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${open
        ? 'border-accent bg-surface-raised/70'
        : 'border-edge hover:border-edge-bright hover:bg-surface-raised/40'}`}
    >
      <div className="flex items-center gap-1.5">
        <span className="relative flex size-5 shrink-0 items-center justify-center rounded bg-accent/12 text-accent">
          <Group width={13} height={13} aria-hidden="true" />
          <span className={`absolute -right-0.5 -top-0.5 size-2 rounded-full ring-2 ring-surface ${status.dotClass}`} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">{run.teamName}</span>
        <span className="shrink-0 rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary">{modeLabel}</span>
        {onDelete && <button
          type="button"
          aria-label={closeLabel}
          data-tip={closeLabel}
          onClick={event => { event.stopPropagation(); onDelete() }}
          className="flex size-5 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
        ><Xmark width={13} height={13} aria-hidden="true" /></button>}
      </div>
      <p className="mt-1.5 line-clamp-1 text-[11px] font-medium text-ink-secondary">{run.task}</p>
      <p className="mt-0.5 line-clamp-2 min-h-0 flex-1 text-[11px] text-ink-muted">
        {preview || (activeStep ? `${activeStep.memberName} · ${status.label}` : status.label)}
      </p>
      <div className="mt-1.5 flex items-center justify-between gap-1.5 text-[10px] text-ink-muted">
        <span data-team-landing={run.landing?.phase} className={`truncate font-medium ${status.textClass}`}>{run.landing ? landingLabel(run.landing) : status.label}</span>
        <span className="shrink-0 tabular-nums">
          {run.mode === 'pipeline'
            ? `${completedSteps}/${run.steps.length}`
            : `${Math.max(0, run.steps.length - 1)} ${uiText('워커')}`}
        </span>
      </div>
    </div>
  </li>
}

function ProjectGridSection({ section, numberBase, showHeader, collapsed, onToggleCollapse, onMoveBy, headerProps, bodyRef, openTarget, composingTarget, onRegisterConsumeClick }: {
  section: AgentGridSection
  numberBase: number
  showHeader: boolean
  collapsed: boolean
  onToggleCollapse: () => void
  onMoveBy: (offset: number) => void
  headerProps?: DragItemProps
  bodyRef: (element: HTMLElement | null) => void
  openTarget: { workspacePath: string | null; id: string } | null
  composingTarget: { workspacePath: string | null; id: string } | null
  onRegisterConsumeClick: (workspacePath: string, consume: () => boolean) => void
}) {
  const { t } = useI18n()
  const { orderedTabs, draggingId, registerCell, getTileProps, consumeClick } = useSessionGridDrag(section.tabs, section.onReorder)
  const body = useCollapse(showHeader && collapsed)
  useEffect(() => {
    onRegisterConsumeClick(section.workspacePath, consumeClick)
  }, [section.workspacePath, consumeClick, onRegisterConsumeClick])
  const addLabel = section.main ? uiText("새 세션") : uiText("{p0} 새 세션", { p0: section.label })
  const addTeamLabel = section.main ? uiText("에이전트 팀") : uiText("{p0} 에이전트 팀", { p0: section.label })
  const tabIds = new Set(section.tabs.map(tab => tab.id))
  const teamRuns = (section.teamRuns ?? []).filter(run => !run.tabId || !tabIds.has(run.tabId))
  const hasAwaiting = section.tabs.some(tab => section.infos[tab.id]?.awaitingApproval) || teamRuns.some(run => run.state === 'waiting_approval')
  const hasBusy = section.tabs.some(tab => section.infos[tab.id]?.busy) || teamRuns.some(run => run.state === 'running')
  const isTarget = (target: { workspacePath: string | null; id: string } | null, id: string) =>
    !!target && target.id === id && (target.workspacePath === section.workspacePath || (section.main && target.workspacePath === null))
  const layout = useAgentGridLayout()
  const list = <ul data-agent-session-layout={layout}
    className={layout === 'list'
      ? 'flex flex-col gap-0.5'
      : 'grid auto-rows-[9.25rem] grid-cols-[repeat(auto-fill,minmax(min(100%,10.5rem),1fr))] gap-2 max-md:@max-md:grid-cols-2 @2xl:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]'}>
    {orderedTabs.map((tab, index) => <SessionCard key={tab.id} tab={tab} team={tab.teamId ? section.teamsById?.[tab.teamId] : undefined} index={numberBase + index} info={section.infos[tab.id]} workspacePath={section.workspacePath} queues={section.queues}
      worktreeSlot={tab.worktreeSlot ? section.worktreeSlots?.[tab.worktreeSlot] : undefined}
      onOpenWorktreeSlot={tab.worktreeSlot && section.onOpenWorktreeSlot ? () => section.onOpenWorktreeSlot!(tab) : undefined}
      store={section.store} saved={section.savedItems(tab)} draftScope={section.draftScope}
      open={isTarget(openTarget, tab.id)} highlighted={isTarget(composingTarget, tab.id)}
      dragging={draggingId === tab.id} layout={layout}
      cellRef={registerCell(tab.id)} dragProps={getTileProps(tab.id)}
      onOpen={() => { if (!consumeClick()) section.onOpen(tab.id) }} onCompose={() => section.onCompose(tab.id)} onClose={() => section.onClose(tab.id)} onRename={section.onRename} />)}
    {teamRuns.map(run => <TeamRunCard key={run.runId} run={run} open={section.openTeamRunId === run.runId} layout={layout}
      onOpen={() => section.onOpenTeamRun?.(run.runId)}
      onDelete={section.onDeleteTeamRun ? () => section.onDeleteTeamRun!(run.runId) : undefined} />)}
    <li className="flex min-w-0">
      {layout === 'list' ? (
        <div className="flex w-full items-center gap-1 py-0.5">
          <button type="button" data-agent-session-add data-agent-project-add={section.main ? undefined : section.workspacePath}
            onClick={section.onAdd} aria-pressed={!!section.adding} aria-label={addLabel} data-tip={addLabel}
            className={`flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${section.adding
              ? 'bg-surface-raised text-ink'
              : 'text-ink-secondary hover:bg-surface-raised/60 hover:text-ink'}`}>
            <Plus width={14} height={14} aria-hidden="true" />
            <span className="truncate">{section.onAddTeam ? uiText('에이전트') : uiText('새 세션')}</span>
          </button>
          {section.onAddTeam && <button type="button" data-agent-team-add data-agent-project-team-add={section.main ? undefined : section.workspacePath}
            onClick={section.onAddTeam} aria-pressed={!!section.addingTeam} aria-label={addTeamLabel} data-tip={addTeamLabel}
            className={`flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${section.addingTeam
              ? 'bg-surface-raised text-ink'
              : 'text-ink-secondary hover:bg-surface-raised/60 hover:text-ink'}`}>
            <Group width={14} height={14} aria-hidden="true" />
            <span className="truncate">{uiText('에이전트 팀')}</span>
          </button>}
        </div>
      ) : section.onAddTeam ? (
        <div className="grid h-full w-full grid-rows-2 divide-y divide-dashed divide-edge overflow-hidden rounded-lg border border-dashed border-edge">
          <button type="button" data-agent-session-add data-agent-project-add={section.main ? undefined : section.workspacePath}
            onClick={section.onAdd} aria-pressed={!!section.adding} aria-label={addLabel} data-tip={addLabel}
            className={`flex items-center justify-center gap-1.5 px-2 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${section.adding
              ? 'bg-surface-raised text-ink'
              : 'text-ink-secondary hover:bg-surface-raised/40 hover:text-ink'}`}>
            <Plus width={15} height={15} aria-hidden="true" />
            <span className="truncate">{uiText('에이전트')}</span>
          </button>
          <button type="button" data-agent-team-add data-agent-project-team-add={section.main ? undefined : section.workspacePath}
            onClick={section.onAddTeam} aria-pressed={!!section.addingTeam} aria-label={addTeamLabel} data-tip={addTeamLabel}
            className={`flex items-center justify-center gap-1.5 px-2 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${section.addingTeam
              ? 'bg-surface-raised text-ink'
              : 'text-ink-secondary hover:bg-surface-raised/40 hover:text-ink'}`}>
            <Group width={15} height={15} aria-hidden="true" />
            <span className="truncate">{uiText('에이전트 팀')}</span>
          </button>
        </div>
      ) : (
        <button type="button" data-agent-session-add data-agent-project-add={section.main ? undefined : section.workspacePath}
          onClick={section.onAdd} aria-pressed={!!section.adding} aria-label={addLabel} data-tip={addLabel}
          className={`flex h-full w-full items-center justify-center rounded-lg border border-dashed focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${section.adding
            ? 'border-edge-bright bg-surface-raised text-ink'
            : 'border-edge text-ink-secondary hover:border-edge-bright hover:bg-surface-raised/40 hover:text-ink'}`}>
          <Plus width={24} height={24} aria-hidden="true" />
        </button>
      )}
    </li>
  </ul>
  const orphans = !!section.orphanSlots?.length && <div data-agent-project-orphans={section.workspacePath} className="shrink-0">
    <HoverTipLayer className="flex flex-wrap justify-end gap-1">
      {section.orphanSlots.map(slot => <WorktreeSlotBadge key={slot.slotId} orphan slotId={slot.slotId} slot={slot} onClick={() => section.onOpenSlot?.(slot.slotId)} />)}
    </HoverTipLayer>
  </div>
  if (!showHeader) return orphans ? <div className="flex flex-col gap-1.5">{orphans}{list}</div> : list
  return <section data-agent-project-section={section.workspacePath} data-main={section.main || undefined} data-collapsed={collapsed || undefined} aria-label={section.label} className="flex flex-col">
    <div className="flex items-center gap-1">
      <button type="button" data-agent-project-toggle={section.workspacePath} aria-expanded={!collapsed} aria-current={section.main || undefined}
        data-tip={collapsed ? uiText("펼치기") : uiText("접기")} onClick={onToggleCollapse}
        {...headerProps} onContextMenu={event => event.preventDefault()}
        onKeyDown={event => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
          event.preventDefault()
          onMoveBy(event.key === 'ArrowUp' ? -1 : 1)
        }}
        className={`group relative flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-left text-[11px] select-none [-webkit-touch-callout:none] focus-visible:outline-2 focus-visible:outline-accent ${section.main ? 'font-semibold text-accent' : 'font-medium text-ink-secondary hover:text-ink'}`}>
        <NavArrowRight width={12} height={12} className={`shrink-0 transition-transform duration-200 motion-reduce:transition-none ${section.main ? '' : 'text-ink-muted group-hover:text-ink'} ${collapsed ? '' : 'rotate-90'}`} aria-hidden="true" />
        <span className="min-w-0 truncate">{section.label}</span>
        {collapsed && hasAwaiting && <span role="img" aria-label={BUBBLE_LABEL.awaitingApproval} className="size-1.5 shrink-0 rounded-full bg-orange-500" />}
        {collapsed && !hasAwaiting && hasBusy && <span role="img" aria-label={BUBBLE_LABEL.running} className="size-1.5 shrink-0 animate-pulse rounded-full bg-accent motion-reduce:animate-none" />}
        {section.tabs.length > 0 && <span className="shrink-0 tabular-nums text-ink-muted">{section.tabs.length}</span>}
      </button>
      {section.onOpenProject && (
        <button
          type="button"
          data-agent-project-open={section.workspacePath}
          aria-label={uiText("{p0} 열기", { p0: section.label })}
          data-tip={t('project.openTab')}
          onClick={event => {
            event.stopPropagation()
            section.onOpenProject?.()
          }}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
        >
          <ArrowUpRight width={13} height={13} aria-hidden="true" />
        </button>
      )}
      {section.commandMenu}
      <span data-agent-project-rule className={`h-px min-w-2 flex-1 ${section.main ? 'bg-accent/50' : 'bg-edge'}`} aria-hidden="true" />
      {orphans}
    </div>
    {body.mounted && <div ref={element => { body.ref.current = element; bodyRef(element) }} inert={collapsed}><div className="pt-1.5">{list}</div></div>}
  </section>
}

/** Every session of the workspace grouped by project. Current project is first. */
export function AgentSessionGrid({ sections: providedSections, draftScope, tabs, workspacePath, queues, infos, worktreeSlots, store, savedItems, openId, openWorkspacePath = workspacePath, composingId, composingWorkspacePath = workspacePath, adding = false, addingTeam = false, teamsById, teamRuns, openTeamRunId, onOpen, onCompose, onDismissComposer, onClose, onRename, onReorder, onAdd, onAddTeam, onOpenTeamRun, onDeleteTeamRun, onOpenWorktreeSlot }: {
  sections?: AgentGridSection[]
  draftScope?: AgentInputDraftScope
  tabs: AgentTab[]
  workspacePath: string | null
  queues: SessionStore<WaitingMessage[] | null>
  infos: Record<string, AgentTabInfo>
  worktreeSlots?: Record<string, WorktreeSlotStatus>
  store: SessionItems
  savedItems: (tab: AgentTab) => Item[] | null
  /** Session whose conversation or composer is showing. */
  openId: string | null
  openWorkspacePath?: string | null
  composingId: string | null
  composingWorkspacePath?: string | null
  /** Whether the new-session picker is open. */
  adding?: boolean
  addingTeam?: boolean
  teamsById?: Record<string, AgentTeamConfig>
  teamRuns?: AgentTeamRun[]
  openTeamRunId?: string | null
  onOpen: (id: string) => void
  onCompose: (id: string) => void
  onDismissComposer?: () => void
  onClose: (id: string) => void
  onRename: (id: string, title: string) => void
  onReorder: (from: number, to: number) => void
  onAdd: () => void
  onAddTeam?: () => void
  onOpenTeamRun?: (runId: string) => void
  onDeleteTeamRun?: (runId: string) => void
  onOpenWorktreeSlot?: (tab: AgentTab) => void
  onOpenProject?: () => void
  commandMenu?: ReactNode
}) {
  const sections: AgentGridSection[] = providedSections ?? [{
    workspacePath: workspacePath ?? '',
    label: projectSectionLabel(workspacePath),
    main: true,
    tabs,
    infos,
    worktreeSlots,
    store,
    draftScope,
    queues,
    savedItems,
    adding,
    addingTeam,
    teamsById,
    teamRuns,
    openTeamRunId,
    onOpen,
    onCompose,
    onClose,
    onRename,
    onReorder,
    onAdd,
    onAddTeam,
    onOpenTeamRun,
    onDeleteTeamRun,
    onOpenWorktreeSlot,
  }]
  const [collapsed, setCollapsed] = useState(loadCollapsedProjects)
  const [previousWorkspace, setPreviousWorkspace] = useState<string | null | undefined>(undefined)
  if (previousWorkspace !== workspacePath) {
    setPreviousWorkspace(workspacePath)
    if (workspacePath && collapsed.has(workspacePath)) {
      const next = new Set(collapsed)
      next.delete(workspacePath)
      setCollapsed(next)
    }
  }
  useEffect(() => saveCollapsedProjects(collapsed), [collapsed])

  const toggleCollapse = (path: string) => {
    const next = new Set(collapsed)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    setCollapsed(next)
  }
  const consumeClicksRef = useRef(new Map<string, () => boolean>())
  const registerConsumeClick = useRef((path: string, consume: () => boolean) => {
    consumeClicksRef.current.set(path, consume)
  }).current
  const consumeAnyClick = () => {
    let consumed = false
    for (const consume of consumeClicksRef.current.values()) {
      if (consume()) consumed = true
    }
    return consumed
  }
  const showHeaders = sections.length > 1
  const [projectOrder, setProjectOrder] = useState(loadProjectOrder)
  const orderedSections = orderSections(sections, projectOrder)
  const bodiesRef = useRef(new Map<string, HTMLElement>())
  const captureBodies = useReorderAnimation(() => bodiesRef.current.values())
  const canReorderProject = (from: number, to: number) =>
    from !== to &&
    to >= 0 &&
    to < orderedSections.length &&
    !orderedSections[from]?.main &&
    !orderedSections[to]?.main
  const moveProject = (from: number, to: number) => {
    if (!canReorderProject(from, to)) return from
    const paths = orderedSections.filter(section => !section.main).map(section => section.workspacePath)
    const fromOther = paths.indexOf(orderedSections[from].workspacePath)
    const toOther = paths.indexOf(orderedSections[to].workspacePath)
    if (fromOther < 0 || toOther < 0) return from
    paths.splice(toOther, 0, paths.splice(fromOther, 1)[0])
    // Keep hidden projects and the pinned current project in their saved positions for later switches.
    const next = [...paths, ...projectOrder.filter(path => !paths.includes(path))]
    captureBodies()
    setProjectOrder(next)
    try { writeBrowserStorage(PROJECT_ORDER_KEY, JSON.stringify(next)) } catch { /* Keep the order in memory when storage is unavailable. */ }
    return to
  }
  const projectDrag = useDragReorder({ onReorder: moveProject, canReorder: canReorderProject, axis: 'y', immediateMouseDrag: true })
  const visibleEntries: Array<{ tab: AgentTab; onCompose: (id: string) => void }> = []
  const numberBases: number[] = []
  for (const section of orderedSections) {
    numberBases.push(visibleEntries.length)
    if (!showHeaders || !collapsed.has(section.workspacePath)) {
      for (const tab of section.tabs) visibleEntries.push({ tab, onCompose: section.onCompose })
    }
  }
  const gridRef = useRef<HTMLDivElement>(null)
  const layout = useAgentGridLayout()
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid || !composingId) return
    const card = grid.querySelector<HTMLElement>('[data-agent-session-card][data-highlighted]')
    const composer = grid.closest('[data-dock-inline-body]')?.querySelector<HTMLElement>('[data-agent-session-host="composer"] [data-agent-composer]')
    const list = card?.parentElement
    if (!card || !list || !composer) return

    const reveal = () => {
      const bounds = grid.getBoundingClientRect()
      if (!bounds.height) return
      const zoom = workspaceZoomRatio()
      // Use layout size instead of getBoundingClientRect so the toast slide-in translate does not skew the resting padding.
      const bottom = bounds.bottom - (composer.offsetHeight + (parseFloat(getComputedStyle(composer).marginBottom) || 0)) * zoom
      const gap = parseFloat(getComputedStyle(grid).paddingTop)
      grid.style.paddingBottom = `${Math.ceil(Math.max(0, bounds.bottom - bottom) / zoom) + gap}px`
      // Keep the highlighted card above the floating composer.
      const cardTop = list.getBoundingClientRect().top + (card.offsetTop - list.offsetTop) * zoom
      const cardBottom = cardTop + card.offsetHeight * zoom
      const toTop = (cardTop - bounds.top) / zoom - gap
      const toBottom = (cardBottom - bottom) / zoom + gap
      // Keep the title visible when the space left cannot hold the card.
      const distance = Math.min(toTop, Math.max(0, toBottom))
      if (Math.abs(distance) < 1) return
      grid.scrollTo({ top: grid.scrollTop + distance, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    }
    reveal()
    const resize = new ResizeObserver(reveal)
    resize.observe(grid, { box: 'border-box' })
    resize.observe(composer, { box: 'border-box' })
    // The keyboard can move the composer via marginBottom without resizing either box.
    const inset = new MutationObserver(reveal)
    inset.observe(composer, { attributes: true, attributeFilter: ['style'] })
    return () => {
      resize.disconnect()
      inset.disconnect()
      grid.style.removeProperty('padding-bottom')
    }
  }, [composingId, composingWorkspacePath, layout])

  const openByNumber = (event: ReactKeyboardEvent<HTMLElement>) => {
    // Keys pressed in a card's popup bubble here through React although it lives outside the grid.
    if (!event.currentTarget.contains(event.target as Node)) return
    if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !/^[1-9]$/.test(event.key)) return
    const entry = visibleEntries[Number(event.key) - 1]
    if (!entry) return
    event.preventDefault()
    entry.onCompose(entry.tab.id)
  }
  const dismissComposer = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!composingId || !onDismissComposer || consumeAnyClick()) return
    // Ignore clicks bubbled from portaled popups, session cards, project toggles, and add cells.
    if (!event.currentTarget.contains(event.target as Node)) return
    if ((event.target as Element).closest('[data-agent-session-card], [data-agent-team-card], [data-agent-session-add], [data-agent-team-add], [data-agent-project-toggle], [data-agent-project-open], [data-agent-project-commands]')) return
    onDismissComposer()
  }
  if (!showHeaders && !sections[0]?.tabs.length && !(sections[0]?.teamRuns?.length)) return <div data-agent-session-grid className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-xs text-ink-muted">
    <p>{uiText("열린 세션이 없습니다")}</p>
    <div className="flex flex-wrap items-center justify-center gap-2">
      <button type="button" onClick={sections[0]?.onAdd ?? onAdd} className="rounded bg-accent px-3 py-1.5 font-medium text-ink-on-accent hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">{uiText("새 세션")}</button>
      {(sections[0]?.onAddTeam ?? onAddTeam) && <button type="button" data-agent-team-add onClick={sections[0]?.onAddTeam ?? onAddTeam} className="inline-flex items-center gap-1.5 rounded border border-edge bg-surface px-3 py-1.5 font-medium text-ink hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"><Group width={14} height={14} aria-hidden="true" />{uiText("에이전트 팀")}</button>}
    </div>
  </div>
  const openTarget = openId ? { workspacePath: openWorkspacePath, id: openId } : null
  const composingTarget = composingId ? { workspacePath: composingWorkspacePath, id: composingId } : null
  return <HoverTipLayer className="flex min-h-0 flex-1 flex-col">
    <div ref={gridRef} data-agent-session-grid data-agent-session-layout={layout} tabIndex={-1} onKeyDown={openByNumber} onClick={dismissComposer} className="@container min-h-0 flex-1 overflow-y-auto p-2 outline-none">
      <div className={showHeaders ? 'flex flex-col gap-2' : undefined}>
        {orderedSections.map((section, sectionIndex) => <ProjectGridSection
          key={section.workspacePath || sectionIndex}
          section={section}
          numberBase={numberBases[sectionIndex]}
          showHeader={showHeaders}
          collapsed={collapsed.has(section.workspacePath)}
          onToggleCollapse={() => { if (!projectDrag.consumeClick()) toggleCollapse(section.workspacePath) }}
          onMoveBy={offset => { moveProject(sectionIndex, sectionIndex + offset) }}
          headerProps={section.main ? undefined : projectDrag.getItemProps(sectionIndex)}
          bodyRef={element => { if (element) bodiesRef.current.set(section.workspacePath, element); else bodiesRef.current.delete(section.workspacePath) }}
          openTarget={openTarget}
          composingTarget={composingTarget}
          onRegisterConsumeClick={registerConsumeClick}
        />)}
      </div>
    </div>
  </HoverTipLayer>
}
