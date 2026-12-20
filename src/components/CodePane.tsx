import { largeMarkdown, patchSource } from '../utils/large-markdown'
import { inlineAgentTrigger, isInlineAgentSpace, type OpenInlineAgent } from '@mew/editor/inline-agent'
import { insertSourceAnnotation, updateSourceAnnotation, deleteSourceAnnotation, findSourceAnnotation, sourceAnnotationIdentity } from '@mew/editor/annotation-source'
import { subscribeUiLocale } from '@mew/ui/i18n-core'
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { MobileKeyBar, useMobileLayout } from '@mew/mobile-keys'
import { Annotation, EditorState, StateEffect, StateField, Transaction, type Extension } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  runScopeHandlers,
  lineNumbers,
  type DecorationSet,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { SearchQuery, openSearchPanel, setSearchQuery } from '@codemirror/search'
import { HighlightStyle, bracketMatching, syntaxHighlighting } from '@codemirror/language'
import { linter, lintGutter } from '@codemirror/lint'
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import { HoverTipLayer, pathFromDrag, observeEditorViewport, visibleEditorBounds } from '@mew/ui'
import { tags } from '@lezer/highlight'
import type { Collab } from '../hooks/useCollab'
import { codeLanguageKey, loadCodeLanguage, preparedCodeLanguage, type CodeLanguage } from '../utils/code-language'
import { useWorkspaceApi } from '../api/workspace-api-context'
import type { WorkspaceClient } from '../api/client'
import { codeSearchExtensions, refreshCodeSearchLanguage } from '../utils/codeSearch'
import { codePinchZoom } from '../utils/code-pinch-zoom'
import type { DatabaseLink } from '../utils/database-links'
import { prepareCodeContext, type CodeContextSession } from '../utils/code-context-target'
import type { EditorContextTarget } from '@mew/editor/context-target'
import { makeCommentAnchor, resolveCommentAnchor, type CommentAnchor } from '@mew/editor/comment-anchor'
import type { CommentThreadInput, EditorViewAnchor } from '@mew/editor'
import { PanelLoading } from './startup-screen'

// value prop 동기화로 들어온 트랜잭션 표시 — 이걸 다시 onChange로 올리면 열기만 한
// 미리보기 탭이 "편집됨"으로 승격되고 무의미한 자동저장이 잡힌다
const externalSync = Annotation.define<boolean>()
const SEED_ORIGIN = Symbol('code-pane-seed')

// collab 방의 Y.Text 공유 키 — 방마다 이 이름 하나만 쓰므로 컴포넌트 내부 상수면 충분하다
const COLLAB_TEXT_KEY = 'content'

// ── 파일 댓글 하이라이트 — hotview의 CommentHighlight(장식)와 같은 규칙·같은 CSS 클래스.
// 본문에는 아무것도 넣지 않고, 앵커(텍스트 문맥)를 지금 원문에서 다시 풀어 장식으로만 그린다.
const setCommentThreads = StateEffect.define<CommentThreadInput[]>()

function buildCommentDecorations(docText: string, threads: CommentThreadInput[]): DecorationSet {
  const ranges = []
  for (const thread of threads) {
    const range = resolveCommentAnchor(docText, thread.anchor)
    if (!range) continue // 고아 — 목록 팝업에서만 보인다
    ranges.push(
      Decoration.mark({ class: 'mew-comment', attributes: { 'data-thread': thread.id } }).range(range.from, range.to),
    )
  }
  return Decoration.set(ranges, true)
}

// ponytail: 변경마다 문서 전체 텍스트로 다시 푼다 — 큰 파일에서 느려지면 디바운스로
const commentField = StateField.define<{ threads: CommentThreadInput[]; deco: DecorationSet }>({
  create: () => ({ threads: [], deco: Decoration.none }),
  update(value, tr) {
    let threads = value.threads
    let changed = tr.docChanged
    for (const effect of tr.effects) {
      if (effect.is(setCommentThreads)) {
        threads = effect.value
        changed = true
      }
    }
    if (!changed) return value
    return { threads, deco: buildCommentDecorations(tr.state.doc.toString(), threads) }
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.deco),
})

