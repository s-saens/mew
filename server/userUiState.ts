import { normalizeProjectTabLayout, type ProjectTabGroup } from '../shared/project-tab-groups.ts'
import fs from 'node:fs'
import path from 'node:path'
import { withinPath } from './platform/common/paths.ts'
import { projectRegistry } from './project-registry.ts'
import { DATA_DIR, readJsonRecord, writeFileAtomic } from './dataDir.ts'
import { normalizeEmail } from './auth.ts'
import { normalizeIconValue } from './svgIcon.ts'
import type { FileFavoritePreferences } from '../shared/file-favorites.ts'
import { parseThemeSettings, ThemeSettingsError, type ThemeSettings } from '../shared/theme.ts'
import type { AgentTabState, AgentTabsState } from '../shared/agent-tabs.ts'
import {
  parseAntigravityInstructionsState,
  type AntigravityInstructionsState,
} from '../shared/antigravity-instructions.ts'
import {
  normalizeDesktopLayout,
  parseDesktopLayoutState,
  parseLayoutPresets,
  parseLayoutPresetsState,
  type DesktopLayoutState,
  type LayoutPreset,
} from '../shared/layout-presets.ts'

// 계정별 작업 맥락과 공유 테마를 저장한다. 화면 크기·초안처럼
// 기기 성격인 값까지 넣지 않는다(ADR 0093).
const STATE_FILE = path.join(DATA_DIR, 'user-ui-state.json')
const MAX_PROJECTS = 100
const MAX_TABS = 100
const MAX_PATH = 4_096
const TAB_ID = /^[A-Za-z0-9_-]{1,64}$/

export type StoredAgentTab = AgentTabState
export type StoredAgentTabs = AgentTabsState
export type StoredRootProjects = { paths: string[]; icons: Record<string, string>; groups?: ProjectTabGroup[] }
/** 계정에 귀속하는 작업 화면 상태. 브라우저별 폭·글꼴·작성 중 초안은 넣지 않는다. */
export type StoredWorkspaceUi = Record<string, unknown>
export type StoredEditorTabsSnapshot = { state: Record<string, StoredWorkspaceUi> | null; revision: number }

type UserUiState = {
  fullscreenGuideHidden?: boolean
  theme?: ThemeSettings
  antigravityInstructions?: AntigravityInstructionsState
  layoutPresets?: LayoutPreset[]
  desktopLayout?: DesktopLayoutState
  activeWorkspace?: string
  activeProjectPath?: string
  fileFavorites?: FileFavoritePreferences
  rootProjects?: StoredRootProjects
  agentTabs?: Record<string, StoredAgentTabs>
  workspaceUi?: Record<string, StoredWorkspaceUi>
  editorTabs?: Record<string, StoredEditorTabsSnapshot>
}

export function readFullscreenGuideHidden(email: string): boolean {
  return userState(readAll(), email).fullscreenGuideHidden === true
}

export function writeFullscreenGuideHidden(email: string, hidden: boolean) {
  const all = readAll()
  all[normalizeEmail(email)] = { ...userState(all, email), fullscreenGuideHidden: hidden }
  writeAll(all)
}

export function readAccountTheme(email: string): ThemeSettings | null {
  const saved = userState(readAll(), email).theme
  return saved ? parseThemeSettings(saved, { persisted: true }) : null
}

/** Initial browser migration must never overwrite a theme saved by another device. */
export function writeAccountTheme(email: string, input: unknown, initialize = false): ThemeSettings {
  if (JSON.stringify(input)?.length > 64 * 1024) throw new ThemeSettingsError('Theme settings are too large')
  const value = parseThemeSettings(input)
  const all = readAll(), key = normalizeEmail(email), previous = userState(all, key)
  if (initialize && previous.theme) return parseThemeSettings(previous.theme, { persisted: true })
  all[key] = { ...previous, theme: value }
  writeAll(all)
  return value
}

export function readAccountAntigravityInstructions(email: string): AntigravityInstructionsState | null {
  const saved = userState(readAll(), email).antigravityInstructions
  if (!saved) return null
  try { return parseAntigravityInstructionsState(saved) } catch { return null }
}

