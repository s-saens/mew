import { useWorkspaceApi } from '../api/workspace-api-context'
import { remoteStorageName, scopedBrowserStorage } from '@mew/ui/browser-storage-scope'
import { ArrowUpRight, Download } from 'iconoir-react'
import { useI18n } from '../i18n'
import { pageRepresentative, documentPageLabel, documentPageTarget, remapPagePath, type DocumentPageMutation } from '../../shared/document-pages'
import { documentAbsolutePath, subscribeTitlePreviews, useTitlePreviews } from '../utils/document-title-preview'
import { uiText } from '@mew/ui/i18n-core'
import { canAutoFocusInput } from '@mew/ui'
import { useUiLocale } from '@mew/ui/i18n'
import { useTreeFolderMotion } from '../hooks/use-tree-folder-motion'
import { useTreePinnedSurface } from '../hooks/use-tree-pinned-surface'
import { useTreeMoveAnimation } from '../hooks/use-tree-move-animation'
import { useTreeTouchGesture } from '../hooks/use-tree-touch-gesture'
import type { SidebarCreateRequest } from '../hooks/use-sidebar-create'
import { writeBrowserStorage } from '@mew/ui/browser-storage'
import { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { TreeNode } from '../api/client'
import { ConfirmDialog, setPathDragData, useDialog, useUploadConfirmation } from '@mew/ui'
import { getBinding, matchesShortcut } from '@mew/shortcuts'
import { PresenceDots } from './PresenceDots'
import { CommandButtonMenu } from './CommandButtonMenu'
import { DownloadLink } from './DownloadLink'
import { FileActionMenu as ActionPopover } from './file-action-menu'
import { getTreeScroll, saveTreeScroll, setScrollSaveSuppressed } from '../utils/scrollMemory'
import { readFileClipboard, writeFileClipboard, type FileClipboard } from '../utils/fileClipboard'
import { clipboardFiles } from '../utils/clipboard-files'
import { SubprojectLink } from './subproject-link'
import { ProjectIcon } from './ProjectIcon'
import { FileTypeIcon, FolderTypeIcon } from './file-type-icon'
import { GitButton } from './GitButton'
import { VirtualTreeRows } from './virtual-tree-rows'
import { treeRowOffset } from '../utils/tree-geometry'
import { explorerSearchTree, type ExplorerSearch } from '../utils/explorer-search'
import { ExplorerSearchPreview } from './explorer-search-preview'
import { selectTreeItem, topLevelTreeItems, type TreeSelection, type TreeSelectionItem } from '../utils/tree-selection'
import type { PublicShare, PublicShareMode } from '../../shared/public-share'
import { PublicShareBadge, PublishingMenuItem } from './public-share-controls'
import { publicShareCopy } from './public-share-copy'
import { publicShareUrl } from '../utils/public-share-url'
import {
  dbGroupPathForChild,
  isDatabaseGroupNode,
  isDbGroupPath,
  partitionDocumentChildren,
  resolveOwnerDatabases,
} from '../utils/document-database-tree'
import {
  childrenForOpenDirs,
  visibleOpenDirectories,
  readTreeCenter,
  restoreTreeCenter,
  materializeTreePath,
  loadDirectoryChildren,
  saveDirectoryChildren,
  type DirectoryChildren,
  type TreePersistenceState,
} from '../utils/treePersistence'

export type { TreePersistenceState } from '../utils/treePersistence'

type EditingState =
  | { mode: 'rename'; path: string; type: 'file' | 'dir'; value: string; error?: string; busy?: boolean }
  | { mode: 'create-file' | 'create-folder'; parentPath: string; value: string; error?: string; busy?: boolean }
  | null

export type TreeOpenOptions = { preview?: boolean; forceNewTab?: boolean; replaceActive?: boolean }

type Focused = { path: string; type: 'file' | 'dir' } | null

type PopoverState = { path: string; type: 'file' | 'dir'; x: number; y: number } | null

interface NodeCtx {
  wikiLabel: string
  search?: ExplorerSearch
  searchPaths?: ReadonlyMap<string, string>
  project: string
  workspacePath?: string | null
  documentTitles: Readonly<Record<string, string>>
  confirmedRowTitles: WeakMap<TreeNode, string>
  documentPages: boolean
  openPage: (node: TreeNode, opts?: TreeOpenOptions) => void
  selectedPath: string | null
  openPaths?: ReadonlySet<string>
  openPageFiles: ReadonlyMap<string, string>
  focused: Focused
  selection: ReadonlySet<string>
  selectionWritable: boolean
  selectNode: (path: string, type: 'file' | 'dir', modifiers?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) => void
  menuPath: string | undefined
  openDirs: Set<string>
  editing: EditingState
  readOnly: boolean
  publicShares: ReadonlyMap<string, PublicShareMode> | null
  canUseCommands: boolean
  openProject?: (path: string) => void
  canOpenProjects: boolean
  presence: Record<string, string[]>
  /** 지연 로드한 폴더별 직접 자식. 값이 빈 배열이면 "불러왔지만 비어 있음"이다. */
  directoryChildren: DirectoryChildren
  loadingDirs: Set<string>
  /** 드롭 강조 중인 폴더 경로(''=루트). 이동 대상 미리보기 */
  dropDir: string | null
  onSelect: (path: string, opts?: TreeOpenOptions) => void
  toggleDir: (path: string) => void
  focusNode: (path: string, type: 'file' | 'dir') => void
  startRename: (path: string, type: 'file' | 'dir') => void
  startCreate: (parentPath: string, kind: 'file' | 'folder') => void
  requestDelete: (path: string, type: 'file' | 'dir') => void
  openPopover: (path: string, type: 'file' | 'dir', x: number, y: number, selectFirst?: boolean) => void
  setEditValue: (v: string) => void
  submitEdit: () => void
  cancelEdit: () => void
  // ── 드래그 이동 ──
  beginDrag: (path: string, type: 'file' | 'dir') => void
  endDrag: () => void
  canDropInto: (dir: string) => boolean
  onDragOverDir: (dir: string | null) => void
  onDropDir: (dir: string) => void
  /** 바깥(파일 탐색기)에서 끌어온 파일을 그 폴더에 업로드 */
  onDropFiles: (dir: string, files: FileList) => void
  openGit?: (path: string) => void
  documentsFolder?: { path: string; onOpen: () => void }
}

/**
 * 바깥에서 끌어온 파일인지 — dragover에서는 DataTransfer가 보호 모드라 `types`만 읽을 수 있다.
 * 사이드바 안에서 끄는 항목은 파일이 아니므로 이 목록에 'Files'가 없다.
 */
function hasExternalFiles(dt: DataTransfer | null | undefined): boolean {
  return dt ? Array.prototype.includes.call(dt.types, 'Files') : false
}

function parentOf(p: string): string {
  const i = p.lastIndexOf('/')
  return i === -1 ? '' : p.slice(0, i)
}

// MOC(Map of Content)는 파일명 그대로 목록에 섞이지 않는다 — 자기 폴더의 첫 줄에 지도 아이콘 +
// "Map Of Contents"로 고정된다. 정렬용 언더스코어를 붙인 _MOC.md도 같은 문서다
// (server/documents.ts·git.ts와 같은 규칙).
const MOC_FILE = /^_?MOC\.md$/i

function isMocNode(node: TreeNode): boolean {
  return node.type === 'file' && MOC_FILE.test(node.name)
}

function MapIcon({ size = 13 }: { size?: number }) {
  useUiLocale()
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6 9 3l6 3 6-3v15l-6 3-6-3-6 3Z" />
      <path d="M9 3v15" />
      <path d="M15 6v15" />
    </svg>
  )
}

function opensNewTab(event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) {
  return (event.ctrlKey || event.metaKey) && !event.shiftKey
}

function clickSelection(event: React.MouseEvent) {
  return event.altKey ? { ctrlKey: true, shiftKey: event.shiftKey } : event
}

function shouldOpenItem(event: React.MouseEvent) {
  return !(event.altKey || event.shiftKey || event.ctrlKey || event.metaKey)
}

// MOC 한 줄 — 파일명(MOC.md/_MOC.md) 대신 지도 아이콘 + "Map Of Contents"로, 그 폴더의 첫 항목에 고정한다.
// 어느 깊이에서든 같은 모양이라 "이 폴더의 입구"라는 뜻이 한눈에 읽힌다.
function MocItem({
  path,
  depth,
  active,
  opened = false,
  presenceColors,
  label = 'Map Of Contents',
  search,
  onSelect,
  selected,
  onPick,
  publicShare,
  onMenu,
}: {
  path: string
  depth: number
  active: boolean
  opened?: boolean
  presenceColors: string[]
  label?: string
  search?: ExplorerSearch
  onSelect: (path: string, opts?: TreeOpenOptions) => void
  selected: boolean
  onPick: (event: React.MouseEvent) => void
  publicShare?: PublicShareMode
  onMenu?: (x: number, y: number, selectFirst?: boolean) => void
}) {
  useUiLocale()
  const { ref: setTouchElement, ...touch } = useTreeTouchGesture({ enabled: !!onMenu, onMenu: (x, y) => onMenu?.(x, y, true), onDragCancel: () => {} })
  // Single click reuses the pane's preview tab; double click pins it.
  function openMap(pin = false) {
    onSelect(path, { preview: !pin })
  }
  return (
    <button
      type="button"
      data-path={path}
      data-tab-target
      data-selected={selected || undefined}
      aria-pressed={selected}
      aria-current={active ? 'page' : undefined}
      data-search-match={search?.paths.includes(path) || undefined}
      data-search-file={search?.paths.includes(path) ? path : undefined}
      ref={setTouchElement}
      onPointerDown={touch.onPointerDown}
      onContextMenu={event => { if (!onMenu) return; event.preventDefault(); event.stopPropagation(); if (!touch.isTouchInput()) onMenu(event.clientX, event.clientY) }}
      onClick={event => {
        if (touch.consumeClick() || event.detail > 1) return
        if (opensNewTab(event)) onSelect(path, { preview: false, forceNewTab: true })
        else {
          onPick(event)
          if (shouldOpenItem(event)) openMap()
        }
      }}
      onDoubleClick={event => { if (shouldOpenItem(event) && !touch.consumeClick()) openMap(true) }}
      title={path}
      className={`mb-0.5 flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-sm select-none focus-visible:outline-2 focus-visible:outline-accent ${
        selected ? 'bg-accent/20 hover:bg-accent/25 font-medium text-ink' : `hover:bg-surface-raised ${active ? 'bg-surface-raised font-medium text-ink' : opened ? 'bg-surface-raised/50 text-ink-secondary' : 'text-ink-secondary'}`
      }`}
      style={{ paddingLeft: `${depth * 14 + 8}px`, scrollMarginTop: treeRowOffset(depth) }}
    >
      <span data-open-icon className="flex shrink-0 cursor-pointer"><MapIcon size={14} /></span>
      <span className="min-w-0 flex-1 truncate">{search?.paths.includes(path) ? <mark className="rounded bg-accent/25 px-0.5 font-semibold text-ink">{label}</mark> : label}</span>
      <PresenceDots colors={presenceColors} />
      <PublicShareBadge mode={publicShare} />
    </button>
  )
}

/** 펼쳐 둔 폴더는 프로젝트마다 따로 기억한다 — 브라우저를 껐다 켜도 보던 모양 그대로 뜬다 */
const openDirsKey = (project: string) => `mew:tree-open:${project}`

/** 저장된 펼침 목록. 저장된 적이 없으면 null(= 처음 여는 프로젝트라 기본값을 쓴다) */
function loadOpenDirs(project: string): Set<string> | null {
  try {
    const raw = scopedBrowserStorage().getItem(openDirsKey(project))
    if (raw === null) return null
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? new Set(parsed.filter((p): p is string => typeof p === 'string')) : null
  } catch {
    return null
  }
}

// 만들거나 옮기는 데는 성공했는데 그 결과가 내 트리에는 안 뜰 때(숨김 목록·확장자 필터) 띄우는 안내.
// 조용히 아무 일도 없었던 것처럼 보이는 게 제일 나쁘다 — 파일은 디스크에 실제로 있다.
// owner·manager는 필터가 없어 이 안내를 볼 일이 없다 (server/reqAuth.ts의 seesEveryFile).
const notAllowed = () => uiText("권한이 없습니다")

function sanitizeSegment(input: string): string {
  return input.trim().replace(/[\\/]+/g, '-')
}