/** 서버 oxlint가 처리하는 확장자 — server/lint.ts의 LINTABLE_EXTENSIONS와 맞춰야 한다 */
const OXLINT_EXTS = new Set(['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs'])

function extOf(filePath: string): string {
  const name = filePath.split('/').pop() ?? filePath
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/** 산문 파일은 가로 스크롤 대신 줄바꿈 — 코드는 VSCode처럼 줄을 유지한다 */
function isProse(filePath: string): boolean {
  const ext = extOf(filePath)
  return ext === 'md' || ext === 'mdx' || ext === 'txt'
}

function lintExtensions(filePath: string, project: string | undefined, language: CodeLanguage, api: Pick<WorkspaceClient, 'lintFile'>): Extension[] {
  const ext = extOf(filePath)
  if (OXLINT_EXTS.has(ext)) {
    return [
      lintGutter(),
      linter(
        async (view) => {
          try {
            const { diagnostics } = await api.lintFile(filePath, view.state.doc.toString(), project)
            const max = view.state.doc.length
            return diagnostics.map((d) => ({
              from: Math.min(d.from, max),
              to: Math.min(Math.max(d.to, d.from), max),
              severity: d.severity,
              message: d.message,
              source: d.code ?? undefined,
            }))
          } catch {
            // 뷰어 모드 403·네트워크 실패 등 — lint 결과 없음으로 조용히 처리
            return []
          }
        },
        { delay: 600 },
      ),
    ]
  }
  if (ext === 'json' && language.jsonLinter) return [lintGutter(), linter(language.jsonLinter)]
  return []
}

// 색은 index.css의 --color-syntax-* 토큰(SSoT)만 참조 — 다크/라이트 전환이 CSS만으로 반영된다
const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: 'var(--color-syntax-keyword)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: 'var(--color-syntax-string)' },
  { tag: [tags.comment, tags.meta], color: 'var(--color-syntax-comment)', fontStyle: 'italic' },
  { tag: [tags.number, tags.bool, tags.atom, tags.null], color: 'var(--color-syntax-number)' },
  {
    tag: [tags.propertyName, tags.attributeName, tags.function(tags.variableName), tags.labelName],
    color: 'var(--color-syntax-property)',
  },
  { tag: [tags.typeName, tags.className, tags.tagName, tags.namespace], color: 'var(--color-syntax-type)' },
  { tag: tags.heading, color: 'var(--color-ink-bright)', fontWeight: 'bold' },
  { tag: [tags.link, tags.url], color: 'var(--color-link)' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
])

const theme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '14px',
    backgroundColor: 'var(--color-surface-deep)',
    color: 'var(--color-ink)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.6',
  },
  '.cm-content': { padding: '1.25rem 1rem 8rem 0.25rem', caretColor: 'var(--color-ink)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--color-ink)' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: 'var(--color-ink-faint)',
    border: 'none',
    paddingLeft: '0.5rem',
  },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--color-ink-secondary)' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--color-surface-raised) 35%, transparent)' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
    backgroundColor: 'color-mix(in srgb, var(--color-accent) 30%, transparent)',
  },
  '.cm-content::selection, .cm-content ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--color-accent) 30%, transparent)',
    color: 'currentColor',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--color-surface-raised)',
    color: 'var(--color-ink)',
    border: '1px solid var(--color-edge-strong)',
  },
  // 찾기·줄이동 패널 — 기본 테마가 밝은 회색으로 못박아 둬서 다크에서 튄다. 색을 전부 토큰으로 바꾼다
  '.cm-panels': { backgroundColor: 'var(--color-surface-raised)', color: 'var(--color-ink)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--color-edge-strong)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--color-edge-strong)' },
  '.cm-textfield': {
    backgroundColor: 'var(--color-surface-deep)',
    color: 'var(--color-ink)',
    border: '1px solid var(--color-edge-strong)',
    borderRadius: '4px',
    padding: '2px 6px',
  },
  '.cm-textfield:focus': { outline: 'none', borderColor: 'var(--color-accent)' },
  '.cm-button': {
    backgroundColor: 'var(--color-surface-deep)',
    backgroundImage: 'none',
    color: 'var(--color-ink-secondary)',
    border: '1px solid var(--color-edge-strong)',
    borderRadius: '4px',
    padding: '2px 8px',
  },
  '.cm-button:hover': { backgroundColor: 'var(--color-surface-hover)' },
  '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, var(--color-accent) 25%, transparent)' },
  '.cm-searchMatch.cm-searchMatch-selected': {
    backgroundColor: 'color-mix(in srgb, var(--color-accent) 55%, transparent)',
  },
  // yCollab 원격 캐럿 — 기본 테마는 이름표(.cm-ySelectionInfo)를 hover에만 보여준다. Tiptap 쪽
  // 말풍선 오버레이(editor.css의 .collaboration-carets__label)와 동일하게 항상 떠 있는 반투명
  // 말풍선으로 바꾼다. absolute 포지션이라 원래도 줄 높이엔 영향 없음 — 여기서는 표시 방식만 조정.
  '.cm-ySelectionCaretDot': { display: 'none' },
  '.cm-ySelectionInfo': {
    top: '-1.4em',
    left: '-1px',
    fontSize: '12px',
    fontFamily: 'inherit',
    fontWeight: '500',
    borderRadius: '6px 6px 6px 0',
    padding: '1px 6px',
    opacity: '0.5',
  },
})

