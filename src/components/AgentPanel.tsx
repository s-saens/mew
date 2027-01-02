import { externalTabPath } from '../utils/externalFiles'
import { useWorkspaceApi, WorkspaceApiProvider } from '../api/workspace-api-context'
import { ApiResponseError } from '../api/response'
import { useWorkspaceDesktop, useWorkspaceView } from '../workspace/workspace-view-context'
import { useAgentControlSelection } from '../hooks/use-agent-control-selection'
import { useAgentPromptFeedback } from '../hooks/use-agent-prompt-feedback'
import { HeaderSelect } from './agent-header-select'
import { ComposerRuntimeButton } from './agent-composer-choice'
import { AgentComposerAddMenu } from './agent-composer-add-menu'
import { AntigravityInstructionPrompt } from './antigravity-instruction-prompt'
import { AgentReplyLink, AgentReplyPreview } from './agent-reply-preview'
import { agentBubbleId, agentReplyReference } from '../utils/agent-replies'
import { splitTurnChildren } from '../utils/agent-turn-parts'
import type { AgentReplyReference } from '../../shared/agent-reply'
import { usesTouchKeyboard } from '@mew/ui/virtual-keyboard'
import { useAntigravityInstructions } from '../hooks/use-antigravity-instructions'
import { useAgentInputDraft } from '../hooks/use-agent-input-draft'
import { useRuntimeInstall } from '../hooks/use-runtime-install'
import { RuntimeUpdateAction, useRuntimeUpdates } from './runtime-update-actions'
import { AgentAttachmentIcon } from './agent-attachment-icon'
import { AgentEmptyHistory, AgentHistoryRows, AgentHistorySearchForm, useAgentHistorySearch, useHistoryQueryInput } from './agent-history-list'
import { AgentDocumentTag, AgentProjectTag } from './agent-document-tag'
import { AgentMessageTags } from './agent-message-tags'
import { attachmentKind, conversationAttachments, documentReferenceTokens, projectReferenceTokens, questionCopyText, replaceComposerAttachmentToken, uploadedAttachmentTokens, withoutAttachmentTokens } from '../utils/agent-attachments'
import { AgentMediaPreviewDialog } from './agent-media-preview-dialog'
import { AgentMediaPrepDialog } from './AgentMediaPrepDialog'
import { prepMediaKind } from '../utils/agent-media-compress'
import { scopedBrowserStorage } from '@mew/ui/browser-storage-scope'
import { workspaceViewportBottom } from '../utils/workspace-viewport'
import { workspaceZoomRatio } from '../utils/workspace-zoom'
import { isMewTransportSuspended } from '../utils/remote-transport.ts'
import { agentRecoveryDelay } from '../utils/recovery-policy'
import { AgentConnectionWatch } from '../utils/agent-connection-watch.ts'
import { createAgentTabsSync } from '../utils/agent-tabs-sync.ts'
import { PanelCloseButton } from './panel-close-button'
import { TabActionMenu } from './tab-action-menu'
import { ConfirmDialog, DialogFrame, HoverTipLayer, PanelNotice, useUploadConfirmation, canAutoFocusInput } from '@mew/ui'
import { historyCacheKey, readHistoryCache, writeHistoryCache, readQueueCache, writeQueueCache, type CachedQueue, type CachedHistory } from '../utils/agent-history-cache'
import { mergeHistoryPage, appendHistoryEventInPlace } from '../utils/agent-history-state'
import { useAgentWorkHistory } from '../hooks/use-agent-work-history'
import { useAgentMessageJump } from '../hooks/use-agent-message-jump'
import { AgentStartupQueue } from '../utils/agent-startup-queue'
import { AgentStartupQueueView } from './agent-startup-queue'
import { AgentQueueSettings } from './agent-queue-settings'
import { AgentCapacityRetryNotice } from './agent-capacity-retry-notice'
import { AgentBackgroundTasks } from './agent-background-tasks'
import { expandHistoryWork } from '../../shared/agent-history'
import type { HistoryPreview } from '../../shared/agent-history'
import { PanelTitle } from './panel-title'
import { AGENT_ATTACHMENT_PROJECT, AGENT_IMAGE_MIME_TYPES, MAX_AGENT_IMAGE_BYTES, normalizeAttachmentMimeType, type AgentAttachmentInput } from '../../shared/agent-attachment'
import { supportedSpeed, type FastMode } from '../../shared/agent-fast-mode'
import { panelModelState, splitModelVariant, usesCompositeEffort, modelVariantId, MODEL_EFFORT_CONFIG_ID } from '../../shared/codex-models'
import { WORKSPACE_PROJECT } from '../utils/active-project'
import { uuid } from '../utils/uuid'
import { uiText, getUiLocale } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import { createAgentNoticeTracker } from '../utils/mewcat-notification-rules'
import { clearActiveAgentView, publishMewcatNotice, resolveMewcatNotice, setActiveAgentView } from '../utils/mewcat-notifications'
import { DockBody, DockGrip, DockInlineBody, DockPanel, useDock, useDockBodyVisible } from './DockWorkspace'
import { writeBrowserStorage } from '@mew/ui/browser-storage'
import { AgentAuthPanel, type AuthActionFeedback } from './agent-auth-panel'
import { CopyButton } from './copy-button'
// 터미널•에이전트패널 — ACP 채팅과 탭별 tmux TUI·셸을 한 탭 체계에서 연다.
// **탭 하나가 세션 하나**다: 탭마다 자기 WS·자기 대화·서버 쪽 자식 프로세스를 하나씩 가진다.
// 대화 화면은 서버 이벤트에서 파생한다(접는 규칙은 utils/agentFold.ts). 브라우저 재진입 첫 화면은
// 탭별 이벤트 캐시가 그리고, 서버 replay가 오면 같은 세션의 최신 꼬리를 중복 없이 합친다.
// 정보줄(세션·토큰·턴 수)은 이벤트가 아니라 서버가 보내는 meta 스냅샷을 그대로 그린다.
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type CSSProperties,
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import { ArrowLeft, Flash, GitBranch, Maximize, NavArrowUp, RefreshDouble, Send as SendIcon, Square, Undo } from 'iconoir-react'
import { DEFAULT_AGENT_EXECUTION_OPTIONS, type AgentExecutionOptions } from '../../shared/agent-execution-options'
import type { WorktreePoolSummary, WorktreeSlotStatus } from '../../shared/worktree-pool'
import { AgentComposerToggles, worktreePendingLabel, type ComposerWorktreeToggle } from './agent-composer-toggles'
import { useAgentExecutionOptions } from '../hooks/use-agent-execution-options'
import { WorktreeSlotDialog } from './WorktreeSlotDialog'
import { AgentWorkProgress, AgentWorkDetails } from './agent-work-details.tsx'
import { AgentCommandBubble, AgentCommandPopup } from './agent-command-bubble'
import { AgentPermissionPrompt } from './agent-permission-prompt'
import { AgentLoadingBubbles, AgentReplyPending } from './agent-loading-bubbles'
import { useAgentCommands } from '../hooks/use-agent-commands'
import { useDictation } from '../hooks/use-dictation'
import { useAgentBubbleMotion } from '../hooks/use-agent-bubble-motion'
import { useAgentClearFeedback } from '../hooks/use-agent-clear-feedback'
import { useAgentEventState } from '../hooks/use-agent-event-state'
import { useAgentTabPreviews } from '../hooks/use-agent-tab-previews'
import { useScheduledPrompts } from '../hooks/use-scheduled-prompts'
import { commandTimeline } from '../utils/agent-command-timeline'
import { copyText, keepFocusOnPress, selectedPillTab, selectedTab, TabScrollArea, unselectedPillTab, unselectedTab, useDragReorder, useOverlayDismiss, useTabAutoScroll } from '@mew/ui'
import { useFocusedShortcutScope } from '@mew/shortcuts'
import { DeferredAgentTerminal as TmuxTerminal } from './deferred-agent-terminal'
import { useI18n } from '../i18n'
import type { TreeNode } from '@mew/editor'
import {
  agentMarkdownHrefFromClick,
  commandFromAgentMarkdownClick,
  copyTextFromAgentMarkdownClick,
  isAgentWorkspaceHref,
  markAgentMarkdownCopied,
  renderMarkdown,
} from '../utils/agentMarkdown'
import { clearAgentInputDraft, readAgentInputHistory, recordAgentInputHistory, writeAgentInputDraft } from '../utils/agentInputDrafts'
import {
  clearAgentEventCache,
  clearAgentTabCaches,
  mergeAgentReplay,
  pruneAgentLocalCaches,
} from '../utils/agentEventCache'
import { loadRuntimeOrder, preferredRuntime, RUNTIME_KEY, RUNTIME_ORDER_KEY } from '../utils/agent-runtime-options'
import { DEFAULT_RUNTIME_ID, RUNTIMES, isTerminalRuntime, orderAgentRuntimes, runtimeOf } from './agentRuntimes'
import { TerminalLauncher } from './TerminalLauncher'
import { type fetchAgentTabs, type WorkspaceClient, type AgentRuntimeStatus, type AgentAuthTerminalStatus, type AgentSessionClaim, type AgentCwdSuggestions, type AgentScheduledPrompt, type RegisteredProject, type SkillSummary } from '../api/client'
import type { MentionInputHandle } from './agent-composer-input'
import { MentionTextarea, type MentionFileSearch, type MentionOption, type TriggerOptionSet } from './MentionTextarea'
import { agentInputMentionOptions, agentInputProjectMentionOptions } from '../utils/agentInputMentions'
import { useAgentMentionTree } from '../hooks/use-agent-mention-tree'
import { cachedProjectCatalog, loadProjectCatalogProgressive } from './project-catalog-cache'
import { useSkillSuggestions } from './skill-suggestions-cache'
import { SessionTerminalPopup } from './SessionTerminalPopup'
import { RuntimeSettingsButton } from './RuntimeSettingsModal'
import { AgentAccountCard } from './AgentAccountCard'
import { AgentQuotaBattery } from './AgentQuotaBattery'
import { AgentUsageBar } from './AgentUsageBar'
import { AgentHarnessButtons } from './agent-harness-modal'
import { AgentPopupHost } from './agent-panel-popup'
import { AgentGuidanceButton } from './agent-guidance-settings'
import { SUBSCRIPTION_URLS } from '../../shared/agent-access'
import { AgentScheduleInput } from './agent-schedule-input'
import { AgentDictationButton } from './agent-dictation-button'
import { getAppRuntime } from '../runtime/app-runtime'
import { cachedAgentRuntimes, refreshAgentRuntimes, subscribeAgentRuntimes } from '../utils/agentPickerCache'
import { isPointInScrollbar } from '../utils/scrollbar-touch'
import { useGridDrag } from '../hooks/useGridDrag'
import { sessionIdOf, sessionIdsExcept, withAutoLabel, withRename, withSessionId, type AgentTab, type RequestedAgentTab } from '../utils/agentTabs'
import { agentTabStorageKey } from '../utils/agentTabStorage'
import {
  DEFAULT_AGENT_QUEUE_EDIT_HEIGHT,
  MIN_AGENT_QUEUE_EDIT_HEIGHT,
  agentInputMaxHeight,
  agentQueueEditMaxHeight,
  resizedHeightFromTop,
} from '../utils/agentInputLayout'
import {
  foldEvents,
  formatDuration,
  formatTurnEnd,
  formatTurnTimestamp,
  isTurnComplete,
  type AgentAuthState,
  type AgentAuthUrl,
  type AgentMessageSettings,
  type AgentEvent,
  type Item,
  type ModelState,
  type ModeState,
  type ThinkingState,
  type SessionInfo,
  type SessionMeta,
} from '../utils/agentFold'

import { AttachmentMediaEditor } from './AttachmentMediaEditor'
import { TabOverview } from './tab-overview'
import type { AgentTabPreview } from '../utils/agent-tab-previews'
import { createSessionStore } from '../utils/agent-session-items'
import { formatTime } from '../utils/agent-time'
import { waitingMessages, type WaitingMessage } from '../utils/agent-waiting-messages'
import { messageName, messageWords } from '../utils/agent-history-display'
import { AgentGridLayoutToggle, AgentSessionGrid, AgentSessionHeading, WorktreeSlotBadge, slotNotice, labelOf, projectSectionLabel, sessionTitle, type AgentGridSection, type AgentTabInfo as TabInfo } from './agent-session-grid'
import { AgentTeamPickerPopup, AgentTeamRunPopup, teamRunGridPreview } from './agent-team-panel'
import { AgentTeamSessionView } from './agent-team-session-view'
import { AgentTeamGlyph } from './agent-team-icons'
import { DEFAULT_TEAM_ICON, type AgentTeamConfig, type AgentTeamRun } from '../../shared/agent-teams'
import { CommandButtonMenu } from './CommandButtonMenu'
import { OtherProjectAgentSync, type OtherProjectSnapshot } from './other-project-agent-sync'
import { landingRepairBranch } from '../../shared/landing-repair'
import { landingRepairStatus } from './landing-repair-status'
import { BUBBLE_DOT, BUBBLE_LABEL, turnState } from './agent-bubble-state'
import type { AgentChoice } from '../../shared/agent-choice'
import { unresolvedOption, useAgentChoiceCatalog } from '../hooks/use-agent-choice-catalog'

/** ACP가 주는 이름은 영어다 — 아는 모드만 우리 말로 바꾸고 나머지는 그대로 쓴다 */
const MODE_LABEL: Record<string, string> = {
  get default() { return uiText("승인 필요") },
  get acceptEdits() { return uiText("편집 자동 승인") },
  get plan() { return uiText("계획만") },
  get dontAsk() { return uiText("묻지 않음(거절)") },
  get bypassPermissions() { return uiText("권한 무시") },
  // codex
  get 'read-only'() { return uiText("읽기만") },
  get auto() { return uiText("작업 폴더만") },
  get 'full-access'() { return uiText("전체 허용") },
  get agent() { return uiText("작업 폴더만") },
  get 'agent-full-access'() { return uiText("전체 허용") },
  // hermes
  get accept_edits() { return uiText("편집 자동 승인") },
  get dont_ask() { return uiText("묻지 않음(허용)") },
  // Mew가 승인 요청에 대신 답하는 전체 허용(ADR 0274)
  get 'mew-full-access'() { return uiText("전체 허용") },
}

const TABS_KEY = 'mew:agent-tabs'
/** 마지막으로 보던 탭 — 창을 다시 열거나 브라우저를 껐다 켜도 그 대화로 돌아온다 */
const ACTIVE_TAB_KEY = 'mew:agent-active-tab'

/** 0062 시절의 미선택 탭을 복원할 때만 쓰는 이전 이름. 새 UI에서는 만들지 않는다. */
const LEGACY_PENDING_TAB_LABEL = '새 대화'

// 새 탭은 반드시 서버에서 확인한 cwd가 있어야 한다. 복원 데이터 호환 때문에 AgentTab.cwd 자체는
// null을 허용하지만, 새 탭 생성 경로까지 허용하면 렌더 필터에서 빠져 빈 화면만 남는다.
const newTab = (runtime: string, label: string, cwd: string, preset?: AgentTab['preset']): AgentTab => ({
  id: Math.random().toString(36).slice(2, 10),
  label,
  runtime,
  cwd,
  ...(preset ? { preset } : {}),
})

/** One session over the grid: its whole conversation, or only its composer. `slide` marks a horizontal tab switch inside an open popup. */
type AgentSurface = { id: string; workspacePath: string | null; mode: 'chat' | 'composer'; origin?: string; slide?: -1 | 1 }

const NO_TREE: TreeNode[] = []
const sessionKey = (workspacePath: string | null | undefined, id: string) => `${workspacePath ?? ''}\0${id}`

/** Center of a session card as percentages of the agent panel body, so zoom cancels out. */
function sessionCardOrigin(panel: HTMLElement | null, id: string, workspacePath?: string | null): string | undefined {
  if (!panel) return undefined
  const card = (workspacePath
    ? panel.querySelector<HTMLElement>(`[data-agent-session-workspace="${CSS.escape(workspacePath)}"][data-agent-session-card="${CSS.escape(id)}"]`)
    : null) ?? panel.querySelector<HTMLElement>(`[data-agent-session-card="${CSS.escape(id)}"]`)
  if (!card) return undefined
  const panelRect = panel.getBoundingClientRect()
  const cardRect = card.getBoundingClientRect()
  if (!panelRect.width || !panelRect.height) return undefined
  const x = Math.max(0, Math.min(100, ((cardRect.left + cardRect.width / 2 - panelRect.left) / panelRect.width) * 100))
  const y = Math.max(0, Math.min(100, ((cardRect.top + cardRect.height / 2 - panelRect.top) / panelRect.height) * 100))
  return `${x.toFixed(2)}% ${y.toFixed(2)}%`
}

const isDesktop = () => window.matchMedia('(min-width: 768px)').matches

/** 소프트 키보드를 띄우는 요소 — 여기 포커스가 남아 있으면 엉뚱한 탭에도 키보드가 딸려 온다 */
const KEYBOARD_OWNER = 'textarea, input, [contenteditable="true"]'

// Earlier versions persisted 180 even when the user never resized the composer.
const LEGACY_DEFAULT_AGENT_INPUT_HEIGHT = 180
const AGENT_INPUT_HEIGHT_KEY = 'mew:agent-input-height'
/** A conversation hidden and idle this long returns to the unopened state; see process-memory "Hidden tabs". */
const HIDDEN_TAB_RELEASE_MS = 30 * 60_000
/** 모바일 visualViewport 경계의 반올림·키보드 액세서리 영역을 피하는 하단 안전 간격. */
const MOBILE_AGENT_INPUT_BOTTOM_GUARD_PX = 8
function initialAgentInputHeight() {
  try {
    const value = scopedBrowserStorage().getItem(AGENT_INPUT_HEIGHT_KEY) ?? ''
    const fixed = value.startsWith('fixed:')
    const saved = Number(fixed ? value.slice(6) : value)
    if (Number.isFinite(saved) && saved > 0 && (fixed || saved !== LEGACY_DEFAULT_AGENT_INPUT_HEIGHT)) {
      return saved
    }
  } catch { /* localStorage를 쓸 수 없어도 기본 높이로 연다 */ }
  return 0
}

function ResizableQueueTextarea({
  active,
  value,
  onChange,
  onKeyDown,
  label,
  onOpenFile,
  onOpenProject,
  options,
  triggers,
  searchFiles,
  onTriggerChange,
}: {
  active: boolean
  value: string
  onChange: (value: string) => void
  onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void
  label: string
  onOpenFile: OpenWorkspaceFile
  onOpenProject?: (workspacePath: string) => void
  options: MentionOption[]
  triggers: TriggerOptionSet[]
  searchFiles?: MentionFileSearch
  onTriggerChange: (trigger: string | null) => void
}) {
  useUiLocale()
  const containerRef = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(DEFAULT_AGENT_QUEUE_EDIT_HEIGHT)
  const resizeCleanupRef = useRef<(() => void) | null>(null)

  const maxHeight = () => {
    const sessionHeight = containerRef.current
      ?.closest<HTMLElement>('[data-agent-session]')
      ?.getBoundingClientRect().height
      ?? window.visualViewport?.height
      ?? window.innerHeight
    return agentQueueEditMaxHeight(sessionHeight)
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    resizeCleanupRef.current?.()

    const pointerId = event.pointerId
    const startY = event.clientY
    const startHeight = containerRef.current?.getBoundingClientRect().height ?? height
    const limit = maxHeight()
    const previousCursor = document.body.style.cursor
    const previousUserSelect = document.body.style.userSelect
    document.body.style.cursor = 'row-resize'
    document.body.style.userSelect = 'none'

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return
      setHeight(resizedHeightFromTop(startHeight, startY, moveEvent.clientY, MIN_AGENT_QUEUE_EDIT_HEIGHT, limit))
    }
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousUserSelect
      if (resizeCleanupRef.current === cleanup) resizeCleanupRef.current = null
    }
    const onEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId === pointerId) cleanup()
    }
    resizeCleanupRef.current = cleanup
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }

  const resizeWithKeyboard = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const delta = event.key === 'ArrowUp' ? 12 : -12
    setHeight((current) => Math.min(maxHeight(), Math.max(MIN_AGENT_QUEUE_EDIT_HEIGHT, current + delta)))
  }

  useEffect(() => () => resizeCleanupRef.current?.(), [])

  return (
    <div ref={containerRef} className="relative min-w-0 flex-1" style={{ height: `${height}px` }}>
      <div
        role="separator"
        aria-label={uiText("{p0} 높이 조절", { p0: label })}
        aria-orientation="horizontal"
        aria-valuemin={MIN_AGENT_QUEUE_EDIT_HEIGHT}
        aria-valuemax={maxHeight()}
        aria-valuenow={Math.round(height)}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={resizeWithKeyboard}
        className="group absolute inset-x-0 -top-1.5 z-20 h-3 cursor-row-resize touch-none outline-none"
        title={uiText("끌어서 편집칸 높이 조절")}
      >
        <span className="pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-transparent group-hover:bg-accent group-focus-visible:bg-accent" />
      </div>
      <div className="h-full" onKeyDownCapture={onKeyDown}>
      <MentionTextarea
        imageCapable
        mentionsEnabled={active}
        autoFocus={canAutoFocusInput()}
        submitHint={label}
        value={value}
        onChange={onChange}
        onOpenFile={onOpenFile}
        onOpenProject={onOpenProject}
        options={options}
        triggers={triggers}
        searchFiles={searchFiles}
        onTriggerChange={onTriggerChange}
        maxResults={Infinity}
        style={{ height: '100%' }}
        className="h-full w-full resize-none rounded bg-surface-raised px-2 py-1 text-xs text-ink outline-none"
      />
      </div>
    </div>
  )
}

/**
 * 이 창에서 모바일 키보드를 띄우는 건 채팅 입력칸 하나뿐이다.
 *
 * 크로미움은 편집 가능한 요소에 포커스가 남아 있으면 버튼 탭까지 "키보드를 다시 띄워 달라"로 받아,
 * 뒤로가기로 내려둔 키보드를 도로 올린다. keepFocusOnPress가 버튼 탭에서 포커스를 지켜 주기 때문에
 * (그래야 click이 안 사라진다 — 그 주석 참고) 창 뒤에 깔린 에디터나 이 창의 입력칸이 포커스를 쥔 채로
 * 남고, 접기·펼치기 같은 버튼만 눌러도 키보드가 올라온다. 그래서 눌린 뒤에 포커스를 떼어 낸다.
 *
 * 떼는 시점이 둘로 갈리는 이유: 입력칸을 mousedown에서 떼면 키보드가 내려가며 레이아웃이 커지고
 * 버튼이 손가락 밑에서 밀려나 click이 통째로 사라진다. 그래서 **창 안 입력칸은 click이 끝난 뒤**,
 * 창 밖(에디터·터미널)은 곧바로 뗀다. 데스크톱은 손대지 않는다 — 키보드도 없고, 옆에서 버튼 하나
 * 눌렀다고 쓰던 문서의 커서가 날아가면 안 된다.
 */
function dropOutsideFocus(e: MouseEvent<HTMLDivElement>) {
  keepFocusOnPress(e)
  if (isDesktop()) return
  const active = document.activeElement
  if (active instanceof HTMLElement && !e.currentTarget.contains(active)) active.blur()
}

/** 창 안 버튼을 누른 뒤 입력칸의 포커스를 뗀다 — data-keep-keyboard(입력줄)는 예외로 그대로 둔다 */
function dropInputFocusAfterPress(e: MouseEvent<HTMLDivElement>) {
  if (isDesktop()) return
  const target = e.target
  if (!(target instanceof Element) || !target.closest('button') || target.closest('[data-keep-keyboard]')) return
  const active = document.activeElement
  // 버튼 자신은 놔둔다 — 키보드로 Tab·Enter 하는 사람의 포커스까지 날려 버리면 안 된다
  if (active instanceof HTMLElement && active.matches(KEYBOARD_OWNER)) active.blur()
}

/**
 * 말풍선 본문은 접기 버튼 안에 있다 — 글자를 끌어 고른 뒤 손을 떼면 그 click이 버블을 접어 버린다.
 * 골라 둔 글자가 있으면 그 클릭은 "고르기의 끝"이지 "접기"가 아니다.
 */
function hasSelection(): boolean {
  return (window.getSelection()?.toString().length ?? 0) > 0
}

type AgentAttachment = {
  project: string
  mimeType: string
  /** 서버가 충돌을 피해 결정한 실제 경로 — 프롬프트에는 이 값만 보낸다. */
  relPath: string
  /** 확장자는 접근성 이름과 기존 큐 메타데이터에 사용한다. */
  extension: string
  /** 사진 태그는 전송 전에도 원본을 크게 확인할 수 있다. */
  isImage: boolean
  /** Codex가 볼 수 있는 사진은 파일 경로와 함께 바이트도 ACP로 보낸다. */
  image?: { data: string; mimeType: string }
}

type QueuedEdit = { index: number; text: string; original: string; attachments: AgentAttachment[]; settings: AgentMessageSettings }

type StartupPrompt = {
  type: 'prompt'; text: string; displayText: string
  reply?: AgentReplyReference
  images: { data: string; mimeType: string }[]
  imageRefs: { path: string; mimeType: string }[]
  attachments: AgentAttachmentInput[]; skills: string[]; settings: AgentMessageSettings
}

function filesInDraft(text: string, files: AgentAttachment[]): AgentAttachment[] {
  return uploadedAttachmentTokens(text).map(ref => files.find(file => file.project === ref.project && file.relPath === ref.path)
    ?? { project: ref.project, relPath: ref.path, mimeType: '', extension: attachmentExtension(ref.path), isImage: attachmentKind('', ref.path) === 'image' })
    .filter((file, index, files) => files.findIndex(other => other.project === file.project && other.relPath === file.relPath) === index)
}

function queuedPromptText(text: string, files: { project: string; path: string }[]): string {
  const legacyRefs = files.map(file => `[[${file.project}:${file.path}]]`).filter(token => !text.includes(token))
  return text + legacyRefs.join('')
}

function queuedAttachmentInput(file: AgentAttachment): AgentAttachmentInput {
  return { project: file.project, path: file.relPath, mimeType: file.mimeType, image: file.image }
}

function previewableMediaKind(file: Pick<AgentAttachment, 'mimeType' | 'relPath' | 'isImage'>): 'image' | 'video' | 'audio' | null {
  if (file.isImage) return 'image'
  const kind = attachmentKind(file.mimeType, file.relPath)
  return kind === 'image' || kind === 'video' || kind === 'audio' ? kind : null
}

function attachmentFileUrl(
  file: Pick<AgentAttachment, 'project' | 'relPath'>,
  api: Pick<WorkspaceClient, 'agentAttachmentUrl' | 'rawUrl'>,
): string {
  return file.project === AGENT_ATTACHMENT_PROJECT ? api.agentAttachmentUrl(file.relPath) : api.rawUrl(file.relPath, file.project)
}

function AgentAttachmentTag({ attachment, onPreview }: {
  attachment: AgentAttachment
  onPreview: (file: AgentAttachment) => void
}) {
  const api = useWorkspaceApi()
  const mediaKind = previewableMediaKind(attachment)
  const name = attachment.relPath.split('/').pop() ?? attachment.relPath
  const previewLabel = mediaKind === 'video'
    ? uiText('{p0} 동영상 미리보기', { p0: name })
    : mediaKind === 'audio'
      ? uiText('{p0} 음성 미리보기', { p0: name })
      : uiText('{p0} 사진 미리보기', { p0: name })
  const previewTitle = mediaKind === 'video'
    ? uiText('동영상 미리보기')
    : mediaKind === 'audio'
      ? uiText('음성 미리보기')
      : uiText('사진 미리보기')
  return (
    <span data-agent-attachment data-agent-copy-token={`[[${attachment.project}:${attachment.relPath}]]`} title={name} className="mx-0.5 inline-flex h-6 items-center rounded-md bg-surface p-1 align-middle text-xs text-ink-secondary">
      {mediaKind ? <button type="button" onClick={() => onPreview(attachment)}
        className="flex h-4 items-center justify-center rounded hover:text-ink focus-visible:outline-2 focus-visible:outline-accent" aria-label={previewLabel} title={previewTitle}>
        <AgentAttachmentIcon mimeType={attachment.mimeType} path={attachment.relPath} />
      </button> : <a href={attachmentFileUrl(attachment, api)} target="_blank" rel="noreferrer" aria-label={name} className="flex h-4 items-center justify-center rounded hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
        <AgentAttachmentIcon mimeType={attachment.mimeType} path={attachment.relPath} />
      </a>}
    </span>
  )
}

function agentMessageContent(text: string, files: AgentAttachment[], onPreview: (file: AgentAttachment) => void, onOpenFile: OpenWorkspaceFile, onOpenProject?: (workspacePath: string) => void): ReactNode[] {
  const content: ReactNode[] = []
  const referenced = new Set<AgentAttachment>()
  let from = 0
  const tokens = [
    ...uploadedAttachmentTokens(text).map(token => ({ ...token, kind: 'upload' as const })),
    ...documentReferenceTokens(text).map(token => ({ ...token, kind: 'document' as const })),
    ...projectReferenceTokens(text).map(token => ({ ...token, kind: 'project' as const })),
  ].sort((a, b) => a.from - b.from)
  for (const token of tokens) {
    content.push(withoutAttachmentTokens(text.slice(from, token.from)))
    if (token.kind === 'project') {
      content.push(<AgentProjectTag key={token.from} path={token.path} name={token.name} copyToken={token.token} onOpenProject={onOpenProject} />)
    } else {
      const file = files.find(file => file.project === token.project && file.relPath === token.path)
      if (file) referenced.add(file)
      if (file && token.title === undefined) {
        content.push(<AgentAttachmentTag key={token.from} attachment={file} onPreview={onPreview} />)
      } else content.push(<AgentDocumentTag key={token.from} project={token.project} path={token.path} title={token.title} copyToken={token.token} onOpenFile={onOpenFile} />)
    }
    from = token.to
  }
  content.push(withoutAttachmentTokens(text.slice(from)))
  for (const file of files) {
    if (!referenced.has(file)) content.push(<AgentAttachmentTag key={JSON.stringify([file.project, file.relPath])} attachment={file} onPreview={onPreview} />)
  }
  return content
}

function selectedAttachmentCopyText(range: Range): string | null {
  const findToken = (node: Node): HTMLElement | null => {
    const element = node.nodeType === 1 ? node as HTMLElement : node.parentElement
    return element?.closest<HTMLElement>('[data-agent-copy-token]') ?? null
  }
  const expanded = range.cloneRange()
  const startToken = findToken(expanded.startContainer)
  if (startToken) expanded.setStartBefore(startToken)
  const endToken = findToken(expanded.endContainer)
  if (endToken) expanded.setEndAfter(endToken)
  const fragment = expanded.cloneContents()
  const tokens = fragment.querySelectorAll<HTMLElement>('[data-agent-copy-token]')
  if (tokens.length === 0) return null
  const doc = range.startContainer.ownerDocument ?? document
  for (const element of tokens) {
    element.replaceWith(doc.createTextNode(element.dataset.agentCopyToken ?? ''))
  }
  return fragment.textContent ?? ''
}

const ATTACHMENT_EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/flac': 'flac',
  'audio/webm': 'weba',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/mpeg': 'mpeg',
  'video/avi': 'avi',
  'video/x-msvideo': 'avi',
  'application/pdf': 'pdf',
}

function attachmentExtension(path: string): string {
  const name = path.split('/').pop() ?? path
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : uiText("파일")
}

/** 캡처 프로그램은 Clipboard File의 이름을 빈 문자열이나 `blob`으로 주기도 한다. */
function namedAttachment(file: File): File {
  if (file.name && /\.[^./]+$/.test(file.name)) return file
  const extension = ATTACHMENT_EXTENSION_BY_MIME[normalizeAttachmentMimeType(file.type)] ?? 'bin'
  return new File([file], `clipboard-${Date.now()}.${extension}`, { type: file.type, lastModified: file.lastModified })
}

async function imageForAgent(file: File): Promise<AgentAttachment['image']> {
  const mimeType = normalizeAttachmentMimeType(file.type)
  if (!AGENT_IMAGE_MIME_TYPES.has(mimeType) || file.size > MAX_AGENT_IMAGE_BYTES) return undefined
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(uiText("사진을 읽지 못했습니다: {p0}", { p0: file.name || uiText("이름 없는 이미지") })))
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error(uiText("사진 데이터를 읽지 못했습니다")))
    reader.readAsDataURL(file)
  })
  return { data: dataUrl.slice(dataUrl.indexOf(',') + 1), mimeType }
}

function loadTabs(workspacePath: string | null): AgentTab[] {
  try {
    const key = agentTabStorageKey(TABS_KEY, workspacePath)
    const raw = scopedBrowserStorage().getItem(key)
    // 프로젝트 독립이던 이전 저장값은, 처음 완전히 식별된 루트 프로젝트 하나에만 귀속한다.
    // 그대로 두면 아직 탭이 없는 다음 프로젝트에도 같은 목록이 다시 나타난다.
    const legacy = raw === null && workspacePath ? scopedBrowserStorage().getItem(TABS_KEY) : null
    const saved: unknown = JSON.parse(raw ?? legacy ?? '[]')
    if (Array.isArray(saved)) {
      const tabs = saved.filter((entry): entry is AgentTab => {
        const tab = entry as AgentTab | null
        return typeof tab?.id === 'string' && typeof tab?.label === 'string'
          && (tab.cwd === undefined || tab.cwd === null || typeof tab.cwd === 'string')
      })
      if (tabs.length > 0) {
        // ADR 0062 이전 탭에는 runtime이 없다. 마지막으로 쓴 런타임을 한 번만 승격해
        // 기존 runtime+tab 세션 키와 히스토리를 보전한다. 새 탭은 여전히 미선택으로 만든다.
        const legacyRuntime = scopedBrowserStorage().getItem(RUNTIME_KEY)
        const migratedRuntime = RUNTIMES.some((runtime) => runtime.id === legacyRuntime) ? legacyRuntime! : DEFAULT_RUNTIME_ID
        const normalizedTabs = tabs.flatMap((tab) => {
          // 예전의 미선택 "새 대화" 탭은 이제 선택기 자체로 바뀌었으므로 복원하지 않는다.
          if (tab.runtime === null && tab.label === LEGACY_PENDING_TAB_LABEL) return []
          const sessionIds = tab.sessionIds && typeof tab.sessionIds === 'object'
            ? Object.fromEntries(Object.entries(tab.sessionIds).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
            : undefined
          const normalized = sessionIds && Object.keys(sessionIds).length > 0 ? { ...tab, sessionIds } : { ...tab, sessionIds: undefined }
          if (normalized.teamId) return [normalized]
          const upgraded = normalized.runtime === undefined ? { ...normalized, runtime: migratedRuntime } : normalized
          // Gemini 개인 계정 경로는 종료되어 런타임과 함께 제거됐다. 알 수 없는 옛 런타임도
          // fallback Claude 탭으로 바꾸지 않고 버린다 — 다른 CLI를 뜻없이 실행하면 안 된다.
          if (upgraded.runtime && !RUNTIMES.some((runtime) => runtime.id === upgraded.runtime)) return []
          // 선택만 하고 입력하지 않았던 이전 탭도 새 이름 규칙으로 한 번 승격한다.
          return upgraded.label === LEGACY_PENDING_TAB_LABEL && upgraded.runtime
            ? [{ ...upgraded, label: runtimeOf(upgraded.runtime).label, renamed: true }]
            : [upgraded]
        })
        if (legacy !== null) {
          if (writeBrowserStorage(key, JSON.stringify(normalizedTabs))) scopedBrowserStorage().removeItem(TABS_KEY)
        }
        return normalizedTabs
      }
    }
  } catch {
    /* 깨진 값이면 새 탭으로 시작한다 */
  }
  return []
}

function loadActiveTabId(tabs: AgentTab[], workspacePath: string | null): string | null {
  const key = agentTabStorageKey(ACTIVE_TAB_KEY, workspacePath)
  const stored = scopedBrowserStorage().getItem(key)
  const legacy = stored === null && workspacePath ? scopedBrowserStorage().getItem(ACTIVE_TAB_KEY) : null
  const activeId = stored ?? legacy
  if (legacy !== null) {
    if (activeId && tabs.some((tab) => tab.id === activeId) && writeBrowserStorage(key, activeId)) scopedBrowserStorage().removeItem(ACTIVE_TAB_KEY)
  }
  return activeId && tabs.some((tab) => tab.id === activeId) ? activeId : (tabs[0]?.id ?? null)
}

/** Saved previews of tabs not yet opened in this view, folded once per preview. */
const overviewPreviewItems = new WeakMap<AgentTabPreview, Item[]>()
function previewItems(preview: AgentTabPreview): Item[] {
  let items = overviewPreviewItems.get(preview)
  if (!items) overviewPreviewItems.set(preview, items = foldEvents(expandHistoryWork(preview.events), undefined, preview.start))
  return items
}

const nf = { format: (value: number) => new Intl.NumberFormat(getUiLocale()).format(value) }
/** 토큰 수는 자릿수가 길어 줄을 밀어낸다 — 1.2K·3.4M으로 줄인다(ko-KR은 '천·만'이 되므로 en-US) */
const tf = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

/** 몇 센트짜리 세션도 0으로 보이면 안 된다 — 1달러 밑은 세 자리까지 */
function formatUsd(cost: number): string {
  return cost < 1 ? `$${cost.toFixed(3)}` : `$${cost.toFixed(2)}`
}

function formatElapsed(iso: string | null, now: number): string {
  if (!iso) return ''
  const start = new Date(iso).getTime()
  if (Number.isNaN(start)) return ''
  const minutes = Math.max(0, Math.floor((now - start) / 60_000))
  if (minutes < 60) return uiText("{p0}분째", { p0: minutes })
  const hours = Math.floor(minutes / 60)
  return uiText("{p0}시간 {p1}분째", { p0: hours, p1: minutes % 60 })
}

function InfoRow({ label, value, title }: { label: string; value: string; title?: string }) {
  useUiLocale()
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="shrink-0 text-ink-muted">{label}</span>
      <span className="truncate text-right text-ink-secondary" title={title ?? value}>{value}</span>
    </div>
  )
}


type OpenWorkspaceFile = (project: string, path: string, line: number | null) => void

function handleMarkdownClick(e: MouseEvent<HTMLElement>, onOpenFile: OpenWorkspaceFile, resolveAgentFileLink: WorkspaceClient['resolveAgentFileLink'], onRunCommand?: (command: string, destination?: 'terminal') => void) {
  const terminal = e.target instanceof Element ? e.target.closest<HTMLButtonElement>('button[data-mew-terminal]') : null
  if (terminal) {
    e.preventDefault()
    e.stopPropagation()
    if (!terminal.disabled && terminal.dataset.mewTerminal) onRunCommand?.(terminal.dataset.mewTerminal, 'terminal')
    return
  }
  const command = commandFromAgentMarkdownClick(e.target)
  if (command !== null) {
    e.preventDefault()
    e.stopPropagation()
    onRunCommand?.(command)
    return
  }
  const text = copyTextFromAgentMarkdownClick(e.target)
  if (text !== null) {
    e.preventDefault()
    e.stopPropagation()
    void copyText(text).then((ok) => {
      if (ok) markAgentMarkdownCopied(e.target)
    })
    return
  }

  const href = agentMarkdownHrefFromClick(e.target)
  if (!href || !isAgentWorkspaceHref(href)) return
  e.preventDefault()
  e.stopPropagation()
  void resolveAgentFileLink(href)
    .then(({ target }) => {
      if (!target) return
      if ('external' in target) onOpenFile('.workspace', externalTabPath(target.path), target.line)
      else onOpenFile(target.project, target.path, target.line)
    })
    .catch(console.error)
}

function selectedSkillNames(text: string, skills: SkillSummary[]): string[] {
  const names = new Set(skills.map((skill) => skill.name))
  const selected = new Set<string>()
  for (const match of text.matchAll(/(^|\s)\/([A-Za-z0-9][A-Za-z0-9._-]*)/g)) {
    const name = match[2]
    if (names.has(name)) selected.add(name)
  }
  return [...selected]
}

type AgentControlCache = { models: ModelState | null; modes: ModeState | null; thinking: ThinkingState | null }
function agentControlCacheKey(runtime: string, tabId: string, cwd: string) {
  return `mew:agent-controls:${runtime}:${tabId}:${cwd}`
}
function readAgentControlCache(runtime: string, tabId: string, cwd: string): AgentControlCache {
  try {
    const saved = JSON.parse(scopedBrowserStorage().getItem(agentControlCacheKey(runtime, tabId, cwd)) ?? '') as Partial<AgentControlCache>
    return {
      models: saved.models && Array.isArray(saved.models.availableModels) && typeof saved.models.currentModelId === 'string' ? saved.models : null,
      modes: saved.modes && Array.isArray(saved.modes.availableModes) && typeof saved.modes.currentModeId === 'string' ? saved.modes : null,
      thinking: saved.thinking && Array.isArray(saved.thinking.options) && typeof saved.thinking.configId === 'string' && typeof saved.thinking.currentValue === 'string' ? saved.thinking : null,
    }
  } catch { return { models: null, modes: null, thinking: null } }
}
function writeAgentControlCache(runtime: string, tabId: string, cwd: string, patch: Partial<AgentControlCache>) {
  const current = readAgentControlCache(runtime, tabId, cwd)
  try { writeBrowserStorage(agentControlCacheKey(runtime, tabId, cwd), JSON.stringify({ ...current, ...patch })) } catch { /* 저장 공간이 없어도 선택기는 정상 동작한다 */ }
}


/**
 * 새 세션 창의 히스토리 버튼 — **누를 때 비로소** 목록을 물어본다(onOpen). 고르면 새 세션 칸으로 이어 연다.
 */
function SessionPicker({
  sessions,
  searching,
  searchError,
  takenIds,
  loadingClaims,
  onOpen,
  open,
  onOpenChange: setOpen,
  onSearch,
  onPick,
  onDelete,
}: {
  sessions: SessionInfo[] | null
  searching: boolean
  searchError: string | null
  /** 다른 탭이 이미 열어 둔 세션 — 같은 세션을 두 프로세스가 붙들면 전사가 엉킨다 */
  takenIds: string[]
  loadingClaims: boolean
  /** 드롭다운을 열었다 — 여기서 목록을 받아 온다 */
  onOpen: (query: string) => void | Promise<void>
  open: boolean
  onOpenChange: (open: boolean) => void
  onSearch: (query: string) => void
  onPick: (session: SessionInfo) => void
  onDelete?: (session: SessionInfo) => Promise<void> | void
}) {
  useUiLocale()
  const { t } = useI18n()
  const {
    searchInput,
    setSearchInput,
    setComposing,
    query,
    queryChanged,
    setRequestedQuery,
    submit,
  } = useHistoryQueryInput(open, onSearch)
  const pickerId = useId()
  const ref = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [panelSize, setPanelSize] = useState<{ width?: number; height?: number } | null>(null)
  const close = useCallback(() => setOpen(false), [setOpen])
  const startResize = useCallback((edge: 'right' | 'bottom' | 'corner', event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !panelRef.current) return
    event.preventDefault()
    event.stopPropagation()
    const rect = panelRef.current.getBoundingClientRect()
    const startX = event.clientX
    const startY = event.clientY
    const startWidth = rect.width
    const startHeight = rect.height
    const maxWidth = Math.max(240, window.innerWidth - rect.left - 8)
    const maxHeight = Math.max(160, window.innerHeight - rect.top - 8)
    const target = event.currentTarget
    target.setPointerCapture(event.pointerId)
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return
      setPanelSize(previous => ({
        width: edge === 'bottom'
          ? previous?.width
          : Math.round(Math.min(maxWidth, Math.max(240, startWidth + 2 * (moveEvent.clientX - startX)))),
        height: edge === 'right'
          ? previous?.height
          : Math.round(Math.min(maxHeight, Math.max(160, startHeight + 2 * (moveEvent.clientY - startY)))),
      }))
    }
    const onEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== event.pointerId) return
      target.removeEventListener('pointermove', onMove)
      target.removeEventListener('pointerup', onEnd)
      target.removeEventListener('pointercancel', onEnd)
      if (target.hasPointerCapture(endEvent.pointerId)) target.releasePointerCapture(endEvent.pointerId)
    }
    target.addEventListener('pointermove', onMove)
    target.addEventListener('pointerup', onEnd)
    target.addEventListener('pointercancel', onEnd)
  }, [])
  // Esc·모바일 뒤로가기가 패널 대신 이 드롭다운을 닫게 한다
  useOverlayDismiss(open && close)

  useEffect(() => {
    if (!open) return
    function onDown(e: PointerEvent) {
      // Portal menus and dialogs belong to the dropdown; interacting with them must not unmount it.
      if (e.target instanceof Element && e.target.closest('[role="dialog"], [role="menu"]')) return
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open, setOpen])

  return (
    <div ref={ref} className="text-xs">
      <button
        type="button"
        onClick={() => {
          if (!open) {
            setRequestedQuery(query)
            void onOpen(query)
          }
          setOpen(!open)
        }}
        aria-controls={open ? pickerId : undefined}
        aria-expanded={open}
        aria-label={uiText("히스토리")}
        title={uiText("히스토리")}
        data-agent-toolbar-history
        className={`flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 hover:bg-surface-hover ${
          open ? 'bg-surface-hover text-ink' : 'text-ink-secondary hover:text-ink'
        }`}
      >
        <HistoryGlyph />
        <span data-agent-toolbar-history-label>{uiText("히스토리")}</span>
      </button>
      {open && (
        <div
          ref={panelRef}
          id={pickerId}
          role="region"
          aria-label={uiText("지난 세션")}
          style={{ width: panelSize?.width, height: panelSize?.height }}
          className="absolute left-1/2 top-[50cqh] z-40 flex h-[min(42cqh,300px)] max-h-[calc(100cqh-4.5rem)] w-[min(92%,400px)] max-w-[calc(100%-1rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-edge-bright bg-surface-raised py-1 shadow-xl"
        >
          <AgentHistorySearchForm
            inputId={`${pickerId}-input`}
            value={searchInput}
            onChange={setSearchInput}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={(value) => { setComposing(false); setSearchInput(value) }}
            onSubmit={submit}
            className="shrink-0 border-b border-edge px-2.5 pb-2 pt-1"
          />
          <div className="min-h-0 flex-1 overflow-y-auto">
            {searchError && <div role="alert" className="px-2.5 py-1.5 text-danger">{t('agent.history.searchFailed')}</div>}
            {(searching || sessions === null || queryChanged) && <AgentLoadingBubbles label={t('common.loading')} compact />}
            {!searching && !queryChanged && !searchError && sessions?.length === 0 && (
              <div role="status" className="px-2.5 py-1.5 text-ink-muted">{query ? t('agent.history.noResults') : uiText("이 워크스페이스에 지난 세션이 없습니다.")}</div>
            )}
            {sessions && (
              <AgentHistoryRows
                sessions={sessions}
                takenIds={takenIds}
                loadingClaims={loadingClaims}
                queryChanged={queryChanged}
                onPick={(session) => {
                  onPick(session)
                  setOpen(false)
                }}
                onDelete={onDelete}
              />
            )}
          </div>
          <div
            data-agent-history-resize="right"
            aria-hidden="true"
            onPointerDown={(event) => startResize('right', event)}
            className="absolute bottom-2 right-0 top-0 z-10 w-1.5 cursor-ew-resize touch-none"
          />
          <div
            data-agent-history-resize="bottom"
            aria-hidden="true"
            onPointerDown={(event) => startResize('bottom', event)}
            className="absolute bottom-0 left-0 right-2 z-10 h-1.5 cursor-ns-resize touch-none"
          />
          <div
            data-agent-history-resize="corner"
            aria-hidden="true"
            onPointerDown={(event) => startResize('corner', event)}
            className="absolute bottom-0 right-0 z-20 h-3 w-3 cursor-nwse-resize touch-none"
          />
        </div>
      )}
    </div>
  )
}

/** 터미널 탭 줄. 에이전트 세션은 탭 대신 AgentSessionGrid의 칸으로 보인다. */
function TerminalTabBar({
  tabs,
  activeId,
  pickerOpen,
  onActivate,
  onAdd,
  onRename,
  onReorder,
  onCloseTab,
  onReopenTab,
  onClosePanel,
  group,
}: {
  group: string
  tabs: AgentTab[]
  activeId: string | null
  /** 선택기는 아직 저장되는 탭이 아니지만, 탭 줄에서는 `+`가 현재 탭처럼 선다. */
  pickerOpen: boolean
  onActivate: (id: string) => void
  onAdd: () => void
  onRename: (id: string, label: string) => void
  onReorder: (from: number, to: number) => void
  onCloseTab: (id: string) => void
  onReopenTab: () => boolean
  onClosePanel: () => void
}) {
  useUiLocale()
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  // 문서 탭·터미널 탭과 같은 훅 — 꾹 눌러 끌면 순서 바꾸기, 그냥 끌면 탭 줄 굴리기
  const [tabMenu, setTabMenu] = useState<{ id: string; x: number; y: number; trigger: HTMLElement } | null>(null)
  const scopeRef = useRef<HTMLDivElement>(null)
  useFocusedShortcutScope(scopeRef, {
    closeTab: () => { if (!activeId || pickerOpen) return false; onCloseTab(activeId); return true },
    newTab: () => { onAdd(); return true },
    reopenTab: onReopenTab,
  })
  const dock = useDock()
  const drag = useDragReorder({ onReorder, onDragStart: () => setTabMenu(null), immediateMouseDrag: true, onDragMove: (index, x, y) => { if (tabs[index]) dock?.preview(group, tabs[index].id, x, y) }, onDrop: (index, x, y) => { if (tabs[index]) dock?.drop(group, tabs[index].id, x, y) } })
  return (
    <div data-dock-tab-bar data-agent-tab-bar={group} tabIndex={-1} ref={scopeRef} className="flex h-9 shrink-0 items-center border-b border-edge bg-surface-deep">
      <DockGrip group={group} />
      {tabs.length > 0 && <TabOverview onSelect={onActivate} onReorder={onReorder}
        items={tabs.map(tab => {
          const runtime = runtimeOf(tab.runtime ?? DEFAULT_RUNTIME_ID)
          return { id: tab.id, label: tab.label, active: !pickerOpen && tab.id === activeId, icon: <runtime.Glyph /> }
        })} />}
      <TabScrollArea className="h-full min-w-0 flex-1" viewportClassName="flex h-full items-center">
        {tabs.length === 0 && <PanelTitle kind="terminal" />}
        {tabs.map((tab, i) => {
          // 새 탭 선택기가 열려 있으면 `+`가 가상 활성 탭이다. 직전 대화 탭을 함께 활성으로 보이지 않는다.
          const isActive = !pickerOpen && tab.id === activeId
          const runtime = runtimeOf(tab.runtime ?? DEFAULT_RUNTIME_ID)
          // 탭은 번호만 보인다. 기본 이름과 모두 같은 아이콘은 숨기고 직접 붙인 이름만 그린다.
          const name = RUNTIMES.some(item => item.label === tab.label) ? '' : tab.label
          return (
            <div
              key={tab.id}
              {...drag.getItemProps(i)}
              role="tab" tabIndex={0} aria-selected={isActive} aria-keyshortcuts="Shift+Enter F2" aria-label={`${name || runtime.label} ${i + 1}`}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return
                if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                  event.preventDefault(); event.stopPropagation()
                  const box = event.currentTarget.getBoundingClientRect()
                  setTabMenu({ id: tab.id, x: box.left, y: box.bottom, trigger: event.currentTarget })
                } else if (event.key === 'F2') { event.preventDefault(); setEditing({ id: tab.id, text: name }) }
                else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onActivate(tab.id) }
              }}
              draggable={false}
              onDragStart={(event) => { event.preventDefault(); event.stopPropagation() }}
              onClick={() => {
                if (drag.consumeClick()) return
                onActivate(tab.id)
              }}
              onDoubleClick={(event) => {
                if ((event.target as Element).closest('button,input')) return
                setEditing({ id: tab.id, text: name })
              }}
              onContextMenu={(e) => {
                e.preventDefault(); e.stopPropagation()
                if (drag.dragIndex !== null) return
                setTabMenu({ id: tab.id, x: e.clientX, y: e.clientY, trigger: e.currentTarget })
              }}
              className={`group flex h-full shrink-0 cursor-pointer items-center gap-1.5 border-r border-edge px-2.5 text-xs select-none [-webkit-touch-callout:none] ${
                isActive ? selectedTab : unselectedTab
              } ${drag.dragIndex === i ? 'opacity-70 ring-1 ring-inset ring-accent' : ''}`}
            >
              {editing?.id === tab.id ? (
                <input
                  autoFocus={canAutoFocusInput()}
                  value={editing.text}
                  onChange={(e) => setEditing({ id: tab.id, text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                      e.preventDefault(); e.stopPropagation(); setEditing(null)
                      return
                    }
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      onRename(tab.id, editing.text)
                      setEditing(null)
                    }
                  }}
                  onBlur={() => {
                    onRename(tab.id, editing.text)
                    setEditing(null)
                  }}
                  className="w-[9rem] rounded bg-surface px-1 text-xs text-ink outline-none select-text"
                  aria-label={uiText("탭 이름")}
                />
              ) : name && (
                <span
                  title={uiText("두 번 눌러 이름 고치기")}
                  className="max-w-[9rem] truncate"
                >
                  {name}
                </span>
              )}
              <span data-tab-position aria-hidden="true" className="pointer-events-none shrink-0 text-xs tabular-nums text-ink-muted">{i + 1}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onCloseTab(tab.id)
                }}
                className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-surface-hover hover:text-ink"
                aria-label={uiText("탭 닫기")}
              >
                ×
              </button>
            </div>
          )
        })}
        {tabs.length > 0 && <button
          type="button"
          onClick={onAdd}
          data-tab-scroll-active={pickerOpen}
          aria-pressed={pickerOpen}
          aria-current={pickerOpen ? 'page' : undefined}
          className={`flex h-full w-9 shrink-0 items-center justify-center border-r border-edge ${
            pickerOpen ? 'bg-surface-raised text-ink' : 'text-ink-secondary hover:bg-surface-raised hover:text-ink'
          }`}
          aria-label={uiText("새 탭")}
          title={uiText("새 탭")}
        >
          <PlusGlyph />
        </button>}
      </TabScrollArea>
      {tabMenu && tabs.some(tab => tab.id === tabMenu.id) && <TabActionMenu
        x={tabMenu.x} y={tabMenu.y}
        onClose={() => { setTabMenu(null); tabMenu.trigger.focus({ preventScroll: true }) }}
        onRename={() => {
          const tab = tabs.find(tab => tab.id === tabMenu.id)
          if (tab) setEditing({ id: tab.id, text: tab.label })
        }}
        onCloseTab={() => onCloseTab(tabMenu.id)}
        onMaximize={dock?.desktop ? () => { onActivate(tabMenu.id); dock.toggleMaximize(group) } : undefined}
        maximized={dock?.maximized === group}
      />}
      {(!dock || dock.desktop) && <PanelCloseButton onClick={onClosePanel} aria-label={uiText("터미널 닫기")} />}
    </div>
  )
}

/** 탭의 ACP cwd. 주소창처럼 Enter로 이동하며 실행 중인 작업은 끊지 못하게 잠근다. */
function AgentPathBar({
  cwd,
  workspaceCwd,
  busy,
  saving,
  error,
  sessionReady,
  showInfo,
  onClearSession,
  onToggleInfo,
  onCommit,
}: {
  cwd: string | null
  workspaceCwd: string | null
  busy: boolean
  saving: boolean
  error: string | null
  sessionReady: boolean
  showInfo: boolean
  onClearSession: () => void
  onToggleInfo: () => void
  onCommit: (path: string) => void
}) {
  const { fetchAgentCwdSuggestions } = useWorkspaceApi()
  useUiLocale()
  const [draft, setDraft] = useState(cwd ?? '')
  const [focused, setFocused] = useState(false)
  const [browsedPath, setBrowsedPath] = useState<string | null>(cwd)
  const [suggestions, setSuggestions] = useState<AgentCwdSuggestions | null>(null)
  const [suggestError, setSuggestError] = useState<string | null>(null)
  const [loadingSuggestions, setLoadingSuggestions] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const suggestionSeqRef = useRef(0)

  useEffect(() => {
    setDraft(cwd ?? '')
    setBrowsedPath(cwd)
  }, [cwd])
  const disabled = cwd === null || busy || saving

  const loadSuggestions = useCallback((input: string, entered: boolean) => {
    if (!cwd) return
    const seq = ++suggestionSeqRef.current
    setLoadingSuggestions(true)
    setSuggestError(null)
    void fetchAgentCwdSuggestions(input, cwd, entered)
      .then((result) => {
        if (suggestionSeqRef.current === seq) setSuggestions(result)
      })
      .catch((err: unknown) => {
        if (suggestionSeqRef.current !== seq) return
        setSuggestions(null)
        setSuggestError(err instanceof Error ? err.message : String(err))
        if (entered) setBrowsedPath(null)
      })
      .finally(() => {
        if (suggestionSeqRef.current === seq) setLoadingSuggestions(false)
      })
  }, [cwd, fetchAgentCwdSuggestions])

  useEffect(() => {
    if (!focused || disabled || !cwd) return
    const timer = window.setTimeout(() => loadSuggestions(draft, browsedPath === draft), 100)
    return () => clearTimeout(timer)
  }, [browsedPath, cwd, disabled, draft, focused, loadSuggestions])

  const enterDir = (path: string) => {
    setDraft(path)
    setBrowsedPath(path)
    if (canAutoFocusInput()) inputRef.current?.focus()
  }

  const openHere = () => {
    if (!disabled && draft.trim()) onCommit(draft)
  }

  const advanceWithKeyboard = () => {
    if (!cwd) return
    const input = draft
    const seq = ++suggestionSeqRef.current
    setLoadingSuggestions(true)
    setSuggestError(null)
    const explicitlyEntered = input.trim().endsWith('/')
    void fetchAgentCwdSuggestions(input, cwd, explicitlyEntered)
      .then((result) => {
        if (suggestionSeqRef.current !== seq) return
        setSuggestions(result)
        if (explicitlyEntered) {
          setDraft(result.directory)
          setBrowsedPath(result.directory)
          return
        }
        const first = result.dirs[0]
        if (first) enterDir(first.path)
        else setBrowsedPath(input)
      })
      .catch((err: unknown) => {
        if (suggestionSeqRef.current !== seq) return
        setSuggestError(err instanceof Error ? err.message : String(err))
        setSuggestions(null)
        setBrowsedPath(null)
      })
      .finally(() => {
        if (suggestionSeqRef.current === seq) setLoadingSuggestions(false)
      })
  }

  return (
    <div className="relative z-30 shrink-0">
      <div className="flex h-9 items-center gap-2 border-b border-edge bg-surface px-2">
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (workspaceCwd) onCommit(workspaceCwd)
          }}
          disabled={disabled || workspaceCwd === null || cwd === workspaceCwd}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink disabled:opacity-40"
          aria-label={uiText("워크스페이스 기본 경로에서 에이전트 열기")}
          title={uiText("워크스페이스 기본 경로로 돌아가기")}
        >
          <HomeGlyph />
        </button>
        <FolderGlyph />
        <input
          ref={inputRef}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value)
            setBrowsedPath(null)
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => window.setTimeout(() => setFocused(false), 0)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setFocused(false)
              event.currentTarget.blur()
              return
            }
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            // 자동완성으로 한 번 들어간 완성 경로에서 Enter를 다시 누르면 그 cwd로 세션을 연다.
            if (browsedPath === draft) return openHere()
            advanceWithKeyboard()
          }}
          disabled={disabled}
          aria-label={uiText("에이전트 작업 경로")}
          aria-expanded={focused}
          aria-controls="agent-cwd-suggestions"
          title={busy ? uiText("작업 중에는 경로를 바꿀 수 없습니다") : uiText("Enter: 폴더 안으로 · 다시 Enter 또는 →: 여기서 에이전트 열기")}
          placeholder={uiText("현재 워크스페이스 불러오는 중…")}
          className={`min-w-0 flex-1 bg-transparent font-mono text-xs outline-none disabled:cursor-not-allowed ${error ? 'text-danger' : 'text-ink-secondary focus:text-ink'}`}
        />
        {saving && <span className="shrink-0 text-[10px] text-ink-muted">{uiText("이동 중…")}</span>}
        {error && <span className="select-text max-w-[35%] shrink-0 truncate text-[10px] text-danger" title={error}>{error}</span>}
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClearSession}
          disabled={!sessionReady}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink disabled:opacity-40"
          aria-label={uiText("새 세션")}
          title={uiText("새 세션 시작 · 이전 대화는 히스토리에 보관")}
        >
          <HistoryGlyph />
        </button>
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onToggleInfo}
          disabled={!sessionReady}
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-surface-raised hover:text-ink disabled:opacity-40 ${showInfo ? 'bg-surface-raised text-ink' : 'text-ink-secondary'}`}
          aria-label={uiText("세션 정보")}
          title={uiText("세션 정보")}
        >
          <InfoGlyph />
        </button>
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={openHere}
          disabled={disabled || !draft.trim()}
          className="flex h-6 w-7 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink disabled:opacity-40"
          aria-label={uiText("이 경로에서 에이전트 열기")}
          title={uiText("이 경로에서 에이전트 열기")}
        >
          <ArrowGlyph />
        </button>
      </div>
      {focused && !disabled && (
        <div
          id="agent-cwd-suggestions"
          role="listbox"
          className="absolute inset-x-0 top-full max-h-64 overflow-y-auto border-b border-edge-bright bg-surface-raised py-1 shadow-xl"
          onMouseDown={(event) => event.preventDefault()}
        >
          {loadingSuggestions && !suggestions && <div className="px-3 py-2 text-xs text-ink-muted">{uiText("폴더 불러오는 중…")}</div>}
          {suggestError && <div className="select-text px-3 py-2 text-xs text-danger">{suggestError}</div>}
          {!loadingSuggestions && !suggestError && suggestions?.dirs.length === 0 && (
            <div className="px-3 py-2 text-xs text-ink-muted">{uiText("하위 폴더가 없습니다. Enter를 다시 누르거나 →로 이 경로를 여세요.")}</div>
          )}
          {suggestions?.dirs.map((dir, index) => (
            <button
              key={dir.path}
              type="button"
              role="option"
              aria-selected={index === 0}
              onClick={() => enterDir(dir.path)}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left font-mono text-xs hover:bg-surface-hover hover:text-ink ${index === 0 ? 'text-ink' : 'text-ink-secondary'}`}
            >
              <FolderGlyph />
              <span className="min-w-0 flex-1 truncate">{dir.name}</span>
              <span className="min-w-0 max-w-[65%] truncate text-[10px] text-ink-muted">{dir.path}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// 경로 변경 UI는 제거했지만, 탭 cwd 계약을 되살릴 때 쓸 입력·검증 경로는 이 컴포넌트에 남긴다.
// 현재는 렌더하지 않으므로 빌드가 이를 미사용 심볼로 판단하지 않게 명시한다.
void AgentPathBar

/**
 * 헤더 런타임 아이콘의 드롭다운 — 새 탭의 런타임 목록(RuntimePicker)과 같은 등록표·같은 설치 흐름을
 * 좁은 패널로 그린 것. 고르면 이 탭의 세션이 그 런타임으로 갈아탄다(ADR 0074 — 0062의
 * "탭 안에서 런타임 갈아타기 금지"를 다시 연다). 목록은 열 때 서버에서 한 번 읽는다.
 */
function NewAgentToolbar({ cwd, workspacePath, projectName, onOpenGuidanceFile, takenIds, refreshClaims, onResume, onClose }: {
  cwd: string | null
  workspacePath: string | null
  projectName?: string
  onOpenGuidanceFile?: (path: string) => void
  takenIds: string[]
  refreshClaims: () => Promise<void>
  onResume: (session: SessionInfo) => void
  onClose?: () => void
}) {
  const [open, setOpen] = useState(false)
  const { sessions, searchError, search, deleteSession } = useAgentHistorySearch(cwd)
  const [loadingClaims, setLoadingClaims] = useState(false)
  useUiLocale()
  return <div data-agent-new-toolbar data-agent-toolbar className="relative z-20 h-8 shrink-0 border-b border-edge bg-surface">
    <div data-agent-toolbar-row className={`flex h-full w-full items-center gap-2 px-3 ${onClose && !projectName ? 'justify-end' : 'justify-between'}`}>
      {onClose && projectName && <span data-agent-new-project className="min-w-0 truncate text-xs font-medium text-ink">{projectName}</span>}
      {/* The docked popup keeps only the close button (plus target project name for non-active projects); embedded panels keep history and toolbar tools. */}
      {!onClose && <SessionPicker open={open} onOpenChange={setOpen} sessions={sessions} searching={sessions === null}
        searchError={searchError} takenIds={takenIds} loadingClaims={loadingClaims} onSearch={search} onPick={onResume} onDelete={deleteSession}
        onOpen={async query => {
          setLoadingClaims(true)
          void search(query)
          try { await refreshClaims() } finally { setLoadingClaims(false) }
        }} />}
      <div data-agent-toolbar-right className="flex items-center gap-1">
        {!onClose && cwd && <AgentHarnessButtons cwd={cwd} />}
        {!onClose && onOpenGuidanceFile && <AgentGuidanceButton workspacePath={workspacePath} onOpenFile={onOpenGuidanceFile} />}
        {onClose && <HoverTipLayer className="-mr-2"><PanelCloseButton onClick={onClose} aria-label={uiText("닫기")} /></HoverTipLayer>}
      </div>
    </div>
  </div>
}

const SLOT_WAIT_NOTICE = '격리 슬롯을 기다리는 중입니다. 메시지를 보관하고 다시 시도합니다.'
const SLOT_FULL_NOTICE = '슬롯이 모두 사용 중이라 기다리는 중입니다. 메시지는 보관되어 있습니다.'
/** Failures that stay until someone acts, by server code. */
const SLOT_STOP_NOTICES: Partial<Record<string, Parameters<typeof uiText>[0]>> = {
  no_space: '디스크 공간이 부족해 격리 슬롯을 만들지 못했습니다. 메시지는 보관되어 있습니다.',
  no_permission: '격리 슬롯 폴더에 쓸 권한이 없습니다. 메시지는 보관되어 있습니다.',
  setup: '.gitignore에 /.worktrees/ 규칙을 추가하고 커밋해야 합니다. 메시지는 보관되어 있습니다.',
}

/** Changes that exist only in the slot. */
const holdsWork = (slot: WorktreeSlotStatus) => slot.state === 'in_use' && (slot.changedFiles.length > 0 || slot.aheadCommits > 0 || !!slot.landing && slot.landing.phase !== 'integrated')
const slotsById = (pool: WorktreePoolSummary | null | undefined): Record<string, WorktreeSlotStatus> => Object.fromEntries(pool?.slots.map(slot => [slot.slotId, slot]) ?? [])

function RuntimePicker({ canViewSessions, orphanSlots = [], onOpenSlot, onSelect }: {
  canViewSessions: boolean
  /** Slots still holding work whose session was closed. Passed only where no grid shows them. */
  orphanSlots?: WorktreeSlotStatus[]
  onOpenSlot?: (slotId: string) => void
  onSelect: (runtime: string) => void
}) {
  useUiLocale()
  const [statuses, setStatuses] = useState<AgentRuntimeStatus[] | null>(cachedAgentRuntimes)
  const installation = useRuntimeInstall()
  const [error, setError] = useState<string | null>(null)

  const updates = useRuntimeUpdates(true)
  const pickerRef = useRef<HTMLDivElement>(null)
  const [runtimeOrder, setRuntimeOrder] = useState(loadRuntimeOrder)
  const runtimes = orderAgentRuntimes(runtimeOrder)
  const reorder = (from: number, to: number) => {
    if (from < 0 || to < 0 || from >= runtimes.length || to >= runtimes.length || from === to) return
    const next = runtimes.map(runtime => runtime.id)
    next.splice(to, 0, next.splice(from, 1)[0])
    setRuntimeOrder(next)
    try { writeBrowserStorage(RUNTIME_ORDER_KEY, JSON.stringify(next)) } catch { /* 저장 실패 시에도 정렬은 유지한다. */ }
  }
  const drag = useDragReorder({ onReorder: reorder, axis: 'y', handleOnly: true })
  useEffect(() => {
    const picker = pickerRef.current
    if (picker && !picker.contains(document.activeElement)) picker.focus({ preventScroll: true })
  }, [])
  const selectNumber = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing
      || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || drag.dragIndex !== null
      || !/^[1-9]$/.test(event.key)) return
    const target = event.target as HTMLElement
    const ownDialog = pickerRef.current?.closest('[role="dialog"]')
    if (target.closest('input, textarea, [contenteditable="true"]')
      || (!ownDialog && (target.closest('[role="dialog"], [aria-modal="true"]') || document.querySelector('[aria-modal="true"]')))) return
    const runtime = runtimes[Number(event.key) - 1]
    const status = statuses?.find(item => item.id === runtime?.id)
    if (!runtime || !status?.installed || status.installing || installation.installing === runtime.id) return
    event.preventDefault()
    event.stopPropagation()
    onSelect(runtime.id)
  }

  const refresh = useCallback(() => {
    void refreshAgentRuntimes()
      .then(setStatuses)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [])

  useEffect(refresh, [refresh])
  useEffect(() => subscribeAgentRuntimes(setStatuses), [])

  return (
    <div ref={pickerRef} tabIndex={-1} data-dialog-autofocus onKeyDown={selectNumber} className="flex min-h-0 flex-1 items-center-safe justify-center overflow-y-auto p-4 outline-none">
        <div className="mt-4 w-full max-w-xl">
        {orphanSlots.length > 0 && (
          <div className="mb-2 flex items-center justify-end gap-1.5 text-[11px] text-ink-muted">
            {orphanSlots.map(slot => <WorktreeSlotBadge key={slot.slotId} orphan slotId={slot.slotId} slot={slot} onClick={() => onOpenSlot?.(slot.slotId)} />)}
          </div>
        )}
        {statuses === null ? (
          <div className="py-8 text-center text-xs text-ink-muted">{uiText("런타임 확인 중…")}</div>
        ) : (
          <div className="flex flex-col gap-2">
            {runtimes.map((runtime, index) => {
              const status = statuses.find((item) => item.id === runtime.id)
              const busy = installation.installing === runtime.id || status?.installing === true
              const { ref, ...handleProps } = drag.getItemProps(index)
              return (
                <div key={runtime.id} ref={ref} data-runtime-id={runtime.id} className="relative isolate flex min-h-8 items-center gap-2 rounded-md border border-edge bg-surface px-2 py-0.5 sm:min-h-10 sm:px-2.5 sm:py-1.5">
                  <button
                    type="button"
                    aria-label={runtime.label}
                    disabled={!status?.installed || busy}
                    onClick={() => onSelect(runtime.id)}
                    className="absolute inset-0 rounded-md enabled:hover:bg-surface-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                  />
                  <button
                    type="button"
                    {...handleProps}
                    onClick={() => { drag.consumeClick() }}
                    onKeyDown={(event) => {
                      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                      event.preventDefault()
                      reorder(index, index + (event.key === 'ArrowUp' ? -1 : 1))
                    }}
                    aria-label={`${runtime.label} · ${uiText("드래그해서 순서 변경")}`}
                    data-tip={uiText("드래그해서 순서 변경")}
                    className="relative flex h-7 w-6 shrink-0 touch-none cursor-grab items-center justify-center rounded text-ink-muted hover:bg-surface-raised hover:text-ink active:cursor-grabbing"
                  >
                    <svg width="12" height="14" viewBox="0 0 12 14" fill="currentColor" aria-hidden="true">
                      <circle cx="4" cy="3" r="1" /><circle cx="8" cy="3" r="1" />
                      <circle cx="4" cy="7" r="1" /><circle cx="8" cy="7" r="1" />
                      <circle cx="4" cy="11" r="1" /><circle cx="8" cy="11" r="1" />
                    </svg>
                  </button>
                  <span className="pointer-events-none relative flex h-6 w-6 shrink-0 items-center justify-center text-ink-secondary"><runtime.Glyph /></span>
                  <div className="pointer-events-none relative min-w-0 flex-1 truncate text-sm text-ink">{runtime.label}</div>
                  <RuntimeUpdateAction runtimeId={runtime.id} runtimeLabel={runtime.label} installed={status?.installed === true}
                    canViewSessions={canViewSessions} updates={updates} installation={{ status, ...installation }} />
                  {index < 9 && <kbd aria-hidden="true" className="pointer-events-none relative text-xs tabular-nums text-ink-muted">{index + 1}</kbd>}
                  <div className="relative shrink-0"><RuntimeSettingsButton runtimeId={runtime.id} label={runtime.label} /></div>
                </div>
              )
            })}
          </div>
        )}
        {error && <div className="select-text mt-3 whitespace-pre-wrap text-xs text-danger">{error}</div>}
      </div>
    </div>
  )
}

export function AgentPanel({ embedded = false, startupPrompt, requestedPicker = false, onPickerRuntimeChosen, onRuntimeReady, cacheAccount = 'local', notificationFocused = false, trackRestore, onRunningAgentsChange, requestedNoticeTab, onNoticeHandled, preparedTabs, requestedTab, onRequestedTabHandled, allowAgent = true, allowTerminal = true, allowCommands = allowTerminal, project, workspacePath, workingPath = workspacePath, otherProjectPaths, tree, workspaceTree, focusedFilePath, getSelectedText, renderCommandButtons, onOpenFile, onOpenGuidanceFile, onOpenProject, onClose, nextTabSignal = 0, previousTabSignal = 0, closeTabSignal = 0, agentOpen = true, terminalOpen = false, onCloseTerminal, onShowTerminal, onPanelFocus, foregroundKind }: { embedded?: boolean; startupPrompt?: { tabId: string; text: string; displayText?: string }; requestedPicker?: boolean; onPickerRuntimeChosen?: (runtime: string) => void; onRuntimeReady?: (runtime: string) => void; cacheAccount?: string; notificationFocused?: boolean; trackRestore?: <T>(request: Promise<T>) => Promise<T>; onRunningAgentsChange?: (count: number) => void; requestedNoticeTab?: string; onNoticeHandled?: () => void; preparedTabs?: ReturnType<typeof fetchAgentTabs>; requestedTab?: RequestedAgentTab | null; onRequestedTabHandled?: () => void; allowAgent?: boolean; allowTerminal?: boolean; allowCommands?: boolean; foregroundKind?: string | null; agentOpen?: boolean; terminalOpen?: boolean; onCloseTerminal?: () => void; onShowTerminal?: () => void; onPanelFocus?: (kind: 'agent' | 'terminal') => void; project: string; workspacePath: string | null; workingPath?: string | null; otherProjectPaths?: string[]; tree: TreeNode[]; workspaceTree?: TreeNode[]; focusedFilePath: string | null; getSelectedText?: () => string | null; renderCommandButtons?: (run: (command: string) => void) => ReactNode; onOpenFile: OpenWorkspaceFile; onOpenGuidanceFile?: (path: string) => void; onOpenProject?: (workspacePath: string) => void; onClose: () => void; nextTabSignal?: number; previousTabSignal?: number; closeTabSignal?: number }) {
  const api = useWorkspaceApi()
  const { resolveAgentCwd, fetchAgentTabs, fetchAgentTabWorkspaces, saveAgentTabs, stopAgentTerminal, stopAgentTabCommands, countAgentTabScheduledPrompts, cancelAgentTabScheduledPrompts, fetchWorktreePool, acquireWorktreeSlot } = api
  const [worktreePool, setWorktreePool] = useState<WorktreePoolSummary | null>(null)
  const [worktreeToggling, setWorktreeToggling] = useState<Record<string, boolean>>({})
  const [inspectingSlot, setInspectingSlot] = useState<{ slotId: string; tabId?: string; workspacePath: string | null } | null>(null)
  // Only an explicit opt-out applies, scoped to this project and tab until reload.
  const [keptInMain, setKeptInMain] = useState<ReadonlySet<string>>(() => new Set())
  const keepInMain = (key: string) => setKeptInMain(previous => new Set(previous).add(key))
  const refreshWorktreePool = useCallback(() => {
    if (!workspacePath) { setWorktreePool(null); return }
    void fetchWorktreePool()
      .then(summary => {
        if (currentWorkspace.current === workspacePath && summary && typeof summary.supported === 'boolean') setWorktreePool(summary)
      })
      .catch(() => {})
  }, [fetchWorktreePool, workspacePath])
  const inputScope = useMemo(() => ({ account: cacheAccount,
    projectPath: api.scope?.projectPath ?? workspacePath ?? workingPath ?? '',
    workspacePath: api.scope?.workspacePath ?? workingPath ?? workspacePath ?? '',
    migrateLegacy: !api.scope,
  }), [api.scope, cacheAccount, workspacePath, workingPath])
  const workspaceView = useWorkspaceView()
  const workspaceViewRef = useRef(workspaceView)
  workspaceViewRef.current = workspaceView
  useUiLocale()
  const { t } = useI18n()
  const inheritedDock = useDock()
  const dock = embedded ? null : inheritedDock
  const latestDock = useRef(dock)
  latestDock.current = dock
  const docked = !!dock
  const [focusedGroup, setFocusedGroup] = useState('agent')
  const [pickerGroup, setPickerGroup] = useState('agent')
  useEffect(() => {
    if (foregroundKind === 'agent' || foregroundKind === 'terminal') setFocusedGroup((group) => dock?.desktop !== false && group.startsWith(foregroundKind) ? group : foregroundKind)
  }, [foregroundKind, dock?.desktop])
  const shortcutScopeRef = useRef<HTMLDivElement>(null)
  const lastShortcutTargetRef = useRef<Element | null>(null)
  const closingFocusGroup = useRef<string | null>(null)
  const tabsKey = agentTabStorageKey(TABS_KEY, workspacePath)
  const activeTabKey = agentTabStorageKey(ACTIVE_TAB_KEY, workspacePath)
  const [tabs, setTabs] = useState<AgentTab[]>(() => loadTabs(workspacePath))
  const pendingRequestedTab = useRef<RequestedAgentTab | null>(null)
  const inlinePrompts = useRef(new Map<string, string>())
  const takeInlinePrompt = useCallback((id: string, targetWs?: string | null) => {
    const key = sessionKey(targetWs ?? workspacePath, id)
    const text = inlinePrompts.current.get(key)
    inlinePrompts.current.delete(key)
    return text
  }, [workspacePath])
  const handledRequestedTab = useRef<string | null>(null)
  const currentWorkspace = useRef(workspacePath)
  currentWorkspace.current = workspacePath
  const closedTabs = useRef<{ tab: AgentTab; workspacePath: string | null; group: string; index: number; mode?: AgentSurface['mode'] }[]>([])
  /** Opening a session asks its composer for focus; the count repeats the request for a mounted session. */
  const [inputFocus, setInputFocus] = useState<{ workspacePath: string | null; id: string; count: number }>({ workspacePath: null, id: '', count: 0 })
  // Cross-project discovery for the session grid (main project stays first).
  const crossProjectEnabled = docked && allowAgent && !embedded && !api.scope && !!workspacePath
  const [discoveredWorkspaces, setDiscoveredWorkspaces] = useState<string[]>([])
  const [otherSnapshots, setOtherSnapshots] = useState<Record<string, OtherProjectSnapshot>>({})
  const otherSnapshotsRef = useRef<Record<string, OtherProjectSnapshot>>({})
  otherSnapshotsRef.current = otherSnapshots
  const updateOtherSnapshot = useCallback((snapshot: OtherProjectSnapshot) => {
    setOtherSnapshots(previous => previous[snapshot.workspacePath] === snapshot ? previous : { ...previous, [snapshot.workspacePath]: snapshot })
  }, [])
  const removeOtherSnapshot = useCallback((path: string) => {
    setOtherSnapshots(previous => {
      if (!(path in previous)) return previous
      const { [path]: _removed, ...rest } = previous
      return rest
    })
  }, [])
  const otherProjects = useMemo(() => {
    if (!crossProjectEnabled) return []
    const seen = new Set<string>(workspacePath ? [workspacePath] : [])
    const list: string[] = []
    for (const candidate of [...(otherProjectPaths ?? []), ...discoveredWorkspaces]) {
      if (!candidate || seen.has(candidate)) continue
      seen.add(candidate)
      list.push(candidate)
    }
    return list
  }, [crossProjectEnabled, workspacePath, otherProjectPaths, discoveredWorkspaces])
  const otherProjectsRef = useRef(otherProjects)
  otherProjectsRef.current = otherProjects
  useEffect(() => {
    if (!crossProjectEnabled) { setDiscoveredWorkspaces([]); return }
    let alive = true
    const load = () => {
      void fetchAgentTabWorkspaces().then(result => {
        if (!alive || !result || !result.workspaces || typeof result.workspaces !== 'object') return
        const paths = Object.entries(result.workspaces)
          .filter(([path, state]) => path && path !== workspacePath && Array.isArray(state?.tabs) && state.tabs.some(tab => !isTerminalRuntime(tab.runtime)))
          .map(([path]) => path)
        setDiscoveredWorkspaces(previous => JSON.stringify(previous) === JSON.stringify(paths) ? previous : paths)
      }).catch(() => { /* Cross-project overview stays best-effort. */ })
    }
    load()
    const onSignal = (event: Event) => {
      const changed = (event as CustomEvent<{ workspacePath?: string }>).detail?.workspacePath
      if (changed && changed !== workspacePath && !otherProjectsRef.current.includes(changed)) load()
    }
    window.addEventListener('mew:agent-tabs-changed', onSignal)
    window.addEventListener('focus', load)
    window.addEventListener('online', load)
    return () => {
      alive = false
      window.removeEventListener('mew:agent-tabs-changed', onSignal)
      window.removeEventListener('focus', load)
      window.removeEventListener('online', load)
    }
  }, [crossProjectEnabled, workspacePath, fetchAgentTabWorkspaces])
  // What covers the session grid. Local to this view: another device's selection never opens or closes it.
  const [requestedSurface, setSurface] = useState<AgentSurface | null>(null)
  const [exitingSurface, setExitingSurface] = useState<AgentSurface | null>(null)
  const exitTimer = useRef<number | null>(null)
  const clearExitTimer = () => {
    if (exitTimer.current !== null) {
      window.clearTimeout(exitTimer.current)
      exitTimer.current = null
    }
  }
  useEffect(() => () => clearExitTimer(), [])
  const isMainWs = useCallback((ws?: string | null) => !ws || ws === workspacePath, [workspacePath])
  // 브라우저를 껐다 켜도 보던 탭에서 이어 하도록 마지막으로 본 탭을 기억한다.
  // 그 탭이 목록에서 사라졌으면(다른 창에서 닫았거나 저장분이 깨졌으면) 첫 탭으로 돌아간다
  const [activeId, setActiveId] = useState(() => loadActiveTabId(tabs, workspacePath))
  const selectLocalTab = (tab: AgentTab) => setActiveId(tab.id)
  // 한 번이라도 연 탭만 붙인다 — 탭 하나가 에이전트 프로세스 하나라, 복원된 탭까지 다 띄우면 우르르 뜬다
  const [opened, setOpened] = useState<Set<string>>(() => new Set(!docked && activeId ? [activeId] : []))
  // A refresh can restore the tab metadata after its session host has gone away.
  const hasSessionHost = ({ workspacePath: path, id }: AgentSurface) => {
    if (isMainWs(path)) return tabs.some(tab => tab.id === id && !isTerminalRuntime(tab.runtime) && mountsSession(tab, opened))
    const owner = path && otherProjects.includes(path) ? otherSnapshots[path] : undefined
    return owner?.agentTabs.some(tab => tab.id === id && mountsSession(tab, owner.opened))
  }
  const surface = requestedSurface && hasSessionHost(requestedSurface) ? requestedSurface : null
  const agentBodyRef = useRef<HTMLDivElement>(null)
  const [popupHost, setPopupHost] = useState<HTMLElement | null>(null)
  const attachPanel = useCallback((element: HTMLDivElement | null) => { shortcutScopeRef.current = element; setPopupHost(element) }, [])
  const attachAgentBody = useCallback((element: HTMLDivElement | null) => { agentBodyRef.current = element; setPopupHost(element) }, [])
  const popupOrigin = (id: string, mode: AgentSurface['mode'], targetWs: string | null = workspacePath) =>
    mode === 'chat' ? sessionCardOrigin(agentBodyRef.current, id, targetWs) : undefined
  const showSession = (id: string, mode: AgentSurface['mode'] = 'chat', targetWs: string | null = workspacePath) => {
    clearExitTimer()
    const sameProject = (surface?.workspacePath ?? workspacePath) === (targetWs ?? workspacePath)
    const list = isMainWs(targetWs) ? tabs : (otherSnapshotsRef.current[targetWs ?? '']?.tabs ?? [])
    const agentList = list.filter(tab => !isTerminalRuntime(tab.runtime))
    const fromIndex = surface?.mode === 'chat' && mode === 'chat' && sameProject && surface.id !== id
      ? agentList.findIndex(tab => tab.id === surface.id)
      : -1
    const listedIndex = agentList.findIndex(tab => tab.id === id)
    // A session created just now is not listed yet; it is appended as the last tab.
    const toIndex = listedIndex >= 0 ? listedIndex : agentList.length
    if (fromIndex >= 0 && fromIndex !== toIndex) {
      const slide: -1 | 1 = toIndex > fromIndex ? 1 : -1
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
      if (!reduced && surface) {
        setExitingSurface({ ...surface, origin: undefined, slide })
        exitTimer.current = window.setTimeout(() => {
          exitTimer.current = null
          setExitingSurface(null)
        }, POPUP_EXIT_MS + 40)
      } else {
        setExitingSurface(null)
      }
      setSurface({ id, workspacePath: targetWs, mode, origin: undefined, slide })
    } else {
      setExitingSurface(null)
      setSurface({ id, workspacePath: targetWs, mode, origin: popupOrigin(id, mode, targetWs) })
    }
    setInputFocus(previous => ({ workspacePath: targetWs, id, count: previous.count + 1 }))
  }
  // A double-click on a card opens the composer first. Its host is already on screen then, so the popup's
  // entry transition does not run by itself.
  const shownSurface = useRef(surface)
  useLayoutEffect(() => {
    const previous = shownSurface.current
    shownSurface.current = surface
    if (previous && !surface) setSurface(current => current === previous ? null : current)
    if (previous?.mode !== 'composer' || surface?.mode !== 'chat' || previous.id !== surface.id || previous.workspacePath !== surface.workspacePath) return
    const host = agentBodyRef.current?.querySelector<HTMLElement>('[data-agent-session-host="chat"]')
    // The first tap raised the touch keyboard for the composer; a conversation opens without it.
    if (!canAutoFocusInput() && host?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    host?.animate?.([{ scale: '0.9', opacity: 0 }, { scale: '1', opacity: 1 }], { duration: POPUP_EXIT_MS, easing: 'ease-out' })
  }, [surface])
  const returnFocus = useRef<{ id: string; workspacePath: string | null } | null>(null)
  const closeSurface = () => {
    if (document.activeElement?.closest('[data-agent-session-host], [data-agent-popup-tabs]') && requestedSurface) {
      returnFocus.current = { id: requestedSurface.id, workspacePath: requestedSurface.workspacePath }
    }
    clearExitTimer()
    if (surface && !(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)) {
      const origin = popupOrigin(surface.id, surface.mode, surface.workspacePath) ?? surface.origin
      setExitingSurface({ ...surface, origin, slide: undefined })
      exitTimer.current = window.setTimeout(() => {
        exitTimer.current = null
        setExitingSurface(null)
      }, POPUP_EXIT_MS + 40)
    } else {
      setExitingSurface(null)
    }
    setSurface(null)
  }
  useEffect(() => {
    const target = returnFocus.current
    if (surface || !target) return
    returnFocus.current = null
    const selector = target.workspacePath
      ? `[data-agent-session-workspace="${CSS.escape(target.workspacePath)}"][data-agent-session-card="${CSS.escape(target.id)}"] [data-agent-session-open]`
      : `[data-agent-session-card="${CSS.escape(target.id)}"] [data-agent-session-open]`
    const card = document.querySelector<HTMLElement>(selector)
      ?? document.querySelector<HTMLElement>(`[data-agent-session-card="${CSS.escape(target.id)}"] [data-agent-session-open]`)
    card?.focus({ preventScroll: true })
  }, [surface])
  useEffect(() => { closedTabs.current = [] }, [workspacePath, cacheAccount])
  useEffect(() => {
    const group = closingFocusGroup.current
    if (group === null) return
    const host = dock?.host ?? shortcutScopeRef.current
    const bars = Array.from(host?.querySelectorAll<HTMLElement>('[data-agent-tab-bar]') ?? [])
    const kind = group.startsWith('terminal') ? 'terminal' : 'agent'
    const target = bars.find(bar => bar.dataset.agentTabBar === group)
      ?? bars.find(bar => bar.dataset.agentTabBar === kind)
    if (!target?.checkVisibility({ visibilityProperty: true }) || target.closest('[inert]')) return
    closingFocusGroup.current = null
    if (target.dataset.agentTabBar === 'agent') target.dataset.quietFocus = ''
    target.focus({ preventScroll: true })
  }, [tabs, dock?.host, dock?.rects])
  const [pickerRequested, setPickerOpen] = useState(false)
  const [pickerWorkspace, setPickerWorkspace] = useState<string | null>(workspacePath)
  const [tabsSynced, setTabsSynced] = useState(false)
  const pickerOpen = pickerRequested || (!docked && tabsSynced && tabs.length === 0)
  // 다른 기기·다른 루트 화면의 탭도 같은 ACP thread를 잡을 수 있다. 히스토리를 열 때 다시 읽어
  // 마지막 저장 이후 생긴 점유까지 반영한다. 정적 첫 조회만 믿으면 이미 열린 thread를 또 load해
  // Codex가 "active writer" internal error로 거절한다.
  const [sessionClaims, setSessionClaims] = useState<AgentSessionClaim[]>([])
  const sessionClaimsRefreshRef = useRef<{ workspacePath: string; promise: Promise<void> } | null>(null)
  // 새 탭 cwd는 이미 App이 정한 현재 루트 워크스페이스다. 별도 API 확인이 끝날 때까지 null로
  // 두면 사용자가 먼저 런타임을 고른 순간 렌더 대상에서 빠진 빈 탭이 생긴다.
  const [defaultCwd, setDefaultCwd] = useState<string | null>(workingPath)
  // 서버가 이미 확인한 작업 경로는 새 탭에서 다시 기다리지 않는다.
  const resolvedCwd = useRef<{ path: string; cwd: string } | null>(null)
  const [openingRuntime, setOpeningRuntime] = useState<string | null>(null)
  const [openRuntimeError, setOpenRuntimeError] = useState<string | null>(null)
  const [liveInfos, setInfos] = useState<Record<string, TabInfo>>({})
  const [agentTeams, setAgentTeams] = useState<AgentTeamConfig[]>([])
  const [agentTeamsLoading, setAgentTeamsLoading] = useState(false)
  const [agentTeamRuns, setAgentTeamRuns] = useState<AgentTeamRun[]>([])
  const [teamPickerWorkspace, setTeamPickerWorkspace] = useState<string | null>(null)
  const [teamPickerEditing, setTeamPickerEditing] = useState<AgentTeamConfig | null>(null)
  const [openTeamRunId, setOpenTeamRunId] = useState<string | null>(null)
  const [guidanceRequest, setGuidanceRequest] = useState<{ scope: 'global' | 'project' | 'teams'; id: number } | null>(null)
  const teamsById = useMemo(() => Object.fromEntries(agentTeams.map(team => [team.id, team])) as Record<string, AgentTeamConfig>, [agentTeams])
  const teamRunsByTab = useMemo(() => {
    const map: Record<string, AgentTeamRun[]> = {}
    for (const run of agentTeamRuns) {
      if (!run.tabId) continue
      ;(map[run.tabId] ??= []).push(run)
    }
    for (const list of Object.values(map)) list.sort((a, b) => a.startedAt - b.startedAt)
    return map
  }, [agentTeamRuns])
  const applyTeamTabInfos = (base: Record<string, TabInfo>, tabList: AgentTab[]): Record<string, TabInfo> => {
    let next: Record<string, TabInfo> | null = null
    for (const tab of tabList) {
      if (!tab.teamId) continue
      const runs = teamRunsByTab[tab.id]
      if (!runs?.length) continue
      const latest = runs.at(-1)!
      const busy = runs.some(item => item.state === 'running')
      const awaitingApproval = runs.some(item => item.state === 'waiting_approval')
      const outcome: 'done' | 'failed' | 'cancelled' | null = latest.state === 'failed' ? 'failed'
        : latest.state === 'cancelled' ? 'cancelled'
        : latest.state === 'succeeded' ? 'done'
        : null
      const answer = latest.state === 'running'
        ? teamRunGridPreview(latest)
        : latest.state === 'waiting_approval'
          ? ''
          : (latest.error || latest.finalSummary || latest.steps.at(-1)?.summary || '')
      next ??= { ...base }
      next[tab.id] = {
        sessionId: tab.id,
        busy,
        awaitingApproval,
        backgroundTasks: 0,
        card: {
          sessionId: tab.id,
          busy,
          awaitingApproval,
          backgroundTasks: 0,
          question: latest.task,
          answer,
          outcome,
        },
      }
    }
    return next ?? base
  }
  const [closeTarget, setCloseTarget] = useState<{ id: string; workspacePath: string | null; keepPopup?: boolean } | null>(null)
  const [closeScheduled, setCloseScheduled] = useState(0)
  const [closeLeftover, setCloseLeftover] = useState<WorktreeSlotStatus | null>(null)
  const gridVisible = !!dock && agentOpen && (dock.desktop || dock.foreground === 'agent') && workspaceView?.active !== false
  // Suppress @starting-style popup enter transitions when the panel returns from display:none.
  const prevGridVisibleRef = useRef(gridVisible)
  const returningToPanel = gridVisible && !prevGridVisibleRef.current
  useEffect(() => {
    prevGridVisibleRef.current = gridVisible
  }, [gridVisible])
  const connectedTabs = new Set([...opened].filter(id => liveInfos[id]?.connected && liveInfos[id]?.sessionId))
  const { previews: savedPreviews, cards } = useAgentTabPreviews(cacheAccount, workspacePath, tabs, activeId, allowAgent && tabsSynced, gridVisible, connectedTabs)
  const baseInfos = { ...liveInfos }
  for (const card of cards) {
    const { sessionId, busy, awaitingApproval, backgroundTasks } = card
    baseInfos[card.id] = { sessionId, busy, awaitingApproval, backgroundTasks, card }
  }
  const infos = applyTeamTabInfos(baseInfos, tabs)
  // Opened sessions publish their conversation here without re-rendering the panel. It outlives the session view,
  // so a released session keeps its last exchange on its card.
  const [sessionItems] = useState(createSessionStore<Item[]>)
  const [sessionQueues] = useState(createSessionStore<WaitingMessage[] | null>)
  useEffect(() => {
    const ids = new Set(tabs.map(tab => tab.id))
    sessionItems.keep(ids)
    sessionQueues.keep(ids)
  }, [sessionItems, sessionQueues, tabs])
  const savedItems = (tab: AgentTab) => {
    const sessionId = tab.runtime && tab.cwd ? sessionIdOf(tab, tab.runtime, tab.cwd) : null
    const preview = sessionId ? savedPreviews.get({ id: tab.id, runtime: tab.runtime!, cwd: tab.cwd!, sessionId }) : null
    return preview ? previewItems(preview) : null
  }
  const running = tabs.filter(tab => allowAgent && tabsSynced && (tab.runtime || tab.teamId) && !isTerminalRuntime(tab.runtime) && infos[tab.id]?.busy).length
  useEffect(() => { onRunningAgentsChange?.(running) }, [running, onRunningAgentsChange])
  useEffect(() => () => onRunningAgentsChange?.(0), [onRunningAgentsChange])
  const [infoTabs, setInfoTabs] = useState<Set<string>>(() => new Set())
  const tabsSyncRef = useRef<ReturnType<typeof createAgentTabsSync> | null>(null)
  const tabStateRef = useRef({ tabs, activeId })
  tabStateRef.current = { tabs, activeId }
  const tabOwnerRef = useRef({ workspacePath, cacheAccount })
  // 탭을 닫을 때 그 탭의 WS로 close_session을 보내야 한다 — 창을 닫는 것과 달리 세션을 끝내는 뜻이다
  const sendersRef = useRef(new Map<string, (payload: Record<string, unknown>) => void>())

  // Esc는 콘텐츠 입력으로 남기고 패널은 모바일 뒤로가기로 닫는다.
  useOverlayDismiss(!dock && onClose, { escapePhase: 'bubble', closeOnEscape: () => false })

  useEffect(() => {
    // 계정 원장이 SSoT이고 localStorage는 첫 화면용 fallback뿐이다. 전사·본문 캐시가 브라우저
    // quota를 채워도 이 보조 저장 실패가 서버 저장까지 막거나 React 루트를 내리면 안 된다.
    try { writeBrowserStorage(tabsKey, JSON.stringify(tabs)) } catch { /* 서버 원장 저장은 아래에서 계속한다 */ }
    if (tabsSynced && workspacePath) tabsSyncRef.current?.change({ tabs, activeId })
  }, [activeId, tabs, tabsKey, tabsSynced, workspacePath])

  // 첫 새 탭이 런타임 목록을 기다리지 않도록 패널이 뜰 때 미리 읽는다.
  useEffect(() => { if (allowAgent) void refreshAgentRuntimes().catch(() => {}) }, [allowAgent])

  useEffect(() => {
    let alive = true
    void resolveAgentCwd(workingPath ?? '')
      .then(({ cwd }) => {
        if (!alive) return
        resolvedCwd.current = { path: workingPath ?? '', cwd }
        setDefaultCwd(cwd)
        setTabs((prev) => prev.map((tab) => tab.cwd == null ? { ...tab, cwd } : tab))
      })
      .catch((err: unknown) => {
        if (!alive) return
        setOpenRuntimeError(err instanceof Error ? err.message : String(err))
      })
    return () => { alive = false }
  }, [workingPath, resolveAgentCwd])

  useEffect(() => {
    try {
      if (activeId) writeBrowserStorage(activeTabKey, activeId)
      else scopedBrowserStorage().removeItem(activeTabKey)
    } catch { /* 마지막 활성 탭도 계정 탭 상태에서 복원할 수 있다 */ }
  }, [activeId, activeTabKey])

  // Account changes update tab metadata without replacing mounted session surfaces or local geometry.
  useEffect(() => {
    sessionClaimsRefreshRef.current = null
    if (!workspacePath) {
      setSessionClaims([])
      setTabsSynced(true)
      return
    }
    let alive = true, prefetched = preparedTabs
    let latestClaims: AgentSessionClaim[] = []
    setTabsSynced(false)
    const ownerChanged = tabOwnerRef.current.workspacePath !== workspacePath || tabOwnerRef.current.cacheAccount !== cacheAccount
    tabOwnerRef.current = { workspacePath, cacheAccount }
    const initialTabs = ownerChanged ? loadTabs(workspacePath) : tabStateRef.current.tabs
    const initialState = ownerChanged ? { tabs: initialTabs, activeId: loadActiveTabId(initialTabs, workspacePath) } : tabStateRef.current
    const controller = createAgentTabsSync(initialState, {
      read: async () => {
        const request = prefetched ?? fetchAgentTabs(workspacePath)
        prefetched = undefined
        const { state, claims } = await request
        if (!alive) return null
        latestClaims = claims
        setSessionClaims(claims)
        if (!state) return null
        const restoredTabs = state.tabs
          .filter((tab) => !(tab.runtime === null && tab.label === LEGACY_PENDING_TAB_LABEL))
          .filter((tab) => !!tab.teamId || tab.runtime === null || tab.runtime === undefined || RUNTIMES.some((runtime) => runtime.id === tab.runtime))
          .map((tab) => !tab.teamId && tab.label === LEGACY_PENDING_TAB_LABEL && tab.runtime
            ? { ...tab, label: runtimeOf(tab.runtime).label, renamed: true }
            : tab)
        const restoredActiveId = state.activeId && restoredTabs.some((tab) => tab.id === state.activeId)
          ? state.activeId
          : (restoredTabs[0]?.id ?? null)
        return { tabs: restoredTabs, activeId: restoredActiveId }
      },
      write: async (state) => (await saveAgentTabs(workspacePath, state)).state,
      apply: (state, initial) => {
        const previous = tabStateRef.current
        const remaining = new Set(state.tabs.map(tab => tab.id))
        pruneAgentLocalCaches(new Set([...latestClaims.map(claim => claim.tabId), ...remaining]))
        const activeChanged = previous.activeId !== state.activeId
        const rendered = new Set(previous.tabs.map(tab => tab.id))
        setTabs(current => {
          // 아직 렌더되지 않은 로컬 추가/삭제는 sync가 모르므로, 저장 응답이 먼저 와도 덮지 않는다.
          const live = new Set(current.map(tab => tab.id))
          const merged = state.tabs.filter(tab => live.has(tab.id) || !rendered.has(tab.id)).map(tab => {
            const existing = current.find(candidate => candidate.id === tab.id)
            return existing && JSON.stringify(existing) === JSON.stringify(tab) ? existing : tab
          })
          return [...merged, ...current.filter(tab => !rendered.has(tab.id) && !remaining.has(tab.id))]
        })
        // A save can finish between requesting a new tab and its first render.
        setActiveId(current => !initial && current && !rendered.has(current) ? current : state.activeId)
        setOpened(current => {
          const next = new Set(initial ? [] : [...current].filter(id => remaining.has(id) || !rendered.has(id)))
          if (!docked && state.activeId) next.add(state.activeId)
          return next
        })
        const tab = state.tabs.find(candidate => candidate.id === state.activeId)
        const currentDock = latestDock.current
        if ((initial || activeChanged) && (!currentDock || tab && isTerminalRuntime(tab.runtime))) {
          setPickerOpen(false)
          if (tab && currentDock) currentDock.select(currentDock.groupFor('terminal', tab.id), tab.id)
        }
      },
      ready: () => { if (alive) setTabsSynced(true) },
      onError: console.error,
    })
    tabsSyncRef.current = controller
    const refresh = () => { void controller.refresh() }
    const onSignal = (event: Event) => {
      if ((event as CustomEvent<{ workspacePath?: string }>).detail?.workspacePath === workspacePath) refresh()
    }
    const onVisibility = () => { if (document.visibilityState !== 'hidden') refresh() }
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) refresh() }
    window.addEventListener('mew:agent-tabs-changed', onSignal)
    window.addEventListener('mew:permissions-changed', refresh)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    window.addEventListener('pageshow', onPageShow)
    document.addEventListener('visibilitychange', onVisibility)
    const restoration = controller.refresh()
    if (trackRestore) void trackRestore(restoration)
    return () => {
      alive = false
      controller.dispose()
      if (tabsSyncRef.current === controller) tabsSyncRef.current = null
      window.removeEventListener('mew:agent-tabs-changed', onSignal)
      window.removeEventListener('mew:permissions-changed', refresh)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [workspacePath, docked, preparedTabs, trackRestore, cacheAccount, fetchAgentTabs, saveAgentTabs])

  useEffect(() => {
    pendingRequestedTab.current = null
    inlinePrompts.current.clear()
  }, [workspacePath, cacheAccount])

  // Requests without a runtime open the default runtime; drafts never enter the send queue.
  useEffect(() => {
    if (!requestedTab || !tabsSynced || !allowAgent || requestedTab.cwd !== workspacePath) return
    if (handledRequestedTab.current === requestedTab.id) { onRequestedTabHandled?.(); return }
    handledRequestedTab.current = requestedTab.id
    if (!requestedTab.runtime) {
      pendingRequestedTab.current = requestedTab
      setFocusedGroup('agent')
      setOpenRuntimeError(null)
      openDefaultTab('agent')
      onRequestedTabHandled?.()
      return
    }
    pendingRequestedTab.current = null
    const { initialDraft, inlinePrompt, ...tab } = requestedTab
    if (inlinePrompt) inlinePrompts.current.set(tab.id, inlinePrompt)
    if (initialDraft) writeAgentInputDraft(tab.id, initialDraft, inputScope)
    setTabs(previous => previous.some(existing => existing.id === tab.id) ? previous : [...previous, tab])
    selectLocalTab(requestedTab)
    setOpened(previous => new Set(previous).add(requestedTab.id))
    setPickerOpen(false)
    showSession(requestedTab.id)
    onRequestedTabHandled?.()
  // openDefaultTab reads the latest runtime state; the request itself drives this effect.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedTab, onRequestedTabHandled, tabsSynced, allowAgent, workspacePath, inputScope])

  const refreshSessionClaims = useCallback(() => {
    if (!workspacePath) return Promise.resolve()
    const existing = sessionClaimsRefreshRef.current
    if (existing?.workspacePath === workspacePath) return existing.promise
    const pending: Promise<void> = fetchAgentTabs(workspacePath)
      .then(({ claims }) => {
        if (sessionClaimsRefreshRef.current?.promise === pending) setSessionClaims(claims)
      })
      .catch(console.error)
      .finally(() => {
        if (sessionClaimsRefreshRef.current?.promise === pending) sessionClaimsRefreshRef.current = null
      })
    sessionClaimsRefreshRef.current = { workspacePath, promise: pending }
    return pending
  }, [workspacePath, fetchAgentTabs])

  const activate = (id: string, mode?: AgentSurface['mode'], targetWs: string | null = workspacePath) => {
    const isMain = isMainWs(targetWs)
    if (!isMain) {
      const target = targetWs ? otherSnapshotsRef.current[targetWs] : undefined
      if (!target) return
      pendingRequestedTab.current = null
      setPickerOpen(false)
      target.setActiveId(id)
      showSession(id, mode, targetWs)
      target.setOpened(prev => (prev.has(id) ? prev : new Set(prev).add(id)))
      return
    }
    pendingRequestedTab.current = null
    setPickerOpen(false)
    const tab = tabs.find((tab) => tab.id === id)
    if (!tab) return
    selectLocalTab(tab)
    if (isTerminalRuntime(tab.runtime)) dock?.select(dock.groupFor('terminal', id), id)
    else showSession(id, mode, workspacePath)
    setOpened((prev) => (prev.has(id) ? prev : new Set(prev).add(id)))
  }

  useEffect(() => {
    if (!requestedNoticeTab || !tabsSynced) return
    if (tabs.some(tab => tab.id === requestedNoticeTab)) {
      activate(requestedNoticeTab)
      onPanelFocus?.('agent')
    }
    onNoticeHandled?.()
  // activate reads the current dock and tabs; no websocket is recreated here.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedNoticeTab, tabsSynced, tabs, onNoticeHandled])

  useEffect(() => { if (requestedPicker) { setPickerGroup('agent'); setPickerOpen(true) } }, [requestedPicker])

  // 새 에이전트 세션은 마지막 선택 또는 기본 설치 런타임으로 바로 연다. 설치된 런타임이 없을 때만 선택 화면을 띄운다.
  const [autoOpening, setAutoOpening] = useState(false)
  const openDefaultTab = (destination: string, targetWs: string | null = workspacePath) => {
    if (openingRuntime || autoOpening) return
    setPickerGroup(destination)
    setPickerWorkspace(targetWs ?? workspacePath)
    setOpenRuntimeError(null)
    const cached = cachedAgentRuntimes()
    const runtime = cached ? preferredRuntime(cached) : null
    if (runtime) { addRuntimeTab(runtime, undefined, destination, undefined, false, targetWs); return }
    setAutoOpening(true)
    void refreshAgentRuntimes().catch(() => cached ?? [])
      .then((statuses) => {
        const next = preferredRuntime(statuses)
        if (next) addRuntimeTab(next, undefined, destination, undefined, false, targetWs)
        else setPickerOpen(true)
      })
      .finally(() => setAutoOpening(false))
  }
  const showNewTabPicker = (group: string, targetWs: string | null = workspacePath) => {
    setPickerGroup(group)
    setPickerWorkspace(targetWs ?? workspacePath)
    setOpenRuntimeError(null)
    setPickerOpen(true)
  }
  const addTab = () => {
    const group = dock ? focusedGroup : 'agent'
    if (group === 'agent') openDefaultTab('agent', workspacePath)
    else showNewTabPicker(group)
  }

  const terminalDrafts = useRef(new Map<string, string>())
  const addRuntimeTab = (runtime: string, preset?: AgentTab['preset'], destination = isTerminalRuntime(runtime) ? 'terminal' : 'agent', resume?: SessionInfo, isolated = false, targetWorkspace?: string | null, terminalDraft?: string) => {
    if (openingRuntime) return
    setOpenRuntimeError(null)
    const targetWs = destination === 'agent' ? (targetWorkspace ?? pickerWorkspace ?? workspacePath) : workspacePath
    const isMain = isMainWs(targetWs)
    const otherTarget = !isMain && targetWs ? otherSnapshotsRef.current[targetWs] : undefined
    if (!isMain && !otherTarget) return
    const request = isMain && runtimeOf(runtime).surface === 'acp' && destination === 'agent' && pendingRequestedTab.current?.cwd === workspacePath
      ? pendingRequestedTab.current : null
    const requestedWorkspace = workspacePath
    // 선택한 worktree 경로는 즉시 쓸 수 있지만 서버에서 실제 디렉터리인지 다시 확인한다. 최초 확인이
    // 일시적으로 실패했어도 "사용"을 다시 누르면 복구되며, null cwd 탭은 절대 만들지 않는다.
    const path = isMain ? (request?.cwd ?? workingPath ?? defaultCwd ?? '') : targetWs!
    const open = ({ cwd, worktreeSlot, tabId }: { cwd: string; worktreeSlot?: string; tabId?: string }) => {
      if (currentWorkspace.current !== requestedWorkspace || request && pendingRequestedTab.current !== request) return
      const { initialDraft, ...requested } = request ?? {}
      const created = newTab(runtime, runtimeOf(runtime).label, cwd, preset)
      const tab: AgentTab = {
        ...created,
        ...(tabId ? { id: tabId } : {}),
        ...(resume?.title ? { title: resume.title.slice(0, 200) } : {}),
        ...requested,
        runtime,
        cwd,
        ...(worktreeSlot ? { worktreeSlot } : {}),
        preset,
      }
      if (!isMain && otherTarget) {
        otherTarget.setTabs(prev => resume
          ? withSessionId([...prev, tab], tab.id, runtime, cwd, resume.sessionId)
          : [...prev, tab])
        otherTarget.setActiveId(tab.id)
        showSession(tab.id, 'chat', targetWs)
        otherTarget.setOpened(prev => new Set(prev).add(tab.id))
        setPickerOpen(false)
        setPickerWorkspace(workspacePath)
        if (!isTerminalRuntime(runtime)) {
          try { writeBrowserStorage(RUNTIME_KEY, runtime) } catch { /* 최근 런타임 기억은 선택을 막지 않는다 */ }
          onPickerRuntimeChosen?.(runtime)
        }
        return
      }
      if (terminalDraft && isTerminalRuntime(runtime)) {
        terminalDrafts.current.set(tab.id, terminalDraft)
        onShowTerminal?.()
        focusGroup('terminal')
      }
      if (initialDraft) writeAgentInputDraft(tab.id, initialDraft, inputScope)
      if (request) pendingRequestedTab.current = null
      if (!worktreeSlot) setDefaultCwd(cwd)
      setTabs(prev => resume
        ? withSessionId([...prev, tab], tab.id, runtime, cwd, resume.sessionId)
        : [...prev, tab])
      selectLocalTab(tab)
      if (isTerminalRuntime(runtime)) latestDock.current?.assign(destination, tab.id)
      else showSession(tab.id, 'chat', workspacePath)
      setOpened((prev) => new Set(prev).add(tab.id))
      setPickerOpen(false)
      if (worktreeSlot) refreshWorktreePool()
      if (!isTerminalRuntime(runtime)) {
        try { writeBrowserStorage(RUNTIME_KEY, runtime) } catch { /* 최근 런타임 기억은 선택을 막지 않는다 */ }
        onPickerRuntimeChosen?.(runtime)
      }
    }
    if (isMain && isolated && !isTerminalRuntime(runtime) && destination === 'agent' && !resume && worktreePool?.supported) {
      const slotTabId = Math.random().toString(36).slice(2, 10)
      setOpeningRuntime(runtime)
      void acquireWorktreeSlot({ mode: 'isolated', tabId: slotTabId, ensureGitignore: true })
        .then(result => open({ cwd: result.cwd, worktreeSlot: result.slot?.slotId, tabId: slotTabId }))
        .catch((err: unknown) => setOpenRuntimeError(err instanceof Error ? err.message : String(err)))
        .finally(() => setOpeningRuntime(null))
      return
    }
    if (isMain && resolvedCwd.current?.path === path) { open(resolvedCwd.current); return }
    setOpeningRuntime(runtime)
    void resolveAgentCwd(path)
      .then(open)
      .catch((err: unknown) => setOpenRuntimeError(err instanceof Error ? err.message : String(err)))
      .finally(() => setOpeningRuntime(null))
  }

  useEffect(() => {
    const open = (event: Event) => {
      if (workspaceViewRef.current?.active === false) return
      const runtime = (event as CustomEvent<unknown>).detail
      if (typeof runtime === 'string' && runtimeOf(runtime).id === runtime) addRuntimeTab(runtime)
    }
    window.addEventListener('mew:open-agent-runtime', open)
    return () => window.removeEventListener('mew:open-agent-runtime', open)
  // addRuntimeTab deliberately reads current defaultCwd and creates a fresh tab for each settings click.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultCwd, workingPath, inputScope])

  const [resumeRevisions, setResumeRevisions] = useState<Record<string, number>>({})
  const inputScopeFor = useCallback((targetWs?: string | null) => isMainWs(targetWs) ? inputScope : {
    account: cacheAccount,
    projectPath: targetWs ?? '',
    workspacePath: targetWs ?? '',
    migrateLegacy: false,
  }, [isMainWs, inputScope, cacheAccount])
  const allProjectTabs = (excludeWs: string | null, excludeId: string) => [
    ...sessionIdsExcept(tabs, isMainWs(excludeWs) ? excludeId : ''),
    ...Object.entries(otherSnapshotsRef.current).flatMap(([ws, snap]) =>
      sessionIdsExcept(snap.tabs, ws === excludeWs ? excludeId : ''),
    ),
    ...sessionClaims.map(claim => claim.sessionId),
  ]

  /** 빈 세션에서 히스토리 항목을 고르면 현재 탭에서 그 세션을 바로 이어 연다. */
  const resumeSessionInTab = (id: string, session: SessionInfo, targetWs: string | null = workspacePath, inPlace = false) => {
    const isMain = isMainWs(targetWs)
    const owner = isMain ? null : (targetWs ? otherSnapshotsRef.current[targetWs] : undefined)
    if (!isMain && !owner) return
    const list = owner ? owner.tabs : tabs
    const tab = list.find(candidate => candidate.id === id)
    if (!tab?.cwd) return
    const taken = allProjectTabs(targetWs, id)
    if (taken.includes(session.sessionId)) return
    const targetRuntime = session.runtime ?? tab.runtime ?? DEFAULT_RUNTIME_ID
    if (isTerminalRuntime(targetRuntime) || runtimeOf(targetRuntime).surface === 'terminal') return
    if (!inPlace) sendersRef.current.get(sessionKey(targetWs, id))?.({ type: 'close_session', keepStartupQueue: true })
    try { writeBrowserStorage(RUNTIME_KEY, targetRuntime) } catch { /* 최근 런타임 기억은 전환을 막지 않는다 */ }
    const updateInfos = owner ? owner.setInfos : setInfos
    const updateTabs = owner ? owner.setTabs : setTabs
    const updateRevisions = owner ? owner.setResumeRevisions : setResumeRevisions
    updateInfos(({ [id]: _previous, ...keep }) => keep)
    updateTabs(previous => withSessionId(previous, id, targetRuntime, tab.cwd!, session.sessionId, runtimeOf(targetRuntime).label).map(candidate =>
      candidate.id !== id ? candidate : {
        ...candidate,
        runtime: targetRuntime,
        preset: undefined,
        continueFrom: undefined,
        title: session.title ? session.title.slice(0, 200) : undefined,
        label: candidate.renamed ? candidate.label : runtimeOf(targetRuntime).label,
      },
    ))
    if (!inPlace) updateRevisions(previous => ({ ...previous, [id]: (previous[id] ?? 0) + 1 }))
  }

  /** 같은 탭에서 런타임을 바꾼다. 이전 런타임의 세션 포인터는 지우고 새 런타임 세션이 대화를 이어받는다. */
  const switchTabRuntime = (id: string, runtime: string, targetWs: string | null = workspacePath) => {
    const isMain = isMainWs(targetWs)
    const owner = isMain ? null : (targetWs ? otherSnapshotsRef.current[targetWs] : undefined)
    if (!isMain && !owner) return
    const list = owner ? owner.tabs : tabs
    const tab = list.find(candidate => candidate.id === id)
    if (!tab || isTerminalRuntime(runtime) || tab.runtime === runtime) return
    sendersRef.current.get(sessionKey(targetWs, id))?.({ type: 'close_session', keepStartupQueue: true })
    // 새 런타임은 새 세션으로 열되 지금까지의 대화를 이어받는다. 보낸 적이 없으면 이전에 이어받던 것을 유지한다.
    const sessionId = tab.runtime && tab.cwd ? sessionIdOf(tab, tab.runtime, tab.cwd) : null
    const continueFrom = sessionId ? `${tab.runtime}:${sessionId}` : tab.continueFrom
    try { writeBrowserStorage(RUNTIME_KEY, runtime) } catch { /* 최근 런타임 기억은 전환을 막지 않는다 */ }
    const updateInfos = owner ? owner.setInfos : setInfos
    const updateTabs = owner ? owner.setTabs : setTabs
    updateInfos(({ [id]: _previous, ...keep }) => keep)
    updateTabs(previous => {
      let next = previous
      if (tab.cwd) {
        if (tab.runtime) next = withSessionId(next, id, tab.runtime, tab.cwd, null)
        next = withSessionId(next, id, runtime, tab.cwd, null)
      }
      return next.map(candidate => candidate.id !== id ? candidate : {
        ...candidate, runtime, preset: undefined, ...(continueFrom ? { continueFrom } : {}),
        label: candidate.renamed ? candidate.label : runtimeOf(runtime).label,
      })
    })
    setInputFocus(previous => ({ workspacePath: targetWs, id, count: previous.count + 1 }))
  }

  const finishCloseTab = (id: string, targetWs: string | null = workspacePath, keepPopup = false) => {
    const isMain = isMainWs(targetWs)
    const owner = isMain ? null : (targetWs ? otherSnapshotsRef.current[targetWs] : undefined)
    if (!isMain && !owner) return
    const list = owner ? owner.tabs : tabs
    inlinePrompts.current.delete(sessionKey(targetWs, id))
    const closing = list.find((tab) => tab.id === id)
    if (!closing) return
    const group = isMain && dock ? groupOf(closing) : 'agent'
    const sameSurfaceWs = (surface?.workspacePath ?? workspacePath) === (targetWs ?? workspacePath)
    const agentList = list.filter(tab => !isTerminalRuntime(tab.runtime))
    const agentIndex = agentList.findIndex(tab => tab.id === id)
    const agentRest = agentList.filter(tab => tab.id !== id)
    // Closing a tab from the popup tab bar keeps the popup open on the right neighbor, or the left if it was last.
    const nextPopupId = keepPopup && surface?.mode === 'chat' && surface.id === id && sameSurfaceWs && agentIndex >= 0
      ? (agentRest[agentIndex]?.id ?? agentRest[agentIndex - 1]?.id ?? null)
      : null
    const nextPopupSlide: -1 | 1 = agentIndex < agentRest.length ? 1 : -1
    const advancePopup = (nextId: string) => {
      clearExitTimer()
      setExitingSurface(null)
      setSurface({ id: nextId, workspacePath: targetWs, mode: 'chat', origin: undefined, slide: nextPopupSlide })
      setInputFocus(previous => ({ workspacePath: targetWs, id: nextId, count: previous.count + 1 }))
    }
    if (isMain && !nextPopupId) closingFocusGroup.current = dock ? group : ''
    closedTabs.current = [...closedTabs.current.slice(-49), { tab: closing, workspacePath: targetWs, group, index: list.indexOf(closing), mode: surface?.id === id && sameSurfaceWs ? surface.mode : undefined }]
    if (closing.teamId) {
      for (const run of teamRunsByTab[closing.id] ?? []) {
        if (run.state === 'running' || run.state === 'waiting_approval') {
          void api.cancelAgentTeamRun(run.runId).catch(console.error)
        }
      }
    } else if (closing.runtime && runtimeOf(closing.runtime).surface === 'terminal') {
      void stopAgentTerminal(closing.runtime, closing.id).catch(console.error)
    } else {
      if (allowTerminal) void stopAgentTabCommands(id).catch(console.error)
      sendersRef.current.get(sessionKey(targetWs, id))?.({ type: 'close_session' })
      void cancelAgentTabScheduledPrompts(id).catch(console.error)
    }
    clearAgentInputDraft(id, inputScopeFor(targetWs))
    // unmount may flush the last events. Remove every runtime/cwd cache after it finishes.
    window.setTimeout(() => clearAgentTabCaches(id, cacheAccount), 0)
    const index = list.findIndex((tab) => tab.id === id)
    const rest = list.filter((tab) => tab.id !== id)
    const nextActiveId = rest[index]?.id ?? rest[index - 1]?.id ?? null
    if (owner) {
      owner.setTabs(rest)
      owner.setOpened(prev => {
        if (!prev.has(id) && (!nextPopupId || prev.has(nextPopupId))) return prev
        const next = new Set(prev)
        next.delete(id)
        if (nextPopupId) next.add(nextPopupId)
        return next
      })
      owner.setInfos(({ [id]: _closed, ...keep }) => keep)
      if (owner.activeId === id) owner.setActiveId(nextPopupId ?? nextActiveId)
      if (nextPopupId) advancePopup(nextPopupId)
      else if (surface?.id === id && sameSurfaceWs) closeSurface()
      return
    }
    // 닫은 자리의 오른쪽을 먼저 보여 주고, 끝 탭이면 왼쪽을 고른다. 아직 열어 보지 않은 탭도
    // 여기서 붙여야 활성 ID만 바뀌고 빈 화면으로 남지 않는다.
    setTabs(rest)
    // 빈 터미널 패널은 곧바로 새 hc 탭을 열므로, 마지막 터미널 탭을 닫으면 패널도 닫는다.
    if (isTerminalRuntime(closing.runtime) && !rest.some(tab => isTerminalRuntime(tab.runtime))) onCloseTerminal?.()
    setOpened((prev) => {
      const set = new Set(prev)
      set.delete(id)
      if (nextPopupId) set.add(nextPopupId)
      if (activeId === id && nextActiveId && (!dock || isTerminalRuntime(closing.runtime))) set.add(nextActiveId)
      return set
    })
    setInfos((prev) => {
      const { [id]: _closed, ...keep } = prev
      return keep
    })
    setInfoTabs((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    const lastAgentTab = !dock && !isTerminalRuntime(closing.runtime) && !rest.some(tab => !isTerminalRuntime(tab.runtime))
    if (lastAgentTab) openDefaultTab(closingFocusGroup.current || 'agent')
    if (nextPopupId) advancePopup(nextPopupId)
    if (activeId === id) {
      setActiveId(nextPopupId ?? nextActiveId)
      if (!dock && !lastAgentTab) setPickerOpen(false)
    }
  }

  // The count arrives after a request, so the close runs through the latest render's state.
  const finishCloseTabRef = useRef(finishCloseTab)
  finishCloseTabRef.current = finishCloseTab
  /** Work that would stay behind if this slot's session closed now. Finished work gets one more chance to land first. */
  const readSlotLeftover = async (slotId: string, targetWs: string | null, finished: boolean): Promise<WorktreeSlotStatus | null> => {
    const owner = isMainWs(targetWs) ? null : targetWs ? otherSnapshotsRef.current[targetWs] : undefined
    const { fetchWorktreePool, landWorktreeSlots } = owner?.api ?? api
    // A server from before automatic landing has no such route. A slow answer must not hold the close either.
    const latest = await Promise.race([
      (finished ? landWorktreeSlots().catch(() => fetchWorktreePool()) : fetchWorktreePool()).catch(() => null),
      new Promise<null>(resolve => window.setTimeout(() => resolve(null), 5_000)),
    ])
    const pool = typeof latest?.supported === 'boolean' ? latest : owner ? owner.worktreePool : worktreePool
    if (pool && pool === latest) (owner?.setWorktreePool ?? setWorktreePool)(pool)
    const leftover = pool?.slots.find(slot => slot.slotId === slotId && holdsWork(slot))
    if (finished && leftover?.landing && !['writing', 'attention', 'interrupted'].includes(leftover.landing.phase)) return null
    return leftover ?? null
  }
  const closeTab = (id: string, targetWs: string | null = workspacePath, keepPopup = false) => {
    const isMain = isMainWs(targetWs)
    const list = isMain ? tabs : (targetWs ? otherSnapshotsRef.current[targetWs]?.tabs ?? [] : [])
    const rawInfos = isMain ? infos : (targetWs ? otherSnapshotsRef.current[targetWs]?.infos ?? {} : {})
    const tabInfos = isMain ? rawInfos : applyTeamTabInfos(rawInfos, list)
    const tab = list.find(candidate => candidate.id === id)
    if (!tab) return
    if (isTerminalRuntime(tab.runtime)) { finishCloseTab(id, targetWs, keepPopup); return }
    const working = tabInfos[id]?.busy || (tabInfos[id]?.backgroundTasks ?? 0) > 0
    if (tab.teamId) {
      if (!working && !tabInfos[id]?.awaitingApproval) { finishCloseTabRef.current(id, targetWs, keepPopup); return }
      setCloseScheduled(0)
      setCloseLeftover(null)
      setCloseTarget({ id, workspacePath: targetWs, keepPopup })
      return
    }
    // An unreadable count must not block closing; the close still cancels server-side schedules.
    void Promise.all([
      countAgentTabScheduledPrompts(id).then(({ count }) => count > 0 ? count : 0, () => 0),
      tab.worktreeSlot ? readSlotLeftover(tab.worktreeSlot, targetWs, !working) : null,
    ]).then(([scheduled, leftover]) => {
      if (!working && scheduled === 0 && !leftover) { finishCloseTabRef.current(id, targetWs, keepPopup); return }
      setCloseScheduled(scheduled)
      setCloseLeftover(leftover)
      setCloseTarget({ id, workspacePath: targetWs, keepPopup })
    })
  }
  const closingIsMain = !closeTarget || isMainWs(closeTarget.workspacePath)
  const closingOwner = closeTarget && !closingIsMain && closeTarget.workspacePath ? otherSnapshots[closeTarget.workspacePath] : undefined
  const closingTab = closeTarget ? (closingOwner ? closingOwner.tabs : tabs).find(tab => tab.id === closeTarget.id) : undefined
  const closingInfos = closingOwner ? applyTeamTabInfos(closingOwner.infos, closingOwner.tabs) : infos
  const closingItems = closingOwner ? closingOwner.sessionItems : sessionItems
  const closingBackgroundTasks = closingTab ? closingInfos[closingTab.id]?.backgroundTasks ?? 0 : 0
  const closingWorking = !!closingTab && (closingInfos[closingTab.id]?.busy || closingInfos[closingTab.id]?.awaitingApproval || closingBackgroundTasks > 0)
  const closingTitle = closingTab ? sessionTitle(closingTab, closingItems.get(closingTab.id), closingTab.teamId ? teamsById[closingTab.teamId] : undefined) : ''
  const closeConfirmation = closingTab && closeTarget && <ConfirmDialog
    message={closingWorking
      ? uiText("{p0} 세션이 작업 중입니다. 세션을 닫을까요?", { p0: closingTitle })
      : closeLeftover ? uiText("{p0} 세션에 main에 합치지 못한 변경이 있습니다. 세션을 닫을까요?", { p0: closingTitle })
      : uiText("{p0} 세션에 예약 메시지 {p1}개가 남아 있습니다. 세션을 닫을까요?", { p0: closingTitle, p1: closeScheduled })}
    detail={[
      closingWorking && (closingBackgroundTasks > 0
        ? uiText("세션을 닫으면 진행 중인 작업과 백그라운드 작업 {p0}개가 종료됩니다.", { p0: closingBackgroundTasks })
        : uiText("세션을 닫으면 진행 중인 작업이 종료됩니다.")),
      closeScheduled > 0 && uiText("세션을 닫으면 예약 메시지 {p0}개가 취소됩니다.", { p0: closeScheduled }),
      closeLeftover?.blocked?.reason === 'conflict' && uiText("main과 충돌했으며, 세션을 닫으면 에이전트가 해결할 수 없습니다."),
      closeLeftover?.blocked?.reason === 'main_changes' && `${slotNotice(closeLeftover)}.`,
      closeLeftover && uiText("합치지 못한 파일 {p0}개는 지워지지 않고 '합치기 대기'에 남습니다.", { p0: closeLeftover.changedFiles.length }),
    ].filter(Boolean).join(' ')}
    confirmLabel={uiText("닫기")} danger
    onCancel={() => setCloseTarget(null)}
    onConfirm={() => { setCloseTarget(null); finishCloseTab(closingTab.id, closeTarget.workspacePath, closeTarget.keepPopup) }}
  />

  // Every agent session lives in one grid; only terminals split into further dock groups.
  const groupOf = (tab: AgentTab) => isTerminalRuntime(tab.runtime) ? dock?.groupFor('terminal', tab.id) ?? 'terminal' : 'agent'
  const agentTabs = tabs.filter(tab => !isTerminalRuntime(tab.runtime))
  const terminalGroups = dock ? [...new Set(['terminal', ...tabs.filter(tab => isTerminalRuntime(tab.runtime)).map(groupOf)])] : []
  const groupTabs = (group: string) => tabs.filter((tab) => groupOf(tab) === group)
  const surfaceId = surface?.id ?? null
  const pickingAgent = pickerOpen && pickerGroup === 'agent'
  const groupActive = useCallback((group: string) => {
    if (group === 'agent') return surfaceId
    const list = tabs.filter(tab => isTerminalRuntime(tab.runtime) && dock?.groupFor('terminal', tab.id) === group)
    return list.find(tab => tab.id === dock?.state.active[group])?.id ?? list.find(tab => tab.id === activeId)?.id ?? list[0]?.id ?? null
  }, [tabs, dock, activeId, surfaceId])
  const focusedActiveId = dock ? groupActive(focusedGroup) : activeId
  const focusGroup = (group: string) => { setFocusedGroup(group); onPanelFocus?.(group.startsWith('terminal') ? 'terminal' : 'agent') }
  const reopenTab = (group = focusedGroup) => {
    if (!tabsSynced || closeTarget) return false
    const terminal = group.startsWith('terminal')
    const index = closedTabs.current.findLastIndex(({ tab, workspacePath: closedWs }) =>
      (!dock || (isTerminalRuntime(tab.runtime)) === terminal)
      && (isMainWs(closedWs) || (!!closedWs && !!otherSnapshotsRef.current[closedWs])))
    const closed = closedTabs.current[index]
    if (!closed || (isTerminalRuntime(closed.tab.runtime) ? !allowTerminal : !allowAgent)) return false
    if (closed.tab.runtime && runtimeOf(closed.tab.runtime).surface === 'terminal' && !allowTerminal) return false
    closedTabs.current.splice(index, 1)
    // A fresh host ID keeps delayed session shutdown and cache cleanup on the closed tab.
    const tab = { ...closed.tab, id: Math.random().toString(36).slice(2, 10) }
    if (!isMainWs(closed.workspacePath) && closed.workspacePath) {
      const owner = otherSnapshotsRef.current[closed.workspacePath]
      if (!owner) return false
      owner.setTabs(previous => {
        const next = [...previous]
        next.splice(Math.min(closed.index, next.length), 0, tab)
        return next
      })
      owner.setActiveId(tab.id)
      if (closed.mode) {
        owner.setOpened(previous => new Set(previous).add(tab.id))
        showSession(tab.id, closed.mode, closed.workspacePath)
      }
      setPickerOpen(false)
      focusGroup('agent')
      return true
    }
    const destination = !terminal ? 'agent' : dock?.state.groups.some(candidate => candidate.id === closed.group) ? closed.group : group
    setTabs(previous => {
      const next = [...previous]
      next.splice(Math.min(closed.index, next.length), 0, tab)
      return next
    })
    selectLocalTab(tab)
    if (!dock || terminal || closed.mode) setOpened(previous => new Set(previous).add(tab.id))
    setPickerOpen(false)
    if (terminal) dock?.assign(destination, tab.id)
    else if (closed.mode) showSession(tab.id, closed.mode, workspacePath)
    focusGroup(destination)
    if (terminal || !closed.mode) closingFocusGroup.current = dock ? destination : ''
    return true
  }
  const noAgentTabs = tabsSynced && allowAgent && agentOpen && !tabs.some(tab => !isTerminalRuntime(tab.runtime))
  // The dock shows an empty grid instead of starting a session nobody asked for.
  const runtimeErrorNotice = openRuntimeError && <PanelNotice>
    <HoverTipLayer className="flex items-start gap-1">
      <span className="min-w-0">{openRuntimeError}</span>
      <PanelCloseButton className="sticky top-0" aria-label={uiText("닫기")} onClick={() => {
        if (!dock && noAgentTabs) setPickerOpen(true)
        setOpenRuntimeError(null)
      }} />
    </HoverTipLayer>
  </PanelNotice>
  const autoOpenPending = !dock && noAgentTabs && !pickerRequested && !openRuntimeError
  useEffect(() => {
    // A requested tab can already be opening before it appears in tabs.
    const requested = requestedTab && requestedTab.cwd === workspacePath
    if (!autoOpenPending || openingRuntime || requested || pendingRequestedTab.current) return
    openDefaultTab('agent')
  // openDefaultTab reads the current workspace; rerun only when the panel becomes empty.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenPending])
  const visibleTabIds = dock ? [agentOpen && surfaceId, ...terminalGroups.map(group => terminalOpen && groupActive(group))].filter(Boolean).join('\0') : ''
  // The last used session connects behind the grid, so its state, replies and notices stay live after a reload.
  const lastSessionConnected = useRef(false)
  useEffect(() => {
    if (!docked || !tabsSynced || !agentOpen || lastSessionConnected.current) return
    lastSessionConnected.current = true
    const last = tabStateRef.current.tabs.find(tab => tab.id === tabStateRef.current.activeId)
    if (last && !isTerminalRuntime(last.runtime)) setOpened(previous => new Set(previous).add(last.id))
  }, [docked, tabsSynced, agentOpen])
  useEffect(() => {
    if (!tabsSynced || !visibleTabIds) return
    const ids = visibleTabIds.split('\0')
    setOpened((previous) => ids.every((id) => previous.has(id)) ? previous : new Set([...previous, ...ids]))
  }, [visibleTabIds, tabsSynced])
  // Closing the socket of a hidden idle conversation lets its supervisor stop after the detached idle
  // time; selecting the tab again reconnects like a restored tab. Busy, approving, or terminal tabs stay.
  const releaseStateRef = useRef({ shown: '', tabs, infos })
  releaseStateRef.current = { shown: dock ? visibleTabIds : activeId ?? '', tabs, infos }
  useEffect(() => {
    const hiddenSince = new Map<string, number>()
    const timer = setInterval(() => {
      const { shown, tabs, infos } = releaseStateRef.current
      const visible = new Set(shown.split('\0')), now = Date.now(), release = new Set<string>()
      for (const tab of tabs) {
        const info = infos[tab.id]
        const held = !tab.runtime || isTerminalRuntime(tab.runtime) || runtimeOf(tab.runtime).surface === 'terminal' ||
          visible.has(tab.id) || info?.busy || info?.awaitingApproval || !!info?.backgroundTasks
        if (held) hiddenSince.delete(tab.id)
        else if (!hiddenSince.has(tab.id)) hiddenSince.set(tab.id, now)
        else if (now - hiddenSince.get(tab.id)! >= HIDDEN_TAB_RELEASE_MS) release.add(tab.id)
      }
      if (release.size) setOpened(previous => [...release].some(id => previous.has(id)) ? new Set([...previous].filter(id => !release.has(id))) : previous)
    }, 60_000)
    return () => clearInterval(timer)
  }, [])

  // App은 키 조합만 판정하고, 실제 탭 행동은 포커스된 표면이 맡는다.
  useFocusedShortcutScope(shortcutScopeRef, {
    newTab: () => { addTab(); return true },
    reopenTab: () => reopenTab(),
    closeTab: () => {
      if (!focusedActiveId) return false
      closeTab(focusedActiveId)
      return true
    },
  })

  // Swipes wrap: new agent and terminal tabs open directly, so there is no picker position to visit.
  const switchTab = (dir: 'left' | 'right') => {
    const list = dock ? groupTabs(focusedGroup) : tabs
    const idx = list.findIndex((tab) => tab.id === focusedActiveId)
    if (idx < 0) return
    activate(list[(idx + (dir === 'left' ? 1 : -1) + list.length) % list.length].id, surface?.mode)
  }
  const seenNextTabSignal = useRef(nextTabSignal)
  useEffect(() => {
    if (seenNextTabSignal.current === nextTabSignal) return
    seenNextTabSignal.current = nextTabSignal
    switchTab('left')
    // 이 signal이 바뀌는 순간에만 오른쪽 탭으로 한 칸 간다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextTabSignal])

  const seenCloseTabSignal = useRef(closeTabSignal)
  useEffect(() => {
    if (seenCloseTabSignal.current === closeTabSignal) return
    seenCloseTabSignal.current = closeTabSignal
    if (focusedActiveId) closeTab(
      focusedActiveId,
      surface?.mode === 'chat' && focusedActiveId === surface.id ? surface.workspacePath : workspacePath,
      surface?.mode === 'chat' && focusedActiveId === surface.id,
    )
    // 이 signal이 바뀌는 순간의 활성 탭 하나만 닫는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closeTabSignal])
  const seenPreviousTabSignal = useRef(previousTabSignal)
  useEffect(() => {
    if (seenPreviousTabSignal.current === previousTabSignal) return
    seenPreviousTabSignal.current = previousTabSignal
    switchTab('right')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previousTabSignal])
  const register = useCallback((id: string, send: ((payload: Record<string, unknown>) => void) | null, targetWs: string | null = workspacePath) => {
    const key = sessionKey(targetWs, id)
    if (send) sendersRef.current.set(key, send)
    else sendersRef.current.delete(key)
  }, [workspacePath])
  const registerSenders = useRef(new Map<string, (id: string, send: ((payload: Record<string, unknown>) => void) | null) => void>())
  const registerFor = useCallback((targetWs: string | null) => {
    const cacheKey = targetWs ?? ''
    let handler = registerSenders.current.get(cacheKey)
    if (!handler) {
      handler = (id, send) => register(id, send, targetWs)
      registerSenders.current.set(cacheKey, handler)
    }
    return handler
  }, [register])
  useEffect(() => { registerSenders.current.clear() }, [register])

  useEffect(() => {
    const recordTarget = (event: Event) => {
      if (event.target instanceof Element && (!workspaceViewRef.current || workspaceViewRef.current.root.current?.contains(event.target))) lastShortcutTargetRef.current = event.target
    }
    const clearConversation = (event: KeyboardEvent) => {
      if (workspaceViewRef.current?.active === false) return
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey
        || !(event.ctrlKey || event.metaKey) || (event.code !== 'KeyR' && event.key.toLowerCase() !== 'r')) return
      const eventTarget = event.target instanceof Element ? event.target : document.activeElement
      const target = eventTarget === document.body || eventTarget === document.documentElement
        ? lastShortcutTargetRef.current : eventTarget
      if (!target?.isConnected || target.closest('[role="dialog"], [aria-modal="true"], [inert]')) return
      if (workspaceViewRef.current && !workspaceViewRef.current.root.current?.contains(target)) return
      let id: string | null
      if (dock) {
        const surface = target.closest<HTMLElement>('[data-dock-panel], [data-dock-body]')
        if (!surface || !dock.host?.contains(surface) || surface.dataset.workspacePanel !== 'agent'
          || !surface.checkVisibility({ visibilityProperty: true })) return
        const group = surface.dataset.dockPanel ?? surface.dataset.dockBody!
        if (pickerOpen && pickerGroup === group) return
        id = groupActive(group)
      } else {
        if (pickerOpen || !agentOpen || !shortcutScopeRef.current?.contains(target)
          || !shortcutScopeRef.current.checkVisibility({ visibilityProperty: true })) return
        id = activeId
      }
      if (!id) return
      const tab = tabs.find(tab => tab.id === id)
      if (!tab?.runtime || runtimeOf(tab.runtime).surface === 'terminal') return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat) sendersRef.current.get(sessionKey(workspacePath, id))?.({ type: 'clear_session' })
    }
    document.addEventListener('pointerdown', recordTarget, true)
    document.addEventListener('focusin', recordTarget, true)
    window.addEventListener('keydown', clearConversation, true)
    return () => {
      document.removeEventListener('pointerdown', recordTarget, true)
      document.removeEventListener('focusin', recordTarget, true)
      window.removeEventListener('keydown', clearConversation, true)
    }
  }, [activeId, agentOpen, dock, groupActive, pickerOpen, pickerGroup, tabs])

  const toggleInfo = useCallback((id: string) => {
    setInfoTabs((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  // 대화에서 뽑은 이름 — 사람이 직접 붙인 이름은 건드리지 않는다(불러온 세션 제목도 여기로 온다)
  const setTabLabel = useCallback((id: string, label: string, partial: boolean, targetWs: string | null = workspacePath) => {
    const update = isMainWs(targetWs) ? setTabs : (targetWs ? otherSnapshotsRef.current[targetWs]?.setTabs : undefined)
    update?.((prev) => withAutoLabel(prev, id, label,
      partial ? runtimeOf(prev.find(tab => tab.id === id)?.runtime ?? DEFAULT_RUNTIME_ID).label : undefined))
  }, [workspacePath, isMainWs])

  const renameTab = useCallback((id: string, label: string) => {
    setTabs((prev) => withRename(prev, id, label))
  }, [])
  // Clearing a session's name hands naming back to its agent (or team).
  const renameSession = useCallback((id: string, title: string, targetWs: string | null = workspacePath) => {
    const update = isMainWs(targetWs) ? setTabs : (targetWs ? otherSnapshotsRef.current[targetWs]?.setTabs : undefined)
    update?.((prev) => {
      const target = prev.find(tab => tab.id === id)
      const fallback = target?.teamId
        ? (teamsById[target.teamId]?.name ?? target.label)
        : runtimeOf(target?.runtime ?? DEFAULT_RUNTIME_ID).label
      return withRename(prev, id, title, fallback)
    })
  }, [workspacePath, isMainWs, teamsById])

  /** Positions count only the tabs of one group; the ledger keeps every kind in one list. */
  const reorderWithin = (list: AgentTab[], targetWs: string | null = workspacePath) => (from: number, to: number) => {
    const source = list[from]?.id, target = list[to]?.id
    if (!source || !target) return
    const update = isMainWs(targetWs) ? setTabs : (targetWs ? otherSnapshotsRef.current[targetWs]?.setTabs : undefined)
    update?.((prev) => {
      const next = [...prev], a = next.findIndex(tab => tab.id === source), b = next.findIndex(tab => tab.id === target)
      if (a < 0 || b < 0) return prev
      next.splice(b, 0, ...next.splice(a, 1))
      return next
    })
  }

  const setTabInfo = useCallback((id: string, runtime: string, cwd: string, info: TabInfo, targetWs: string | null = workspacePath) => {
    const isMain = isMainWs(targetWs)
    const updateInfos = isMain ? setInfos : (targetWs ? otherSnapshotsRef.current[targetWs]?.setInfos : undefined)
    const updateTabs = isMain ? setTabs : (targetWs ? otherSnapshotsRef.current[targetWs]?.setTabs : undefined)
    updateInfos?.((prev) =>
      prev[id]?.busy === info.busy && prev[id]?.awaitingApproval === info.awaitingApproval && prev[id]?.sessionId === info.sessionId && prev[id]?.backgroundTasks === info.backgroundTasks && prev[id]?.pendingRuntime === info.pendingRuntime
      && prev[id]?.usage === info.usage && prev[id]?.model === info.model && prev[id]?.connected === info.connected ? prev : { ...prev, [id]: info },
    )
    if (info.sessionId) {
      updateTabs?.((prev) => withSessionId(prev, id, runtime, cwd, info.sessionId, runtimeOf(runtime).label))
      if (isMain) onRuntimeReady?.(runtime)
    }
  }, [workspacePath, isMainWs, onRuntimeReady])

  const forgetTabSession = useCallback((id: string, runtime: string, cwd: string, targetWs: string | null = workspacePath) => {
    const update = isMainWs(targetWs) ? setTabs : (targetWs ? otherSnapshotsRef.current[targetWs]?.setTabs : undefined)
    update?.((prev) => withSessionId(prev, id, runtime, cwd, null, runtimeOf(runtime).label))
  }, [workspacePath, isMainWs])

  const hasWorktreeTabs = tabs.some(tab => !!tab.worktreeSlot)
  const busyOutsideSlots = tabs.some(tab => !isTerminalRuntime(tab.runtime) && !tab.worktreeSlot && infos[tab.id]?.busy === true)
  const needsWorktreePool = (agentOpen && tabsSynced && !!workspacePath) || pickerOpen || hasWorktreeTabs || busyOutsideSlots
  useEffect(() => {
    if (needsWorktreePool) refreshWorktreePool()
  }, [needsWorktreePool, refreshWorktreePool])
  const showsOrphans = gridVisible && allowAgent && tabsSynced
  useEffect(() => { if (showsOrphans) refreshWorktreePool() }, [showsOrphans, refreshWorktreePool])
  useEffect(() => {
    if (!workspacePath || (!needsWorktreePool && !showsOrphans)) return
    const onPoolChanged = (event: Event) => {
      const target = (event as CustomEvent<{ workspacePath?: string }>).detail?.workspacePath
      if (!target || target === workspacePath) refreshWorktreePool()
    }
    window.addEventListener('mew:worktree-pool-changed', onPoolChanged)
    return () => window.removeEventListener('mew:worktree-pool-changed', onPoolChanged)
  }, [workspacePath, needsWorktreePool, showsOrphans, refreshWorktreePool])
  const worktreeSlotsById = useMemo(() => slotsById(worktreePool), [worktreePool])
  // Without the ledger every slot would look abandoned.
  const orphanSlotsOf = (pool: WorktreePoolSummary | null | undefined, open: AgentTab[], synced: boolean) => synced ? pool?.slots.filter(slot => holdsWork(slot)
    && (!slot.ownerAccount || slot.ownerAccount === cacheAccount) && !open.some(tab => tab.worktreeSlot === slot.slotId)) ?? [] : []
  const orphanSlots = orphanSlotsOf(worktreePool, tabs, tabsSynced)
  // The docked grid shows them on the project divider. An embedded panel has only the picker.
  const pickerOrphans = dock ? undefined : orphanSlots
  const openWorktreeSlot = (tab: AgentTab, targetWs: string | null = workspacePath) => {
    if (!tab.worktreeSlot) return
    ;(isMainWs(targetWs) ? refreshWorktreePool : targetWs ? otherSnapshotsRef.current[targetWs]?.refreshWorktreePool : undefined)?.()
    setInspectingSlot({ slotId: tab.worktreeSlot, tabId: tab.id, workspacePath: targetWs })
  }
  const toggleTabWorktree = async (id: string, targetWs: string | null = workspacePath, startup = false): Promise<boolean> => {
    const isMain = isMainWs(targetWs)
    const owner = isMain ? null : (targetWs ? otherSnapshotsRef.current[targetWs] : undefined)
    if (!isMain && !owner) return false
    const key = sessionKey(targetWs, id)
    if (worktreeToggling[key]) return false
    const list = owner ? owner.tabs : tabs
    const sessionInfos = owner ? owner.infos : infos
    const tab = list.find(candidate => candidate.id === id)
    if (!tab?.runtime || isTerminalRuntime(tab.runtime) || !startup && sessionInfos[id]?.busy === true) return false
    const pool = owner ? owner.worktreePool : worktreePool
    if (!pool?.supported) return false
    const updateTabs = owner ? owner.setTabs : setTabs
    const updateInfos = owner ? owner.setInfos : setInfos
    const refreshPool = owner ? owner.refreshWorktreePool : refreshWorktreePool
    const targetApi = owner ? owner.api : api
    const sessionId = tab.cwd ? sessionIdOf(tab, tab.runtime, tab.cwd) : null
    const continueFrom = sessionId ? `${tab.runtime}:${sessionId}` : tab.continueFrom

    if (tab.worktreeSlot) {
      if (pool.verifiedLanding) return false
      const slot = pool.slots.find(item => item.slotId === tab.worktreeSlot)
      if (slot && holdsWork(slot)) {
        openWorktreeSlot(tab, targetWs)
        return false
      }
      setWorktreeToggling(prev => ({ ...prev, [key]: true }))
      try {
        await targetApi.releaseWorktreeSlot(tab.worktreeSlot, { force: false })
        sendersRef.current.get(key)?.({ type: 'close_session', keepStartupQueue: true })
        updateInfos(({ [id]: _previous, ...keep }) => keep)
        const primaryCwd = pool.primaryRoot || (isMain ? (workingPath ?? workspacePath ?? tab.cwd ?? '') : (targetWs ?? tab.cwd ?? ''))
        updateTabs(previous => previous.map(candidate => candidate.id !== id ? candidate : {
          ...candidate, cwd: primaryCwd, worktreeSlot: undefined, ...(continueFrom ? { continueFrom } : {}),
        }))
        keepInMain(key)
        refreshPool()
        return true
      } catch {
        refreshPool()
        openWorktreeSlot(tab, targetWs)
        return false
      } finally {
        setWorktreeToggling(({ [key]: _done, ...rest }) => rest)
      }
    }

    setWorktreeToggling(prev => ({ ...prev, [key]: true }))
    try {
      const { cwd, slot } = await targetApi.acquireWorktreeSlot({ mode: 'isolated', tabId: id, ensureGitignore: true })
      if (!slot || cwd !== slot.path || cwd === pool.primaryRoot) return false
      sendersRef.current.get(key)?.({ type: 'close_session', keepStartupQueue: true })
      updateInfos(({ [id]: _previous, ...keep }) => keep)
      updateTabs(previous => previous.map(candidate => candidate.id !== id ? candidate : {
        ...candidate, cwd, worktreeSlot: slot.slotId, ...(continueFrom ? { continueFrom } : {}),
      }))
      setKeptInMain(previous => {
        const next = new Set(previous)
        next.delete(key)
        return next
      })
      refreshPool()
      return true
    } catch (err) {
      // A waiting message decides by the reason whether another try can help.
      if (startup) throw err
      console.error(err)
      return false
    } finally {
      setWorktreeToggling(({ [key]: _done, ...rest }) => rest)
    }
  }
  const sendWorktreeRepairPrompt = (tabId: string, prompt: string, targetWs: string | null) => {
    const sender = sendersRef.current.get(sessionKey(targetWs, tabId))
    if (sender) sender({ type: 'prompt', text: prompt })
    else inlinePrompts.current.set(sessionKey(targetWs, tabId), prompt)
    activate(tabId, undefined, targetWs)
  }
  const inspectingOwner = inspectingSlot?.workspacePath && !isMainWs(inspectingSlot.workspacePath) ? otherSnapshots[inspectingSlot.workspacePath] : undefined
  const inspectingPool = inspectingOwner ? inspectingOwner.worktreePool : worktreePool
  const inspectingTabs = inspectingOwner ? inspectingOwner.tabs : tabs
  const inspectingInfos = inspectingOwner ? inspectingOwner.infos : infos
  const worktreeDialog = inspectingSlot ? (
    <WorkspaceApiProvider client={inspectingOwner?.api ?? api}><WorktreeSlotDialog
      key={`${inspectingSlot.workspacePath}:${inspectingSlot.slotId}`}
      slotId={inspectingSlot.slotId}
      project={inspectingOwner ? projectSectionLabel(inspectingOwner.workspacePath) : project}
      workspacePath={inspectingOwner ? inspectingOwner.workspacePath : workspacePath}
      slot={inspectingPool?.slots.find(slot => slot.slotId === inspectingSlot.slotId) ?? null}
      verified={inspectingPool?.verifiedLanding}
      defaultBranch={inspectingPool?.defaultBranch || 'main'}
      onClose={() => setInspectingSlot(null)}
      onRefreshPool={inspectingOwner ? inspectingOwner.refreshWorktreePool : refreshWorktreePool}
      agentBusy={inspectingTabs.some(tab => tab.worktreeSlot === inspectingSlot.slotId && inspectingInfos[tab.id]?.busy === true)}
      onSendRepairPrompt={inspectingSlot.tabId ? prompt => sendWorktreeRepairPrompt(inspectingSlot.tabId!, prompt, inspectingSlot.workspacePath) : undefined}
      onSlotReleased={slotId => {
        const owner = inspectingTabs.find(tab => tab.worktreeSlot === slotId)
        if (owner) finishCloseTabRef.current(owner.id, inspectingSlot.workspacePath)
      }}
    /></WorkspaceApiProvider>
  ) : null

  const [harnessSlot, setHarnessSlot] = useState<HTMLElement | null>(null)
  const activePickerWs = pickerWorkspace && !isMainWs(pickerWorkspace) && otherProjects.includes(pickerWorkspace) ? pickerWorkspace : workspacePath
  const pickerIsMain = isMainWs(activePickerWs)
  const newToolbar = (onClose?: () => void) => <NewAgentToolbar key={pickerIsMain ? workingPath : activePickerWs} cwd={pickerIsMain ? workingPath : activePickerWs} workspacePath={activePickerWs}
    projectName={pickerIsMain ? undefined : projectSectionLabel(activePickerWs)}
    onOpenGuidanceFile={onOpenGuidanceFile} refreshClaims={refreshSessionClaims}
    takenIds={allProjectTabs(activePickerWs, '')}
    onResume={session => addRuntimeTab(session.runtime ?? DEFAULT_RUNTIME_ID, undefined, 'agent', session)} onClose={onClose} />
  const renderSession = (tab: AgentTab, isActive: boolean, visible = isActive, viewOverride?: AgentSurface['mode'], targetWs: string | null = workspacePath) => {
    if (isTerminalRuntime(tab.runtime) ? !allowTerminal : !allowAgent) return null
    if (tab.runtime && runtimeOf(tab.runtime).surface === 'terminal' && !allowTerminal) return <p className="p-3 text-sm text-ink-secondary">{t('access.terminalRequired')}</p>
    const isMain = isMainWs(targetWs)
    const owner = isMain ? null : (targetWs ? otherSnapshots[targetWs] : undefined)
    if (!isMain && !owner) return null
    const sessionInfos = owner ? owner.infos : infos
    const sessionStore = owner ? owner.sessionItems : sessionItems
    const sessionSavedItems = owner ? owner.savedItems : savedItems
    const sessionSavedPreview = owner ? owner.savedPreview : (candidate: AgentTab) => {
      const sid = candidate.runtime && candidate.cwd ? sessionIdOf(candidate, candidate.runtime, candidate.cwd) : null
      return sid ? savedPreviews.get({ id: candidate.id, runtime: candidate.runtime!, cwd: candidate.cwd!, sessionId: sid }) : null
    }
    const sessionPool = owner ? owner.worktreePool : worktreePool
    const sessionSlot = tab.worktreeSlot ? sessionPool?.slots.find(slot => slot.slotId === tab.worktreeSlot) : undefined
    const tabKey = sessionKey(targetWs, tab.id)
    const autoReserve = !tab.worktreeSlot && sessionPool?.supported && tab.cwd === sessionPool.primaryRoot
      && (sessionPool.verifiedLanding || (sessionPool.autoIsolate !== false && !keptInMain.has(tabKey)))
    const worktreeToggle: ComposerWorktreeToggle = {
      active: !!tab.worktreeSlot || !!autoReserve,
      reservedOnSend: !!autoReserve,
      supported: sessionPool?.supported === true,
      automatic: !!sessionPool?.verifiedLanding,
      pending: !!worktreeToggling[sessionKey(targetWs, tab.id)],
      hasWork: !!sessionSlot && holdsWork(sessionSlot),
      uncommitted: sessionPool?.primaryDirtyFiles.length ?? 0,
      onToggle: () => autoReserve ? keepInMain(tabKey) : toggleTabWorktree(tab.id, targetWs),
    }
    if (tab.teamId) {
      const targetApi = owner?.api ?? api
      const team = teamsById[tab.teamId] ?? null
      const viewMode = dock ? (viewOverride ?? (surface?.id === tab.id && surface.workspacePath === targetWs ? surface.mode : 'chat')) : 'chat'
      const updateTargetTabs = isMain ? setTabs : owner!.setTabs
      const targetWorkspacePath = isMain ? (workspacePath ?? tab.cwd!) : targetWs!
      return (
        <WorkspaceApiProvider client={targetApi}>
          <AgentTeamSessionView
            cacheAccount={cacheAccount}
            tabId={tab.id}
            teamId={tab.teamId}
            team={team}
            teams={agentTeams}
            runs={teamRunsByTab[tab.id] ?? []}
            workspacePath={targetWorkspacePath}
            cwd={tab.cwd!}
            project={isMain ? project : projectSectionLabel(targetWs)}
            tree={isMain ? tree : NO_TREE}
            otherProjectApi={owner?.api}
            workspaceTree={isMain ? workspaceTree : undefined}
            focusedFilePath={isMain ? focusedFilePath : null}
            view={viewMode}
            popup={!!dock && viewMode === 'chat'}
            active={isActive}
            visible={visible}
            focusRequest={isActive && tab.id === inputFocus.id && inputFocus.workspacePath === targetWs ? inputFocus.count : 0}
            worktreeSupported={sessionPool?.supported === true}
            verifiedLanding={!!sessionPool?.verifiedLanding}
            draftScope={inputScopeFor(targetWs)}
            heading={dock ? <AgentSessionHeading tab={tab} team={team ?? undefined} info={sessionInfos[tab.id]}
              store={sessionStore} saved={null} onRename={(id, title) => renameSession(id, title, targetWs)} /> : undefined}
            onDismiss={dock ? closeSurface : undefined}
            onRunStarted={run => {
              setAgentTeamRuns(previous => [run, ...previous.filter(item => item.runId !== run.runId)])
              if (!tab.renamed && !tab.title && (!team || tab.label === team.name)) {
                const auto = messageName(run.task)
                if (auto) setTabLabel(tab.id, auto, false, targetWs)
              }
            }}
            onRunUpdated={next => {
              setAgentTeamRuns(previous => previous.map(item => item.runId === next.runId ? next : item))
            }}
            onRunsCleared={clearedTabId => {
              setAgentTeamRuns(previous => previous.filter(item => item.tabId !== clearedTabId))
            }}
            onSwitchTeam={nextTeam => {
              updateTargetTabs(prev => prev.map(item => item.id !== tab.id ? item : {
                ...item,
                teamId: nextTeam.id,
                teamIcon: nextTeam.icon ?? DEFAULT_TEAM_ICON,
                ...(!item.renamed && (!team || item.label === team.name) ? { label: nextTeam.name } : {}),
              }))
            }}
            onEditTeam={editTarget => {
              setTeamPickerEditing(editTarget)
              setTeamPickerWorkspace(targetWorkspacePath)
              refreshAgentTeams(false)
            }}
            onOpenWorktreeSlot={slotId => setInspectingSlot({ slotId, workspacePath: targetWorkspacePath })}
            onOpenFile={onOpenFile}
            onOpenProject={onOpenProject}
          />
        </WorkspaceApiProvider>
      )
    }
    const revisions = owner ? owner.resumeRevisions : resumeRevisions
    const resumeSessionId = sessionIdOf(tab, tab.runtime!, tab.cwd!) ?? null
    return (runtimeOf(tab.runtime!).surface === 'terminal' ? (
              <AgentTerminalView
                drafts={terminalDrafts.current}
                active={isActive}
                runtime={tab.runtime!}
                tabId={tab.id}
                cwd={tab.cwd!}
                activeFilePath={focusedFilePath}
                getSelectedText={getSelectedText}
                renderCommandButtons={isTerminalRuntime(tab.runtime) ? renderCommandButtons : undefined}
              />
            ) : <AgentSessionView
              key={cacheAccount}
              cacheAccount={cacheAccount}
              notificationWorkspace={targetWs ?? tab.cwd!}
              workingWorkspace={isMain ? (workingPath ?? workspacePath ?? tab.cwd!) : (targetWs ?? tab.cwd!)}
              notificationFocused={notificationFocused && agentOpen && isActive}
              allowTerminal={allowTerminal}
              onTerminalDraft={command => addRuntimeTab('shell', undefined, 'terminal', undefined, false, undefined, command)}
              tabId={tab.id}
              active={isActive}
              view={dock ? (viewOverride ?? (surface?.id === tab.id && surface.workspacePath === targetWs ? surface.mode : 'chat')) : 'chat'}
              heading={dock ? <AgentSessionHeading tab={tab} info={sessionInfos[tab.id]}
                worktreeSlot={isMain && tab.worktreeSlot ? worktreeSlotsById[tab.worktreeSlot] : undefined}
                onOpenWorktreeSlot={isMain && tab.worktreeSlot ? () => openWorktreeSlot(tab) : undefined}
                store={sessionStore} saved={sessionSavedItems(tab)} onRename={(id, title) => renameSession(id, title, targetWs)} /> : undefined}
              onDismiss={dock ? closeSurface : undefined}
              // Only closing sessions pass viewOverride; they leave the bar's Skills and MCP buttons to the incoming one.
              harnessSlot={dock ? (visible && !viewOverride && surface?.mode === 'chat' ? harnessSlot : null) : undefined}
              onShowChat={() => showSession(tab.id, 'chat', targetWs)}
              focusRequest={isActive && tab.id === inputFocus.id && inputFocus.workspacePath === targetWs ? inputFocus.count : 0}
              takeInlinePrompt={(id) => takeInlinePrompt(id, targetWs)}
              onRequireSlot={autoReserve ? () => toggleTabWorktree(tab.id, targetWs, true)
                : !sessionPool && targetWs && !tab.worktreeSlot ? async () => {
                  (owner?.refreshWorktreePool ?? refreshWorktreePool)()
                  return false
                } : undefined}
              worktree={worktreeToggle}
              initialPrompt={isMain && startupPrompt?.tabId === tab.id ? startupPrompt : undefined}
              visible={visible}
              runtime={tab.runtime!}
              cwd={tab.cwd!}
              preset={tab.preset}
              resumeSessionId={resumeSessionId}
              resumeRevision={revisions[tab.id] ?? 0}
              continueFrom={resumeSessionId ? undefined : tab.continueFrom}
              savedHistoryPreview={resumeSessionId ? sessionSavedPreview(tab) : null}
              takenIds={allProjectTabs(targetWs, tab.id)}
              onRefreshClaims={refreshSessionClaims}
              onResumeSession={(session, inPlace) => resumeSessionInTab(tab.id, session, targetWs, inPlace)}
              project={isMain ? project : projectSectionLabel(targetWs)}
              tree={isMain ? tree : NO_TREE}
              otherProjectApi={owner?.api}
              workspaceTree={isMain ? workspaceTree : undefined}
              focusedFilePath={isMain ? focusedFilePath : null}
              onLabel={(id, label, partial) => setTabLabel(id, label, partial, targetWs)}
              onInfo={(id, runtime, cwd, info) => setTabInfo(id, runtime, cwd, info, targetWs)}
              onItems={sessionStore.set}
              onQueue={(owner ? owner.sessionQueues : sessionQueues).set}
              onForgetSession={(id, runtime, cwd) => forgetTabSession(id, runtime, cwd, targetWs)}
              onRegister={registerFor(targetWs)}
              onOpenFile={onOpenFile}
              onOpenProject={onOpenProject}
              onOpenGuidanceFile={onOpenGuidanceFile}
              onBackToPicker={() => showNewTabPicker('agent', targetWs)}
              onRuntimeChange={(runtime) => switchTabRuntime(tab.id, runtime, targetWs)}
              showInfo={isActive && isMain && infoTabs.has(tab.id)}
              onToggleInfo={() => toggleInfo(tab.id)}
            />)
  }
  const refreshAgentTeams = useCallback((showLoading = false) => {
    if (!allowAgent) return
    if (showLoading) setAgentTeamsLoading(true)
    void Promise.all([
      api.fetchAgentTeams().then(data => { if (Array.isArray(data?.teams)) setAgentTeams(data.teams) }).catch(() => {}),
      api.fetchAgentTeamRuns().then(data => { if (Array.isArray(data?.runs)) setAgentTeamRuns(data.runs) }).catch(() => {}),
    ]).finally(() => { if (showLoading) setAgentTeamsLoading(false) })
  }, [allowAgent, api])

  const teamSurfaceOpen = teamPickerWorkspace !== null || openTeamRunId !== null
  const hasRunningTeam = agentTeamRuns.some(run => run.state === 'running')

  useEffect(() => {
    if (!allowAgent || !tabsSynced || (!gridVisible && !teamSurfaceOpen)) return
    refreshAgentTeams(false)
    const onChanged = () => refreshAgentTeams(false)
    window.addEventListener('mew:agent-teams-changed', onChanged)
    window.addEventListener('mew:worktree-pool-changed', onChanged)
    return () => {
      window.removeEventListener('mew:agent-teams-changed', onChanged)
      window.removeEventListener('mew:worktree-pool-changed', onChanged)
    }
  }, [allowAgent, tabsSynced, gridVisible, teamSurfaceOpen, refreshAgentTeams])

  useEffect(() => {
    if (!hasRunningTeam || (!gridVisible && !teamSurfaceOpen)) return
    const timer = window.setInterval(() => refreshAgentTeams(false), 2000)
    return () => window.clearInterval(timer)
  }, [hasRunningTeam, gridVisible, teamSurfaceOpen, refreshAgentTeams])

  const openTeamPicker = (targetWs: string | null = workspacePath) => {
    focusGroup('agent')
    setPickerOpen(false)
    setOpenTeamRunId(null)
    setTeamPickerEditing(null)
    setTeamPickerWorkspace(targetWs ?? '')
    refreshAgentTeams(agentTeams.length === 0)
  }

  const addTeamSession = (team: AgentTeamConfig, targetWs: string | null = workspacePath) => {
    const isMain = isMainWs(targetWs)
    const owner = !isMain && targetWs ? otherSnapshotsRef.current[targetWs] : undefined
    if (!isMain && !owner) return
    const cwd = isMain ? (workingPath ?? workspacePath ?? defaultCwd ?? '') : targetWs!
    if (!cwd) return
    const tab: AgentTab = {
      id: Math.random().toString(36).slice(2, 10),
      label: team.name,
      cwd,
      teamId: team.id,
      teamIcon: team.icon ?? DEFAULT_TEAM_ICON,
    }
    setTeamPickerWorkspace(null)
    setTeamPickerEditing(null)
    setOpenTeamRunId(null)
    setPickerOpen(false)
    focusGroup('agent')
    if (!isMain && owner) {
      owner.setTabs(prev => [...prev, tab])
      owner.setActiveId(tab.id)
      owner.setOpened(prev => new Set(prev).add(tab.id))
      showSession(tab.id, 'chat', targetWs)
      return
    }
    setTabs(prev => [...prev, tab])
    selectLocalTab(tab)
    setOpened(prev => new Set(prev).add(tab.id))
    showSession(tab.id, 'chat', workspacePath)
  }

  const deleteTeamRun = (runId: string) => {
    void api.deleteAgentTeamRun(runId).then(() => {
      setAgentTeamRuns(previous => previous.filter(run => run.runId !== runId))
      setOpenTeamRunId(current => current === runId ? null : current)
    }).catch(() => {})
  }

  const openTeamRun = openTeamRunId ? agentTeamRuns.find(run => run.runId === openTeamRunId) ?? null : null
  const teamRunsForWorkspace = (targetWs: string | null) => {
    if (!targetWs) return []
    const normalized = targetWs.replace(/[\\/]+$/, '')
    return agentTeamRuns.filter(run => run.workspacePath.replace(/[\\/]+$/, '') === normalized)
  }

  const shown = pickingAgent || teamSurfaceOpen ? null : surface
  const exiting = !pickingAgent && !teamSurfaceOpen && exitingSurface && (!shown || (!!exitingSurface.slide && shown.mode === 'chat' && (exitingSurface.id !== shown.id || exitingSurface.workspacePath !== shown.workspacePath))) && hasSessionHost(exitingSurface) ? exitingSurface : null
  const showChatBackdrop = shown?.mode === 'chat' || exiting?.mode === 'chat'
  const chatBackdropClosing = shown?.mode !== 'chat' && exiting?.mode === 'chat'
  const closePicker = () => { setPickerOpen(false); setPickerWorkspace(workspacePath) }
  // Only what is on screen may take Esc and Back; a hidden panel leaves them to the foreground.
  const onScreen = gridVisible && allowAgent && tabsSynced
  const addSession = (targetWs: string | null = workspacePath) => { focusGroup('agent'); setTeamPickerWorkspace(null); setOpenTeamRunId(null); openDefaultTab('agent', targetWs) }
  // Closing acts on what the user sees: the new-session popup, the open session, or the focused card.
  const closeFocusedSession = () => {
    const focusedCard = document.activeElement?.closest<HTMLElement>('[data-agent-session-card]')
    const id = surfaceId ?? focusedCard?.dataset.agentSessionCard
    const targetWs = surface ? surface.workspacePath : (focusedCard?.dataset.agentSessionWorkspace ?? workspacePath)
    if (teamPickerWorkspace !== null) setTeamPickerWorkspace(null)
    else if (openTeamRunId !== null) setOpenTeamRunId(null)
    else if (pickingAgent) closePicker()
    else if (id) closeTab(id, targetWs, surface?.mode === 'chat')
  }
  const mergeClaims = useCallback((claims: AgentSessionClaim[]) => {
    setSessionClaims(previous => {
      if (!claims.length) return previous
      const map = new Map(previous.map(claim => [`${claim.workspacePath}\0${claim.tabId}\0${claim.sessionId}`, claim]))
      let changed = false
      for (const claim of claims) {
        const key = `${claim.workspacePath}\0${claim.tabId}\0${claim.sessionId}`
        if (!map.has(key)) { map.set(key, claim); changed = true }
      }
      return changed ? [...map.values()] : previous
    })
  }, [])
  const projectCommandButton = (sectionPath: string | null, sectionLabel: string, sectionApi?: typeof api) => (
    allowCommands && sectionPath && sectionApi ? (
      <span data-agent-project-commands={sectionPath} className="inline-flex shrink-0 items-center">
        <WorkspaceApiProvider client={sectionApi}>
          <CommandButtonMenu
            project={WORKSPACE_PROJECT}
            shortcutEnabled={false}
            workspacePath={sectionPath}
            title={uiText("{p0} 명령어 버튼", { p0: sectionLabel })}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          />
        </WorkspaceApiProvider>
      </span>
    ) : undefined
  )
  const mainLabel = projectSectionLabel(workspacePath)
  const mainCommandPath = workingPath ?? workspacePath
  const gridSections: AgentGridSection[] = [
    {
      workspacePath: workspacePath ?? '',
      label: mainLabel,
      main: true,
      tabs: agentTabs,
      infos,
      worktreeSlots: worktreeSlotsById,
      orphanSlots,
      onOpenSlot: slotId => setInspectingSlot({ slotId, workspacePath }),
      store: sessionItems,
      draftScope: inputScope,
      queues: sessionQueues,
      savedItems,
      adding: pickingAgent && pickerIsMain,
      addingTeam: teamPickerWorkspace !== null && isMainWs(teamPickerWorkspace),
      teamsById,
      teamRuns: teamRunsForWorkspace(workspacePath),
      openTeamRunId,
      onOpen: id => activate(id, undefined, workspacePath),
      onClose: id => closeTab(id, workspacePath),
      onRename: (id, title) => renameSession(id, title, workspacePath),
      onReorder: reorderWithin(agentTabs, workspacePath),
      onAdd: () => addSession(workspacePath),
      onAddTeam: workspacePath ? () => openTeamPicker(workspacePath) : undefined,
      onOpenTeamRun: runId => { focusGroup('agent'); setPickerOpen(false); setTeamPickerWorkspace(null); setOpenTeamRunId(runId) },
      onDeleteTeamRun: deleteTeamRun,
      onOpenWorktreeSlot: openWorktreeSlot,
      commandMenu: projectCommandButton(mainCommandPath, mainLabel, api),
      onCompose: id => { if (surface?.id === id && surface.workspacePath === workspacePath && surface.mode === 'composer') closeSurface(); else activate(id, 'composer', workspacePath) },
    },
    ...otherProjects.map((otherPath): AgentGridSection => {
      const snap = otherSnapshots[otherPath]
      const list = snap?.agentTabs ?? []
      const label = projectSectionLabel(otherPath)
      return {
        workspacePath: otherPath,
        label,
        main: false,
        tabs: list,
        infos: applyTeamTabInfos(snap?.infos ?? {}, list),
        worktreeSlots: slotsById(snap?.worktreePool),
        orphanSlots: orphanSlotsOf(snap?.worktreePool, snap?.tabs ?? [], !!snap?.tabsSynced),
        onOpenSlot: slotId => setInspectingSlot({ slotId, workspacePath: otherPath }),
        onOpenWorktreeSlot: tab => openWorktreeSlot(tab, otherPath),
        store: snap?.sessionItems ?? sessionItems,
        draftScope: inputScopeFor(otherPath),
        queues: snap?.sessionQueues ?? sessionQueues,
        savedItems: snap?.savedItems ?? (() => null),
        adding: pickingAgent && activePickerWs === otherPath,
        addingTeam: teamPickerWorkspace === otherPath,
        teamsById,
        teamRuns: teamRunsForWorkspace(otherPath),
        openTeamRunId,
        onOpen: id => activate(id, undefined, otherPath),
        onClose: id => closeTab(id, otherPath),
        onRename: (id, title) => renameSession(id, title, otherPath),
        onReorder: reorderWithin(list, otherPath),
        onAdd: () => addSession(otherPath),
        onAddTeam: () => openTeamPicker(otherPath),
        onOpenTeamRun: runId => { focusGroup('agent'); setPickerOpen(false); setTeamPickerWorkspace(null); setOpenTeamRunId(runId) },
        onDeleteTeamRun: deleteTeamRun,
        onOpenProject: onOpenProject ? () => onOpenProject(otherPath) : undefined,
        commandMenu: projectCommandButton(otherPath, label, snap?.api),
        onCompose: id => { if (surface?.id === id && surface.workspacePath === otherPath && surface.mode === 'composer') closeSurface(); else activate(id, 'composer', otherPath) },
      }
    }),
  ]
  const popupSurface = [pickingAgent, teamPickerWorkspace, openTeamRunId, shown?.mode, shown?.workspacePath, shown?.id].join('\n')
  if (dock) return <AgentPopupHost value={{ element: popupHost, onScreen, surface: popupSurface }}>
    {closeConfirmation}
    {worktreeDialog}
    {crossProjectEnabled && otherProjects.map(otherPath => (
      <OtherProjectAgentSync
        key={otherPath}
        workspacePath={otherPath}
        cacheAccount={cacheAccount}
        allowAgent={allowAgent}
        gridVisible={gridVisible}
        foldPreview={previewItems}
        onSnapshot={updateOtherSnapshot}
        onClaims={mergeClaims}
        onRemove={removeOtherSnapshot}
      />
    ))}
    {allowAgent && <DockPanel id="agent" tabs={agentTabs.map(tab => tab.id)} kind="agent" visible={agentOpen} onFocus={() => focusGroup('agent')}>
      <AgentSessionBar
        leading={<AgentUsageBar key={cacheAccount} account={cacheAccount} enabled={onScreen} tabs={agentTabs} infos={infos} canViewSessions={allowTerminal} />}
        projectPath={shown?.mode === 'chat' ? shown.workspacePath ?? workspacePath : null}
        onAdd={addSession} onCloseSession={closeFocusedSession} onReopen={() => reopenTab('agent')}
        onClosePanel={() => { if (!dock.desktop || !dock.closeGroup('agent')) onClose() }}>
        {(() => {
          const activePopupTab = shown?.mode === 'chat' && isMainWs(shown.workspacePath) ? agentTabs.find(tab => tab.id === shown.id && tab.worktreeSlot) : undefined
          return activePopupTab?.worktreeSlot ? (
            <WorktreeSlotBadge slotId={activePopupTab.worktreeSlot} slot={worktreeSlotsById[activePopupTab.worktreeSlot]} onClick={() => openWorktreeSlot(activePopupTab)} />
          ) : null
        })()}
        {/* An open single-agent conversation fills this slot itself; team sessions keep workspace Skills/MCP available. */}
        <span ref={setHarnessSlot} className="flex items-center gap-1">
          {(shown?.mode !== 'chat' || !!(isMainWs(shown.workspacePath)
            ? tabs.find(tab => tab.id === shown.id)?.teamId
            : otherSnapshots[shown.workspacePath ?? '']?.tabs.find(tab => tab.id === shown.id)?.teamId))
            && workingPath && <AgentHarnessButtons cwd={workingPath} />}
        </span>
        {onOpenGuidanceFile && <AgentGuidanceButton workspacePath={workspacePath} onOpenFile={onOpenGuidanceFile} openRequest={guidanceRequest} />}
      </AgentSessionBar>
      {/* The popups dim the grid with a spread shadow, so their translucent surfaces keep the theme's own tint. */}
      <DockInlineBody ref={attachAgentBody} group="agent" className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-deep [container-type:size]">
        <AgentDockContent onClose={closeFocusedSession} onReopen={() => reopenTab('agent')} onAdd={addSession}>
          {!tabsSynced ? <AgentRestoringView /> : <>
            {!pickingAgent && runtimeErrorNotice}
            <div inert={pickingAgent || teamSurfaceOpen || shown?.mode === 'chat'} className="flex min-h-0 flex-1 flex-col">
              <AgentSessionGrid sections={gridSections} tabs={agentTabs} workspacePath={workspacePath} queues={sessionQueues} infos={infos} worktreeSlots={worktreeSlotsById} store={sessionItems} savedItems={savedItems}
                openId={shown?.id ?? null} openWorkspacePath={shown?.workspacePath ?? null}
                composingId={shown?.mode === 'composer' ? shown.id : null} composingWorkspacePath={shown?.mode === 'composer' ? shown.workspacePath : null}
                adding={pickingAgent && pickerIsMain}
                onOpen={id => activate(id)} onClose={closeTab} onRename={renameSession} onReorder={reorderWithin(agentTabs)} onAdd={() => addSession(workspacePath)}
                onOpenWorktreeSlot={openWorktreeSlot}
                onCompose={id => { if (surface?.id === id && isMainWs(surface.workspacePath) && surface.mode === 'composer') closeSurface(); else activate(id, 'composer') }}
                onDismissComposer={closeSurface} />
            </div>
            {shown && <AgentPopupLayer onScreen={onScreen} onClose={closeSurface} backdrop={false} />}
            {showChatBackdrop && (
              <div
                data-agent-popup-backdrop={chatBackdropClosing ? undefined : ''}
                data-agent-popup-backdrop-exiting={chatBackdropClosing ? '' : undefined}
                aria-hidden="true"
                onClick={chatBackdropClosing ? undefined : closeSurface}
                className={`mew-popup-backdrop absolute inset-0 ${chatBackdropClosing ? `pointer-events-none ${BACKDROP_EXIT}` : returningToPanel ? '' : BACKDROP_ENTER}`}
              />
            )}
            {showChatBackdrop && (() => {
              const target = shown?.mode === 'chat' ? shown : exiting
              const targetWs = target?.workspacePath ?? workspacePath
              const isMainTarget = isMainWs(targetWs)
              const popupTabs = isMainTarget ? agentTabs : (otherSnapshots[targetWs ?? '']?.agentTabs ?? [])
              const popupInfos = isMainTarget ? infos : applyTeamTabInfos(otherSnapshots[targetWs ?? '']?.infos ?? {}, popupTabs)
              return (
                <AgentPopupTabs
                  onBack={closeSurface}
                  tabs={popupTabs}
                  activeId={target?.id ?? null}
                  infos={popupInfos}
                  teamsById={teamsById}
                  closing={chatBackdropClosing}
                  skipEnter={returningToPanel}
                  onActivate={id => activate(id, 'chat', targetWs)}
                  onCloseTab={id => closeTab(id, targetWs, true)}
                  onRename={(id, title) => renameSession(id, title, targetWs)}
                  onAdd={() => addSession(targetWs)}
                />
              )
            })()}
            {/* 안 보이는 세션도 붙어 있는 채로 둔다 — 돌고 있는 대화가 창을 닫았다고 멎으면 안 된다 */}
            {agentTabs.filter(tab => mountsSession(tab, opened)).map(tab => {
              const mode = shown?.id === tab.id && isMainWs(shown.workspacePath) ? shown.mode : null
              const closing = !mode && exiting?.id === tab.id && isMainWs(exiting.workspacePath) ? exiting.mode : null
              const slide = mode === 'chat' ? shown?.slide : closing === 'chat' ? exiting?.slide : undefined
              const className = sessionHostClass(mode, closing, slide, returningToPanel)
              const origin = mode === 'chat' ? shown?.origin : closing === 'chat' ? exiting?.origin : undefined
              return <div key={tab.id}
                data-agent-session-host={mode ?? (closing ? 'closing' : 'hidden')}
                data-closing={closing ?? undefined}
                data-slide={slide === 1 ? 'next' : slide === -1 ? 'prev' : undefined}
                aria-hidden={closing ? true : undefined}
                inert={!!closing}
                role="region"
                aria-label={sessionTitle(tab)}
                style={origin ? { transformOrigin: origin } : undefined}
                onTransitionEnd={closing ? (event) => {
                  if (event.target !== event.currentTarget) return
                  clearExitTimer()
                  setExitingSurface(null)
                } : undefined}
                className={className}>
                {renderSession(tab, agentOpen && !!mode && focusedGroup === 'agent', agentOpen && !!(mode || closing), closing ?? undefined)}
              </div>
            })}
            {otherProjects.flatMap(otherPath => {
              const snap = otherSnapshots[otherPath]
              if (!snap) return []
              return snap.agentTabs.filter(tab => mountsSession(tab, snap.opened)).map(tab => {
                const mode = shown?.id === tab.id && shown.workspacePath === otherPath ? shown.mode : null
                const closing = !mode && exiting?.id === tab.id && exiting.workspacePath === otherPath ? exiting.mode : null
                const slide = mode === 'chat' ? shown?.slide : closing === 'chat' ? exiting?.slide : undefined
                const className = sessionHostClass(mode, closing, slide, returningToPanel)
                const origin = mode === 'chat' ? shown?.origin : closing === 'chat' ? exiting?.origin : undefined
                return <div key={`${otherPath}\0${tab.id}`}
                  data-agent-session-host={mode ?? (closing ? 'closing' : 'hidden')}
                  data-agent-session-workspace={otherPath}
                  data-closing={closing ?? undefined}
                  data-slide={slide === 1 ? 'next' : slide === -1 ? 'prev' : undefined}
                  aria-hidden={closing ? true : undefined}
                  inert={!!closing}
                  role="region"
                  aria-label={sessionTitle(tab)}
                  style={origin ? { transformOrigin: origin } : undefined}
                  onTransitionEnd={closing ? (event) => {
                    if (event.target !== event.currentTarget) return
                    clearExitTimer()
                    setExitingSurface(null)
                  } : undefined}
                  className={className}>
                  {renderSession(tab, agentOpen && !!mode && focusedGroup === 'agent', agentOpen && !!(mode || closing), closing ?? undefined, otherPath)}
                </div>
              })
            })}
            {pickingAgent && <>
              <AgentPopupLayer onScreen={onScreen} onClose={closePicker} backdrop skipEnter={returningToPanel} />
              <div data-agent-new-session data-agent-new-workspace={activePickerWs ?? undefined} role="region" aria-label={pickerIsMain ? uiText("새 세션") : uiText("{p0} 새 세션", { p0: projectSectionLabel(activePickerWs) })} className={`${returningToPanel ? '' : `${POPUP_ENTER} `}absolute inset-x-2 top-2 mx-auto flex max-h-[calc(100%-1rem)] max-w-xl flex-col rounded-lg border border-edge-bright bg-surface-deep shadow-xl`}>
                {newToolbar(closePicker)}
                {runtimeErrorNotice}
                {openingRuntime || autoOpening ? <AgentRestoringView />
                  : <RuntimePicker canViewSessions={allowTerminal} orphanSlots={pickerIsMain ? pickerOrphans : undefined} onOpenSlot={slotId => setInspectingSlot({ slotId, workspacePath })} onSelect={(runtime) => addRuntimeTab(runtime, undefined, 'agent')} />}
              </div>
            </>}
            {teamPickerWorkspace !== null && <>
              <AgentPopupLayer onScreen={onScreen} onClose={() => { setTeamPickerWorkspace(null); setTeamPickerEditing(null) }} backdrop skipEnter={returningToPanel} />
              <AgentTeamPickerPopup
                key={teamPickerEditing?.id ?? 'picker'}
                workspaceLabel={teamPickerWorkspace && !isMainWs(teamPickerWorkspace) ? projectSectionLabel(teamPickerWorkspace) : undefined}
                teams={agentTeams}
                loading={agentTeamsLoading}
                initialEditingTeam={teamPickerEditing}
                onTeamsChanged={setAgentTeams}
                onSelectTeam={team => addTeamSession(team, teamPickerWorkspace || workspacePath)}
                onOpenSettings={onOpenGuidanceFile ? () => setGuidanceRequest(prev => ({ scope: 'teams', id: (prev?.id ?? 0) + 1 })) : undefined}
                onClose={() => { setTeamPickerWorkspace(null); setTeamPickerEditing(null) }}
              />
            </>}
            {openTeamRun && <>
              <AgentPopupLayer onScreen={onScreen} onClose={() => setOpenTeamRunId(null)} backdrop skipEnter={returningToPanel} />
              <AgentTeamRunPopup
                run={openTeamRun}
                onUpdated={next => setAgentTeamRuns(previous => previous.map(item => item.runId === next.runId ? next : item))}
                onOpenWorktreeSlot={slotId => setInspectingSlot({ slotId, workspacePath: openTeamRun.workspacePath })}
                onOpenFile={onOpenFile}
                onClose={() => setOpenTeamRunId(null)}
              />
            </>}
          </>}
        </AgentDockContent>
      </DockInlineBody>
    </DockPanel>}
    {allowTerminal && terminalGroups.map((group) => {
      const list = groupTabs(group), selected = groupActive(group), anyTerminal = tabs.length > agentTabs.length
      const picking = terminalOpen && ((pickerOpen && pickerGroup === group) || (tabsSynced && !anyTerminal))
      return <DockPanel key={group} id={group} tabs={list.map((tab) => tab.id)} kind="terminal" visible={terminalOpen && (picking || list.length > 0 || !anyTerminal)} onFocus={() => focusGroup(group)}>
        <TerminalTabBar group={group} tabs={list} activeId={selected} pickerOpen={picking} onActivate={activate}
          onAdd={() => { focusGroup(group); showNewTabPicker(group) }}
          onRename={renameTab} onReorder={reorderWithin(list)}
          onCloseTab={closeTab} onReopenTab={() => reopenTab(group)} onClosePanel={() => { if (!dock.desktop || !dock.closeGroup(group)) (onCloseTerminal ?? onClose)() }} />
        {(!tabsSynced || picking || !list.length || openRuntimeError) && <DockInlineBody group={group} className="relative flex min-h-0 flex-1 flex-col bg-surface-deep">
        <AgentDockContent onReopen={() => reopenTab(group)} onAdd={() => { focusGroup(group); showNewTabPicker(group) }}>
        {!tabsSynced && <div className="px-4 py-3 text-xs text-ink-muted" aria-busy="true">{uiText("불러오는 중…")}</div>}
        {tabsSynced && picking && <TerminalLauncher onSelect={(runtime) => addRuntimeTab(runtime, undefined, group)} />}
        {runtimeErrorNotice}
        </AgentDockContent>
        </DockInlineBody>}
      </DockPanel>
    })}
    {tabsSynced && allowTerminal && tabs.filter((tab) => isTerminalRuntime(tab.runtime) && tab.cwd && opened.has(tab.id)).map((tab) => {
      const group = groupOf(tab)
      const active = terminalOpen && groupActive(group) === tab.id && !(pickerOpen && pickerGroup === group)
      return <DockBody key={`${tab.id}:${tab.cwd}`} group={group} active={active} onFocus={() => focusGroup(group)}>
        <AgentDockContent onReopen={() => reopenTab(group)} onClose={() => closeTab(tab.id)} onAdd={() => { focusGroup(group); showNewTabPicker(group) }}>{renderSession(tab, active && focusedGroup === group, active)}</AgentDockContent>
      </DockBody>
    })}
  </AgentPopupHost>

  // Without a dock the panel is one conversation: no grid, tab bar, or window controls of its own.
  return (
    <AgentPopupHost value={{ element: popupHost, onScreen: true, surface: popupSurface }}>
    <div
      ref={attachPanel}
      className="relative flex h-full w-full flex-col bg-surface-deep"
      onMouseDown={dropOutsideFocus}
      onClick={dropInputFocusAfterPress}
    >
      {closeConfirmation}
      {worktreeDialog}
      {!tabsSynced && !pickerOpen && (() => {
        const tab = tabs.find((candidate) => candidate.id === activeId)
        return !tab?.runtime || runtimeOf(tab.runtime).surface !== 'terminal'
          ? <AgentRestoringView toolbar />
          : <div className="px-4 py-3 text-xs text-ink-muted" aria-busy="true">{uiText("대화 불러오는 중…")}</div>
      })()}
      {/* 서버 탭 상태를 확인하기 전에는 localStorage의 낡은 thread로 연결하지 않는다. */}
      {tabsSynced && tabs
        .filter((tab) => mountsSession(tab, opened))
        .map((tab) => {
          return (
          <div key={tab.id} className={!pickerOpen && tab.id === activeId ? 'min-h-0 flex-1' : 'hidden'}>
            {renderSession(tab, !pickerOpen && tab.id === activeId)}
          </div>
          )
        })}
      {pickerOpen && (
        <div className="relative flex min-h-0 flex-1 flex-col [container-type:size]">
          {allowAgent && agentOpen && newToolbar()}
          {runtimeErrorNotice}
          {openingRuntime || autoOpening || autoOpenPending ? <AgentRestoringView />
            : <RuntimePicker canViewSessions={allowTerminal} orphanSlots={pickerOrphans} onOpenSlot={slotId => setInspectingSlot({ slotId, workspacePath })} onSelect={(runtime) => addRuntimeTab(runtime, undefined, 'agent')} />}
        </div>
      )}
    </div>
    </AgentPopupHost>
  )
}

const POPUP_EXIT_MS = 200
/** Popups in the agent panel scale up and down as they appear and disappear. */
const POPUP_ENTER = 'transition-[scale,opacity] duration-200 ease-out starting:scale-90 starting:opacity-0 motion-reduce:transition-none'
const POPUP_EXIT = 'transition-[scale,opacity] duration-200 ease-in scale-90 opacity-0 motion-reduce:transition-none'
const TAB_SLIDE_EASE = 'ease-[cubic-bezier(0.22,1,0.36,1)]'
const TAB_SLIDE_ENTER_FROM_RIGHT = `transition-[translate,opacity] duration-200 ${TAB_SLIDE_EASE} translate-x-0 opacity-100 starting:translate-x-10 starting:opacity-0 motion-reduce:transition-none`
const TAB_SLIDE_ENTER_FROM_LEFT = `transition-[translate,opacity] duration-200 ${TAB_SLIDE_EASE} translate-x-0 opacity-100 starting:-translate-x-10 starting:opacity-0 motion-reduce:transition-none`
const TAB_SLIDE_EXIT_TO_LEFT = `transition-[translate,opacity] duration-200 ${TAB_SLIDE_EASE} -translate-x-10 opacity-0 motion-reduce:transition-none`
const TAB_SLIDE_EXIT_TO_RIGHT = `transition-[translate,opacity] duration-200 ${TAB_SLIDE_EASE} translate-x-10 opacity-0 motion-reduce:transition-none`
const BACKDROP_ENTER = 'transition-opacity duration-200 ease-out starting:opacity-0 motion-reduce:transition-none'
const BACKDROP_EXIT = 'transition-opacity duration-200 ease-in opacity-0 motion-reduce:transition-none'
/** The floating composer slides in and out like a toast from the bottom edge. */
const TOAST_ENTER = 'transition-[translate,opacity] duration-200 ease-out starting:translate-y-4 starting:opacity-0 motion-reduce:transition-none'
const TOAST_EXIT = 'transition-[translate,opacity] duration-200 ease-in translate-y-4 opacity-0 motion-reduce:transition-none'

function mountsSession(tab: AgentTab, opened: ReadonlySet<string>) {
  return (!!tab.runtime || !!tab.teamId) && !!tab.cwd && opened.has(tab.id)
}

function sessionHostClass(mode: AgentSurface['mode'] | null, closing: AgentSurface['mode'] | null, slide?: -1 | 1, skipEnter = false) {
  const popupBox = 'absolute inset-x-1.5 bottom-1.5 top-11 md:inset-x-2 md:bottom-2 md:top-12'
  if (mode === 'chat') {
    const enter = skipEnter ? '' : slide === 1 ? TAB_SLIDE_ENTER_FROM_RIGHT : slide === -1 ? TAB_SLIDE_ENTER_FROM_LEFT : POPUP_ENTER
    return `${enter ? `${enter} ` : ''}z-[1] ${popupBox}`
  }
  if (closing === 'chat') {
    const exit = slide === 1 ? TAB_SLIDE_EXIT_TO_LEFT : slide === -1 ? TAB_SLIDE_EXIT_TO_RIGHT : POPUP_EXIT
    return `${exit} pointer-events-none ${popupBox}`
  }
  if (mode === 'composer') return `${skipEnter ? '' : `${TOAST_ENTER} `}pointer-events-none absolute inset-0`
  if (closing === 'composer') return `${TOAST_EXIT} pointer-events-none absolute inset-0`
  return 'hidden'
}

/**
 * Backdrop and Esc/Back handling of a popup in the agent panel. Render it before the popup: when a hidden panel
 * returns, it then registers first and dialogs inside the popup stay above it.
 */
function AgentPopupLayer({ onScreen, onClose, backdrop, skipEnter = false }: { onScreen: boolean; onClose: () => void; backdrop: boolean; skipEnter?: boolean }) {
  useOverlayDismiss(onScreen && onClose, {
    escapePhase: 'bubble',
    closeOnEscape: event => !event.defaultPrevented && !event.isComposing
      && event.target instanceof Element && !!event.target.closest('[data-agent-session-host], [data-agent-popup-tabs], [data-agent-new-session], [data-agent-team-picker], [data-agent-team-run-popup]'),
  })
  return backdrop ? <div data-agent-popup-backdrop aria-hidden="true" onClick={onClose} className={`mew-popup-backdrop absolute inset-0 ${skipEnter ? '' : BACKDROP_ENTER}`} /> : null
}

function AgentPopupTab({
  tab,
  index,
  isActive,
  info,
  team,
  skipEnter = false,
  onActivate,
  onCloseTab,
  onRename,
}: {
  tab: AgentTab
  index: number
  isActive: boolean
  info?: TabInfo
  team?: AgentTeamConfig
  skipEnter?: boolean
  onActivate: (id: string) => void
  onCloseTab: (id: string) => void
  onRename: (id: string, title: string) => void
}) {
  useUiLocale()
  const runtime = runtimeOf(info?.pendingRuntime ?? tab.runtime ?? DEFAULT_RUNTIME_ID)
  const own = tab.teamId ? tab.label : (RUNTIMES.some(item => item.label === tab.label) ? '' : tab.label)
  const title = messageWords((tab.renamed && own) || tab.title || own || (tab.teamId ? (team?.name ?? uiText('에이전트 팀')) : runtime.label))
  const working = !info?.awaitingApproval && info?.busy
  const iconColor = info?.awaitingApproval ? 'text-orange-500' : working ? 'agent-tab-working text-accent' : tab.teamId ? 'text-accent' : 'text-ink-secondary'
  const textRef = useRef<HTMLSpanElement>(null)
  const [titleWidth, setTitleWidth] = useState<number | null>(null)
  const [editingTitle, setEditingTitle] = useState<string | null>(null)
  if (!isActive && editingTitle !== null) setEditingTitle(null)
  const finishRename = (save: boolean) => {
    if (editingTitle === null) return
    const next = editingTitle
    setEditingTitle(null)
    if (save && next.trim() !== title) onRename(tab.id, next)
  }
  useLayoutEffect(() => {
    const node = textRef.current
    if (!node) return
    const measure = () => {
      // Workspace zoom scales rectangles; the width style needs unzoomed pixels.
      const width = Math.ceil(node.getBoundingClientRect().width / (node.currentCSSZoom || 1))
      setTitleWidth(prev => (prev === width ? prev : width))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [title, editingTitle])
  const widthStyle = isActive
    ? (editingTitle !== null || titleWidth === null ? undefined : `${titleWidth}px`)
    : '0px'
  return (
    <div
      data-agent-popup-tab={tab.id}
      role="tab"
      aria-selected={isActive}
      aria-label={`${title} ${index + 1}`}
      title={isActive ? undefined : title}
      tabIndex={isActive ? 0 : -1}
      onClick={() => onActivate(tab.id)}
      onKeyDown={event => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onActivate(tab.id)
        }
      }}
      className={`flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border last-of-type:scroll-mr-8.5 text-xs transition-[background-color,border-color,color,padding] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${isActive
        ? `pl-2 pr-1 ${selectedPillTab}`
        : `px-2 ${unselectedPillTab}`}`}
    >
      <span className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center ${iconColor}`}>
        {tab.teamId ? <AgentTeamGlyph icon={team?.icon ?? tab.teamIcon} size={14} /> : <runtime.Glyph />}
      </span>
      <span className="shrink-0 tabular-nums text-[11px] font-medium text-ink-muted">{index + 1}</span>
      {/* 열린 탭만 제목을 펼친다. CSS grid와 개별 blur를 피해 측정한 픽셀 너비로 부드럽게 전환한다. */}
      {isActive && editingTitle !== null ? (
        <input
          autoFocus
          data-agent-popup-tab-title-input
          value={editingTitle}
          maxLength={200}
          aria-label={uiText('세션 제목')}
          onFocus={event => event.currentTarget.select()}
          onClick={event => event.stopPropagation()}
          onDoubleClick={event => event.stopPropagation()}
          onChange={event => setEditingTitle(event.target.value)}
          onBlur={() => finishRename(true)}
          onKeyDown={event => {
            event.stopPropagation()
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') { event.preventDefault(); finishRename(true) }
            if (event.key === 'Escape') { event.preventDefault(); finishRename(false) }
          }}
          className="w-[8.5rem] rounded bg-surface-deep px-1 text-xs text-ink outline-none select-text md:w-[11rem]"
        />
      ) : (
        <span
          data-agent-popup-tab-title
          data-tip={isActive ? uiText('더블클릭해서 제목 수정') : undefined}
          onDoubleClick={isActive ? event => { event.stopPropagation(); setEditingTitle(title) } : undefined}
          style={{ width: widthStyle }}
          className={`-ml-1.5 overflow-hidden whitespace-nowrap will-change-[width,opacity] transition-[width,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${isActive ? 'opacity-100' : 'opacity-0'}`}
        >
          <span ref={textRef} className="inline-block max-w-[8.5rem] truncate pl-1.5 align-bottom md:max-w-[11rem]">{title}</span>
        </span>
      )}
      {isActive && (
        <button
          type="button"
          data-agent-popup-tab-close={tab.id}
          aria-label={uiText('{p0} 닫기', { p0: title })}
          data-tip={uiText('세션 닫기')}
          onClick={event => {
            event.stopPropagation()
            onCloseTab(tab.id)
          }}
          className={`-ml-0.5 flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-full text-ink-muted ${skipEnter ? '' : 'transition-[width,opacity,margin,background-color,color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] starting:-ml-1.5 starting:w-0 starting:opacity-0 '}hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent motion-reduce:transition-none`}
        >
          <XGlyph small />
        </button>
      )}
    </div>
  )
}

/** Pill-shaped session tab bar floating above the open session popup in the grid view. */
function AgentPopupTabs({
  tabs,
  activeId,
  infos,
  teamsById,
  closing,
  skipEnter = false,
  onBack,
  onActivate,
  onCloseTab,
  onRename,
  onAdd,
}: {
  tabs: AgentTab[]
  activeId: string | null
  infos: Record<string, TabInfo>
  teamsById?: Record<string, AgentTeamConfig>
  closing: boolean
  skipEnter?: boolean
  onBack: () => void
  onActivate: (id: string) => void
  onCloseTab: (id: string) => void
  onRename: (id: string, title: string) => void
  onAdd: () => void
}) {
  useUiLocale()
  const autoScroll = useTabAutoScroll()
  if (!tabs.length) return null
  return (
    <div
      data-agent-popup-tabs-bar
      className={`absolute inset-x-1.5 top-1.5 z-10 md:inset-x-2 md:top-2 ${closing ? `pointer-events-none ${BACKDROP_EXIT}` : skipEnter ? '' : BACKDROP_ENTER}`}
    >
      <div
        ref={autoScroll}
        data-agent-popup-tabs
        data-tab-scroll-follow
        role="tablist"
        aria-label={uiText('에이전트 세션 탭')}
        className="flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab, index) => (
          <AgentPopupTab
            key={tab.id}
            tab={tab}
            index={index}
            isActive={tab.id === activeId}
            info={infos[tab.id]}
            team={tab.teamId ? teamsById?.[tab.teamId] : undefined}
            skipEnter={skipEnter}
            onActivate={onActivate}
            onCloseTab={onCloseTab}
            onRename={onRename}
          />
        ))}
        <button
          type="button"
          data-agent-popup-tab-add
          aria-label={uiText('새 세션')}
          data-tip={uiText('새 세션')}
          onClick={onAdd}
          className="flex size-7 shrink-0 items-center justify-center rounded-full border border-edge/70 bg-surface-deep/90 text-ink-secondary transition-colors hover:border-edge-bright/80 hover:bg-surface-raised/95 hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
        >
          <PlusGlyph />
        </button>
      </div>
      <button
        type="button"
        data-agent-popup-back
        aria-label={uiText("뒤로 가기")}
        data-tip={uiText("뒤로 가기")}
        disabled={closing}
        onClick={onBack}
        className="absolute left-1 top-full mt-2 flex size-7 items-center justify-center rounded-full border border-edge/70 bg-surface-raised/95 text-ink-secondary shadow-sm hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:size-9"
      >
        <ArrowLeft width={17} height={17} aria-hidden="true" />
      </button>
    </div>
  )
}

/** Top bar of the agent panel: desktop drag grip, optional leading status, view toggle or the open session's project, runtime-independent tools, and close. */
function AgentSessionBar({ leading, projectPath, onAdd, onCloseSession, onReopen, onClosePanel, children }: { leading?: ReactNode; projectPath: string | null; children: ReactNode; onAdd: () => void; onCloseSession: () => void; onReopen: () => boolean; onClosePanel: () => void }) {
  useUiLocale()
  const dock = useDock()
  const ref = useRef<HTMLDivElement>(null)
  useFocusedShortcutScope(ref, {
    closeTab: () => { onCloseSession(); return true },
    newTab: () => { onAdd(); return true },
    reopenTab: onReopen,
  })
  return <div data-dock-tab-bar data-agent-tab-bar="agent" tabIndex={-1} ref={ref} onBlur={event => { if (event.target === event.currentTarget) delete event.currentTarget.dataset.quietFocus }} className="flex h-9 shrink-0 items-center border-b border-edge bg-surface-deep">
    {/* Equal sides center the middle item in the bar; it shifts and shrinks before the tools do. */}
    <div className="flex min-w-0 flex-1 items-center">
      <DockGrip group="agent" />
      {leading && <div data-agent-bar-leading className="ml-1 flex min-w-0 items-center gap-1">{leading}</div>}
    </div>
    {projectPath
      ? <span data-agent-bar-project={projectPath} data-tip={projectPath} className="min-w-0 max-w-1/3 truncate px-2 text-xs font-medium text-ink">{projectSectionLabel(projectPath)}</span>
      : <AgentGridLayoutToggle />}
    <div className="flex flex-1 items-center justify-end">
      <div data-agent-bar-tools className="mr-1 flex min-w-0 items-center gap-1">{children}</div>
      {(!dock || dock.desktop) && <PanelCloseButton onClick={onClosePanel} aria-label={uiText("에이전트 닫기")} />}
    </div>
  </div>
}

function AgentDockContent({ children, onClose, onAdd, onReopen }: { children: ReactNode; onClose?: () => void; onAdd?: () => void; onReopen: () => boolean }) {
  useUiLocale()
  const ref = useRef<HTMLDivElement>(null)
  useFocusedShortcutScope(ref, {
    closeTab: () => { if (!onClose) return false; onClose(); return true },
    newTab: onAdd ? () => { onAdd(); return true } : undefined,
    reopenTab: onReopen,
  })
  return <div ref={ref} className="flex h-full min-h-0 flex-col" onMouseDown={dropOutsideFocus} onClick={dropInputFocusAfterPress}>{children}</div>
}

/** 공식 CLI TUI를 탭별 tmux에 직접 붙인다. 본문·입력·모바일 키는 일반 터미널과 같은 구현이다. */
function AgentTerminalView({
  drafts,
  active,
  runtime,
  tabId,
  cwd,
  activeFilePath,
  getSelectedText,
  renderCommandButtons,
}: {
  drafts: Map<string, string>
  active: boolean
  runtime: string
  tabId: string
  cwd: string
  activeFilePath: string | null
  getSelectedText?: () => string | null
  renderCommandButtons?: (run: (command: string) => void) => ReactNode
}) {
  const { startAgentTerminal, openSocket } = useWorkspaceApi()
  useUiLocale()
  const { t } = useI18n()
  const [session, setSession] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let alive = true
    setSession(null)
    setError(null)
    void startAgentTerminal(runtime, tabId, cwd)
      .then((result) => { if (alive) setSession(result.session) })
      .catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : String(err)) })
    return () => { alive = false }
  }, [cwd, retry, runtime, tabId, startAgentTerminal])

  if (session) return <TmuxTerminal initialCommand={drafts.get(tabId)} onCommandInitialized={() => drafts.delete(tabId)} socketFactory={openSocket} sessionName={session} inputPlaceholder={t('common.textInput')} activeFilePath={activeFilePath} getSelectedText={getSelectedText} renderCommandButtons={renderCommandButtons} insertRefTarget={active ? isTerminalRuntime(runtime) ? 'terminal' : 'agent' : null} />
  return (
    <div className="relative flex h-full items-center justify-center bg-surface-deep text-center">
      {error ? (
        <PanelNotice>
          {error}
          <button type="button" onClick={() => setRetry((value) => value + 1)} className="ml-2 rounded px-1.5 py-0.5 text-xs text-ink-secondary hover:bg-surface-raised">{uiText("다시 연결")}</button>
        </PanelNotice>
      ) : <div className="text-sm text-ink-muted">{uiText("터미널 여는 중…")}</div>}
    </div>
  )
}

/** 서버 원장 확인 전부터 같은 로딩 화면을 사용한다. 캐시 전사는 세션 준비 뒤에만 표시한다. */
function AgentRestoringView({ toolbar = false }: { toolbar?: boolean }) {
  const { t } = useI18n()
  return <div data-agent-restoring className="flex min-h-0 flex-1 flex-col overflow-hidden" aria-busy="true">
    {toolbar && <div aria-hidden="true" className="h-8 shrink-0 border-b border-edge bg-surface" />}
    <AgentLoadingBubbles label={t('common.loading')} />
  </div>
}

/** 탭 하나 — WS 하나, 세션 하나. 대화 상태는 전부 여기 안에 있다 */
function AgentSessionView({
  cacheAccount,
  visible,
  notificationFocused,
  notificationWorkspace,
  workingWorkspace,
  allowTerminal,
  onTerminalDraft,
  tabId,
  active,
  view,
  heading,
  onDismiss,
  harnessSlot,
  onShowChat,
  focusRequest,
  initialPrompt,
  takeInlinePrompt,
  onRequireSlot,
  worktree,
  runtime,
  cwd,
  preset,
  resumeSessionId,
  resumeRevision = 0,
  continueFrom,
  savedHistoryPreview,
  takenIds = [],
  onRefreshClaims,
  onResumeSession,
  project,
  tree,
  otherProjectApi,
  workspaceTree,
  focusedFilePath,
  onLabel,
  onInfo,
  onItems,
  onQueue,
  onForgetSession,
  onRegister,
  onOpenFile,
  onOpenProject,
  onOpenGuidanceFile,
  onBackToPicker,
  onRuntimeChange,
  showInfo,
  onToggleInfo,
}: {
  cacheAccount: string
  notificationFocused: boolean
  notificationWorkspace: string
  workingWorkspace: string
  allowTerminal: boolean
  onTerminalDraft: (command: string) => void
  tabId: string
  /** 입력·단축키 포커스 대상 */
  active: boolean
  /** `composer` leaves only the input on screen; the conversation stays mounted behind it. */
  view: AgentSurface['mode']
  /** Session name shown at the start of the toolbar. */
  heading?: ReactNode
  onDismiss?: () => void
  /** Where Skills and MCP go while this conversation is open. Undefined keeps them in the toolbar; null hides them. */
  harnessSlot?: HTMLElement | null
  onShowChat: () => void
  /** Moves focus into this session whenever the number changes to a new non-zero value. */
  focusRequest: number
  initialPrompt?: { text: string; displayText?: string }
  takeInlinePrompt: (tabId: string) => string | undefined
  onRequireSlot?: () => Promise<boolean>
  worktree?: ComposerWorktreeToggle
  /** 다른 패널에 포커스가 있어도 현재 표시 중인 탭은 로딩을 재생한다. */
  visible: boolean
  runtime: string
  cwd: string
  preset?: AgentTab['preset']
  resumeSessionId: string | null
  resumeRevision?: number
  /** `<runtime>:<sessionId>` whose conversation a new session takes over. */
  continueFrom?: string
  savedHistoryPreview: HistoryPreview<AgentEvent> | null
  takenIds?: string[]
  onRefreshClaims?: () => Promise<void>
  onResumeSession?: (session: SessionInfo, inPlace?: boolean) => void
  project: string
  tree: TreeNode[]
  otherProjectApi?: Pick<WorkspaceClient, 'fetchTree' | 'fetchFullTree' | 'searchWorkspaceMentionPaths'>
  workspaceTree?: TreeNode[]
  focusedFilePath: string | null
  /** `partial`: earlier questions are not loaded, so the label is not from the first one. */
  onLabel: (tabId: string, label: string, partial: boolean) => void
  onInfo: (tabId: string, runtime: string, cwd: string, info: TabInfo) => void
  onItems: (tabId: string, items: Item[]) => void
  /** Waiting messages while they are known here, otherwise null. */
  onQueue: (tabId: string, queue: WaitingMessage[] | null) => void
  onForgetSession: (tabId: string, runtime: string, cwd: string) => void
  onRegister: (tabId: string, send: ((payload: Record<string, unknown>) => void) | null) => void
  onOpenFile: OpenWorkspaceFile
  onOpenProject?: (workspacePath: string) => void
  onOpenGuidanceFile?: (path: string) => void
  onBackToPicker: () => void
  onRuntimeChange: (runtime: string) => void
  showInfo: boolean
  onToggleInfo: () => void
}) {
  const api = useWorkspaceApi()
  const { cancelAgentAuthTerminal, fetchAgentAuthTerminalStatus, uploadAgentAttachment, agentAttachmentUrl, scheduleAgentPrompt, cancelAgentScheduledPrompt, updateAgentScheduledPrompt, fetchSkills, fetchProjectRegistry, submitAgentAuthBrowserInput, runAgentAuthTerminal, rawUrl, openSocket } = api
  const fileWorkspace = api.scope?.workspacePath ?? workingWorkspace
  const inputScope = useMemo(() => ({ account: cacheAccount,
    projectPath: api.scope?.projectPath ?? notificationWorkspace,
    workspacePath: fileWorkspace,
    migrateLegacy: !api.scope,
  }), [api.scope, cacheAccount, notificationWorkspace, fileWorkspace])
  const workspaceView = useWorkspaceView()
  const workspaceViewRef = useRef(workspaceView)
  workspaceViewRef.current = workspaceView
  const desktop = useWorkspaceDesktop()
  const dockBodyVisible = useDockBodyVisible()
  const uiLocale = useUiLocale()
  const { t } = useI18n()
  // 어느 프로젝트를 보고 있든 같은 창이다. 탭별 cwd는 워크스페이스 밖 경로도 될 수 있다(ADR 0077).
  const notificationFocusedRef = useRef(notificationFocused)
  notificationFocusedRef.current = notificationFocused
  useEffect(() => {
    if (!notificationFocused) return
    const view = { tabId, cwd }
    setActiveAgentView(view)
    return () => clearActiveAgentView(view)
  }, [notificationFocused, tabId, cwd])
  const cacheKey = historyCacheKey(cacheAccount, runtime, tabId, cwd)
  const historyRef = useRef<CachedHistory | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [historyPreview, setHistoryPreview] = useState<HistoryPreview<AgentEvent> | null>(() => savedHistoryPreview
    ? { ...savedHistoryPreview, events: expandHistoryWork(savedHistoryPreview.events) } : null)
  const savedPreviewRef = useRef(savedHistoryPreview)
  savedPreviewRef.current = savedHistoryPreview
  const previewTargetRef = useRef<string | null>(resumeSessionId)
  useEffect(() => {
    if (savedHistoryPreview && previewTargetRef.current === savedHistoryPreview.sessionId && !historyRef.current) {
      setHistoryPreview({ ...savedHistoryPreview, events: expandHistoryWork(savedHistoryPreview.events) })
    }
  }, [savedHistoryPreview])
  const historyPendingRef = useRef(false)
  const cacheWriteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [historyStart, setHistoryStart] = useState(0)
  const [usersBefore, setUsersBefore] = useState(0)
  const prependScrollRef = useRef<{ height: number; top: number } | null>(null)
  const { events, items, hasError, contextUsage, lastAccessError, setEvents, appendEvents } = useAgentEventState(uiLocale, historyStart)
  const { displayItems: promptItems, waiting: promptWaiting, replyKey: pendingReplyKey,
    begin: beginPrompt, markSent: markPromptSent, cancelStartup: cancelStartupFeedback,
    observe: observePromptEvents, acknowledgeQueue: acknowledgePromptQueue, replace: replacePromptFeedback,
    disconnect: disconnectPromptFeedback, clear: clearPromptFeedback } = useAgentPromptFeedback(items)
  const [connected, setConnected] = useState(false)
  const [connectionFailed, setConnectionFailed] = useState(false)
  const [startupQueue] = useState(() => new AgentStartupQueue<StartupPrompt>())
  const [startupPrompts, setStartupPrompts] = useState(startupQueue.snapshot())
  const [startupReady, setStartupReady] = useState(false)
  // Consume on mount, so restoring or reopening the tab can never replay an editor request.
  useEffect(() => {
    const text = takeInlinePrompt(tabId)
    if (!text) return
    startupQueue.enqueue({
      type: 'prompt', text, displayText: text, images: [], imageRefs: [], attachments: [], skills: [],
      settings: { runtime, modelId: preset?.modelId || undefined, thinkingId: preset?.thinkingId,
        thinkingConfigId: preset?.thinkingConfigId, model: '—', thinking: '—', permission: '—' },
    })
    setStartupPrompts(startupQueue.snapshot())
  }, [takeInlinePrompt, tabId, startupQueue, runtime, preset])
  const initialPromptSent = useRef(false)
  const startupClosingSocketRef = useRef<WebSocket | null>(null)
  const clearStartupPrompts = useCallback(() => {
    startupQueue.clear()
    setStartupPrompts(startupQueue.snapshot())
    clearPromptFeedback()
  }, [startupQueue, clearPromptFeedback])
  const cancelStartupPrompt = useCallback((id: number) => {
    startupQueue.remove(id)
    setStartupPrompts(startupQueue.snapshot())
    cancelStartupFeedback(id)
  }, [startupQueue, cancelStartupFeedback])
  const { feedback: clearFeedback, hideTranscript, request: requestClear, complete: completeClear, observeQueue: observeClearQueue, cancel: cancelClear } = useAgentClearFeedback()
  const [draft, setDraft] = useAgentInputDraft(tabId, inputScope)
  const replyScope = JSON.stringify([cacheAccount, inputScope.projectPath, fileWorkspace, tabId, runtime, cwd])
  const [selectedReply, setReplyTarget] = useState<{ scope: string; reply: AgentReplyReference } | null>(null)
  const replyTarget = selectedReply?.scope === replyScope ? selectedReply.reply : null
  const [cliMode, setCliMode] = useState(false)
  const [commandPopupId, setCommandPopupId] = useState<string | null>(null)
  const [attaching, setAttaching] = useState(false)
  const [attachments, setAttachments] = useState<AgentAttachment[]>([])
  const [attachmentProgress, setAttachmentProgress] = useState<Record<string, number>>({})
  const pendingAttachmentResults = useRef(new Map<string, string>())
  const [previewAttachment, setPreviewAttachment] = useState<(AgentAttachment & { occurrence?: number }) | null>(null)
  const initialControls = useMemo(() => readAgentControlCache(runtime, tabId, cwd), [cwd, runtime, tabId])
  const [confirmedModels, setModels] = useState<ModelState | null>(() => initialControls.models)
  const [confirmedModes, setModes] = useState<ModeState | null>(() => initialControls.modes)
  const [confirmedThinking, setThinking] = useState<ThinkingState | null>(() => initialControls.thinking)
  const { models, modes, thinking, fastMode, selectFastMode, selectModel, selectMode, selectThinking, acknowledge: acknowledgeSelection, reset: resetSelection } = useAgentControlSelection(runtime, confirmedModels, confirmedModes, confirmedThinking)
  const [mentionTrigger, setMentionTrigger] = useState<string | null>(null)
  const skills = useSkillSuggestions(fetchSkills, cwd, runtime, mentionTrigger === '/')
  const [meta, setMeta] = useState<SessionMeta | null>(null)
  const [cachedQueue, setCachedQueue] = useState<CachedQueue | null>(null)
  const cli = useAgentCommands({ runtime, cwd, sessionId: meta?.sessionId ?? resumeSessionId ?? '' }, allowTerminal)
  const commandPopup = cli.records.find(command => command.id === commandPopupId)
  useEffect(() => { if (!allowTerminal) setCliMode(false) }, [allowTerminal])
  const [auth, setAuth] = useState<AgentAuthState | null>(null)
  const [authUrl, setAuthUrl] = useState<AgentAuthUrl | null>(null)
  const [authTerminal, setAuthTerminal] = useState<{
    session: string
    label: string
    methodId: string
    surface: 'browser' | 'terminal'
  } & AgentAuthTerminalStatus | null>(null)
  const [authActionPending, setAuthActionPending] = useState(false)
  const authActionPendingRef = useRef(false)
  const [authActionFeedback, setAuthActionFeedback] = useState<AuthActionFeedback | null>(null)
  const [authTerminalOpen, setAuthTerminalOpen] = useState(false)
  const [loadingSession, setLoadingSession] = useState<string | null>(null)
  const [newConversationPending, setNewConversationPending] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const wsRef = useRef<WebSocket | null>(null)
  const attachmentInputRef = useRef<HTMLInputElement>(null)
  const attachmentPickerContext = useRef<{ target: 'composer' | 'queue'; version: number; projectRoot: string } | null>(null)
  const agentInputRef = useRef<MentionInputHandle>(null)
  const historyIndexRef = useRef<number | null>(null)
  const historyDraftRef = useRef('')
  useEffect(() => {
    historyIndexRef.current = null
    historyDraftRef.current = ''
  }, [inputScope, tabId])
  const infoOverlayRef = useRef<HTMLDivElement>(null)
  const cacheSessionIdRef = useRef<string | null>(resumeSessionId)
  const resumeSessionIdRef = useRef<string | null>(resumeSessionId)
  const eventsRef = useRef(events)
  const replayRef = useRef<{
    events: AgentEvent[]
    restored: boolean
    restoreFailure: { sessionId: string; message: string } | null
  } | null>(null)
  const restoreFailureRef = useRef<{ sessionId: string; message: string } | null>(null)
  const adoptModels = useCallback((next: ModelState) => {
    acknowledgeSelection('modelId', next.currentModelId, next.availableModels.map(model => model.modelId))
    setModels(next)
    writeAgentControlCache(runtime, tabId, cwd, { models: next })
  }, [cwd, runtime, tabId, acknowledgeSelection])
  const adoptModes = useCallback((next: ModeState) => {
    acknowledgeSelection('modeId', next.currentModeId)
    setModes(next)
    writeAgentControlCache(runtime, tabId, cwd, { modes: next })
  }, [cwd, runtime, tabId, acknowledgeSelection])
  const adoptThinking = useCallback((next: ThinkingState | null) => {
    acknowledgeSelection('thinkingId', next?.currentValue)
    acknowledgeSelection('fastMode', next?.fastMode, next?.fastConfig?.values ?? [])
    setThinking(next)
    writeAgentControlCache(runtime, tabId, cwd, { thinking: next })
  }, [cwd, runtime, tabId, acknowledgeSelection])

  // Persist during normal operation; pagehide is only a best-effort extra flush.
  useEffect(() => {
    eventsRef.current = events
    if (cacheWriteTimerRef.current === null) cacheWriteTimerRef.current = setTimeout(() => {
      cacheWriteTimerRef.current = null
      if (historyRef.current) void writeHistoryCache(cacheKey, tabId, historyRef.current)
    }, 250)
  }, [cacheKey, events, tabId])
  useEffect(() => {
    const flush = () => { if (historyRef.current) void writeHistoryCache(cacheKey, tabId, historyRef.current) }
    window.addEventListener('pagehide', flush)
    window.addEventListener('visibilitychange', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('visibilitychange', flush)
      if (cacheWriteTimerRef.current !== null) clearTimeout(cacheWriteTimerRef.current)
      cacheWriteTimerRef.current = null
      flush()
    }
  }, [cacheKey, tabId])

  // 에디터에서 누른 Ctrl+L의 `경로:줄` 참조를 입력창에 이어 붙인다. 창(App)이 마지막으로 연 보조창을
  // 골라 target을 실어 보내므로 에이전트 창 차례일 때만 받고, 탭이 여럿이면 **보이는 탭**만 받아 적는다
  useEffect(() => {
    const onInsertRef = (e: Event) => {
      const detail = (e as CustomEvent<{ target?: string; text: string; workspacePath?: string; viewId?: string }>).detail
      const view = workspaceViewRef.current
      if (!active || view?.active === false || detail.target !== 'agent'
        || (detail.workspacePath && detail.workspacePath !== fileWorkspace)
        || (detail.viewId && detail.viewId !== view?.id)) return
      setDraft((d) => d + detail.text)
    }
    window.addEventListener('mew:insert-ref', onInsertRef)
    return () => window.removeEventListener('mew:insert-ref', onInsertRef)
  }, [active, fileWorkspace, setDraft])

  const scrollRef = useRef<HTMLDivElement>(null)
  const questionScrollRef = useRef<{ key: string; top: number } | null>(null)
  const messageJumpTopRef = useRef<number | null>(null)
  const sessionRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLDivElement>(null)
  const composerTogglesRef = useRef<HTMLDivElement>(null)
  const composerEditorRef = useRef<HTMLDivElement>(null)
  const composerReplyRef = useRef<HTMLDivElement>(null)
  const composerActionsRef = useRef<HTMLDivElement>(null)
  const [execution, setExecution] = useAgentExecutionOptions(cacheAccount, fileWorkspace, tabId)
  const [minInputHeight, setMinInputHeight] = useState(0)
  // original = 고치기 시작할 때 보고 있던 원본. 서버가 이 항목을 잠가 앞 턴이 끝나도 큐를 당기지 않는다.
  const [expandedQueued, setExpandedQueued] = useState<{ index: number; text: string } | null>(null)
  const [editingQueued, setEditingQueued] = useState<QueuedEdit | null>(null)
  const showReplyPreview = !!replyTarget && !editingQueued && !cliMode && !historyPreview && !loadingSession
  useLayoutEffect(() => {
    const composer = composerRef.current
    const toggles = composerTogglesRef.current
    const editor = composerEditorRef.current
    const reply = composerReplyRef.current
    const actions = composerActionsRef.current
    if (!composer || !editor || !actions) return
    const measure = () => {
      const style = getComputedStyle(composer)
      // Layout heights, not getBoundingClientRect: the popup scales in, and no resize fires when that transform ends.
      const layoutHeight = (element: HTMLElement) => parseFloat(getComputedStyle(element).height) || 0
      const actionInset = Math.ceil(layoutHeight(actions)) + 4
      const togglesHeight = toggles ? Math.ceil(layoutHeight(toggles)) + 4 : 0
      const contentHeight = togglesHeight + (reply ? layoutHeight(reply) : 0)
        + (parseFloat(getComputedStyle(editor).minHeight) || 0)
        + actionInset
      const height = Math.ceil(contentHeight + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
        + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth))
      setMinInputHeight(height)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(composer)
    if (toggles) observer.observe(toggles)
    observer.observe(editor)
    if (reply) observer.observe(reply)
    observer.observe(actions)
    measure()
    return () => observer.disconnect()
  }, [auth, showReplyPreview])
  // 탭을 바꾸거나 세션 뷰가 다시 붙어도 작성 영역이 최소 높이로 되돌아가지 않는다.
  const [inputHeight, setInputHeight] = useState(initialAgentInputHeight)
  const inputResizeCleanupRef = useRef<(() => void) | null>(null)
  // 지금 대화 바닥에 붙어 있는지 — 붙어 있을 때만 새 내용을 따라 내려간다
  const stickRef = useRef(true)
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const [viewportMetrics, setViewportMetrics] = useState(() => ({
    bottomInset: 0,
    maxInputHeight: agentInputMaxHeight(window.innerHeight),
  }))
  const maxInputHeight = viewportMetrics.maxInputHeight
  // 키보드가 닫히면 사용자가 정한 높이로 돌아가고, 열린 동안만 보이는 높이를 상한 안에 둔다.
  const visibleInputHeight = Math.max(minInputHeight, Math.min(inputHeight, maxInputHeight))

  // 키보드가 overlay로 뜨는 모바일에서는 session 높이가 바뀌지 않으므로, visual viewport에
  // 가려진 panel 하단을 직접 재서 composer 아래 여백으로 확보한다.
  useEffect(() => {
    if (!active) return
    let frame = 0
    const measure = () => {
      const zoom = workspaceZoomRatio()
      const bounds = sessionRef.current?.getBoundingClientRect()
      const panelHeight = (bounds?.height || window.innerHeight) / zoom
      const visibleBottom = workspaceViewportBottom()
      const bottomGuard = desktop ? 0 : MOBILE_AGENT_INPUT_BOTTOM_GUARD_PX
      const viewportOverlap = bounds ? Math.max(0, bounds.bottom - visibleBottom) / zoom : 0
      // 평상시에는 p-2만 남겨 네 방향 여백을 같게 한다. 안전 간격은 소프트 키보드가
      // 실제로 패널 아래를 덮을 때만 더한다.
      const coveredBottom = viewportOverlap > 0 ? viewportOverlap + bottomGuard : 0
      const bottomInset = Math.ceil(Math.min(Math.max(0, panelHeight - minInputHeight), coveredBottom))
      const scrollBounds = scrollRef.current?.getBoundingClientRect()
      const composerBounds = composerRef.current?.getBoundingClientRect()
      // 입력칸 앞의 실제 고정 영역을 잰다. 도구줄뿐 아니라 대기·예약 메시지가 생겨도
      // 그 높이를 입력칸 최대치에서 빼므로 composer가 panel 아래로 밀려나지 않는다.
      const fixedContentHeight = bounds && scrollBounds && composerBounds
        ? Math.max(0, composerBounds.top - bounds.top - scrollBounds.height) / zoom
        : 32
      const maxInputHeight = agentInputMaxHeight(panelHeight, bottomInset, fixedContentHeight, minInputHeight)
      setViewportMetrics((current) => current.maxInputHeight === maxInputHeight && current.bottomInset === bottomInset
        ? current
        : { maxInputHeight, bottomInset })
    }
    const scheduleMeasure = () => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(measure)
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleMeasure)
    if (sessionRef.current) observer?.observe(sessionRef.current)
    if (scrollRef.current) observer?.observe(scrollRef.current)
    if (composerRef.current) observer?.observe(composerRef.current)
    window.addEventListener('resize', scheduleMeasure)
    window.addEventListener('mew:workspace-zoom', scheduleMeasure)
    window.visualViewport?.addEventListener('resize', scheduleMeasure)
    window.visualViewport?.addEventListener('scroll', scheduleMeasure)
    measure()
    return () => {
      window.cancelAnimationFrame(frame)
      observer?.disconnect()
      window.removeEventListener('resize', scheduleMeasure)
      window.removeEventListener('mew:workspace-zoom', scheduleMeasure)
      window.visualViewport?.removeEventListener('resize', scheduleMeasure)
      window.visualViewport?.removeEventListener('scroll', scheduleMeasure)
    }
  // 인증 화면이 composer를 잠시 떼었다 다시 붙일 수 있어, 그 경계에서도 관찰 대상을 새로 잡는다.
  }, [active, auth, minInputHeight, desktop])

  const startInputResize = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    inputResizeCleanupRef.current?.()

    const pointerId = e.pointerId
    const zoom = workspaceZoomRatio()
    const startY = e.clientY / zoom
    const startHeight = composerRef.current!.getBoundingClientRect().height / zoom
    const previousCursor = document.body.style.cursor
    const previousUserSelect = document.body.style.userSelect
    document.body.style.cursor = 'row-resize'
    document.body.style.userSelect = 'none'

    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return
      const height = resizedHeightFromTop(startHeight, startY, event.clientY / zoom, minInputHeight, maxInputHeight)
      setInputHeight(height === startHeight ? inputHeight : height)
    }
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousUserSelect
      if (inputResizeCleanupRef.current === cleanup) inputResizeCleanupRef.current = null
    }
    const onEnd = (event: PointerEvent) => {
      if (event.pointerId === pointerId) cleanup()
    }
    inputResizeCleanupRef.current = cleanup
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }, [inputHeight, maxInputHeight, minInputHeight])

  const resizeInputWithKeyboard = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      setInputHeight(0)
      return
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    const delta = e.key === 'ArrowUp' ? 12 : -12
    const current = composerRef.current!.getBoundingClientRect().height / workspaceZoomRatio()
    const height = Math.min(maxInputHeight, Math.max(minInputHeight, current + delta))
    if (height !== current) setInputHeight(height)
  }, [maxInputHeight, minInputHeight])

  /** 첫·마지막 시각적 줄에서만 터미널처럼 이전·다음 전송을 순회한다. */
  const navigateAgentHistory = useCallback((direction: 'up' | 'down'): boolean => {
    const input = agentInputRef.current
    if (!input || input.selectionStart !== input.selectionEnd) return false
    if (!input.isOnVisualBoundary?.(direction)) return false
    const history = readAgentInputHistory(tabId, inputScope)
    if (history.length === 0) return false

    let index = historyIndexRef.current
    let next: string
    if (direction === 'up') {
      if (index === null) {
        historyDraftRef.current = draft
        index = history.length
      }
      index = Math.max(0, index - 1)
      next = history[index]
    } else {
      if (index === null) return false
      index += 1
      if (index >= history.length) {
        historyIndexRef.current = null
        next = historyDraftRef.current
      } else {
        historyIndexRef.current = index
        next = history[index]
      }
    }
    if (direction === 'up') historyIndexRef.current = index
    setDraft(next)
    requestAnimationFrame(() => {
      const textarea = agentInputRef.current
      if (!textarea) return
      textarea.focus()
      const caret = direction === 'up' ? next.length : 0
      textarea.setSelectionRange(caret, caret)
    })
    return true
  }, [draft, tabId, inputScope, setDraft])

  useEffect(() => {
    try { writeBrowserStorage(AGENT_INPUT_HEIGHT_KEY, `fixed:${Math.round(inputHeight)}`) } catch { /* 저장 실패는 UI 동작에 영향 없다 */ }
  }, [inputHeight])

  useEffect(() => () => inputResizeCleanupRef.current?.(), [])

  // 들어오는 이벤트는 **한 프레임에 모아** 한 번만 그린다. 이벤트마다 setState하면 스트리밍 청크
  // 청크마다 전체 기록을 복사하지 않고, 한 프레임의 새 이벤트만 화면 항목에 반영한다.
  const pendingRef = useRef<AgentEvent[]>([])
  const frameRef = useRef<number | null>(null)
  // 붙자마자 오는 첫 덩어리는 되감기다 — 지금 그린 대화에 **덧붙이지 말고 갈아끼운다**.
  // 새 서버는 replay 한 프레임으로 주고, 아직 재시작하지 않은 옛 서버는 이벤트를 하나씩 흘린다.
  // 이 스위치가 없으면 옛 서버에 다시 붙었을 때 대화가 두 벌로 이어 붙는다
  const swapRef = useRef(false)
  const takePendingEvents = useCallback(() => {
    const batch = pendingRef.current
    pendingRef.current = []
    observePromptEvents(batch)
    return batch
  }, [observePromptEvents])
  const queueEvent = useCallback((event: AgentEvent) => {
    pendingRef.current.push(event)
    if (frameRef.current !== null) return
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null
      const batch = takePendingEvents()
      if (batch.length === 0) return
      // 갈아끼우기 여부는 여기서 소비한다 — setEvents 콜백 안에서 ref를 건드리면 순수하지 않다
      const swap = swapRef.current
      swapRef.current = false
      appendEvents(batch, swap)
    })
  }, [appendEvents, takePendingEvents])

  const publishWorkHistory = useCallback(() => {
    if (!historyRef.current) return
    const snapshot = historyRef.current.events.slice()
    const pending = takePendingEvents()
    swapRef.current = false
    setEvents(previous => {
      const owned = new Set(snapshot)
      const errors = [...new Set([...previous, ...pending].filter(event =>
        (event.type === 'error' || event.type === 'fatal') && !owned.has(event)))]
      return [...snapshot, ...errors]
    })
  }, [setEvents, takePendingEvents])
  const liveDisplayItems = useMemo(() => historyPreview ? foldEvents(historyPreview.events, uiLocale, historyPreview.start) : promptItems,
    [historyPreview, promptItems, uiLocale])
  useEffect(() => { onItems(tabId, liveDisplayItems) }, [liveDisplayItems, onItems, tabId])
  const expandMessage = useCallback((key: string) => {
    setExpanded(previous => previous.has(key) ? previous : new Set(previous).add(key))
  }, [])
  const rememberMessageJump = useCallback((top: number) => {
    questionScrollRef.current = null
    messageJumpTopRef.current = top
    stickRef.current = false
  }, [])
  const { jump: jumpToMessage, accept: acceptMessageJump, reset: resetMessageJump, targetItems: targetView,
    highlightedKey: highlightedMessageKey, notice: messageJumpNotice, anchorPrefix: messageAnchorPrefix } = useAgentMessageJump({
    container: scrollRef, history: historyRef, socket: wsRef, liveItems: liveDisplayItems,
    previewSessionId: historyPreview?.sessionId, sessionId: meta?.sessionId ?? null,
    expand: expandMessage, beforeScroll: rememberMessageJump,
  })
  const { accept: acceptWorkDetails, reset: resetWorkDetails, load: loadWorkDetails, errors: workErrors } = useAgentWorkHistory({
    history: historyRef, socket: wsRef, items, expanded,
    enabled: visible && connected && !historyPreview && !loadingSession,
    publish: publishWorkHistory,
  })
  useEffect(() => () => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
  }, [])

  // 런타임을 바꾸거나 격리 슬롯으로 옮긴 탭은 같은 화면에서 다른 세션이 된다.
  const sessionTarget = JSON.stringify([runtime, cwd])
  const [stateTarget, setStateTarget] = useState(sessionTarget)
  if (stateTarget !== sessionTarget) {
    setStateTarget(sessionTarget)
    setMeta(null)
    setCachedQueue(null)
    setConnected(false)
    setStartupReady(false)
  }
  const connectedTargetRef = useRef(sessionTarget)
  const connectedResumeRevisionRef = useRef(resumeRevision)
  const continueFromRef = useRef(continueFrom)
  continueFromRef.current = continueFrom
  useEffect(() => {
    // 런타임이나 폴더만 바뀐 경우 화면은 그대로 두고 연결 대상만 새 세션으로 바꾼다. 새 기록이 오면 갈아끼운다.
    if (connectedTargetRef.current !== sessionTarget || connectedResumeRevisionRef.current !== resumeRevision) {
      connectedTargetRef.current = sessionTarget
      connectedResumeRevisionRef.current = resumeRevision
      historyRef.current = null
      cacheSessionIdRef.current = null
      resumeSessionIdRef.current = resumeSessionId
      restoreFailureRef.current = null
      setNewConversationPending(false)
      setLoadingSession(null)
    }
    let closed = false
    let terminal = false
    let failures = 0
    let retry: number | undefined
    let ws: WebSocket | undefined
    let connectionWatch: AgentConnectionWatch | undefined
    let synchronized = false
    let cacheReady = false
    const connectionAvailable = () => document.visibilityState !== 'hidden' && navigator.onLine !== false && !isMewTransportSuspended()
    const target = { tabId, cwd, workspacePath: notificationWorkspace }
    const source = `${runtimeOf(runtime).label} · ${cwd.split('/').filter(Boolean).at(-1) ?? cwd}`
    const trackNotice = createAgentNoticeTracker(source, target)
    pendingRef.current = []
    resetMessageJump()
    replayRef.current = null
    previewTargetRef.current = resumeSessionIdRef.current
    const saved = savedPreviewRef.current
    // A History pick from another runtime already shows its preview; keep it while the new runtime connects.
    setHistoryPreview(current => current && current.sessionId === previewTargetRef.current && !historyRef.current ? current
      : saved?.sessionId === previewTargetRef.current && !historyRef.current
        ? { ...saved, events: expandHistoryWork(saved.events) } : null)
    const clearPreview = () => {
      previewTargetRef.current = null
      setHistoryPreview(null)
    }
    // 연결·ACP 초기화보다 먼저 직전 값을 보여 주고, 아래 이벤트가 최신값으로 조용히 바꾼다.
    resetSelection()
    const cachedControls = readAgentControlCache(runtime, tabId, cwd)
    setModels(cachedControls.models)
    setModes(cachedControls.modes)
    setThinking(cachedControls.thinking)
    setMeta(null)
    setCachedQueue(null)
    setAuth(null)
    setAuthUrl(null)
    setAuthTerminal(null)
    setAuthTerminalOpen(false)
    setAuthActionFeedback(null)
    setConnected(false)
    setConnectionFailed(false)
    setStartupReady(false)

    const adoptControls = (controls: AgentEvent[]) => {
      for (const control of controls) {
        if (control.type === 'models') adoptModels(control.models)
        if (control.type === 'modes') adoptModes(control.modes)
        if (control.type === 'thinking') adoptThinking(control.thinking)
      }
    }

    const scheduleReconnect = () => {
      if (closed || terminal || retry !== undefined) return
      retry = window.setTimeout(() => { retry = undefined; connect() }, agentRecoveryDelay(++failures, 1000))
    }
    const disconnected = () => {
      resetSelection()
      setStartupReady(false)
      resetWorkDetails()
      resetMessageJump()
      cancelClear()
      historyPendingRef.current = false
      previewTargetRef.current = resumeSessionIdRef.current
      setHistoryPreview(null)
      setConnected(false)
      disconnectPromptFeedback()
      setMeta(null)
    }
    const replaceConnection = () => {
      if (closed || terminal) return
      connectionWatch?.dispose()
      const previous = ws
      ws = undefined
      wsRef.current = null
      if (previous) {
        previous.onopen = null
        previous.onmessage = null
        previous.onclose = null
        previous.close()
      }
      clearTimeout(retry)
      retry = undefined
      disconnected()
      connect()
    }
    const connect = () => {
      if (closed || terminal) return
      if (ws && ws.readyState !== WebSocket.CLOSED) return
      if (!connectionAvailable()) return
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const query = new URLSearchParams({
        runtime,
        history: '1',
        deferWork: '1',
        turns: '3',
        ...(historyRef.current ? { generation: historyRef.current.generation, after: String(historyRef.current.end) } : {}),
        tab: tabId,
        cwd,
        ...(resumeSessionIdRef.current ? { resume: resumeSessionIdRef.current }
          : continueFromRef.current ? { continue: continueFromRef.current } : {}),
        ...(preset?.modelId ? { model: preset.modelId } : {}),
        ...(preset?.thinkingId && preset?.thinkingConfigId ? { thinking: preset.thinkingId, thinkingConfig: preset.thinkingConfigId } : {}),
      }).toString()
      try { ws = openSocket(`${proto}//${location.host}/api/agent/ws?${query}`) }
      catch { scheduleReconnect(); return }
      const current = ws
      wsRef.current = current
      connectionWatch?.dispose()
      const watch = connectionWatch = new AgentConnectionWatch(current, {
        available: connectionAvailable,
        reconnect: replaceConnection,
      })
      current.onopen = () => {
        if (closed || ws !== current) return
        // 다시 붙었다 — 다음에 오는 대화는 이어 붙이는 것이 아니라 지금 화면을 대신할 것이다
        swapRef.current = true
        setConnected(true)
      }
      current.onmessage = (raw) => {
        if (closed || terminal || ws !== current) return
        let event = JSON.parse(String(raw.data)) as AgentEvent
        watch.receive(event)
        if (event.type === 'pong') return
        if (event.type === 'history_details') {
          acceptWorkDetails(event)
          return
        }
        if (event.type === 'history_target') {
          acceptMessageJump(event)
          return
        }
        if (event.type === 'history_preview') {
          if (event.preview.sessionId === previewTargetRef.current
            && Number.isSafeInteger(event.preview.start) && event.preview.start >= 0) {
            setHistoryPreview({ ...event.preview, events: expandHistoryWork(event.preview.events) })
          }
          return
        }
        const sequenced = event.type === 'history_event'
        if (event.type === 'history') {
          if (previewTargetRef.current && event.page.mode === 'prepend') return
          historyPendingRef.current = false
          if (event.restoreFailure) {
            adoptControls(event.page.controls)
            clearPreview()
            setLoadingSession(null)
            restoreFailureRef.current = event.restoreFailure
            replayRef.current = { events: [], restored: true, restoreFailure: event.restoreFailure }
            return
          }
          restoreFailureRef.current = null
          replayRef.current = null
          const next = mergeHistoryPage(historyRef.current, event.page)
          if (!next) {
            ws?.send(JSON.stringify({ type: 'history', range: {} }))
            return
          }
          clearPreview()
          setLoadingSession(null)
          if (event.page.mode === 'prepend' && scrollRef.current) {
            prependScrollRef.current = { height: scrollRef.current.scrollHeight, top: scrollRef.current.scrollTop }
          }
          if (historyRef.current?.generation !== next.generation) {
            resetWorkDetails(next.generation)
            resetMessageJump()
          }
          historyRef.current = next
          clearAgentEventCache(runtime, tabId, cwd)
          cacheSessionIdRef.current = next.sessionId
          resumeSessionIdRef.current = next.sessionId
          setHistoryStart(next.start)
          setUsersBefore(next.usersBefore)
          if (event.page.mode === 'prepend') takePendingEvents()
          else {
            pendingRef.current = []
            replacePromptFeedback()
          }
          swapRef.current = false
          setEvents(next.events.slice())
          adoptControls(event.page.controls)
          return
        }
        if (event.type === 'history_event') {
          if (restoreFailureRef.current) return
          const result = appendHistoryEventInPlace(historyRef.current, event.event, event.position)
          if (result === 'gap') {
            if (!historyPendingRef.current) {
              historyPendingRef.current = true
              ws?.send(JSON.stringify({ type: 'history', range: {} }))
            }
            return
          }
          if (result === 'duplicate') return
          swapRef.current = false
          event = event.event
          queueEvent(event)
        }
        if (event.type === 'permission_done') resolveMewcatNotice(`${cwd}:${tabId}:permission:${event.id}`)
        const notice = trackNotice(event, notificationFocusedRef.current && document.visibilityState === 'visible' && document.hasFocus())
        if (notice) publishMewcatNotice(notice)
        // Saved sessions are listed by the new-session popup, not by a running conversation.
        if (event.type === 'session_preview' || event.type === 'sessions' || event.type === 'ready') return
        if (event.type === 'models') return adoptModels(event.models)
        if (event.type === 'modes') return adoptModes(event.modes)
        if (event.type === 'thinking') return adoptThinking(event.thinking)
        if (event.type === 'meta') {
          synchronized = true
          clearTimeout(retry)
          retry = undefined
          failures = 0
          if (wsRef.current === startupClosingSocketRef.current) return
          acknowledgePromptQueue(event.meta, pendingRef.current)
          setStartupReady(!!event.meta.sessionId)
          observeClearQueue(event.meta.queued, event.meta.queuedKinds)
          clearPreview()
          setNewConversationPending(false)
          setCachedQueue(event.meta)
          if (!restoreFailureRef.current && !replayRef.current?.restoreFailure) void writeQueueCache(cacheKey, tabId, event.meta)
          const replayed = replayRef.current
          if (replayed) {
            replayRef.current = null
            if (replayed.restoreFailure) {
              // 자동 복원이 실패한 빈 fallback 세션은 원래 탭 포인터와 캐시를 대체하지 않는다.
              // 사용자가 새 메시지를 보내거나 다른 히스토리를 고를 때만 fallback을 채택한다.
              restoreFailureRef.current = replayed.restoreFailure
              const message = uiText("이전 대화를 불러오지 못했습니다. 다시 선택하거나 새 메시지로 시작하세요.\n{p0}", { p0: replayed.restoreFailure.message })
              setEvents((cached) => cached.some((item) => item.type === 'error' && item.message === message)
                ? cached
                : [...cached, { type: 'error', message }])
              return setMeta(event.meta)
            }
            const sameSession = cacheSessionIdRef.current === event.meta.sessionId
            replacePromptFeedback()
            setEvents((cached) => mergeAgentReplay(cached, replayed.events, sameSession, replayed.restored))
          } else if (event.meta.sessionId && cacheSessionIdRef.current && cacheSessionIdRef.current !== event.meta.sessionId) {
            // 인증 뒤 새 세션이 생긴 경우처럼 replay 없이 sessionId만 바뀌어도 옛 전사를 남기지 않는다.
            setEvents([])
          }
          if (event.meta.sessionId && cacheSessionIdRef.current && cacheSessionIdRef.current !== event.meta.sessionId) setReplyTarget(null)
          if (event.meta.sessionId) {
            cacheSessionIdRef.current = event.meta.sessionId
            resumeSessionIdRef.current = event.meta.sessionId
          }
          return setMeta(event.meta)
        }
        if (event.type === 'auth') {
          setStartupReady(false)
          clearPreview()
          setMeta(null)
          return setAuth({ methods: event.methods, authenticating: event.authenticating, error: event.error })
        }
        if (event.type === 'auth_url') return setAuthUrl({ id: event.id, url: event.url, message: event.message })
        if (event.type === 'auth_url_done') {
          return setAuthUrl((current) => current?.id === event.id ? null : current)
        }
        if (event.type === 'auth_complete') {
          setStartupReady(false)


          setAuth(null)
          setAuthUrl(null)
          setAuthTerminalOpen(false)
          return setAuthTerminal(null)
        }
        // 재접속 되감기 — 지나간 대화가 한 덩어리로 온다. 그린 것을 통째로 갈아끼우므로 중간에 비지 않는다
        if (event.type === 'replay') {
          clearPreview()
          historyRef.current = null
          setHistoryStart(0)
          setUsersBefore(0)
          // Codex 히스토리 전환은 writer를 반납하려 어댑터를 교체하므로 reset이
          // 실시간 이벤트가 아니라 replay 안에 들어온다. replay 수신이 로딩의 종료다.
          setLoadingSession(null)
          // 모델·모드는 세션이 처음 뜨는 동안 이미 온다. 그 뒤 창이 붙으면 실시간 이벤트가
          // 아니라 replay 안에만 있으므로, 마지막 스냅샷을 상태로도 복원해야 상단 선택기가 산다.
          let foundModels = false
          let foundModes = false
          let foundThinking = false
          for (let i = event.events.length - 1; i >= 0 && (!foundModels || !foundModes || !foundThinking); i -= 1) {
            const replayed = event.events[i]
            if (replayed.type === 'models' && !foundModels) {
              adoptModels(replayed.models)
              foundModels = true
            }
            if (replayed.type === 'modes' && !foundModes) {
              adoptModes(replayed.modes)
              foundModes = true
            }
            if (replayed.type === 'thinking' && !foundThinking) {
              adoptThinking(replayed.thinking)
              foundThinking = true
            }
          }
          pendingRef.current = []
          swapRef.current = false
          // 바로 뒤따르는 meta의 sessionId를 보고 같은 세션인지 판정한 뒤 캐시와 합친다.
          replayRef.current = {
            events: event.events,
            restored: event.restored === true,
            restoreFailure: event.restoreFailure ?? null,
          }
          return
        }
        // 히스토리 불러오기 — 지금까지 그린 대화를 버린다. 새 대화는 바닥에서 시작한다.
        // 비우는 것 자체는 아래 줄 세우기가 순서대로 처리한다(뒤따라 오는 히스토리와 같은 프레임에 그려진다)
        if (event.type === 'reset') {
          setStartupReady(false)
          resetWorkDetails()
          resetMessageJump()
          // Drop the old view before revealing it, ahead of the next animation frame.
          if (completeClear('cleared')) setEvents([])
          clearPreview()
          historyRef.current = null
          historyPendingRef.current = false
          setHistoryStart(0)
          setUsersBefore(0)
          restoreFailureRef.current = null
          setLoadingSession(null)
          stickRef.current = true
        }
        // session/load가 reset 전에 실패하면 오류만 온다. 선택기를 계속 "불러오는 중"에 가두지 않는다.
        if (event.type === 'error' || event.type === 'fatal') {
          if (event.type === 'fatal') { terminal = true; watch.dispose(); setConnectionFailed(true) }
          resetSelection()
          setStartupReady(false)
          cancelClear()
          clearPreview()
          historyPendingRef.current = false
          setLoadingSession(null)
        }
        if (!sequenced) queueEvent(event)
      }
      current.onclose = () => {
        if (closed || ws !== current) return
        watch.dispose()
        disconnected()
        scheduleReconnect()
      }
    }
    const reconnectAfterRemoteRecovery = () => {
      if (closed || terminal) return
      connectionWatch?.resume()
      if (!cacheReady || !connectionAvailable() || (ws && ws.readyState !== WebSocket.CLOSED)) return
      clearTimeout(retry)
      retry = undefined
      connect()
    }
    window.addEventListener('mew:remote-reconnected', reconnectAfterRemoteRecovery)
    window.addEventListener('online', reconnectAfterRemoteRecovery)
    window.addEventListener('offline', reconnectAfterRemoteRecovery)
    window.addEventListener('pageshow', reconnectAfterRemoteRecovery)
    document.addEventListener('visibilitychange', reconnectAfterRemoteRecovery)
    let cacheDeadline: ReturnType<typeof setTimeout> | undefined
    if (resumeSessionIdRef.current) void readQueueCache(cacheKey).then(queue => {
      if (!closed && !synchronized && queue?.sessionId === resumeSessionIdRef.current) setCachedQueue(queue)
    })
    const cachedHistory = resumeSessionIdRef.current ? readHistoryCache(cacheKey) : Promise.resolve(null)
    // Slow device storage can still provide readable text after the socket has started.
    void cachedHistory.then(cached => {
      if (!closed && !synchronized && cached && cached.sessionId === previewTargetRef.current && !historyRef.current) {
        setHistoryPreview(current => current ?? { sessionId: cached.sessionId, start: cached.start, events: cached.events })
      }
    })
    const cachedRestoration = resumeSessionIdRef.current
      ? Promise.race([cachedHistory, new Promise<null>(resolve => { cacheDeadline = setTimeout(() => resolve(null), 25) })])
      : Promise.resolve(null)
    void cachedRestoration.then(cached => {
      clearTimeout(cacheDeadline)
      if (closed) return
      cacheReady = true
      if (cached && cached.sessionId === resumeSessionIdRef.current && !historyRef.current) {
        historyRef.current = cached
        cacheSessionIdRef.current = cached.sessionId
        setHistoryStart(cached.start)
        setUsersBefore(cached.usersBefore)
        setEvents(cached.events.slice())
        setHistoryPreview(null)
      }
      connect()
    })

    return () => {
      closed = true
      cancelClear()
      if (retry) clearTimeout(retry)
      connectionWatch?.dispose()
      window.removeEventListener('mew:remote-reconnected', reconnectAfterRemoteRecovery)
      window.removeEventListener('online', reconnectAfterRemoteRecovery)
      window.removeEventListener('offline', reconnectAfterRemoteRecovery)
      window.removeEventListener('pageshow', reconnectAfterRemoteRecovery)
      document.removeEventListener('visibilitychange', reconnectAfterRemoteRecovery)
      ws?.close()
      wsRef.current = null
      resetWorkDetails()
    }
    // 런타임을 바꾸면 저쪽 세션으로 갈아탄다 — 이쪽 세션은 서버에 그대로 남아 돌아오면 이어진다
    // (queueEvent는 값이 바뀌지 않는 useCallback이라 여기 있어도 재접속을 부르지 않는다)
  }, [cacheKey, runtime, resumeRevision, tabId, cwd, notificationWorkspace, preset?.modelId, preset?.thinkingId, preset?.thinkingConfigId, queueEvent, setEvents, adoptModels, adoptModes, adoptThinking, observeClearQueue, completeClear, cancelClear, acceptWorkDetails, resetWorkDetails, acceptMessageJump, resetMessageJump, clearStartupPrompts, resetSelection, acknowledgePromptQueue, replacePromptFeedback, disconnectPromptFeedback, takePendingEvents, openSocket])

  // 경과 시간만 흐르게 한다 — 나머지 값은 서버 meta가 밀어 준다
  useEffect(() => {
    if (!showInfo) return
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [showInfo])

  const closeInfo = useCallback(() => {
    if (showInfo) onToggleInfo()
  }, [onToggleInfo, showInfo])
  // Info는 대화 흐름을 밀지 않는 팝업이다. 트리거까지 같은 경계에 넣어 버튼을 다시 눌러 닫을 수 있다.
  useOverlayDismiss(showInfo ? closeInfo : false, { outside: () => infoOverlayRef.current })

  const displayItems = targetView ?? liveDisplayItems
  const timeline = useMemo(() => historyPreview || targetView ? displayItems : commandTimeline(displayItems, cli.records, usersBefore),
    [historyPreview, targetView, displayItems, cli.records, usersBefore])
  // 질문마다 앞 질문과 달라진 설정만 담는다 — 첫 질문은 네 가지 모두
  const settingsChanges = useMemo(() => {
    const changes = new Map<string, { runtime: boolean; model: boolean; thinking: boolean; permission: boolean }>()
    let previous: AgentMessageSettings | undefined
    for (const item of displayItems) {
      if (item.kind !== 'user' || landingRepairBranch(item.text) !== null) continue
      const next = item.settings
      if (next) {
        // '—'는 아직 모르는 값(연결 전 대기 메시지)이라 바뀐 것으로 치지 않고 앞의 값을 이어 쓴다
        const known = (field: 'model' | 'thinking' | 'permission') => next[field] !== '—'
        const change = {
          runtime: !previous || (previous.runtime ?? runtime) !== (next.runtime ?? runtime),
          model: known('model') && (!previous || previous.model !== next.model),
          thinking: known('thinking') && (!previous || previous.thinking !== next.thinking),
          permission: known('permission') && (!previous || previous.permission !== next.permission),
        }
        const speedChanged = next.fastMode != null && next.fastMode !== previous?.fastMode
        if (speedChanged || Object.values(change).some(Boolean)) changes.set(item.key, change)
        previous = {
          ...next,
          model: known('model') ? next.model : previous?.model ?? next.model,
          thinking: known('thinking') ? next.thinking : previous?.thinking ?? next.thinking,
          permission: known('permission') ? next.permission : previous?.permission ?? next.permission,
        }
      }
    }
    return changes
  }, [displayItems, runtime])
  /** Turns that answer the server's own repair request instead of the user, with the branch they merge into. */
  const repairTurns = useMemo(() => {
    const turns = new Map<string, string>()
    let branch: string | null = null
    for (const item of displayItems) {
      if (item.kind === 'user') branch = landingRepairBranch(item.text)
      else if (item.kind === 'turn' && branch !== null) turns.set(item.key, branch)
    }
    return turns
  }, [displayItems])

  // 돌고 있는 턴의 걸린 시간을 1초마다 흘린다 — 끝난 턴은 서버가 새긴 durationMs로 고정이다
  const anyTurnRunning = items.some((item) => item.kind === 'turn' && !item.done)
  const backgroundTasks = useMemo(() => connected && !historyPreview ? meta?.backgroundTasks ?? [] : [], [connected, historyPreview, meta?.backgroundTasks])
  const ticking = anyTurnRunning || backgroundTasks.length > 0
  useEffect(() => {
    if (!ticking) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [ticking])

  // 대화가 자라도 **바닥에 붙어 있을 때만** 따라 내려간다 — 위로 올려 읽는 중(펼친 작업 버블을 읽는
  // 중이 대부분이다)이면 자리를 그대로 둔다. 누르면 바닥으로 가고, 스스로
  // 바닥까지 내려가도 사라진다
  const scrollToBottom = useCallback(() => {
    questionScrollRef.current = null
    messageJumpTopRef.current = null
    const el = scrollRef.current
    // The empty-session history list shares this scroller but must start at the top.
    if (el?.querySelector('[data-agent-empty-history]')) return
    if (el) el.scrollTop = el.scrollHeight
    stickRef.current = true
    setShowScrollToBottom(false)
  }, [])

  const scrollToLatest = useCallback(() => {
    if (targetView) scrollRef.current?.focus({ preventScroll: true })
    resetMessageJump()
    scrollToBottom()
  }, [resetMessageJump, scrollToBottom, targetView])

  useLayoutEffect(() => {
    const anchor = prependScrollRef.current
    if (anchor && scrollRef.current) {
      if (!targetView && messageJumpTopRef.current === null) scrollRef.current.scrollTop = anchor.top + scrollRef.current.scrollHeight - anchor.height
      prependScrollRef.current = null
    }
  }, [timeline, targetView])

  useEffect(() => {
    if (!targetView && stickRef.current) scrollToBottom()
  }, [timeline, targetView, scrollToBottom])

  // 안 보이는 탭은 display:none이라 scrollHeight가 0이다 — 그동안 온 말은 못 따라 내려간 것이므로
  // 이 탭이 보이게 될 때 한 번 더 바닥으로 붙인다(위로 올려 두고 나간 탭은 그 자리를 지킨다)
  useEffect(() => {
    if (active && !targetView && stickRef.current) scrollToBottom()
  }, [active, targetView, scrollToBottom])

  // 스트리밍으로 한두 줄씩 늘어나는 동안 붙었다 떨어졌다 하지 않게 바닥 판정에 여유를 둔다
  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    if (questionScrollRef.current && Math.abs(questionScrollRef.current.top - el.scrollTop) > 1) questionScrollRef.current = null
    if (targetView) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    setShowScrollToBottom(distanceFromBottom > 30)
    if (messageJumpTopRef.current === el.scrollTop) return
    messageJumpTopRef.current = null
    stickRef.current = distanceFromBottom <= 48
    const history = historyRef.current
    if (!previewTargetRef.current && el.scrollTop < 80 && history && history.start > 0 && !historyPendingRef.current && wsRef.current?.readyState === WebSocket.OPEN) {
      historyPendingRef.current = true
      wsRef.current.send(JSON.stringify({ type: 'history', range: { generation: history.generation, before: history.start } }))
    }
  }, [targetView])

  const scrollToQuestion = useCallback((key: string) => {
    const el = scrollRef.current
    const question = el && [...el.querySelectorAll<HTMLElement>('[data-agent-question]')].find(node => node.dataset.agentQuestion === key)
    if (!el || !question) return
    const top = el.getBoundingClientRect().top + el.clientTop + parseFloat(getComputedStyle(el).paddingTop)
    el.scrollTo({ top: question.getBoundingClientRect().top - top + el.scrollTop, behavior: 'instant' })
    questionScrollRef.current = { key, top: el.scrollTop }
    handleScroll()
  }, [handleScroll])

  const navigateQuestion = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="listbox"], [role="slider"]')) return
    const el = event.currentTarget
    const questions = [...el.querySelectorAll<HTMLElement>('[data-agent-question]')]
    if (!questions.length) return
    const top = el.getBoundingClientRect().top + el.clientTop + parseFloat(getComputedStyle(el).paddingTop)
    const positions = questions.map(question => question.getBoundingClientRect().top - top + el.scrollTop)
    const last = questionScrollRef.current
    let selected = last && Math.abs(last.top - el.scrollTop) <= 1
      ? questions.findIndex(question => question.dataset.agentQuestion === last.key) : -1
    if (selected >= 0 && Math.abs(Math.min(positions[selected], el.scrollHeight - el.clientHeight) - el.scrollTop) > 1) selected = -1
    const up = event.key === 'ArrowUp'
    const index = selected >= 0
      ? Math.max(0, Math.min(questions.length - 1, selected + (up ? -1 : 1)))
      : up ? positions.findLastIndex(position => position < el.scrollTop - 1)
        : positions.findIndex(position => position > el.scrollTop + 1)
    event.preventDefault()
    event.stopPropagation()
    if (index < 0) return
    scrollToQuestion(questions[index].dataset.agentQuestion!)
  }, [scrollToQuestion])

  const sessionIdle = !!meta?.sessionId && !meta.busy && !meta.queued.length && !meta.backgroundTasks?.length
    && !cli.records.some(command => command.state === 'running')
  const idleForClear = sessionIdle && !promptWaiting && !startupPrompts.length
  const send = useCallback(({ keepStartupQueue, ...payload }: Record<string, unknown>) => {
    // 런타임 전환은 이전 세션만 닫는다 — 시작 대기열의 메시지는 새 런타임 세션으로 넘어간다
    if (!keepStartupQueue && (payload.type === 'clear_session' || payload.type === 'close_session' || payload.type === 'load_session')) {
      clearStartupPrompts()
      setReplyTarget(null)
    }
    const socket = wsRef.current
    if (socket?.readyState !== WebSocket.OPEN) return false
    try {
      if (payload.type === 'clear_session') requestClear(socket, idleForClear)
      else socket.send(JSON.stringify(payload))
      if (payload.type === 'load_session' || payload.type === 'close_session') resetMessageJump()
      return true
    } catch { return false }
  }, [requestClear, idleForClear, clearStartupPrompts, resetMessageJump])

  const authJobSession = authTerminal?.session
  const authJobMethod = authTerminal?.methodId
  const authJobSurface = authTerminal?.surface
  const authJobState = authTerminal?.state
  useEffect(() => {
    if (authActionPending || !authJobSession || !authJobMethod || authJobState === 'failed' || authJobState === 'interrupted') return
    let timer: number | undefined
    let statusFailures = 0
    const controller = new AbortController()
    const poll = async () => {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)])
        const status = await fetchAgentAuthTerminalStatus(runtime, tabId, authJobMethod, signal)
        if (controller.signal.aborted || authActionPendingRef.current) return
        statusFailures = 0
        if (status.state === 'succeeded' && send({ type: 'retry_auth', methodId: authJobMethod })) {

          setAuthTerminalOpen(false)
          setAuthTerminal(null)
          void cancelAgentAuthTerminal(runtime, tabId, authJobMethod).catch(() => {})
          return
        }
        setAuthTerminal(current => current?.session === authJobSession ? { ...current, ...status } : current)
        if (status.state === 'failed' || status.state === 'interrupted') return
      } catch {
        if (controller.signal.aborted || authActionPendingRef.current) return
        if (authJobSurface === 'browser' && ++statusFailures >= 3) {
          setAuthTerminal(current => current?.session === authJobSession ? {
            ...current,
            state: 'interrupted',
            verificationUrl: null,
            verificationCode: null,
            errorMessage: uiText("로그인 상태를 확인하지 못했습니다. 다시 시도하세요."),
          } : current)
          return
        }
      }
      timer = window.setTimeout(poll, 750)
    }
    timer = window.setTimeout(poll, 400)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [authActionPending, authJobSession, authJobMethod, authJobSurface, authJobState, cancelAgentAuthTerminal, runtime, send, tabId, fetchAgentAuthTerminalStatus])

  const changeAuthJob = async (action: () => Promise<void>) => {
    if (authActionPendingRef.current) return
    authActionPendingRef.current = true
    setAuthActionPending(true)
    setAuthActionFeedback(null)
    try { await action() }
    catch (error) { setAuthActionFeedback({ role: 'alert', message: error instanceof Error ? error.message : String(error) }) }
    finally {
      authActionPendingRef.current = false
      setAuthActionPending(false)
    }
  }

  const cancelAuthJob = async () => {
    if (authTerminal) {
      try {
        await cancelAgentAuthTerminal(runtime, tabId, authTerminal.methodId)
      } catch (error) {
        // Older hosts can start and poll a job without exposing its scoped cancellation route.
        if (!(error instanceof ApiResponseError) || (error.status !== 404 && error.status !== 405)) throw error
        setAuthActionFeedback({ role: 'status', message: uiText("서버에서 취소를 확인하지 못했습니다. 열어 둔 승인 페이지도 닫아 주세요.") })
      }
    }
    setAuthTerminalOpen(false)
    setAuthTerminal(null)
  }

  const startAuthJob = (methodId: string, surface: 'browser' | 'terminal') => {
    void changeAuthJob(async () => {
      if (authTerminal?.methodId !== methodId) await cancelAuthJob()
      const { session, label, state, exitCode } = await runAgentAuthTerminal(runtime, tabId, cwd, methodId)
      // Read the status endpoint even after an immediate browser command failure.
      setAuthTerminal({ session, label, methodId, surface, verificationUrl: null, verificationCode: null,
        errorMessage: null, state: surface === 'browser' ? 'running' : state, exitCode })
      setAuthTerminalOpen(surface === 'terminal')
    })
  }

  // 탭을 닫을 때 창이 이 탭의 WS로 close_session을 보낼 수 있게 보내는 손잡이를 올려 준다
  useEffect(() => {
    onRegister(tabId, send)
    return () => onRegister(tabId, null)
  }, [onRegister, send, tabId])

  const pending = items.some((item) => item.kind === 'turn' && item.children.some((c) => c.kind === 'permission' && !c.answered))

  const waitingMeta = connected ? meta : null
  useEffect(() => {
    const startup = startupPrompts.map(({ payload }): WaitingMessage => ({ text: payload.text, kind: 'prompt' }))
    onQueue(tabId, waitingMeta ? [...waitingMessages(waitingMeta), ...startup] : startup.length ? startup : null)
  }, [onQueue, tabId, waitingMeta, startupPrompts])
  useEffect(() => () => onQueue(tabId, null), [onQueue, tabId])

  // 탭 줄이 그리는 값(이름·진행 중)은 여기서 밀어 올린다 — 안 보고 있는 탭도 살아 있어야 한다
  useEffect(() => {
    onLabel(tabId, labelOf(items), usersBefore > 0)
  }, [items, onLabel, tabId, usersBefore])

  const currentAccessIssue = meta ? meta.accessIssue : lastAccessError?.type === 'error' ? lastAccessError.accessIssue : null
  const busy = meta?.busy ?? false
  const queueMeta = meta ?? cachedQueue
  const queued = queueMeta?.queued ?? []
  const usage = meta?.usage ?? null
  const contextUsed = contextUsage?.used ?? usage?.context
  const contextSize = contextUsage?.size

  const lastQuestion = runtime === 'antigravity' ? items.findLast(item => item.kind === 'user') : undefined
  const historyDisabled = lastQuestion ? lastQuestion.settings?.disableMewInstructions === true : meta?.turns ? false : undefined
  const { disableMewInstructions, showAntigravityInstructionPrompt, chooseAntigravityInstructions } = useAntigravityInstructions(
    runtime, cacheAccount, cwd, tabId, meta?.sessionId || resumeSessionId, historyDisabled,
  )
  const { selectUploads, dialog: uploadDialog } = useUploadConfirmation()
  // 모델·노력도·권한을 바꾸면 그 런타임의 기본값으로 바로 저장한다 — 새 탭이 마지막 선택대로 열린다
  // 입력창에서 고른 다음 런타임 — 쉬고 있으면 바로, 작업 중이면 그 턴과 대기 메시지가 끝난 뒤 갈아탄다.
  // 기다리는 동안 보낸 메시지는 시작 대기열에 남았다가 새 런타임 세션으로 간다.
  const [pendingChoice, setPendingChoice] = useState<AgentChoice | null>(null)
  const pendingCatalog = useAgentChoiceCatalog(pendingChoice, { resolveDefaults: true })
  const pendingLoading = !pendingCatalog.catalog
  const pendingEffort = (pendingCatalog.composite ? pendingCatalog.selected.effort : pendingCatalog.resolved?.thinkingId) ?? ''
  const pendingModeId = pendingCatalog.defaults?.modeId ?? ''
  const pendingMode = { id: pendingModeId, label: MODE_LABEL[pendingModeId] ?? pendingCatalog.defaults?.modeName ?? '—' }
  const chooseRuntime = (next: string) => {
    setPendingChoice(next === runtime ? null : { runtime: next, modelId: '' })
  }
  const pickPending = (choice: AgentChoice | null) => {
    if (!choice) return
    setPendingChoice(choice)
    // 저장은 런타임 기본값 전체를 갈아끼우므로 고르지 않은 값도 화면에 보이는 그대로 싣는다
    const { modelId, thinkingId } = pendingCatalog.resolve(choice)
    if (modelId || thinkingId) void api.saveAgentDefault(choice.runtime, { modelId: modelId || undefined, thinkingId, modeId: pendingCatalog.defaults?.modeId })
      .catch((error: unknown) => setErrorDetail({ title: uiText("에이전트 기본값 저장 실패"), detail: String(error) }))
  }
  useEffect(() => {
    if (!pendingChoice) return
    if (connected && (meta?.busy || (meta?.queued.length ?? 0) > 0)) return
    onRuntimeChange(pendingChoice.runtime)
  }, [pendingChoice, connected, meta?.busy, meta?.queued.length, onRuntimeChange])
  useEffect(() => {
    setPendingChoice(current => current?.runtime === runtime ? null : current)
  }, [runtime])
  // 입력창에서 고른 다음 런타임은 전송 전이라도 탭 아이콘에 바로 보인다
  const pendingRuntime = pendingChoice?.runtime
  useEffect(() => {
    if (restoreFailureRef.current) return
    const model = models?.availableModels.find(option => option.modelId === models.currentModelId)?.name
    onInfo(tabId, runtime, cwd, { connected: connected && !auth, model, usage, busy: promptWaiting || startupPrompts.length > 0 || connected && ((meta?.busy ?? false) || cli.records.some(command => command.state === 'running')), awaitingApproval: connected && pending, sessionId: meta?.sessionId ?? '', backgroundTasks: connected ? meta?.backgroundTasks?.length ?? 0 : 0, pendingRuntime })
  }, [connected, auth, models, usage, cwd, meta?.busy, meta?.sessionId, meta?.backgroundTasks?.length, cli.records, pending, onInfo, runtime, tabId, startupPrompts.length, promptWaiting, pendingRuntime])
  const rememberDefault = (patch: { modelId?: string; thinkingId?: string; modeId?: string }) => {
    if (editingQueued || composerCliMode) return
    void api.saveAgentDefault(runtime, { modelId: models?.currentModelId, thinkingId: thinking?.currentValue, modeId: modes?.currentModeId, ...patch })
      .catch((error: unknown) => setErrorDetail({ title: uiText("에이전트 기본값 저장 실패"), detail: String(error) }))
  }
  const [attachingQueued, setAttachingQueued] = useState(false)
  const queuedEditVersionRef = useRef(0)
  const [drawingContext, setDrawingContext] = useState<{ projectRoot: string; target: 'composer' | 'queue'; queueVersion: number; initialImage?: { src: string; name: string }; replace?: { token: string; occurrence: number; attachment: AgentAttachment } } | null>(null)
  const drawingContextRef = useRef(drawingContext)
  drawingContextRef.current = drawingContext
  const drawingWorkspaceRef = useRef(fileWorkspace)
  drawingWorkspaceRef.current = fileWorkspace
  const [mediaPrep, setMediaPrep] = useState<{ files: File[]; projectRoot: string; resolve: (files: File[]) => void } | null>(null)
  const mediaPrepRef = useRef(mediaPrep)
  mediaPrepRef.current = mediaPrep
  const prepareMedia = useCallback((files: File[], projectRoot: string): Promise<File[]> => {
    if (!files.some(file => prepMediaKind(file) !== null)) return Promise.resolve(files)
    return new Promise<File[]>(resolve => {
      setMediaPrep(current => {
        current?.resolve([])
        return { files, projectRoot, resolve }
      })
    })
  }, [])
  useEffect(() => () => {
    mediaPrepRef.current?.resolve([])
  }, [])
  useEffect(() => {
    if (!visible || drawingContext && drawingContext.projectRoot !== fileWorkspace) setDrawingContext(null)
    if (!visible || (mediaPrep && mediaPrep.projectRoot !== fileWorkspace)) {
      if (mediaPrep) {
        const { resolve } = mediaPrep
        setMediaPrep(null)
        resolve([])
      }
    }
  }, [drawingContext, fileWorkspace, mediaPrep, visible])
  // 대기 큐 재정렬 — 편집 중에는 인덱스를 그대로 지켜야 하므로 큐 전체의 드래그를 잠시 막는다.
  const queueDrag = useGridDrag({
    enabled: connected && !!meta && queued.length > 1 && editingQueued === null,
    handleOnly: true,
    verticalList: true,
    onMove: (from, to) => send({ type: 'move_queued', from, to }),
  })
  const [errorDetail, setErrorDetail] = useState<{ title: string; detail: string } | null>(null)
  const dictation = useDictation({ openSocket, inputRef: agentInputRef, visible,
    target: editingQueued ? `queue:${editingQueued.index}` : 'draft',
    onFailure: detail => setErrorDetail({ title: uiText('음성 입력 실패'), detail }) })
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const { scheduled, refresh: refreshScheduled, upsert: upsertScheduled, remove: removeScheduled } = useScheduledPrompts(cacheAccount, runtime, tabId, cwd, connected)
  const [editingScheduled, setEditingScheduled] = useState<{ id: string; text: string; original: string } | null>(null)
  const [rescheduling, setRescheduling] = useState<AgentScheduledPrompt | null>(null)
  const scheduleFormId = useId()
  const showScheduleForm = scheduleOpen && !!(rescheduling || meta?.sessionId)
  // Scheduled messages that hold a queue slot render in the queue; the list below shows the rest.
  const scheduledSlotIds = (queueMeta?.queuedScheduled ?? []).flatMap(slot => slot ? [slot.id] : [])
  const visibleScheduled = scheduled.filter(job => !scheduledSlotIds.includes(job.id) || editingScheduled?.id === job.id)
  const unknownScheduledSlot = scheduledSlotIds.some(id => !scheduled.some(job => job.id === id))
  useEffect(() => {
    // A host-made usage-limit continuation appears in the queue before this list knows it.
    if (unknownScheduledSlot) void refreshScheduled().catch(() => {})
  }, [unknownScheduledSlot, refreshScheduled])
  const composerDraft = editingQueued?.text ?? draft
  const composerAttachments = filesInDraft(composerDraft, editingQueued?.attachments ?? attachments)
  const draftAttachments = cliMode ? [] : filesInDraft(draft, attachments)
  const composerAttaching = (editingQueued ? attachingQueued : attaching) || /\[\[mew-upload:/.test(composerDraft)
  const composerCliMode = !editingQueued && cliMode
  const canQueueStartup = !meta?.sessionId && !auth && !loadingSession && !historyPreview && !restoreFailureRef.current
    && (!resumeSessionIdRef.current || newConversationPending || startupPrompts.length > 0 || (connected && !!historyRef.current))
  const openDrawing = () => {
    if (composerCliMode || composerAttaching) return
    setDrawingContext({ projectRoot: fileWorkspace, target: editingQueued ? 'queue' : 'composer', queueVersion: queuedEditVersionRef.current })
  }
  const cliModeDisabled = !!editingQueued || !allowTerminal || attaching || draftAttachments.length > 0 || cli.submitting
  const toggleCliMode = () => {
    if (cliModeDisabled) return
    setCliMode(value => !value)
    setScheduleOpen(false)
    setRescheduling(null)
  }
  const codeRunDisabled = cliModeDisabled || !connected || !meta?.sessionId || !!loadingSession || !!historyPreview
  const codeAfterUserCount = usersBefore + items.filter(item => item.kind === 'user').length
  const submitCodeCommand = cli.submit
  const runCodeCommand = useCallback((command: string, destination?: 'terminal') => {
    if (codeRunDisabled || !command.trim()) return
    if (destination === 'terminal') return onTerminalDraft(command)
    void submitCodeCommand(tabId, command, codeAfterUserCount).then(accepted => {
      if (!accepted) return
      setCliMode(true)
      setScheduleOpen(false)
      setRescheduling(null)
      recordAgentInputHistory(tabId, command, inputScope)
      stickRef.current = true
    })
  }, [codeRunDisabled, onTerminalDraft, submitCodeCommand, tabId, codeAfterUserCount, inputScope])
  const startQueuedEdit = (index: number, text: string) => {
    const kind = queueMeta?.queuedKinds?.[index] ?? (text === '/clear' ? 'clear' : 'prompt')
    if (!connected || !meta || editingQueued || kind !== 'prompt') return
    send({ type: 'begin_edit_queued', index, expect: text })
    queuedEditVersionRef.current++
    setScheduleOpen(false)
    setRescheduling(null)
    setPreviewAttachment(null)
    requestAnimationFrame(() => agentInputRef.current?.focus())
    const files = queueMeta?.queuedAttachments?.[index] ?? []
    setEditingQueued({ index, text: queuedPromptText(text, files), original: text, settings: { ...messageSettings, ...queueMeta?.queuedSettings?.[index] }, attachments: files.map(file => ({
      project: file.project, relPath: file.path, mimeType: file.mimeType,
      extension: attachmentExtension(file.path), isImage: file.mimeType.startsWith('image/'),
    })) })
  }
  const commitQueuedEdit = (edit: QueuedEdit) => {
    const text = edit.text.trim()
    if (!text || attachingQueued || /\[\[mew-upload:/.test(text) || !connected) return
    send({ type: 'edit_queued', index: edit.index, settings: edit.settings, text, expect: edit.original, skills: selectedSkillNames(text, skills), attachments: filesInDraft(text, edit.attachments).map(queuedAttachmentInput) })
    queuedEditVersionRef.current++
    setPreviewAttachment(null)
    setEditingQueued(null)
    requestAnimationFrame(() => agentInputRef.current?.focus())
  }
  const cancelQueuedEdit = (edit: { index: number; original: string }) => {
    send({ type: 'cancel_edit_queued', index: edit.index, expect: edit.original })
    queuedEditVersionRef.current++
    setAttachingQueued(false)
    setPreviewAttachment(null)
    setEditingQueued(null)
    requestAnimationFrame(() => agentInputRef.current?.focus())
  }

  useOverlayDismiss(editingQueued ? () => cancelQueuedEdit(editingQueued) : false, {
    escapePhase: 'bubble',
    closeOnEscape: event => !event.defaultPrevented && !event.isComposing && !previewAttachment,
  })

  /**
   * 이 탭의 세션을 끝내고 새로 잡는다 — 탭은 그대로 두고 대화만 새 탭처럼 비운다.
   * 서버는 close_session을 받으면 세션을 접고 소켓을 닫는다. 아래 재접속(1초)이 같은 탭 id로 다시
   * 붙으면서 새 세션이 뜨고, 되감기가 빈 대화로 오므로 화면은 히스토리 드롭다운으로 돌아간다.
   * 끝난 세션은 사라지지 않는다 — 그 드롭다운에서 다시 불러올 수 있다.
   */
  const clearSession = useCallback(() => {
    clearStartupPrompts()
    setStartupReady(false)
    startupClosingSocketRef.current = wsRef.current
    // Idle conversations must disappear before storage or server cleanup runs.
    flushSync(() => {
      setNewConversationPending(!busy)
      restoreFailureRef.current = null
      resumeSessionIdRef.current = null
      cacheSessionIdRef.current = null
      historyRef.current = null
      previewTargetRef.current = null
      setHistoryPreview(null)
      historyPendingRef.current = false
      replayRef.current = null
      swapRef.current = false
      prependScrollRef.current = null
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
      frameRef.current = null
      eventsRef.current = []
      pendingRef.current = []
      setHistoryStart(0)
      setUsersBefore(0)
      setLoadingSession(null)
      setEvents([])
      setMeta(null)
      setCachedQueue(null)
      stickRef.current = true
      onForgetSession(tabId, runtime, cwd)
    })
    send({ type: 'close_session' })
    clearAgentEventCache(runtime, tabId, cwd)
  }, [busy, cwd, onForgetSession, runtime, send, setEvents, tabId, clearStartupPrompts])

  // close_session ends the runtime process, and with it every background task.
  const [confirmNewConversation, setConfirmNewConversation] = useState(false)
  const requestNewConversation = () => {
    if (backgroundTasks.length > 0) setConfirmNewConversation(true)
    else clearSession()
  }

  const submit = () => {
    // The send button is the stop button while dictating, and its shortcut follows it.
    if (dictation.recording) { dictation.stop(); return }
    if (historyPreview) return
    if (editingQueued) {
      commitQueuedEdit(editingQueued)
      return
    }
    if (cliMode) {
      if (!allowTerminal || !draft.trim() || !connected || !meta?.sessionId || loadingSession || cli.submitting || attaching || draftAttachments.length) return
      const command = draft
      void cli.submit(tabId, command, usersBefore + items.filter(item => item.kind === 'user').length).then(accepted => {
        if (!accepted) return
        recordAgentInputHistory(tabId, command, inputScope)
        historyIndexRef.current = null
        historyDraftRef.current = ''
        setDraft(current => current === command ? '' : current)
        if (targetView) scrollToLatest()
        else stickRef.current = true
      })
      return
    }
    const written = withoutAttachmentTokens(draft).trim()
    const images = draftAttachments.flatMap((attachment) => attachment.image ? [attachment.image] : [])
    const imageRefs = draftAttachments.flatMap((attachment) => attachment.image
      ? [{ path: attachment.relPath, mimeType: attachment.image.mimeType }]
      : [])
    const text = draft.trim()
    if (!text || !pendingChoice && !connected && !canQueueStartup || loadingSession || attaching || /\[\[mew-upload:/.test(text)) return
    // CLI 슬래시 명령으로 넘기면 런타임은 세션을 비워도 Mew가 전사·캐시를 새 세션으로 바꿨다는
    // 사실을 알 수 없다. 서버 큐의 세션 경계로 처리해 뒤 메시지는 새 대화에서 실행한다.
    if (!replyTarget && written === '/clear' && draftAttachments.length === 0) {
      clearStartupPrompts()
      setReplyTarget(null)
      if (connected) send({ type: 'clear_session' })
      recordAgentInputHistory(tabId, written, inputScope)
      historyIndexRef.current = null
      historyDraftRef.current = ''
      setDraft('')
      return
    }
    if (restoreFailureRef.current && meta?.sessionId) {
      // 복원 실패 후 사용자가 새 메시지를 보낸 것은 fallback 새 대화를 채택한다는 명시적 행동이다.
      restoreFailureRef.current = null
      resumeSessionIdRef.current = meta.sessionId
      cacheSessionIdRef.current = meta.sessionId
      clearAgentEventCache(runtime, tabId, cwd)
      historyRef.current = null
      setHistoryStart(0)
      setUsersBefore(0)
      eventsRef.current = []
      pendingRef.current = []
      setEvents([])
      onInfo(tabId, runtime, cwd, { busy: meta.busy, awaitingApproval: false, sessionId: meta.sessionId, backgroundTasks: meta.backgroundTasks?.length ?? 0 })
    }
    if (pendingChoice) {
      // 새 런타임 세션이 열리면 시작 대기열에서 나간다. 고른 모델·노력도만 싣고 나머지는 그 세션 기본값을 따른다.
      startupQueue.enqueue({ type: 'prompt', text, displayText: text, reply: replyTarget ?? undefined, images, imageRefs,
        attachments: draftAttachments.map(({ image: _image, ...file }) => queuedAttachmentInput(file)),
        skills: selectedSkillNames(text, skills),
        settings: { runtime: pendingChoice.runtime, execution, modelId: pendingChoice.modelId || undefined, thinkingId: pendingChoice.thinkingId, thinkingConfigId: pendingChoice.thinkingConfigId,
          model: pendingCatalog.displayModels.find(model => model.modelId === pendingCatalog.selected.model)?.name ?? '—',
          thinking: pendingCatalog.efforts.find(option => option.id === pendingEffort)?.name ?? '—',
          permission: pendingMode.label } })
      setStartupPrompts(startupQueue.snapshot())
      recordAgentInputHistory(tabId, written, inputScope)
      historyIndexRef.current = null
      historyDraftRef.current = ''
      setDraft('')
      setAttachments([])
      setReplyTarget(null)
      stickRef.current = true
      return
    }
    // 진행 중이어도 막지 않는다 — 서버가 줄을 세웠다가 턴이 끝나면 이어서 돈다
    const prompt: StartupPrompt = { type: 'prompt', text, displayText: text, reply: replyTarget ?? undefined, images, imageRefs,
      attachments: draftAttachments.map(({ image: _image, ...file }) => queuedAttachmentInput(file)),
      skills: selectedSkillNames(text, skills), settings: messageSettings }
    if (onRequireSlot || canQueueStartup || startupQueue.snapshot().length > 0) {
      const first = startupQueue.snapshot().length === 0
      const id = startupQueue.enqueue(prompt)
      if (first && !busy) beginPrompt(prompt, items.at(-1)?.key ?? null, queueMeta, id)
      setStartupPrompts(startupQueue.snapshot())
    } else {
      if (!send(prompt)) return
      if (!busy) beginPrompt(prompt, items.at(-1)?.key ?? null, queueMeta)
    }
    recordAgentInputHistory(tabId, written, inputScope)
    historyIndexRef.current = null
    historyDraftRef.current = ''
    setDraft('')
    setAttachments([])
    setReplyTarget(null)
    // 내가 말을 걸었으면 답을 보겠다는 뜻이다 — 다시 바닥에 붙인다
    if (targetView) scrollToLatest()
    else {
      resetMessageJump()
      stickRef.current = true
    }
  }

  const focusComposerInput = () => agentInputRef.current?.focus()
  useEffect(() => {
    if (!focusRequest) return
    // Opening only the composer is a request to type; a touch device shows its keyboard for it.
    if (view === 'composer' || canAutoFocusInput()) focusComposerInput()
    const session = sessionRef.current
    if (onDismiss && !session?.contains(document.activeElement)) session?.focus({ preventScroll: true })
  // Only a new request moves focus; later view or callback changes must not.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest])
  // Signing in happens in the conversation, and a lone composer has nothing to show before it.
  useEffect(() => { if (auth && view === 'composer') onShowChat() }, [auth, view, onShowChat])

  const attachFiles = useCallback(async (files: File[], target: 'composer' | 'queue' = 'composer', scope?: { projectRoot: string; isCurrent: () => boolean; replace?: { token: string; occurrence: number } }): Promise<boolean> => {
    if ((target === 'queue' ? attachingQueued : attaching) || files.length === 0) return false
    const version = queuedEditVersionRef.current
    const projectRoot = scope?.projectRoot ?? drawingWorkspaceRef.current
    const isCurrent = () => drawingWorkspaceRef.current === projectRoot && (!scope || scope.isCurrent())
    if (target === 'queue') setAttachingQueued(true)
    else setAttaching(true)
    let pending: string[] = []
    const replacePending = (token: string, text: string) => {
      if (target === 'queue' && version !== queuedEditVersionRef.current) return
      if (target === 'queue') setEditingQueued(current => current ? { ...current, text: current.text.replace(token, text) } : current)
      else setDraft(current => current.replace(token, text))
    }
    try {
      const selected = await selectUploads(files)
      if (!selected.length || !isCurrent() || version !== queuedEditVersionRef.current) return false
      const prepared = scope ? selected : await prepareMedia(selected, projectRoot)
      if (!prepared.length || !isCurrent() || version !== queuedEditVersionRef.current) return false
      if (scope?.replace) {
        const file = prepared[0]
        if (!file || !isCurrent()) return false
        const named = namedAttachment(file)
        const image = await imageForAgent(named)
        if (!isCurrent()) return false
        const uploaded = await uploadAgentAttachment(named)
        if (!isCurrent() || (target === 'queue' && version !== queuedEditVersionRef.current)) return false
        const savedProject = uploaded.project || AGENT_ATTACHMENT_PROJECT
        const saved = { project: savedProject, mimeType: named.type, relPath: uploaded.relPath, extension: attachmentExtension(uploaded.relPath), isImage: named.type.startsWith('image/'), image }
        const token = `[[${savedProject}:${uploaded.relPath}]]`
        const replaced = agentInputRef.current?.replaceAttachment?.(scope.replace.token, token, scope.replace.occurrence)
        if (replaced === false) return false
        if (replaced === undefined) {
          let matched = false
          const swap = (text: string) => {
            const next = replaceComposerAttachmentToken(text, scope.replace!.token, token, scope.replace!.occurrence)
            if (next === null) return text
            matched = true
            return next
          }
          if (target === 'queue') setEditingQueued(current => current ? { ...current, text: swap(current.text) } : current)
          else setDraft(swap)
          if (!matched) return false
        }
        if (target === 'queue') {
          setEditingQueued(current => current ? { ...current, attachments: [...current.attachments.filter(file => file.project !== saved.project || file.relPath !== saved.relPath), saved] } : current)
        } else setAttachments(current => [...current.filter(file => file.project !== saved.project || file.relPath !== saved.relPath), saved])
        return true
      }
      pending = prepared.map(() => `[[mew-upload:${uuid()}]]`)
      setAttachmentProgress(current => ({ ...current, ...Object.fromEntries(pending.map(token => [token, 0])) }))
      agentInputRef.current?.insertText?.(pending.join(''))
      agentInputRef.current?.focus()
      // 서버가 이름 충돌을 순서대로 피하므로 동시에 올리지 않는다.
      for (const [index, file] of prepared.entries()) {
        if (!isCurrent()) return false
        const named = namedAttachment(file)
        const image = await imageForAgent(named)
        if (!isCurrent()) return false
        // Store agent attachments under the device-local Mew path so cross-project sessions can attach and read them.
        const uploaded = await uploadAgentAttachment(named, progress => {
          setAttachmentProgress(current => current[pending[index]] === progress ? current : { ...current, [pending[index]]: progress })
        })
        if (!isCurrent()) return false
        const savedProject = uploaded.project || AGENT_ATTACHMENT_PROJECT
        const saved = { project: savedProject, mimeType: named.type, relPath: uploaded.relPath, extension: attachmentExtension(uploaded.relPath), isImage: named.type.startsWith('image/'), image }
        if (target === 'queue') {
          if (version !== queuedEditVersionRef.current) return false
          setEditingQueued(current => current ? { ...current, attachments: [...current.attachments.filter(file => file.project !== saved.project || file.relPath !== saved.relPath), saved] } : current)
        } else setAttachments(current => [...current.filter(file => file.project !== saved.project || file.relPath !== saved.relPath), saved])
        const token = `[[${savedProject}:${uploaded.relPath}]]`
        pendingAttachmentResults.current.set(pending[index], token)
        replacePending(pending[index], token)
      }
      return true
    } catch (err) {
      if (scope) throw err
      setErrorDetail({ title: uiText("파일 첨부 실패"), detail: err instanceof Error ? err.message : String(err) })
      return false
    } finally {
      setAttachmentProgress(current => {
        const next = { ...current }
        for (const token of pending) delete next[token]
        return next
      })
      for (const token of pending) {
        if (!pendingAttachmentResults.current.has(token)) pendingAttachmentResults.current.set(token, '')
        replacePending(token, '')
      }
      if (target === 'queue') {
        if (version === queuedEditVersionRef.current) setAttachingQueued(false)
      } else setAttaching(false)
    }
  }, [attaching, attachingQueued, prepareMedia, selectUploads, uploadAgentAttachment, setDraft])

  const saveDrawingAttachment = async (file: File, overwrite?: () => Promise<void>) => {
    const context = drawingContext
    if (!context) throw new Error(uiText('그림판을 다시 열어 주세요'))
    const isCurrent = () => drawingContextRef.current === context && drawingWorkspaceRef.current === context.projectRoot
      && (context.target !== 'queue' || queuedEditVersionRef.current === context.queueVersion)
    if (!isCurrent()) throw new Error(uiText('작업 폴더나 편집 중인 메시지가 변경되었습니다'))
    if (overwrite && context.replace) {
      const image = await imageForAgent(file)
      if (!isCurrent()) throw new Error(uiText('작업 폴더나 편집 중인 메시지가 변경되었습니다'))
      await overwrite()
      if (!isCurrent()) return
      const saved = { ...context.replace.attachment, image, mimeType: file.type }
      const refresh = (items: AgentAttachment[]) => [
        ...items.filter(item => item.project !== saved.project || item.relPath !== saved.relPath), saved,
      ]
      if (context.target === 'queue') setEditingQueued(current => current && { ...current, attachments: refresh(current.attachments) })
      else setAttachments(refresh)
      return
    }
    const attached = await attachFiles([file], context.target, { projectRoot: context.projectRoot, isCurrent, replace: context.replace })
    if (!attached) throw new Error(uiText('그림을 첨부하지 못했습니다. 다시 시도해 주세요'))
    setDrawingContext(null)
    requestAnimationFrame(() => agentInputRef.current?.focus())
  }

  const schedule = async (at: string) => {
    const message = draft.trim()
    if (attaching || /\[\[mew-upload:/.test(message)) throw new Error(uiText('첨부 중…'))
    if (!message || !meta?.sessionId) throw new Error(uiText("세션을 준비한 뒤 예약하세요"))
    const { job } = await scheduleAgentPrompt({
      runtime,
      tab: tabId,
      cwd,
      sessionId: meta.sessionId,
      text: message,
      reply: replyTarget ?? undefined,
      execution,
      ...(disableMewInstructions && { disableMewInstructions }),
      skills: selectedSkillNames(message, skills),
      at: new Date(at).toISOString(),
    })
    upsertScheduled(job)
    recordAgentInputHistory(tabId, draft.trim(), inputScope)
    historyIndexRef.current = null
    historyDraftRef.current = ''
    setDraft('')
    setAttachments([])
    setReplyTarget(current => current?.reply === replyTarget ? null : current)
    await refreshScheduled().catch(() => {})
  }

  const cancelScheduled = async (id: string) => {
    try {
      await cancelAgentScheduledPrompt(id, { runtime, tab: tabId, cwd })
      removeScheduled(id)
      await refreshScheduled().catch(() => {})
    } catch (err) {
      setErrorDetail({ title: uiText("예약 메시지 취소 실패"), detail: err instanceof Error ? err.message : String(err) })
    }
  }

  const updateScheduled = async (job: AgentScheduledPrompt, text: string, at = job.at) => {
    const next = text.trim()
    if (!next) return
    const { job: updated } = await updateAgentScheduledPrompt(job.id, {
      runtime,
      tab: tabId,
      cwd,
      text: next,
      skills: selectedSkillNames(next, skills),
      at,
    })
    upsertScheduled(updated)
    await refreshScheduled().catch(() => {})
  }

  const commitScheduledEdit = (edit: { id: string; text: string; original: string }) => {
    const job = scheduled.find((item) => item.id === edit.id)
    if (job && edit.text.trim() && edit.text.trim() !== edit.original) {
      void updateScheduled(job, edit.text).catch((err) => {
        setErrorDetail({ title: uiText("예약 메시지 수정 실패"), detail: err instanceof Error ? err.message : String(err) })
      })
    }
    setEditingScheduled(null)
  }

  const seenApprovals = useRef(new Set<string>())
  useEffect(() => {
    const current = new Set<string>()
    const turns: string[] = []
    for (const item of items) {
      if (item.kind !== 'turn' || isTurnComplete(item, meta?.busy ?? null)) continue
      for (const child of item.children) {
        if (child.kind !== 'permission' || child.answered) continue
        current.add(child.key)
        if (!seenApprovals.current.has(child.key)) turns.push(item.key)
      }
    }
    seenApprovals.current = current
    if (!turns.length) return
    stickRef.current = true
    setExpanded(previous => new Set([...previous, ...turns]))
  }, [items, meta?.busy])
  useEffect(() => {
    if (active && pending && !targetView && stickRef.current) scrollToBottom()
  }, [active, pending, expanded, targetView, scrollToBottom])
  const toggle = useCallback((key: string) => setExpanded((prev) => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  }), [])

  const currentRuntime = runtimeOf(runtime)
  const selectableModels = useMemo(() => panelModelState(runtime, models), [runtime, models])
  const currentModel = selectableModels?.availableModels.find((m) => m.modelId === selectableModels.currentModelId)?.name
  const modelOptions = selectableModels?.availableModels.map((m) => ({ id: m.modelId, label: m.name })) ?? [{ id: '', label: uiText("모델") }]
  const thinkingOptions = thinking?.options.map((option) => ({ id: option.id, label: option.name })) ?? [{ id: '', label: uiText("사고") }]
  const modeOptions = modes?.availableModes.map((mode) => ({ id: mode.id, label: MODE_LABEL[mode.id] ?? mode.name })) ?? [{ id: '', label: uiText("권한") }]
  const messageSettings = useMemo<AgentMessageSettings>(() => ({
    uiLocale,
    execution,
    ...(disableMewInstructions && { disableMewInstructions }),
    modelId: models?.currentModelId,
    thinkingId: thinking?.currentValue,
    thinkingConfigId: thinking?.configId,
    fastMode,
    modeId: modes?.currentModeId,
    model: currentModel ?? models?.currentModelId ?? '—',
    thinking: thinking?.options.find((option) => option.id === thinking.currentValue)?.name ?? thinking?.currentValue ?? '—',
    permission: modes ? (MODE_LABEL[modes.currentModeId] ?? modes.currentModeId) : '—',
  }), [uiLocale, execution, disableMewInstructions, currentModel, models?.currentModelId, modes, thinking, fastMode])
  const reserve = useRef(onRequireSlot)
  reserve.current = onRequireSlot
  const needsSlot = !!onRequireSlot && (startupPrompts.length > 0 || !!initialPrompt && !initialPromptSent.current)
  const readyToMove = sessionIdle && connected && !pending && !loadingSession && !pendingChoice
  const [slotWait, setSlotWait] = useState<{ notice: string; stopped: boolean } | null>(null)
  const [slotAttempt, setSlotAttempt] = useState(0)
  useEffect(() => {
    if (!needsSlot || !readyToMove) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let delay = 1000
    let triedAt = 0
    let trying = false
    let stopped = false
    const acquire = async () => {
      if (!live || trying || !reserve.current) return
      trying = true
      triedAt = Date.now()
      let code: string | undefined
      try {
        if (await reserve.current()) return
      } catch (error) {
        console.error(error)
        code = error instanceof ApiResponseError ? error.code : undefined
      } finally { trying = false }
      if (!live) return
      stopped = code !== undefined && code in SLOT_STOP_NOTICES
      setSlotWait({ notice: uiText(SLOT_STOP_NOTICES[code ?? ''] ?? (code === 'pool_full' ? SLOT_FULL_NOTICE : SLOT_WAIT_NOTICE)), stopped })
      if (stopped) return
      timer = setTimeout(acquire, delay)
      delay = Math.min(15000, delay * 2)
    }
    // A returned slot can free both a place and disk space. File edits send the same signal, so keep a distance.
    const onPoolChanged = () => {
      if (trying) return
      clearTimeout(timer)
      timer = setTimeout(acquire, Math.max(0, triedAt + (stopped ? 15000 : 1000) - Date.now()))
    }
    window.addEventListener('mew:worktree-pool-changed', onPoolChanged)
    void acquire()
    return () => { live = false; clearTimeout(timer); window.removeEventListener('mew:worktree-pool-changed', onPoolChanged) }
  }, [needsSlot, readyToMove, slotAttempt])
  useEffect(() => {
    if (onRequireSlot || pendingChoice || !startupReady || !connected || !meta?.sessionId || auth || loadingSession || historyPreview || restoreFailureRef.current) return
    let first = true
    startupQueue.flush(prompt => {
      const socket = wsRef.current
      if (socket?.readyState !== WebSocket.OPEN) return false
      // Missing controls at submission time inherit the initialized session defaults.
      const selected = Object.fromEntries(Object.entries(prompt.settings).filter(([, value]) => value !== undefined && value !== '—'))
      const settings = { ...messageSettings, ...selected,
        modelId: prompt.settings.modelId, thinkingId: prompt.settings.thinkingId,
        thinkingConfigId: prompt.settings.thinkingConfigId, modeId: prompt.settings.modeId }
      const knownSkills = [...new Set([...prompt.skills, ...selectedSkillNames(prompt.text, skills)])]
      socket.send(JSON.stringify({ ...prompt, settings, skills: knownSkills }))
      if (first) {
        first = false
        if (!meta.busy) beginPrompt({ ...prompt, settings }, items.at(-1)?.key ?? null, meta)
        markPromptSent(prompt.text)
      }
      return true
    })
    setStartupPrompts(startupQueue.snapshot())
  }, [onRequireSlot, pendingChoice, startupQueue, startupPrompts, startupReady, connected, meta, auth, loadingSession, historyPreview, messageSettings, skills, beginPrompt, markPromptSent, items])
  useEffect(() => {
    if (onRequireSlot || !initialPrompt || initialPromptSent.current || !startupReady || !connected || !meta?.sessionId
      || auth || loadingSession || historyPreview || restoreFailureRef.current) return
    // This one-shot belongs to the newly requested tab, never to restored tab state.
    initialPromptSent.current = true
    if (items.some(item => item.kind === 'user') || meta.busy || meta.queued.length > 0) return
    const displayText = initialPrompt.displayText ?? initialPrompt.text
    const prompt: StartupPrompt = { type: 'prompt', text: initialPrompt.text, displayText,
      images: [], imageRefs: [], attachments: [], skills: selectedSkillNames(initialPrompt.text, skills), settings: messageSettings }
    if (!send(prompt)) { initialPromptSent.current = false; return }
    beginPrompt({ ...prompt, text: displayText }, items.at(-1)?.key ?? null, meta)
    markPromptSent(displayText)
    stickRef.current = true
  }, [onRequireSlot, initialPrompt, startupReady, connected, meta, auth, loadingSession, historyPreview, items, skills, messageSettings, send, beginPrompt, markPromptSent])
  const editingSettings = editingQueued?.settings
  const fastConfig = thinking?.fastConfig
  const savedSpeed = editingSettings?.fastMode ?? fastMode
  const composerFastMode = fastConfig && savedSpeed && supportedSpeed(fastConfig, savedSpeed)
  const fastLabel = fastModeLabel(composerFastMode ?? 'off')
  const compositeEffort = usesCompositeEffort(runtime, thinking)
  const legacyAntigravityComposer = runtime === 'antigravity' && compositeEffort
  const composerModelId = editingSettings?.modelId
    ? compositeEffort ? splitModelVariant(runtime, editingSettings.modelId, models?.availableModels).model : editingSettings.modelId
    : selectableModels?.currentModelId ?? ''
  const displayedModelId = pendingChoice ? pendingCatalog.selected.model : composerModelId
  const displayedModels = pendingChoice
    ? [...unresolvedOption(pendingCatalog.selected.model, pendingLoading), ...pendingCatalog.displayModels.map(model => ({ id: model.modelId, label: model.name }))]
    : modelOptions
  const composerThinkingId = editingSettings && legacyAntigravityComposer ? editingSettings.thinkingId ?? '' : editingSettings?.thinkingId ?? thinking?.currentValue ?? ''
  const composerModeId = editingSettings?.modeId ?? modes?.currentModeId ?? ''
  const queueEfforts = editingQueued && compositeEffort ? [...new Set(models?.availableModels.flatMap(item => {
    const { model, effort } = splitModelVariant(runtime, item.modelId, models?.availableModels)
    return model === composerModelId && effort ? [effort] : []
  }) ?? [])] : []
  const composerThinkingOptions = queueEfforts.length ? queueEfforts.map(id => ({ id, label: thinkingOptions.find(option => option.id === id)?.label ?? id })) : editingQueued && legacyAntigravityComposer ? [] : thinkingOptions
  const editQueueModel = (modelId: string) => {
    setEditingQueued(current => {
      if (!current) return current
      let thinkingId = current.settings.thinkingId
      if (compositeEffort) {
        const variants = models?.availableModels.filter(item => splitModelVariant(runtime, item.modelId, models?.availableModels).model === modelId) ?? []
        const selected = variants.find(item => splitModelVariant(runtime, item.modelId, models?.availableModels).effort === thinkingId)
          ?? variants.find(item => splitModelVariant(runtime, item.modelId, models?.availableModels).effort === 'medium') ?? variants[0]
        if (selected) { modelId = selected.modelId; thinkingId = splitModelVariant(runtime, modelId, models?.availableModels).effort ?? (runtime === 'antigravity' ? undefined : thinkingId) }
      }
      return { ...current, settings: { ...current.settings, modelId, thinkingId,
        ...(runtime === 'antigravity' ? { thinkingConfigId: thinkingId ? (compositeEffort ? MODEL_EFFORT_CONFIG_ID : thinking?.configId) : undefined } : {}),
        model: modelOptions.find(option => option.id === (compositeEffort ? splitModelVariant(runtime, modelId, models?.availableModels).model : modelId))?.label ?? modelId,
        thinking: thinkingOptions.find(option => option.id === thinkingId)?.label ?? thinkingId ?? '—' } }
    })
  }
  // meta가 오기 전 = 에이전트 프로세스가 아직 뜨는 중이다(질문은 그동안에도 받아 둔다 — 서버가 줄을 세운다)
  const status = !connected
    ? uiText("연결 중")
    : auth
      ? auth.authenticating ? uiText("로그인 확인 중") : uiText("로그인 필요")
      : !meta
      ? uiText("에이전트 준비 중")
      : loadingSession
        ? uiText("세션 불러오는 중")
        : pending
          ? uiText("승인 대기")
          : busy
            ? uiText("진행 중")
            : ''
  const totalTokens = usage ? usage.input + usage.output + usage.cacheWrite + usage.cacheRead : 0
  const conversationLoading = !connectionFailed && !historyPreview && (loadingSession !== null || (!!resumeSessionIdRef.current
    && !newConversationPending && !historyRef.current && (!connected
    || (!meta && !auth && !hasError))))
  const showLatestMessageButton = !!targetView || showScrollToBottom
  const latestMessageLabel = targetView ? uiText("최신 메시지로 돌아가기") : uiText("에이전트 맨 아래로")
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || !active || conversationLoading) return
    const measure = () => setShowScrollToBottom(el.scrollHeight - el.scrollTop - el.clientHeight > 30)
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    for (const child of el.children) observer.observe(child)
    measure()
    return () => observer.disconnect()
  }, [active, conversationLoading, expanded, timeline])
  const mentionApi = otherProjectApi ?? api
  const { searchWorkspaceMentionPaths } = mentionApi
  const mentionsEnabled = active && !composerCliMode
  const fileMenuOpen = mentionsEnabled && mentionTrigger === '@'
  const otherRoot = useAgentMentionTree(mentionsEnabled ? otherProjectApi : undefined, WORKSPACE_PROJECT, fileMenuOpen)
  const documentsMentionTree = useAgentMentionTree(mentionApi, 'docs', fileMenuOpen)
  const [registeredProjects, setRegisteredProjects] = useState<RegisteredProject[]>(
    () => cachedProjectCatalog(fetchProjectRegistry) ?? [],
  )
  useEffect(() => {
    setRegisteredProjects(cachedProjectCatalog(fetchProjectRegistry) ?? [])
  }, [fetchProjectRegistry])

  useEffect(() => {
    if (mentionTrigger !== '#' || cliMode || !active) return
    const controller = new AbortController()
    loadProjectCatalogProgressive(fetchProjectRegistry, setRegisteredProjects, controller.signal)
    return () => controller.abort()
  }, [mentionTrigger, cliMode, active, notificationWorkspace, fetchProjectRegistry])

  const searchMentionFiles = useCallback<MentionFileSearch>(async (query, signal) => {
    const paths = await searchWorkspaceMentionPaths(query, signal)
    return agentInputMentionOptions(paths.map(path => ({
      name: path.slice(path.lastIndexOf('/') + 1), path, type: 'file',
    })), WORKSPACE_PROJECT)
  }, [searchWorkspaceMentionPaths])
  const fileSearch = mentionsEnabled ? searchMentionFiles : undefined
  const fileMentionOptions = useMemo<MentionOption[]>(
    () => agentInputMentionOptions(tree, project, focusedFilePath, documentsMentionTree, uiLocale, otherRoot ?? workspaceTree),
    [tree, project, focusedFilePath, documentsMentionTree, uiLocale, otherRoot, workspaceTree],
  )
  const projectMentionOptions = useMemo<MentionOption[]>(
    () => agentInputProjectMentionOptions(registeredProjects, workingWorkspace, tree),
    [registeredProjects, workingWorkspace, tree],
  )
  const slashTriggers = useMemo<TriggerOptionSet[]>(
    () => [
      {
        trigger: '/',
        options: skills.map((skill) => ({
          id: skill.name,
          label: skill.name,
          hint: skill.description,
          insert: `/${skill.name}`,
        })),
      },
    ],
    [skills],
  )
  const mentionTriggers = useMemo<TriggerOptionSet[]>(
    () => [...slashTriggers, { trigger: '#', options: projectMentionOptions }],
    [slashTriggers, projectMentionOptions],
  )

  const harnessButtons = <AgentHarnessButtons
    cwd={cwd}
    sessionMcpServers={meta?.mcpServers}
    canReloadSession={meta?.canLoad === true && !!meta?.sessionId}
    canApplyMcpChanges={connected && !busy && (meta?.queued.length ?? 0) === 0}
    onApplyMcpChanges={() => {
      if (meta?.canLoad && meta.sessionId) {
        previewTargetRef.current = meta.sessionId
        setHistoryPreview(null)
        setLoadingSession(meta.sessionId)
        send({ type: 'load_session', sessionId: meta.sessionId })
      } else {
        requestNewConversation()
      }
    }}
  />

  // In the docked panel the conversation and the composer are separate cards; an embedded panel keeps one surface.
  const popup = view === 'chat' && harnessSlot !== undefined
  const showContextControls = popup && connected && timeline.length > 0 && !conversationLoading && !hideTranscript

  return (
    <div ref={sessionRef} data-agent-session data-agent-view={view} tabIndex={-1} className={`relative flex h-full min-h-0 w-full flex-col outline-none [container-type:size] ${popup ? '' : 'overflow-hidden'} ${view === 'chat' && !popup ? 'bg-surface-deep' : ''}`}>
      {harnessSlot && createPortal(harnessButtons, harnessSlot)}
      {/* The hidden conversation keeps its layout, so the composer measures the same room in both views. */}
      <div className={`relative flex min-h-0 flex-1 flex-col ${view === 'chat' ? '' : 'invisible'}`}>
      <div data-agent-chat-card={popup ? '' : undefined} className={`flex min-h-0 flex-1 flex-col ${popup ? 'mew-overlay-surface overflow-hidden rounded-none bg-transparent' : ''}`}>
      {/* 대화창 맨 위의 세션 도구 바. 팝업 모드에서는 상단바와 X 버튼을 없앤다. */}
      {!popup && <div ref={infoOverlayRef} data-agent-toolbar className="relative z-20 h-8 shrink-0 border-b border-edge bg-surface">
        <div data-agent-toolbar-row className="flex h-full w-full items-center justify-between px-3">
        <div data-agent-toolbar-left className="flex min-w-0 flex-1 items-center gap-1">
        {heading}
        {!conversationLoading && ((!connected && !connectionFailed && !!resumeSessionIdRef.current && !newConversationPending) || cli.recovering) && <div data-agent-recovering className="pointer-events-none flex items-center text-ink-secondary">
          <AgentReplyPending label={t('common.loading')} active={visible} />
        </div>}
        </div>
        <div data-agent-toolbar-right inert={!connected} className="flex shrink-0 items-center gap-1">
          <HoverTipLayer className="flex items-center">
            {!historyPreview && contextUsed != null && (
              <ContextCount used={contextUsed} size={contextSize} />
            )}
          </HoverTipLayer>
          <button
            type="button"
            onClick={() => send({ type: 'clear_session' })}
            disabled={!connected || clearFeedback === 'clearing'}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink disabled:opacity-40"
            aria-label={uiText("대화 비우기")}
            title={uiText("대화 비우기 (/clear)")}
          >
            <ClearGlyph />
          </button>
          {harnessSlot === undefined && harnessButtons}
          {harnessSlot === undefined && onOpenGuidanceFile && <AgentGuidanceButton workspacePath={notificationWorkspace} onOpenFile={onOpenGuidanceFile} />}
        </div>
        {onDismiss && <PanelCloseButton onClick={onDismiss} aria-label={uiText("대화창 닫기")} className="ml-1 -mr-2" />}
        </div>

        {showInfo && (
          <div inert={!connected} className="absolute right-3 top-full mt-1 max-h-[60dvh] w-[min(23rem,calc(100%-1.5rem))] space-y-1 overflow-y-auto overscroll-contain rounded-lg border border-edge-bright bg-surface p-3 text-xs shadow-xl">
          <InfoRow label={uiText("세션 ID")} value={meta ? meta.sessionId.slice(0, 8) : '—'} title={meta?.sessionId} />
          <InfoRow
            label={uiText("시작")}
            value={meta ? `${formatTime(meta.startedAt)} · ${formatElapsed(meta.startedAt, now)}` : '—'}
          />
          {status && <InfoRow label={uiText("상태")} value={status} />}
          <InfoRow label={uiText("모델")} value={currentModel ?? models?.currentModelId ?? '—'} />
          <InfoRow
            label={uiText("권한 모드")}
            value={modes ? (MODE_LABEL[modes.currentModeId] ?? modes.currentModeId) : '—'}
          />
          <InfoRow label={uiText("추론 정도")} value={thinking?.options.find((option) => option.id === thinking.currentValue)?.name ?? thinking?.currentValue ?? '—'} />
          <InfoRow label="MCP" value={meta?.mcpServers?.length ? meta.mcpServers.join(', ') : '—'} title={meta?.mcpServers?.join(', ')} />
          <InfoRow label={uiText("대화 턴")} value={meta ? uiText("{p0}턴", { p0: nf.format(meta.turns) }) : '—'} />
          {usage ? (
            <>
              {/* 줄인 값이 화면에 나가고, 정확한 자릿수는 title로 남긴다 */}
              <InfoRow label={uiText("컨텍스트")} value={uiText("{p0} 토큰", { p0: tf.format(usage.context) })} title={uiText("{p0} 토큰", { p0: nf.format(usage.context) })} />
              <InfoRow
                label={uiText("입력 / 출력")}
                value={`${tf.format(usage.input)} / ${tf.format(usage.output)}`}
                title={`${nf.format(usage.input)} / ${nf.format(usage.output)}`}
              />
              <InfoRow
                label={uiText("캐시 (쓰기/읽기)")}
                value={`${tf.format(usage.cacheWrite)} / ${tf.format(usage.cacheRead)}`}
                title={`${nf.format(usage.cacheWrite)} / ${nf.format(usage.cacheRead)}`}
              />
              <InfoRow label={uiText("전체 토큰")} value={uiText("{p0} 토큰", { p0: tf.format(totalTokens) })} title={uiText("{p0} 토큰", { p0: nf.format(totalTokens) })} />
              {/* 구독제(Claude Code)로 돌면 실제로 나가는 돈이 아니다 — 같은 토큰의 API 정가 환산값이다 */}
              <InfoRow
                label={uiText("API 환산 비용")}
                // 서버가 아직 안 올라왔으면 cost 자체가 없다 — 없는 값에 toFixed를 걸어 패널이 죽지 않게 한다
                value={typeof usage.cost === 'number' ? formatUsd(usage.cost) : uiText("값 없는 모델")}
                title={uiText("API 요금 기준 추정치 · 실제 청구액 아님")}
              />
            </>
          ) : (
            <InfoRow label={uiText("토큰")} value={uiText("기록 없음")} />
          )}
          {!auth && Object.hasOwn(SUBSCRIPTION_URLS, runtime) && <AgentAccountCard key={runtime} runtime={runtime} issue={currentAccessIssue} queued={!!meta?.queued.length} embedded />}
          </div>
        )}
      </div>}

      {auth ? (
        <AgentAuthPanel
          glyph={<currentRuntime.Glyph />}
          runtime={currentRuntime.label}
          state={auth}
          urlRequest={authUrl}
          onAuthenticate={(methodId, secret) => send({ type: 'authenticate', methodId, ...(secret ? { secret } : {}) })}
          onOpenUrl={request => send({ type: 'auth_url_response', id: request.id, action: 'accept' })}
          onCancelUrl={id => send({ type: 'auth_url_response', id, action: 'cancel' })}
          onBackToPicker={() => {
            if (authActionPendingRef.current) return
            if (!authTerminal) { onBackToPicker(); return }
            void changeAuthJob(async () => {
              await cancelAuthJob()
              onBackToPicker()
            })
          }}
          browserJob={authTerminal?.surface === 'browser' ? authTerminal : null}
          authActionPending={authActionPending}
          authActionFeedback={authActionFeedback}
          onCancelBrowserLogin={() => void changeAuthJob(cancelAuthJob)}

          onSubmitBrowserLoginInput={(input) => {
            if (!authTerminal) return Promise.reject(new Error(uiText("진행 중인 로그인 작업이 없습니다")))
            return submitAgentAuthBrowserInput(runtime, tabId, authTerminal.methodId, input).then(() => undefined)
          }}
          onOpenTerminal={methodId => startAuthJob(methodId, 'terminal')}
          onStartBrowserLogin={methodId => startAuthJob(methodId, 'browser')}
        />
      ) : (
        <>
      <div data-agent-conversation data-agent-history-preview={historyPreview ? '' : undefined} aria-busy={conversationLoading || !!historyPreview} className="relative isolate flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} tabIndex={0} onKeyDown={navigateQuestion} onScroll={handleScroll}
        onPointerDownCapture={event => { event.currentTarget.dataset.pointerFocus = '' }}
        onKeyDownCapture={event => { delete event.currentTarget.dataset.pointerFocus }}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) delete event.currentTarget.dataset.pointerFocus
        }}
        onClick={event => {
          if (!(event.target instanceof Element)) return
          const selection = event.currentTarget.ownerDocument.defaultView?.getSelection()
          if (popup && onDismiss && event.detail > 0 && event.currentTarget.contains(event.target)
            && (event.target === event.currentTarget || event.target.hasAttribute('data-agent-empty-state'))
            && (!selection || selection.isCollapsed)) {
            if (isPointInScrollbar(event.currentTarget, event.clientX, event.clientY)) return
            onDismiss()
            return
          }
          if (event.detail > 0 && !event.target.closest('a, input, textarea, select, [contenteditable]:not([contenteditable="false"])')) event.currentTarget.focus({ preventScroll: true })
        }}
        inert={conversationLoading} style={{ visibility: conversationLoading || hideTranscript ? 'hidden' : undefined }} className={`group/conversation min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pb-(--agent-conversation-bottom) text-sm outline-none focus-visible:not-data-[pointer-focus]:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink pt-3 ${popup && connected && timeline.length > 0 ? '[--agent-conversation-bottom:40px]' : '[--agent-conversation-bottom:12px]'}`}
        data-popup={popup ? '' : undefined}>
        {!conversationLoading && (hideTranscript || timeline.length === 0) && startupPrompts.length === 0 && (
          !historyPreview && !targetView && showAntigravityInstructionPrompt ? (
            <div className="flex min-h-full items-center justify-center text-center text-ink-muted">
              <AntigravityInstructionPrompt key={replyScope} onChoose={(disable, remember) => {
                chooseAntigravityInstructions(disable, remember)
                scrollRef.current?.focus({ preventScroll: true })
              }} />
            </div>
          ) : !historyPreview && !targetView && !auth && onResumeSession && onRefreshClaims ? (
            <AgentEmptyHistory
              actionsDisabled={hideTranscript || busy}
              cwd={cwd}
              active={visible && view === 'chat'}
              takenIds={takenIds}
              refreshClaims={onRefreshClaims}
              onPick={(session) => {
                if (takenIds.includes(session.sessionId)) return
                const targetRuntime = session.runtime ?? runtime
                if (targetRuntime === runtime && connected && (meta?.canLoad === true || (!meta && !auth))) {
                  previewTargetRef.current = session.sessionId
                  setHistoryPreview(null)
                  setLoadingSession(session.sessionId)
                  if (send({ type: 'load_session', sessionId: session.sessionId })) {
                    onResumeSession(session, true)
                    return
                  }
                  previewTargetRef.current = null
                  setLoadingSession(null)
                }
                onResumeSession(session, false)
              }}
              popup={popup}
            />
          ) : (
            <div
              data-agent-empty-state=""
              className="flex min-h-full items-center justify-center text-center text-ink-muted"
            >
              {t('agent.emptyConversation')}
            </div>
          )
        )}
        {timeline.map(item => item.kind === 'user' && landingRepairBranch(item.text) !== null ? null : item.kind === 'command'
          ? <AgentCommandBubble key={item.key} command={item.command} onOpen={() => setCommandPopupId(item.command.id)} />
          : (() => {
            const bubbleId = agentBubbleId(item)
            const reply = bubbleId && !historyPreview && !loadingSession && !editingQueued && !cliMode
              ? () => {
                const reference = agentReplyReference(item, meta?.sessionId)
                if (reference) {
                  setReplyTarget({ scope: replyScope, reply: reference })
                  agentInputRef.current?.focus()
                }
              }
              : undefined
            const highlighted = highlightedMessageKey === item.key
            return <div key={item.key}
              id={bubbleId ? `${messageAnchorPrefix}-${bubbleId}` : undefined}
              data-agent-message-id={bubbleId} data-agent-item-key={bubbleId ? item.key : undefined}
              data-agent-message-kind={bubbleId ? item.kind : undefined} tabIndex={highlighted ? -1 : undefined}
              data-agent-message-highlighted={highlighted ? '' : undefined}
              className={highlighted ? 'rounded-lg ring-2 ring-accent' : undefined}
            ><AgentConversationItem item={item} expanded={expanded} showSettings={settingsChanges.get(item.key)} repairBranch={repairTurns.get(item.key)} runtime={runtime}
            workError={workErrors[item.key]} onLoadWork={loadWorkDetails}
            project={project} workspacePath={fileWorkspace || cwd} readOnly={!!historyPreview || !!targetView} loadingActive={visible} busy={item.key === pendingReplyKey ? null : !historyPreview && !targetView && item.kind === 'turn' && !item.done ? meta?.activeTask === 'cli' ? false : meta?.busy ?? null : false}
            now={item.kind === 'turn' && !item.done ? now : 0} toggle={toggle} send={send} onOpenFile={onOpenFile} onOpenProject={onOpenProject} onOpenError={setErrorDetail}
            onRunCommand={allowTerminal ? runCodeCommand : undefined} codeRunDisabled={codeRunDisabled || (item.kind === 'turn' && !item.done && !targetView)} onReply={reply} onJumpToReply={jumpToMessage} /></div>
          })())}
      </div>
      {!conversationLoading && !hideTranscript && timeline.length > 0 && (
        <HoverTipLayer className={`pointer-events-none absolute bottom-2 z-30 ${popup ? 'inset-x-0 flex justify-center px-2' : 'right-2'}`}>
          <button
            type="button"
            data-agent-scroll-to-bottom
            onClick={scrollToLatest}
            inert={!showLatestMessageButton}
            aria-hidden={!showLatestMessageButton}
            tabIndex={showLatestMessageButton ? 0 : -1}
            className={`mew-overlay-surface flex size-8 items-center justify-center rounded-full border border-edge-bright bg-surface-raised text-ink-bright shadow-lg transition-opacity duration-150 ease-out motion-reduce:transition-none hover:border-ink-secondary focus-visible:outline-2 focus-visible:outline-accent ${showLatestMessageButton ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'}`}
            aria-label={latestMessageLabel}
            data-tip={latestMessageLabel}
          >
            <CaretGlyph dir="down" />
          </button>
        </HoverTipLayer>
      )}
      {messageJumpNotice && <PanelNotice tone={messageJumpNotice === 'loading' ? 'status' : 'error'}>
        {messageJumpNotice === 'loading' ? uiText("답장 원문을 불러오는 중…") : uiText("답장 원문을 찾을 수 없습니다.")}
      </PanelNotice>}

      {conversationLoading && <div data-agent-loading className="absolute inset-0 overflow-hidden">
        <AgentLoadingBubbles label={t('common.loading')} active={visible} />
      </div>}
      {clearFeedback && <div className={`pointer-events-none absolute inset-x-0 flex justify-center px-3 ${hideTranscript || timeline.length === 0 ? 'bottom-2' : 'top-2'}`} data-agent-clear-feedback={clearFeedback}>
        <div role="status" className="flex max-w-full items-center gap-2 rounded bg-surface-raised px-3 py-2 text-xs text-ink shadow-md">
          <span aria-hidden="true" className={clearFeedback === 'clearing' && visible ? 'motion-safe:animate-pulse' : ''}><ClearGlyph /></span>
          {clearFeedback === 'clearing' ? uiText("대화 비우는 중…") : clearFeedback === 'queued' ? uiText("/clear를 대기열에 추가했습니다") : uiText("대화를 비웠습니다")}
        </div>
      </div>}
      {cli.error && <PanelNotice><HoverTipLayer className="flex items-center gap-2">{cli.error}{cli.readFailed && <button type="button" onClick={cli.retryRefresh} aria-label={uiText("다시 시도")} data-tip={uiText("다시 시도")} className="rounded p-1 text-ink-secondary hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-ink"><RefreshDouble width={16} height={16} aria-hidden="true" /></button>}</HoverTipLayer></PanelNotice>}
      </div>

      {uploadDialog}
      {mediaPrep && (
        <AgentMediaPrepDialog
          files={mediaPrep.files}
          onConfirm={(preparedFiles) => {
            const { resolve } = mediaPrep
            setMediaPrep(null)
            resolve(preparedFiles)
          }}
          onCancel={() => {
            const { resolve } = mediaPrep
            setMediaPrep(null)
            resolve([])
            requestAnimationFrame(() => agentInputRef.current?.focus())
          }}
        />
      )}
      {confirmNewConversation && <ConfirmDialog
        message={uiText("백그라운드 작업 {p0}개가 실행 중입니다. 새 대화를 시작할까요?", { p0: backgroundTasks.length })}
        detail={uiText("새 대화를 시작하면 이 세션의 백그라운드 작업이 종료됩니다.")}
        confirmLabel={uiText("새 대화")} danger
        onCancel={() => setConfirmNewConversation(false)}
        onConfirm={() => { setConfirmNewConversation(false); clearSession() }}
      />}
      {errorDetail && visible && dockBodyVisible && workspaceView?.active !== false && <AgentErrorDialog title={errorDetail.title} detail={errorDetail.detail} onClose={() => setErrorDetail(null)} />}
      {commandPopup && <AgentCommandPopup key={commandPopup.id} command={commandPopup} onClose={() => setCommandPopupId(null)} onCancel={() => send({ type: 'cancel' })} onChanged={() => { void cli.refresh().catch(() => {}) }} />}

      {!historyPreview && connected && meta?.capacityRetry && <AgentCapacityRetryNotice state={meta.capacityRetry} now={now} onCancel={() => send({ type: 'cancel' })} />}
      <AgentBackgroundTasks tasks={backgroundTasks} now={now} busy={Boolean(meta?.busy)} />
      {slotWait && needsSlot && <div role="status" data-slot-wait={slotWait.stopped ? 'stopped' : 'waiting'} className="flex flex-wrap items-center gap-x-2 px-3 py-1 text-xs text-ink-secondary">
        <span>{slotWait.notice}</span>
        {slotWait.stopped && <>
          <button type="button" onClick={() => { setSlotWait(null); setSlotAttempt(count => count + 1) }} className="rounded px-1 text-accent hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent">{uiText('다시 시도')}</button>
          {worktree?.reservedOnSend && !worktree.automatic && <button type="button" onClick={() => void worktree.onToggle()} className="rounded px-1 text-accent hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent">{uiText('기본 폴더에서 보내기')}</button>}
        </>}
      </div>}
      <AgentStartupQueueView entries={startupPrompts} runtime={runtime} onCancel={cancelStartupPrompt} />
      {(queued.length > 0 || visibleScheduled.length > 0) && (
        <div data-agent-queue className="agent-tray max-h-[109px] space-y-1 overflow-y-auto overscroll-contain px-2 py-1.5">
          {queued.map((text, index) => {
            const kind = queueMeta?.queuedKinds?.[index] ?? (text === '/clear' ? 'clear' : 'prompt')
            const isClearBoundary = kind === 'clear'
            const isCliCommand = kind === 'cli'
            const drag = queueDrag.drag
            const lifted = drag !== null && drag.slot === index
            const editing = editingQueued?.index === index ? editingQueued : null
            const expanded = expandedQueued?.index === index && expandedQueued.text === text
            const queuedFiles = queueMeta?.queuedAttachments?.[index] ?? []
            const queuedSettings = editing?.settings ?? queueMeta?.queuedSettings?.[index]
            const queuedReply = queueMeta?.queuedReplies?.[index]
            const scheduledSlot = kind === 'scheduled' ? queueMeta?.queuedScheduled?.[index] ?? null : null
            const scheduledJob = scheduledSlot ? scheduled.find(job => job.id === scheduledSlot.id) : undefined
            return (
              <div
                key={`${index}-${text}`}
                ref={queueDrag.registerCell(index)}
                className="relative"
                data-queue-slot={index}
              >
                {lifted && <div
                  data-queue-drop-placeholder
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-30 rounded-lg border border-dashed border-accent transition-transform duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                  style={{ transform: `translateY(${queueDrag.getReorderOffset(index)}px)` }}
                />}
                <div
                  data-queue-row={index}
                  data-queue-dragging={lifted ? '' : undefined}
                  style={{ transform: lifted ? `translate(${drag.dx}px, ${drag.dy}px)` : `translateY(${queueDrag.getReorderOffset(index)}px)` }}
                  className={`flex items-center gap-2 select-none ${editing ? 'rounded-lg bg-accent/10' : ''} ${lifted
                    ? 'relative z-20 rounded-lg bg-surface-raised shadow-md pointer-events-none'
                    : drag ? 'relative z-10 transition-transform duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none' : ''}`}
                >
                  <button
                    type="button"
                    {...queueDrag.getTileProps(index)}
                    disabled={!connected || !meta || queued.length < 2 || editingQueued !== null}
                    onClick={() => { queueDrag.consumeClick() }}
                    onKeyDown={(event) => {
                      const target = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 : null
                      if (target === null) return
                      event.preventDefault()
                      if (target >= 0 && target < queued.length) send({ type: 'move_queued', from: index, to: target })
                    }}
                    className="flex h-6 w-5 shrink-0 touch-none items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-ink/10 hover:text-ink enabled:cursor-grab active:cursor-grabbing disabled:opacity-40"
                    aria-label={uiText("드래그해서 순서 변경")}
                    title={uiText("드래그해서 순서 변경")}
                  >
                    <svg width="12" height="14" viewBox="0 0 12 14" fill="currentColor" aria-hidden="true">
                      <circle cx="4" cy="3" r="1" /><circle cx="8" cy="3" r="1" />
                      <circle cx="4" cy="7" r="1" /><circle cx="8" cy="7" r="1" />
                      <circle cx="4" cy="11" r="1" /><circle cx="8" cy="11" r="1" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExpandedQueued(expanded ? null : { index, text })
                    }}
                    aria-expanded={expanded}
                    title={isClearBoundary ? uiText("새 대화 시작 지점") : isCliCommand ? uiText("대기 중인 CLI 명령") : scheduledSlot && !expanded ? uiText("예약된 메시지") : expanded ? uiText("접기") : uiText("펼치기")}
                    className={`flex min-w-0 flex-1 gap-1 text-left text-ink-secondary disabled:cursor-default ${expanded ? 'flex-col items-stretch' : 'items-center'} ${isCliCommand ? 'font-mono' : ''}`}
                  >
                    <span className={expanded ? 'min-w-0 whitespace-pre-wrap break-words text-left leading-4 select-text' : 'min-w-0 truncate'}>{isCliCommand ? `$ ${text}` : <AgentMessageTags text={queuedPromptText(text.trim(), queuedFiles)} />}</span>
                    {expanded && kind === 'prompt' && <AgentQueueSettings settings={queuedSettings} runtime={runtime} />}
                  </button>
                  {scheduledSlot && <button
                    type="button"
                    onClick={() => { if (scheduledJob) { setRescheduling(scheduledJob); setScheduleOpen(true) } }}
                    disabled={!scheduledJob}
                    className="shrink-0 text-ink-muted hover:text-ink hover:underline disabled:no-underline"
                    aria-label={uiText("예약 시간 수정")}
                    title={uiText("예약 시간 수정")}
                  ><time dateTime={scheduledSlot.at}>{formatTime(scheduledSlot.at)}</time></button>}
                  {!editing && !isClearBoundary && !isCliCommand && <button
                    type="button"
                    onPointerDown={keepFocusOnPress}
                    onClick={() => {
                      if (!scheduledSlot) startQueuedEdit(index, text)
                      else if (scheduledJob) setEditingScheduled({ id: scheduledJob.id, text: scheduledJob.text, original: scheduledJob.text })
                    }}
                    disabled={!connected || !meta || editingQueued !== null || (!!scheduledSlot && (!scheduledJob || editingScheduled !== null))}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-ink/10 hover:text-ink disabled:opacity-40"
                    aria-label={uiText("편집")}
                    title={uiText("편집")}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m16 3 5 5-12 12-6 1 1-6L16 3Z" /><path d="m14 5 5 5" />
                    </svg>
                  </button>}
                  {editing ? <button
                    type="button"
                    onPointerDown={keepFocusOnPress}
                    onClick={() => cancelQueuedEdit(editing)}
                    className="h-6 shrink-0 rounded-lg px-2 text-ink-secondary transition-colors hover:bg-ink/10 hover:text-ink"
                  >
                    {uiText("취소")}
                  </button> : <button
                    type="button"
                    onClick={() => {
                      send({ type: 'unqueue', index })
                      // The host also cancels the schedule behind a scheduled slot.
                      if (scheduledSlot) removeScheduled(scheduledSlot.id)
                    }}
                    disabled={!connected || !meta || editingQueued !== null}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-ink/10 hover:text-ink disabled:opacity-40"
                    aria-label={uiText("대기 메시지 취소")}
                  >
                    <XGlyph small />
                  </button>}
                </div>
                {queuedReply && <AgentReplyLink reply={queuedReply} onJump={jumpToMessage} />}
              </div>
            )
          })}
          {visibleScheduled.length > 0 && (
            <div className={queued.length > 0 ? 'border-t border-edge/60 pt-1.5' : ''} aria-label={uiText("예약된 메시지")}>
              {visibleScheduled.map((job) => {
                const editing = editingScheduled?.id === job.id ? editingScheduled : null
                return <div key={job.id} className="min-w-0">
                  {job.reply && <AgentReplyLink reply={job.reply}
                    onJump={!job.reply.sessionId || job.reply.sessionId === meta?.sessionId ? jumpToMessage : undefined} />}
                  <div className="flex items-center gap-2 py-0.5">
                  {editing ? (
                    <>
                      <ResizableQueueTextarea
                        active={active}
                        label={uiText("예약 메시지 수정칸")}
                        onOpenFile={onOpenFile}
                        onOpenProject={onOpenProject}
                        options={fileMentionOptions}
                        searchFiles={fileSearch}
                        triggers={mentionTriggers}
                        onTriggerChange={setMentionTrigger}
                        value={editing.text}
                        onChange={(text) => setEditingScheduled({ ...editing, text })}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.preventDefault()
                            setEditingScheduled(null)
                            return
                          }
                          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
                            event.preventDefault()
                            commitScheduledEdit(editing)
                          }
                        }}
                      />
                      <div className="flex shrink-0 flex-col gap-1">
                        <button type="button" onPointerDown={keepFocusOnPress} onClick={() => commitScheduledEdit(editing)} disabled={!editing.text.trim()} className="rounded bg-accent px-2 py-1 text-xs font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-40">{uiText("완료")}</button>
                        <button type="button" onPointerDown={keepFocusOnPress} onClick={() => setEditingScheduled(null)} className="rounded border border-edge-strong px-2 py-1 text-xs text-ink-secondary hover:bg-surface-hover hover:text-ink">{uiText("취소")}</button>
                      </div>
                    </>
                  ) : <>
                    <button
                      type="button"
                      onClick={() => setEditingScheduled({ id: job.id, text: job.text, original: job.text })}
                      disabled={editingScheduled !== null}
                      title={uiText("눌러서 수정")}
                      className="min-w-0 flex-1 truncate text-left text-ink-secondary disabled:cursor-default"
                    ><AgentMessageTags text={job.text} /></button>
                    <button
                      type="button"
                      onClick={() => { setRescheduling(job); setScheduleOpen(true) }}
                      className="shrink-0 text-ink-muted hover:text-ink hover:underline"
                      aria-label={uiText("예약 시간 수정")}
                      title={uiText("예약 시간 수정")}
                    ><time dateTime={job.at}>{formatTime(job.at)}</time></button>
                  </>}
                  {!editing && <button
                    type="button"
                    onClick={() => { void cancelScheduled(job.id) }}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-ink/10 hover:text-ink"
                    aria-label={uiText("예약 메시지 취소")}
                    title={uiText("예약 메시지 취소")}
                  >
                    <XGlyph small />
                  </button>}
                  </div>
                </div>
              })}
            </div>
          )}
        </div>
      )}

        </>
      )}
      </div>
      </div>

      {!auth && (<>
      {/* 키보드를 쥐어도 되는 유일한 자리 — 전송 버튼을 눌러도 이어 쓰도록 포커스를 뺏지 않는다 */}
      <div
        ref={composerRef}
        className={`relative flex shrink-0 flex-col gap-0.5 ${popup ? 'pt-2' : `border-t p-2 ${view === 'chat' ? 'border-edge' : 'pointer-events-auto border-transparent'}`}`}
        style={{ minHeight: `${visibleInputHeight}px`, maxHeight: `${inputHeight ? visibleInputHeight : maxInputHeight}px`, marginBottom: `${viewportMetrics.bottomInset}px` }}
        data-agent-composer
        data-editing-queue={editingQueued ? '' : undefined}
        data-keep-keyboard
        onKeyDown={(event) => {
          if (editingQueued && event.key === 'Escape' && !event.defaultPrevented && !previewAttachment && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            cancelQueuedEdit(editingQueued)
          }
        }}
        onKeyDownCapture={(event) => {
          if (event.target === agentInputRef.current?.element && event.code === 'KeyD' && event.altKey
            && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            if (!event.repeat) openDrawing()
            return
          }
          if (event.target !== agentInputRef.current?.element || event.code !== 'KeyM' || !event.ctrlKey || !event.altKey
            || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          event.stopPropagation()
          if (!event.repeat) toggleCliMode()
        }}
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1">
          <AgentComposerToggles
            containerRef={composerTogglesRef}
            worktree={{
              ...(worktree ?? { active: false, supported: false, onToggle: () => false }),
              disabled: (worktree?.disabled ?? false) || !!busy || !!editingQueued || needsSlot || composerCliMode,
            }}
            execution={editingQueued ? (editingQueued.settings.execution ?? DEFAULT_AGENT_EXECUTION_OPTIONS) : execution}
            onExecutionChange={(next: AgentExecutionOptions) => {
              if (editingQueued) setEditingQueued(current => current ? { ...current, settings: { ...current.settings, execution: next } } : current)
              else setExecution(next)
            }}
            disabled={composerCliMode}
            floating={view === 'composer'}
          >
            {showContextControls && (
              <div data-agent-context-controls className="contents text-xs tabular-nums text-ink-muted">
                <div className="col-start-2 flex items-center gap-1">
                  {!historyPreview && contextUsed != null && (
                    <HoverTipLayer className="flex items-center">
                      <ContextCount used={contextUsed} size={contextSize} />
                    </HoverTipLayer>
                  )}
                  <button
                    data-agent-context-clear
                    type="button"
                    onClick={() => send({ type: 'clear_session' })}
                    disabled={!connected || clearFeedback === 'clearing'}
                    className="flex h-6 w-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-surface-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
                    aria-label={uiText("대화 비우기")}
                    title={uiText("대화 비우기 (/clear)")}
                  >
                    <ClearGlyph />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => send({ type: 'clear_session' })}
                  disabled={!connected || clearFeedback === 'clearing'}
                  className="col-start-3 flex h-6 w-7 shrink-0 justify-self-end items-center justify-center rounded-md transition-colors hover:bg-surface-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
                  aria-label={uiText("대화 비우기")}
                  title={uiText("대화 비우기 (/clear)")}
                >
                  <XGlyph />
                </button>
              </div>
            )}
          </AgentComposerToggles>
          {/* Concentric with the send button: its radius plus the 4px (mx-1 mb-1) gap to this edge. */}
          <div data-agent-input data-agent-popup-input={popup ? '' : undefined} data-cli-mode={composerCliMode} className={`relative flex min-h-0 flex-1 flex-col rounded-[calc(var(--composer-send-radius,var(--radius-xl))+var(--spacing))] ${popup || view === 'composer' ? 'mew-overlay-surface bg-surface shadow-[0_0_0_1px_var(--color-edge-bright)]' : 'bg-surface'} ${composerCliMode ? 'ring-1 ring-inset ring-accent/40' : ''}`}>
          {/* 입력 박스 윗변이 손잡이다. 둥근 모서리는 빼고, 투명한 hit area를 위아래로 넓혀 쉽게 잡힌다. */}
          <div
            role="separator"
            aria-label={uiText("입력창 높이 조절")}
            aria-orientation="horizontal"
            aria-valuemin={minInputHeight}
            aria-valuemax={maxInputHeight}
            aria-valuenow={Math.round(visibleInputHeight)}
            tabIndex={0}
            onPointerDown={startInputResize}
            onDoubleClick={() => setInputHeight(0)}
            onKeyDown={resizeInputWithKeyboard}
            className="group absolute inset-x-[calc(var(--composer-send-radius,var(--radius-xl))+var(--spacing))] -top-1 z-20 h-2.5 cursor-row-resize touch-none outline-none"
            title={uiText("끌어서 입력창 높이 조절")}
          >
            <span className="pointer-events-none absolute inset-x-0 top-[3px] h-0.5 rounded-full bg-transparent group-hover:bg-accent group-focus-visible:bg-accent" />
          </div>
          <AgentReplyPreview ref={composerReplyRef} target={showReplyPreview ? replyTarget : null}
            onJump={(...target) => { if (view === 'composer') onShowChat(); jumpToMessage(...target) }}
            onDismiss={() => {
              setReplyTarget(null)
              if (!usesTouchKeyboard()) focusComposerInput()
            }} />
          {/* Reserve the top padding, two lines, and the scroll mask inset above the controls. */}
          <div ref={composerEditorRef} data-agent-composer-editor className="relative flex min-h-[62px] flex-1 [--agent-composer-bottom-inset:12px]">
          <MentionTextarea
            key={editingQueued ? `queue:${editingQueued.index}` : 'draft'}
            mentionsEnabled={mentionsEnabled}
            autoFocus={focusRequest > 0 && !editingQueued}
            imageCapable
            onOpenFile={composerCliMode ? undefined : onOpenFile}
            onOpenProject={composerCliMode ? undefined : onOpenProject}
            value={composerDraft}
            resolvePendingToken={token => pendingAttachmentResults.current.get(token)}
            attachmentForToken={composerCliMode ? undefined : token => {
              if (token.startsWith('[[mew-upload:')) return { name: uiText('첨부 중…'), mimeType: '', pending: true, progress: attachmentProgress[token] ?? 0 }
              const ref = uploadedAttachmentTokens(token)[0]!
              const file = (editingQueued?.attachments ?? attachments).find(file => file.project === ref.project && file.relPath === ref.path)
                ?? { project: ref.project, relPath: ref.path, mimeType: '', extension: attachmentExtension(ref.path), isImage: attachmentKind('', ref.path) === 'image' }
              const mediaKind = previewableMediaKind(file)
              return { name: file.relPath.split('/').pop() ?? file.relPath, mimeType: file.mimeType,
                preview: mediaKind ? (occurrence) => setPreviewAttachment({ ...file, occurrence }) : undefined,
                href: mediaKind ? undefined : attachmentFileUrl(file, { agentAttachmentUrl, rawUrl }) }
            }}
            onChange={(next) => {
              if (editingQueued) {
                setEditingQueued(current => current ? { ...current, text: next } : current)
                return
              }
              historyIndexRef.current = null
              historyDraftRef.current = ''
              if (!cliModeDisabled && (!replyTarget || cliMode) && next.startsWith('! ') && !draft.startsWith('! ')) {
                const caret = agentInputRef.current?.selectionStart ?? 2
                // CodeMirror may report document and selection updates before React renders.
                // Set the target mode so duplicate notifications cannot toggle it back.
                setCliMode(!cliMode)
                setScheduleOpen(false)
                setRescheduling(null)
                setDraft(next.slice(2))
                requestAnimationFrame(() => agentInputRef.current?.setSelectionRange(Math.max(0, caret - 2), Math.max(0, caret - 2)))
                return
              }
              setDraft(next)
            }}
            options={composerCliMode ? [] : fileMentionOptions}
            searchFiles={composerCliMode ? undefined : fileSearch}
            onTriggerChange={composerCliMode ? undefined : setMentionTrigger}
            maxResults={Infinity}
            triggers={composerCliMode ? [] : mentionTriggers}
            onSubmit={submit}
            rows={2}
            placeholder={t('common.textInput')}
            className={`block min-h-0 w-full flex-1 resize-none rounded bg-transparent pt-1 pr-0.5 pl-3.5 text-sm text-ink outline-none placeholder:text-ink-muted ${composerCliMode ? 'font-mono' : ''}`}
            style={{ height: '100%' }}
            submitHint={editingQueued ? uiText("대기 메시지 수정칸") : composerCliMode ? uiText("Ctrl+Enter로 명령 실행") : uiText("Ctrl+Enter로 전송")}
            submitShortcut="mod-enter"
            onFilesDropped={composerCliMode ? undefined : (files) => { void attachFiles(files, editingQueued ? 'queue' : 'composer') }}
            onFilesPasted={composerCliMode ? undefined : (files) => { void attachFiles(files, editingQueued ? 'queue' : 'composer') }}
            inputRef={agentInputRef}
            onHistoryNavigate={editingQueued ? undefined : navigateAgentHistory}
          />
          </div>
          <div ref={composerActionsRef} data-agent-composer-actions className="mx-1 mb-1 flex shrink-0 flex-wrap items-end justify-end gap-1">
          {!composerCliMode && <div data-composer-settings className="pointer-events-auto flex min-h-8 min-w-0 flex-1 basis-36 items-center gap-1">
            <AgentComposerAddMenu disabled={composerCliMode || composerAttaching} onDraw={openDrawing} onAttach={() => {
              attachmentPickerContext.current = { target: editingQueued ? 'queue' : 'composer', version: queuedEditVersionRef.current, projectRoot: fileWorkspace }
              attachmentInputRef.current?.click()
            }} />
            <ComposerRuntimeButton runtime={pendingChoice?.runtime ?? runtime} connectedRuntime={runtime} account={cacheAccount} visible={visible}
              model={displayedModels.find(option => option.id === displayedModelId)?.label}
              disabled={!!editingQueued || composerCliMode}
              onSelect={chooseRuntime} onReturnToInput={focusComposerInput} onSubmit={submit} />
            <HeaderSelect className="composer-model-select max-w-max flex-1" value={displayedModelId} options={displayedModels} title={uiText("모델")} searchable
              disabled={!pendingChoice && (!selectableModels || selectableModels.availableModels.length < 2)}
              onReturnToInput={focusComposerInput} onSubmit={submit}
              onPick={(modelId) => {
                if (pendingChoice) return pickPending(pendingCatalog.withModel(modelId))
                if (editingQueued) return editQueueModel(modelId)
                const next = selectModel(modelId)
                send({ type: 'set_model', modelId: next })
                rememberDefault({ modelId: next })
              }} />
            {harnessSlot === undefined && <AgentQuotaBattery runtime={pendingChoice?.runtime ?? runtime} account={cacheAccount}
              model={displayedModels.find(option => option.id === displayedModelId)?.label}
              enabled={visible && connected && !auth} />}
            {pendingChoice ? <>
              <HeaderSelect condensed className="min-w-[22px] shrink-0" title={uiText("사고")} disabled={pendingCatalog.efforts.length === 0}
                value={pendingEffort}
                options={[...unresolvedOption(pendingEffort, pendingLoading), ...pendingCatalog.efforts.map(option => ({ id: option.id, label: option.name }))]}
                onPick={(value) => pickPending(pendingCatalog.withEffort(value))} onReturnToInput={focusComposerInput} onSubmit={submit} />
              <HeaderSelect title={uiText("권한")} disabled value={pendingMode.id} options={[pendingMode]} onPick={() => undefined} />
            </> : <>
            <HeaderSelect condensed className="min-w-[22px] shrink-0" value={composerThinkingId} options={composerThinkingOptions} onReturnToInput={focusComposerInput} onSubmit={submit} onPick={(value) => {
              if (editingQueued) setEditingQueued(current => current ? { ...current, settings: { ...current.settings, thinkingId: value, ...(runtime === 'antigravity' && !compositeEffort ? { thinkingConfigId: thinking?.configId } : {}), thinking: composerThinkingOptions.find(option => option.id === value)?.label ?? value, ...(compositeEffort ? { modelId: modelVariantId(runtime, models?.availableModels ?? [], composerModelId, value) } : {}) } } : current)
              else if (thinking) { selectThinking(value); send({ type: 'set_thinking', configId: thinking.configId, value }); rememberDefault({ thinkingId: value }) }
            }} title={uiText("사고")} disabled={!thinking || composerThinkingOptions.length < 2} />
            {fastConfig && composerFastMode && <button type="button" aria-label={fastLabel} data-tip={fastLabel}
              aria-pressed={composerFastMode !== 'off'}
              className="flex size-6 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised aria-pressed:text-accent"
              onClick={() => {
                const speeds = fastConfig.values
                const value = speeds[(speeds.indexOf(composerFastMode) + 1) % speeds.length]
                if (editingQueued) {
                  setEditingQueued(current => current ? { ...current, settings: { ...current.settings, fastMode: value } } : current)
                } else {
                  selectFastMode(value)
                  send({ type: 'set_thinking', configId: fastConfig.configId, value })
                }
              }}>
              <FastModeIcon mode={composerFastMode} />
            </button>}
            <HeaderSelect value={composerModeId} options={modeOptions} onReturnToInput={focusComposerInput} onSubmit={submit} onPick={(modeId) => {
              if (editingQueued) setEditingQueued(current => current ? { ...current, settings: { ...current.settings, modeId, permission: modeOptions.find(option => option.id === modeId)?.label ?? modeId } } : current)
              else { selectMode(modeId); send({ type: 'set_mode', modeId }); rememberDefault({ modeId }) }
            }} title={uiText("권한")} disabled={!modes || modes.availableModes.length < 2} />
            </>}
          </div>}
          <div data-composer-right className="flex items-stretch justify-end gap-1">
          <input
            ref={attachmentInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? [])
              event.target.value = ''
              const context = attachmentPickerContext.current
              attachmentPickerContext.current = null
              if (!context || context.projectRoot !== fileWorkspace || context.version !== queuedEditVersionRef.current || context.target !== (editingQueued ? 'queue' : 'composer')) return
              void attachFiles(files, context.target)
            }}
          />
            <div data-composer-send-col className="pointer-events-auto flex shrink-0 items-end gap-1">
            {(rescheduling || !editingQueued) && <div data-composer-schedule-slot className="relative flex w-8 shrink-0 justify-end">
              <HoverTipLayer className="flex items-stretch">
                <div data-composer-tip-wrap data-tip={showScheduleForm ? undefined : uiText('예약 메시지')} className="flex min-h-8 items-center">
                  <button
                    type="button"
                    form={scheduleFormId}
                    data-composer-schedule
                    aria-expanded={showScheduleForm}
                    onClick={event => {
                      if (showScheduleForm) event.currentTarget.form?.reset()
                      else setScheduleOpen(true)
                    }}
                    disabled={!showScheduleForm && (composerAttaching || !meta?.sessionId)}
                    className="flex h-6 w-8 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised disabled:opacity-40"
                    aria-label={uiText("예약 메시지")}
                  >
                    <ClockGlyph />
                  </button>
                </div>
              </HoverTipLayer>
              {showScheduleForm && <AgentScheduleInput
                key={rescheduling?.id ?? 'new'}
                id={scheduleFormId}
                onClose={reason => {
                  setScheduleOpen(false)
                  setRescheduling(null)
                  if (reason === 'confirm' || !usesTouchKeyboard() || composerRef.current?.closest('[data-mobile-keyboard]')) {
                    focusComposerInput()
                  }
                }}
                initialAt={rescheduling?.at}
                onConfirm={async (at) => {
                  if (rescheduling) await updateScheduled(rescheduling, rescheduling.text, at)
                  else await schedule(at)
                }}
                disabled={rescheduling ? false : composerAttaching || !draft.trim()}
              />}
            </div>}
            {getAppRuntime().kind !== 'demo' && <AgentDictationButton dictation={dictation} />}
            <HoverTipLayer className="flex items-stretch">
            <div data-composer-tip-wrap data-tip={dictation.recording ? uiText('녹음 중지') : editingQueued ? uiText("저장") : composerCliMode ? uiText("명령 실행 (Ctrl+Enter)") : uiText("전송 (Ctrl+Enter)")} className="flex min-h-8 items-center">
            <button
              type="button"
              data-composer-send
              onClick={submit}
              disabled={dictation.recording ? dictation.state === 'finishing' : (!connected && !(canQueueStartup && !composerCliMode && !editingQueued)) || !!loadingSession || !!historyPreview || composerAttaching || (composerCliMode && (cli.submitting || !meta?.sessionId || !allowTerminal)) || (!composerDraft.trim() && composerAttachments.length === 0)}
              className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-ink-on-accent disabled:opacity-40"
              aria-label={dictation.recording ? uiText('녹음 중지') : editingQueued ? uiText("저장") : composerCliMode ? uiText("명령 실행") : uiText("전송")}
            >
              {dictation.recording ? <Square width={14} height={14} fill="currentColor" aria-hidden="true" />
                : editingQueued ? <SaveGlyph /> : <SendIcon width={17} height={17} aria-hidden="true" />}
            </button>
            </div>
            </HoverTipLayer>
            </div>
          </div>
        </div>
        </div>
        </div>
      </div>
      {previewAttachment && (
        <AgentMediaPreviewDialog
          kind={previewableMediaKind(previewAttachment) ?? 'video'}
          src={attachmentFileUrl(previewAttachment, { agentAttachmentUrl, rawUrl })}
          name={previewAttachment.relPath.split('/').pop() ?? previewAttachment.relPath}
          onEdit={(previewAttachment.isImage || previewableMediaKind(previewAttachment) === 'video') && !composerCliMode && !composerAttaching ? () => {
            setDrawingContext({
              projectRoot: fileWorkspace,
              target: editingQueued ? 'queue' : 'composer',
              queueVersion: queuedEditVersionRef.current,
              initialImage: { src: attachmentFileUrl(previewAttachment, { agentAttachmentUrl, rawUrl }), name: previewAttachment.relPath.split('/').pop() ?? uiText('사진') },
              replace: { attachment: previewAttachment, token: `[[${previewAttachment.project}:${previewAttachment.relPath}]]`, occurrence: previewAttachment.occurrence ?? 0 },
            })
            setPreviewAttachment(null)
          } : undefined}
          onClose={() => setPreviewAttachment(null)}
        />
      )}
      {drawingContext && <AttachmentMediaEditor initialImage={drawingContext.initialImage} projectRoot={drawingContext.projectRoot} onClose={() => { setDrawingContext(null); requestAnimationFrame(() => agentInputRef.current?.focus()) }} onSave={saveDrawingAttachment} />}
        </>
      )}

      {auth && <AgentStartupQueueView entries={startupPrompts} runtime={runtime} onCancel={cancelStartupPrompt} />}
      {authTerminal && authTerminalOpen && (
        <SessionTerminalPopup
          title={authTerminal.label}
          subtitle={uiText("{p0} 로그인", { p0: currentRuntime.label })}
          session={authTerminal.session}
          running
          statusNote={authTerminal.state === 'running'
            ? uiText("로그인 중…")
            : authTerminal.state === 'failed'
              ? uiText("로그인하지 못했습니다. 닫은 뒤 다시 시도하세요.")
              : authTerminal.state === 'interrupted'
                ? uiText("로그인이 중단됐습니다. 닫은 뒤 다시 시도하세요.")
                : uiText("연결 중…")}
          statusTone={authTerminal.state === 'failed' || authTerminal.state === 'interrupted' ? 'danger' : 'muted'}


          onRun={() => runAgentAuthTerminal(runtime, tabId, cwd, authTerminal.methodId)}
          onClose={() => setAuthTerminalOpen(false)}
          onChanged={() => {}}
        />
      )}
      {worktree?.pending && (
        <div
          role="status"
          aria-live="polite"
          data-worktree-loading-overlay
          className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2.5 bg-surface/75 px-4 text-center backdrop-blur-[1px]"
        >
          <span aria-hidden="true" className="agent-work-spinner" />
          <p className="text-sm font-medium text-ink">{worktreePendingLabel(uiLocale, worktree.active && !worktree.reservedOnSend)}</p>
        </div>
      )}
    </div>
  )
}

/** 접기·펼치기와 드롭다운 화살표를 하나로 — dir만 바꿔 돌려 쓴다 */
function CaretGlyph({ dir }: { dir: 'right' | 'down' | 'up' }) {
  useUiLocale()
  const rotate = dir === 'down' ? 'rotate-90' : dir === 'up' ? '-rotate-90' : ''
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 ${rotate}`}>
      <path d="m9 5 7 7-7 7" />
    </svg>
  )
}

function errorTitle(text: string): string {
  const first = text.split(/\r?\n/, 1)[0]?.trim()
  return first || 'Internal Error'
}

function finishImageLoad(event: { target: EventTarget }) {
  if (event.target instanceof HTMLImageElement) event.target.removeAttribute('aria-busy')
}

const AgentMarkdownText = memo(function AgentMarkdownText({ text, workspacePath, onOpenFile, onRunCommand, codeRunDisabled }: {
  workspacePath?: string | null
  text: string; onOpenFile: OpenWorkspaceFile; onRunCommand?: (command: string, destination?: 'terminal') => void; codeRunDisabled: boolean
}) {
  const { resolveAgentFileLink, resourceUrl } = useWorkspaceApi()
  const locale = useUiLocale()
  const codeActions = !onRunCommand ? 'hidden' : codeRunDisabled ? 'disabled' : 'enabled'
  const html = useMemo(() => ({ __html: renderMarkdown(text, locale, codeActions, { workspacePath, resourceUrl }) }), [text, locale, codeActions, workspacePath, resourceUrl])
  return <div
    onLoadCapture={finishImageLoad} onErrorCapture={finishImageLoad}
    className="select-text mew-agent-markdown prose prose-sm max-w-none break-words [overflow-wrap:anywhere] text-ink dark:prose-invert prose-pre:whitespace-pre-wrap prose-pre:break-words prose-pre:[overflow-wrap:anywhere] prose-pre:bg-surface-deep prose-code:text-ink-secondary"
    onClick={event => handleMarkdownClick(event, onOpenFile, resolveAgentFileLink, onRunCommand)} dangerouslySetInnerHTML={html}
  />
})

function fastModeLabel(mode: FastMode) {
  const speed = { off: 'Off', on: 'On', fast: 'Fast', ultrafast: 'Ultra' }[mode]
  return `${uiText("패스트 모드")} · ${speed}`
}

function FastModeIcon({ mode }: { mode: FastMode }) {
  return <Flash width={16} height={16} aria-hidden="true" fill={mode === 'off' ? 'none' : 'currentColor'}
    className={mode === 'off' ? 'text-ink-secondary' : 'text-accent'}
    style={mode === 'ultrafast' ? { filter: 'drop-shadow(0 0 3px currentColor) drop-shadow(0 0 1px currentColor)' } : undefined} />
}

const AgentConversationItem = memo(function AgentConversationItem({ item, expanded, showSettings, repairBranch, runtime, project, workspacePath, busy, now, loadingActive,
  toggle, send, onOpenFile, onOpenProject, onOpenError, readOnly, onRunCommand, codeRunDisabled, workError, onLoadWork, onReply, onJumpToReply }: {
  item: Item
  expanded: Set<string>
  showSettings?: { runtime: boolean; model: boolean; thinking: boolean; permission: boolean }
  /** Set when this turn repairs a merge for the server. Folded, it shows a status line instead of an answer bubble. */
  repairBranch?: string
  runtime: string
  project: string
  workspacePath?: string | null
  busy: boolean | null
  loadingActive: boolean
  now: number
  toggle: (key: string) => void
  send: (payload: Record<string, unknown>) => void
  onOpenFile: OpenWorkspaceFile
  onOpenProject?: (workspacePath: string) => void
  onOpenError: (detail: { title: string; detail: string }) => void
  readOnly: boolean
  onRunCommand?: (command: string, destination?: 'terminal') => void
  codeRunDisabled: boolean
  workError?: string
  onLoadWork: (turn: Extract<Item, { kind: 'turn' }>) => void
  onReply?: () => void
  onJumpToReply: (reply: AgentReplyReference) => void
}) {
  const api = useWorkspaceApi()
  useUiLocale()
  const { t } = useI18n()
  const [preview, setPreview] = useState<AgentAttachment | null>(null)
  const open = expanded.has(item.key)
  const { question, answer, prepareToggle } = useAgentBubbleMotion(open)
  const [answerImage, setAnswerImage] = useState<{ src: string; name: string } | null>(null)
  function enlargeImage(event: MouseEvent<HTMLElement>) {
    if (!(event.target instanceof Element)) return
    const image = event.target.closest('[data-agent-enlarge]')?.parentElement?.querySelector('img')
    if (!image) return
    event.preventDefault()
    event.stopPropagation()
    setAnswerImage({ src: image.currentSrc || image.src, name: image.alt || uiText('사진') })
  }
  function toggleBubble() {
    if (hasSelection()) return
    prepareToggle()
    toggle(item.key)
  }
  const prevOpenRef = useRef(open)
  const [collapsing, setCollapsing] = useState(false)
  const [collapseHighlight, setCollapseHighlight] = useState(false)
  useEffect(() => {
    if (item.kind === 'turn' && prevOpenRef.current && !open) {
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        setCollapseHighlight(true)
      } else {
        setCollapsing(true)
      }
    } else if (open) {
      setCollapsing(false)
      setCollapseHighlight(false)
    }
    prevOpenRef.current = open
  }, [item.kind, open])
  const questionText = item.kind === 'user' ? withoutAttachmentTokens(item.text).trim() : ''
  const turnParts = useMemo(() => item.kind === 'turn' ? splitTurnChildren(item.children) : null, [item])
  const answerText = useMemo(() => turnParts?.answers.map(child => child.text).filter(text => /\S/.test(text)).join('\n\n') ?? '', [turnParts])
  const hasAnswer = /\S/.test(answerText)
  const actionSize = item.kind === 'turn' && open ? 'size-8' : 'size-6 pointer-coarse:size-8'
  const replyAvailable = onReply && (!!questionText || hasAnswer)
  const replyButton = replyAvailable && <HoverTipLayer className="shrink-0">
    <button type="button" data-agent-reply-button
      onClick={event => { event.stopPropagation(); onReply?.() }}
      aria-label={t('comment.reply')} data-tip={t('comment.reply')}
      className={`flex items-center justify-center rounded text-ink-muted hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-ink ${actionSize}`}>
      <Undo width={16} height={16} aria-hidden="true" />
    </button>
  </HoverTipLayer>
  if (item.kind === 'user') {
    const speed = item.settings?.fastMode
    const { Glyph: RuntimeGlyph, label: runtimeLabel } = runtimeOf(item.settings?.runtime ?? runtime)
    const rawFiles = conversationAttachments(item.text, item.attachments, item.images, project)
    const files = rawFiles.map(file => ({
      project: file.project, relPath: file.path, mimeType: file.mimeType,
      extension: attachmentExtension(file.path), isImage: attachmentKind(file.mimeType, file.path) === 'image',
    }))
    const copyQuestionText = questionCopyText(item.text, rawFiles)
    const hasQuestionActions = !!copyQuestionText || !!replyButton
    const hasReferences = files.length > 0 || documentReferenceTokens(item.text).length > 0 || projectReferenceTokens(item.text).length > 0
    // 내가 쓴 말이라 이미 아는 내용이다 — 턴 버블과 같게 접어 두고, 눌러야 다 보인다
    return (
      <div key={item.key} data-agent-question={item.key} className="space-y-2">
        {item.settings && showSettings && (
          <div className="flex items-center gap-2 py-0.5 text-[11px] text-ink-secondary" aria-label={uiText("실행 설정: {p0} · {p1} · {p2}", { p0: item.settings.model, p1: item.settings.thinking, p2: item.settings.permission })}>
            <span className="h-px flex-1 bg-edge" />
            <span className="flex shrink-0 items-center gap-1" data-agent-settings-runtime={item.settings.runtime ?? runtime}>
              {showSettings.runtime && <RuntimeGlyph />}
              {[showSettings.runtime && runtimeLabel, showSettings.model && item.settings.model, showSettings.thinking && item.settings.thinking, showSettings.permission && item.settings.permission].filter(Boolean).join(' · ')}
              {speed && <span role="img" aria-label={fastModeLabel(speed)} data-tip={fastModeLabel(speed)} data-agent-fast-mode={speed}>
                <FastModeIcon mode={speed} />
              </span>}
            </span>
            <span className="h-px flex-1 bg-edge" />
          </div>
        )}
        {/* 설정줄은 작업 버블과 같은 전체 폭, 사용자 발화만 오른쪽으로 들여쓴다. */}
        <div className="ml-3 space-y-2">
        {preview && <AgentMediaPreviewDialog kind={previewableMediaKind(preview) ?? 'video'} src={attachmentFileUrl(preview, api)} name={preview.relPath.split('/').pop() ?? preview.relPath} onClose={() => setPreview(null)} />}
        {(questionText || files.length > 0) && (
          <div className={`grid grid-cols-[auto_minmax(0,1fr)] items-start gap-y-2 ${hasQuestionActions ? 'gap-x-0.5' : ''}`}>
            {hasQuestionActions && <div className="col-start-1 flex h-9 items-center">
              {copyQuestionText && <CopyButton text={copyQuestionText} label={uiText("이 질문 복사")} className={actionSize} />}
              {replyButton}
            </div>}
            {(questionText || files.length > 0) && (hasReferences || item.reply ? <div
              data-agent-question-bubble
              onClick={event => {
                if ((event.target as Element).closest('button, a')) return
                toggleBubble()
              }}
              className="relative col-start-2 min-w-0 rounded-lg rounded-tr-none bg-surface-raised px-3 py-2 text-left text-ink"
            >
              <button type="button" aria-expanded={open}
                aria-label={questionText || uiText("첨부 파일 {p0}개", { p0: files.length })}
                onClick={toggleBubble}
                className="absolute inset-0 rounded-lg rounded-tr-none focus-visible:outline-2 focus-visible:outline-accent" />
              <span ref={question} data-agent-attachments
                onFocus={event => {
                  if (!open && event.currentTarget.scrollHeight > event.currentTarget.clientHeight) toggle(item.key)
                }}
                onCopy={event => {
                  const selection = event.currentTarget.ownerDocument.defaultView?.getSelection()
                  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return
                  const copied = selectedAttachmentCopyText(selection.getRangeAt(0))
                  if (copied === null || !event.clipboardData) return
                  event.preventDefault()
                  event.clipboardData.setData('text/plain', copied)
                }}
                className={`relative min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] select-text ${open ? 'block' : 'line-clamp-2'}`}>
                {item.reply ? <><AgentReplyLink reply={item.reply} onJump={onJumpToReply} />{' '}
                  <span>{agentMessageContent(item.text.trim(), files, setPreview, onOpenFile, onOpenProject)}</span></>
                  : agentMessageContent(item.text.trim(), files, setPreview, onOpenFile, onOpenProject)}
              </span>
            </div> : <button type="button" aria-expanded={open} onClick={toggleBubble}
              className="col-start-2 flex min-w-0 items-start gap-2 rounded-lg rounded-tr-none bg-surface-raised px-3 py-2 text-left text-ink">
              <span ref={question} className={`min-w-0 flex-1 break-words [overflow-wrap:anywhere] select-text ${open ? 'whitespace-pre-wrap' : 'line-clamp-2'}`}>{questionText}</span>
            </button>)}
          </div>
        )}
        </div>
      </div>
    )
  }
  if (item.kind === 'turn') {
    const state = turnState(item, busy)
    // 마지막 답변을 패널 폭에 맞춰 두 줄로 요약한다.
    const lastAgent = turnParts?.answers.at(-1)
    const waitingForReply = state === 'running' && !(lastAgent?.kind === 'agent' && (lastAgent.text.trim() || lastAgent.imageSrc))
      && !item.children.some(child => child.kind === 'error')
    const lastAgentText = lastAgent && lastAgent.kind === 'agent' ? lastAgent.text.trim() : ''
    const summary = lastAgent && lastAgent.kind === 'agent'
      ? lastAgentText || uiText('사진')
      : state === 'awaitingApproval'
        ? uiText("승인 대기")
        : state === 'cancelled'
          ? uiText("중단됨")
          : state === 'failed'
            ? uiText("실패함")
            : state === 'done'
              ? uiText("완료")
              : uiText("작업 중…")
    // 걸린 시간 — 끝난 턴은 서버가 새긴 durationMs, 돌고 있는 턴은 startedAt부터 지금까지(now가 1초마다 흘러 갱신)
    const durationMs = item.done
      ? item.durationMs
      : item.startedAt != null
        ? Math.max(0, now - item.startedAt)
        : null
    const timestamp = item.endedAt ?? item.startedAt
    const details = turnParts?.details ?? []
    const deferred = details.some(child => child.kind === 'deferred_work')
    const running = !isTurnComplete(item, busy)
    const detailsKey = `${item.key}:details`
    const detailsOpen = expanded.has(detailsKey)
    const canStop = busy === true && !item.done
    // Collapsed answers show when the turn ended and how long it took; the expanded header already has both.
    const completion = !open && item.done ? [
      item.endedAt != null ? formatTurnEnd(item.endedAt, now) : null,
      item.durationMs != null ? formatDuration(item.durationMs) : null,
    ].filter(Boolean).join(' · ') : ''
    const actions = (canStop || hasAnswer || completion) && (
      <div data-agent-turn-actions className="flex shrink-0 items-center justify-end">
        {completion && <span data-agent-turn-completion title={item.endedAt != null ? formatTurnTimestamp(item.endedAt) : undefined}
          className="mr-1 min-w-0 truncate text-[11px] leading-4 tabular-nums text-ink-muted">{completion}</span>}
        {canStop && <button type="button" onClick={() => send({ type: 'cancel' })}
          className={`flex items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-ink ${actionSize}`}
          aria-label={uiText("중단")} title={uiText("중단")} data-tip={uiText("중단")}>
          <span className="size-2 rounded-[1px] bg-current" />
        </button>}
        {hasAnswer && <CopyButton text={answerText} label={uiText("이 답변 복사")} className={actionSize} />}
        {replyButton}
      </div>
    )
    if (repairBranch !== undefined && !open && !collapsing) return (
      <button type="button" data-agent-landing-repair={state} aria-expanded={false} onClick={toggleBubble}
        className="flex w-full min-w-0 items-center gap-2 rounded py-1 text-[11px] text-ink-secondary hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
        <span className="h-px flex-1 bg-edge" />
        {state === 'running' ? <span aria-hidden="true" className="agent-work-spinner" /> : <GitBranch width={12} height={12} className="shrink-0" aria-hidden="true" />}
        <span role="status" className="min-w-0 truncate">{landingRepairStatus(repairBranch, state)}</span>
        <span className="h-px flex-1 bg-edge" />
      </button>
    )
    const workDetailsNode = (
      <AgentWorkDetails
        key={detailsKey}
        details={details}
        plan={item.plan}
        deferred={deferred}
        detailsOpen={detailsOpen}
        running={running}
        workError={workError}
        project={project}
        workspacePath={workspacePath}
        onToggle={() => toggle(detailsKey)}
        onRetry={() => onLoadWork(item)}
        onOpenFile={onOpenFile}
      />
    )
    const bubble = (
      <div
        data-agent-turn
        data-agent-turn-collapsed-highlight={collapseHighlight && !open ? '' : undefined}
        onAnimationEnd={() => setCollapseHighlight(false)}
        className="min-w-0 rounded-lg rounded-tl-none border border-edge bg-surface/75"
      >
        {open && <div data-agent-turn-header className="agent-turn-bar sticky -top-3 z-20 flex h-8 items-center rounded-tr-lg">
          <button type="button" aria-expanded={true} aria-label={uiText("접기")} onClick={() => { if (!hasSelection()) toggle(item.key) }}
            className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-2.5 text-left text-ink-secondary focus-visible:outline-2 focus-visible:outline-ink">
            <span className={`size-1.25 shrink-0 rounded-full ${BUBBLE_DOT[state]}`} title={BUBBLE_LABEL[state]} aria-label={BUBBLE_LABEL[state]} />
            {durationMs != null && <span data-agent-duration className="min-w-0 truncate text-[11px] leading-4 tabular-nums text-ink-muted">{formatDuration(durationMs)}</span>}
            {waitingForReply && <AgentReplyPending label={t('common.loading')} active={loadingActive} />}
            {timestamp != null && <span data-agent-timestamp className="ml-auto min-w-0 truncate text-[11px] leading-4 tabular-nums text-ink-muted">{formatTurnTimestamp(timestamp)}</span>}
          </button>
        </div>}
        {!open && <div data-agent-turn-header className="min-h-9">
          <button type="button" aria-expanded={false} onClick={toggleBubble}
            className="flex w-full min-w-0 items-start gap-2 px-3 py-2 text-left text-xs text-ink-secondary hover:text-ink">
              <span className="min-w-0 flex-1 line-clamp-2 break-words [overflow-wrap:anywhere] text-ink">
                <span className={`mr-2 inline-block h-1.5 w-1.5 rounded-full align-middle ${BUBBLE_DOT[state]}`} title={BUBBLE_LABEL[state]} aria-label={BUBBLE_LABEL[state]} />
                <span data-agent-summary className="select-text">{waitingForReply
                  ? <AgentReplyPending label={t('common.loading')} active={loadingActive} />
                  : lastAgentText
                    ? <AgentMessageTags text={lastAgentText.slice(0, 1000)} />
                    : summary}</span>
              </span>
              {state === 'running' && !deferred && <AgentWorkProgress details={details} plan={item.plan} />}
          </button>
        </div>}
        {(open || collapsing) && (
          <div
            className={collapsing ? 'agent-turn-body-collapsing' : undefined}
            onAnimationEnd={collapsing ? (e) => {
              if (e.target !== e.currentTarget) return
              setCollapsing(false)
              setCollapseHighlight(true)
            } : undefined}
          >
            <div>
              {answerImage && <AgentMediaPreviewDialog kind="image" {...answerImage} onClose={() => setAnswerImage(null)} />}
              <div ref={answer} onClickCapture={enlargeImage} className="space-y-2 px-3 py-2 empty:hidden">
            {(details.length > 0 || (item.plan && item.plan.length > 0)) && workDetailsNode}
            {item.children.map((child) => {
              if (child.kind === 'agent') {
                if (!child.imageSrc && !/\S/.test(child.text)) return null
                // 답변은 마크다운이다 — 목록·굵기·코드블럭을 글자 그대로 두지 않고 그린다
                // (prose = @tailwindcss/typography, 다크는 index.css의 .dark 변형을 그대로 탄다)
                return (
                  child.imageSrc
                    ? <span key={child.key} className="relative block w-fit max-w-full">
                        <img key={child.imageSrc} aria-busy="true" onLoad={finishImageLoad} onError={finishImageLoad} src={child.imageSrc} alt={uiText('사진')} className="max-h-96 max-w-full rounded-md object-contain" />
                        <span className="mew-image-skeleton" aria-hidden="true"></span>
                        <button type="button" data-agent-enlarge className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-white hover:bg-black/85" aria-label={uiText('사진 확대')} data-tip={uiText('사진 확대')}>
                          <Maximize width={18} height={18} aria-hidden="true" />
                        </button>
                      </span>
                    : <AgentMarkdownText key={child.key} workspacePath={workspacePath} text={child.text} onOpenFile={onOpenFile} onRunCommand={onRunCommand} codeRunDisabled={codeRunDisabled} />
                )
              }
              if (child.kind === 'thought' || child.kind === 'tool_group' || child.kind === 'deferred_work') return null
              if (child.kind === 'permission')
                return (
                  <div key={child.key} className="rounded border border-edge-bright bg-surface-deep px-2 py-1.5">
                    <AgentPermissionPrompt prompt={child.prompt} answered={child.answered} />
                    {child.answered ? (
                      <div className="text-xs text-ink-muted">{uiText("응답함")}</div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {child.options.map((option) => (
                          <button
                            key={option.optionId}
                            type="button"
                            disabled={readOnly}
                            onClick={() => send({ type: 'permission', id: child.id, optionId: option.optionId })}
                            className={`rounded px-2 py-1 text-xs ${option.kind.startsWith('allow') ? 'bg-accent text-ink-on-accent hover:bg-accent-strong' : 'bg-surface-raised text-ink-secondary hover:bg-surface-hover'} disabled:opacity-40`}
                          >
                            {option.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )
              return <AgentErrorButton key={child.key} text={child.text} onOpen={onOpenError} />
            })}
              </div>
            </div>
          </div>
        )}
        {open && (
          // Cancel the viewport padding so the bar rests on the bottom edge, and keep the caret clear of the scroll-to-bottom button.
          <div data-agent-turn-footer className="agent-turn-bar sticky -bottom-(--agent-conversation-bottom,12px) z-10 flex h-8 items-center rounded-b-lg">
            <button type="button" aria-expanded={true} aria-label={uiText("접기")} onClick={() => { if (!hasSelection()) toggle(item.key) }}
              className="flex h-full min-w-0 flex-1 items-center justify-center rounded-bl-lg text-ink-secondary group-data-popup/conversation:justify-start group-data-popup/conversation:pl-3 focus-visible:outline-2 focus-visible:outline-ink">
              <NavArrowUp width={16} height={16} aria-hidden="true" />
            </button>
            {actions}
          </div>
        )}
      </div>
    )
    return <>{bubble}{!open && actions}</>
  }
  return (
    <AgentErrorButton key={item.key} text={item.text} onOpen={onOpenError} block />
  )
})

function AgentErrorButton({
  text,
  onOpen,
  block,
}: {
  text: string
  onOpen: (detail: { title: string; detail: string }) => void
  block?: boolean
}) {
  useUiLocale()
  const title = errorTitle(text)
  return (
    <button
      type="button"
      onClick={() => { if (!hasSelection()) onOpen({ title, detail: text }) }}
      className={`${block ? 'rounded-lg bg-surface px-3 py-2' : 'rounded border border-danger/30 bg-surface-deep px-2 py-1'} break-words [overflow-wrap:anywhere] text-left text-xs text-danger hover:bg-surface-raised hover:underline`}
      title={uiText("오류 상세 보기")}
    >
      <span className="select-text">{title}</span>
    </button>
  )
}


function AgentErrorDialog({ title, detail, onClose }: { title: string; detail: string; onClose: () => void }) {
  useUiLocale()
  const label = useId()

  return (
    <DialogFrame labelledBy={label} onClose={onClose} overlayClassName="p-4" className="flex max-h-[80vh] max-w-2xl flex-col rounded-lg">
        <span id={label} className="sr-only">{uiText("에이전트 오류 상세")}</span>
        <div className="flex shrink-0 items-center gap-2 border-b border-edge px-3 py-2">
          <div className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{title}</div>
          <CopyButton text={detail} label={uiText("오류 상세 복사")} />
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink"
            aria-label={uiText("닫기")}
          >
            <XGlyph />
          </button>
        </div>
        <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-3 text-xs text-ink-secondary">{detail}</pre>
    </DialogFrame>
  )
}

function PlusGlyph() {
  useUiLocale()
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function FolderGlyph() {
  useUiLocale()
  return (
    <svg className="shrink-0 text-ink-muted" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H9l2 2h7.5A2.5 2.5 0 0 1 21 8.5v8A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5z" />
    </svg>
  )
}

function HomeGlyph() {
  useUiLocale()
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m3 11 9-8 9 8" />
      <path d="M5 10v10h14V10M9 20v-6h6v6" />
    </svg>
  )
}

function ArrowGlyph() {
  useUiLocale()
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  )
}

/** 지난 대화 — 시계 반대 방향 화살표로 돌아볼 수 있음을 나타낸다. */
function HistoryGlyph() {
  useUiLocale()
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l3 2" />
    </svg>
  )
}

/** The text doubles as a gauge: its strong color rises from the baseline with the share of context used. */
function ContextCount({ used, size }: { used: number; size?: number | null }) {
  const fill = size ? Math.min(1, Math.max(0, used / size)) : 0
  return (
    <span data-agent-context-count style={{ '--context-fill': fill } as CSSProperties}
      data-tip={`${uiText("컨텍스트")} ${nf.format(used)} / ${size ? nf.format(size) : '—'}`}>
      {tf.format(used)} / {size ? tf.format(size) : '—'}
    </span>
  )
}

function ClearGlyph() {
  useUiLocale()
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  )
}

function InfoGlyph() {
  useUiLocale()
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <path d="M12 8h.01" />
    </svg>
  )
}

function SaveGlyph() {
  useUiLocale()
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 4h13l3 3v13H4z" />
      <path d="M8 4v6h8V4M8 20v-6h8v6" />
    </svg>
  )
}

function XGlyph({ small }: { small?: boolean }) {
  useUiLocale()
  const s = small ? 12 : 14
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  )
}

function ClockGlyph() {
  useUiLocale()
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  )
}