function InlineInput({
  value,
  onChange,
  onCommit,
  onCancel,
  error,
  placeholder,
  paddingLeft,
}: {
  value: string
  onChange: (v: string) => void
  onCommit: () => void
  onCancel: () => void
  error?: string
  placeholder?: string
  paddingLeft: number
}) {
  useUiLocale()
  const inputRef = useRef<HTMLInputElement>(null)
  const committedRef = useRef(false)

  useEffect(() => {
    if (canAutoFocusInput()) inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  // 서버가 에러를 돌려주면 재시도할 수 있도록 커밋 잠금을 푼다
  useEffect(() => {
    if (error) committedRef.current = false
  }, [error])

  return (
    <div style={{ paddingLeft }} className="py-0.5 pr-2">
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') {
            e.preventDefault()
            // 한글 등 IME 조합 확정용 Enter는 무시 — 조합 중 상태로 한 번, 실제 제출로 또
            // 한 번 발화되어 submitEdit이 중복 실행되는 것을 막는다 (keyCode 229는 구형 브라우저 호환)
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
            if (committedRef.current) return
            committedRef.current = true
            onCommit()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            onCancel()
          }
        }}
        onBlur={() => {
          // 포커스를 잃으면 취소가 아니라 커밋을 시도한다 — 모바일에서 엔터 키 이벤트가
          // 안정적으로 발화되지 않는 경우가 있어(키보드 자동 닫힘 등), blur를 곧 "완료 의도"로
          // 취급해야 "아무 반응 없음"으로 보이는 상황을 막을 수 있다. 값이 안 바뀐 경우엔
          // onCommit 내부에서 알아서 무동작 처리됨. 명시적 취소는 Escape로만 가능하다.
          if (committedRef.current) return
          committedRef.current = true
          onCommit()
        }}
        placeholder={placeholder}
        className="w-full rounded border border-accent bg-surface px-1.5 py-0.5 text-sm text-ink outline-none"
      />
      {error && <div className="select-text mt-0.5 text-xs text-danger">{error}</div>}
    </div>
  )
}


function TreeChildren({ depth, documentPages = false, children }: { depth: number; documentPages?: boolean; children: React.ReactNode }) {
  return <div className="relative">
    <span aria-hidden="true" data-tree-guide className="pointer-events-none absolute inset-y-0 z-10 w-px bg-edge-strong" style={{ left: depth * 14 + (documentPages ? 12 : 13) }} />
    {children}
  </div>
}

function TreeHeader({ depth, open, children }: { depth: number; open: boolean; children: React.ReactNode }) {
  return <div data-tree-sticky-depth={open ? depth : undefined} className={open ? 'sticky z-20 bg-surface-deep' : undefined} style={open ? { top: treeRowOffset(depth) } : undefined}>
    {children}
  </div>
}

type TreeRowProps = {
  node: TreeNode
  depth: number
  actions: React.RefObject<NodeCtx>
  readOnly: boolean
  documentPages: boolean
  isPage: boolean
  selected: boolean
  active: boolean
  opened?: boolean
  isMenuTarget: boolean
  isDropTarget: boolean
  matchPath?: string
  publicShare?: PublicShareMode
  presence?: string[]
  title?: string
  pageFile?: string
  hasChildren?: boolean
  open?: boolean
  hasLink?: boolean
  controls?: React.ReactNode
  children?: React.ReactNode
}

// Keep row props local. Only expanded rows need to receive a new subtree on each update.
const TreeRow = memo(function TreeRow({
  node, depth, actions, readOnly, documentPages, isPage, selected, active, opened, isMenuTarget,
  isDropTarget, matchPath, publicShare, presence, title, pageFile, hasChildren, open = false, hasLink, controls, children,
}: TreeRowProps) {
  useUiLocale()
  const searchProps = { 'data-search-match': matchPath ? true : undefined, 'data-search-file': matchPath }
  const highlight = (label: string) => matchPath ? <mark className="rounded bg-accent/25 px-0.5 font-semibold text-ink">{label}</mark> : label
  const touch = useTreeTouchGesture({
    enabled: !readOnly,
    onMenu: (x, y) => {
      actions.current.openPopover(node.path, node.type, x, y, true)
    },
    onDragCancel: () => actions.current.endDrag(),
  })

  // Single click opens a preview tab that the next single click replaces; double click pins it.
  function openItem(newTab: boolean, pin = false) {
    const options = newTab ? { preview: false, forceNewTab: true } : { preview: !pin }
    if (isPage) actions.current.openPage(node, options)
    else actions.current.onSelect(node.path, options)
  }

  function handleClick(event: React.MouseEvent) {
    if (touch.consumeClick() || event.detail > 1) return
    if ((isPage || node.type === 'file') && opensNewTab(event)) {
      openItem(true)
      return
    }
    actions.current.selectNode(node.path, node.type, clickSelection(event))
    if ((isPage || node.type === 'file') && shouldOpenItem(event)) openItem(false)
    else if (node.type === 'dir' && !documentPages && shouldOpenItem(event)) actions.current.toggleDir(node.path)
  }

  function handleDoubleClick(event: React.MouseEvent) {
    if (!shouldOpenItem(event) || touch.consumeClick()) return
    if (isPage || node.type === 'file') openItem(false, true)
  }

  function handleContextMenu(e: React.MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (touch.isTouchInput()) return
    actions.current.openPopover(node.path, node.type, e.clientX, e.clientY)
  }

  const holdHighlight = 'data-[touch-holding=true]:bg-surface-raised'
  const touchProps = {
    'data-menu-target': isMenuTarget || undefined,
    'data-selected': selected || undefined,
    'aria-pressed': selected,
    ref: touch.ref,
    onPointerDown: touch.onPointerDown,
    onContextMenu: handleContextMenu,
  }

  function handleDragStart(e: React.DragEvent) {
    if (actions.current.selection.has(node.path) && !actions.current.selectionWritable) { e.preventDefault(); return }
    // Touch uses its own 1s hold; reject an early browser-native drag takeover.
    if (touch.isTouchInput() && e.nativeEvent.isTrusted) {
      e.preventDefault()
      return
    }
    setPathDragData(e.dataTransfer, node.path, node.type)
    e.dataTransfer.setData('application/x-mew-project', actions.current.project)
    actions.current.beginDrag(node.path, node.type)
  }

  if (isDatabaseGroupNode(node)) {
    const db = node.databaseGroup
    const label = db.title || uiText('제목 없음')
    return <div className="group/db isolate" data-database-group={db.id}>
      <TreeHeader depth={depth} open={open}>
        <div className={`flex min-w-0 items-center rounded outline-accent -outline-offset-2 has-[[data-path]:focus-visible]:outline-2 ${selected ? 'bg-accent/20 hover:bg-accent/25' : `hover:bg-surface-raised ${active ? 'bg-surface-raised' : ''}`}`} style={{ paddingLeft: depth * 14 + 4 }}>
          {hasChildren ? <button type="button" aria-label={uiText('{p0} 하위 문서', { p0: label })} aria-expanded={open}
            onClick={() => { actions.current.toggleDir(node.path); actions.current.focusNode(node.path, 'dir') }} className="flex h-7 w-5 shrink-0 items-center justify-center rounded text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d={open ? 'm6 9 6 6 6-6' : 'm9 6 6 6-6 6'} /></svg>
          </button> : <span aria-hidden="true" data-document-leaf className="flex h-7 w-5 shrink-0 items-center justify-center text-ink-muted">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><circle cx="6" cy="6" r="2" /></svg>
          </span>}
          <button type="button" data-path={node.path} data-database-node={db.id} style={{ scrollMarginTop: treeRowOffset(depth) }}
            onClick={event => {
              if (event.detail > 1) return
              if (opensNewTab(event)) { actions.current.onSelect(db.ownerPath, { preview: false, forceNewTab: true }); return }
              actions.current.selectNode(node.path, 'dir', clickSelection(event))
              if (shouldOpenItem(event)) actions.current.onSelect(db.ownerPath, { preview: true })
            }}
            onDoubleClick={event => {
              if (!shouldOpenItem(event)) return
              actions.current.onSelect(db.ownerPath, { preview: false })
            }}
            aria-pressed={selected}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded py-1 pr-1 text-left text-sm text-ink select-none [-webkit-touch-callout:none] focus-visible:outline-none">
            <span data-open-icon className="flex shrink-0 cursor-pointer"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="shrink-0 text-ink-muted" aria-hidden="true"><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5" /><path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" /></svg></span>
            <span className="min-w-0 flex-1 truncate">{label}</span>
          </button>
        </div>
      </TreeHeader>
      {children}
    </div>
  }

  if (isPage) {
    const folder = node.type === 'dir'
    const label = title !== undefined ? title || uiText('제목 없음') : documentPageLabel(folder ? node.path : node.name) || (folder ? node.name : node.name.replace(/\.md$/i, ''))
    return <div className="group/page isolate" data-document-page={node.path}
      onDragOver={event => { if (hasExternalFiles(event.dataTransfer)) return; event.stopPropagation(); if (!actions.current.canDropInto(node.path)) { actions.current.onDragOverDir(null); return }; event.preventDefault(); actions.current.onDragOverDir(node.path) }}
      onDrop={event => { if (hasExternalFiles(event.dataTransfer)) return; event.preventDefault(); event.stopPropagation(); if (actions.current.canDropInto(node.path)) actions.current.onDropDir(node.path) }}>
      <TreeHeader depth={depth} open={open}>
        <div className={`flex min-w-0 items-center rounded outline-accent -outline-offset-2 has-[[data-path]:focus-visible]:outline-2 ${selected ? 'bg-accent/20 hover:bg-accent/25' : `hover:bg-surface-raised ${active ? 'bg-surface-raised' : opened ? 'bg-surface-raised/50' : ''}`} ${isDropTarget ? 'ring-1 ring-accent' : ''}`} style={{ paddingLeft: depth * 14 + 4 }}>
          {hasChildren ? <button type="button" aria-label={uiText('{p0} 하위 문서', { p0: label })} aria-expanded={open}
            onClick={() => { actions.current.toggleDir(node.path); actions.current.focusNode(node.path, 'dir') }} className="flex h-7 w-5 shrink-0 items-center justify-center rounded text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d={open ? 'm6 9 6 6 6-6' : 'm9 6 6 6-6 6'} /></svg>
          </button> : <span aria-hidden="true" data-document-leaf className="flex h-7 w-5 shrink-0 items-center justify-center text-ink-muted">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><circle cx="6" cy="6" r="2" /></svg>
          </span>}
          <button type="button" {...searchProps} aria-current={active ? 'page' : undefined} data-path={node.path} data-tab-target data-page-file={pageFile} style={{ scrollMarginTop: treeRowOffset(depth) }} draggable={!readOnly} onDragStart={handleDragStart} onDragEnd={() => actions.current.endDrag()}
            onClick={handleClick} onDoubleClick={handleDoubleClick} {...touchProps} className={`flex min-w-0 flex-1 items-center gap-1.5 rounded py-1 pr-1 text-left text-sm text-ink select-none [-webkit-touch-callout:none] focus-visible:outline-none ${holdHighlight} ${isMenuTarget && !selected ? 'bg-surface-raised' : ''}`}>
            <span data-open-icon className="flex shrink-0 cursor-pointer"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="shrink-0 text-ink-muted" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9ZM14 3v6h6M8 13h8M8 17h5" /></svg></span>
            <span className="min-w-0 flex-1 truncate">{highlight(label)}</span>
            <PresenceDots colors={presence ?? []} />
          </button>
          {!readOnly && <button type="button" aria-label={uiText('{p0}에 하위 문서 추가', { p0: label })}
            onClick={() => actions.current.startCreate(node.path, 'file')} className="mr-1 flex h-7 w-6 shrink-0 items-center justify-center rounded text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent sm:opacity-0 sm:group-hover/page:opacity-100 sm:group-focus-within/page:opacity-100">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          </button>}
          <PublicShareBadge mode={publicShare} className="mr-2" />
        </div>
      </TreeHeader>
      {children}
    </div>
  }

  if (node.type === 'file') {
    return (
      <div className="flex w-full items-center gap-0.5">
        <button
          type="button"
          {...searchProps}
          data-path={node.path}
          data-tab-target
          draggable={!readOnly}
          onDragStart={handleDragStart}
          onDragEnd={() => actions.current.endDrag()}
          onClick={handleClick}
          onDoubleClick={handleDoubleClick}
          aria-current={active ? 'page' : undefined}
          {...touchProps}
          className={`flex min-w-0 flex-1 items-center gap-1.5 rounded px-2 py-1 text-left text-sm select-none [-webkit-touch-callout:none] focus-visible:outline-2 focus-visible:outline-accent ${holdHighlight} data-[touch-dragging=true]:bg-accent/15 data-[touch-dragging=true]:ring-1 data-[touch-dragging=true]:ring-accent ${
            selected ? 'bg-accent/20 hover:bg-accent/25 font-medium' : `hover:bg-surface-raised ${active || isMenuTarget ? 'bg-surface-raised font-medium' : opened ? 'bg-surface-raised/50' : ''}`
          }`}
          style={{ paddingLeft: `${depth * 14 + 8}px`, scrollMarginTop: treeRowOffset(depth) }}
        >
          <span data-open-icon className="flex shrink-0 cursor-pointer"><FileTypeIcon name={node.path} /></span>
          <span className="min-w-0 flex-1 truncate">{highlight(title !== undefined ? `${title || uiText('제목 없음')}.md` : node.name)}</span>
          <PresenceDots colors={presence ?? []} />
          <PublicShareBadge mode={publicShare} />
        </button>
      </div>
    )
  }

  return (
    <div className="isolate"
      // 폴더(및 그 안의 파일)로 드롭하면 이 폴더로 이동한다. 자식 폴더는 자기 dragover에서
      // stopPropagation하므로, 하위 파일 위에서 놓으면 가장 가까운 폴더(=여기)가 대상이 된다.
      onDragOver={(e) => {
        // 바깥에서 끌어온 파일이면 이 폴더에 업로드, 사이드바 항목이면 이 폴더로 이동
        const external = hasExternalFiles(e.dataTransfer)
        e.stopPropagation()
        if (external ? readOnly : !actions.current.canDropInto(node.path)) { actions.current.onDragOverDir(null); return }
        e.preventDefault()
        e.dataTransfer.dropEffect = external ? 'copy' : 'move'
        actions.current.onDragOverDir(node.path)
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (hasExternalFiles(e.dataTransfer)) {
          if (readOnly) return
          actions.current.onDropFiles(node.path, e.dataTransfer.files)
          return
        }
        if (!actions.current.canDropInto(node.path)) return
        actions.current.onDropDir(node.path)
      }}
    >
      <TreeHeader depth={depth} open={open}>
        <div className="relative isolate flex w-full items-center gap-0.5">
          <button
            type="button"
            data-path={node.path}
            aria-expanded={open}
            draggable={!readOnly}
            onDragStart={handleDragStart}
            onDragEnd={() => actions.current.endDrag()}
            onClick={handleClick}
            onDoubleClick={handleDoubleClick}
            {...touchProps}
            className={`flex min-w-0 ${hasLink ? 'max-w-[calc(100%-28px)]' : 'flex-1'} items-center gap-1.5 rounded px-2 py-1 text-left text-sm font-medium text-ink-secondary select-none [-webkit-touch-callout:none] ${hasLink ? 'after:absolute after:inset-0 after:rounded' : ''} before:absolute before:inset-0 before:-z-10 before:rounded data-[touch-holding=true]:before:bg-surface-raised data-[touch-dragging=true]:before:bg-accent/15 data-[touch-dragging=true]:before:ring-1 data-[touch-dragging=true]:before:ring-accent ${selected ? 'hover:before:bg-accent/25' : 'hover:before:bg-surface-raised'} focus-visible:outline-none focus-visible:before:outline-2 focus-visible:before:outline-accent ${isDropTarget ? 'before:bg-accent/15 before:ring-1 before:ring-accent' : selected ? 'before:bg-accent/20' : isMenuTarget ? 'before:bg-surface-raised' : ''}`}
            style={{ paddingLeft: `${depth * 14 + 8}px`, scrollMarginTop: treeRowOffset(depth) }}
          >
            <span data-folder-toggle aria-hidden="true" className="relative z-10 flex shrink-0 items-center justify-center">
              {node.project && node.icon ? <ProjectIcon icon={node.icon} size={14} /> : <FolderTypeIcon open={open} />}
            </span>
            <span className="min-w-0 truncate">{node.name}</span>
            {node.project && (
              <span className="ml-1 rounded bg-accent/15 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-accent">
                Project
              </span>
            )}
          </button>
          {controls}
          <PublicShareBadge mode={publicShare} className="relative z-10 ml-auto mr-2" />
        </div>
      </TreeHeader>
      {children}
    </div>
  )
})

