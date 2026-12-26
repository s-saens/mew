import { workspaceZoomRatio } from '../utils/workspace-zoom'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { ChatBubbleEmpty, Xmark } from 'iconoir-react'
import { HoverTipLayer } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useI18n } from '../i18n'
import { useGridDrag } from '../hooks/useGridDrag'
import type { Item } from '../utils/agentFold'
import type { AgentTab } from '../utils/agentTabs'
import type { AgentCardSnapshot } from '../../shared/agent-tabs'
import type { SessionItems, SessionStore } from '../utils/agent-session-items'
import type { WaitingMessage } from '../utils/agent-waiting-messages'
import { lastExchange, questionText } from '../utils/agent-tab-summary'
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
/** 칸에는 몇 줄만 보인다 — 긴 답변 전체를 매 프레임 다듬지 않는다. */
const PREVIEW_CHARS = 200
const cleanText = (text: string) => text.slice(0, PREVIEW_CHARS).replace(/[`*#>|]+/g, ' ').replace(/\s+/g, ' ')
const plainText = (text: string) => cleanText(text).trim()

/** 대화에서 뽑은 이름 — 첫 질문 한 줄 */
// eslint-disable-next-line react-refresh/only-export-components
export function labelOf(items: readonly Item[]): string {
  const first = items.find((item) => item.kind === 'user')
  return first?.kind === 'user' ? messageName(questionText(first)) : ''
}

/** Manual name, then the agent's title, then the first question, then the runtime. */
function taggedTitle(tab: AgentTab, items: readonly Item[]): string {
  const own = RUNTIMES.some(runtime => runtime.label === tab.label) ? '' : tab.label
  return (tab.renamed && own) || tab.title || (isCutName(own) ? labelOf(items) : '') || own || labelOf(items) || runtimeOf(tab.runtime ?? DEFAULT_RUNTIME_ID).label
}

/** Session title as plain text. */
// eslint-disable-next-line react-refresh/only-export-components
export function sessionTitle(tab: AgentTab, items: readonly Item[] = NO_ITEMS): string {
  return messageWords(taggedTitle(tab, items)) || uiText("(파일)")
}

/** Live conversation once the session was opened here, otherwise its saved preview. */
function useSessionItems(id: string, store: SessionItems, saved: Item[] | null): Item[] {
  return useSyncExternalStore(store.subscribe, () => store.get(id)) ?? saved ?? NO_ITEMS
}

type SessionSource = {
  tab: AgentTab
  store: SessionItems
  /** Turns read from the account transcript for sessions this view has not opened. */
  saved: Item[] | null
  onRename: (id: string, title: string) => void
}

/** Session name that turns into a text field when pressed. An empty name returns naming to the agent. */
function AgentSessionTitle({ tab, store, saved, onRename, className = '' }: SessionSource & { className?: string }) {
  const items = useSessionItems(tab.id, store, saved)
  const title = sessionTitle(tab, items)
  const [draft, setDraft] = useState<string | null>(null)
  const finish = (save: boolean) => {
    if (draft === null) return
    setDraft(null)
    if (save && draft.trim() !== title) onRename(tab.id, draft)
  }
  if (draft === null) return <button type="button" data-agent-session-title data-tip={uiText("눌러서 제목 수정")} onClick={() => setDraft(title)}
    className={`min-w-0 truncate rounded text-left hover:underline focus-visible:outline-2 focus-visible:outline-accent ${className}`}><AgentMessageTags text={taggedTitle(tab, items)} /></button>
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

/** Runtime icon that also carries the session's state. */
function AgentSessionIcon({ tab, info, state }: { tab: AgentTab; info?: AgentTabInfo; state: BubbleState | null }) {
  const runtime = runtimeOf(info?.pendingRuntime ?? tab.runtime ?? DEFAULT_RUNTIME_ID)
  const color = state === 'awaitingApproval' ? 'text-orange-500' : state === 'running' ? 'agent-tab-working text-accent' : state === 'failed' ? 'text-danger' : 'text-ink-secondary'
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

/** Icon and name at the start of an open session's toolbar. */
export function AgentSessionHeading({ info, ...source }: SessionSource & { info?: AgentTabInfo }) {
  const items = useSessionItems(source.tab.id, source.store, source.saved)
  return <div className="flex min-w-0 items-center gap-1.5 text-xs">
    <AgentSessionIcon tab={source.tab} info={info} state={sessionState(items, info)} />
    <AgentSessionTitle {...source} className="font-medium text-ink" />
  </div>
}

/** Speech bubble whose tail points at its speaker's top corner. */
function Bubble({ speaker, children }: { speaker: 'user' | 'agent'; children: ReactNode }) {
  return <p data-agent-session-bubble={speaker} className={`relative w-fit max-w-full rounded-lg px-2 py-1 leading-[18px] text-ink before:absolute before:top-0 before:size-2 before:bg-inherit ${speaker === 'user'
    ? 'ml-auto rounded-tr-none bg-surface-hover before:-right-1.5 before:[clip-path:polygon(0_0,100%_0,0_100%)]'
    : 'rounded-tl-none bg-surface-raised before:-left-1.5 before:[clip-path:polygon(0_0,100%_0,100%_100%)]'}`}>
    <span className={speaker === 'user' ? 'block truncate' : 'line-clamp-2 break-words [overflow-wrap:anywhere]'}>{children}</span>
  </p>
}

function SessionCard({ index, info, open, highlighted, dragging, dropTarget, style, cellRef, dragProps, onOpen, onCompose, onClose, workspacePath, queues, ...source }: SessionSource & {
  workspacePath: string | null
  queues: SessionStore<WaitingMessage[] | null>
  index: number
  info?: AgentTabInfo
  open: boolean
  /** The floating composer belongs to this session. */
  highlighted: boolean
  dragging: boolean
  dropTarget: boolean
  style?: CSSProperties
  cellRef: (element: HTMLElement | null) => void
  dragProps: React.HTMLAttributes<HTMLElement>
  onOpen: () => void
  onCompose: () => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const { tab } = source
  const items = useSessionItems(tab.id, source.store, source.saved)
  const { question, answer } = info?.card ?? lastExchange(items)
  const state = sessionState(items, info)
  const title = sessionTitle(tab, items)
  const reply = plainText(answer)
  const asked = info?.card ? question !== null : items.some(item => item.kind === 'user')
  const element = useRef<HTMLLIElement>(null)
  useEffect(() => { if (highlighted) element.current?.scrollIntoView({ block: 'nearest' }) }, [highlighted])
  return <li ref={node => { element.current = node; cellRef(node) }} data-agent-session-card={tab.id} data-highlighted={highlighted || undefined} style={style}
    onContextMenu={event => event.preventDefault()}
    className={`group relative isolate flex min-w-0 flex-col gap-1.5 overflow-hidden rounded-lg border bg-surface p-2 text-xs select-none [-webkit-touch-callout:none] ${
      highlighted ? 'border-edge shadow-[0_0_8px_1px] shadow-accent/45' : dropTarget ? 'border-dashed border-accent' : 'border-edge hover:border-edge-bright'} ${dragging ? 'z-10 opacity-80 shadow-lg' : ''}`}>
    <button type="button" {...dragProps} data-agent-session-open data-numbered-tab aria-current={open || undefined} onClick={onOpen} aria-label={uiText("{p0} 대화 열기", { p0: title })}
      className="absolute inset-0 rounded-lg hover:bg-surface-raised/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent" />
    <div className="pointer-events-none relative flex h-6 shrink-0 items-center gap-1.5">
      <AgentSessionIcon tab={tab} info={info} state={state} />
      {!info?.busy && !info?.awaitingApproval && (info?.backgroundTasks ?? 0) > 0 && <span role="img" className="size-1.5 shrink-0 animate-pulse rounded-full bg-accent motion-reduce:animate-none"
        aria-label={uiText('백그라운드 작업 {p0}개 실행 중', { p0: info!.backgroundTasks })} title={uiText('백그라운드 작업 {p0}개 실행 중', { p0: info!.backgroundTasks })} />}
      <span className="flex min-w-0 flex-1"><AgentSessionTitle {...source} className="pointer-events-auto font-medium text-ink" /></span>
      <span data-agent-session-number className="shrink-0 tabular-nums text-ink-muted">{index + 1}</span>
      <button type="button" onClick={onClose} aria-label={uiText("세션 닫기")} data-tip={uiText("세션 닫기")}
        className="pointer-events-auto -mr-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
        <Xmark width={14} height={14} aria-hidden="true" />
      </button>
    </div>
    <div className="pointer-events-none relative flex min-h-0 flex-1 flex-col gap-1.5 px-1.5">
      {asked && <Bubble speaker="user">{question ? <AgentMessageTags text={question.slice(0, 5 * PREVIEW_CHARS)} clean={cleanText} /> : uiText("(파일)")}</Bubble>}
      {(reply || state) && <div className="pr-12"><Bubble speaker="agent">
        {state === 'awaitingApproval' ? BUBBLE_LABEL.awaitingApproval : reply || (state === 'running' ? '…' : BUBBLE_LABEL[state ?? 'done'])}
      </Bubble></div>}
      {!asked && !reply && !state && <p className="m-auto text-ink-muted">{t('agent.emptyConversation')}</p>}
    </div>
    <div className="absolute bottom-1.5 right-1.5 flex">
    <AgentSessionWaiting tab={tab} workspacePath={workspacePath} store={queues} />
    <button type="button" onClick={onCompose} aria-pressed={highlighted} aria-label={uiText("메시지 입력")} data-tip={uiText("메시지 입력")} data-agent-session-compose
      className={`flex h-7 w-7 items-center justify-center rounded focus-visible:outline-2 focus-visible:outline-accent ${highlighted ? 'bg-accent text-ink-on-accent' : 'text-ink-secondary hover:bg-surface-hover hover:text-ink'}`}>
      <ChatBubbleEmpty width={16} height={16} aria-hidden="true" />
    </button>
    </div>
  </li>
}

/** Every session of the project as one numbered card. Main view of the agent panel. */
export function AgentSessionGrid({ tabs, workspacePath, queues, infos, store, savedItems, openId, composingId, onOpen, onCompose, onClose, onRename, onReorder, onAdd }: {
  tabs: AgentTab[]
  workspacePath: string | null
  queues: SessionStore<WaitingMessage[] | null>
  infos: Record<string, AgentTabInfo>
  store: SessionItems
  savedItems: (tab: AgentTab) => Item[] | null
  /** Session whose conversation or composer is showing. */
  openId: string | null
  composingId: string | null
  onOpen: (id: string) => void
  onCompose: (id: string) => void
  onClose: (id: string) => void
  onRename: (id: string, title: string) => void
  onReorder: (from: number, to: number) => void
  onAdd: () => void
}) {
  const { drag, registerCell, getTileProps, consumeClick } = useGridDrag({ enabled: tabs.length > 1, onMove: onReorder })
  const gridRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid || !composingId) return
    const card = grid.querySelector<HTMLElement>('[data-agent-session-card][data-highlighted]')
    const composer = grid.closest('[data-dock-inline-body]')?.querySelector<HTMLElement>('[data-agent-session-host="composer"] [data-agent-composer]')
    if (!card || !composer) return

    const reveal = () => {
      const bounds = grid.getBoundingClientRect()
      if (!bounds.height) return
      const zoom = workspaceZoomRatio()
      const bottom = composer.getBoundingClientRect().top
      const gap = parseFloat(getComputedStyle(grid).paddingTop)
      grid.style.paddingBottom = `${Math.ceil(Math.max(0, bounds.bottom - bottom) / zoom) + gap}px`
      const rect = card.getBoundingClientRect()
      const toTop = (rect.top - bounds.top) / zoom - gap
      const toBottom = (rect.bottom - bottom) / zoom + gap
      // Keep the title visible when the keyboard leaves less than one card of space.
      grid.scrollTop += Math.min(toTop, Math.max(0, toBottom))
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
  }, [composingId])

  const openByNumber = (event: ReactKeyboardEvent<HTMLElement>) => {
    // Keys pressed in a card's popup bubble here through React although it lives outside the grid.
    if (!event.currentTarget.contains(event.target as Node)) return
    if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !/^[1-9]$/.test(event.key)) return
    const tab = tabs[Number(event.key) - 1]
    if (!tab) return
    event.preventDefault()
    onCompose(tab.id)
  }
  if (!tabs.length) return <div data-agent-session-grid className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-xs text-ink-muted">
    <p>{uiText("열린 세션이 없습니다")}</p>
    <button type="button" onClick={onAdd} className="rounded bg-accent px-3 py-1.5 font-medium text-ink-on-accent hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">{uiText("새 세션")}</button>
  </div>
  return <HoverTipLayer className="flex min-h-0 flex-1 flex-col">
    <div ref={gridRef} data-agent-session-grid tabIndex={-1} onKeyDown={openByNumber} className="@container min-h-0 flex-1 overflow-y-auto p-2 outline-none">
      <ul className="grid auto-rows-[7.75rem] grid-cols-[repeat(auto-fill,minmax(min(100%,10.5rem),1fr))] gap-2 max-md:@max-md:grid-cols-2 @2xl:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]">
        {tabs.map((tab, index) => <SessionCard key={tab.id} tab={tab} index={index} info={infos[tab.id]} workspacePath={workspacePath} queues={queues} store={store} saved={savedItems(tab)}
          open={tab.id === openId} highlighted={tab.id === composingId}
          dragging={drag?.slot === index} dropTarget={!!drag && drag.target === index && drag.slot !== index}
          style={drag?.slot === index ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : undefined}
          cellRef={registerCell(index)} dragProps={getTileProps(index)}
          onOpen={() => { if (!consumeClick()) onOpen(tab.id) }} onCompose={() => onCompose(tab.id)} onClose={() => onClose(tab.id)} onRename={onRename} />)}
      </ul>
    </div>
  </HoverTipLayer>
}
