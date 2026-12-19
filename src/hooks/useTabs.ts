import { largeMarkdown } from '../utils/large-markdown'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { scopedBrowserStorage } from '@mew/ui/browser-storage-scope'
import { mergeTaskFrontmatter } from '../../packages/editor/src/utils/task-frontmatter-merge'
import { remapPagePath, rewritePageLinks, type DocumentPageMutation } from '../../shared/document-pages'
import { editorTabPath } from '../utils/editor-files'
import { useRefreshTasks } from './use-refresh-tasks'
import { writeBrowserStorage } from '@mew/ui/browser-storage'
import { useCallback, useEffect, useRef, useState } from 'react'
import { type DocRules, type FileVersion } from '../api/client'
import { mediaKind } from '../utils/media'
import type { CachedFile } from '../utils/contentCache'
import { leaf, normalizeLayout, removeLeaf, splitLeaf, type DropSide } from '../utils/paneTree'
import { externalAbsolutePath, externalTabPath, isExternalTabPath } from '../utils/externalFiles'
import { afterFirstPaint, markFileOpen, startFileOpen, type FileOpenTrace } from '../utils/fileOpenPerformance'
import { gitDiffTarget } from '../utils/git-diff-tabs'
import { isGitTabPath } from '../utils/gitTabs'
import { ApiResponseError } from '../api/response.ts'
import { findMissingEditorFiles, recoverLegacyEditorTabs } from '../utils/legacy-editor-tab-recovery.ts'
import { editorFile, mergeEditorTabs } from '../utils/editor-files'
import { canOpenEditorFile } from '../utils/editor-open-policy.ts'
import { uiText } from '@mew/ui/i18n-core'
import { activePaneTab, mostRecentTab, nextTabNavigation, recordPaneActivation, remapTabNavigation, type TabNavigation } from '../utils/editor-tab-navigation'
import { registerTaskDocumentSync, type TaskDocumentChange } from '../utils/task-document-sync'
import { rebaseDatabasePageBody, splitFrontmatter } from '@mew/editor/frontmatter'
import { alignEditorPaneSlots, normalizeStoredTabs, reconcileEditorTabs, storedEditorTabs, type EditorTabState, type StoredTabs } from '../utils/editor-tab-state.ts'
export type { StoredTabs } from '../utils/editor-tab-state.ts'
import { clearTitlePreviews, finishRowTitlePreview, documentAbsolutePath, previewDatabaseDocumentTitle, previewDocumentTitle, remapTitlePreviews, subscribeTitlePreviews, titlePreviews, withDocumentTitle } from '../utils/document-title-preview'

function savedBuffer(current: string, submitted: string, saved: string): string {
  if (saved === submitted) return current
  const rebasedBody = rebaseDatabasePageBody(submitted, current, saved)
  if (rebasedBody !== null) return rebasedBody
  try { return mergeTaskFrontmatter(submitted, current, saved, false) } catch { return current }
}

function mutationRootPath(workspace: string | undefined, docs: string | undefined, project: string): string {
  return documentAbsolutePath(workspace ?? '', docs, project, '').replaceAll('\\', '/').replace(/\/+$/, '/')
}

export type Tab = {
  /** Stable within this session, including document changes in the same tab. */
  id?: string
  /** Navigation changes this identity; renaming the same document preserves it. */
  documentId?: string
  path: string
  navigation?: TabNavigation
  content: string
  savedContent: string // 디스크에 마지막으로 저장된 내용 (자동저장 기준)
  committedContent: string // 마지막 커밋 시점의 내용 (Commit 버튼 활성화 기준)
  rules: DocRules | null
  status: 'idle' | 'saving' | 'saved' | 'error'
  statusMessage?: string
  preview: boolean
  viewMode: 'hotview' | 'plain'
  editable: boolean // 서버가 /api/file에서 계산해 내려주는 값 — 게스트의 부분 편집 승인을 반영
  /** File-body request in progress; separate from save status and empty content. */
  loading?: boolean
  /** 캐시 본문은 먼저 표시하되 최신본·권한 확인 전에는 편집과 협업 시딩을 보류한다. */
  revalidating?: boolean
  /** 세션 복원 때는 탭 껍데기만 먼저 세운다. 선택되는 순간 기존 파일 로드 경로로 본문을 받는다. */
  deferredLoad?: boolean
  /** Only saved-session shells qualify for missing-file recovery. */
  restoredFromSession?: boolean
  /** DevTools 성능 mark를 잇는 일시 id — 탭 복원 저장에는 넣지 않는다. */
  openTrace?: FileOpenTrace
  /** 큰 plain 파일의 목표 줄 주변만 받은 읽기 전용 상태. 전체 본문이 오면 즉시 제거한다. */
  anchorPreview?: { anchorLine: number; lineStart: number; lineEnd: number; totalLines: number | null; version: FileVersion }
}

/** 화면 분할의 칸 하나 — 자기 탭 줄과 자기 활성 탭을 가진다 */
export type Pane = { id: string; tabs: Tab[]; activePath: string | null; activeTabId?: string; recentTabIds?: string[] }

function activatePaneTab(pane: Pane, tab: Tab | undefined): Pane {
  return { ...pane, activePath: tab?.path ?? null, activeTabId: tab?.id }
}

function matchingPaneTab(pane: Pane, path: string, id?: string): Tab | undefined {
  if (id) return pane.tabs.find(tab => tab.id === id && tab.path === path)
  const active = activePaneTab(pane)
  return (active?.path === path ? active : undefined) ?? pane.tabs.find(tab => tab.path === path)
}

/** 한 프로젝트의 편집 화면 — 칸들 + 그 칸들의 배치 + 지금 포커스된 칸 */
type ProjectTabs = EditorTabState

/** 분할하지 않은 상태의 칸 id — 저장분과 옛 형식 이관이 이 이름 하나만 알면 되게 고정값이다 */
const MAIN_PANE = 'main'

const EMPTY: ProjectTabs = { panes: [{ id: MAIN_PANE, tabs: [], activePath: null }], layout: leaf(MAIN_PANE), focusedPaneId: MAIN_PANE }

let paneSeq = 0
let tabSeq = 0
function newPaneId(): string {
  paneSeq += 1
  return `pane-${Date.now().toString(36)}-${paneSeq}`
}

function openTabsKey(project: string, workspaceScope: string): string {
  return `mew:open-tabs:${project}@${workspaceScope}`
}

function readStoredTabs(key: string): StoredTabs | null {
  try {
    const raw = scopedBrowserStorage().getItem(key)
    return raw ? normalizeStoredTabs(JSON.parse(raw)) : null
  } catch { return null }
}

/** Rootless keys can identify copies made by old clients, but cannot establish ownership. */
function readLegacyTabEvidence(project: string) {
  const legacy = readStoredTabs(project === 'docs' ? 'mew:open-tabs' : `mew:open-tabs:${project}`)
  return project === '.workspace' ? mergeEditorTabs(legacy, readStoredTabs('mew:open-tabs')) : legacy
}

function blankTab(): Tab {
  tabSeq += 1
  return {
    id: `tab-${tabSeq}`,
    documentId: `document-${tabSeq}`,
    path: '',
    content: '',
    savedContent: '',
    committedContent: '',
    rules: null,
    status: 'idle',
    preview: false,
    viewMode: 'hotview',
    editable: true,
  }
}

/**
 * 탭이 하나도 남지 않은 칸은 접는다 — 배치에서 빼고, 그 칸을 보고 있었으면 포커스를 옮긴다.
 * 칸이 하나뿐이면 접지 않는다(빈 화면 안내가 그 자리에 뜬다).
 */
function prunePanes(s: ProjectTabs): ProjectTabs {
  if (s.panes.length < 2) return s
  const kept = s.panes.filter((p) => p.tabs.length > 0)
  if (kept.length === s.panes.length) return s
  if (kept.length === 0) return { panes: [s.panes[0]], layout: leaf(s.panes[0].id), focusedPaneId: s.panes[0].id }
  let layout = s.layout
  for (const p of s.panes) if (!kept.includes(p)) layout = removeLeaf(layout, p.id) ?? layout
  return {
    panes: kept,
    layout: normalizeLayout(layout, kept.map((p) => p.id)),
    focusedPaneId: kept.some((p) => p.id === s.focusedPaneId) ? s.focusedPaneId : kept[0].id,
  }
}