function Node({ node, depth, ctx, actions }: { node: TreeNode; depth: number; ctx: NodeCtx; actions: React.RefObject<NodeCtx> }) {
  const isPage = ctx.documentPages && !node.project && !isDatabaseGroupNode(node) && (node.type === 'dir' || /\.md$/i.test(node.name))
  const openFile = node.type === 'dir' ? ctx.openPageFiles.get(node.path) : undefined
  const loadedChildren = node.children ?? ctx.directoryChildren[node.path]
  const page = useMemo(() => {
    if (!isPage || node.type === 'file' && !node.databases?.length) return
    const all = loadedChildren ?? []
    const representative = node.type === 'dir' ? pageRepresentative(node.path, all) : undefined
    const rawChildren = node.type === 'dir' ? all.filter(child => child !== representative && !isMocNode(child)) : []
    const ownerDbs = resolveOwnerDatabases(representative?.databases, node.databases)
    const { children } = partitionDocumentChildren(node.path, representative?.path ?? node.rowPage?.path ?? openFile ?? node.path, rawChildren, ownerDbs)
    return { representative, children }
  }, [isPage, node, loadedChildren, openFile])

  const renameEditing = ctx.editing?.mode === 'rename' && ctx.editing.path === node.path ? ctx.editing : null
  if (renameEditing) {
    return (
      <InlineInput
        value={renameEditing.value}
        onChange={ctx.setEditValue}
        onCommit={ctx.submitEdit}
        onCancel={ctx.cancelEdit}
        error={renameEditing.error}
        paddingLeft={depth * 14 + 8}
      />
    )
  }

  const pageFile = isPage ? page?.representative?.path ?? node.rowPage?.path ?? openFile : undefined
  const file = pageFile ?? node.path
  const props = {
    node, depth, actions, isPage, documentPages: ctx.documentPages,
    readOnly: ctx.readOnly || node.editable === false,
    selected: ctx.selection.has(node.path),
    active: node.path === ctx.selectedPath || file === ctx.selectedPath,
    opened: ctx.openPaths?.has(file),
    isMenuTarget: ctx.menuPath === node.path,
    isDropTarget: ctx.dropDir === node.path,
    matchPath: ctx.searchPaths?.get(node.path),
    publicShare: ctx.publicShares ? ctx.publicShares.get(node.path) : node.publicShare,
    presence: ctx.presence[file],
  }
  if (isDatabaseGroupNode(node)) {
    const rows = node.children ?? []
    const hasChildren = rows.length > 0
    const open = hasChildren && ctx.openDirs.has(node.path)
    return <TreeRow {...props} hasChildren={hasChildren} open={open}>
      {open && <TreeChildren depth={depth} documentPages>
        <NodeList nodes={rows} depth={depth + 1} ctx={ctx} />
      </TreeChildren>}
    </TreeRow>
  }
  if (isPage) {
    const children = page?.children ?? []
    const hasChildren = (node.type === 'dir' && loadedChildren === undefined) || children.length > 0
    const open = hasChildren && ctx.openDirs.has(node.path)
    const title = ctx.documentTitles[file] ?? ctx.documentTitles[node.path] ?? ctx.confirmedRowTitles.get(node) ?? node.rowPage?.title ?? page?.representative?.rowPage?.title
    const creating = ctx.editing?.mode === 'create-file' && ctx.editing.parentPath === node.path ? ctx.editing : null
    const subtree = (open || creating) && <TreeChildren depth={depth} documentPages>
      {creating && <InlineInput value={creating.value} onChange={ctx.setEditValue} onCommit={ctx.submitEdit} onCancel={ctx.cancelEdit} error={creating.error} placeholder={uiText('새 문서 이름')} paddingLeft={(depth + 1) * 14 + 24} />}
      {open && <>
        {ctx.loadingDirs.has(node.path) && loadedChildren === undefined && <div className="py-1 text-xs text-ink-muted" style={{ paddingLeft: (depth + 1) * 14 + 24 }}>{uiText('불러오는 중…')}</div>}
        <NodeList nodes={children} depth={depth + 1} ctx={ctx} />
      </>}
    </TreeChildren>
    return <TreeRow {...props} title={title} pageFile={pageFile} hasChildren={hasChildren} open={open}>{subtree}</TreeRow>
  }

  if (node.type === 'file') return <TreeRow {...props} title={ctx.documentTitles[node.path]} />

  const projectLink = node.project && ctx.openProject !== undefined
  const hasLink = projectLink || node.path === ctx.documentsFolder?.path
  const controls = (hasLink || node.git || node.project) && <>
    {projectLink && <SubprojectLink name={node.name} unavailable={!ctx.canOpenProjects}
      className="relative z-10" data-subproject-link={node.path} onClick={() => ctx.openProject?.(node.path)} />}
    {node.path === ctx.documentsFolder?.path && <button type="button"
      aria-label={ctx.wikiLabel} data-tip={ctx.wikiLabel} data-documents-link
      onClick={ctx.documentsFolder.onOpen}
      className="relative z-10 mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-surface-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
      <ArrowUpRight width={14} height={14} aria-hidden="true" />
    </button>}
    {node.git && !projectLink && ctx.openGit && <span className="relative z-10 flex shrink-0"><GitButton onClick={() => ctx.openGit?.(node.path)} title={uiText("{p0} Git 열기", { p0: node.name })} /></span>}
    {node.project && !projectLink && ctx.canUseCommands && <span className="relative z-10 flex shrink-0"><CommandButtonMenu project={ctx.project} directory={node.path} workspacePath={ctx.workspacePath ?? undefined} /></span>}
  </>
  const isOpen = ctx.openDirs.has(node.path)
  if (!isOpen) return <TreeRow {...props} hasLink={hasLink} controls={controls} />
  // 이 폴더의 MOC는 파일 목록에서 빼고, 펼쳤을 때 맨 첫 줄에 따로 세운다
  const nodeChildren = loadedChildren
  const rawDocuments = ctx.documentsFolder && (node.path === ctx.documentsFolder.path || node.path.startsWith(`${ctx.documentsFolder.path}/`))
  const moc = rawDocuments ? null : nodeChildren?.find(isMocNode) ?? null
  const children = moc ? nodeChildren?.filter((c) => !isMocNode(c)) : nodeChildren
  const createEditing =
    (ctx.editing?.mode === 'create-file' || ctx.editing?.mode === 'create-folder') && ctx.editing.parentPath === node.path
      ? ctx.editing
      : null

  const subtree = (
    <TreeChildren depth={depth}>
      {moc && (
        <MocItem
          path={moc.path}
          depth={depth + 1}
          active={moc.path === ctx.selectedPath}
          opened={ctx.openPaths?.has(moc.path)}
          presenceColors={ctx.presence[moc.path] ?? []}
          onSelect={ctx.onSelect}
          selected={ctx.selection.has(moc.path)}
          onPick={event => ctx.selectNode(moc.path, 'file', clickSelection(event))}
          search={ctx.search}
          publicShare={ctx.publicShares ? ctx.publicShares.get(moc.path) : moc.publicShare}
          onMenu={ctx.readOnly ? undefined : (x, y, selectFirst) => ctx.openPopover(moc.path, 'file', x, y, selectFirst)}
        />
      )}
      {createEditing && (
        <InlineInput
          value={createEditing.value}
          onChange={ctx.setEditValue}
          onCommit={ctx.submitEdit}
          onCancel={ctx.cancelEdit}
          error={createEditing.error}
          placeholder={createEditing.mode === 'create-folder' ? uiText("새 폴더 이름") : uiText("새 파일 이름")}
          paddingLeft={(depth + 1) * 14 + 8}
        />
      )}
      {ctx.loadingDirs.has(node.path) && nodeChildren === undefined && (
        <div className="py-1 text-xs text-ink-muted" style={{ paddingLeft: (depth + 1) * 14 + 8 }}>{uiText("불러오는 중…")}</div>
      )}
      {children && <NodeList nodes={children} depth={depth + 1} ctx={ctx} />}
    </TreeChildren>
  )
  return <TreeRow {...props} hasLink={hasLink} controls={controls} open>{subtree}</TreeRow>
}

function findTreeNode(nodes: readonly TreeNode[], targetPath: string, cache: DirectoryChildren): TreeNode | undefined {
  for (const node of nodes) {
    if (node.path === targetPath) return node
    if (node.type !== 'dir' || !targetPath.startsWith(node.path + '/')) continue
    const children = node.children ?? cache[node.path]
    if (children) {
      const found = findTreeNode(children, targetPath, cache)
      if (found) return found
    }
  }
  return undefined
}

function NodeList({ nodes, depth, ctx }: { nodes: TreeNode[]; depth: number; ctx: NodeCtx }) {
  // Event handlers on reused rows must see the latest selection, permissions and callbacks.
  const actions = useRef(ctx)
  useLayoutEffect(() => { actions.current = ctx })
  const groups = useMemo(() => {
    const result: TreeNode[][] = []
    let run: TreeNode[] | undefined
    for (const node of nodes) {
      // A Markdown file can expand into database groups and needs a variable-height wrapper.
      if (ctx.openDirs.has(node.path)) {
        run = undefined
        result.push([node])
      } else {
        if (!run) {
          run = []
          result.push(run)
        }
        run.push(node)
      }
    }
    return result
  }, [nodes, ctx.openDirs])
  const editingPath = ctx.editing?.mode === 'rename' ? ctx.editing.path : ctx.editing?.parentPath
  return <>{groups.flatMap(group => group.length >= 64 && (!editingPath || !group.some(node => node.path === editingPath))
    ? <VirtualTreeRows key={group[0].path} nodes={group} pinned={[ctx.focused?.path, ctx.menuPath]}
        render={node => <Node node={node} depth={depth} ctx={ctx} actions={actions} />} />
    : group.map(node => <Node key={node.path} node={node} depth={depth} ctx={ctx} actions={actions} />))}</>
}