/** Initial browser migration must never overwrite an Antigravity instructions choice saved by another device. */
export function writeAccountAntigravityInstructions(email: string, input: unknown, initialize = false): AntigravityInstructionsState {
  const value = parseAntigravityInstructionsState(input)
  const all = readAll(), key = normalizeEmail(email), previous = userState(all, key)
  if (initialize && previous.antigravityInstructions) {
    try { return parseAntigravityInstructionsState(previous.antigravityInstructions) } catch { /* Replace malformed entry. */ }
  }
  all[key] = { ...previous, antigravityInstructions: value }
  writeAll(all)
  return value
}

export function readAccountLayoutPresets(email: string): LayoutPreset[] | null {
  const saved = userState(readAll(), email).layoutPresets
  return saved === undefined ? null : parseLayoutPresets(saved)
}

/** Initial browser migration must never overwrite layout presets saved by another device (including an intentionally empty list). */
export function writeAccountLayoutPresets(email: string, input: unknown, initialize = false): LayoutPreset[] {
  const value = parseLayoutPresetsState(input)
  const all = readAll(), key = normalizeEmail(email), previous = userState(all, key)
  if (initialize && previous.layoutPresets !== undefined) {
    const existing = parseLayoutPresets(previous.layoutPresets)
    if (existing !== null) return existing
  }
  all[key] = { ...previous, layoutPresets: value }
  writeAll(all)
  return value
}

export function readAccountDesktopLayout(email: string): DesktopLayoutState | null {
  const saved = userState(readAll(), email).desktopLayout
  return saved === undefined ? null : normalizeDesktopLayout(saved)
}

/** Initial browser migration must never overwrite a desktop layout saved by another device. */
export function writeAccountDesktopLayout(email: string, input: unknown, initialize = false): DesktopLayoutState {
  const value = parseDesktopLayoutState(input)
  const all = readAll(), key = normalizeEmail(email), previous = userState(all, key)
  if (initialize && previous.desktopLayout !== undefined) {
    const existing = normalizeDesktopLayout(previous.desktopLayout)
    if (existing !== null) return existing
  }
  all[key] = { ...previous, desktopLayout: value }
  writeAll(all)
  return value
}

export function readFileFavorites(email: string): FileFavoritePreferences {
  return userState(readAll(), email).fileFavorites ?? { added: [], hidden: [] }
}

/** Apply one path at a time so saves from different browser windows preserve other favorites. */
export function updateFileFavorite(email: string, folder: string, favorite: boolean): FileFavoritePreferences {
  if (!validPath(folder)) throw new Error('즐겨찾기 경로가 올바르지 않습니다')
  const all = readAll()
  const previous = userState(all, email)
  const saved = previous.fileFavorites ?? { added: [], hidden: [] }
  const added = new Set(saved.added)
  const hidden = new Set(saved.hidden)
  if (favorite) { added.add(folder); hidden.delete(folder) }
  else { added.delete(folder); hidden.add(folder) }
  if (added.size > 200 || hidden.size > 200) throw new Error('즐겨찾기는 최대 200개입니다')
  const value = { added: [...added], hidden: [...hidden] }
  all[normalizeEmail(email)] = { ...previous, fileFavorites: value }
  writeAll(all)
  return value
}

function readAll(): Record<string, UserUiState> {
  return readJsonRecord<UserUiState>(STATE_FILE) ?? {}
}