// 열린 탭 목록과 탭별 저장 상태 머신(자동저장·커밋) 전부 — App은 여기서 받은 상태와
// 액션만 배선한다. onCommitted는 커밋 성공 시 트리 갱신 등 바깥 후처리용.
//
// 상태는 **프로젝트별**로 들고 있고, 밖으로는 지금 활성 프로젝트(project 인자)의 것만 내보낸다.
// 한 프로젝트 안은 다시 **칸(pane)별**로 나뉜다 — 칸마다 자기 탭 줄과 활성 탭이 있고, paneId를
// 넘기지 않는 액션은 지금 포커스된 칸에 대해 동작한다.
// 예외는 자동저장·커밋으로, 이들은 예약된 시점의 프로젝트를 붙들고 있어야 전환 뒤에 엉뚱한
// 프로젝트의 같은 이름 파일을 덮어쓰지 않는다.
export function useTabs(
  project: string,
  onCommitted: () => void,
  onNotice: (message: string) => void,
  workspaceScope?: string,
  accountTabs?: Record<string, StoredTabs>,
  onAccountTabsChange?: (project: string, state: StoredTabs) => void,
  accountHydrated = true,
  workspaceDocsPath?: string,
  accountScope?: string,
  presentationScope = workspaceScope,
  desktopPaneIds?: string[],
  desktopFocusedPaneId?: string,
  onLastTabClosed?: () => void,
) {
  const { externalRawUrl, rawUrl, fetchFileAnchorPreview, fetchFile, fetchExternalFile, fetchRules, saveExternalFile, saveFile: writeFile, isArchivedPath, mutateDocumentPage,
    cache, fetch: mewFetch, registerDatabasePageMutations, scope: requestScope } = useWorkspaceApi()
  const { dropCachedFile, getCachedFile, loadCachedFile, putCachedFile } = cache
  const onLastTabClosedRef = useRef(onLastTabClosed)
  onLastTabClosedRef.current = onLastTabClosed
  const desktopPaneIdsRef = useRef(desktopPaneIds)
  desktopPaneIdsRef.current = desktopPaneIds
  const desktopFocusedPaneIdRef = useRef(desktopFocusedPaneId)
  desktopFocusedPaneIdRef.current = desktopFocusedPaneId
  const { pending: refreshing, track: trackRefresh } = useRefreshTasks()
  const [states, setStates] = useState<Record<string, ProjectTabs>>({})
  const workspaceRequestRef = useRef({ scope: workspaceScope, account: accountScope, epoch: 0 })
  if (workspaceRequestRef.current.scope !== workspaceScope || workspaceRequestRef.current.account !== accountScope) {
    workspaceRequestRef.current = { scope: workspaceScope, account: accountScope, epoch: workspaceRequestRef.current.epoch + 1 }
  }
  const saveFile = useCallback(async (path: string, content: string, commit: boolean, fileProject: string, expected: string, workspace?: string) => {
    const absolute = workspace && documentAbsolutePath(workspace, workspaceDocsPath, fileProject, path)
    const preview = absolute ? titlePreviews()[absolute] : undefined
    const result = await writeFile(path, content, commit, fileProject, expected, workspace)
    if (absolute && preview?.source === 'editor' && titlePreviews()[absolute] === preview) {
      const header = splitFrontmatter(content).frontmatter
      if (header?.title === preview.title && ['_mew_database', '_mew_row'].every(key => header.fields.some(field => field.key === key && field.value.trim()))) {
        const saved = result.content ? splitFrontmatter(result.content).frontmatter?.title : undefined
        finishRowTitlePreview(absolute, saved ?? preview.title)
      }
    }
    return result
  }, [workspaceDocsPath, writeFile])
  // 콜백 identity가 바뀌어도 openFileIn 등의 useCallback을 다시 만들지 않도록 ref로 든다
  const onNoticeRef = useRef(onNotice)
  onNoticeRef.current = onNotice
  const statesRef = useRef<Record<string, ProjectTabs>>({})
  // 디바운스가 걸려 있는 저장 — 예약할 때의 프로젝트를 함께 붙들어 둔다
  const inFlightSaves = useRef(new Set<Promise<unknown>>())
  const fileSaveRequests = useRef(new Map<string, Promise<unknown>>())
  const queuedAutosaves = useRef(new Map<string, { epoch: number; project: string; path: string }>())
  const [saveQueueVersion, setSaveQueueVersion] = useState(0)
  const saveFailureRef = useRef<unknown>(null)
  const pageMutationRef = useRef<number | null>(null)
  const pageMutationCompletionRef = useRef<{ epoch: number; token: symbol; done: Promise<void> } | null>(null)
  const pageMutationIncludesRef = useRef<(file: ReturnType<typeof editorFile>) => boolean>(() => false)
  const fileNavigationRef = useRef(new Map<string, number>())
  const fileReadSequenceRef = useRef(new Map<string, symbol>())
  const saveTimerRef = useRef<{ timer: ReturnType<typeof setTimeout>; project: string; path: string } | null>(null)
  const projectRef = useRef(project)
  projectRef.current = project
  const hydratedRef = useRef<string | null>(null)
  const hydratedWorkspaceRef = useRef(workspaceScope)
  const hydratedAccountRef = useRef(accountScope)
  const hydratedPresentationRef = useRef(presentationScope)
  const [hydratedSession, setHydratedSession] = useState<string | null>(null)
  // 탭 껍데기를 setState로 세운 직후에는 statesRef가 아직 옛 상태다. 활성 탭의 실제 로드는
  // 다음 렌더 effect로 넘겨야 existing 탭을 다시 만들지 않고 deferredLoad만 해제할 수 있다.
  const pendingRestoreLoadsRef = useRef(new Set<string>())
  const persistedTabsRef = useRef(new Map<string, string>())
  const notifiedTabsRef = useRef(new Map<string, string>())
  const receivedTabsRef = useRef(new Map<string, string>())
  const remoteTabsPendingRef = useRef(new Map<string, string>())
  const tabsCacheKey = useCallback((p: string) => `${accountScope ?? ''}\0${presentationScope ?? ''}\0${p}`, [accountScope, presentationScope])

  const sessionKey = `${accountScope ?? ''}\u0000${project}\u0000${workspaceScope ?? ''}\u0000${presentationScope ?? ''}`
  const latestHydration = useRef({ sessionKey, accountTabs })
  latestHydration.current = { sessionKey, accountTabs }
  const checkingLegacySession = useRef<string | null>(null)
  const carryLayout = hydratedAccountRef.current === accountScope && hydratedPresentationRef.current === presentationScope && hydratedWorkspaceRef.current !== workspaceScope ? states[project] : undefined
  const state = hydratedSession === sessionKey ? states[project] ?? EMPTY : carryLayout ? { ...carryLayout, panes: carryLayout.panes.map(pane => ({ ...pane, tabs: pane.tabs.map(tab => ({ ...tab, content: '', savedContent: '', committedContent: '', editable: false, revalidating: true })) })) } : EMPTY
  const { panes, layout, focusedPaneId } = state
  const focusedPane = panes.find((p) => p.id === focusedPaneId) ?? panes[0]
  const { tabs, activePath } = focusedPane
  const activeTab = activePaneTab(focusedPane) ?? null

  useEffect(() => {
    statesRef.current = states
  }, [states])

  // Settings can update an external file already open in any project/pane.
  // Refresh clean tabs only; unsaved drafts retain their original save baseline.
  useEffect(() => {
    const updated = (event: Event) => {
      const { path, content } = (event as CustomEvent<{ path: string; content: string }>).detail
      const tabPath = externalTabPath(path)
      setStates(all => Object.fromEntries(Object.entries(all).map(([project, state]) => [project, {
        ...state, panes: state.panes.map(pane => ({ ...pane, tabs: pane.tabs.map(tab =>
          tab.path === tabPath && tab.content === tab.savedContent && tab.status !== 'saving'
            ? { ...tab, content, savedContent: content, committedContent: content, status: 'idle' as const }
            : tab,
        ) })),
      }])))
    }
    window.addEventListener('mew:external-file-updated', updated)
    const databaseUpdated = (event: Event) => {
      const { project: targetProject, path: targetPath, content, workspacePath } = (event as CustomEvent<{ project: string; path: string; content: string; workspacePath?: string }>).detail
      if ((workspacePath !== undefined || requestScope) && workspacePath !== workspaceScope) return
      setStates(all => Object.fromEntries(Object.entries(all).map(([scope, state]) => [scope, {
        ...state, panes: state.panes.map(pane => ({ ...pane, tabs: pane.tabs.map(tab => {
          const file = editorFile(tab.path, scope)
          return file.project === targetProject && file.path === targetPath && tab.content === tab.savedContent && tab.status !== 'saving'
            ? { ...tab, content, savedContent: content, status: 'idle' as const }
            : tab
        }) })),
      }])))
    }
    window.addEventListener('mew:database-page-updated', databaseUpdated)
    return () => {
      window.removeEventListener('mew:external-file-updated', updated)
      window.removeEventListener('mew:database-page-updated', databaseUpdated)
    }
  }, [workspaceScope, requestScope])

  const stateOf = (p: string) => statesRef.current[p] ?? EMPTY
  const paneOf = (p: string, paneId?: string) => {
    const s = stateOf(p)
    const id = paneId ?? s.focusedPaneId
    return s.panes.find((x) => x.id === id) ?? s.panes[0]
  }
  /** 그 프로젝트에서 이 경로로 열린 탭 아무거나 — 내용·저장 상태는 칸이 달라도 같은 것을 본다 */
  const findTab = (p: string, path: string) => {
    const matches = stateOf(p).panes.flatMap(pane => pane.tabs).filter(tab => tab.path === path)
    return matches.find(tab => !tab.revalidating && !tab.deferredLoad) ?? matches[0]
  }

  /** 한 프로젝트의 화면 상태만 바꾼다 — 다른 프로젝트 상태는 그대로 둔다 */
  const patch = useCallback((p: string, fn: (prev: ProjectTabs) => ProjectTabs) => {
    setStates((all) => {
      const previous = all[p] ?? EMPTY
      const next = fn(previous)
      return next === previous ? all : { ...all, [p]: { ...next, panes: next.panes.map(pane => recordPaneActivation(previous.panes.find(old => old.id === pane.id), pane)) } }
    })
  }, [])

  /** 칸 하나만 바꾼다 */
  const patchPane = useCallback(
    (p: string, paneId: string, fn: (pane: Pane) => Pane) => {
      patch(p, (s) => ({ ...s, panes: s.panes.map((x) => (x.id === paneId ? fn(x) : x)) }))
    },
    [patch],
  )

  /** 같은 경로를 연 칸만 갱신한다. 다른 칸·탭의 객체 identity를 보존해 파일 응답이 넓은 리렌더를 만들지 않게 한다. */
  const mapTabsAtPath = useCallback(
    (p: string, path: string, fn: (t: Tab) => Tab) => {
      patch(p, (s) => {
        let changed = false
        const panes = s.panes.map((pane) => {
          let paneChanged = false
          const tabs = pane.tabs.map(tab => {
            if (tab.path !== path) return tab
            const next = fn(tab)
            if (Object.keys(next).length === Object.keys(tab).length && (Object.keys(next) as (keyof Tab)[]).every(key => Object.is(tab[key], next[key]))) return tab
            paneChanged = true
            return next
          })
          if (!paneChanged) return pane
          changed = true
          return { ...pane, tabs }
        })
        return changed ? { ...s, panes } : s
      })
    },
    [patch],
  )

  useEffect(() => {
    const revalidate = () => {
      for (const [scopeProject, state] of Object.entries(statesRef.current)) {
        for (const filePath of new Set(state.panes.flatMap(pane => pane.tabs.map(tab => tab.path)))) {
          dropCachedFile(scopeProject, filePath)
          const diff = gitDiffTarget(filePath)
          const file = diff ? { project: diff.project, path: [diff.repositoryPath, diff.filePath].filter(Boolean).join('/') } : editorFile(filePath, scopeProject)
          void trackRefresh(mewFetch(`/api/file-access?project=${encodeURIComponent(file.project)}&path=${encodeURIComponent(file.path)}${isExternalTabPath(filePath) ? '&external=1' : ''}`)
            .then(response => response.ok ? response.json() as Promise<{ view: boolean; edit: boolean }> : { view: false, edit: false })
            .then(access => patch(scopeProject, current => prunePanes({ ...current, panes: current.panes.map(pane => {
              const tabs = access.view ? pane.tabs.map(tab => tab.path === filePath ? { ...tab, editable: !diff && canOpenEditorFile(filePath) && access.edit } : tab) : pane.tabs.filter(tab => tab.path !== filePath)
              return pane.activePath === filePath && !access.view ? activatePaneTab({ ...pane, tabs }, mostRecentTab(pane, tabs)) : { ...pane, tabs }
            }) })))
            .catch(() => mapTabsAtPath(scopeProject, filePath, tab => ({ ...tab, editable: false }))))
        }
      }
    }
    window.addEventListener('mew:permissions-changed', revalidate)
    return () => window.removeEventListener('mew:permissions-changed', revalidate)
  }, [patch, mapTabsAtPath, trackRefresh, dropCachedFile, mewFetch])

  const setActivePath = useCallback(
    (path: string | null, paneId?: string, tabId?: string) => {
      const p = projectRef.current
      const id = paneId ?? stateOf(p).focusedPaneId
      const key = `${p}\0${id}`
      fileNavigationRef.current.set(key, (fileNavigationRef.current.get(key) ?? 0) + 1)
      patchPane(p, id, (pane) => activatePaneTab(pane, path ? matchingPaneTab(pane, path, tabId) : undefined))
    },
    [patchPane],
  )

  /** 포커스 칸 옮기기 — 커밋·단축키·터미널 붙여넣기가 어느 칸을 가리키는지가 이걸로 정해진다 */
  const focusPane = useCallback(
    (paneId: string) => {
      patch(projectRef.current, (s) => (s.focusedPaneId === paneId ? s : { ...s, focusedPaneId: paneId }))
    },
    [patch],
  )

  const recoveryScope = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    recoveryScope.current = controller
    return () => controller.abort()
  }, [sessionKey])

  // A different browser can inherit the copied ledger without the old localStorage keys.
  const repairFailedRestore = useCallback(async (p: string, failed: Tab, isCurrent: () => boolean) => {
    const signal = recoveryScope.current?.signal
    if (!signal || !workspaceScope || workspaceScope !== presentationScope) return false
    const candidates = stateOf(p).panes.flatMap(pane => pane.tabs).filter(tab =>
      tab.documentId === failed.documentId || (tab.restoredFromSession && tab.deferredLoad))
    const paths = [...new Set(candidates.map(tab => tab.path))]
    const missing = await findMissingEditorFiles(paths, p, { workspacePath: workspaceScope, projectPath: presentationScope }, mewFetch, signal)
    if (signal.aborted || !isCurrent()) return true
    if (!missing.has(failed.path)) return false
    const missingDocuments = new Map(candidates.filter(tab => missing.has(tab.path)).map(tab => [tab.documentId, tab.path]))
    patch(p, current => {
      if (signal.aborted || !isCurrent()) return current
      return { ...current, panes: current.panes.map(pane => {
        const tabs = pane.tabs.filter(tab => {
          const stillRestoring = tab.deferredLoad || tab.revalidating
          const hasDraft = tab.content !== tab.savedContent || tab.status === 'saving'
          return !stillRestoring || hasDraft || missingDocuments.get(tab.documentId) !== tab.path
        })
        if (tabs.length === pane.tabs.length) return pane
        const active = activePaneTab(pane)
        return activatePaneTab({ ...pane, tabs }, active && tabs.includes(active) ? active : mostRecentTab(pane, tabs))
      }) }
    })
    return true
  }, [workspaceScope, presentationScope, mewFetch, patch])

  const openFileIn = useCallback(
    // forceNewTab: 이미 열려 있지 않은 문서라도 미리보기 탭 자리를 재사용하지 않고 항상 새 탭으로 연다
    // (에디터 안에서 Ctrl+클릭으로 내부 링크를 열 때 — 사이드바 클릭의 미리보기 재사용 동작과는 별개)
    (p: string, paneId: string, path: string, opts?: { preview?: boolean; forceNewTab?: boolean; replaceActive?: boolean; navigationIndex?: number; deferLoad?: boolean; restoring?: boolean; viewMode?: Tab['viewMode']; anchorLine?: number }) => {
      const pane = paneOf(p, paneId)
      const source = activePaneTab(pane)
      // A document visit changes the source tab even when another tab already
      // displays the destination. Ordinary open requests may select that tab.
      const existing = opts?.replaceActive ? source?.path === path ? source : undefined : matchingPaneTab(pane, path)
      const shared = !existing && opts?.replaceActive ? findTab(p, path) : undefined
      const supported = canOpenEditorFile(path)
      const diffTarget = gitDiffTarget(path)
      const file = editorFile(path, p)
      const preview = opts?.preview ?? true
      const external = isExternalTabPath(path)
      let cached: CachedFile | undefined = !supported || external || diffTarget ? undefined : getCachedFile(p, path)
      let trace: FileOpenTrace | undefined
      if (existing) {
        // 복원 때 뒤로 미뤘던 탭은 사용자가 고르는 바로 그때만 기존 전체 본문 요청을 시작한다.
        // 캐시된 본문이 있으면 이미 즉시 보이고, fetch는 최신본 확인 역할만 한다.
        const loadDeferred = existing.deferredLoad === true && !opts?.deferLoad
        if (loadDeferred) trace = startFileOpen()
        patchPane(p, paneId, (pane) => ({
          ...pane,
          tabs: pane.tabs.map((t) =>
            (t.id ? t.id !== existing.id : t.path !== path)
              ? t
              : {
                ...t,
                preview: !preview && t.preview ? false : t.preview,
                deferredLoad: loadDeferred ? false : t.deferredLoad,
                loading: loadDeferred ? cached === undefined && !diffTarget && (!supported || !mediaKind(path)) : t.loading,
                revalidating: loadDeferred ? !diffTarget && (!supported || !mediaKind(path)) : t.revalidating,
                editable: !supported || loadDeferred && !diffTarget && !mediaKind(path) ? false : t.editable,
                openTrace: trace ?? t.openTrace,
              },
          ),
          activePath: path,
          activeTabId: existing.id,
        }))
        if (!loadDeferred) return
      }
      // 마크다운이 아닌 파일(코드·설정 등)은 tiptap이 본문을 훼손하므로 plain 편집이 기본
      // svg는 md처럼 이미지 미리보기(hotview)로 먼저 연다
      const previewFirst = path.endsWith('.md') || path.endsWith('.svg')
      // 최근 연 파일이면 캐시된 본문으로 탭을 즉시 채운다 — 아래 fetch가 백그라운드에서
      // 최신본으로 재조정하지만 그 사이 빈 화면·"처음부터 로딩" 깜빡임을 없앤다
      if (!existing && !opts?.deferLoad && !diffTarget) trace = startFileOpen()
      markFileOpen(trace, 'cache-ready')
      const newTab: Tab = {
        ...blankTab(),
        path,
        editable: supported && !diffTarget && !!mediaKind(path),
        preview,
        viewMode: largeMarkdown(path, shared?.content ?? cached?.content ?? '') ? 'plain' : opts?.viewMode ?? (previewFirst ? 'hotview' : 'plain'),
        deferredLoad: opts?.deferLoad === true,
        loading: cached === undefined && !diffTarget && (!supported || !mediaKind(path)),
        revalidating: !diffTarget && (!supported || !mediaKind(path)),
        openTrace: trace,
        ...(cached
          ? { content: cached.content, savedContent: cached.content, committedContent: cached.content }
          : {}),
        ...(shared ? { content: shared.content, savedContent: shared.savedContent, committedContent: shared.committedContent, rules: shared.rules, status: shared.status } : {}),
      }
      if (!existing) {
        patchPane(p, paneId, (pane) => {
          if (opts?.replaceActive) {
            const active = activePaneTab(pane)
            if (active && active.content === active.savedContent && active.status !== 'saving') {
              const replacement = { ...newTab, id: active.id, navigation: nextTabNavigation(active, path, opts.navigationIndex) }
              return activatePaneTab({ ...pane, tabs: pane.tabs.map(tab => tab === active ? replacement : tab) }, replacement)
            }
            return activatePaneTab({ ...pane, tabs: [...pane.tabs, newTab] }, newTab)
          }
          if (opts?.forceNewTab) return activatePaneTab({ ...pane, tabs: [...pane.tabs, newTab] }, newTab)
          // 미리보기 탭은 칸마다 하나만 유지 — 새로 여는 문서가 그 자리를 재사용
          const previewIdx = pane.tabs.findIndex((t) => t.preview)
          if (previewIdx === -1) return activatePaneTab({ ...pane, tabs: [...pane.tabs, newTab] }, newTab)
          const next = [...pane.tabs]
          next[previewIdx] = newTab
          return activatePaneTab({ ...pane, tabs: next }, newTab)
        })
      }
      // 세션 복원은 활성 탭 외에는 본문·규칙 요청을 만들지 않는다. 탭 순서·배치·캐시 본문은
      // 위에서 이미 복원됐고, 비활성 탭을 고르면 existing 분기의 deferredLoad가 여기로 이어진다.
      if (opts?.deferLoad || diffTarget) return
      // 바이너리 미디어는 뷰어가 /api/raw로 직접 스트리밍한다 — utf-8 fetch도 규칙 검사도 없음
      if (supported && mediaKind(path)) return
      const requestEpoch = workspaceRequestRef.current.epoch
      const requestKey = `${requestEpoch}\0${p}\0${path}`
      const requestToken = Symbol()
      const readBaseline = existing?.savedContent ?? shared?.savedContent ?? cached?.content ?? ''
      let previewBaseline: string | undefined
      const matchesReadBaseline = (content: string) => content === readBaseline || content === previewBaseline
      fileReadSequenceRef.current.set(requestKey, requestToken)
      const isCurrentWorkspace = () => requestEpoch === workspaceRequestRef.current.epoch && fileReadSequenceRef.current.get(requestKey) === requestToken
      const applyFullFile = ({ content, editable, version }: { content: string; editable: boolean; version?: FileVersion }) => {
          if (!isCurrentWorkspace()) return
          markFileOpen(trace, 'file-response')
          const confirmed = findTab(p, path)
          const superseded = confirmed && !matchesReadBaseline(confirmed.savedContent) && confirmed.savedContent !== content
          if (!external && !superseded) putCachedFile(p, path, { content, editable, version })
          mapTabsAtPath(p, path, (t) => {
            // A different pane may have saved this path while its read was pending.
            // Do not replace that newer confirmed buffer or its save baseline.
            if (!matchesReadBaseline(t.savedContent) && t.savedContent !== content) {
              return { ...t, loading: false, revalidating: false, editable }
            }
            const edited = t.content !== t.savedContent
            // 확인 중 다른 패널이 바꾼 버퍼는 보존한다. 디스크까지 바뀌었다면 옛 저장 기준을
            // 유지해 뒤의 CAS 저장이 서버 변경을 조용히 덮어쓰지 못하도록 한다.
            const conflict = edited && t.savedContent !== content
            return {
              ...t,
              viewMode: !edited && (t.loading || t.revalidating) && largeMarkdown(path, content) ? 'plain' : t.viewMode,
              content: edited ? t.content : content,
              savedContent: conflict ? t.savedContent : content,
              committedContent: content,
              status: conflict ? 'error' : 'idle',
              ...(conflict ? { statusMessage: uiText('파일을 불러오는 동안 내용이 변경되었습니다. 다시 열어 주세요.') } : {}),
              loading: false,
              revalidating: false,
              editable,
              openTrace: trace ?? t.openTrace,
              anchorPreview: undefined,
            }
          })
      }
      const handleOpenError = async (err: unknown) => {
        if (!isCurrentWorkspace()) return
        if (existing?.restoredFromSession && existing.deferredLoad && err instanceof ApiResponseError && err.status === 404 && !external) {
          if (await repairFailedRestore(p, existing, isCurrentWorkspace) || !isCurrentWorkspace()) return
        }
        // 열 수 없는 파일(게스트 권한 밖 등)은 빈 탭만 남아 "아무 일도 안 일어난" 것처럼 보인다 — 이유를 띄운다
        if (!external) dropCachedFile(p, path)
        mapTabsAtPath(p, path, tab => ({ ...tab, content: '', savedContent: '', committedContent: '', editable: false, loading: false, revalidating: false, status: 'error', statusMessage: err instanceof Error ? err.message : String(err), anchorPreview: undefined }))
        console.error(err)
        onNoticeRef.current(err instanceof Error ? err.message : String(err))
      }
      if (!supported) {
        // HEAD checks existence and the raw route's view/path permissions without reading binary bytes into the editor.
        const validation = mewFetch(external ? externalRawUrl(externalAbsolutePath(path)) : rawUrl(file.path, file.project), { method: 'HEAD' })
          .then(response => {
            if (!response.ok) {
              if (response.status === 401) window.dispatchEvent(new Event('mew:auth-expired'))
              throw new ApiResponseError(response.statusText || `HTTP ${response.status}`, response.status)
            }
            if (!isCurrentWorkspace()) return
            mapTabsAtPath(p, path, tab => ({ ...tab, content: '', savedContent: '', committedContent: '', editable: false, loading: false, revalidating: false, status: 'idle', statusMessage: undefined }))
          }).catch(handleOpenError)
        if (opts?.restoring) void trackRefresh(validation)
        return
      }
      // 목표 줄이 알려진 큰 plain 파일은 조각을 먼저 보여 준다. 조각 상태는 readOnly이고 cache에도
      // 저장하지 않는다. 뒤의 전체 요청이 완료되면 기존 편집·협업 경로로 원자적으로 바뀐다.
      const load = async () => {
        const showCachedFile = (snapshot: CachedFile) => {
          previewBaseline = snapshot.content
          markFileOpen(trace, 'cache-ready')
          mapTabsAtPath(p, path, tab => tab.content !== tab.savedContent || !matchesReadBaseline(tab.savedContent) ? tab : ({ ...tab, viewMode: largeMarkdown(path, snapshot.content) ? 'plain' : tab.viewMode, content: snapshot.content, savedContent: snapshot.content, committedContent: snapshot.content, loading: false, revalidating: true, editable: false }))
        }
        if (!external && !cached && opts?.anchorLine !== undefined && opts.viewMode === 'plain') {
          // A blocked/queued browser database must not hold up the first server read.
          let cacheDeadline: ReturnType<typeof setTimeout> | undefined
          try {
            cached = await Promise.race([
              loadCachedFile(p, path),
              new Promise<undefined>(resolve => { cacheDeadline = setTimeout(() => resolve(undefined), 40) }),
            ])
          } finally { clearTimeout(cacheDeadline) }
          if (!isCurrentWorkspace()) return
          if (cached) showCachedFile(cached)
        }
        if (!isCurrentWorkspace()) return
        const canPreviewAnchor = !external && cached === undefined && opts?.anchorLine !== undefined && opts.viewMode === 'plain'
        if (canPreviewAnchor) {
          const first = await fetchFileAnchorPreview(file.path, opts.anchorLine!, file.project)
          if (!isCurrentWorkspace()) return
          if (!first.partial) {
            applyFullFile(first)
            return
          }
          markFileOpen(trace, 'anchor-preview')
          previewBaseline = first.content
          mapTabsAtPath(p, path, (t) => ({
            ...t,
            content: first.content,
            savedContent: first.content,
            committedContent: first.content,
            status: 'idle',
            loading: false,
            revalidating: true,
            editable: first.editable,
            openTrace: trace ?? t.openTrace,
            anchorPreview: {
              anchorLine: first.anchorLine,
              lineStart: first.lineStart,
              lineEnd: first.lineEnd,
              totalLines: first.totalLines,
              version: first.version,
            },
          }))
          applyFullFile(await fetchFile(file.path, file.project))
        } else {
          // Start the authoritative read before opening persistent storage. A late
          // disk snapshot can preview text, but cannot delay or replace validation.
          const reading = external ? fetchExternalFile(externalAbsolutePath(path)) : fetchFile(file.path, file.project, cached)
          let pending = true
          if (!external && !cached) void loadCachedFile(p, path).then(snapshot => {
            if (pending && isCurrentWorkspace() && snapshot) showCachedFile(snapshot)
          }).catch(() => {})
          try { applyFullFile(await reading) } finally { pending = false }
        }
      }
      const loading = load().catch(handleOpenError)
      if (opts?.restoring && cached === undefined) void trackRefresh(loading)
      if (!external) {
        // MOC·링크 검사는 본문 표시의 선행조건이 아니다. 로컬 서버에서 동기 검사하는 비용도 있으므로
        // 첫 편집기 paint 뒤에 시작한다. 실패해도 본문을 막지 않는 기존 계약은 그대로다.
        afterFirstPaint(() => {
          if (!isCurrentWorkspace()) return
          fetchRules(file.path, file.project)
            .then((rules) => {
              if (!isCurrentWorkspace()) return
              markFileOpen(trace, 'rules-response')
              mapTabsAtPath(p, path, (t) => ({ ...t, rules }))
            })
            .catch(console.error)
        })
      }
    },
    [repairFailedRestore, patchPane, mapTabsAtPath, trackRefresh, getCachedFile, putCachedFile, dropCachedFile, mewFetch, externalRawUrl, rawUrl, loadCachedFile, fetchFileAnchorPreview, fetchFile, fetchExternalFile, fetchRules],
  )

  const openFile = useCallback(
    (path: string, opts?: { preview?: boolean; forceNewTab?: boolean; replaceActive?: boolean; navigationIndex?: number; paneId?: string; viewMode?: Tab['viewMode']; anchorLine?: number }) => {
      const p = projectRef.current
      const paneId = opts?.paneId ?? stateOf(p).focusedPaneId
      const active = activePaneTab(paneOf(p, paneId))
      const navigationKey = `${p}\0${paneId}`
      const sequence = (fileNavigationRef.current.get(navigationKey) ?? 0) + 1
      fileNavigationRef.current.set(navigationKey, sequence)
      if (!opts?.replaceActive || !active?.editable || active.content === active.savedContent && active.status !== 'saving') {
        openFileIn(p, paneId, path, opts)
        return
      }
      const epoch = workspaceRequestRef.current.epoch
      if (pageMutationRef.current === epoch) { openFileIn(p, paneId, path, opts); return }
      const pending = saveTimerRef.current
      if (pending?.project === p && pending.path === active.path) { clearTimeout(pending.timer); saveTimerRef.current = null }
      // Keep the current editor alive until its draft is saved, then replace its
      // tab in place. A save failure leaves the draft visible and opens nothing.
      const navigation = (async () => {
        await Promise.all([...inFlightSaves.current])
        if (workspaceRequestRef.current.epoch !== epoch || pageMutationRef.current === epoch) return
        const file = editorFile(active.path, p), content = active.content
        let saved = content
        if (isExternalTabPath(active.path)) await saveExternalFile(externalAbsolutePath(active.path), content, active.savedContent)
        else {
          const result = await saveFile(file.path, content, false, file.project, active.savedContent, workspaceScope)
          saved = result.content ?? content
        }
        if (workspaceRequestRef.current.epoch !== epoch) return
        if (!isExternalTabPath(active.path)) putCachedFile(p, active.path, { content: saved, editable: active.editable })
        mapTabsAtPath(p, active.path, tab => ({ ...tab, content: savedBuffer(tab.content, content, saved), savedContent: saved, status: 'saved' }))
        const currentPane = paneOf(p, paneId)
        if (fileNavigationRef.current.get(navigationKey) === sequence && currentPane.id === paneId && currentPane.activePath === active.path && activePaneTab(currentPane)?.id === active.id) openFileIn(p, paneId, path, opts)
      })().catch(error => onNoticeRef.current(error instanceof Error ? error.message : String(error)))
        .finally(() => inFlightSaves.current.delete(navigation))
      inFlightSaves.current.add(navigation)
    },
    [openFileIn, mapTabsAtPath, workspaceScope, saveExternalFile, saveFile, putCachedFile],
  )

  const navigateTab = useCallback((direction: -1 | 1, paneId?: string) => {
    const pane = paneOf(projectRef.current, paneId)
    const active = activePaneTab(pane)
    if (!active?.navigation) return
    const index = active.navigation.index + direction
    if (index < 0 || index >= active.navigation.entries.length) return
    openFile(active.navigation.entries[index], { replaceActive: true, preview: false, paneId: pane.id, navigationIndex: index })
  }, [openFile])

  const openExternalFile = useCallback(
    (absolutePath: string, opts?: { paneId?: string }) => {
      const p = projectRef.current
      openFileIn(p, opts?.paneId ?? stateOf(p).focusedPaneId, externalTabPath(absolutePath), { preview: true })
    },
    [openFileIn],
  )

  // 브라우저를 껐다 켜거나 F5로 새로고침해도 열려 있던 탭들과 분할 배치를 복원한다. 루트 프로젝트별
  // 현재 저장 scope마다 한 번만 — StrictMode의 이펙트 2회 실행도 hydratedRef가 막는다.
  useEffect(() => {
    if (hydratedRef.current === sessionKey) return
    hydratedRef.current = null
    // 계정 원장이 기준이다. 새 기기에서 로컬 빈 상태가 서버 복원값을 덮기 전에 응답을 기다린다.
    if (!workspaceScope || !presentationScope || !accountHydrated) return
    const carry = hydratedAccountRef.current === accountScope && hydratedPresentationRef.current === presentationScope && hydratedWorkspaceRef.current !== workspaceScope ? statesRef.current[project] : undefined
    if (hydratedAccountRef.current !== accountScope || hydratedWorkspaceRef.current !== workspaceScope || hydratedPresentationRef.current !== presentationScope) {
      hydratedAccountRef.current = accountScope
      hydratedWorkspaceRef.current = workspaceScope
      hydratedPresentationRef.current = presentationScope
      setStates({})
      pendingRestoreLoadsRef.current.clear()
      fileReadSequenceRef.current.clear()
    }
    // 같은 API 프로젝트(`.workspace`, `docs`)라도 루트가 바뀌면 이전 루트의 열린 탭은
    // 메모리에서도 즉시 버린다. 저장분은 workspaceScope별 키에 남아 다시 돌아올 때 복원된다.
    setHydratedSession(null)
    const savedTabs = (scope: string) => normalizeStoredTabs(accountTabs?.[scope]) ?? readStoredTabs(openTabsKey(scope, presentationScope))
    const accountStored = normalizeStoredTabs(accountTabs?.[project])
    const stored = carry ? { ...carry, panes: carry.panes.map(pane => ({ ...pane, tabs: pane.tabs.map(tab => ({ path: tab.path, preview: tab.preview, viewMode: tab.viewMode })) })) }
      : project === '.workspace' ? mergeEditorTabs(savedTabs(project), accountStored ? normalizeStoredTabs(accountTabs?.docs) : savedTabs('docs')) : savedTabs(project)
    const controller = new AbortController()
    const restore = (verified: StoredTabs | null) => {
      if (controller.signal.aborted || latestHydration.current.sessionKey !== sessionKey || latestHydration.current.accountTabs !== accountTabs) return
      const waitedForFiles = checkingLegacySession.current === sessionKey
      checkingLegacySession.current = null
      hydratedRef.current = sessionKey
      if (accountStored) receivedTabsRef.current.set(tabsCacheKey(project), JSON.stringify(accountStored))
      // Restore all shells in one update. Looking up existing tabs while queuing a
      // reset still sees the previous root's same-named files and can skip members.
      const restored: ProjectTabs = alignEditorPaneSlots(verified ? {
        panes: verified.panes.map(pane => ({
          id: pane.id,
          activePath: pane.activePath,
          tabs: [...new Map(pane.tabs.map(tab => [tab.path, tab])).values()].map(tab => {
            const supported = canOpenEditorFile(tab.path)
            const cached = !supported || isExternalTabPath(tab.path) || gitDiffTarget(tab.path) ? undefined : getCachedFile(project, tab.path)
            return {
              ...blankTab(), ...tab, restoredFromSession: true, editable: supported && !gitDiffTarget(tab.path) && !!mediaKind(tab.path), deferredLoad: true, loading: !cached && !gitDiffTarget(tab.path) && (!supported || !mediaKind(tab.path)), revalidating: !gitDiffTarget(tab.path) && (!supported || !mediaKind(tab.path)),
              ...(cached ? { viewMode: largeMarkdown(tab.path, cached.content) ? 'plain' as const : tab.viewMode, content: cached.content, savedContent: cached.content, committedContent: cached.content } : {}),
            }
          }),
        })),
        layout: verified.layout,
        focusedPaneId: verified.focusedPaneId,
      } : EMPTY, desktopPaneIdsRef.current ?? [], desktopFocusedPaneIdRef.current)
      patch(project, current => {
        if (!waitedForFiles || !current.panes.some(pane => pane.tabs.length)) return restored
        // File selection in the explorer can open a tab while a legacy copy is being checked.
        // Preserve those live buffers and focus. Append any other confirmed tabs to their slots.
        const opened = new Set(current.panes.flatMap(pane => pane.tabs.map(tab => tab.path)))
        const slots = alignEditorPaneSlots(restored, current.panes.map(pane => pane.id))
        return { ...current, panes: current.panes.map((pane, index) => {
          const additions = slots.panes[index].tabs.filter(tab => !opened.has(tab.path))
          const active = activePaneTab(pane) ?? additions.find(tab => tab.path === slots.panes[index].activePath) ?? additions[0]
          return activatePaneTab({ ...pane, tabs: [...pane.tabs, ...additions] }, active)
        }) }
      })
      pendingRestoreLoadsRef.current.add(sessionKey)
      setHydratedSession(sessionKey)
    }
    const result = stored && !carry
      ? recoverLegacyEditorTabs(stored, readLegacyTabEvidence(project), project,
          { workspacePath: workspaceScope, projectPath: presentationScope }, mewFetch, controller.signal)
      : stored
    if (result instanceof Promise) {
      checkingLegacySession.current = sessionKey
      void result.then(restore, () => restore(stored))
    } else restore(result)
    return () => controller.abort()
  }, [accountHydrated, accountTabs, project, sessionKey, accountScope, workspaceScope, presentationScope, tabsCacheKey, patch, getCachedFile, mewFetch])

  // 위 hydration effect가 만든 모든 탭이 상태에 붙은 뒤 활성 탭만 읽는다. statesRef 동기화 effect가
  // 선언 순서상 먼저 돌기 때문에 openFileIn은 deferred tab을 찾아 본문 요청만 시작한다.
  useEffect(() => {
    if (hydratedSession !== sessionKey) return
    const restoring = pendingRestoreLoadsRef.current.delete(sessionKey)
    const loads = (states[project]?.panes ?? []).flatMap(pane => {
      const active = activePaneTab(pane)
      const tab = active?.deferredLoad ? active : undefined
      return tab ? [{ paneId: pane.id, path: tab.path, preview: tab.preview, viewMode: tab.viewMode }] : []
    })
    for (const load of loads) {
      openFileIn(project, load.paneId, load.path, { restoring, preview: load.preview, viewMode: load.viewMode })
    }
  }, [project, sessionKey, hydratedSession, states, openFileIn])

  const pinTab = useCallback(
    (path: string, paneId?: string, tabId?: string) => {
      const p = projectRef.current
      patchPane(p, paneId ?? stateOf(p).focusedPaneId, (pane) => ({
        ...pane,
        tabs: pane.tabs.map((t) => (t.path === path && (!tabId || t.id === tabId) ? { ...t, preview: false } : t)),
      }))
    },
    [patchPane],
  )

  const reorderTabs = useCallback(
    (from: number, to: number, paneId?: string) => {
      const p = projectRef.current
      patchPane(p, paneId ?? stateOf(p).focusedPaneId, (pane) => {
        if (from === to || from < 0 || to < 0 || from >= pane.tabs.length || to >= pane.tabs.length) return pane
        const next = [...pane.tabs]
        const [moved] = next.splice(from, 1)
        next.splice(to, 0, moved)
        return { ...pane, tabs: next }
      })
    },
    [patchPane],
  )

  const setTabViewMode = useCallback(
    (path: string, viewMode: Tab['viewMode'], paneId?: string, tabId?: string) => {
      const p = projectRef.current
      patchPane(p, paneId ?? stateOf(p).focusedPaneId, (pane) => {
        const target = matchingPaneTab(pane, path, tabId)
        return { ...pane, tabs: pane.tabs.map(tab => tab === target ? { ...tab, viewMode } : tab) }
      })
    },
    [patchPane],
  )

  // 경로 기준으로 디스크에 저장 (git 커밋 없음)
  // statesRef로 최신 content를 읽어 디바운스 스테일 문제를 피하고, setState 업데이터 안에서 부수효과(fetch)를
  // 실행하지 않는다 — StrictMode가 업데이터 함수를 두 번 호출해 fetch가 중복 발생하는 것을 방지
  const autosave = useCallback(
    (p: string, path: string) => {
      if (workspaceRequestRef.current.scope !== workspaceScope || workspaceRequestRef.current.account !== accountScope) return
      const epoch = workspaceRequestRef.current.epoch
      const saveKey = JSON.stringify([workspaceRequestRef.current.epoch, p, path])
      const pending = fileSaveRequests.current.get(saveKey)
      if (pending) {
        queuedAutosaves.current.set(saveKey, { epoch: workspaceRequestRef.current.epoch, project: p, path })
        return
      }
      const tab = findTab(p, path)
      const file = editorFile(path, p)
      if (pageMutationIncludesRef.current(file) && pageMutationRef.current === workspaceRequestRef.current.epoch) return
      if (!tab || tab.content === tab.savedContent || isArchivedPath(file.path, file.project) || !tab.editable) return
      const content = tab.content
      mapTabsAtPath(p, path, (t) => ({ ...t, status: 'saving' }))
      const save = isExternalTabPath(path)
        ? saveExternalFile(externalAbsolutePath(path), content, tab.savedContent).then(() => ({ ok: true as const, commit: null, content }))
        : saveFile(file.path, content, false, file.project, tab.savedContent, workspaceScope)
      const request = save
        .then(result => {
          if (workspaceRequestRef.current.epoch !== epoch) return
          const saved = result.content ?? content
          if (!isExternalTabPath(path)) putCachedFile(p, path, { content: saved, editable: tab.editable })
          mapTabsAtPath(p, path, (t) =>
            t.content === content ? { ...t, content: saved, savedContent: saved, status: 'saved', statusMessage: 'Saved' }
              : saved !== content ? { ...t, content: savedBuffer(t.content, content, saved), savedContent: saved, status: 'idle' }
                : t.savedContent === tab.savedContent ? { ...t, savedContent: content, status: 'idle' } : t,
          )
        })
        .catch((err) => {
          if (workspaceRequestRef.current.epoch !== epoch) return
          saveFailureRef.current = err
          mapTabsAtPath(p, path, (t) => ({ ...t, status: 'error', statusMessage: err instanceof Error ? err.message : String(err) }))
        })
        .finally(() => {
          inFlightSaves.current.delete(request)
          if (fileSaveRequests.current.get(saveKey) === request) fileSaveRequests.current.delete(saveKey)
          if (queuedAutosaves.current.has(saveKey)) setSaveQueueVersion(version => version + 1)
        })
      fileSaveRequests.current.set(saveKey, request)
      inFlightSaves.current.add(request)
    },
    [mapTabsAtPath, accountScope, workspaceScope, isArchivedPath, saveExternalFile, saveFile, putCachedFile],
  )

  useEffect(() => {
    for (const [key, queued] of queuedAutosaves.current) {
      if (fileSaveRequests.current.has(key)) continue
      queuedAutosaves.current.delete(key)
      if (workspaceRequestRef.current.epoch === queued.epoch && findTab(queued.project, queued.path)?.status !== 'error') {
        autosave(queued.project, queued.path)
      }
    }
    // The state mirror effect runs first, so queued saves use the acknowledged baseline.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [states, saveQueueVersion, autosave])

  /**
   * 예약돼 있던 저장을 정리한다 — 지금 다루려는 탭(p/path) 것이면 취소만 하고(호출부가 곧
   * 직접 저장한다), 다른 탭 것이면 흘려버리지 않고 그 자리에서 저장해 준다. 디바운스는 하나뿐이라
   * 다른 탭·다른 프로젝트로 옮겨 가며 편집해도 앞의 편집이 사라지지 않게 하는 장치다.
   */
  const settlePendingSave = useCallback(
    (p: string, path: string) => {
      const pending = saveTimerRef.current
      if (!pending) return
      clearTimeout(pending.timer)
      saveTimerRef.current = null
      if (pending.project !== p || pending.path !== path) autosave(pending.project, pending.path)
    },
    [autosave],
  )

  const scheduleAutosave = useCallback(
    (p: string, path: string) => {
      settlePendingSave(p, path)
      const timer = setTimeout(() => {
        saveTimerRef.current = null
        autosave(p, path)
      }, 500)
      saveTimerRef.current = { timer, project: p, path }
    },
    [autosave, settlePendingSave],
  )

  // Account updates change tab metadata while retaining this device's live buffers.
  useEffect(() => {
    if (hydratedSession !== sessionKey || !accountHydrated) return
    for (const [p, current] of Object.entries(states)) {
      const incoming = normalizeStoredTabs(accountTabs?.[p])
      if (!incoming) continue
      const key = tabsCacheKey(p), serialized = JSON.stringify(incoming)
      if (receivedTabsRef.current.get(key) === serialized) {
        remoteTabsPendingRef.current.delete(key)
        continue
      }
      if (notifiedTabsRef.current.get(key) === serialized) {
        receivedTabsRef.current.set(key, serialized)
        remoteTabsPendingRef.current.delete(key)
        continue
      }
      remoteTabsPendingRef.current.set(key, serialized)
      const paths = new Set(incoming.panes.flatMap(pane => pane.tabs.map(tab => tab.path)))
      const closing = current.panes.flatMap(pane => pane.tabs).filter(tab => !paths.has(tab.path)
        && !isExternalTabPath(tab.path) && !isGitTabPath(tab.path)
        && (tab.content !== tab.savedContent || tab.status === 'saving'))
      if (closing.length) {
        // A remote close waits for this device's autosave; errors retain the draft.
        for (const tab of closing) if (tab.status !== 'saving' && tab.status !== 'error') {
          settlePendingSave(p, tab.path)
          autosave(p, tab.path)
        }
        continue
      }
      receivedTabsRef.current.set(key, serialized)
      notifiedTabsRef.current.set(key, serialized)
      patch(p, previous => reconcileEditorTabs(previous, incoming, tab => {
        const supported = canOpenEditorFile(tab.path)
        const cached = supported ? getCachedFile(p, tab.path) : undefined
        return {
          ...blankTab(), ...tab, editable: supported && !!mediaKind(tab.path), deferredLoad: true,
          loading: !cached && (!supported || !mediaKind(tab.path)), revalidating: !supported || !mediaKind(tab.path),
          ...(cached ? { viewMode: largeMarkdown(tab.path, cached.content) ? 'plain' as const : tab.viewMode, content: cached.content, savedContent: cached.content, committedContent: cached.content } : {}),
        }
      }))
    }
  }, [accountTabs, accountHydrated, states, hydratedSession, sessionKey, tabsCacheKey, patch, autosave, settlePendingSave, getCachedFile])

  // 복원이 끝난(=상태가 만들어진) 프로젝트만 저장한다 — 아직 열어보지 않은 프로젝트의 저장분을
  // 빈 목록으로 덮어쓰지 않는다.
  useEffect(() => {
    // scope를 갈아끼운 첫 렌더에는 아직 옛 루트 상태가 남아 있다. 그 상태를 새 루트의
    // 저장 키에 쓰지 않고 hydration 업데이트가 반영된 다음 렌더까지 기다린다.
    if (!presentationScope || hydratedSession !== sessionKey) return
    for (const [p, s] of Object.entries(states)) {
      const payload = storedEditorTabs(s, p)
      const serialized = JSON.stringify(payload)
      const cacheKey = tabsCacheKey(p)
      if (remoteTabsPendingRef.current.has(cacheKey)) continue
      if (persistedTabsRef.current.get(cacheKey) !== serialized) {
        try {
          if (writeBrowserStorage(openTabsKey(p, presentationScope), serialized)) persistedTabsRef.current.set(cacheKey, serialized)
        } catch {
          // 로컬 복원은 fallback이다. 저장 실패는 이후 갱신 때 재시도한다.
        }
      }
      if (notifiedTabsRef.current.get(cacheKey) !== serialized) {
        onAccountTabsChange?.(p, payload)
        notifiedTabsRef.current.set(cacheKey, serialized)
      }
    }
  }, [states, sessionKey, hydratedSession, presentationScope, tabsCacheKey, onAccountTabsChange])

  const closeTab = useCallback(
    function close(path: string, paneId?: string, tabId?: string) {
      const p = projectRef.current
      const id = paneId ?? stateOf(p).focusedPaneId
      const closing = matchingPaneTab(paneOf(p, id), path, tabId)
      const mutation = pageMutationCompletionRef.current
      if (closing && closing.content !== closing.savedContent && mutation?.epoch === workspaceRequestRef.current.epoch
        && pageMutationIncludesRef.current(editorFile(path, p))) {
        void mutation.done.then(() => {
          setTimeout(() => {
            if (workspaceRequestRef.current.epoch !== mutation.epoch || projectRef.current !== p) return
            const pane = stateOf(p).panes.find(pane => pane.id === id)
            const latest = pane?.tabs.find(tab => closing.id ? tab.id === closing.id : tab.path === path)
            if (latest) close(latest.path, id, latest.id)
          }, 0)
        })
        return
      }
      // 디바운스를 기다리지 않고 닫히는 탭의 변경 내용을 즉시 디스크에 반영
      settlePendingSave(p, path)
      autosave(p, path)
      patch(p, (s) =>
        prunePanes({
          ...s,
          panes: s.panes.map((pane) => {
            if (pane.id !== id) return pane
            const closing = matchingPaneTab(pane, path, tabId)
            if (!closing) return pane
            const next = pane.tabs.filter(tab => tab !== closing)
            if (activePaneTab(pane) !== closing) return { ...pane, tabs: next }
            return activatePaneTab({ ...pane, tabs: next }, mostRecentTab(pane, next))
          }),
        }),
      )
      if (closing && stateOf(p).panes.every(pane =>
        pane.tabs.length === 0 || (pane.id === id && pane.tabs.length === 1 && pane.tabs[0] === closing)
      )) onLastTabClosedRef.current?.()
    },
    [autosave, settlePendingSave, patch],
  )

  const updateTabContent = useCallback(
    (path: string, content: string, paneId?: string) => {
      const p = projectRef.current
      const tab = matchingPaneTab(paneOf(p, paneId), path)
      if (!tab || !canOpenEditorFile(path) || tab.revalidating || workspaceRequestRef.current.scope !== workspaceScope || workspaceRequestRef.current.account !== accountScope) return
      // 편집이 시작되면 미리보기 탭을 고정 탭으로 승격 (VSCode와 동일)
      mapTabsAtPath(p, path, (t) => ({ ...t, content, preview: false }))
      if (workspaceScope && !isExternalTabPath(path) && !isGitTabPath(path)) {
        const title = splitFrontmatter(content).frontmatter?.title
        const previous = splitFrontmatter(tab.content).frontmatter?.title
        if (title !== undefined && title !== previous) {
          const file = editorFile(path, p)
          previewDocumentTitle(documentAbsolutePath(workspaceScope, workspaceDocsPath, file.project, file.path), title, 'editor')
        }
      }
      scheduleAutosave(p, path)
    },
    [mapTabsAtPath, scheduleAutosave, accountScope, workspaceScope, workspaceDocsPath],
  )

  useEffect(() => {
    const unsubscribe = subscribeTitlePreviews(() => {
      const drafts = Object.entries(titlePreviews())
      if (!workspaceScope || !drafts.length) return
      const p = projectRef.current
      patch(p, state => ({ ...state, panes: state.panes.map(pane => ({ ...pane, tabs: pane.tabs.map(tab => {
        if (isExternalTabPath(tab.path) || isGitTabPath(tab.path)) return tab
        const file = editorFile(tab.path, p), absolute = documentAbsolutePath(workspaceScope, workspaceDocsPath, file.project, file.path)
        const preview = drafts.find(([path]) => path === absolute)?.[1]
        if (!preview) return tab
        const content = withDocumentTitle(tab.content, preview.title)
        return content === tab.content ? tab : { ...tab, content }
      }) })) }))
    })
    return () => { unsubscribe(); if (workspaceScope) clearTitlePreviews(workspaceScope) }
  }, [workspaceScope, workspaceDocsPath, accountScope, patch])

  const saveCurrentTab = useCallback(
    async (commit = false) => {
      const epoch = workspaceRequestRef.current.epoch
      const p = projectRef.current
      const pane = paneOf(p)
      const tab = activePaneTab(pane) ?? null
      if (!tab || !tab.editable) return
      const file = editorFile(tab.path, p)
      if (pageMutationIncludesRef.current(file) && pageMutationRef.current === workspaceRequestRef.current.epoch) return
      const dirty = commit ? tab.content !== tab.committedContent : tab.content !== tab.savedContent
      if (!dirty || isArchivedPath(file.path, file.project)) return

      settlePendingSave(p, tab.path)
      mapTabsAtPath(p, tab.path, (t) => ({ ...t, status: 'saving' }))
      try {
        const external = isExternalTabPath(tab.path)
        const request = external
          ? saveExternalFile(externalAbsolutePath(tab.path), tab.content, tab.savedContent).then(result => ({ ...result, commit: null, content: tab.content }))
          : saveFile(file.path, tab.content, commit, file.project, tab.savedContent, workspaceScope)
        inFlightSaves.current.add(request)
        const result = await request.finally(() => inFlightSaves.current.delete(request))
        if (workspaceRequestRef.current.epoch !== epoch) return
        const saved = result.content ?? tab.content
        if (!external) putCachedFile(p, tab.path, { content: saved, editable: tab.editable })
        const message = commit
          ? `Committed${result.commit?.hash ? ' ' + result.commit.hash.slice(0, 7) : ''}`
          : 'Saved'
        mapTabsAtPath(p, tab.path, (t) => ({
          ...t,
          content: savedBuffer(t.content, tab.content, saved),
          savedContent: saved,
          committedContent: commit ? saved : t.committedContent,
          status: 'saved',
          statusMessage: message,
        }))
        if (commit && !external) {
          onCommitted()
          fetchRules(file.path, file.project)
            .then((rules) => { if (workspaceRequestRef.current.epoch === epoch) mapTabsAtPath(p, tab.path, (t) => ({ ...t, rules })) })
            .catch(console.error)
        }
      } catch (err) {
        if (workspaceRequestRef.current.epoch !== epoch) return
        mapTabsAtPath(p, tab.path, (t) => ({ ...t, status: 'error', statusMessage: err instanceof Error ? err.message : String(err) }))
      }
    },
    [settlePendingSave, mapTabsAtPath, onCommitted, workspaceScope, isArchivedPath, saveExternalFile, saveFile, putCachedFile, fetchRules],
  )

  // 서버에서 이미 쓰기+커밋까지 끝낸 내용(히스토리 되돌리기)을 탭 상태에 반영 — saveFile을 다시
  // 부르지 않고 saveCurrentTab(true) 성공 시와 동일하게 savedContent/committedContent를 맞춘다
  const applyRevertedContent = useCallback(
    (path: string, content: string) => {
      const p = projectRef.current
      const file = editorFile(path, p)
      // 되돌리기는 지금 버퍼를 통째로 대체하므로 이 탭에 예약된 저장은 취소한다
      settlePendingSave(p, path)
      putCachedFile(p, path, { content, editable: findTab(p, path)?.editable ?? true })
      mapTabsAtPath(p, path, (t) => ({ ...t, content, savedContent: content, committedContent: content, status: 'saved', statusMessage: 'Reverted' }))
      onCommitted()
      fetchRules(file.path, file.project)
        .then((rules) => mapTabsAtPath(p, path, (t) => ({ ...t, rules })))
        .catch(console.error)
    },
    [settlePendingSave, mapTabsAtPath, onCommitted, putCachedFile, fetchRules],
  )

  /** 탭을 다른 칸으로 옮긴다 (탭을 끌어 그 칸 가운데에 놓았을 때) */
  const moveTabToPane = useCallback(
    (path: string, fromPaneId: string, toPaneId: string, tabId?: string) => {
      if (fromPaneId === toPaneId) return
      patch(projectRef.current, (s) => {
        const from = s.panes.find((x) => x.id === fromPaneId)
        const moved = from ? matchingPaneTab(from, path, tabId) : undefined
        if (!moved || !s.panes.some((x) => x.id === toPaneId)) return s
        return prunePanes({
          ...s,
          focusedPaneId: toPaneId,
          panes: s.panes.map((pane) => {
            if (pane.id === fromPaneId) {
              const next = pane.tabs.filter(tab => tab !== moved)
              return activePaneTab(pane) === moved ? activatePaneTab({ ...pane, tabs: next }, mostRecentTab(pane, next)) : { ...pane, tabs: next }
            }
            if (pane.id !== toPaneId) return pane
            return activatePaneTab({ ...pane, tabs: [...pane.tabs, moved] }, moved)
          }),
        })
      })
    },
    [patch],
  )

  /** 탭을 끌어 칸의 가장자리에 놓았을 때 — 그 방향으로 새 칸을 세우고 탭을 옮긴다 */
  const splitWithTab = useCallback(
    (path: string, fromPaneId: string, targetPaneId: string, side: DropSide, tabId?: string) => {
      patch(projectRef.current, (s) => {
        const from = s.panes.find((x) => x.id === fromPaneId)
        const moved = from ? matchingPaneTab(from, path, tabId) : undefined
        if (!from || !moved || !s.panes.some((x) => x.id === targetPaneId)) return s
        // 그 칸의 유일한 탭을 자기 칸에서 갈라내면 옮기기 전과 같은 화면이 된다 — 하지 않는다
        if (from.id === targetPaneId && from.tabs.length === 1) return s
        const id = newPaneId()
        const rest = from.tabs.filter(tab => tab !== moved)
        return prunePanes({
          layout: splitLeaf(s.layout, targetPaneId, id, side),
          focusedPaneId: id,
          panes: [
            ...s.panes.map((pane) =>
              pane.id === fromPaneId
                ? activePaneTab(pane) === moved ? activatePaneTab({ ...pane, tabs: rest }, mostRecentTab(pane, rest)) : { ...pane, tabs: rest }
                : pane,
            ),
            { id, tabs: [moved], activePath: path, activeTabId: moved.id },
          ],
        })
      })
    },
    [patch],
  )

  /**
   * 사이드바에서 파일을 끌어 칸 가장자리에 놓았을 때 — 그 방향으로 **빈** 새 칸을 세우고 id를 돌려준다.
   * 탭은 호출한 쪽이 openFile(paneId)로 붙인다 — 탭 생성·본문 로딩 경로를 openFileIn 하나로 유지하기 위해서다.
   */
  const splitEmptyPane = useCallback(
    (targetPaneId: string, side: DropSide): string => {
      const id = newPaneId()
      patch(projectRef.current, (s) => {
        if (!s.panes.some((x) => x.id === targetPaneId)) return s
        return {
          layout: splitLeaf(s.layout, targetPaneId, id, side),
          focusedPaneId: id,
          panes: [...s.panes, { id, tabs: [], activePath: null }],
        }
      })
      return id
    },
    [patch],
  )

  // 파일/폴더 이름 변경을 열린 탭 경로에 반영
  const remapPaths = useCallback(
    (oldPath: string, newPath: string, type: 'file' | 'dir') => {
      const p = projectRef.current
      // 이름이 바뀐 경로의 캐시는 버린다 — 새 경로로 다시 열면 fetch가 채운다
      if (type === 'file') dropCachedFile(p, oldPath)
      const remap = (path: string) => {
        if (type === 'file') return path === oldPath ? newPath : path
        return path === oldPath || path.startsWith(oldPath + '/') ? newPath + path.slice(oldPath.length) : path
      }
      patch(p, (s) => ({
        ...s,
        panes: s.panes.map((pane) => ({
          ...pane,
          tabs: pane.tabs.map((t) => ({ ...t, path: remap(t.path), navigation: remapTabNavigation(t.navigation, remap) })),
          activePath: pane.activePath ? remap(pane.activePath) : pane.activePath,
        })),
      }))
      if (workspaceScope) {
        const from = editorFile(oldPath, p), to = editorFile(newPath, p)
        remapTitlePreviews([{ from: documentAbsolutePath(workspaceScope, workspaceDocsPath, from.project, from.path), to: documentAbsolutePath(workspaceScope, workspaceDocsPath, to.project, to.path), directory: type === 'dir' }])
      }
    },
    [patch, workspaceScope, workspaceDocsPath, dropCachedFile],
  )

  const prepareDocumentPageMutation = useCallback(async (fileProject = 'docs', includeExternal: boolean | string = true, resumeAutosave = true, flushDirty = true) => {
    const p = projectRef.current
    const epoch = workspaceRequestRef.current.epoch
    while (pageMutationCompletionRef.current?.epoch === epoch) await pageMutationCompletionRef.current.done
    if (workspaceRequestRef.current.epoch !== epoch) throw new Error('프로젝트가 변경되었습니다. 다시 시도하세요.')
    const previousSaveFailure = saveFailureRef.current
    const token = Symbol()
    let complete!: () => void
    const done = new Promise<void>(resolve => { complete = resolve })
    pageMutationCompletionRef.current = { epoch, token, done }
    pageMutationRef.current = epoch
    const root = mutationRootPath(workspaceScope, workspaceDocsPath, fileProject)
    const includesFile = (file: ReturnType<typeof editorFile>) => {
      if (fileProject === '*') return true
      if (isExternalTabPath(file.path)) {
        if (typeof includeExternal === 'string') return file.path === includeExternal
        return includeExternal && Boolean(workspaceScope) && externalAbsolutePath(file.path).replaceAll('\\', '/').startsWith(root)
      }
      return file.project === fileProject || Boolean(workspaceScope && (mutationRootPath(workspaceScope, workspaceDocsPath, file.project) + file.path).startsWith(root))
    }
    pageMutationIncludesRef.current = includesFile
    const release = () => {
      complete()
      if (pageMutationCompletionRef.current?.token !== token) return
      pageMutationCompletionRef.current = null
      pageMutationRef.current = null
      if (resumeAutosave) for (const tab of stateOf(p).panes.flatMap(pane => pane.tabs)) {
        if (tab.editable && tab.content !== tab.savedContent && includesFile(editorFile(tab.path, p))) {
          setTimeout(() => { if (workspaceRequestRef.current.epoch === epoch) autosave(p, tab.path) }, 500)
        }
      }
    }
    try {
      if (saveTimerRef.current) {
        const pending = saveTimerRef.current
        clearTimeout(pending.timer); saveTimerRef.current = null
        if (!includesFile(editorFile(pending.path, pending.project))) autosave(pending.project, pending.path)
      }
      await Promise.all([...inFlightSaves.current])
      if (flushDirty && saveFailureRef.current !== previousSaveFailure) throw saveFailureRef.current
      if (workspaceRequestRef.current.epoch !== epoch) throw new Error('프로젝트가 변경되었습니다. 다시 시도하세요.')
      if (!flushDirty) return release
      const dirty = new Map(stateOf(p).panes.flatMap(pane => pane.tabs).filter(tab => (includeExternal || !isExternalTabPath(tab.path)) && !isGitTabPath(tab.path) && includesFile(editorFile(tab.path, p)) && tab.content !== tab.savedContent && tab.editable).map(tab => [tab.path, tab]))
      const saves = await Promise.allSettled([...dirty.values()].map(async tab => {
        const file = editorFile(tab.path, p), content = tab.content
        const result = isExternalTabPath(tab.path)
          ? await saveExternalFile(externalAbsolutePath(tab.path), content, tab.savedContent).then(() => ({ content }))
          : await saveFile(file.path, content, false, file.project, tab.savedContent, workspaceScope)
        if (workspaceRequestRef.current.epoch !== epoch) return
        const saved = result.content ?? content
        mapTabsAtPath(p, tab.path, current => ({ ...current, content: savedBuffer(current.content, content, saved), savedContent: saved, status: 'saved' }))
      }))
      const failed = saves.find(result => result.status === 'rejected')
      if (failed) throw failed.reason
      if (workspaceRequestRef.current.epoch !== epoch) throw new Error('프로젝트가 변경되었습니다. 다시 시도하세요.')
      return release
    } catch (error) { release(); throw error }
  }, [mapTabsAtPath, autosave, workspaceScope, workspaceDocsPath, saveExternalFile, saveFile])

  const applyDocumentPageMutation = useCallback(async (result: DocumentPageMutation, fileProject = 'docs') => {
    if (workspaceRequestRef.current.scope !== workspaceScope || workspaceRequestRef.current.account !== accountScope) return
    const p = projectRef.current
    const epoch = workspaceRequestRef.current.epoch
    // The same document may be open from Documents or Files. Rebase its links in
    // the server's mutation coordinates, keeping the tab's original scope when possible.
    const changed = new Set(result.changed)
    const mutationRoot = mutationRootPath(workspaceScope, workspaceDocsPath, fileProject)
    const location = (path: string) => {
      if (isGitTabPath(path)) return
      if (isExternalTabPath(path)) {
        const absolute = externalAbsolutePath(path).replaceAll('\\', '/')
        if (!workspaceScope || !absolute.startsWith(mutationRoot)) return
        const before = absolute.slice(mutationRoot.length)
        const after = remapPagePath(before, result.moves)
        return { before, after, tabPath: before === after ? path : externalTabPath(mutationRoot + after) }
      }
      const file = editorFile(path, p)
      const tabRoot = mutationRootPath(workspaceScope, workspaceDocsPath, file.project)
      const absolute = tabRoot + file.path
      if (!absolute.startsWith(mutationRoot)) return
      const before = absolute.slice(mutationRoot.length)
      const after = remapPagePath(before, result.moves)
      const destination = mutationRoot + after
      const tabPath = destination.startsWith(tabRoot)
        ? editorTabPath(file.project, destination.slice(tabRoot.length), p)
        : editorTabPath(fileProject, after, p)
      return { before, after, tabPath }
    }
    const removed = (relative: string) => result.removed && (relative === result.removed.path || result.removed.directory && relative.startsWith(result.removed.path + '/'))
    const remapHistoryPath = (path: string) => {
      const target = location(path)
      return target && removed(target.after) ? null : target?.tabPath ?? path
    }
    const mapTab = (tab: Tab): Tab => {
      const navigation = remapTabNavigation(tab.navigation, remapHistoryPath)
      const target = location(tab.path)
      if (!target) return { ...tab, navigation }
      const diskChanged = target.before !== target.after || changed.has(target.after)
      if (diskChanged) dropCachedFile(p, tab.path)
      else if (tab.content === tab.savedContent) return { ...tab, navigation }
      if (!tab.editable || !/\.md$/i.test(target.before)) return { ...tab, navigation, path: target.tabPath }
      const rewrite = (text: string) => rewritePageLinks(text, target.before, target.after, result.moves, result)
      const savedContent = rewrite(tab.savedContent)
      if (!diskChanged && savedContent !== tab.savedContent) return { ...tab, navigation }
      return { ...tab, navigation, path: target.tabPath, content: rewrite(tab.content), savedContent, committedContent: rewrite(tab.committedContent) }
    }
    if (saveTimerRef.current) {
      const pending = saveTimerRef.current
      clearTimeout(pending.timer); saveTimerRef.current = null
      if (!location(pending.path)) autosave(pending.project, pending.path)
    }
    const reads = new Map(stateOf(p).panes.flatMap(pane => pane.tabs).filter(tab => {
      const target = location(tab.path)
      return target && !removed(target.after) && !tab.deferredLoad && !mediaKind(target.tabPath)
        && canOpenEditorFile(target.tabPath) && (target.before !== target.after || changed.has(target.after))
    }).map(tab => {
      const mapped = mapTab(tab)
      return [mapped.path, mapped.savedContent]
    }))
    patch(p, state => {
      const panes = state.panes.map(pane => {
        const remaining = !result.removed ? pane.tabs : pane.tabs.filter(tab => {
          const target = location(tab.path)
          if (!target || !removed(target.after)) return true
          dropCachedFile(p, tab.path)
          return false
        })
        const next = remaining.map(mapTab)
        const active = activePaneTab(pane)
        const mappedActive = active ? next[remaining.indexOf(active)] ?? mostRecentTab(pane, next) : undefined
        return activatePaneTab({ ...pane, tabs: next }, mappedActive)
      })
      const updated = { ...state, panes }
      return result.removed ? prunePanes(updated) : updated
    })
    if (workspaceScope) {
      remapTitlePreviews(result.moves.map(move => ({ ...move, from: documentAbsolutePath(workspaceScope, workspaceDocsPath, fileProject, move.from), to: documentAbsolutePath(workspaceScope, workspaceDocsPath, fileProject, move.to) })))
      if (result.removed) clearTitlePreviews(documentAbsolutePath(workspaceScope, workspaceDocsPath, fileProject, result.removed.path))
    }
    // A file fetch started before promotion cannot populate its newly mapped tab.
    // Refresh current paths while retaining edits made during the structural request.
    await Promise.all([...reads].map(async ([path, baseline]) => {
      const file = editorFile(path, p)
      const key = `${epoch}\0${p}\0${path}`, token = Symbol()
      fileReadSequenceRef.current.set(key, token)
      try {
        const external = isExternalTabPath(path)
        const { content, editable, version } = external
          ? { ...await fetchExternalFile(externalAbsolutePath(path)), version: undefined }
          : await fetchFile(file.path, file.project)
        if (workspaceRequestRef.current.epoch !== epoch || fileReadSequenceRef.current.get(key) !== token) return
        const confirmed = findTab(p, path)
        if (!external && (!confirmed || confirmed.savedContent === baseline || confirmed.savedContent === content)) putCachedFile(p, path, { content, editable, version })
        mapTabsAtPath(p, path, tab => tab.savedContent !== baseline && tab.savedContent !== content ? tab : ({ ...tab, content: tab.content === tab.savedContent ? content : savedBuffer(tab.content, tab.savedContent, content), savedContent: content, editable, loading: false, revalidating: false }))
        if (workspaceScope) {
          const absolute = external ? externalAbsolutePath(path) : documentAbsolutePath(workspaceScope, workspaceDocsPath, file.project, file.path)
          const previousTitle = splitFrontmatter(baseline).frontmatter?.title, confirmedTitle = splitFrontmatter(content).frontmatter?.title
          if (previousTitle !== undefined) clearTitlePreviews(absolute, previousTitle)
          if (confirmedTitle !== undefined) clearTitlePreviews(absolute, confirmedTitle)
        }
      } catch (error) {
        if (workspaceRequestRef.current.epoch === epoch && fileReadSequenceRef.current.get(key) === token) onNoticeRef.current(error instanceof Error ? error.message : String(error))
      }
    }))
    for (const path of reads.keys()) setTimeout(() => { if (projectRef.current === p && workspaceRequestRef.current.epoch === epoch) autosave(p, path) }, 500)
  }, [patch, autosave, mapTabsAtPath, workspaceScope, workspaceDocsPath, accountScope, dropCachedFile, fetchFile, fetchExternalFile, putCachedFile])

  useEffect(() => registerDatabasePageMutations({
    prepare: prepareDocumentPageMutation,
    apply: applyDocumentPageMutation,
    previewTitle: (fileProject, path, title) => workspaceScope
      ? previewDatabaseDocumentTitle(documentAbsolutePath(workspaceScope, workspaceDocsPath, fileProject, path), title)
      : () => {},
  }), [prepareDocumentPageMutation, applyDocumentPageMutation, accountScope, workspaceScope, workspaceDocsPath, registerDatabasePageMutations])

  const refreshTaskDocuments = useCallback(async (changes: TaskDocumentChange[]) => {
    const p = projectRef.current, epoch = workspaceRequestRef.current.epoch
    const docsRoot = (workspaceDocsPath ?? `${workspaceScope}/docs`).replace(/\/$/, '')
    const relative = (path: string, fileProject: string) => {
      if (fileProject === '.workspace') return path
      const root = fileProject === 'docs' ? docsRoot : `${workspaceScope}/${fileProject}`
      const absolute = `${workspaceScope}/${path}`
      return absolute.startsWith(`${root}/`) ? absolute.slice(root.length + 1) : null
    }
    const deleted = changes.filter(change => !change.after)
    const updates = changes.filter(change => change.after !== null)
    const isDeleted = (path: string) => {
      if (isExternalTabPath(path) || isGitTabPath(path)) return false
      const file = editorFile(path, p)
      return deleted.some(change => relative(change.before.path!, file.project) === file.path)
    }
    const match = (path: string) => {
      if (isExternalTabPath(path) || isGitTabPath(path)) return undefined
      const file = editorFile(path, p)
      const candidates = updates.map(change => ({
        next: relative(change.after.path!, file.project),
        previous: relative(change.before?.path ?? change.after.path!, file.project),
      }))
      const change = candidates.find(change => change.previous === file.path) ?? candidates.find(change => change.next === file.path)
      if (change?.next != null) return { project: file.project, path: change.next }
    }
    const remap = (path: string) => {
      const next = match(path)
      return next ? editorTabPath(next.project, next.path, p) : path
    }
    const reads = new Map<string, { file: { project: string; path: string }; baseline: string }>()
    for (const tab of stateOf(p).panes.flatMap(pane => pane.tabs)) {
      if (isDeleted(tab.path)) {
        dropCachedFile(p, tab.path)
        fileReadSequenceRef.current.delete(`${epoch}\0${p}\0${tab.path}`)
        continue
      }
      const next = match(tab.path)
      if (!next) continue
      dropCachedFile(p, tab.path)
      const nextPath = remap(tab.path)
      if (!tab.deferredLoad) reads.set(nextPath, { file: next, baseline: tab.savedContent })
    }
    patch(p, state => prunePanes({ ...state, panes: state.panes.map(pane => {
      const tabs = pane.tabs.flatMap(tab => {
        const gone = isDeleted(tab.path)
        if (gone && tab.content === tab.savedContent) return []
        return [{ ...tab, path: remap(tab.path), navigation: remapTabNavigation(tab.navigation, path => isDeleted(path) ? null : remap(path)),
          ...(gone ? { editable: false, loading: false, revalidating: false, deferredLoad: false, status: 'error' as const, statusMessage: `${uiText('문서를 찾을 수 없습니다:')} ${tab.path}` } : {}) }]
      })
      const next = { ...pane, tabs, activePath: pane.activePath ? remap(pane.activePath) : null }
      return pane.activePath && !tabs.some(tab => tab.path === remap(pane.activePath!)) ? activatePaneTab(next, mostRecentTab(pane, tabs)) : next
    }) }))
    for (const [key, queued] of queuedAutosaves.current) if (queued.project === p && isDeleted(queued.path)) queuedAutosaves.current.delete(key)
    if (workspaceScope) {
      for (const change of deleted) clearTitlePreviews(`${workspaceScope}/${change.before.path}`)
      remapTitlePreviews(updates.flatMap(change => change.before?.path && change.after.path && change.before.path !== change.after.path
      ? [{ from: `${workspaceScope}/${change.before.path}`, to: `${workspaceScope}/${change.after.path}` }] : []))
    }
    if (saveTimerRef.current?.project === p) {
      const pending = saveTimerRef.current
      if (isDeleted(pending.path)) {
        clearTimeout(pending.timer); saveTimerRef.current = null
      } else if (match(pending.path)) {
        clearTimeout(pending.timer); saveTimerRef.current = null
        setTimeout(() => { if (workspaceRequestRef.current.epoch === epoch) autosave(p, remap(pending.path)) }, 500)
      }
    }
    const results = await Promise.allSettled([...reads].map(async ([path, { file, baseline }]) => {
      const key = `${epoch}\0${p}\0${path}`, token = Symbol()
      fileReadSequenceRef.current.set(key, token)
      try {
        const { content, editable, version } = await fetchFile(file.path, file.project)
        if (workspaceRequestRef.current.epoch !== epoch || fileReadSequenceRef.current.get(key) !== token) return
        const confirmed = findTab(p, path)
        if (!confirmed || confirmed.savedContent === baseline || confirmed.savedContent === content) putCachedFile(p, path, { content, editable, version })
        mapTabsAtPath(p, path, tab => tab.savedContent !== baseline && tab.savedContent !== content ? tab : ({ ...tab, content: tab.content === tab.savedContent ? content : savedBuffer(tab.content, tab.savedContent, content), savedContent: content, editable, loading: false, revalidating: false }))
      } catch (error) {
        if (workspaceRequestRef.current.epoch === epoch && fileReadSequenceRef.current.get(key) === token) onNoticeRef.current(error instanceof Error ? error.message : String(error))
        throw error
      }
    }))
    const failed = results.find(result => result.status === 'rejected')
    if (failed) throw failed.reason
    if (workspaceScope && workspaceRequestRef.current.epoch === epoch) for (const change of updates) clearTitlePreviews(`${workspaceScope}/${change.after.path}`, change.after.text)
  }, [workspaceScope, workspaceDocsPath, patch, mapTabsAtPath, autosave, dropCachedFile, fetchFile, putCachedFile])

  useEffect(() => registerTaskDocumentSync({
    workspace: workspaceScope ?? '', prepare: mode => prepareDocumentPageMutation('*', false, true, mode !== 'read'), apply: refreshTaskDocuments,
  }), [accountScope, workspaceScope, prepareDocumentPageMutation, refreshTaskDocuments])

  const createChildPage = useCallback(async (path: string, name: string, onCreated?: (result: DocumentPageMutation) => void) => {
    const p = projectRef.current, epoch = workspaceRequestRef.current.epoch
    const file = editorFile(path, p)
    const release = await prepareDocumentPageMutation(file.project)
    try {
      const result = await mutateDocumentPage('create', file.path, name, '', file.project, true)
      if (workspaceRequestRef.current.epoch !== epoch) return
      // Insert into the current editor before remapping its path and collaboration room.
      try { onCreated?.(result) } finally { await applyDocumentPageMutation(result, file.project) }
      return result
    } finally { release() }
  }, [prepareDocumentPageMutation, applyDocumentPageMutation, mutateDocumentPage])

  // 파일/폴더 삭제 시 해당 탭 닫기
  const removePaths = useCallback(
    (path: string, type: 'file' | 'dir') => {
      const p = projectRef.current
      if (workspaceScope) {
        const file = editorFile(path, p)
        clearTitlePreviews(documentAbsolutePath(workspaceScope, workspaceDocsPath, file.project, file.path))
      }
      patch(p, (s) => {
        const gone = (t: Tab) => (type === 'file' ? t.path === path : t.path === path || t.path.startsWith(path + '/'))
        const removed = new Set(s.panes.flatMap((pane) => pane.tabs.filter(gone).map((t) => t.path)))
        removed.forEach((x) => dropCachedFile(p, x))
        return prunePanes({
          ...s,
          panes: s.panes.map((pane) => {
            const next = pane.tabs.filter((t) => !removed.has(t.path)).map(tab => ({ ...tab, navigation: remapTabNavigation(tab.navigation, entry => gone({ ...tab, path: entry }) ? null : entry) }))
            return pane.activePath && removed.has(pane.activePath) ? activatePaneTab({ ...pane, tabs: next }, mostRecentTab(pane, next)) : { ...pane, tabs: next }
          }),
        })
      })
    },
    [patch, workspaceScope, workspaceDocsPath, dropCachedFile],
  )

  /**
   * 프로젝트 탭을 닫을 때 — 그 프로젝트의 탭 상태를 메모리에서 버린다. localStorage에 저장된
   * 목록은 그대로 두므로 다시 열면 열려 있던 문서들이 복원된다.
   */
  const forgetProject = useCallback((p: string) => {
    if (hydratedRef.current?.split('\u0000')[1] === p) hydratedRef.current = null
    setStates((all) => {
      if (!(p in all)) return all
      const next = { ...all }
      delete next[p]
      return next
    })
  }, [])

  const restoreEditorPanes = useCallback((ids: string[]) => {
    if (!ids.length) return
    const unique = [...new Set(ids)].slice(0, 64)
    patch(projectRef.current, state => {
      const panes = unique.map(id => state.panes.find(pane => pane.id === id) ?? { id, tabs: [], activePath: null })
      const remaining = state.panes.filter(pane => !unique.includes(pane.id)).flatMap(pane => pane.tabs)
      panes[0] = activatePaneTab({ ...panes[0], tabs: [...new Map([...panes[0].tabs, ...remaining].map(tab => [tab.id ?? tab.path, tab])).values()] }, activePaneTab(panes[0]) ?? remaining[0])
      return { ...state, panes, layout: unique.length === 1 ? leaf(unique[0]) : { kind: 'split', dir: 'row', kids: unique.map(leaf) }, focusedPaneId: unique.includes(state.focusedPaneId) ? state.focusedPaneId : unique[0] }
    })
  }, [patch])

  return {
    /** 저장된 탭 복원이 끝났는지 — 복원 전의 잠깐 빈 상태를 진짜 빈 프로젝트로 오인하지 않게 한다 */
    hydrated: hydratedSession === sessionKey,
    refreshing,
    panes,
    layout,
    focusedPaneId: focusedPane.id,
    focusPane,
    tabs,
    activePath,
    activeTab,
    setActivePath,
    openFile,
    navigateTab,
    openExternalFile,
    pinTab,
    reorderTabs,
    setTabViewMode,
    updateTabContent,
    saveCurrentTab,
    applyRevertedContent,
    closeTab,
    moveTabToPane,
    splitWithTab,
    splitEmptyPane,
    restoreEditorPanes,
    remapPaths,
    applyDocumentPageMutation,
    prepareDocumentPageMutation,
    createChildPage,
    removePaths,
    forgetProject,
  }
}