export interface CodePaneHandle {
  prepareContextMenu: (x: number, y: number) => EditorContextTarget | null
  startAnnotation: () => void
  getAnnotationIdentity: (num: number) => string | null
  findAnnotationNumber: (identity: string) => number | null
  updateAnnotation: (num: number, text: string) => boolean
  deleteAnnotation: (num: number) => boolean
  revealAnnotation: (num: number) => { x: number; y: number } | null
  getViewAnchor: () => EditorViewAnchor | null
  restoreViewAnchor: (anchor: EditorViewAnchor) => boolean
  /** 내부 문서가 expectedContent까지 동기화됐을 때만 지정 줄로 이동하고 true를 돌려준다. */
  revealLine: (line: number, expectedContent: string) => boolean
  /** 현재 선택된 텍스트 — 선택이 없으면 null (터미널/에이전트로 선택 텍스트를 보내는 단축키용) */
  getSelectedText: () => string | null
  /** 선택 시작·끝의 파일 줄 번호(1부터) — [경로:줄] 참조 삽입용. plain은 파일 원문 그대로라 보정 없음 */
  getSelectedLineRange: () => { start: number; end: number } | null
  /** 찾기 패널을 연다 — 에디터 밖(사이드바 등)에서 Ctrl+F를 눌렀을 때. 안에서 눌렀으면 searchKeymap이 처리한다 */
  openSearch: (query?: string) => void
  /** 현재 선택(없으면 커서)의 댓글 앵커 — 텍스트 공간은 파일 원문 그대로 */
  getCommentAnchor: () => CommentAnchor | null
  /** 앵커 자리로 스크롤하고 그 화면 좌표를 준다 — 댓글 목록에서 스레드로 점프할 때. 고아면 null */
  revealCommentAnchor: (anchor: CommentAnchor) => { x: number; y: number } | null
}

/**
 * Plain 모드(md)와 코드 파일 공용 CodeMirror 에디터 — 줄번호·구문강조·lint.
 * tiptap이 훼손하는 비마크다운 파일의 기본 편집기이기도 하다 (useTabs의 viewMode 기본값 참고).
 */