function writeAll(state: Record<string, UserUiState>) {
  writeFileAtomic(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`)
}

function userState(all: Record<string, UserUiState>, email: string): UserUiState {
  return all[normalizeEmail(email)] ?? {}
}

function validPath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_PATH && path.isAbsolute(value)
}

function optionalText(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length <= max ? value : undefined
}

export function normalizeRootProjects(input: unknown): StoredRootProjects {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('프로젝트 탭 상태 형식이 올바르지 않습니다')
  const record = input as { paths?: unknown; icons?: unknown; groups?: unknown }
  if (!Array.isArray(record.paths)) throw new Error('프로젝트 탭 경로가 필요합니다')
  const paths = [...new Set(record.paths.filter(validPath))]
  if (paths.length > MAX_PROJECTS) throw new Error(`프로젝트 탭은 최대 ${MAX_PROJECTS}개입니다`)
  if (!record.icons || typeof record.icons !== 'object' || Array.isArray(record.icons)) throw new Error('프로젝트 아이콘 형식이 올바르지 않습니다')
  const icons: Record<string, string> = {}
  for (const [projectPath, icon] of Object.entries(record.icons)) {
    if (!validPath(projectPath) || !paths.includes(projectPath) || typeof icon !== 'string') continue
    const normalized = normalizeIconValue(icon)
    if (normalized) icons[projectPath] = normalized
  }
  const layout = normalizeProjectTabLayout(paths, record.groups)
  return { paths: layout.paths, icons, ...(record.groups !== undefined ? { groups: layout.groups } : {}) }
}

export function normalizeAgentTabs(input: unknown): StoredAgentTabs {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('에이전트 탭 상태 형식이 올바르지 않습니다')
  const record = input as { tabs?: unknown; activeId?: unknown }
  if (!Array.isArray(record.tabs) || record.tabs.length > MAX_TABS) throw new Error(`에이전트 탭은 최대 ${MAX_TABS}개입니다`)
  const ids = new Set<string>()
  const tabs: StoredAgentTab[] = []
  for (const raw of record.tabs) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const tab = raw as Record<string, unknown>
    if (typeof tab.id !== 'string' || !TAB_ID.test(tab.id) || ids.has(tab.id)) continue
    const label = optionalText(tab.label, 200)
    if (!label) continue
    ids.add(tab.id)
    const sessionIds: Record<string, string> = {}
    if (tab.sessionIds && typeof tab.sessionIds === 'object' && !Array.isArray(tab.sessionIds)) {
      for (const [slot, sessionId] of Object.entries(tab.sessionIds)) {
        if (slot.length <= 512 && typeof sessionId === 'string' && sessionId.length <= 256) sessionIds[slot] = sessionId
      }
    }
    tabs.push({
      id: tab.id,
      label,
      ...(tab.runtime === null || optionalText(tab.runtime, 100) ? { runtime: tab.runtime === null ? null : tab.runtime as string } : {}),
      ...(tab.cwd === null || validPath(tab.cwd) ? { cwd: tab.cwd as string | null } : {}),
      ...(typeof tab.worktreeSlot === 'string' && /^slot-[1-9]\d{0,3}$/.test(tab.worktreeSlot) ? { worktreeSlot: tab.worktreeSlot } : {}),
      ...(tab.renamed === true ? { renamed: true } : {}),
      ...(optionalText(tab.title, 200) ? { title: tab.title as string } : {}),
      ...(Object.keys(sessionIds).length > 0 ? { sessionIds } : {}),
      ...(optionalText(tab.continueFrom, 300) ? { continueFrom: tab.continueFrom as string } : {}),
      ...(tab.preset && typeof tab.preset === 'object' && !Array.isArray(tab.preset)
        && optionalText((tab.preset as Record<string, unknown>).modelId, 120) !== undefined
        ? { preset: {
            modelId: (tab.preset as Record<string, unknown>).modelId as string,
            ...Object.fromEntries(['thinkingId', 'thinkingConfigId'].flatMap(key => {
              const value = optionalText((tab.preset as Record<string, unknown>)[key], 120)
              return value ? [[key, value]] : []
            })),
          } }
        : {}),
      ...(typeof tab.teamId === 'string' && TAB_ID.test(tab.teamId) ? { teamId: tab.teamId } : {}),
      ...(typeof tab.teamIcon === 'string' && /^[a-z0-9_-]{1,32}$/.test(tab.teamIcon) ? { teamIcon: tab.teamIcon } : {}),
    })
  }
  const activeId = typeof record.activeId === 'string' && ids.has(record.activeId) ? record.activeId : null
  return { tabs, activeId }
}

export function readRootProjects(email: string): StoredRootProjects | null {
  return projectRegistry.readMine(email)
}

export function writeRootProjects(email: string, input: unknown): StoredRootProjects {
  const value = normalizeRootProjects(input)
  return projectRegistry.writeMine(email, value)
}

export function readAgentTabs(email: string, workspacePath: string): StoredAgentTabs | null {
  return userState(readAll(), email).agentTabs?.[workspacePath] ?? null
}

/** Return every project's saved agent tab ledger belonging to this account. */
export function readAllAgentTabs(email: string): Record<string, StoredAgentTabs> {
  return { ...(userState(readAll(), email).agentTabs ?? {}) }
}

/** 같은 계정의 다른 루트 화면에 숨은 탭도 동일 ACP thread의 소유자다. */
export function readAgentSessionClaims(email: string): Array<{ workspacePath: string; tabId: string; sessionId: string }> {
  const claims: Array<{ workspacePath: string; tabId: string; sessionId: string }> = []
  const workspaces = userState(readAll(), email).agentTabs ?? {}
  for (const [workspacePath, state] of Object.entries(workspaces)) {
    for (const tab of state.tabs) {
      for (const sessionId of Object.values(tab.sessionIds ?? {})) {
        claims.push({ workspacePath, tabId: tab.id, sessionId })
      }
    }
  }
  return claims
}

export function writeAgentTabs(email: string, workspacePath: string, input: unknown): StoredAgentTabs {
  if (!validPath(workspacePath)) throw new Error('작업 폴더 경로가 올바르지 않습니다')
  const value = normalizeAgentTabs(input)
  const all = readAll()
  const key = normalizeEmail(email)
  const previous = userState(all, key)
  all[key] = { ...previous, agentTabs: { ...previous.agentTabs, [workspacePath]: value } }
  writeAll(all)
  return value
}

/** Save the title an agent chose for its own tab. Returns the changed workspace, or null when nothing changed. */
export function writeAgentTabTitle(email: string, tabId: string, title: string): string | null {
  for (const [workspacePath, state] of Object.entries(userState(readAll(), email).agentTabs ?? {})) {
    const tab = state.tabs.find(item => item.id === tabId)
    if (!tab) continue
    if (tab.title === title) return null
    writeAgentTabs(email, workspacePath, { ...state, tabs: state.tabs.map(item => item === tab ? { ...item, title } : item) })
    return workspacePath
  }
  throw new Error('This session is no longer open')
}

function normalizeWorkspaceUi(input: unknown): StoredWorkspaceUi {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('작업 화면 상태 형식이 올바르지 않습니다')
  const serialized = JSON.stringify(input)
  if (serialized.length > 512 * 1024) throw new Error('작업 화면 상태가 너무 큽니다')
  return JSON.parse(serialized) as StoredWorkspaceUi
}

export function readWorkspaceUi(email: string, workspacePath: string): StoredWorkspaceUi | null {
  if (!validPath(workspacePath)) throw new Error('작업 폴더 경로가 올바르지 않습니다')
  return userState(readAll(), email).workspaceUi?.[workspacePath] ?? null
}

export function writeWorkspaceUi(email: string, workspacePath: string, input: unknown): StoredWorkspaceUi {
  if (!validPath(workspacePath)) throw new Error('작업 폴더 경로가 올바르지 않습니다')
  const value = normalizeWorkspaceUi(input)
  const all = readAll()
  const key = normalizeEmail(email)
  const previous = userState(all, key)
  all[key] = { ...previous, workspaceUi: { ...previous.workspaceUi, [workspacePath]: value } }
  writeAll(all)
  return value
}

function legacyEditorTabs(state: UserUiState, workspacePath: string): StoredEditorTabsSnapshot {
  const legacy = state.workspaceUi?.[workspacePath]?.tabs
  if (!legacy || typeof legacy !== 'object' || Array.isArray(legacy)) return { state: null, revision: 0 }
  const tabs = Object.fromEntries(Object.entries(legacy).filter(([project, value]) =>
    project.length > 0 && project.length <= MAX_PATH && value && typeof value === 'object' && !Array.isArray(value),
  )) as Record<string, StoredWorkspaceUi>
  return { state: tabs, revision: 0 }
}

/** Freeze the legacy snapshot once so device layout saves cannot replace account tabs. */
export function readEditorTabs(email: string, workspacePath: string): StoredEditorTabsSnapshot {
  if (!validPath(workspacePath)) throw new Error('작업 폴더 경로가 올바르지 않습니다')
  const all = readAll(), key = normalizeEmail(email), previous = userState(all, key)
  const saved = previous.editorTabs?.[workspacePath]
  if (saved) return saved
  const snapshot = legacyEditorTabs(previous, workspacePath)
  if (snapshot.state !== null) {
    all[key] = { ...previous, editorTabs: { ...previous.editorTabs, [workspacePath]: snapshot } }
    writeAll(all)
  }
  return snapshot
}

/** Only the changed project is written; initial migration never replaces an existing project. */
export function writeEditorTabs(email: string, workspacePath: string, project: string, input: unknown, initialize = false): StoredEditorTabsSnapshot {
  if (!validPath(workspacePath)) throw new Error('작업 폴더 경로가 올바르지 않습니다')
  if (typeof project !== 'string' || project.length === 0 || project.length > MAX_PATH) throw new Error('프로젝트 식별자가 올바르지 않습니다')
  const value = normalizeWorkspaceUi(input)
  const all = readAll(), key = normalizeEmail(email), previous = userState(all, key)
  const saved = previous.editorTabs?.[workspacePath] ?? legacyEditorTabs(previous, workspacePath)
  if (initialize && saved.state && Object.hasOwn(saved.state, project)) {
    if (!previous.editorTabs?.[workspacePath]) {
      all[key] = { ...previous, editorTabs: { ...previous.editorTabs, [workspacePath]: saved } }
      writeAll(all)
    }
    return saved
  }
  const state = { ...saved.state, [project]: value }
  if (Object.keys(state).length > MAX_PROJECTS) throw new Error(`프로젝트 탭은 최대 ${MAX_PROJECTS}개입니다`)
  normalizeWorkspaceUi(state)
  const snapshot = { state, revision: saved.revision + 1 }
  all[key] = { ...previous, editorTabs: { ...previous.editorTabs, [workspacePath]: snapshot } }
  writeAll(all)
  return snapshot
}

export function readActiveWorkspace(email: string): string | null {
  const value = userState(readAll(), email).activeWorkspace
  return validPath(value) ? value : null
}

export function readActiveProjectPath(email: string, workspaceRoot: string): string {
  const state = userState(readAll(), email)
  return state.activeWorkspace === workspaceRoot && validPath(state.activeProjectPath) ? state.activeProjectPath : workspaceRoot
}

export function writeActiveWorkspace(email: string, root: string, projectPath = root): void {
  if (!validPath(root) || !validPath(projectPath)) throw new Error('프로젝트 경로가 올바르지 않습니다')
  const all = readAll(), key = normalizeEmail(email)
  all[key] = { ...userState(all, key), activeWorkspace: root, activeProjectPath: projectPath }
  writeAll(all)
}

/** Read and validate account state before deletion, then clear active roots only on success. */
export function prepareDeletedProjectWorkspaces(directory: string, resolveAliases = true): () => string[] {
  const all = readAll(), affected: string[] = []
  const canonical = (value: string) => {
    try { return fs.realpathSync(value) } catch { return path.resolve(value) }
  }
  const normalize = resolveAliases ? canonical : path.resolve
  const root = normalize(directory)
  const deleted = (value: string | undefined) => validPath(value) && withinPath(root, normalize(value))
  for (const [account, saved] of Object.entries(all)) {
    if (!deleted(saved.activeWorkspace) && !deleted(saved.activeProjectPath)) continue
    const next = { ...saved }
    delete next.activeWorkspace
    delete next.activeProjectPath
    all[account] = next
    affected.push(account)
  }
  return () => {
    if (affected.length) writeAll(all)
    return affected
  }
}
