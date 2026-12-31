import { canAutoFocusInput, getFixedPopupLayout } from '@mew/ui'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type CSSProperties, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { MentionInputHandle } from './agent-composer-input'
import { deferredComponent } from './deferred-component'
import type { ComposerAttachment } from './agent-composer-attachments'
import type { OpenAgentDocument, OpenAgentProject } from './agent-document-tag'
import { clipboardFiles } from '../utils/clipboard-files'
import { prefixMatch } from '@mew/editor/fuzzy'
import { useFileMentionSearch } from '@mew/editor/file-mention-search'
import { useOverlayDismiss } from '@mew/ui'

const AgentComposerInput = deferredComponent(async () => ({ default: (await import('./agent-composer-input')).AgentComposerInput }), undefined, { suspend: false })

// '@' 멘션이 되는 textarea — 에이전트 입력(파일 멘션)과 댓글 작성(사용자 멘션)이 같이 쓴다.
// '@' 뒤에 이어 친 글자를 검색어로 목록을 띄우고, 고르면 '@검색어'가 insert 문자열로 바뀐다.
// 에이전트에서는 모바일 이미지 입력을 위해 CodeMirror 편집 호스트를 사용한다.

export interface MentionOption {
  id: string
  label: string
  path?: string
  /** 목록에서 이름 옆에 흐리게 붙는 부가 정보(경로 등) */
  hint?: string
  /** 긴 경로 힌트는 앞을 생략하고 끝부분을 보여 준다. */
  hintTruncateStart?: boolean
  /** 골랐을 때 '@검색어' 자리에 들어갈 문자열 */
  insert: string
  /** 삽입 뒤에 붙일 구분자. 기본은 다음 말을 이어 쓸 공백 하나다. */
  insertSuffix?: string
  /** 같은 트리거 안에서 고정 우선순위로 정렬할 때 쓰는 낮은 숫자. */
  sortPriority?: number
}

export interface TriggerOptionSet {
  trigger: string
  options: MentionOption[]
}

/** 멤버 이메일을 댓글의 `@이메일` 멘션 옵션으로 바꾼다. */
export function memberMentionOptions(members: string[]): MentionOption[] {
  return members.map((email) => ({ id: email, label: email.split('@')[0] || email, hint: email, insert: `@${email}` }))
}

export type MentionFileSearch = (query: string, signal: AbortSignal) => Promise<MentionOption[]>

/** 커서 앞의 트리거+검색어 — 트리거가 줄 처음이나 공백 뒤에 있을 때만 멘션으로 본다 */
function mentionQueryAt(value: string, caret: number, triggers: string[]): { trigger: string; from: number; query: string } | null {
  for (let i = caret - 1; i >= 0; i--) {
    const ch = value[i]
    if (triggers.includes(ch)) {
      if (i > 0 && !/\s/.test(value[i - 1])) continue // @src/components/…
      return { trigger: ch, from: i, query: value.slice(i + 1, caret) }
    }
    if (/\s/.test(ch)) return null
  }
  return null
}