export function FileTree({
  tree,
  search,
  project,
  stateKey,
  accountState,
  onAccountStateChange,
  workspacePath = null,
  documentsPath,
  rootPath = '',
  onDirectoryFocus,
  createRequest,
  onCreateRequestHandled,
  selectedPath,
  openPaths,
  readOnly,
  canUseCommands = false,
  onOpenProject,
  canOpenProjects = false,
  canManagePublicShares = false,
  canUseGit = false,
  compact = false,
  roots,
  onOpenGraph,
  documentPages = false,
  documentsFolder,
  onPageMutation,
  onBeforePageMutation,
  commands,
  loadChildren,
  treeInvalidation,
  refreshSignal = 0,
  newFileSignal,
  revealSignal,
  revealOnMount = false,
  selectOnMount = null,
  onShowInFileBrowser,
  onRevealHandled,
  presence,
  onSelect,
  onFileCreated,
  onFolderCreated,
  onRenamed,
  onDeleted,
  onNotice,
  onOpenGit,
}: {
  tree: TreeNode[]
  search?: ExplorerSearch
  /** 펼친 폴더·스크롤을 프로젝트별로 기억하는 열쇠 (이 컴포넌트는 key={project}로 갈아 끼워진다) */
  project: string
  /** API 프로젝트명과 별개로, 트리 UI 상태를 구분하는 열쇠. */
  stateKey?: string
  /** 로그인 계정에서 복원한 폴더·스크롤 상태. 없으면 기존 브라우저 저장값을 최초 이관 원본으로 쓴다. */
  accountState?: TreePersistenceState
  onAccountStateChange?: (state: TreePersistenceState) => void
  /** 다른 루트 프로젝트로 붙여넣을 때 원본을 다시 찾는 절대경로. */
  workspacePath?: string | null
  documentsPath?: string
  /** Project-relative directory represented by this tree's top level. */
  rootPath?: string
  onDirectoryFocus?: (parentPath: string) => void
  createRequest?: SidebarCreateRequest | null
  onCreateRequestHandled?: () => void
  selectedPath: string | null
  openPaths?: ReadonlySet<string>
  readOnly: boolean
  canUseCommands?: boolean
  /** Treat marked directories as navigation boundaries instead of expandable folders. */
  onOpenProject?: (path: string) => void
  canOpenProjects?: boolean
  canManagePublicShares?: boolean
  canUseGit?: boolean
  /** 다른 트리 안에 넣을 때 독립 스크롤을 숨긴다. */
  compact?: boolean
  /** 검색창 아래에 서는 Documents/프로젝트 가상 폴더 */
  roots?: React.ReactNode
  /** Docs root only: graph entry above its MOC. */
  onOpenGraph?: () => void
  documentPages?: boolean
  /** Pinned filesystem folder with a separate Documents navigation action. */
  documentsFolder?: { path: string; onOpen: () => void }
  onBeforePageMutation?: (scope?: string) => Promise<void | (() => void)>
  onPageMutation?: (result: DocumentPageMutation, project: string) => void | Promise<void>
  /** 파일 목록 흐름에 끼우는 루트 프로젝트 명령 등 추가 항목 */
  commands?: React.ReactNode
  /** 폴더를 펼칠 때 해당 폴더의 직접 자식만 불러온다. 없으면 기존 완전 트리처럼 동작한다. */
  loadChildren?: (path: string) => Promise<TreeNode[]>
  /** watcher가 알려 준 영향 부모만 자식 캐시를 다시 읽는다. */
  treeInvalidation?: { n: number; project: string; version: number; parents: string[] }
  refreshSignal?: number
  /** Alt+N — 새 파일 이름 입력 열기. parentPath가 null이면 트리의 선택 항목 기준 */
  newFileSignal: { n: number; parentPath: string | null }
  /** 오를 때마다 지금 문서 자리를 다시 드러낸다 — 이미 열린 탭을 다시 눌렀을 때도 반응하려고 신호로 받는다 */
  revealSignal: number
  /** 탭 클릭으로 닫혀 있던 트리를 여는 경우 초기 복원보다 파일 위치 표시를 우선한다. */
  revealOnMount?: boolean
  selectOnMount?: Focused
  onShowInFileBrowser?: (path: string, type: 'file' | 'dir') => void
  onRevealHandled?: () => void
  presence: Record<string, string[]>
  onSelect: (path: string, opts?: TreeOpenOptions) => void
  onFileCreated: (relPath: string) => void
  onFolderCreated: () => void
  onRenamed: (oldPath: string, newPath: string, type: 'file' | 'dir') => void
  onDeleted: (path: string, type: 'file' | 'dir') => void
  /** member+ 전용 — 눈/연필 아이콘으로 게스트 열람/편집 규칙을 바꾼 뒤 트리를 다시 불러오도록 호출 */
  onGuestAccessChanged?: () => void
  /** 흐름을 끊지 않는 짧은 안내(토스트) — 실패는 아니지만 말해줘야 하는 것들 */
  onNotice: (message: string) => void
  /** 저장소 폴더의 Git 워크벤치 가상 탭을 연다. */
  onOpenGit?: (path: string) => void
}) {
  const { fetchPublicShare, listPublicShares, createSubproject, initializeGitRepository, mutateDocumentPage, copyFile, deleteFile, renamePath, createNewDocument, createFolder, copyInto, uploadInto, downloadUrl } = useWorkspaceApi()
  const { t, locale } = useI18n()
  const persistedProject = stateKey ?? project
  const searchActive = search !== undefined
  const titleDrafts = useTitlePreviews()
  const titleRoot = workspacePath ? documentAbsolutePath(workspacePath, documentsPath, project, '') : ''
  const documentTitles = useMemo(() => Object.fromEntries(Object.entries(titleDrafts).filter(([path]) => titleRoot && path.startsWith(titleRoot)).map(([path, preview]) => [path.slice(titleRoot.length), preview.title])), [titleDrafts, titleRoot])
  const [focused, setFocused] = useState<Focused>(null)
  const [selection, setSelection] = useState<TreeSelection>(() => ({ paths: new Set(), anchor: null }))
  const [openDirs, setOpenDirs] = useState<Set<string>>(() => new Set(accountState?.openDirs ?? loadOpenDirs(persistedProject) ?? []))
  // 로그인 계정은 서버 상태를 우선하고, 서버 상태가 아직 없을 때만 이 브라우저의 기존 캐시를 이관한다.
  // 게스트는 예전에 더 넓은 권한으로 본 파일명이 남지 않도록 자식 목록을 디스크에 저장하지 않는다.
  const persistsDirectoryChildren = onAccountStateChange !== undefined
  const onAccountStateChangeRef = useRef(onAccountStateChange)
  onAccountStateChangeRef.current = onAccountStateChange
  const [directoryChildren, setDirectoryChildren] = useState<DirectoryChildren>(() => (
    accountState?.directoryChildren ?? (persistsDirectoryChildren ? loadDirectoryChildren(persistedProject) : {})
  ))
  const creatingProjectRef = useRef(false)
  const [creatingProject, setCreatingProject] = useState(false)
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(new Set())
  const directoryChildrenRef = useRef(directoryChildren)
  directoryChildrenRef.current = directoryChildren
  const loadingDirsRef = useRef(loadingDirs)
  loadingDirsRef.current = loadingDirs
  // 빈 펼침 목록도 복원 상태다. 처음 표시할 때 활성 문서로 덮어쓰지 않는다.
  const [hadSavedOpenDirs] = useState(() => accountState !== undefined || loadOpenDirs(persistedProject) !== null)
  const [editing, setEditing] = useState<EditingState>(null)
  const [popover, setPopover] = useState<PopoverState>(null)
  const [publicShares, setPublicShares] = useState<Map<string, PublicShareMode> | null>(null)
  const [shareRefresh, setShareRefresh] = useState(0)
  const shareRevision = useRef(0)
  useEffect(() => {
    if (!canManagePublicShares) { setPublicShares(null); return }
    const controller = new AbortController()
    const revision = shareRevision.current
    void listPublicShares(project, controller.signal).then(shares => {
      if (!controller.signal.aborted && shareRevision.current === revision) setPublicShares(new Map(shares.map(share => [share.path, share.mode])))
    }).catch(() => {})
    return () => controller.abort()
  }, [project, canManagePublicShares, refreshSignal, treeInvalidation, shareRefresh, listPublicShares])
  const publicShareChanged = (target: string, share: PublicShare | null) => {
    shareRevision.current++
    setPublicShares(current => {
      const next = new Map(current ?? [])
      if (!current) {
        const visit = (nodes: TreeNode[]) => nodes.forEach(node => { if (node.publicShare) next.set(node.path, node.publicShare); if (node.children) visit(node.children) })
        visit(tree)
        Object.values(directoryChildren).forEach(visit)
      }
      if (share) next.set(target, share.mode)
      else next.delete(target)
      return next
    })
    setShareRefresh(value => value + 1)
  }
  const copyPublicLink = async (target: string) => {
    const copy = publicShareCopy[locale]
    let url: string
    try {
      const share = await fetchPublicShare(project, target)
      if (!share) return
      url = publicShareUrl(share.url)
    } catch { onNotice(copy.linkUnavailable); return }
    try { await navigator.clipboard.writeText(url); onNotice(copy.copied) } catch { onNotice(`${copy.copyFailed} ${url}`) }
  }
  const [deleteTarget, setDeleteTarget] = useState<TreeSelectionItem[] | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [clipboard, setClipboardState] = useState<FileClipboard>(() => readFileClipboard())
  const pasteInFlight = useRef(false)
  const [dropDir, setDropDir] = useState<string | null>(null)
  const setClipboard = useCallback((value: FileClipboard) => {
    writeFileClipboard(value)
    setClipboardState(value)
  }, [])
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const list = listRef.current!
    const update = (event: KeyboardEvent | PointerEvent) => {
      list.toggleAttribute('data-new-tab', opensNewTab(event))
    }
    const clear = () => list.removeAttribute('data-new-tab')
    window.addEventListener('keydown', update, true)
    window.addEventListener('keyup', update, true)
    list.addEventListener('pointerenter', update)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', update, true)
      window.removeEventListener('keyup', update, true)
      list.removeEventListener('pointerenter', update)
      window.removeEventListener('blur', clear)
    }
  }, [])
  const captureMove = useTreeMoveAnimation(listRef)
  const treeScrollRef = useRef(accountState?.scrollTop ?? getTreeScroll(persistedProject) ?? 0)
  const centerAnchorRef = useRef(accountState?.centerAnchor)
  const restoringScrollRef = useRef(!compact)
  const pageOpenSequence = useRef(0)
  useEffect(() => () => { pageOpenSequence.current++ }, [persistedProject])
  const revealRequestRef = useRef({
    selectedPath, revealSignal, item: selectOnMount, pending: !!selectOnMount || revealOnMount || (!compact && !hadSavedOpenDirs),
  })
  const onRevealHandledRef = useRef(onRevealHandled)
  onRevealHandledRef.current = onRevealHandled
  const recordCenter = useEffectEvent((list: HTMLElement) => {
    if (!list.clientHeight || !onAccountStateChange) return
    centerAnchorRef.current = readTreeCenter(list)
    onAccountStateChange({
      openDirs: [...openDirs], scrollTop: treeScrollRef.current, centerAnchor: centerAnchorRef.current,
      directoryChildren: childrenForOpenDirs(openDirs, directoryChildrenRef.current),
    })
  })
  // 팝오버의 "업로드"는 파일 선택창을 띄워야 해서 클릭 시점의 대상 폴더를 잠깐 들고 있는다
  const uploadInputRef = useRef<HTMLInputElement>(null)
  const uploadDirRef = useRef('')
  function triggerUpload(dir: string) {
    uploadDirRef.current = dir
    uploadInputRef.current?.click()
  }
  async function makeSubproject(dir: string) {
    if (creatingProjectRef.current) return
    creatingProjectRef.current = true
    setCreatingProject(true)
    try {
      await createSubproject(dir, project)
      // The marker changes the folder row in its parent, not only its own contents.
      requestDir(parentOf(dir), true)
      if (openDirs.has(dir)) requestDir(dir, true)
      onFolderCreated()
      onNotice(uiText("{p0}: 하위 프로젝트로 지정했습니다", { p0: dir }))
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err))
    } finally {
      creatingProjectRef.current = false
      setCreatingProject(false)
    }
  }
  const dialogs = useDialog()
  const { selectUploads, dialog: uploadDialog } = useUploadConfirmation()
  async function initGit(dir: string) {
    const shown = dir || uiText("프로젝트 루트")
    if (!(await dialogs.confirm({ message: uiText("이 폴더를 Git 저장소로 초기화할까요?"), detail: shown, confirmLabel: uiText("Git 초기화") }))) return
    void initializeGitRepository(dir, project)
      .then(() => {
        onNotice(uiText("{p0}: Git 저장소를 만들었습니다", { p0: shown }))
        onFolderCreated()
      })
      .catch((err: unknown) => onNotice(err instanceof Error ? err.message : String(err)))
  }
  // 빈 영역 롱프레스(모바일) — Node의 onTouchStart와 같은 500ms 타이머 패턴
  const rootLongPressTimer = useRef<number | null>(null)
  function clearRootLongPress() {
    if (rootLongPressTimer.current !== null) {
      window.clearTimeout(rootLongPressTimer.current)
      rootLongPressTimer.current = null
    }
  }
  // 드래그 중인 항목 — dragover가 초당 여러 번 발화하므로 상태 대신 ref로 들고 다닌다
  const draggingRef = useRef<TreeSelectionItem[] | null>(null)
  const previousRootRef = useRef<TreeNode[] | null>(null)
  const pendingDirsRef = useRef(new Map<string, { promise: Promise<TreeNode[] | undefined>; dirty: boolean }>())
  const mountedTreeRef = useRef(true)
  const revalidatedRestoredChildrenRef = useRef(new Set<string>())
  const lastTreeInvalidationRef = useRef(0)
  const lastRefreshSignalRef = useRef(refreshSignal)
  // Alt+N — 0으로 초기화(마운트 시점 값이 아니라): 사이드바가 닫힌 채 Alt+N을 누르면
  // 신호가 먼저 오르고 이 컴포넌트가 그 뒤에 마운트되므로, 마운트 직후에도 처리해야 한다
  const lastHandledNewFileSignal = useRef(0)

  useEffect(() => {
    if (newFileSignal.n === lastHandledNewFileSignal.current) return
    lastHandledNewFileSignal.current = newFileSignal.n
    const parent =
      newFileSignal.parentPath ?? (focused ? (focused.type === 'dir' ? focused.path : parentOf(focused.path)) : '')
    startCreate(parent, 'file')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 신호가 오를 때만 실행하는 이벤트성 이펙트
  }, [newFileSignal])

  const handledCreateRequest = useRef<SidebarCreateRequest | null>(null)
  useEffect(() => {
    if (!createRequest || handledCreateRequest.current === createRequest) return
    handledCreateRequest.current = createRequest
    startCreate(createRequest.parentPath, createRequest.kind)
    onCreateRequestHandled?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Each request is consumed once, including StrictMode.
  }, [createRequest])

  useEffect(() => {
    writeBrowserStorage(openDirsKey(persistedProject), JSON.stringify([...openDirs]))
  }, [openDirs, persistedProject])

  useEffect(() => {
    if (!persistsDirectoryChildren) return
    const savedChildren = childrenForOpenDirs(openDirs, directoryChildren)
    onAccountStateChangeRef.current?.({ openDirs: [...openDirs], scrollTop: treeScrollRef.current, centerAnchor: centerAnchorRef.current, directoryChildren: savedChildren })

    // Cache writes check the browser's entire storage budget. Coalesce the opening
    // and listing updates after motion, keeping the workspace snapshot immediate.
    const scope = remoteStorageName(persistedProject)
    const flush = () => {
      window.clearTimeout(timer)
      window.removeEventListener('pagehide', flush)
      if (remoteStorageName(persistedProject) === scope) saveDirectoryChildren(persistedProject, savedChildren)
    }
    const timer = window.setTimeout(flush, 200)
    window.addEventListener('pagehide', flush)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pagehide', flush)
    }
  }, [directoryChildren, openDirs, persistedProject, persistsDirectoryChildren])

  // Nested Docs/project trees share this scroll surface. Keep the center stable while
  // their asynchronous rows arrive, but yield immediately to user navigation.
  useLayoutEffect(() => {
    const list = listRef.current
    if (compact || searchActive || !list) return
    let frame = 0
    let pending = 0
    const flush = () => {
      if (!pending) return
      window.clearTimeout(pending)
      pending = 0
      recordCenter(list)
    }
    const record = () => {
      if (restoringScrollRef.current || !list.clientHeight) return
      treeScrollRef.current = list.scrollTop
      centerAnchorRef.current = undefined
      saveTreeScroll(persistedProject, list.scrollTop)
      // Keep full tree snapshots and application rerenders out of the scroll loop.
      if (!onAccountStateChangeRef.current) return
      window.clearTimeout(pending)
      pending = window.setTimeout(flush, 120)
    }
    const restore = () => {
      if (!restoringScrollRef.current) { record(); return }
      if (!centerAnchorRef.current || !restoreTreeCenter(list, centerAnchorRef.current)) {
        list.scrollTop = treeScrollRef.current
      }
    }
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(restore) }
    const stop = () => { restoringScrollRef.current = false }
    list.addEventListener('scroll', record, { passive: true })
    // Commit the outgoing position before a scope switch, search or navigation.
    for (const event of ['pointerdown', 'keydown', 'pagehide']) window.addEventListener(event, flush, true)
    list.addEventListener('mew:tree-reveal', stop)
    const mutations = new MutationObserver(schedule)
    mutations.observe(list, { childList: true, subtree: true })
    const resize = new ResizeObserver(schedule)
    resize.observe(list)
    for (const event of ['wheel', 'pointerdown', 'touchstart', 'keydown', 'mew:scrollbar-drag-start']) list.addEventListener(event, stop, { passive: true })
    restore()
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(pending)
      list.removeEventListener('scroll', record)
      for (const event of ['pointerdown', 'keydown', 'pagehide']) window.removeEventListener(event, flush, true)
      mutations.disconnect()
      resize.disconnect()
      list.removeEventListener('mew:tree-reveal', stop)
      for (const event of ['wheel', 'pointerdown', 'touchstart', 'keydown', 'mew:scrollbar-drag-start']) list.removeEventListener(event, stop)
    }
  }, [compact, searchActive, persistedProject])

  const treeReady = tree.length > 0
  // 파일 선택·탭 재선택은 일회성 요청이다. 완료·취소 뒤 목록 갱신으로 다시 실행하지 않는다.
  // 초기 복원은 저장 상태를 유지하되, 닫힌 트리를 탭 클릭으로 열었다면 요청을 이어받는다.
  useEffect(() => {
    const previous = revealRequestRef.current
    if (searchActive) {
      // A scope switch clears search after the Files tree mounts. Keep its requested selection.
      if (previous.item && previous.selectedPath === selectedPath && previous.revealSignal === revealSignal) return
      revealRequestRef.current = { selectedPath, revealSignal, item: null, pending: previous.revealSignal !== revealSignal }
      return
    }
    if (previous.selectedPath !== selectedPath || previous.revealSignal !== revealSignal) {
      revealRequestRef.current = { selectedPath, revealSignal, item: null, pending: true }
    }
    const request = revealRequestRef.current
    const path = request.item?.path ?? selectedPath
    if (!request.pending || !path || !treeReady) return
    restoringScrollRef.current = false
    const list = listRef.current
    if (!list) return
    // Documents의 바깥 트리도 초기 중앙 위치 보정을 끝내야 한다.
    list.dispatchEvent(new Event('mew:tree-reveal', { bubbles: true }))
    const targetParent = parentOf(documentPages ? documentPageTarget(path) : path)
    ensureOpenChain(targetParent)
    const expandDbGroupForPath = () => {
      if (!documentPages) return
      const target = documentPageTarget(path)
      const parentEntries = targetParent ? directoryChildrenRef.current[targetParent] : tree
      if (!parentEntries) return
      const ownerNode = targetParent ? findTreeNode(tree, targetParent, directoryChildrenRef.current) : undefined
      const rep = targetParent ? pageRepresentative(targetParent, parentEntries) : undefined
      const ownerDbs = resolveOwnerDatabases(rep?.databases, ownerNode?.databases ?? (targetParent === '' ? rootMoc?.databases : undefined))
      const child = parentEntries.find(entry => entry.path === target)
      const group = dbGroupPathForChild(targetParent, child, ownerDbs)
      if (group) setOpenDirs(prev => prev.has(group) ? prev : new Set([...prev, group]))
    }
    expandDbGroupForPath()
    // 지연 로딩된 자식이 실제로 나타날 때까지 기다린다. 캐시 갱신마다 재스크롤하지 않는다.
    let raf = 0
    const stop = () => {
      if (!request.pending) return
      request.pending = false
      cleanup()
      onRevealHandledRef.current?.()
    }
    const reveal = () => {
      expandDbGroupForPath()
      const row = list.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"], [data-page-file="${CSS.escape(path)}"]`)
      if (!row) {
        materializeTreePath(list, { tree: persistedProject, path })
        return
      }
      if (!row.getClientRects().length) return
      if (request.item) {
        setSelection({ paths: new Set([path]), anchor: path })
        focusNode(path, request.item.type)
        row.focus({ preventScroll: true })
      }
      row.scrollIntoView({ block: 'nearest' })
      stop()
    }
    const schedule = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(reveal)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(list, { childList: true, subtree: true })
    // 모바일에서 에디터 뒤에 숨겨진 트리는 사이드바를 실제로 열 때 스크롤한다.
    const resize = new ResizeObserver(schedule)
    resize.observe(list)
    const navigationEvents = ['wheel', 'pointerdown', 'touchstart', 'keydown', 'mew:scrollbar-drag-start']
    const cleanup = () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
      resize.disconnect()
      for (const event of navigationEvents) list.removeEventListener(event, stop)
    }
    raf = requestAnimationFrame(reveal)
    for (const event of navigationEvents) list.addEventListener(event, stop, { passive: true })
    // StrictMode의 효과 재설정은 요청을 소비하지 않는다.
    return cleanup
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPath, treeReady, revealSignal, searchActive])

  const requestDir = useCallback((path: string, refresh = false): Promise<TreeNode[] | undefined> => {
    if (!loadChildren || isDbGroupPath(path)) return Promise.resolve(undefined)
    const existing = pendingDirsRef.current.get(path)
    if (existing) {
      if (refresh) existing.dirty = true
      revalidatedRestoredChildrenRef.current.add(path)
      return existing.promise
    }
    if (!refresh && directoryChildrenRef.current[path] !== undefined) return Promise.resolve(directoryChildrenRef.current[path])
    const pending = { promise: Promise.resolve<TreeNode[] | undefined>(undefined), dirty: false }
    pendingDirsRef.current.set(path, pending)
    revalidatedRestoredChildrenRef.current.add(path)
    loadingDirsRef.current = new Set(loadingDirsRef.current).add(path)
    setLoadingDirs(loadingDirsRef.current)
    pending.promise = Promise.resolve().then(async () => {
      while (pendingDirsRef.current.get(path) === pending) {
        pending.dirty = false
        const children = await loadChildren(path)
        if (!mountedTreeRef.current || pendingDirsRef.current.get(path) !== pending) return undefined
        if (pending.dirty) continue
        const old = directoryChildrenRef.current[path] ?? []
        const directories = new Set(children.filter(node => node.type === 'dir').map(node => node.path))
        const removed = old.filter(node => node.type === 'dir' && !directories.has(node.path))
        const cache = { ...directoryChildrenRef.current, [path]: children }
        const loading = new Set(loadingDirsRef.current)
        for (const key of new Set([...Object.keys(cache), ...pendingDirsRef.current.keys()])) if (removed.some(node => key === node.path || key.startsWith(node.path + '/'))) {
          delete cache[key]
          pendingDirsRef.current.delete(key)
          revalidatedRestoredChildrenRef.current.delete(key)
          loading.delete(key)
        }
        loadingDirsRef.current = loading
        setLoadingDirs(loading)
        directoryChildrenRef.current = cache
        setDirectoryChildren(cache)
        return children
      }
      return undefined
    }).catch((err: unknown) => {
      if (pendingDirsRef.current.get(path) === pending) onNotice(err instanceof Error ? err.message : String(err))
      return undefined
    }).finally(() => {
      if (pendingDirsRef.current.get(path) !== pending) return
      pendingDirsRef.current.delete(path)
      const next = new Set(loadingDirsRef.current)
      next.delete(path)
      loadingDirsRef.current = next
      setLoadingDirs(next)
    })
    return pending.promise
  }, [loadChildren, onNotice])

  useEffect(() => {
    mountedTreeRef.current = true
    const requests = pendingDirsRef.current
    return () => {
      mountedTreeRef.current = false
      // StrictMode immediately mounts effects again; keep its shared in-flight reads.
      queueMicrotask(() => { if (!mountedTreeRef.current) requests.clear() })
    }
  }, [persistedProject])

  // A new root array is a refreshed listing, not a reason to discard unchanged subtrees.
  useEffect(() => {
    const previous = previousRootRef.current
    if (!previous && tree.length === 0) return
    previousRootRef.current = tree
    if (!previous) return
    const directories = new Set(tree.filter(node => node.type === 'dir').map(node => node.path))
    const removed = previous.filter(node => node.type === 'dir' && !directories.has(node.path))
    if (!removed.length) return
    const cache = { ...directoryChildrenRef.current }
    const loading = new Set(loadingDirsRef.current)
    for (const key of new Set([...Object.keys(cache), ...pendingDirsRef.current.keys()])) if (removed.some(node => key === node.path || key.startsWith(node.path + '/'))) {
      delete cache[key]
      pendingDirsRef.current.delete(key)
      revalidatedRestoredChildrenRef.current.delete(key)
      loading.delete(key)
    }
    loadingDirsRef.current = loading
    setLoadingDirs(loading)
    directoryChildrenRef.current = cache
    setDirectoryChildren(cache)
  }, [tree])

  useEffect(() => {
    if (!treeInvalidation?.n || treeInvalidation.project !== project || !loadChildren) return
    if (treeInvalidation.n === lastTreeInvalidationRef.current) return
    lastTreeInvalidationRef.current = treeInvalidation.n
    const visible = visibleOpenDirectories(tree, openDirs, directoryChildrenRef.current)
    const refreshAll = treeInvalidation.parents.includes('')
    if (refreshAll) revalidatedRestoredChildrenRef.current.clear()
    const parents = refreshAll ? visible : treeInvalidation.parents
    for (const parent of parents) {
      revalidatedRestoredChildrenRef.current.delete(parent)
      if (visible.includes(parent)) void requestDir(parent, true)
    }
  }, [treeInvalidation, project, loadChildren, openDirs, tree, requestDir])

  const loadDir = useCallback((path: string) => requestDir(path), [requestDir])

  useEffect(() => {
    if (lastRefreshSignalRef.current === refreshSignal) return
    lastRefreshSignalRef.current = refreshSignal
    revalidatedRestoredChildrenRef.current.clear()
    for (const path of visibleOpenDirectories(tree, openDirs, directoryChildrenRef.current)) {
      void requestDir(path, true)
    }
  }, [refreshSignal, tree, openDirs, requestDir])

  // Only request directories reachable through expanded ancestors. Cached rows render
  // immediately; each restored directory is refreshed once, without a timed waterfall.
  useEffect(() => {
    if (!loadChildren || tree.length === 0) return
    for (const path of visibleOpenDirectories(tree, openDirs, directoryChildren)) {
      if (loadingDirsRef.current.has(path)) continue
      const cached = directoryChildren[path] !== undefined
      if (cached && revalidatedRestoredChildrenRef.current.has(path)) continue
      revalidatedRestoredChildrenRef.current.add(path)
      requestDir(path, cached)
    }
  }, [directoryChildren, loadChildren, openDirs, requestDir, tree])

  function toggleDir(path: string) {
    const opening = !openDirs.has(path)
    setOpenDirs((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
    if (opening && !isDbGroupPath(path) && visibleNodes.get(path)?.type !== 'file') loadDir(path)
  }

  function ensureOpenChain(dirPath: string) {
    if (!dirPath) return
    setOpenDirs((prev) => {
      const parts = dirPath.split('/')
      const missing: string[] = []
      let acc = ''
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part
        if (!prev.has(acc)) missing.push(acc)
      }
      // 이미 다 열려 있으면 그대로 둔다 — 탭을 누를 때마다 새 Set을 만들면 괜한 리렌더와 저장이 따라온다
      if (missing.length === 0) return prev
      const next = new Set(prev)
      for (const dir of missing) next.add(dir)
      return next
    })
  }

  function focusNode(path: string, type: 'file' | 'dir') {
    setFocused({ path, type })
    if (documentPages && type === 'file' && /\.md$/i.test(path)) { onDirectoryFocus?.(documentPageTarget(path)); return }
    onDirectoryFocus?.(type === 'dir' ? path : parentOf(path))
  }

  function selectNode(path: string, type: 'file' | 'dir', modifiers = {}) {
    pageOpenSequence.current++
    const next = selectTreeItem(selection, visibleItems, path, modifiers)
    setSelection(next)
    setPopover(null)
    if (next.paths.size) focusNode(path, type)
    else { setFocused(null); onDirectoryFocus?.(rootPath) }
  }

  function clearSelection() {
    pageOpenSequence.current++
    setSelection({ paths: new Set(), anchor: null })
    setFocused(null)
    setPopover(null)
    onDirectoryFocus?.(rootPath)
  }

  function copySelection(mode: 'copy' | 'cut') {
    if (!selectedItems.length || (mode === 'cut' && !selectionWritable)) return
    const items = topLevelTreeItems(selectedItems)
    setClipboard({ ...items[0], items, mode, workspacePath })
    // Clear any earlier OS file copy so the next Ctrl+V prefers this internal selection.
    void navigator.clipboard?.writeText('').catch(() => {})
  }

  function startRename(path: string, type: 'file' | 'dir') {
    if (readOnly) return
    const name = path.split('/').pop() ?? path
    setEditing({ mode: 'rename', path, type, value: name })
  }

  function startCreate(parentPath: string, kind: 'file' | 'folder') {
    if (readOnly) return
    search?.onClear?.()
    ensureOpenChain(documentPages && parentPath.endsWith('.md') ? parentOf(parentPath) : parentPath)
    setEditing({ mode: documentPages || kind === 'file' ? 'create-file' : 'create-folder', parentPath, value: '' })
  }

  async function changePage(action: Parameters<typeof mutateDocumentPage>[0], path: string, name = '', destination = '') {
    const release = await onBeforePageMutation?.(project)
    try {
      const result = await mutateDocumentPage(action, path, name, destination, project)
      if (action === 'move') captureMove(path, result.path)
      pageOpenSequence.current++
      const remap = (path: string) => remapPagePath(path, result.moves)
      setOpenDirs(current => new Set([...current].map(remap)))
      setFocused(current => current ? { ...current, path: remap(current.path) } : null)
      setSelection(current => ({ paths: new Set([...current.paths].map(remap)), anchor: current.anchor === null ? null : remap(current.anchor) }))
      const remapNode = (node: TreeNode): TreeNode => ({ ...node, path: remap(node.path), name: basenameOf(remap(node.path)), ...(node.children ? { children: node.children.map(remapNode) } : {}) })
      directoryChildrenRef.current = Object.fromEntries(Object.entries(directoryChildrenRef.current).map(([parent, nodes]) => [remap(parent), nodes.map(remapNode)]))
      setDirectoryChildren(directoryChildrenRef.current)
      await onPageMutation?.(result, project)
      return result
    } finally { release?.() }
  }

  async function renameEntry(oldPath: string, newPath: string, type: 'file' | 'dir') {
    const release = await onBeforePageMutation?.(project)
    try {
      const { hidden, mutation } = await renamePath(oldPath, newPath, project)
      if (parentOf(oldPath) !== parentOf(newPath)) captureMove(oldPath, newPath)
      if (mutation && onPageMutation) await onPageMutation(mutation, project)
      else onRenamed(oldPath, newPath, type)
      if (hidden) onNotice(notAllowed())
    } finally { release?.() }
  }

  async function requestCopy(path: string) {
    if (readOnly) return
    try {
      if (documentPages && (path.endsWith('.md') || visibleNodes.get(path)?.type === 'dir')) {
        const result = await changePage('copy', path, '', parentOf(path))
        onFileCreated(result.path); return
      }
      const { relPath, hidden } = await copyFile(path, project)
      if (hidden) onNotice(notAllowed())
      // 새 파일 생성과 같은 후처리 — 트리 갱신 + 복사본을 탭으로 연다
      onFileCreated(relPath)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  function requestDelete(path: string, type: 'file' | 'dir') {
    if (readOnly || selection.paths.has(path) && !selectionWritable) return
    setDeleteTarget(topLevelTreeItems(selection.paths.has(path) ? selectedItems : [{ path, type }]))
  }

  async function deleteConfirmed() {
    const target = deleteTarget
    setDeleteTarget(null)
    if (!target) return
    try {
      for (const item of target) {
        if (documentPages && (item.type === 'dir' || item.path.endsWith('.md'))) await changePage('delete', item.path)
        else await deleteFile(item.path, project)
        setSelection(current => ({ ...current, paths: new Set([...current.paths].filter(path => path !== item.path && !(item.type === 'dir' && path.startsWith(item.path + '/')))) }))
        setFocused(f => f?.path === item.path ? null : f)
        onDeleted(item.path, item.type)
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  function openPopover(path: string, type: 'file' | 'dir', x: number, y: number, _selectFirst = false) {
    if (readOnly) return
    if (path === rootPath) {
      clearSelection()
      setPopover({ path: rootPath, type: 'dir', x, y })
      return
    }
    if (!selection.paths.has(path)) selectNode(path, type)
    focusNode(path, type)
    setPopover({ path, type, x, y })
  }

  function cancelEdit() {
    setEditing(null)
  }

  function setEditValue(v: string) {
    setEditing((cur) => (cur ? { ...cur, value: v, error: undefined } : cur))
  }

  async function submitEdit() {
    const current = editing
    if (!current || current.busy) return

    if (current.mode === 'rename') {
      let name = current.value.trim()
      const oldName = current.path.split('/').pop() ?? current.path
      if (!name || name === oldName) {
        setEditing(null)
        return
      }
      // .md 문서만 확장자를 보정한다 — 미디어·코드 파일 이름에 .md를 덧붙이면 안 된다
      if (current.type === 'file' && oldName.toLowerCase().endsWith('.md') && !name.toLowerCase().endsWith('.md')) name += '.md'
      name = sanitizeSegment(name)
      const parent = parentOf(current.path)
      const newPath = parent ? `${parent}/${name}` : name
      if (newPath === current.path) {
        setEditing(null)
        return
      }
      setEditing({ ...current, busy: true, error: undefined })
      try {
        if (documentPages && (current.type === 'dir' || current.path.endsWith('.md'))) {
          const result = await changePage('rename', current.path, name)
          setEditing(null); ensureOpenChain(parentOf(result.path)); onFolderCreated(); return
        }
        await renameEntry(current.path, newPath, current.type)
        setEditing(null)
      } catch (err) {
        setEditing({ ...current, busy: false, error: err instanceof Error ? err.message : String(err) })
      }
      return
    }

    const raw = current.value.trim()
    if (!raw) {
      setEditing(null)
      return
    }
    setEditing({ ...current, busy: true, error: undefined })

    if (current.mode === 'create-file') {
      const name = sanitizeSegment(raw)
      if (!name) {
        setEditing({ ...current, busy: false, error: uiText("올바른 파일명을 입력하세요") })
        return
      }
      const relPath = current.parentPath ? `${current.parentPath}/${name}` : name
      try {
        if (documentPages) {
          const result = await changePage('create', current.parentPath, name)
          setEditing(null); ensureOpenChain(parentOf(result.path)); onFileCreated(result.path); return
        }
        const { relPath: created, hidden } = await createNewDocument(relPath, name.replace(/\.md$/i, '') || name, project)
        setEditing(null)
        if (hidden) onNotice(notAllowed())
        onFileCreated(created)
      } catch (err) {
        setEditing({ ...current, busy: false, error: err instanceof Error ? err.message : String(err) })
      }
    } else {
      const name = sanitizeSegment(raw)
      if (!name) {
        setEditing({ ...current, busy: false, error: uiText("올바른 폴더명을 입력하세요") })
        return
      }
      const relPath = current.parentPath ? `${current.parentPath}/${name}` : name
      try {
        const { hidden } = await createFolder(relPath, project)
        setEditing(null)
        if (hidden) onNotice(notAllowed())
        ensureOpenChain(relPath)
        onFolderCreated()
      } catch (err) {
        setEditing({ ...current, busy: false, error: err instanceof Error ? err.message : String(err) })
      }
    }
  }

  function basenameOf(p: string): string {
    return p.split('/').pop() ?? p
  }

  // 폴더를 자기 자신 또는 그 하위 경로로 옮기거나 복사하는 것을 막는다(무한 재귀·경로 소실 방지)
  function isSelfOrDescendant(srcPath: string, srcType: 'file' | 'dir', destDir: string): boolean {
    return srcType === 'dir' && (destDir === srcPath || destDir.startsWith(`${srcPath}/`))
  }

  // 드래그 이동·잘라내기 붙여넣기 — 내부적으로 terminal mv(=fs.renameSync)인 /rename을 재사용한다
  async function moveInto(srcPath: string, srcType: 'file' | 'dir', destDir: string) {
    if (readOnly) return false
    const newPath = destDir ? `${destDir}/${basenameOf(srcPath)}` : basenameOf(srcPath)
    if (newPath === srcPath) return true
    if (isSelfOrDescendant(srcPath, srcType, destDir)) {
      setErrorMsg(uiText("폴더를 자기 자신 안으로는 옮길 수 없습니다"))
      return false
    }
    try {
      if (documentPages && (srcType === 'dir' || srcPath.endsWith('.md'))) {
        const result = await changePage('move', srcPath, '', destDir)
        ensureOpenChain(parentOf(result.path)); onFolderCreated(); return true
      }
      await renameEntry(srcPath, newPath, srcType)
      setSelection(current => ({ ...current, paths: new Set([...current.paths].map(path => path === srcPath || path.startsWith(srcPath + '/') ? newPath + path.slice(srcPath.length) : path)), anchor: current.anchor === srcPath ? newPath : current.anchor }))
      return true
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
      return false
    }
  }

  // 복사 붙여넣기 — 내부적으로 terminal cp(=fs.cpSync, 폴더 재귀)인 /copy-into를 호출한다
  async function copyIntoDir(srcPath: string, srcType: 'file' | 'dir', destDir: string, sourceWorkspacePath: string | null, openCreated = true) {
    if (readOnly) return
    if (sourceWorkspacePath === workspacePath && isSelfOrDescendant(srcPath, srcType, destDir)) {
      setErrorMsg(uiText("폴더를 자기 자신 안으로는 복사할 수 없습니다"))
      return
    }
    try {
      if (documentPages && sourceWorkspacePath === workspacePath && (srcType === 'dir' || srcPath.endsWith('.md'))) {
        const result = await changePage('copy', srcPath, '', destDir)
        ensureOpenChain(parentOf(result.path)); if (openCreated) onFileCreated(result.path); else onFolderCreated(); return
      }
      const { relPath, hidden } = await copyInto(srcPath, destDir, project, sourceWorkspacePath === workspacePath ? null : sourceWorkspacePath)
      if (hidden) onNotice(notAllowed())
      if (srcType === 'file' && openCreated) onFileCreated(relPath)
      else onFolderCreated()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  // Ctrl+V / 우클릭 붙여넣기 — cut은 이동(클립보드 비움), copy는 복사(여러 번 붙일 수 있게 유지)
  async function pasteInto(destDir: string) {
    const clip = clipboard
    if (!clip || readOnly || pasteInFlight.current) return
    pasteInFlight.current = true
    try {
      const items = clip.items ?? [clip]
      if (clip.mode === 'cut') {
        if (clip.workspacePath !== workspacePath) {
          setErrorMsg(uiText("다른 프로젝트로는 잘라내기 대신 복사해 붙여넣으세요"))
          return
        }
        const remaining = []
        for (const item of items) if (!await moveInto(item.path, item.type, destDir)) remaining.push(item)
        if (readFileClipboard() === clip) setClipboard(remaining.length ? { ...clip, ...remaining[0], items: remaining } : null)
      } else {
        for (const item of items) await copyIntoDir(item.path, item.type, destDir, clip.workspacePath, items.length === 1)
      }
      ensureOpenChain(destDir)
    } finally { pasteInFlight.current = false }
  }

  function beginDrag(path: string, type: 'file' | 'dir') {
    const items = selection.paths.has(path) ? topLevelTreeItems(selectedItems) : [{ path, type }]
    if (!selection.paths.has(path)) selectNode(path, type)
    focusNode(path, type)
    draggingRef.current = items
    // 드래그 동안 스크롤 저장 잠금 — 브라우저 자동 스크롤이 저장값을 오염시킨다 (scrollMemory 주석 참고)
    setScrollSaveSuppressed(true)
  }

  function endDrag() {
    draggingRef.current = null
    setDropDir(null)
    setScrollSaveSuppressed(false)
  }

  function canDropInto(dir: string): boolean {
    const items = draggingRef.current
    if (!items || readOnly || visibleNodes.get(dir)?.editable === false) return false
    return items.every(item => !(documentPages && item.path === dir) && !isSelfOrDescendant(item.path, item.type, dir))
  }

  function onDragOverDir(dir: string | null) {
    setDropDir((cur) => (cur === dir ? cur : dir))
  }

  function onDropDir(dir: string) {
    const items = draggingRef.current
    draggingRef.current = null
    setDropDir(null)
    if (items) void moveItems(items, dir)
  }

  async function moveItems(items: TreeSelectionItem[], dir: string) {
    for (const item of items) if (!await moveInto(item.path, item.type, dir)) break
  }

  // 바깥(파일 탐색기)에서 끌어온 파일을 놓은 폴더에 그대로 업로드한다. 여러 개면 순서대로 —
  // 이름 충돌 회피가 서버에서 "이미 있나" 확인으로 이뤄지므로 동시에 보내면 같은 이름을 집을 수 있다.
  async function uploadFilesInto(dir: string, fileList: FileList | File[]) {
    if (readOnly) return
    setDropDir(null)
    const files = await selectUploads(Array.from(fileList))
    if (files.length === 0) return
    let hiddenAny = false
    try {
      for (const file of files) {
        const { hidden } = await uploadInto(file, dir, project)
        hiddenAny = hiddenAny || hidden === true
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
    if (dir) ensureOpenChain(dir)
    onFolderCreated() // = 트리 새로고침
    if (hiddenAny) onNotice(notAllowed())
  }

  function pasteTarget() {
    const blocked = readOnly || (focused !== null && isDbGroupPath(focused.path))
    const destinationWritable = !blocked && (!focused || visibleNodes.get(focused.path)?.editable !== false)
    const internalDir = focused ? documentPages || focused.type === 'dir' ? focused.path : parentOf(focused.path) : rootPath
    const uploadDir = focused ? focused.type === 'dir' ? focused.path : parentOf(focused.path) : rootPath
    return { blocked, destinationWritable, internalDir, uploadDir }
  }

  function handleTreePaste(e: React.ClipboardEvent) {
    if (editing || (e.target as HTMLElement).closest('input,textarea,[contenteditable="true"]')) return
    const { blocked, destinationWritable, internalDir, uploadDir } = pasteTarget()
    if (blocked) return
    const files = clipboardFiles(e.clipboardData)
    if (files.length > 0) {
      e.preventDefault()
      e.stopPropagation()
      if (!destinationWritable || pasteInFlight.current) return
      pasteInFlight.current = true
      void uploadFilesInto(uploadDir, files).finally(() => { pasteInFlight.current = false })
      return
    }
    if (!clipboard) return
    e.preventDefault()
    e.stopPropagation()
    if (destinationWritable) void pasteInto(internalDir)
  }

  function handleTreeKeyDown(e: React.KeyboardEvent) {
    if (editing || (e.target as HTMLElement).closest('input,textarea,[contenteditable="true"]')) return
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-path]')
    const item = row?.dataset.path ? visibleNodes.get(row.dataset.path) : undefined
    const handled = () => { e.preventDefault(); e.stopPropagation() }
    if (e.key === 'Escape') { handled(); clearSelection(); return }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      handled()
      pageOpenSequence.current++
      setSelection({ paths: new Set(visibleItems.map(item => item.path)), anchor: item?.path ?? visibleItems[0]?.path ?? null })
      if (item) focusNode(item.path, item.type)
      return
    }
    if (item && e.key === ' ') { handled(); selectNode(item.path, item.type, e); return }
    if (item && e.key === 'Enter') {
      handled()
      if (!selection.paths.has(item.path)) selectNode(item.path, item.type)
      const node = visibleNodes.get(item.path)!
      if (isDatabaseGroupNode(node)) { ctx.onSelect(node.databaseGroup.ownerPath, { preview: false, ...(e.ctrlKey || e.metaKey ? { forceNewTab: true } : { replaceActive: true }) }); return }
      if (documentPages && !node.project && (item.type === 'dir' || /\.md$/i.test(item.path))) ctx.openPage(node, { preview: false, ...(e.ctrlKey || e.metaKey ? { forceNewTab: true } : { replaceActive: true }) })
      else if (item.type === 'file') ctx.onSelect(item.path, { preview: false, ...(e.ctrlKey || e.metaKey ? { forceNewTab: true } : {}) })
      else ctx.toggleDir(item.path)
      return
    }
    if (item && isDbGroupPath(item.path) && (e.key === 'ContextMenu' || e.key === 'F10' && e.shiftKey)) return
    if (item && (e.key === 'ContextMenu' || e.key === 'F10' && e.shiftKey)) {
      handled()
      const rect = row!.getBoundingClientRect()
      openPopover(item.path, item.type, rect.left + 16, rect.bottom)
      return
    }
    if (item && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
      handled()
      const index = visibleItems.indexOf(item)
      const next = visibleItems[e.key === 'Home' ? 0 : e.key === 'End' ? visibleItems.length - 1 : index + (e.key === 'ArrowUp' ? -1 : 1)]
      if (next) {
        if (!e.ctrlKey && !e.metaKey || e.shiftKey) selectNode(next.path, next.type, e)
        else focusNode(next.path, next.type)
        materializeTreePath(listRef.current!, { tree: persistedProject, path: next.path })
        requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(next.path)}"]`)?.focus())
      }
      return
    }
    const { blocked, destinationWritable, internalDir: targetParent } = pasteTarget()
    if (blocked) return

    // Ctrl/⌘ + C(복사)·X(잘라내기)·V(붙여넣기)·D(복제). 트리 노드는 select-none이라
    // 가로챌 텍스트 선택이 없어 네이티브 클립보드를 덮어써도 안전하다.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      const k = e.key.toLowerCase()
      if (k === 'c') {
        handled()
        copySelection('copy')
        return
      }
      if (k === 'x') {
        handled()
        copySelection('cut')
        return
      }
      if (k === 'v') {
        // Leave default behavior so the browser dispatches a paste event with OS clipboardData.
        return
      }
      if (k === 'd') {
        handled()
        const selected = selectedItems[0]
        if (selectedItems.length === 1 && selectionWritable && (selected.type === 'file' || documentPages)) void requestCopy(selected.path)
        return
      }
    }

    if (matchesShortcut(e, getBinding('treeRename'))) {
      handled()
      if (selectedItems.length === 1 && selectionWritable) startRename(selectedItems[0].path, selectedItems[0].type)
    } else if (matchesShortcut(e, getBinding('treeDelete'))) {
      handled()
      if (selectionWritable) requestDelete(selectedItems[0].path, selectedItems[0].type)
    } else if (matchesShortcut(e, getBinding('treeNewFile'))) {
      handled()
      if (destinationWritable) startCreate(targetParent, 'file')
    } else if (matchesShortcut(e, getBinding('treeNewFolder'))) {
      handled()
      if (destinationWritable) startCreate(targetParent, 'folder')
    } else if (matchesShortcut(e, getBinding('treeNewFileAlt'))) {
      handled()
      if (destinationWritable) startCreate(targetParent, 'file')
    } else if (matchesShortcut(e, getBinding('treeNewFolderAlt'))) {
      handled()
      if (destinationWritable) startCreate(targetParent, 'folder')
    }
  }

  const searchPaths = search?.paths
  const searchTree = useMemo(() => searchPaths ? explorerSearchTree(tree, directoryChildren, searchPaths, documentPages, rootPath) : null, [tree, directoryChildren, searchPaths, documentPages, rootPath])
  const [collapsedSearchDirs, setCollapsedSearchDirs] = useState<Set<string>>(new Set())
  useEffect(() => { setCollapsedSearchDirs(new Set()) }, [search?.query])
  const displayedOpenDirs = useMemo(() => searchTree ? new Set([...searchTree.openDirs].filter(path => !collapsedSearchDirs.has(path))) : openDirs, [searchTree, collapsedSearchDirs, openDirs])
  const animateFolder = useTreeFolderMotion(listRef, loadingDirs, directoryChildren)
  const searchScroll = useRef<number | null>(null)
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    if (searchActive && searchScroll.current === null) { searchScroll.current = treeScrollRef.current; list.scrollTop = 0 }
    else if (!searchActive && searchScroll.current !== null) { list.scrollTop = searchScroll.current; searchScroll.current = null }
  }, [searchActive])
  const displayedTree = searchTree?.tree ?? tree
  const rootMoc = useMemo(() => displayedTree.find(isMocNode) ?? null, [displayedTree])
  const rawRootNodes = useMemo(() => displayedTree.filter(node => !rootMoc || !isMocNode(node)), [displayedTree, rootMoc])
  const rootNodes = useMemo(() => {
    if (!documentPages || !rootMoc?.databases?.length) return rawRootNodes
    return partitionDocumentChildren('', rootMoc.path, rawRootNodes, rootMoc.databases).children
  }, [documentPages, rawRootNodes, rootMoc])
  const documentsFolderPath = documentsFolder?.path
  const visibleNodes = useMemo(() => {
    const result = new Map<string, TreeNode>()
    const visit = (nodes: TreeNode[]) => nodes.forEach(node => {
      result.set(node.path, node)
      if (isDatabaseGroupNode(node)) {
        if (displayedOpenDirs.has(node.path)) visit(node.children ?? [])
        return
      }
      if (documentPages && !node.project && node.type === 'file' && node.databases?.length) {
        if (displayedOpenDirs.has(node.path)) {
          visit(partitionDocumentChildren(node.path, node.path, [], node.databases).dbNodes)
        }
        return
      }
      if (node.type !== 'dir' || !displayedOpenDirs.has(node.path)) return
      const children = node.children ?? directoryChildren[node.path] ?? []
      if (documentPages && !node.project) {
        const representative = pageRepresentative(node.path, children)
        const rawChildren = children.filter(child => child !== representative && !isMocNode(child))
        const ownerDbs = resolveOwnerDatabases(representative?.databases, node.databases)
        visit(partitionDocumentChildren(node.path, representative?.path ?? node.path, rawChildren, ownerDbs).children)
      } else {
        const rawDocuments = documentsFolderPath && (node.path === documentsFolderPath || node.path.startsWith(documentsFolderPath + '/'))
        const moc = rawDocuments ? undefined : children.find(isMocNode)
        if (moc) result.set(moc.path, moc)
        visit(moc ? children.filter(child => !isMocNode(child)) : children)
      }
    })
    if (rootMoc) result.set(rootMoc.path, rootMoc)
    visit(rootNodes)
    return result
  }, [rootMoc, rootNodes, displayedOpenDirs, directoryChildren, documentPages, documentsFolderPath])
  useTreePinnedSurface(listRef, visibleNodes, !compact)
  // Bridge save acknowledgement to the next authoritative directory listing.
  // A refreshed node has its own saved title and drops this temporary label.
  const confirmedRowTitles = useMemo(() => new WeakMap<TreeNode, string>(), [])
  useLayoutEffect(() => {
    if (!documentPages || !titleRoot) return
    return subscribeTitlePreviews(confirmed => {
      if (!confirmed?.path.startsWith(titleRoot)) return
      const file = confirmed.path.slice(titleRoot.length)
      const page = visibleNodes.get(documentPageTarget(file))
      if (page?.rowPage?.path === file) confirmedRowTitles.set(page, confirmed.title)
    })
  }, [documentPages, titleRoot, visibleNodes, confirmedRowTitles])
  const visibleItems = useMemo(() => [...visibleNodes.values()], [visibleNodes])
  const selectedItems = useMemo(() => {
    const item = ({ path, type, editable }: TreeNode): TreeSelectionItem => ({ path, type, editable })
    if (!selection.paths.size) return []
    if (selection.paths.size === 1) {
      const node = visibleNodes.get([...selection.paths][0])
      return node ? [item(node)] : []
    }
    // Bulk operations follow display order, including offscreen rows.
    return visibleItems.filter(node => selection.paths.has(node.path)).map(item)
  }, [selection.paths, visibleItems, visibleNodes])
  const selectionWritable = !readOnly && selectedItems.length > 0 && selectedItems.every(item => item.editable !== false && !isDbGroupPath(item.path))
  const multipleSelected = selectedItems.length > 1
  const rootMenu = popover?.path === rootPath

  useEffect(() => {
    setSelection(current => {
      const paths = new Set([...current.paths].filter(path => visibleNodes.has(path)))
      return paths.size === current.paths.size ? current : { paths, anchor: current.anchor !== null && paths.has(current.anchor) ? current.anchor : null }
    })
  }, [visibleNodes])

  const rootCreateEditing =
    (editing?.mode === 'create-file' || editing?.mode === 'create-folder') && editing.parentPath === rootPath ? editing : null

  const openPageFiles = useMemo(() => {
    const files = new Map<string, string>()
    if (documentPages) {
      if (selectedPath) files.set(documentPageTarget(selectedPath), selectedPath)
      for (const path of openPaths ?? []) {
        const target = documentPageTarget(path)
        if (!files.has(target)) files.set(target, path)
      }
    }
    return files
  }, [documentPages, selectedPath, openPaths])

  const ctx: NodeCtx = {
    openPageFiles,
    search,
    searchPaths: searchTree?.matched,
    project,
    workspacePath,
    documentTitles,
    confirmedRowTitles,
    documentPages,
    openPage: (node, opts) => {
      const matchedPath = searchTree?.matched.get(node.path)
      const match = matchedPath ? search?.matches.get(matchedPath)?.[0] : undefined
      if (matchedPath) {
        pageOpenSequence.current++
        focusNode(node.path, node.type)
        if (match) search!.onOpenMatch(matchedPath, match, opts?.forceNewTab)
        else onSelect(matchedPath, opts)
        return
      }
      const sequence = ++pageOpenSequence.current
      focusNode(node.path, node.type)
      if (node.type === 'file') { onSelect(node.path, opts); return }
      const resolve = (children: TreeNode[]) => {
        if (sequence !== pageOpenSequence.current) return
        const representative = pageRepresentative(node.path, children)
        if (representative) onSelect(representative.path, opts)
        else ensureOpenChain(node.path)
      }
      const cached = search ? directoryChildrenRef.current[node.path] : node.children ?? directoryChildrenRef.current[node.path]
      if (cached) resolve(cached)
      else void requestDir(node.path).then(children => {
        if (children && sequence === pageOpenSequence.current) resolve(children)
      })
    },
    selectedPath,
    openPaths,
    focused,
    selection: selection.paths,
    selectionWritable,
    selectNode,
    menuPath: popover?.path,
    openDirs: displayedOpenDirs,
    editing,
    readOnly,
    publicShares,
    canUseCommands,
    openProject: onOpenProject,
    canOpenProjects,
    presence,
    directoryChildren,
    loadingDirs,
    dropDir,
    onSelect: (path, opts) => { pageOpenSequence.current++; focusNode(path, 'file'); const match = search?.matches.get(path)?.[0]; if (match) search!.onOpenMatch(path, match, opts?.forceNewTab); else onSelect(path, opts) },
    toggleDir: path => animateFolder(path, displayedOpenDirs.has(path), () => {
      if (!search) return toggleDir(path)
      setCollapsedSearchDirs(previous => {
        const next = new Set(previous)
        if (next.has(path)) next.delete(path)
        else next.add(path)
        return next
      })
    }),
    focusNode,
    startRename,
    startCreate,
    requestDelete,
    openPopover,
    setEditValue,
    submitEdit,
    cancelEdit,
        beginDrag,
    endDrag,
    canDropInto,
    onDragOverDir,
    onDropDir,
    onDropFiles: (dir, files) => void uploadFilesInto(dir, files),
    openGit: onOpenGit,
    documentsFolder,
    wikiLabel: t('explorer.documents'),
  }

  return (
    <div data-tree-key={persistedProject} className={compact ? 'relative bg-surface-deep' : 'relative flex h-full flex-col border-r border-edge bg-surface-deep'}>
      {dialogs.dialog}
      {uploadDialog}
      <div
        ref={listRef}
        tabIndex={-1}
        onKeyDown={handleTreeKeyDown}
        onPaste={handleTreePaste}
        onClick={e => {
          if (!(e.target as HTMLElement).closest('button,input,a,[role="button"]')) clearSelection()
        }}
        onContextMenu={(e) => {
          // Item handlers stop propagation; padding and virtual row spacers use the root menu.
          if (readOnly || e.defaultPrevented) return
          e.preventDefault()
          openPopover(rootPath, 'dir', e.clientX, e.clientY)
        }}
        onTouchStart={(e) => {
          if (readOnly || e.target !== e.currentTarget) return
          const touch = e.touches[0]
          rootLongPressTimer.current = window.setTimeout(() => {
            openPopover(rootPath, 'dir', touch.clientX, touch.clientY)
          }, 500)
        }}
        onTouchEnd={clearRootLongPress}
        onTouchMove={clearRootLongPress}
        onTouchCancel={clearRootLongPress}
        onDragOver={(e) => {
          // 폴더 위에서는 폴더의 핸들러가 stopPropagation하므로, 여기까지 온 건 빈 영역·최상위 파일 = 루트로
          const external = hasExternalFiles(e.dataTransfer)
          if (readOnly || (!external && !draggingRef.current)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = external ? 'copy' : 'move'
          setDropDir((cur) => (cur === '' ? cur : ''))
        }}
        onDrop={(e) => {
          if (readOnly) return
          e.preventDefault()
          if (hasExternalFiles(e.dataTransfer)) {
            setDropDir(null)
            void uploadFilesInto(rootPath, e.dataTransfer.files)
            return
          }
          const items = draggingRef.current
          draggingRef.current = null
          setDropDir(null)
          if (items && items.every(item => !isSelfOrDescendant(item.path, item.type, rootPath))) void moveItems(items, rootPath)
        }}
        className={`${compact ? 'py-1' : 'min-h-0 flex-1 overflow-y-auto pb-[300px]'} outline-none ${dropDir === '' ? 'ring-1 ring-inset ring-accent' : ''}`}
      >
        <div>
        {roots}
        {commands}
            {!search && onOpenGraph && rootPath === '' && <button type="button" data-docs-graph-entry onClick={onOpenGraph}
              className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-sm text-ink-secondary hover:bg-surface-raised hover:text-ink -outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m6 7 11 0M6 7l5 11M17 7l-6 11"/><circle cx="6" cy="7" r="2.5"/><circle cx="17" cy="7" r="2.5"/><circle cx="11" cy="18" r="2.5"/></svg>
              {uiText('그래프 보기')}
            </button>}
            {rootMoc && (
              <MocItem
                path={rootMoc.path}
                depth={0}
                label={documentPages ? uiText('문서 홈') : undefined}
                active={rootMoc.path === selectedPath}
                opened={openPaths?.has(rootMoc.path)}
                presenceColors={presence[rootMoc.path] ?? []}
                onSelect={ctx.onSelect}
                selected={selection.paths.has(rootMoc.path)}
                onPick={event => selectNode(rootMoc.path, 'file', clickSelection(event))}
                search={search}
                publicShare={publicShares ? publicShares.get(rootMoc.path) : rootMoc.publicShare}
                onMenu={readOnly ? undefined : (x, y, selectFirst) => openPopover(rootMoc.path, 'file', x, y, selectFirst)}
              />
            )}
            {rootCreateEditing && (
              <InlineInput
                value={rootCreateEditing.value}
                onChange={setEditValue}
                onCommit={submitEdit}
                onCancel={cancelEdit}
                error={rootCreateEditing.error}
                placeholder={documentPages ? uiText('새 문서 이름') : rootCreateEditing.mode === 'create-folder' ? uiText("새 폴더 이름") : uiText("새 파일 이름")}
                paddingLeft={8}
              />
            )}
            <NodeList nodes={rootNodes} depth={0} ctx={ctx} />
        </div>
      </div>
      {search && <ExplorerSearchPreview listRef={listRef} search={search} />}
      {popover && !readOnly && (
        <ActionPopover
          x={popover.x}
          y={popover.y}
          onShowInFileBrowser={documentPages && !rootMenu && !multipleSelected && onShowInFileBrowser
            ? () => onShowInFileBrowser(popover.path, popover.type)
            : undefined}
          publishing={canManagePublicShares && !rootMenu && !multipleSelected
            ? <PublishingMenuItem key={`${project}:${popover.path}`} project={project} path={popover.path}
                mode={publicShares ? publicShares.get(popover.path) ?? 'off' : undefined} folder={popover.type === 'dir'}
                onChanged={share => publicShareChanged(popover.path, share)} onCopyLink={() => { void copyPublicLink(popover.path) }} />
            : undefined}
          onRename={
            rootMenu || multipleSelected || !selectionWritable
              ? undefined
              : () => {
                  startRename(popover.path, popover.type)
                  setPopover(null)
                }
          }
          onDuplicate={
            !rootMenu && !multipleSelected && selectionWritable && (popover.type === 'file' || documentPages)
              ? () => {
                  void requestCopy(popover.path)
                  setPopover(null)
                }
              : undefined
          }
          onCopyClip={
            rootMenu
              ? undefined
              : () => {
                  copySelection('copy')
                  setPopover(null)
                }
          }
          onCutClip={
            rootMenu || !selectionWritable
              ? undefined
              : () => {
                  copySelection('cut')
                  setPopover(null)
                }
          }
          onPasteClip={
            clipboard && !multipleSelected && (rootMenu || selectionWritable)
              ? () => {
                  void pasteInto(documentPages ? popover.path : popover.type === 'dir' ? popover.path : parentOf(popover.path))
                  setPopover(null)
                }
              : undefined
          }
          onDownload={
            !rootMenu && !multipleSelected && popover.type === 'file'
              ? <DownloadLink href={downloadUrl(popover.path, project)} name={popover.path.split('/').pop() ?? popover.path} onStarted={() => setPopover(null)} menuIcon={<Download />}>{t('fileExplorer.download')}</DownloadLink>
              : undefined
          }
          onDelete={
            rootMenu || !selectionWritable
              ? undefined
              : () => {
                  requestDelete(popover.path, popover.type)
                  setPopover(null)
                }
          }
          onNewFile={multipleSelected || !rootMenu && !selectionWritable ? undefined : () => {
            startCreate(documentPages ? popover.path : popover.type === 'dir' ? popover.path : parentOf(popover.path), 'file')
            setPopover(null)
          }}
          onNewFolder={documentPages || multipleSelected || !rootMenu && !selectionWritable ? undefined : () => {
            startCreate(popover.type === 'dir' ? popover.path : parentOf(popover.path), 'folder')
            setPopover(null)
          }}
          onUpload={multipleSelected || !rootMenu && !selectionWritable ? undefined : () => {
            triggerUpload(popover.type === 'dir' ? popover.path : parentOf(popover.path))
            setPopover(null)
          }}
          onCreateSubproject={
            !multipleSelected && selectionWritable && !creatingProject && popover.type === 'dir' && popover.path !== '' && popover.path !== rootPath
              && !popover.path.split('/').includes('.mew') && !visibleNodes.get(popover.path)?.project
              ? () => { void makeSubproject(popover.path); setPopover(null) }
              : undefined
          }
          onInitGit={
            !multipleSelected && selectionWritable && canUseGit && popover.type === 'dir' && popover.path !== '' && !visibleNodes.get(popover.path)?.git
              ? () => {
                  initGit(popover.path)
                  setPopover(null)
                }
              : undefined
          }
          onClose={() => setPopover(null)}
        />
      )}
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.target.files
          if (files) void uploadFilesInto(uploadDirRef.current, files)
          e.target.value = ''
        }}
      />

      {deleteTarget && (
        <ConfirmDialog
          message={uiText("{p0} \"{p1}\"을(를) 삭제할까요?", { p0: deleteTarget.every(item => item.type === 'dir') ? uiText("폴더") : uiText("파일"), p1: deleteTarget.map(item => item.path).join(', ') })}
          detail={uiText("이 작업은 되돌릴 수 없습니다.")}
          confirmLabel={uiText("삭제")}
          danger
          onConfirm={deleteConfirmed}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
      {errorMsg !== null && <ConfirmDialog message={errorMsg} onConfirm={() => setErrorMsg(null)} />}
    </div>
  )
}