type CodePaneProps = {
  path: string
  project?: string
  value: string
  onChange: (content: string) => void
  readOnly: boolean
  serverLint?: boolean
  /** The file editor enables its mobile tab-swipe surface; embedded editors can omit it. */
  showMobileKeyBar?: boolean
  /** 있으면 이 방의 Y.Text가 문서 내용의 진실 원천이 된다 — value/onChange는 그 결과를 반영만 한다 */
  collab?: Collab | null
  /** 파일 댓글 스레드 — 본문 위 장식(하이라이트)으로만 그린다. 저장·해석은 호스트 몫 */
  commentThreads?: CommentThreadInput[]
  onCommentClick?: (id: string, x: number, y: number) => void
  onInlineAgent?: OpenInlineAgent
  onAnnotationOpen?: (num: number, x: number, y: number) => void
  onOpenDatabase?: (reference: DatabaseLink) => void
  /** 부분 preview는 문서 전체 줄 번호를 유지한다. 일반 문서는 0이다. */
  lineOffset?: number
}

const PreparedCodePane = forwardRef<CodePaneHandle, CodePaneProps & { language: CodeLanguage }>(function PreparedCodePane({ language, path, project, value, onChange, readOnly, serverLint = true, showMobileKeyBar = false, collab, commentThreads, onCommentClick, onInlineAgent, onAnnotationOpen, onOpenDatabase, lineOffset = 0 }, ref) {
  const api = useWorkspaceApi()
  const containerRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const mobileLayout = useMobileLayout()
  const [keyBarCtrl, setKeyBarCtrl] = useState(false)
  const [keyBarShift, setKeyBarShift] = useState(false)
  const keyBarState = useRef({ ctrl: false, shift: false })
  useLayoutEffect(() => { keyBarState.current = { ctrl: keyBarCtrl, shift: keyBarShift } }, [keyBarCtrl, keyBarShift])
  const resetKeyBar = () => { setKeyBarCtrl(false); setKeyBarShift(false) }
  const runKey = (key: string, ctrl = keyBarState.current.ctrl, shift = keyBarState.current.shift) => {
    const view = viewRef.current
    if (!view) return
    const primary = ctrl && key.length === 1
    const mac = /Mac|iPhone|iPad|iPod/.test(navigator.platform)
    runScopeHandlers(view, new KeyboardEvent('keydown', {
      key: shift && key.length === 1 ? key.toUpperCase() : key,
      keyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0,
      ctrlKey: ctrl && !(primary && mac), metaKey: primary && mac, shiftKey: shift,
    }), 'editor')
    resetKeyBar()
  }
  useEffect(resetKeyBar, [path, mobileLayout])
  const contextSessionsRef = useRef(new Set<CodeContextSession>())
  const onChangeRef = useRef(onChange)
  const valueRef = useRef(value)
  const sourceRef = useRef<string | null>(null)
  const commentThreadsRef = useRef(commentThreads ?? [])
  const onCommentClickRef = useRef(onCommentClick)
  const inlineAgentRef = useRef(onInlineAgent)
  inlineAgentRef.current = onInlineAgent
  const onAnnotationOpenRef = useRef(onAnnotationOpen)
  onAnnotationOpenRef.current = onAnnotationOpen
  const onOpenDatabaseRef = useRef(onOpenDatabase)
  onChangeRef.current = onChange
  valueRef.current = value
  commentThreadsRef.current = commentThreads ?? []
  onCommentClickRef.current = onCommentClick
  onOpenDatabaseRef.current = onOpenDatabase

  function applyAnnotationContent(view: EditorView, content: string, anchor?: number) {
    const previous = view.state.doc.toString()
    let from = 0
    while (from < previous.length && from < content.length && previous[from] === content[from]) from++
    let oldEnd = previous.length, newEnd = content.length
    while (oldEnd > from && newEnd > from && previous[oldEnd - 1] === content[newEnd - 1]) { oldEnd--; newEnd-- }
    if (from === oldEnd && from === newEnd) return false
    view.dispatch({ changes: { from, to: oldEnd, insert: content.slice(from, newEnd) }, ...(anchor === undefined ? {} : { selection: { anchor } }), userEvent: 'input.annotation' })
    return true
  }
  function startAnnotation(view: EditorView) {
    if (view.state.readOnly || !onAnnotationOpenRef.current) return false
    const result = insertSourceAnnotation(view.state.doc.toString(), view.state.selection.main.to)
    if (!result) return false
    const rect = view.coordsAtPos(view.state.selection.main.to)
    applyAnnotationContent(view, result.content, result.at)
    if (rect) onAnnotationOpenRef.current(result.num, rect.left, rect.bottom)
    return true
  }

  const databaseLinksEnabled = !!onOpenDatabase
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const contextSessions = contextSessionsRef.current
    const large = !collab && largeMarkdown(path, valueRef.current)
    sourceRef.current = large ? valueRef.current.replace(/\r\n?/g, '\n') : null
    const ensureCaret = (view: EditorView) => view.requestMeasure({
      key: container,
      read: () => {
        if (!view.hasFocus || view.scrollDOM.dataset.codePinching) return 0
        const caret = view.coordsAtPos(view.state.selection.main.head)
        if (!caret) return 0
        const { top, bottom } = visibleEditorBounds(view.scrollDOM)
        if (bottom <= top) return 0
        return caret.bottom > bottom ? caret.bottom - bottom : caret.top < top ? caret.top - top : 0
      },
      write: delta => { if (delta) view.scrollDOM.scrollTop += delta },
    })
    const state = EditorState.create({
      // collab 모드는 yCollab의 ySync가 마운트 즉시 Y.Text 내용을 반영하므로 빈 문서로 시작한다
      doc: collab ? '' : valueRef.current,
      extensions: [
        ...(path.endsWith('.md') ? [keymap.of([{ key: "Ctrl-'", run: startAnnotation }, { key: "Cmd-'", run: startAnnotation }])] : []),
        lineNumbers({ formatNumber: (line) => String(line + lineOffset) }),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        bracketMatching(),
        // collab 모드에서는 CodeMirror 기본 history() 대신 Yjs 인지 undo(yUndoManagerKeymap)를 쓴다 —
        // 그래야 되돌리기가 다른 사람이 원격으로 넣은 변경까지 지워버리지 않는다
        ...(collab
          ? [keymap.of([...defaultKeymap, ...yUndoManagerKeymap, indentWithTab]), yCollab(collab.ydoc.getText(COLLAB_TEXT_KEY), collab.awareness)]
          : [history(), keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab])]),
        codeSearchExtensions, // Ctrl+F 문서 내 찾기·바꾸기
        EditorState.allowMultipleSelections.of(true),
        syntaxHighlighting(highlight),
        ...(large ? [syntaxHighlighting(HighlightStyle.define([
          { tag: tags.heading1, fontSize: '1.45em' },
          { tag: tags.heading2, fontSize: '1.25em' },
          { tag: tags.monospace, backgroundColor: 'var(--color-surface-hover)' },
          { tag: tags.quote, color: 'var(--color-ink-secondary)', fontStyle: 'italic' },
        ]))] : []),
        theme,
        codePinchZoom(),
        ...language.extensions,
        ...(['md', 'mdx'].includes(extOf(path)) && databaseLinksEnabled && language.databaseLinks ? language.databaseLinks(reference => onOpenDatabaseRef.current?.(reference)) : []),
        ...(isProse(path) ? [EditorView.lineWrapping] : []),
        ...(readOnly || !serverLint ? [] : lintExtensions(path, project, language, api)),
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        commentField,
        // 사이드바에서 끌어온 파일 항목 — 놓은 자리에 그 파일의 프로젝트 상대경로를 적는다.
        // CodeMirror 기본 드롭도 text/plain을 넣지만, 전용 MIME일 때는 우리가 직접 처리해
        // hotview(tiptap)와 삽입 결과가 같도록 맞춘다.
        EditorView.domEventHandlers({
          beforeinput(event, view) {
            const open = inlineAgentRef.current
            const { selection, doc, readOnly } = view.state
            if (open && !readOnly && !keyBarState.current.ctrl && isInlineAgentSpace(event)
              && selection.ranges.length === 1 && selection.main.empty) {
              const end = selection.main.from
              const line = doc.lineAt(end)
              const length = inlineAgentTrigger(doc.sliceString(line.from, end))
              if (length) {
                event.preventDefault()
                const pos = end - length
                view.dispatch({ changes: { from: pos, to: end }, selection: { anchor: pos }, userEvent: 'delete.backward' })
                const snapshot = view.state.doc
                open({
                  line: line.number + lineOffset, column: pos - line.from + 1,
                  before: doc.sliceString(Math.max(0, pos - 120), pos),
                  after: doc.sliceString(end, Math.min(doc.length, end + 120)),
                  coords: () => view.dom.isConnected && view.state.doc === snapshot ? view.coordsAtPos(pos) : null,
                  focus: () => view.focus(),
                })
                return true
              }
            }
            if (!keyBarState.current.ctrl || !['insertText', 'insertCompositionText'].includes(event.inputType) || !event.data || event.data.length !== 1) return false
            const mac = /Mac|iPhone|iPad|iPod/.test(navigator.platform)
            event.preventDefault()
            runScopeHandlers(view, new KeyboardEvent('keydown', { key: event.data.toLowerCase(), ctrlKey: !mac, metaKey: mac, shiftKey: keyBarState.current.shift }), 'editor')
            resetKeyBar()
            return true
          },
          // 댓글 하이라이트 클릭 → 스레드 팝업 (hotview의 handleClick과 같은 규칙)
          click(event) {
            const el = (event.target as HTMLElement | null)?.closest?.('[data-thread]')
            const id = el?.getAttribute('data-thread')
            if (!id) return false
            onCommentClickRef.current?.(id, event.clientX, event.clientY)
            return true
          },
          drop(event, view) {
            if (readOnly) return false
            const draggedPath = pathFromDrag(event.dataTransfer)
            if (!draggedPath) return false
            event.preventDefault()
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head
            view.dispatch({
              changes: { from: pos, insert: draggedPath },
              selection: { anchor: pos + draggedPath.length },
              scrollIntoView: true,
            })
            view.focus()
            return true
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.selectionSet && update.view.hasFocus) ensureCaret(update.view)
          if (update.docChanged) for (const session of contextSessions) session.map(update.changes)
          if (!update.docChanged) return
          if (!collab && update.transactions.every((tr) => tr.annotation(externalSync))) return
          if (sourceRef.current !== null) {
            sourceRef.current = patchSource(sourceRef.current, update.changes)
            onChangeRef.current(sourceRef.current)
          } else onChangeRef.current(update.state.doc.toString())
        }),
      ],
    })
    const view = new EditorView({ state, parent: container })
    viewRef.current = view
    const stopViewport = observeEditorViewport(container, () => ensureCaret(view))
    const unsubscribeLocale = subscribeUiLocale(() => view.dispatch({ effects: refreshCodeSearchLanguage() }))
    // 방금 만든 뷰에 지금 스레드를 흘려 넣는다 — 필드 초기값은 빈 목록이다
    if (commentThreadsRef.current.length > 0) view.dispatch({ effects: setCommentThreads.of(commentThreadsRef.current) })

    return () => {
      for (const session of contextSessions) session.target.dispose()
      stopViewport()
      unsubscribeLocale()
      view.destroy()
      viewRef.current = null
    }
    // 파일이 바뀌면 언어·lint 구성이 달라지므로 뷰를 새로 만든다 (문서 내용은 valueRef로 최신값 사용)
  }, [project, path, readOnly, serverLint, collab?.ydoc, lineOffset, databaseLinksEnabled, language, api])

  // 방을 처음 만든 클라이언트가 이미 로드해 둔 탭 내용으로 Y.Text를 시딩한다 (디스크 재조회 아님) —
  // 이미 누군가 협업 중이던 방이면 ytext가 비어 있지 않으므로 아무 일도 하지 않는다
  useEffect(() => {
    if (!collab || !collab.synced) return
    const ytext = collab.ydoc.getText(COLLAB_TEXT_KEY)
    if (ytext.length === 0 && valueRef.current) {
      collab.ydoc.transact(() => ytext.insert(0, valueRef.current), SEED_ORIGIN)
    }
    collab.markSeeded?.()
  }, [collab?.synced, collab?.ydoc])

  // 외부 갱신(파일 fetch 완료, 다른 세션의 변경 반영 등)을 에디터에 흘려넣는다.
  // 사용자가 입력한 변경은 updateListener → onChange → value로 돌아와 여기서 no-op이 된다.
  // collab 모드에서는 yCollab의 ySync가 이 역할을 대신하므로 건드리지 않는다.
  useEffect(() => {
    if (collab) return
    const view = viewRef.current
    if (!view) return
    const current = sourceRef.current ?? view.state.doc.toString()
    if (value !== current) {
      if (sourceRef.current !== null) sourceRef.current = value.replace(/\r\n?/g, '\n')
      view.dispatch({ changes: { from: 0, to: current.length, insert: value }, annotations: [externalSync.of(true), Transaction.addToHistory.of(false)] })
    }
  }, [value, collab])

  // 스레드 목록이 바뀌면 장식을 다시 푼다 — 문서 편집 쪽은 필드가 docChanged로 스스로 다시 푼다
  useEffect(() => {
    viewRef.current?.dispatch({ effects: setCommentThreads.of(commentThreads ?? []) })
  }, [commentThreads])

  useImperativeHandle(
    ref,
    () => ({
      prepareContextMenu(x, y) {
        const view = viewRef.current
        if (!view) return null
        const element = view.dom.ownerDocument.elementFromPoint?.(x, y)
        if (element?.closest('input, textarea, select, button, [role="dialog"], [role="menu"]')) return null
        let session: CodeContextSession
        session = prepareCodeContext(view, x, y, () => viewRef.current === view, () => contextSessionsRef.current.delete(session))
        contextSessionsRef.current.add(session)
        return session.target
      },
      startAnnotation() { if (viewRef.current) startAnnotation(viewRef.current) },
      getAnnotationIdentity(num) {
        const view = viewRef.current
        return view ? sourceAnnotationIdentity(view.state.doc.toString(), num) : null
      },
      findAnnotationNumber(identity) {
        const view = viewRef.current
        if (!view) return null
        const [num] = JSON.parse(identity) as [number]
        return sourceAnnotationIdentity(view.state.doc.toString(), num) === identity ? num : null
      },
      updateAnnotation(num, text) {
        const view = viewRef.current
        return view && !view.state.readOnly ? applyAnnotationContent(view, updateSourceAnnotation(view.state.doc.toString(), num, text)) : false
      },
      deleteAnnotation(num) {
        const view = viewRef.current
        return view && !view.state.readOnly ? applyAnnotationContent(view, deleteSourceAnnotation(view.state.doc.toString(), num)) : false
      },
      revealAnnotation(num) {
        const view = viewRef.current
        if (!view) return null
        const at = findSourceAnnotation(view.state.doc.toString(), num)
        if (at === null) return null
        view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) })
        const rect = view.coordsAtPos(at)
        return rect ? { x: rect.left, y: rect.bottom } : null
      },
      getViewAnchor() {
        const view = viewRef.current
        if (!view) return null
        const bounds = view.scrollDOM.getBoundingClientRect()
        const cursor = view.coordsAtPos(view.state.selection.main.head)
        const pos = cursor && cursor.top >= bounds.top && cursor.bottom <= bounds.bottom
          ? view.state.selection.main.head
          : view.lineBlockAtHeight(Math.max(0, bounds.top - view.documentTop)).from
        const line = view.state.doc.lineAt(pos)
        const top = view.documentTop + view.lineBlockAt(line.from).top
        return { line: line.number + lineOffset, offset: Math.max(0, top - bounds.top) }
      },
      restoreViewAnchor(anchor) {
        const view = viewRef.current
        if (!view) return false
        const line = view.state.doc.line(Math.max(1, Math.min(anchor.line - lineOffset, view.state.doc.lines)))
        if (view.state.selection.main.head !== line.from) view.dispatch({ selection: { anchor: line.from } })
        const offset = view.documentTop + view.lineBlockAt(line.from).top - view.scrollDOM.getBoundingClientRect().top
        if (Math.abs(offset - anchor.offset) > 1) view.scrollDOM.scrollTop += offset - anchor.offset
        return true
      },
      getSelectedText() {
        const view = viewRef.current
        if (!view) return null
        const sel = view.state.selection.main
        if (sel.empty) return null
        return view.state.sliceDoc(sel.from, sel.to)
      },
      getSelectedLineRange() {
        const view = viewRef.current
        if (!view) return null
        const sel = view.state.selection.main
        return { start: view.state.doc.lineAt(sel.from).number + lineOffset, end: view.state.doc.lineAt(sel.to).number + lineOffset }
      },
      openSearch(query?: string) {
        const view = viewRef.current
        if (!view) return
        // 검색어를 먼저 넣어야 한다 — openSearchPanel은 선택 텍스트가 없으면 지금 검색어를 그대로 쓴다
        if (query) view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: query })) })
        openSearchPanel(view)
      },
      revealLine(line: number, expectedContent: string) {
        const view = viewRef.current
        if (!view || view.state.doc.toString() !== expectedContent) return false
        const clamped = Math.max(1, Math.min(line - lineOffset, view.state.doc.lines))
        const info = view.state.doc.line(clamped)
        view.dispatch({
          selection: { anchor: info.from },
          effects: EditorView.scrollIntoView(info.from, { y: 'center' }),
        })
        view.focus()
        return true
      },
      getCommentAnchor() {
        const view = viewRef.current
        if (!view) return null
        const sel = view.state.selection.main
        return makeCommentAnchor(view.state.doc.toString(), sel.from, sel.to)
      },
      revealCommentAnchor(anchor: CommentAnchor) {
        const view = viewRef.current
        if (!view) return null
        const range = resolveCommentAnchor(view.state.doc.toString(), anchor)
        if (!range) return null
        view.dispatch({
          selection: { anchor: range.from },
          effects: EditorView.scrollIntoView(range.from, { y: 'center' }),
        })
        const coords = view.coordsAtPos(range.from)
        return coords ? { x: coords.left, y: coords.bottom } : null
      },
    }),
    [lineOffset],
  )

  // 찾기 패널이 Esc를 먹었으면 거기서 끊는다 — 흘려보내면 같은 Esc로 사이드바·터미널까지 닫힌다
  // (useOverlayDismiss는 window bubble 단계에서 듣는다)
  return (
    <div data-editor-body className="h-full w-full">
      <HoverTipLayer className="h-full w-full" placement="bottom">
        <div
          ref={containerRef}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && e.defaultPrevented) e.stopPropagation()
          }}
          className="h-full w-full overflow-hidden bg-surface-deep"
        />
      </HoverTipLayer>
      {mobileLayout && showMobileKeyBar && <MobileKeyBar
        ctrlActive={keyBarCtrl} shiftActive={keyBarShift}
        onToggleCtrl={() => setKeyBarCtrl(value => !value)} onToggleShift={() => setKeyBarShift(value => !value)}
        onEsc={() => {
          const view = viewRef.current
          if (view && !runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Escape' }), 'editor')) view.contentDOM.blur()
          resetKeyBar()
        }}
        onTab={() => runKey('Tab')}
        onArrow={direction => runKey({ up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' }[direction])}
        onUndo={readOnly ? undefined : () => runKey('z', true, false)}
        onRedo={readOnly ? undefined : () => runKey('z', true, true)} />}
    </div>
  )
})

export const CodePane = forwardRef<CodePaneHandle, CodePaneProps>(function CodePane(props, ref) {
  const key = codeLanguageKey(props.path)
  const [result, setResult] = useState<{ key: string; language: CodeLanguage } | { key: string; error: unknown }>()
  useEffect(() => {
    let active = true
    void loadCodeLanguage(props.path).then(language => { if (active) setResult({ key, language }) }, error => { if (active) setResult({ key, error }) })
    return () => { active = false }
  }, [key, props.path])
  const language = preparedCodeLanguage(props.path) ?? (result?.key === key && 'language' in result ? result.language : undefined)
  if (!language && result?.key === key && 'error' in result) throw result.error
  return language ? <PreparedCodePane {...props} language={language} ref={ref} /> : <div data-editor-body className="h-full w-full bg-surface-deep"><PanelLoading /></div>
})