export function MentionTextarea({
  value,
  onChange,
  options,
  onSubmit,
  placeholder,
  autoFocus,
  rows = 1,
  className,
  style,
  submitHint,
  triggers,
  submitShortcut = 'enter',
  onFilesDropped,
  onFilesPasted,
  onOptionSelect,
  inputRef,
  onHistoryNavigate,
  maxResults = 8,
  mentionsEnabled = true,
  searchFiles,
  onTriggerChange,
  imageCapable = false,
  attachmentForToken,
  resolvePendingToken,
  onOpenFile,
  onOpenProject,
}: {
  value: string
  onChange: (value: string) => void
  options: MentionOption[]
  /** 스크롤로 모든 후보를 고를 수 있게 하려면 Infinity를 전달한다. */
  maxResults?: number
  /** Hidden composers stay mounted, but their menus live outside the session. */
  mentionsEnabled?: boolean
  searchFiles?: MentionFileSearch
  /** Let callers load additional candidates only while a trigger is open. */
  onTriggerChange?: (trigger: string | null) => void
  /** 메뉴가 닫혀 있을 때 Enter(Shift 없이) — 메시지 전송·댓글 등록 */
  onSubmit?: () => void
  placeholder?: string
  autoFocus?: boolean
  rows?: number
  className?: string
  style?: CSSProperties
  /** 자리표시자 아래가 아니라 접근성 라벨로만 쓰는 설명 */
  submitHint?: string
  /** 기본 '@' 외에 '/' 같은 트리거를 추가한다. */
  triggers?: TriggerOptionSet[]
  submitShortcut?: 'enter' | 'mod-enter'
  /** 운영체제 파일을 입력칸에 놓았을 때 받는다. 텍스트 드래그는 기존처럼 무시한다. */
  onFilesDropped?: (files: File[]) => void
  /** 이미지 클립보드를 붙여넣었을 때 받는다. 일반 텍스트 붙여넣기는 그대로 textarea가 처리한다. */
  onFilesPasted?: (files: File[]) => void
  /** 선택된 멘션의 부수 동작(예: 에이전트 탭 이름)을 호출한다. */
  onOptionSelect?: (option: MentionOption) => void
  /** 호스트가 모바일 보조키 등으로 입력 커서를 조작할 때 쓴다. */
  inputRef?: RefObject<MentionInputHandle | null>
  /** Rich editing host lets mobile keyboards offer image clipboard entries. */
  imageCapable?: boolean
  attachmentForToken?: (token: string) => ComposerAttachment
  resolvePendingToken?: (token: string) => string | undefined
  onOpenFile?: OpenAgentDocument
  onOpenProject?: OpenAgentProject
  /** 호스트가 첫·마지막 시각적 줄인지 확인해 입력 히스토리를 탐색한다. 처리했으면 true를 돌린다. */
  onHistoryNavigate?: (direction: 'up' | 'down') => boolean
}) {
  const ownTextareaRef = useRef<MentionInputHandle>(null)
  const textareaRef = inputRef ?? ownTextareaRef
  const optionSets = useMemo<TriggerOptionSet[]>(() => [{ trigger: '@', options }, ...(triggers ?? [])], [options, triggers])
  const triggerChars = useMemo(() => optionSets.map((set) => set.trigger), [optionSets])
  const [pendingMention, setMention] = useState<ReturnType<typeof mentionQueryAt>>(null)
  const mention = mentionsEnabled ? pendingMention : null
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [fileDragOver, setFileDragOver] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const selectedOptionRef = useRef<HTMLButtonElement>(null)
  const activeTrigger = mention?.trigger ?? null
  useEffect(() => { onTriggerChange?.(activeTrigger) }, [activeTrigger, onTriggerChange])

  const closeMention = () => {
    setMention(null)
    setSelectedId(null)
  }

  const { items } = useFileMentionSearch(mention?.trigger === '@' ? mention.query : '', searchFiles)
  const files = items?.length ? items : undefined
  const localMatches = useMemo(() => {
    if (!mention) return []
    const activeOptions = optionSets.find((set) => set.trigger === mention.trigger)?.options ?? []
    const byPath = mention.trigger === '@' && mention.query.includes('/')
    return activeOptions.filter(option => mention.trigger === '/'
      ? option.label.toLowerCase().includes(mention.query.toLowerCase())
      : prefixMatch(mention.query, byPath ? option.path ?? '' : option.label))
  }, [mention, optionSets])
  const shown = useMemo(() => {
    const loaded = files && new Set(localMatches.map(option => option.id))
    const matches = loaded ? localMatches.concat(files.filter(file => !loaded.has(file.id))) : [...localMatches]
    const sorted = matches.sort((a, b) => {
      // 유형 우선순위가 있는 @ 목록은
      // 프로젝트 → 폴더 → 파일을 유지하고, 같은 종류 및 일반 멘션은 가나다순으로 정렬한다.
      if (a.sortPriority !== undefined || b.sortPriority !== undefined) {
        const aPriority = a.sortPriority ?? Number.MAX_SAFE_INTEGER
        const bPriority = b.sortPriority ?? Number.MAX_SAFE_INTEGER
        if (aPriority !== bPriority) return aPriority - bPriority
      }
      return a.label.localeCompare(b.label, 'ko-KR') || a.id.localeCompare(b.id, 'ko-KR')
    })
    return sorted.length > maxResults ? sorted.slice(0, maxResults) : sorted
  }, [localMatches, maxResults, files])

  // Keep the keyboard selection on the same file when a later page sorts ahead of it.
  const selected = selectedId === null ? 0 : Math.max(0, shown.findIndex(option => option.id === selectedId))

  const menuOpen = !!mention && shown.length > 0
  const ownerDocument = containerRef.current?.ownerDocument
  const portalContainer = containerRef.current?.closest<HTMLElement>('[role="dialog"], dialog')
    ?? ownerDocument?.fullscreenElement ?? ownerDocument?.body

  useLayoutEffect(() => {
    const container = containerRef.current
    const menu = menuRef.current
    if (!menuOpen || !container || !menu) return
    const win = container.ownerDocument.defaultView!
    const viewport = win.visualViewport
    const placeMenu = () => {
      const bounds = container.getBoundingClientRect()
      const layout = getFixedPopupLayout(menu.parentElement)
      const gap = 4
      const { left, top, right, bottom: viewportBottom, width } = layout.bounds
      const bottom = Math.min(bounds.top, viewportBottom) - gap
      const maxWidth = Math.max(0, width - gap * 2)
      const minWidth = Math.min(224, maxWidth)
      const size = layout.toStyle({ minWidth, maxWidth: Math.min(Math.max(minWidth, bounds.width), maxWidth),
        maxHeight: Math.max(0, Math.min(224, bottom - top - gap)) })
      menu.style.minWidth = `${size.minWidth}px`
      menu.style.maxWidth = `${size.maxWidth}px`
      menu.style.maxHeight = `${size.maxHeight}px`
      const position = layout.toStyle({ bottom: win.innerHeight - bottom,
        left: Math.max(left + gap, Math.min(bounds.left, right - menu.getBoundingClientRect().width - gap)) })
      menu.style.bottom = `${position.bottom}px`
      menu.style.left = `${position.left}px`
    }
    placeMenu()
    const observer = new ResizeObserver(placeMenu)
    observer.observe(menu)
    // Ancestor resizing can move the input without changing its own size.
    for (let ancestor: HTMLElement | null = container; ancestor; ancestor = ancestor.parentElement) observer.observe(ancestor)
    const mutations = new MutationObserver(placeMenu)
    mutations.observe(container.ownerDocument.documentElement, { attributes: true, attributeFilter: ['style', 'class'] })
    const host = getFixedPopupLayout(menu.parentElement).host
    if (host) mutations.observe(host, { attributes: true, attributeFilter: ['style', 'class'] })
    win.addEventListener('resize', placeMenu)
    win.addEventListener('scroll', placeMenu, true)
    viewport?.addEventListener('resize', placeMenu)
    viewport?.addEventListener('scroll', placeMenu)
    return () => {
      observer.disconnect()
      mutations.disconnect()
      win.removeEventListener('resize', placeMenu)
      win.removeEventListener('scroll', placeMenu, true)
      viewport?.removeEventListener('resize', placeMenu)
      viewport?.removeEventListener('scroll', placeMenu)
    }
  }, [menuOpen, portalContainer])

  useLayoutEffect(() => {
    const menu = menuRef.current
    const option = selectedOptionRef.current
    if (!menu || !option) return
    const menuBounds = menu.getBoundingClientRect()
    const optionBounds = option.getBoundingClientRect()
    const top = menuBounds.top + menu.clientTop
    const bottom = top + menu.clientHeight
    if (optionBounds.top < top) menu.scrollTop -= top - optionBounds.top
    else if (optionBounds.bottom > bottom) menu.scrollTop += optionBounds.bottom - bottom
  }, [selected, shown])

  const syncMention = (next: string, caret: number) => {
    const found = mentionsEnabled ? mentionQueryAt(next, caret, triggerChars) : null
    setMention(found)
    if (!found || found.trigger !== mention?.trigger || found.query !== mention?.query) setSelectedId(null)
  }

  // 인라인 검색 메뉴도 모달·패널과 같은 Esc 스택에 올라간다. 기본 capture 단계가 툴팁을
  // 먼저 닫고 이벤트를 소비하므로, 아래의 에이전트 같은 bubble 패널까지 닫히지 않는다.
  useOverlayDismiss(mention && (shown.length > 0 || onTriggerChange) ? closeMention : false)

  const pick = (option: MentionOption) => {
    if (!mention) return
    const el = textareaRef.current
    const caret = el?.selectionStart ?? value.length
    const suffix = option.insertSuffix ?? ' '
    const next = value.slice(0, mention.from) + option.insert + suffix + value.slice(caret)
    onChange(next)
    onOptionSelect?.(option)
    closeMention()
    requestAnimationFrame(() => {
      const pos = mention.from + option.insert.length + suffix.length
      el?.setSelectionRange(pos, pos)
      el?.focus()
    })
  }

  const handleKeyDown = (e: KeyboardEvent | ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (mention && shown.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const next = (selected + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length
        setSelectedId(shown[next].id)
        return
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !('nativeEvent' in e ? e.nativeEvent.isComposing : e.isComposing)) {
        e.preventDefault()
        pick(shown[selected] ?? shown[0])
        return
      }
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      if (onHistoryNavigate?.(e.key === 'ArrowUp' ? 'up' : 'down')) {
        e.preventDefault()
        return
      }
    }
    const shouldSubmit =
      submitShortcut === 'enter'
        ? e.key === 'Enter' && !e.shiftKey
        : e.key === 'Enter' && (e.ctrlKey || e.metaKey)
    if (shouldSubmit && !('nativeEvent' in e ? e.nativeEvent.isComposing : e.isComposing) && onSubmit) {
      e.preventDefault()
      onSubmit()
    }
  }

  return (
    <div
      ref={containerRef}
      className={`relative min-w-0 flex-1 ${imageCapable ? 'min-h-0' : ''} ${fileDragOver ? 'rounded-lg ring-1 ring-accent' : ''}`}
      onDragEnter={(event) => {
        if (!onFilesDropped || !event.dataTransfer.types.includes('Files')) return
        setFileDragOver(true)
      }}
      onDragOverCapture={(event) => {
        if (!onFilesDropped || !event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node)) return
        setFileDragOver(false)
      }}
      onDropCapture={(event) => {
        if (!onFilesDropped || !event.dataTransfer.files.length) return
        event.preventDefault()
        // Consume files before CodeMirror reads dropped files into the text document.
        event.stopPropagation()
        setFileDragOver(false)
        onFilesDropped(Array.from(event.dataTransfer.files))
      }}
    >
      {menuOpen && portalContainer && createPortal(
        <div ref={menuRef} style={{ scrollbarGutter: 'stable' }} className="fixed z-[1201] max-h-56 overflow-y-auto overscroll-contain rounded-lg border border-edge-bright bg-surface-raised py-1 shadow-xl">
          {shown.map((option, i) => (
            <button
              key={option.id}
              ref={i === selected ? selectedOptionRef : undefined}
              type="button"
              // textarea의 blur보다 먼저 잡아야 한다 — mousedown에서 고르고 기본 동작(포커스 이탈)을 막는다
              onMouseDown={(e) => {
                e.preventDefault()
                pick(option)
              }}
              className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs ${
                i === selected ? 'bg-surface-hover text-ink' : 'text-ink-secondary hover:bg-surface-hover'
              }`}
            >
              <span className="truncate">{option.label}</span>
              {option.hint && <span className="min-w-0 flex-1 truncate text-right text-ink-faint" dir={option.hintTruncateStart ? 'rtl' : undefined}>
                {option.hintTruncateStart ? <bdi dir="ltr">{option.hint}</bdi> : option.hint}
              </span>}
            </button>
          ))}
        </div>,
        portalContainer,
      )}
      {imageCapable ? <AgentComposerInput
        value={value}
        onChange={(next, caret) => {
          if (next !== value) onChange(next)
          syncMention(next, caret)
        }}
        onKeyDown={handleKeyDown}
        onFilesPasted={onFilesPasted}
        attachmentForToken={attachmentForToken}
        resolvePendingToken={resolvePendingToken}
        onOpenFile={onOpenFile}
        onOpenProject={onOpenProject}
        inputRef={textareaRef}
        placeholder={placeholder}
        label={submitHint}
        autoFocus={autoFocus && canAutoFocusInput()}
        className={className}
        style={style}
      /> : <textarea
        ref={(element) => { textareaRef.current = element }}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus && canAutoFocusInput()}
        rows={rows}
        aria-label={submitHint}
        onChange={(e) => {
          onChange(e.target.value)
          syncMention(e.target.value, e.target.selectionStart ?? e.target.value.length)
        }}
        onClick={(e) => syncMention(value, (e.target as HTMLTextAreaElement).selectionStart ?? 0)}
        onPaste={(event) => {
          if (!onFilesPasted) return
          const files = clipboardFiles(event.clipboardData)
          if (!files.length) return
          event.preventDefault()
          onFilesPasted(files)
        }}
        onKeyDown={handleKeyDown}
        style={style}
        className={
          className ??
          'w-full resize-none rounded-lg border border-edge bg-surface px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-muted'
        }
      />}
    </div>
  )
}
