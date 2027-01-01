import type { AgentRuntimeStatus, RuntimeRemovalPreview } from '../../shared/agent-runtime-status'
import type {
  HostDesktopTestResult,
  NotificationConfigResponse,
  NotificationDeliverySettings,
  PushSubscriptionSummary,
  PushTestResult,
  ServerNotificationItem,
  WebhookInput,
  WebhookSummary,
  WebhookTestResult,
} from '../../shared/notifications'
export type { AgentRuntimeStatus } from '../../shared/agent-runtime-status'
import type { MewProcess } from '../../shared/mew-process'
import { pageParentCandidates, type DocumentPageMutation } from '../../shared/document-pages'
import { orderRows } from '../../shared/database-row-order.ts'
import type { AgentExecutionOptions } from '../../shared/agent-execution-options'
import type { AgentReplyReference } from '../../shared/agent-reply'
import type { SessionMeta } from '../utils/agentFold'
import type { AgentTaskBindings } from '../../shared/agent-task-bindings'
import type { AgentChoice } from '../../shared/agent-choice'
import type { ProjectAction, ProjectActionArtifact, ProjectActionRun, ProjectActionsState } from '../../shared/project-actions'
import type { ProjectPipeline, ProjectPipelineRun, ProjectPipelinesState } from '../../shared/project-pipelines'
import type { ReleaseProviderRun, ReleaseProvidersState, SaveReleaseConnection } from '../../shared/release-providers'
import { createDatabasePageMutationScope, databasePageMutations } from '../utils/database-page-mutations'
import { ApiResponseError, json } from './response.ts'
import { fetchAuthStatus, login, logout, changePassword } from './auth.ts'
export { fetchAuthStatus, login, logout, changePassword } from './auth.ts'
export type { AuthStatus, Role } from './auth.ts'
import { scopedBrowserStorage } from '@mew/ui/browser-storage-scope'
import type { UpdateProcessConfirmation, UpdatesStatus } from '../../shared/updates'
import type { DatabaseTableData } from '../../shared/database-table'
import type { GitRemoteProgress, GitRemoteEvent } from '../../shared/git-remote-progress'
import { gitFetch as sharedGitFetch } from './git-auth-request'
import { getUiLocale, uiText } from '@mew/ui/i18n-core'
import type { ProjectTabGroup } from '../../shared/project-tab-groups'
import type { PullRequestAction, PullRequestDetail, PullRequestDraft, PullRequestFilter, PullRequestList, PullRequestMergeMethod } from '../../shared/git-pull-requests'
import type {
  WorktreeAcquireRequest,
  WorktreeAcquireResult,
  WorktreeBriefRequest,
  WorktreeBriefResult,
  WorktreeIntegrateRequest,
  WorktreeIntegrateResult,
  WorktreePoolSummary,
  WorktreePruneResult,
  WorktreePublishBranchResult,
  WorktreeSlotDiff,
} from '../../shared/worktree-pool'
import type {
  AgentTeamConfig,
  AgentTeamInput,
  AgentTeamRun,
  AgentTeamStartRequest,
} from '../../shared/agent-teams'
import type { GitAiCommitJob } from '../../shared/git-ai-commit'
import type { GitHubAuthStatus, GitHubLoginJob } from '../../shared/github-auth'
import type { FileFavorite } from '../../shared/file-favorites'
import type { FileVersion } from '../../shared/file-version'
export type { FileVersion } from '../../shared/file-version'
import type { MissingDirectory } from '../../shared/external-path'
import type { EditorApi, EditorDbApi, DbColumn, DbColumnType, DbEvent, DbRow, DbSummary, DbView, TableWidths } from '@mew/editor'
import { flattenFiles, prefixMatch, relativeLinkPath, resolveRelativePath } from '@mew/editor/fuzzy'
import type { TmuxPanelApi, TmuxSession } from '@mew/tmux-term'
import { isHiddenTmuxSession } from '@mew/tmux-term/command-session'
import { createDbSubscriptions } from './dbSocket'
import { compressImage } from '../utils/compressImage'
import { isExternalTabPath } from '../utils/externalFiles'
import { editorImageUrl } from '../utils/editor-image-url'
import { detectInitialProject, WORKSPACE_PROJECT } from '../utils/active-project'
import type { WorkspaceUiSnapshot, WorkspaceEditorTabsSnapshot } from '../../shared/workspace-ui-snapshot.ts'
import type { CommandButtonRunResult } from '../../shared/command-button-result.ts'
import {
  fetchAntigravityInstructions as readAntigravityInstructions,
  saveAntigravityInstructions as writeAntigravityInstructions,
} from './antigravity-instructions.ts'

export type { TreeDatabase, TreeNode } from '@mew/editor'
export type { TmuxSession } from '@mew/tmux-term'
import type { TreeNode } from '@mew/editor'

const PROJECT_KEY = 'mew:project'

export type GitActiveAgentsChallenge = {
  count: number
  runtimes: string[]
}

export class GitActiveAgentsError extends Error {
  readonly code = 'git-active-agents'
  readonly agents: GitActiveAgentsChallenge
  constructor(message: string, agents: GitActiveAgentsChallenge) {
    super(message)
    this.agents = agents
  }
}

export class UpdateProcessConfirmationError extends Error {
  readonly challenge: UpdateProcessConfirmation
  constructor(challenge: UpdateProcessConfirmation) {
    super(challenge.error)
    this.challenge = challenge
  }
}

export interface ProjectInfo {
  name: string
  icon: string | null
  /** 프로젝트 선택 창 격자에서의 자리(0부터) — null이면 앞쪽 빈 칸부터 채운다 */
  slot: number | null
  /** 보호된 프로젝트(docs·앱 자신)면 true — 개명/삭제할 수 없다 */
  protected?: boolean
}

export interface RootProjectTabState {
  groups?: ProjectTabGroup[]
  paths: string[]
  icons: Record<string, string>
}

export interface AgentTabState {
  id: string
  label: string
  runtime?: string | null
  cwd?: string | null
  worktreeSlot?: string
  renamed?: boolean
  title?: string
  sessionIds?: Record<string, string>
  continueFrom?: string
  preset?: { modelId: string; thinkingId?: string; thinkingConfigId?: string }
  teamId?: string
  teamIcon?: string
}

export interface AgentTabsState {
  tabs: AgentTabState[]
  activeId: string | null
}

/** 계정별·루트별 작업 화면 상태. 각 필드는 독립적으로 확장 가능한 JSON 값이다. */
export type WorkspaceUiState = Record<string, unknown>

/** 로그인 계정의 루트 프로젝트별 에이전트 탭·ACP 세션 포인터. */
export type AgentSessionClaim = { workspacePath: string; tabId: string; sessionId: string }

export type AgentModelOption = { modelId: string; name: string }

export type AgentThinkingOption = { configId: string; options: { id: string; name: string }[] }

/** 연결 전에 보여 줄, 새 세션이 실제로 시작할 값 */
export type AgentSessionDefaults = AgentRuntimeDefault & { modeName?: string }

export type AgentModelCatalog = { models: AgentModelOption[]; thinking?: AgentThinkingOption | null; defaults?: AgentSessionDefaults }

export type WorkspaceFileLink = { path: string; line: number | null } & ({ project: string } | { external: true })

export interface AgentCwdSuggestions {
  directory: string
  prefix: string
  dirs: { name: string; path: string }[]
}

export interface AgentScheduledPrompt {
  disableMewInstructions?: boolean
  execution?: AgentExecutionOptions
  reply?: AgentReplyReference
  id: string
  runtime: string
  tab: string
  cwd: string
  text: string
  at: string
  createdAt: string
}

type AgentScheduledPromptScope = Pick<AgentScheduledPrompt, 'runtime' | 'tab' | 'cwd'>

export interface BrowseResult {
  path: string
  /** 최상위(/)면 null */
  parent: string | null
  dirs: { name: string; path: string }[]
}

export const FILE_FAVORITES_CHANGED = 'mew:file-favorites-changed'

export interface ExternalEntry {
  name: string
  path: string
  type: 'file' | 'dir'
  size: number | null
  git?: boolean
}

export interface ExternalEntriesResult {
  path: string
  canonicalPath?: string
  parent: string | null
  entries: ExternalEntry[]
}

export class MissingDirectoryError extends Error {
  missing: MissingDirectory
  constructor(message: string, missing: MissingDirectory) { super(message); this.missing = missing }
}

export interface GitRepositoryInfo {
  workspace?: string
  repository: boolean
  path: string
  branch: string | null
  detached: boolean
  dirty: boolean
  ahead: number
  behind: number
  originUrl?: string | null
  remotes: string[]
}

export interface GitRepositoryEntry { path: string }

export interface GitLogEntry {
  branches?: GitBranchRef[]
  hash: string
  parents: string[]
  refs: string[]
  subject: string
  author: string
  email: string
  date: string
}

export interface GitChangedFile { status: string; path: string; previousPath?: string; currentIp?: boolean }
export interface GitCommitDetail extends GitLogEntry { body: string; files: GitChangedFile[] }
export interface GitWorkingTreeDetail { files: GitChangedFile[] }
export interface GitWorkingTreeCommitResult { info: GitRepositoryInfo; hash: string }
export type GitCommitAction = 'branch' | 'tag' | 'checkout' | 'cherry-pick' | 'revert'

export interface GitBranchRef { name: string; ref: string; kind: 'local' | 'remote' | 'tag'; hash?: string }

export interface RegisteredProject {
  parentPath?: string
  discovered?: boolean
  path: string
  name: string
  managed: boolean
  inManagedRoot: boolean
  mine: boolean
  icon: string | null
}

export interface ConnectedGitRepository { name: string; fullName: string; url: string; private: boolean }

export interface WorkspaceInfo {
  workspaceScopeVersion?: number
  hasProject?: boolean
  path: string
  projectPath?: string
  /** 그 폴더 안에서 프로젝트로 잡히는 것들 — 폴더 하나가 프로젝트 하나 */
  projects: string[]
  /** docs로 쓰는 폴더 — 워크스페이스 루트 기준 상대 경로 */
  docs: string
  /** 같은 폴더의 절대 경로 */
  docsPath: string
  workspaceUi?: WorkspaceUiSnapshot
  editorTabs?: WorkspaceEditorTabsSnapshot
}


export type MewUpdatePhase = 'checking' | 'downloading' | 'verifying' | 'extracting' | 'installing' | 'building' | 'switching' | 'restarting'

export interface MewUpdateProgress {
  phase: MewUpdatePhase
  percent: number | null
  downloadedBytes?: number | null
  totalBytes?: number | null
}

/** 햄버거 메뉴의 서버 등록 mew 작업 — id 외의 셸 문자열은 절대 보내지 않는다. */
export interface MewUpdateStatus {
  supported: boolean
  canUpdate: boolean
  branch: string | null
  localHash: string | null
  remoteHash: string | null
  installChannel?: 'git' | 'curl' | 'npm' | 'powershell' | 'windows' | 'termux' | 'container' | 'unknown'
  currentVersion?: string | null
  latestVersion?: string | null
  updateInstruction?: string | null
  updateUrl?: string | null
  ahead: number
  behind: number
  available: boolean
  dirty: boolean
  running: boolean
  managedByMew: boolean
  session?: string | null
  error: string | null
  job: { state: 'queued' | 'running' | 'succeeded' | 'failed'; startedAt: number; finishedAt: number | null; message: string | null; progress?: MewUpdateProgress | null } | null
}

export interface SkillSummary {
  name: string
  description: string
  path: string
}

type AgentRuntimeInstallResult = { status: AgentRuntimeStatus; output: string }

/** 저장된 런타임 설정의 마스킹 뷰 — 시크릿은 ****끝4자만 온다 */
export interface RuntimeSettingView {
  cmd?: string
  extraArgs?: string[]
  env?: Record<string, string>
}

/** Omitted fields are retained; explicit empty overrides and removeEnv clear saved values. */
export interface RuntimeSettingInput {
  cmd?: string | null
  extraArgs?: string[] | null
  env?: Record<string, string>
  removeEnv?: string[]
}

export interface AgentAuthTerminal {
  session: string
  label: string
  running: true
  state: AgentAuthTerminalState
  exitCode: number | null
}

export type AgentAuthTerminalState = 'running' | 'succeeded' | 'failed' | 'interrupted'

export interface AgentAuthTerminalStatus {
  state: AgentAuthTerminalState
  exitCode: number | null
  verificationUrl: string | null
  verificationCode: string | null
  errorMessage: string | null
  browserTarget?: 'external'
  acceptsCode?: boolean
}

export interface AgentRuntimeDefault {
  modelId?: string
  thinkingId?: string
  modeId?: string
}

export interface TodoItem {
  id: string
  text: string
  type: TodoType
  status: TodoStatus
  done: boolean
  /** 완료한 날짜(YYYY-MM-DD) 또는 null — 주기 항목 매일 초기화용 */
  doneDate: string | null
  /** YYYY-MM-DD 또는 null */
  due: string | null
  /** HH:MM(24시간제) 또는 null */
  time: string | null
  projects: string[]
  createdAt: string
  updatedAt: string
}

export type TodoType = 'today' | 'dated' | 'recurring'
export type TodoStatus = 'open' | 'done' | 'canceled' | 'missed'

export interface CommitResult {
  message: string
  files: string[]
  hash: string | null
}

export interface MemberProfile {
  email: string
  displayName: string
  avatarDataUrl: string | null
}

export type TreeResponseV1 = { version: number; state: 'ready' | 'building' | 'stale'; entries: TreeNode[] }

// 탭 상태를 다루는 호출(읽기·저장·규칙)은 프로젝트를 명시적으로 받는다 — 자동저장 디바운스처럼
// 프로젝트 전환보다 오래 사는 작업이 엉뚱한 프로젝트에 쓰지 않도록.
export type FileResponse = { path: string; content: string; editable: boolean; version: FileVersion }
type UnchangedFileResponse = { path: string; editable: boolean; version: FileVersion; unchanged: true }
export type FileAnchorPreview = {
  path: string
  content: string
  editable: boolean
  partial: true
  anchorLine: number
  lineStart: number
  lineEnd: number
  /** 첫 preview는 끝까지 스캔하지 않으므로 null; 전체 본문 전환 뒤 CodeMirror가 정확한 줄 수를 안다. */
  totalLines: number | null
  version: FileVersion
}
export type FileAnchorPreviewResponse = FileAnchorPreview | { path: string; content: string; editable: boolean; partial: false; version: FileVersion }

export interface SearchMatch {
  line: number
  /** 원문 줄 안에서의 UTF-16 오프셋(0부터). */
  column: number
  text: string
  /** 미리보기 text 안에서의 UTF-16 오프셋. */
  matchStart: number
  matchEnd: number
  context?: { line: number; text: string; matchStart?: number; matchEnd?: number }[]
  lineEnd?: number
  title?: string
  heading?: string
  tier?: 'current' | 'history'
  score?: number
  reveal?: string
}
export interface SearchFileResult {
  path: string
  matches: SearchMatch[]
  /** 통합 검색에서는 이 파일이 속한 Documents·루트·하위 프로젝트를 함께 돌려준다. */
  project?: { id: string; label: string; kind: 'docs' | 'root' | 'subproject' }
}
export interface SearchOptions {
  regex: boolean
  caseSensitive: boolean
  scopes?: string[]
}

export interface FileNameSearchResult {
  path: string
  project: string
  scope: { id: string; label: string; icon: string }
}

export interface FileNameSearchResponse {
  version: number
  state: 'ready' | 'building' | 'stale'
  results: FileNameSearchResult[]
}

export interface FileHistoryEntry {
  hash: string
  date: string
  message: string
}

/**
 * 파일·폴더를 만들거나 옮긴 결과. `hidden`은 **작업은 성공했지만 내 사이드바에는 안 뜬다**는 뜻이다
 * (숨김 목록·확장자 필터. owner·manager는 필터가 없어 언제나 false) — 호출부가 조용한 실패로
 * 보이지 않게 안내를 띄운다. 규칙은 서버가 판정한다(server/tree.ts의 isPathVisible).
 */
export interface FileOpResult {
  ok: true
  relPath: string
  commit?: CommitResult | null
  hidden?: boolean
  mutation?: DocumentPageMutation
}

export interface LintDiagnostic {
  from: number
  to: number
  severity: 'error' | 'warning' | 'info'
  message: string
  code: string | null
}

export interface DocRules {
  archived: boolean
  mocApplicable: boolean
  mocRegistered: boolean
  brokenLinks: string[]
}

// ---- 파일 댓글 ----

export interface CommentEntry {
  id: string
  author: string
  time: number
  text: string
  edited?: number
}

export interface CommentThread {
  id: string
  anchor: import('@mew/editor').CommentAnchor
  comments: CommentEntry[]
}

// ---- 호스트 자원 현황(프로파일링 팝업) ----

export interface GpuStat {
  name: string
  utilization: number | null
  memoryUsedMb: number | null
  memoryTotalMb: number | null
  temperature: number | null
}

export interface ProcStat {
  pid: number
  name: string
  cmd: string
  /** % — 코어 하나 기준이라 100을 넘을 수 있다 */
  cpu: number
  memMb: number
  gpuMemMb: number
  /** mew에 속한 프로세스의 묶음 — 이전 버전 서버는 보내지 않는다 */
  mew?: MewProcess
}

export interface SystemStats {
  cpu: { model: string; cores: number; usage: number | null; loadavg: number[]; temperature: number | null }
  memory: { total: number; used: number; available: number }
  gpus: GpuStat[]
  processes: ProcStat[]
  uptime: number
  hostname: string
}

// ---- 예약 에이전트 작업 (crontab 생성원) ----

export interface AgentJob {
  id: string
  name: string
  cron: string
  project: string
  agent: string
  modelId?: string
  thinkingId?: string
  thinkingConfigId?: string
  prompt: string
  enabled: boolean
}

export interface AgentJobView extends AgentJob {
  command: string
  lastRun: string | null
  /** 이 잡 전용 tmux 세션 이름(mewcmd-job-*) — 터미널 창으로 열어 본다 */
  session: string
  /** 그 세션이 지금 떠 있는지 */
  running: boolean
}

export interface SchedulesResponse {
  jobs: AgentJobView[]
  runtimes: { id: string; label: string }[]
  /** mew가 만들지 않은 크론 줄 — 읽기 전용 */
  otherLines: string[]
}

// ---- 명령어 버튼 (.mew/cmd-button.json) ----

export interface CmdButtonState {
  name: string
  command: string
  /** true면 명령이 끝나자마자 이 세션을 스스로 닫는다(배포·빌드 등) */
  oneShot: boolean
  /** 이 버튼 전용 tmux 세션 이름(mewcmd-*) */
  session: string
  /** 그 세션이 지금 떠 있는지 */
  running: boolean
  /** Legacy compatibility field; current servers return an empty array. */
  ports?: number[]
  /** Local web addresses observed in this running command's output; not a readiness guarantee. */
  previewUrls?: string[]
}

/** 저장 대상 — 실행 상태(session·running)는 서버가 계산해 붙여주는 값이라 보내지 않는다 */
export interface CmdButton {
  name: string
  command: string
  oneShot?: boolean
}

// ---- 터미널 명령어 버튼 (.data/term-button.json — 전역, 모든 프로젝트·탭 공통) ----

export interface TermButton {
  name: string
  command: string
  /** 프로젝트 아이콘과 같은 표기(`i:{키}` · 이모지 · `svg:{마크업}`). 없으면 이름만 표시한다 */
  icon?: string
  /** 켜면 줄에서 이름을 감추고 아이콘만 그린다 — 아이콘이 있을 때만 의미가 있다 */
  iconOnly?: boolean
}

// ---- 숨김 목록 (.data/ignore.json — 전역, 모든 프로젝트 공통) ----

export interface IgnoreListState {
  /** 지금 숨기고 있는 폴더·파일 **이름**들 — 경로가 아니라 이름이라 어느 깊이에 있든 숨는다 */
  names: string[]
  /** 저장된 게 없을 때 쓰는 기본 목록 — "기본값으로" 버튼이 되돌리는 값 */
  defaults: string[]
  /** 목록에서 빼도 서버가 계속 막는 이름들(.git·node_modules·.data) — UI는 고정으로 보여준다 */
  locked: string[]
}
import { WORKSPACE_SCOPE_VERSION, type WorkspaceScope } from '../../shared/workspace-scope.ts'
import { uploadProjectFile } from './project-upload.ts'
import { createWorkspaceTransport } from './workspace-transport.ts'
import { createTaskListClient } from './task-list.ts'
import { createContentCache, getCachedFile, loadCachedFile, putCachedFile, dropCachedFile } from '../utils/contentCache.ts'
import { createPublicSharesClient } from './public-shares.ts'
import { createAgentCommandsClient } from './agent-commands.ts'
import { createAgentHarnessClient } from './agent-harness.ts'
import { createEditorTabsClient } from './editor-tabs.ts'
import { createDrawingStorage } from '../components/drawing/storage.ts'
import { createWorkspaceLiveUpdates } from '../utils/live-updates.ts'
import { createProjectSetupClient } from './project-setup.ts'
import { createSkillLibraryClient } from './skill-library.ts'
import { createMcpManagementClient } from './mcp-management.ts'

/** Bind project operations to one root; the default adapter retains single-project compatibility. */
function createApiClient(scope?: Readonly<WorkspaceScope>) {
  const transport = createWorkspaceTransport(scope)
  const { fetch: mewFetch, resourceUrl: appResourceUrl, scopedUrl } = transport
  const gitFetch = (url: string, init: RequestInit, project: string) => sharedGitFetch(scopedUrl(url), init, project, mewFetch)
  const mutations = scope ? createDatabasePageMutationScope() : databasePageMutations
  const { collectDatabasePageMutations, previewDatabasePageTitle, withDatabasePageMutations, registerDatabasePageMutations } = mutations
  const subscribeDb = createDbSubscriptions(scope, () => currentProject)
  const { fetchTaskList, patchTaskList } = createTaskListClient(mewFetch)
  const cache = scope ? createContentCache(scope.workspacePath) : { getCachedFile, loadCachedFile, putCachedFile, dropCachedFile }
  const commands = createAgentCommandsClient(mewFetch, appResourceUrl)
  const harness = createAgentHarnessClient(mewFetch)
  const accountEditorTabs = createEditorTabsClient(mewFetch)
  const drawingStorage = createDrawingStorage(mewFetch)
  const subscribeLive = createWorkspaceLiveUpdates(scope)
  const projectSetup = createProjectSetupClient(mewFetch)
  const skillLibrary = createSkillLibraryClient(mewFetch)
  const mcpManagement = createMcpManagementClient(mewFetch)


  // 프로젝트 전환은 **페이지 이동이 아니다** — 앱 안에서 활성 프로젝트만 바뀐다(프로젝트 탭).
  // 그래서 이 값은 상수가 아니라 런타임 상태이고, 요청을 보내는 순간에 읽어야 한다.
  // 옛 `/{프로젝트}` 주소로 들어와도 그 프로젝트로 시작한다 — 밖에 나가 있는 링크를 살려두기 위해서다.
  function detectProject(): string {
    return detectInitialProject(location.pathname, scopedBrowserStorage().getItem(PROJECT_KEY))
  }

  let currentProject = scope ? '.workspace' : detectProject()

  /** 지금 화면이 보고 있는 프로젝트. 모듈 상수가 아니므로 **호출 시점**에 읽는다 */
  function getProject(): string {
    return currentProject
  }

  /**
   * 활성 프로젝트를 바꾼다 — 화면(App)이 프로젝트 탭을 전환할 때 **렌더 전에 동기로** 부른다.
   * 이후의 모든 기본 스코프 요청이 새 프로젝트로 나간다. 전환 뒤에도 살아 있는 비동기 작업
   * (자동저장 디바운스 등)은 이 값을 믿으면 안 되고 자기 프로젝트를 인자로 넘겨야 한다.
   */
  function setProject(name: string): void {
    currentProject = name
    try {
      if (!scope) scopedBrowserStorage().setItem(PROJECT_KEY, name)
    } catch {
      // 사생활 보호 모드 등 — 저장 실패해도 이번 세션 동작에는 지장이 없다
    }
  }

  function projectQs(project: string = currentProject): string {
    return `project=${encodeURIComponent(project)}`
  }

  /** 로그인 계정의 열린 루트 프로젝트와 아이콘(Owner 전용). */
  function fetchRootProjectTabs(): Promise<{ state: RootProjectTabState | null }> {
    return mewFetch('/api/user-ui/root-projects').then(json<{ state: RootProjectTabState | null }>)
  }

  function saveRootProjectTabs(state: RootProjectTabState): Promise<{ state: RootProjectTabState }> {
    return mewFetch('/api/user-ui/root-projects', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
    }).then(json<{ state: RootProjectTabState }>)
  }

  /** Both navigation surfaces read the project's own .mew icon file. */
  function fetchRootProjectIcons(paths: string[]): Promise<{ icons: Record<string, string> }> {
    return mewFetch('/api/project-icons/read', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paths }),
    }).then(json<{ icons: Record<string, string> }>)
  }

  function saveRootProjectIcon(path: string, icon: string): Promise<{ icon: string | null }> {
    return mewFetch('/api/project-icons', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, icon }),
    }).then(json<{ icon: string | null }>)
  }

  function fetchAgentTabs(workspacePath: string, signal?: AbortSignal): Promise<{ state: AgentTabsState | null; claims: AgentSessionClaim[] }> {
    return mewFetch(`/api/user-ui/agent-tabs?workspace=${encodeURIComponent(workspacePath)}`, { signal }).then(json<{ state: AgentTabsState | null; claims: AgentSessionClaim[] }>)
  }

  function fetchAgentTabWorkspaces(signal?: AbortSignal): Promise<{ workspaces: Record<string, AgentTabsState> }> {
    return mewFetch('/api/user-ui/agent-tabs/workspaces', { signal }).then(json<{ workspaces: Record<string, AgentTabsState> }>)
  }

  function fetchAgentTabQueue(workspacePath: string, tab: string): Promise<{ queue: Pick<SessionMeta, 'queued' | 'queuedKinds' | 'queuedScheduled'> | null }> {
    return mewFetch(`/api/user-ui/agent-tabs/queue?${new URLSearchParams({ workspace: workspacePath, tab })}`).then(json<{ queue: Pick<SessionMeta, 'queued' | 'queuedKinds' | 'queuedScheduled'> | null }>)
  }

  function saveAgentTabs(workspacePath: string, state: AgentTabsState): Promise<{ state: AgentTabsState }> {
    return mewFetch('/api/user-ui/agent-tabs', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspacePath, ...state }),
    }).then(json<{ state: AgentTabsState }>)
  }

  function fetchWorkspaceUi(workspacePath: string, signal?: AbortSignal): Promise<{ state: WorkspaceUiState | null }> {
    return mewFetch(`/api/user-ui/workspace?workspace=${encodeURIComponent(workspacePath)}`, { signal }).then(json<{ state: WorkspaceUiState | null }>)
  }

  function saveWorkspaceUi(workspacePath: string, state: WorkspaceUiState): Promise<{ state: WorkspaceUiState }> {
    return mewFetch('/api/user-ui/workspace', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspacePath, state }),
    }).then(json<{ state: WorkspaceUiState }>)
  }

  function fetchProjects(): Promise<ProjectInfo[]> {
    return mewFetch('/api/projects').then(json<ProjectInfo[]>)
  }

  function fetchAgentTaskBindings(): Promise<{ bindings: AgentTaskBindings }> {
    return mewFetch('/api/agent-task-bindings').then(json<{ bindings: AgentTaskBindings }>)
  }
  function saveAgentTaskBindings(bindings: AgentTaskBindings): Promise<{ bindings: AgentTaskBindings }> {
    return mewFetch('/api/agent-task-bindings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bindings }) }).then(json<{ bindings: AgentTaskBindings }>)
  }

  function fetchAgentModels(runtime: string, signal?: AbortSignal): Promise<AgentModelCatalog> {
    return mewFetch(`/api/agent-runtimes/${encodeURIComponent(runtime)}/models`, { signal })
      .then(json<AgentModelCatalog>)
  }

  /** 에이전트 마크다운의 로컬 경로를 현재 워크스페이스 안의 파일로 검증·해석한다. */
  function resolveAgentFileLink(href: string): Promise<{ target: WorkspaceFileLink | null }> {
    return mewFetch(`/api/agent-file-link?href=${encodeURIComponent(href)}`).then(json<{ target: WorkspaceFileLink | null }>)
  }

  /** 에이전트 주소창 경로를 서버 파일시스템 기준 절대 디렉터리로 검증·정규화한다. */
  function resolveAgentCwd(path: string, base = ''): Promise<{ cwd: string }> {
    const query = new URLSearchParams({ path, base })
    return mewFetch(`/api/agent-cwd?${query}`).then(json<{ cwd: string }>)
  }

  function fetchAgentCwdSuggestions(input: string, base: string, entered = false): Promise<AgentCwdSuggestions> {
    const query = new URLSearchParams({ input, base, entered: String(entered) })
    return mewFetch(`/api/agent-cwd/suggestions?${query}`).then(json<AgentCwdSuggestions>)
  }

  function scheduleAgentPrompt(input: {
    runtime: string
    tab: string
    cwd: string
    sessionId: string
    text: string
    reply?: AgentReplyReference
    execution?: AgentExecutionOptions
    disableMewInstructions?: boolean
    skills: string[]
    at: string
  }): Promise<{ job: AgentScheduledPrompt }> {
    return mewFetch('/api/agent/scheduled-prompts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }).then(json<{ job: AgentScheduledPrompt }>)
  }

  function fetchAgentScheduledPrompts(scope: AgentScheduledPromptScope): Promise<{ jobs: AgentScheduledPrompt[] }> {
    const params = new URLSearchParams(scope)
    return mewFetch(`/api/agent/scheduled-prompts?${params.toString()}`).then(json<{ jobs: AgentScheduledPrompt[] }>)
  }

  function cancelAgentScheduledPrompt(id: string, scope: AgentScheduledPromptScope): Promise<{ ok: true }> {
    const params = new URLSearchParams(scope)
    return mewFetch(`/api/agent/scheduled-prompts/${encodeURIComponent(id)}?${params.toString()}`, { method: 'DELETE' }).then(json<{ ok: true }>)
  }

  function countAgentTabScheduledPrompts(tab: string): Promise<{ count: number }> {
    return mewFetch(`/api/agent/scheduled-prompts/tabs/${encodeURIComponent(tab)}`).then(json<{ count: number }>)
  }

  function cancelAgentTabScheduledPrompts(tab: string): Promise<{ cancelled: number }> {
    return mewFetch(`/api/agent/scheduled-prompts/tabs/${encodeURIComponent(tab)}`, { method: 'DELETE' }).then(json<{ cancelled: number }>)
  }

  function updateAgentScheduledPrompt(id: string, input: AgentScheduledPromptScope & { text: string; skills: string[]; at: string }): Promise<{ job: AgentScheduledPrompt }> {
    return mewFetch(`/api/agent/scheduled-prompts/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }).then(json<{ job: AgentScheduledPrompt }>)
  }

  /** 응답의 icon은 서버가 실제로 저장한 값 — 직접 넣은 SVG는 정리를 거치므로 보낸 값과 다를 수 있다 */
  function setProjectIcon(project: string, icon: string | null): Promise<{ ok: true; icon: string | null }> {
    return mewFetch('/api/project-icon', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project, icon }),
    }).then(json<{ ok: true; icon: string | null }>)
  }

  /** 프로젝트 타일 배치(이름 → 격자 칸 번호)를 통째로 저장한다 */
  function setProjectLayout(layout: Record<string, number>): Promise<{ ok: true }> {
    return mewFetch('/api/project-layout', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ layout }),
    }).then(json<{ ok: true }>)
  }

  /** 새 프로젝트(워크스페이스 최상위 폴더)를 만든다 — owner 전용 */
  function createProject(name: string): Promise<{ ok: true; name: string }> {
    return mewFetch('/api/project', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }).then(json<{ ok: true; name: string }>)
  }

  /** 프로젝트 폴더 이름을 바꾼다 — owner 전용 */
  function renameProject(oldName: string, newName: string): Promise<{ ok: true; name: string }> {
    return mewFetch('/api/project', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldName, newName }),
    }).then(json<{ ok: true; name: string }>)
  }

  /** 프로젝트 폴더를 통째로 삭제한다 — owner 전용, 되돌릴 수 없음 */
  function deleteProject(name: string): Promise<{ ok: true }> {
    return mewFetch(`/api/project?name=${encodeURIComponent(name)}`, { method: 'DELETE' }).then(json<{ ok: true }>)
  }

  /** 워크스페이스 밖 폴더를 훑는다 — owner 전용. 폴더만 돌아온다(파일 브라우저·워크스페이스 고르기) */
  function browseDirs(path = ''): Promise<BrowseResult> {
    return mewFetch(`/api/fs/dirs?path=${encodeURIComponent(path)}`).then(json<BrowseResult>)
  }

  function fetchFileFavorites(): Promise<{ folders: FileFavorite[] }> {
    return mewFetch('/api/fs/favorites').then(json<{ folders: FileFavorite[] }>)
  }

  function setFileFavorite(path: string, favorite: boolean): Promise<{ ok: true }> {
    return mewFetch('/api/fs/favorites', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, favorite }) }).then(json<{ ok: true }>).then(result => {
      window.dispatchEvent(new Event(FILE_FAVORITES_CHANGED))
      return result
    })
  }

  async function browseExternalEntries(path = ''): Promise<ExternalEntriesResult> {
    const response = await mewFetch(`/api/fs/entries?path=${encodeURIComponent(path)}&size=0`)
    if (response.status === 404) {
      const body = await response.clone().json().catch(() => null)
      if (body?.code === 'MISSING_DIRECTORY' && typeof body.missing?.path === 'string'
        && typeof body.missing.existingPath === 'string' && typeof body.missing.missingName === 'string') {
        throw new MissingDirectoryError(body.error, body.missing)
      }
    }
    return json<ExternalEntriesResult>(response)
  }

  function createExternalDirectory(path: string): Promise<{ ok: true; path: string }> {
    return mewFetch('/api/fs/directory', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }),
    }).then(json<{ ok: true; path: string }>)
  }

  function fetchExternalFile(path: string): Promise<{ path: string; content: string; editable: true }> {
    return mewFetch(`/api/fs/file?path=${encodeURIComponent(path)}`)
      .then(json<{ path: string; content: string }>)
      .then((result) => ({ ...result, editable: true as const }))
  }

  function saveExternalFile(path: string, content: string, expectedContent?: string): Promise<{ ok: true; path: string }> {
    return mewFetch('/api/fs/file', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, content, expectedContent }),
    }).then(json<{ ok: true; path: string }>)
  }

  type BrowseMoveResult = { ok: true; path: string; mutation?: DocumentPageMutation }
  function withServerFileMove(paths: string[], run: () => Promise<BrowseMoveResult>) {
    const root = scope?.workspacePath.replaceAll('\\', '/').replace(/\/$/, '')
    const inside = (path: string) => {
      const absolute = path.replaceAll('\\', '/')
      return absolute === root || absolute.startsWith(root + '/')
    }
    return root !== undefined && paths.every(inside)
      ? mutations.withDocumentPageMutations('.workspace', run, result => result.mutation)
      : run()
  }

  function renameExternalPath(path: string, name: string) {
    return withServerFileMove([path], () => mewFetch('/api/fs/rename', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, name }),
    }).then(json<BrowseMoveResult>))
  }

  function deleteExternalPath(path: string): Promise<{ ok: true }> {
    return mewFetch(`/api/fs/path?path=${encodeURIComponent(path)}`, { method: 'DELETE' }).then(json<{ ok: true }>)
  }

  function pasteExternalPath(
    source: string,
    destination: string,
    mode: 'copy' | 'cut',
  ): Promise<BrowseMoveResult> {
    const paste = () => mewFetch('/api/fs/paste', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, destination, mode }),
    }).then(json<BrowseMoveResult>)
    return mode === 'cut' ? withServerFileMove([source, destination], paste) : paste()
  }

  function createExternalFolder(parent: string, name: string): Promise<{ ok: true; path: string }> {
    return mewFetch('/api/fs/folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parent, name }),
    }).then(json<{ ok: true; path: string }>)
  }

  function initializeExternalGit(path: string): Promise<{ ok: true; path: string }> {
    return mewFetch('/api/fs/git/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }).then(json<{ ok: true; path: string }>)
  }

  function cloneExternalGit(parent: string, url: string, name?: string): Promise<{ ok: true; path: string }> {
    return mewFetch('/api/fs/git/clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parent, url, name }),
    }).then(json<{ ok: true; path: string }>)
  }

  function fetchGitRepository(path = '', project = currentProject): Promise<GitRepositoryInfo> {
    return mewFetch(`/api/git/repository?path=${encodeURIComponent(path)}&${projectQs(project)}`).then(json<GitRepositoryInfo>)
  }

  function fetchGitHubAuth(project: string): Promise<GitHubAuthStatus> {
    return mewFetch(`/api/git-connections/github?${projectQs(project)}`).then(json<GitHubAuthStatus>)
  }

  function disconnectGitHub(project: string): Promise<{ ok: true }> {
    return mewFetch(`/api/git-connections/github?${projectQs(project)}`, { method: 'DELETE' }).then(json<{ ok: true }>)
  }

  function startGitHubLogin(project: string): Promise<{ job: GitHubLoginJob }> {
    return mewFetch(`/api/git-connections/github?${projectQs(project)}`, { method: 'POST' }).then(json<{ job: GitHubLoginJob }>)
  }

  function stopGitHubLogin(project: string, id: string): Promise<{ ok: true }> {
    return mewFetch(`/api/git-connections/github/${encodeURIComponent(id)}/stop?${projectQs(project)}`, { method: 'POST' }).then(json<{ ok: true }>)
  }

  function gitAiCommitUrl(project: string, workspace: string, suffix = ''): string {
    return `/api/git/ai-commit${suffix}?${projectQs(project)}&workspace=${encodeURIComponent(workspace)}`
  }
  function fetchGitAiCommit(project: string, workspace: string): Promise<{ job: GitAiCommitJob | null; history?: GitAiCommitJob[] }> {
    return mewFetch(gitAiCommitUrl(project, workspace)).then(json<{ job: GitAiCommitJob | null; history?: GitAiCommitJob[] }>)
  }
  function startGitAiCommit(project: string, workspace: string, id: string, choice: AgentChoice, files: string[]): Promise<{ job: GitAiCommitJob }> {
    return gitFetch(gitAiCommitUrl(project, workspace), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, choice, files, uiLocale: getUiLocale() }) }, project).then(json<{ job: GitAiCommitJob }>)
  }
  function stopGitAiCommit(project: string, workspace: string, id: string): Promise<{ ok: true }> {
    return mewFetch(gitAiCommitUrl(project, workspace, `/${encodeURIComponent(id)}/stop`), { method: 'POST' }).then(json<{ ok: true }>)
  }
  function approveGitAiCommit(project: string, workspace: string, id: string, groups: number[]): Promise<{ job: GitAiCommitJob }> {
    return gitFetch(gitAiCommitUrl(project, workspace, `/${encodeURIComponent(id)}/approve`), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ groups }) }, project).then(json<{ job: GitAiCommitJob }>)
  }

  function createSubproject(path: string, project: string): Promise<{ ok: true }> {
    return mewFetch(`/api/subprojects?${projectQs(project)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }),
    }).then(json<{ ok: true }>)
  }

  function initializeGitRepository(path = '', project = currentProject): Promise<GitRepositoryInfo> {
    return mewFetch(`/api/git/init?${projectQs(project)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }).then(json<GitRepositoryInfo>)
  }

  function fetchGitLog(path = '', project = currentProject, limit = 300): Promise<{ commits: GitLogEntry[] }> {
    return mewFetch(`/api/git/log?path=${encodeURIComponent(path)}&limit=${limit}&${projectQs(project)}`).then(json<{ commits: GitLogEntry[] }>)
  }

  function fetchGitRepositories(project = currentProject): Promise<{ repositories: GitRepositoryEntry[] }> {
    return mewFetch(`/api/git/repositories?${projectQs(project)}`).then(json<{ repositories: GitRepositoryEntry[] }>)
  }

  function fetchGitCommit(path: string, hash: string, project = currentProject): Promise<GitCommitDetail> {
    return mewFetch(`/api/git/commit?path=${encodeURIComponent(path)}&hash=${encodeURIComponent(hash)}&${projectQs(project)}`).then(json<GitCommitDetail>)
  }

  function fetchGitDiff(path: string, hash: string, file: string, project = currentProject): Promise<{ diff: string }> {
    return mewFetch(`/api/git/diff?path=${encodeURIComponent(path)}&hash=${encodeURIComponent(hash)}&file=${encodeURIComponent(file)}&${projectQs(project)}`).then(json<{ diff: string }>)
  }

  function fetchGitWorkingTree(path = '', project = currentProject): Promise<GitWorkingTreeDetail> {
    return mewFetch(`/api/git/working-tree?path=${encodeURIComponent(path)}&${projectQs(project)}`).then(json<GitWorkingTreeDetail>)
  }

  function fetchGitWorkingTreeDiff(path: string, file: string, project = currentProject): Promise<{ diff: string }> {
    return mewFetch(`/api/git/working-tree/diff?path=${encodeURIComponent(path)}&file=${encodeURIComponent(file)}&${projectQs(project)}`).then(json<{ diff: string }>)
  }

  function commitGitWorkingTree(path: string, title: string, description: string, project: string, files: string[]): Promise<GitWorkingTreeCommitResult> {
    return gitFetch(`/api/git/commit?${projectQs(project)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, title, description, files }),
    }, project).then(json<GitWorkingTreeCommitResult>)
  }

  function discardGitWorkingTree(path: string, project: string, workspace: string, files: string[]): Promise<{ ok: true }> {
    return mewFetch(`/api/git/discard?${projectQs(project)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, workspace, files }),
    }).then(json<{ ok: true }>)
  }

  async function throwIfActiveAgents(response: Response): Promise<Response> {
    if (response.status === 409) {
      const body = await response.clone().json().catch(() => null)
      if (body?.code === 'git-active-agents' && typeof body.error === 'string' && body.agents
        && Number.isSafeInteger(body.agents.count) && body.agents.count > 0
        && Array.isArray(body.agents.runtimes) && body.agents.runtimes.every((item: unknown) => typeof item === 'string')) {
        throw new GitActiveAgentsError(body.error, body.agents)
      }
    }
    return response
  }

  function runGitCommitAction(path: string, action: GitCommitAction, hash: string, name?: string, project = currentProject, stopAgents = false): Promise<GitRepositoryInfo> {
    return gitFetch(`/api/git/action?${projectQs(project)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, action, hash, name, ...(stopAgents ? { stopAgents: true } : {}) }),
    }, project).then(throwIfActiveAgents).then(json<GitRepositoryInfo>)
  }

  function fetchGitBranches(path: string, project: string): Promise<{ branches: GitBranchRef[] }> {
    return mewFetch(`/api/git/branches?path=${encodeURIComponent(path)}&${projectQs(project)}`).then(json<{ branches: GitBranchRef[] }>)
  }

  function runGitBranchAction(path: string, action: 'switch' | 'create' | 'delete', ref: string, name: string | undefined, project: string, workspace: string, stopAgents = false): Promise<GitRepositoryInfo & { worktreePath?: string }> {
    return gitFetch(`/api/git/branches?${projectQs(project)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, action, ref, name, workspace, ...(stopAgents ? { stopAgents: true } : {}) }),
    }, project).then(throwIfActiveAgents).then(json<GitRepositoryInfo & { worktreePath?: string }>)
  }

  /** `login` opens the shared GitHub login first; opening the tab alone never prompts. */
  function fetchGitPulls(path: string, project: string, state: PullRequestFilter, page = 1, login = false): Promise<PullRequestList> {
    const url = `/api/git/pulls?path=${encodeURIComponent(path)}&state=${state}&page=${page}&${projectQs(project)}`
    return (login ? gitFetch(url, {}, project) : mewFetch(url)).then(json<PullRequestList>)
  }

  function fetchGitPull(path: string, number: number, project: string): Promise<PullRequestDetail> {
    return mewFetch(`/api/git/pull?path=${encodeURIComponent(path)}&number=${number}&${projectQs(project)}`).then(json<PullRequestDetail>)
  }

  function createGitPull(path: string, project: string, workspace: string, draft: PullRequestDraft): Promise<{ number: number }> {
    return gitFetch(`/api/git/pulls?${projectQs(project)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, workspace, ...draft }),
    }, project).then(json<{ number: number }>)
  }

  function runGitPullAction(path: string, project: string, workspace: string, input: { number: number; action: PullRequestAction; method?: PullRequestMergeMethod; sha?: string }): Promise<{ ok: true }> {
    return gitFetch(`/api/git/pull?${projectQs(project)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, workspace, ...input }),
    }, project).then(json<{ ok: true }>)
  }

  function fetchWorktreePool(signal?: AbortSignal): Promise<WorktreePoolSummary> {
    return mewFetch('/api/git/worktree-pool', { signal }).then(json<WorktreePoolSummary>)
  }

  function landWorktreeSlots(): Promise<WorktreePoolSummary> {
    return mewFetch('/api/git/worktree-pool/land', { method: 'POST' }).then(json<WorktreePoolSummary>)
  }

  function warmWorktreePool(count = 1, ensureGitignore = true): Promise<{ slots: WorktreePoolSummary['slots']; created: number; durationMs: number }> {
    return mewFetch('/api/git/worktree-pool/warm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count, ensureGitignore }),
    }).then(json<{ slots: WorktreePoolSummary['slots']; created: number; durationMs: number }>)
  }

  function acquireWorktreeSlot(request: WorktreeAcquireRequest): Promise<WorktreeAcquireResult> {
    return mewFetch('/api/git/worktree-pool/acquire', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    }).then(json<WorktreeAcquireResult>)
  }

  function fetchWorktreeSlotDiff(slotId: string, signal?: AbortSignal): Promise<WorktreeSlotDiff> {
    return mewFetch(`/api/git/worktree-pool/diff?slotId=${encodeURIComponent(slotId)}`, { signal }).then(json<WorktreeSlotDiff>)
  }

  function integrateWorktreeSlot(request: WorktreeIntegrateRequest & { workspace?: string }): Promise<WorktreeIntegrateResult> {
    return mewFetch('/api/git/worktree-pool/integrate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    }).then(json<WorktreeIntegrateResult>)
  }

  function publishWorktreeSlotBranch(slotId: string, name = '', options: { lease?: string; workspace?: string; message?: string; files?: string[]; stageUncommitted?: boolean } = {}): Promise<WorktreePublishBranchResult> {
    return mewFetch('/api/git/worktree-pool/branch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slotId, name, ...options }),
    }).then(json<WorktreePublishBranchResult>)
  }

  function releaseWorktreeSlot(slotId: string, options: { lease?: string; force?: boolean; remove?: boolean } = {}): Promise<{ released: boolean; removed: boolean; durationMs: number }> {
    return mewFetch('/api/git/worktree-pool/release', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slotId, ...options }),
    }).then(json<{ released: boolean; removed: boolean; durationMs: number }>)
  }

  function pruneWorktreePool(options: { keepWarm?: number; maxIdleMs?: number } = {}): Promise<WorktreePruneResult> {
    return mewFetch('/api/git/worktree-pool/prune', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options),
    }).then(json<WorktreePruneResult>)
  }

  function buildWorktreeBrief(request: WorktreeBriefRequest): Promise<WorktreeBriefResult> {
    return mewFetch('/api/git/worktree-pool/brief', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    }).then(json<WorktreeBriefResult>)
  }

  function fetchAgentTeams(signal?: AbortSignal): Promise<{ teams: AgentTeamConfig[] }> {
    return mewFetch('/api/agent-teams', { signal }).then(json<{ teams: AgentTeamConfig[] }>)
  }

  function createAgentTeam(input: AgentTeamInput): Promise<{ team: AgentTeamConfig }> {
    return mewFetch('/api/agent-teams', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }).then(json<{ team: AgentTeamConfig }>)
  }

  function updateAgentTeam(id: string, input: AgentTeamInput): Promise<{ team: AgentTeamConfig }> {
    return mewFetch(`/api/agent-teams/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }).then(json<{ team: AgentTeamConfig }>)
  }

  function deleteAgentTeam(id: string): Promise<{ ok: true }> {
    return mewFetch(`/api/agent-teams/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(json<{ ok: true }>)
  }

  function fetchAgentTeamRuns(workspacePath?: string, signal?: AbortSignal): Promise<{ runs: AgentTeamRun[] }> {
    const query = workspacePath ? `?workspace=${encodeURIComponent(workspacePath)}` : ''
    return mewFetch(`/api/agent-teams/runs${query}`, { signal }).then(json<{ runs: AgentTeamRun[] }>)
  }

  function fetchAgentTeamRun(runId: string, signal?: AbortSignal): Promise<{ run: AgentTeamRun }> {
    return mewFetch(`/api/agent-teams/runs/${encodeURIComponent(runId)}`, { signal }).then(json<{ run: AgentTeamRun }>)
  }

  function startAgentTeamRun(teamId: string, request: AgentTeamStartRequest): Promise<{ run: AgentTeamRun }> {
    return mewFetch(`/api/agent-teams/${encodeURIComponent(teamId)}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    }).then(json<{ run: AgentTeamRun }>)
  }

  function resumeAgentTeamRun(runId: string, note?: string): Promise<{ run: AgentTeamRun }> {
    return mewFetch(`/api/agent-teams/runs/${encodeURIComponent(runId)}/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(note ? { note } : {}),
    }).then(json<{ run: AgentTeamRun }>)
  }

  function cancelAgentTeamRun(runId: string): Promise<{ run: AgentTeamRun }> {
    return mewFetch(`/api/agent-teams/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' }).then(json<{ run: AgentTeamRun }>)
  }

  function deleteAgentTeamRun(runId: string): Promise<{ ok: true }> {
    return mewFetch(`/api/agent-teams/runs/${encodeURIComponent(runId)}`, { method: 'DELETE' }).then(json<{ ok: true }>)
  }

  function clearAgentTeamSessionRuns(tabId: string): Promise<{ ok: true; cleared: number }> {
    return mewFetch(`/api/agent-teams/sessions/${encodeURIComponent(tabId)}/runs`, { method: 'DELETE' }).then(json<{ ok: true; cleared: number }>)
  }

  async function runGitRemoteAction(path: string, action: 'pull' | 'push', project: string, workspace: string, onProgress?: (progress: GitRemoteProgress) => void, force = false): Promise<{ ok: true }> {
    const response = await gitFetch(`/api/git/remote?${projectQs(project)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
      body: JSON.stringify({ path, action, workspace, force }),
    }, project)
    if (!response.ok || !response.headers.get('Content-Type')?.includes('application/x-ndjson')) return json<{ ok: true }>(response)
    const reader = response.body?.getReader()
    if (!reader) throw new Error(uiText('Git 진행 상황 연결이 끊겼습니다. 저장소 상태를 확인하세요.'))
    const decoder = new TextDecoder()
    let pending = '', complete = false
    const consume = (line: string) => {
      if (!line.trim()) return
      const event = JSON.parse(line) as GitRemoteEvent
      if (event.type === 'error') throw Object.assign(new Error(event.error), { code: event.code })
      if (event.type === 'complete') complete = true
      if (event.type === 'progress') onProgress?.(event.progress)
    }
    try {
      while (true) {
        const { value, done } = await reader.read()
        pending += decoder.decode(value, { stream: !done })
        const lines = pending.split('\n')
        pending = lines.pop()!
        for (const line of lines) consume(line)
        if (done) { consume(pending); break }
      }
    } finally { reader.releaseLock() }
    if (!complete) throw new Error(uiText('Git 진행 상황 연결이 끊겼습니다. 저장소 상태를 확인하세요.'))
    return { ok: true }
  }

  function externalRawUrl(path: string): string {
    return appResourceUrl(`/api/fs/raw?path=${encodeURIComponent(path)}`)
  }

  function externalDownloadUrl(path: string): string {
    return appResourceUrl(`/api/fs/download?path=${encodeURIComponent(path)}`)
  }

  function openExternalProject(path: string): Promise<WorkspaceInfo & { project: string }> {
    return mewFetch('/api/fs/open-project', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }).then(json<WorkspaceInfo & { project: string }>)
  }

  function fetchProjectRegistry(signal?: AbortSignal, snapshot = false): Promise<{ projects: RegisteredProject[] }> {
    return mewFetch(snapshot ? '/api/project-registry?snapshot=1' : '/api/project-registry', { signal }).then(json<{ projects: RegisteredProject[] }>)
  }

  function registerProject(input: { name: string; git: boolean } | { path: string; name?: string }): Promise<{ project: RegisteredProject }> {
    return mewFetch('/api/project-registry', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    }).then(json<{ project: RegisteredProject }>)
  }

  function renameRegisteredProject(path: string, name: string): Promise<{ project: RegisteredProject }> {
    return mewFetch('/api/project-registry/name', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, name }),
    }).then(json<{ project: RegisteredProject }>)
  }

  function fetchConnectedGitRepositories(signal?: AbortSignal): Promise<{ connected: boolean; repositories: ConnectedGitRepository[] }> {
    return mewFetch('/api/project-registry/repositories', { signal, cache: 'no-store' }).then(json<{ connected: boolean; repositories: ConnectedGitRepository[] }>)
  }

  function cloneManagedProject(url: string): Promise<{ project: RegisteredProject }> {
    return mewFetch('/api/project-registry', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'clone', url }),
    }).then(json<{ project: RegisteredProject }>)
  }

  function addMyProject(path: string): Promise<{ ok: true }> {
    return mewFetch('/api/project-registry/mine', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, added: true }),
    }).then(json<{ ok: true }>)
  }

  function deleteRegisteredProject(path: string, deleteFiles = true): Promise<{ ok: true; removedPaths: string[]; state: RootProjectTabState | null }> {
    return mewFetch(deleteFiles ? '/api/project-registry' : '/api/project-registry/registration', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }),
    }).then(json<{ ok: true; removedPaths: string[]; state: RootProjectTabState | null }>)
  }

  function acceptWorkspaceInfo(info: WorkspaceInfo): WorkspaceInfo {
    if (!scope) return info
    if (info?.workspaceScopeVersion !== WORKSPACE_SCOPE_VERSION) throw new Error('서버가 멀티프로젝트 요청을 지원하지 않습니다. 서버를 업데이트한 뒤 다시 시도하세요.')
    if (typeof info.path !== 'string' || !info.path.trim() || info.projectPath !== undefined && (typeof info.projectPath !== 'string' || !info.projectPath.trim())) {
      throw new Error('서버가 올바른 프로젝트 범위를 반환하지 않았습니다.')
    }
    return info
  }
  /** 지금 열려 있는 워크스페이스 — owner 전용(서버 기계의 경로다) */
  function fetchWorkspace(options?: { includeUi?: boolean }): Promise<WorkspaceInfo> {
    return mewFetch(`/api/workspace${options?.includeUi ? '?include=workspace-ui' : ''}`).then(json<WorkspaceInfo>).then(acceptWorkspaceInfo)
  }

  /** 워크스페이스를 통째로 바꾼다 — owner 전용. 성공하면 클라이언트가 새 루트 상태로 교체한다. */
  function switchWorkspace(path: string, workspace?: string, signal?: AbortSignal): Promise<WorkspaceInfo> {
    return mewFetch('/api/workspace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, ...(workspace ? { worktree: true, workspace } : {}) }),
      signal,
    }).then(json<WorkspaceInfo>).then(acceptWorkspaceInfo)
  }

  function openSubproject(path: string, project: string, workspace: string): Promise<WorkspaceInfo> {
    return mewFetch(`/api/subprojects/open?project=${encodeURIComponent(project)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, workspace }),
    }).then(json<WorkspaceInfo>).then(acceptWorkspaceInfo)
  }

  /** 기억해 둔 활성 프로젝트를 버린다 — 워크스페이스가 바뀌면 그 이름은 남의 폴더 것이라 docs부터 다시 시작한다 */
  function forgetSavedProject(): void {
    try {
      if (!scope) scopedBrowserStorage().removeItem(PROJECT_KEY)
    } catch {
      // 저장소를 못 쓰는 브라우저 — 어차피 기억해 둔 것도 없다
    }
  }

  /** docs로 쓸 폴더를 워크스페이스 안에서 바꾼다 — owner 전용. 성공하면 **화면을 다시 띄워야 한다**(열린 docs 탭이 옛 폴더 것이다) */
  function setDocsRoot(path: string): Promise<WorkspaceInfo> {
    return mewFetch('/api/docs/root', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }).then(json<WorkspaceInfo>)
  }

  /** 외부 폴더로 docs를 덮어쓴다 — owner 전용, **기존 docs 내용은 사라진다**(호출 전 확인 필수) */
  function importDocs(path: string): Promise<{ ok: true }> {
    return mewFetch('/api/docs/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }).then(json<{ ok: true }>)
  }

  /** docs 폴더를 대상 폴더 아래 `docs`로 복사한다 — owner 전용. 응답의 path는 만들어진 폴더 */
  function exportDocs(path: string): Promise<{ ok: true; path: string }> {
    return mewFetch('/api/docs/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }).then(json<{ ok: true; path: string }>)
  }
  function fetchMewUpdateStatus(refreshRemote = false): Promise<MewUpdateStatus> {
    return mewFetch(`/api/mew-update/status${refreshRemote ? '?refresh=1' : ''}`).then(json<MewUpdateStatus>)
  }

  function runMewAction(id: 'restart' | 'build' | 'update'): Promise<{ ok: true; session: string }> {
    return mewFetch(`/api/mew-actions/${id}/run`, { method: 'POST' }).then(json<{ ok: true; session: string }>)
  }

  function fetchSkills(cwd?: string, runtime?: string): Promise<{ skills: SkillSummary[] }> {
    const query = new URLSearchParams()
    if (cwd) query.set('cwd', cwd)
    if (runtime) query.set('runtime', runtime)
    return mewFetch(`/api/skills?${query}`).then(json<{ skills: SkillSummary[] }>)
  }

  function fetchAgentRuntimes(): Promise<{ runtimes: AgentRuntimeStatus[] }> {
    return mewFetch('/api/agent-runtimes').then(json<{ runtimes: AgentRuntimeStatus[] }>)
  }

  function startAgentTerminal(runtime: string, tab: string, cwd: string): Promise<{ ok: true; session: string }> {
    return mewFetch(`/api/agent-runtimes/${encodeURIComponent(runtime)}/terminal/${encodeURIComponent(tab)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cwd }),
    }).then(json<{ ok: true; session: string }>)
  }

  function stopAgentTerminal(runtime: string, tab: string): Promise<{ ok: true }> {
    return mewFetch(`/api/agent-runtimes/${encodeURIComponent(runtime)}/terminal/${encodeURIComponent(tab)}`, {
      method: 'DELETE',
    }).then(json<{ ok: true }>)
  }

  async function changeAgentRuntime(id: string, method: 'POST' | 'DELETE', revision?: string): Promise<AgentRuntimeInstallResult> {
    const path = `/api/agent-runtimes/${encodeURIComponent(id)}/install`
    const query = new URLSearchParams({ background: '1' })
    if (revision) query.set('revision', revision)
    const response = await mewFetch(`${path}?${query}`, { method })
    const result = await json<AgentRuntimeInstallResult & { attempt?: string }>(response)
    if (response.status !== 202) return result
    const statusError = uiText('설치 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.')
    if (!result.attempt) throw new Error(statusError)

    // The mutation runs on the server. Poll its specific attempt across transport deadlines.
    const controller = new AbortController()
    const { signal } = controller
    const timeout = setTimeout(() => controller.abort(new Error(statusError)), 610_000)
    try {
      while (!signal.aborted) {
        try {
          const statusResponse = await mewFetch(`${path}?attempt=${encodeURIComponent(result.attempt)}`, { signal, cache: 'no-store' })
          if (statusResponse.status < 500) {
            const progress = await json<AgentRuntimeInstallResult>(statusResponse)
            if (!progress.status.installing) return progress
          }
        } catch (error) {
          if (error instanceof ApiResponseError) throw error
          signal.throwIfAborted()
        }
        await new Promise<void>(resolve => setTimeout(resolve, 1000))
      }
      throw signal.reason
    } finally { clearTimeout(timeout) }
  }

  function installAgentRuntime(id: string) {
    return changeAgentRuntime(id, 'POST')
  }

  function previewAgentRuntimeRemoval(id: string): Promise<RuntimeRemovalPreview> {
    return mewFetch(`/api/agent-runtimes/${encodeURIComponent(id)}/removal`, { cache: 'no-store' }).then(json<RuntimeRemovalPreview>)
  }

  function uninstallAgentRuntime(id: string, revision?: string) {
    return changeAgentRuntime(id, 'DELETE', revision)
  }

  function logoutAgentRuntime(id: string): Promise<{ output: string }> {
    return mewFetch(`/api/agent-runtimes/${encodeURIComponent(id)}/logout`, { method: 'POST' }).then(json<{ output: string }>)
  }

  /** 런타임 설정 — env 값은 마스킹(마지막 4자)이라 원문을 되찾을 수 없다. 덮어쓸 때만 전송한다 */
  function fetchAgentRuntimeSetting(id: string): Promise<{ settings: RuntimeSettingView | null }> {
    return mewFetch(`/api/agent-runtimes/${encodeURIComponent(id)}/settings`).then(json<{ settings: RuntimeSettingView | null }>)
  }

  function saveAgentRuntimeSetting(id: string, settings: RuntimeSettingInput): Promise<{ settings: RuntimeSettingView | null }> {
    return mewFetch(`/api/agent-runtimes/${encodeURIComponent(id)}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    }).then(json<{ settings: RuntimeSettingView | null }>)
  }

  function deleteAgentRuntimeSetting(id: string): Promise<{ ok: boolean }> {
    return mewFetch(`/api/agent-runtimes/${encodeURIComponent(id)}/settings`, { method: 'DELETE' }).then(json<{ ok: boolean }>)
  }

  function fetchAgentRuntimeAccount(id: string): Promise<{ account: import('../../shared/agent-access').RuntimeAccount }> {
    return mewFetch(`/api/agent-runtimes/${encodeURIComponent(id)}/account`, { cache: 'no-store' }).then(json<{ account: import('../../shared/agent-access').RuntimeAccount }>)
  }

  function runAgentAuthTerminal(runtime: string, tab: string, cwd: string, methodId: string): Promise<AgentAuthTerminal> {
    return mewFetch(`/api/agent-runtimes/${encodeURIComponent(runtime)}/auth/${encodeURIComponent(methodId)}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tab, cwd }),
    })
      .then(json<{ ok: true } & AgentAuthTerminal>)
      .then(({ session, label, running, state, exitCode }) => ({ session, label, running, state, exitCode }))
  }

  function cancelAgentAuthTerminal(runtime: string, tab: string, methodId: string): Promise<{ ok: true }> {
    return mewFetch(`/api/agent-runtimes/${encodeURIComponent(runtime)}/auth/${encodeURIComponent(methodId)}/run`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tab }),
    }).then(json<{ ok: true }>)
  }

  function fetchAgentAuthTerminalStatus(
    runtime: string,
    tab: string,
    methodId: string,
    signal?: AbortSignal,
  ): Promise<AgentAuthTerminalStatus> {
    const query = new URLSearchParams({ tab })
    return mewFetch(
      `/api/agent-runtimes/${encodeURIComponent(runtime)}/auth/${encodeURIComponent(methodId)}/status?${query}`,
      { cache: 'no-store', signal },
    ).then(json<AgentAuthTerminalStatus>)
  }

  function submitAgentAuthBrowserInput(runtime: string, tab: string, methodId: string, input: string): Promise<{ ok: true }> {
    return mewFetch(`/api/agent-runtimes/${encodeURIComponent(runtime)}/auth/${encodeURIComponent(methodId)}/input`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tab, input }),
    }).then(json<{ ok: true }>)
  }

  function fetchAgentDefault(id: string): Promise<{ settings: AgentRuntimeDefault | null }> {
    return mewFetch(`/api/agent-defaults/${encodeURIComponent(id)}`).then(json<{ settings: AgentRuntimeDefault | null }>)
  }

  function saveAgentDefault(id: string, settings: AgentRuntimeDefault): Promise<{ settings: AgentRuntimeDefault }> {
    return mewFetch(`/api/agent-defaults/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    }).then(json<{ settings: AgentRuntimeDefault }>)
  }

  /** 로그인 사용자의 할 일 — 홈 탭. 게스트에게는 닫혀 있다 */
  function fetchTodos(): Promise<{ items: TodoItem[] }> {
    return mewFetch('/api/todos').then(json<{ items: TodoItem[] }>)
  }

  function createTodo(input: {
    text: string
    type?: TodoType
    due?: string | null
    time?: string | null
    projects?: string[]
  }): Promise<{ item: TodoItem }> {
    return mewFetch('/api/todos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }).then(json<{ item: TodoItem }>)
  }

  function updateTodo(
    id: string,
    change: {
      text?: string
      type?: TodoType
      status?: TodoStatus
      done?: boolean
      due?: string | null
      time?: string | null
      projects?: string[]
    },
  ): Promise<{ item: TodoItem }> {
    return mewFetch(`/api/todos/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(change),
    }).then(json<{ item: TodoItem }>)
  }

  function deleteTodo(id: string): Promise<{ ok: true }> {
    return mewFetch(`/api/todos/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(json<{ ok: true }>)
  }

  /** archives/ 불변 규칙은 docs 프로젝트 전용 — 다른 프로젝트의 같은 이름 폴더에는 적용하지 않는다 */
  function isArchivedPath(path: string, project: string = currentProject): boolean {
    return project === 'docs' && (path === 'archives' || path.startsWith('archives/'))
  }

  function updateProfile(displayName: string, avatarDataUrl: string | null): Promise<{ ok: true; profile: MemberProfile }> {
    return mewFetch('/api/auth/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName, avatarDataUrl }),
    }).then(json<{ ok: true; profile: MemberProfile }>)
  }

  /** 프로젝트 루트 또는 지정한 폴더의 직접 자식만 읽는다. */
  function fetchTree(project?: string, path = '', signal?: AbortSignal): Promise<TreeNode[]> {
    return mewFetch(`/api/tree?${projectQs(project)}&path=${encodeURIComponent(path)}`, { signal }).then(json<TreeNode[]>)
  }

  function fetchTreeV1(project?: string, path = ''): Promise<TreeResponseV1> {
    return mewFetch(`/api/tree?${projectQs(project)}&path=${encodeURIComponent(path)}&v=1`).then(json<TreeResponseV1>)
  }

  /** Ctrl+P처럼 전체 후보가 필요한 자리만 쓰는 완전 트리. 평상시 탐색기는 한 단계 지연 로드를 쓴다. */
  function fetchFullTree(project?: string, signal?: AbortSignal): Promise<TreeNode[]> {
    return mewFetch(`/api/tree?${projectQs(project)}`, { signal }).then(json<TreeNode[]>)
  }

  async function fetchFile(path: string, project?: string, cached?: { content: string; version?: FileVersion }): Promise<FileResponse> {
    const url = `/api/file?path=${encodeURIComponent(path)}&${projectQs(project)}`
    const tag = cached?.version?.tag
    const response = await mewFetch(tag ? `${url}&version=${encodeURIComponent(tag)}` : url).then(json<FileResponse | UnchangedFileResponse>)
    if ('unchanged' in response) {
      if (cached && tag && response.version.tag === tag) return { path: response.path, content: cached.content, editable: response.editable, version: response.version }
      const full = await mewFetch(url).then(json<FileResponse | UnchangedFileResponse>)
      if ('unchanged' in full) throw new Error('파일 본문을 불러오지 못했습니다.')
      return full
    }
    return response
  }

  /** 목표 줄이 있는 큰 plain 파일의 첫 조각. 작은 파일은 호환되는 전체 본문 응답을 돌려준다. */
  function fetchFileAnchorPreview(path: string, anchorLine: number, project?: string): Promise<FileAnchorPreviewResponse> {
    const qs = `path=${encodeURIComponent(path)}&anchorLine=${anchorLine}&chunkLines=400&${projectQs(project)}`
    return mewFetch(`/api/file?${qs}`).then(json<FileAnchorPreviewResponse>)
  }

  function searchFileNames(query: string, opts: Pick<SearchOptions, 'caseSensitive' | 'scopes'> & Partial<Pick<SearchOptions, 'regex'>>, signal?: AbortSignal): Promise<FileNameSearchResponse> {
    const params = new URLSearchParams({ q: query, regex: opts.regex ? '1' : '0', case: opts.caseSensitive ? '1' : '0' })
    if (opts.scopes?.length) params.set('scopes', opts.scopes.join(','))
    return mewFetch(`/api/search/files?${params.toString()}`, { signal }).then(json<FileNameSearchResponse>)
  }

  async function searchWorkspaceMentionPaths(query: string, signal: AbortSignal): Promise<string[]> {
    const { results } = await searchFileNames(query, { scopes: ['root'], caseSensitive: false }, signal)
    const byPath = query.includes('/')
    return results
      .filter(({ project, path }) => project === WORKSPACE_PROJECT && prefixMatch(query, byPath ? path : path.slice(path.lastIndexOf('/') + 1)))
      .map(file => file.path)
  }

  /** 프로젝트 전체 파일 내용 검색(Ctrl+Shift+F) */
  function searchProject(query: string, opts: SearchOptions, project: string = currentProject): Promise<{ results: SearchFileResult[]; truncated: boolean }> {
    const params = new URLSearchParams({
      q: query,
      project,
      regex: opts.regex ? '1' : '0',
      case: opts.caseSensitive ? '1' : '0',
    })
    if (opts.scopes?.length) params.set('scopes', opts.scopes.join(','))
    return mewFetch(`/api/search?${params.toString()}`).then(json<{ results: SearchFileResult[]; truncated: boolean }>)
  }

  /** 서버가 찾은 파일을 SSE로 즉시 보낸다. 완료 전에도 onResult가 여러 번 호출된다. */
  async function searchProjectStream(
    query: string,
    opts: SearchOptions,
    project: string,
    onResult: (result: SearchFileResult) => void,
    signal?: AbortSignal,
  ): Promise<{ truncated: boolean; state: 'ready' | 'building' | 'stale' | 'disabled'; version: number; scannedDirtyFiles: number }> {
    const params = new URLSearchParams({ q: query, project, regex: opts.regex ? '1' : '0', case: opts.caseSensitive ? '1' : '0' })
    if (opts.scopes?.length) params.set('scopes', opts.scopes.join(','))
    const response = await mewFetch(`/api/search/stream?${params}`, { signal })
    if (!response.ok || !response.body) throw new Error(uiText("검색 스트림을 열 수 없습니다"))
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let pending = ''
    let truncated = false
    let state: 'ready' | 'building' | 'stale' | 'disabled' = 'ready'
    let version = 0
    let scannedDirtyFiles = 0
    while (true) {
      const { value, done } = await reader.read()
      pending += decoder.decode(value, { stream: !done })
      const events = pending.split('\n\n')
      pending = events.pop() ?? ''
      for (const event of events) {
        const name = event.match(/^event: (.+)$/m)?.[1]
        const data = event.match(/^data: (.+)$/m)?.[1]
        if (!name || !data) continue
        const payload = JSON.parse(data) as SearchFileResult | { truncated: boolean; state?: typeof state; version?: number; scannedDirtyFiles?: number } | { error: string }
        if (name === 'result') onResult(payload as SearchFileResult)
        else if (name === 'done') {
          const donePayload = payload as { truncated: boolean; state?: typeof state; version?: number; scannedDirtyFiles?: number }
          truncated = donePayload.truncated
          state = donePayload.state ?? 'ready'
          version = donePayload.version ?? 0
          scannedDirtyFiles = donePayload.scannedDirtyFiles ?? 0
        }
        else if (name === 'error') throw new Error((payload as { error: string }).error)
      }
      if (done) break
    }
    return { truncated, state, version, scannedDirtyFiles }
  }

  /** 한 파일 안의 모든 매치를 치환하고 커밋한다 — 전역 "모두 바꾸기"는 파일마다 호출한다 */
  function replaceInProjectFile(
    path: string,
    query: string,
    replace: string,
    opts: SearchOptions,
    project: string = currentProject,
  ): Promise<{ ok: true; count: number; commit: CommitResult | null }> {
    return mewFetch('/api/search/replace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, query, replace, regex: opts.regex, caseSensitive: opts.caseSensitive, project }),
    }).then(json<{ ok: true; count: number; commit: CommitResult | null }>)
  }

  function fetchFileHistory(path: string, project: string = currentProject): Promise<{ history: FileHistoryEntry[] }> {
    return mewFetch(`/api/file-history?path=${encodeURIComponent(path)}&${projectQs(project)}`).then(
      json<{ history: FileHistoryEntry[] }>,
    )
  }

  function fetchFileAtCommit(path: string, hash: string, project: string = currentProject): Promise<{ content: string | null }> {
    return mewFetch(`/api/file-at-commit?path=${encodeURIComponent(path)}&hash=${encodeURIComponent(hash)}&${projectQs(project)}`).then(
      json<{ content: string | null }>,
    )
  }

  function revertFileToCommit(
    path: string,
    hash: string,
    project: string = currentProject,
  ): Promise<{ ok: true; content: string; commit: CommitResult | null }> {
    return gitFetch('/api/file-revert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, hash, project }),
    }, project).then(json<{ ok: true; content: string; commit: CommitResult | null }>)
  }

  function saveFile(
    path: string,
    content: string,
    commit = false,
    project: string = currentProject,
    expectedContent?: string,
    workspace?: string,
  ): Promise<{ ok: true; commit: CommitResult | null; content?: string }> {
    return gitFetch('/api/file', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, content, commit, project, expectedContent, workspace }),
    }, project).then(json<{ ok: true; commit: CommitResult | null; content?: string }>)
  }

  function deleteFile(path: string, project: string = currentProject): Promise<{ ok: true; commit: CommitResult | null }> {
    return mewFetch(`/api/file?path=${encodeURIComponent(path)}&${projectQs(project)}`, { method: 'DELETE' }).then(
      json<{ ok: true; commit: CommitResult | null }>,
    )
  }

  function renamePath(oldPath: string, newPath: string, project: string = currentProject): Promise<FileOpResult> {
    return mewFetch('/api/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPath, newPath, project }),
    }).then(json<FileOpResult>)
  }

  function createFolder(relPath: string, project: string = currentProject): Promise<FileOpResult> {
    return mewFetch('/api/new-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ relPath, project }),
    }).then(json<FileOpResult>)
  }

  /** 편집 중인 버퍼를 서버 oxlint로 검사한다 — 저장 여부와 무관 (뷰어 모드에서는 403) */
  function lintFile(path: string, content: string, project: string = currentProject): Promise<{ diagnostics: LintDiagnostic[] }> {
    return mewFetch('/api/lint', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, content, project }),
    }).then(json<{ diagnostics: LintDiagnostic[] }>)
  }

  function copyFile(path: string, project: string = currentProject): Promise<FileOpResult> {
    return mewFetch('/api/copy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, project }),
    }).then(json<FileOpResult>)
  }

  /** 파일·폴더를 다른 폴더(destDir, ''=루트) 안으로 복사한다 — 붙여넣기(Ctrl+V, copy 모드) */
  function copyInto(
    srcPath: string,
    destDir: string,
    project: string = currentProject,
    sourceWorkspacePath: string | null = null,
  ): Promise<FileOpResult> {
    return mewFetch('/api/copy-into', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ srcPath, destDir, project, ...(sourceWorkspacePath ? { sourceWorkspacePath } : {}) }),
    }).then(json<FileOpResult>)
  }

  /**
   * 바깥에서 사이드바로 끌어다 놓은 파일을 프로젝트의 destDir(''=루트) 안에 그대로 저장한다.
   * uploadAsset(.mew/temp/assets 링크)과 달리 바이트를 손대지 않는다 — 사용자가 놓은 그 파일이 그 자리에 생겨야 한다.
   */
  function uploadInto(file: File, destDir: string, project: string = currentProject, projectRoot?: string, onProgress?: (percent: number) => void, replaceAsset?: string): Promise<FileOpResult> {
    return uploadProjectFile<FileOpResult>(transport, '/api/upload-into', file, {
      destDir, project, ...(projectRoot ? { projectRoot } : {}), ...(replaceAsset ? { replaceAsset } : {}),
    }, onProgress)
  }

  /** Store or replace an agent conversation attachment in the device-local Mew data directory. */
  function uploadAgentAttachment(file: File, onProgress?: (percent: number) => void, replaceAsset?: string): Promise<{ ok: true; project: string; relPath: string }> {
    return uploadProjectFile<{ ok: true; project: string; relPath: string }>(transport, '/api/agent/attachments', file, {
      ...(replaceAsset ? { replaceAsset } : {}),
    }, onProgress)
  }

  /** Inline URL for a device-local agent attachment. */
  function agentAttachmentUrl(path: string): string {
    return appResourceUrl(`/api/agent/attachments/file?path=${encodeURIComponent(path)}`)
  }

  function downloadUrl(path: string, project: string = currentProject): string {
    return appResourceUrl(`/api/download?path=${encodeURIComponent(path)}&${projectQs(project)}`)
  }

  /** 미디어 파일(이미지·오디오·비디오·PDF)을 인라인으로 스트리밍하는 URL */
  function rawUrl(path: string, project: string = currentProject): string {
    return appResourceUrl(`/api/raw?path=${encodeURIComponent(path)}&${projectQs(project)}`)
  }

  function fetchRules(path: string, project?: string): Promise<DocRules> {
    return mewFetch(`/api/rules?path=${encodeURIComponent(path)}&${projectQs(project)}`).then(json<DocRules>)
  }

  function createNewDocument(relPath: string, title: string, project: string = currentProject): Promise<FileOpResult> {
    return mewFetch('/api/new-document', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ relPath, title, project }),
    }).then(json<FileOpResult>)
  }

  /** 외부 링크 미리보기 — 서버가 대신 fetch해서 제목·설명을 뽑아준다 (뷰어 모드에선 403) */
  /** 표 열 너비 — 본문 md에 담을 수 없어 프로젝트의 .mew/table-layout.json에 따로 저장된다 */
  function fetchTableLayout(path: string, project: string = currentProject): Promise<TableWidths> {
    return mewFetch(`/api/table-layout?path=${encodeURIComponent(path)}&${projectQs(project)}`)
      .then(json<{ tables: TableWidths }>)
      .then((r) => r.tables)
  }

  function saveTableLayout(path: string, tables: TableWidths, project: string = currentProject): Promise<void> {
    return mewFetch('/api/table-layout', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, tables, project }),
    })
      .then(json<{ ok: true }>)
      .then(() => undefined)
  }

  /** 멘션 자동완성용 계정 이메일 목록 — 로그인 사용자 전용 */
  function fetchMembers(): Promise<string[]> {
    return mewFetch('/api/members')
      .then(json<{ members: string[] }>)
      .then((r) => r.members)
  }

  function fetchMemberProfiles(): Promise<MemberProfile[]> {
    return mewFetch('/api/member-profiles')
      .then(json<{ members: MemberProfile[] }>)
      .then((r) => r.members)
  }

  function fetchComments(path: string, project: string = currentProject): Promise<CommentThread[]> {
    return mewFetch(`/api/comments?path=${encodeURIComponent(path)}&${projectQs(project)}`)
      .then(json<{ threads: CommentThread[] }>)
      .then((r) => r.threads)
  }

  /** threadId가 있으면 그 스레드에 답글, 없으면 anchor로 새 스레드를 만든다 */
  function postComment(
    path: string,
    body: { threadId?: string; anchor?: import('@mew/editor').CommentAnchor; text: string },
    project: string = currentProject,
  ): Promise<CommentThread> {
    return mewFetch('/api/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, project, ...body }),
    })
      .then(json<{ ok: true; thread: CommentThread }>)
      .then((r) => r.thread)
  }

  function updateComment(
    path: string,
    threadId: string,
    commentId: string,
    text: string,
    project: string = currentProject,
  ): Promise<CommentThread> {
    return mewFetch('/api/comments', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, project, threadId, commentId, text }),
    })
      .then(json<{ ok: true; thread: CommentThread }>)
      .then((r) => r.thread)
  }

  /** 마지막 댓글을 지우면 스레드도 사라진다 — 그때 thread는 null */
  function deleteComment(
    path: string,
    threadId: string,
    commentId: string,
    project: string = currentProject,
  ): Promise<CommentThread | null> {
    const qs = `path=${encodeURIComponent(path)}&threadId=${encodeURIComponent(threadId)}&commentId=${encodeURIComponent(commentId)}&${projectQs(project)}`
    return mewFetch(`/api/comments?${qs}`, { method: 'DELETE' })
      .then(json<{ ok: true; thread: CommentThread | null }>)
      .then((r) => r.thread)
  }

  function fetchLinkPreview(url: string): Promise<{ title: string | null; description: string | null }> {
    return mewFetch(`/api/link-preview?url=${encodeURIComponent(url)}`).then(
      json<{ title: string | null; description: string | null }>,
    )
  }

  async function uploadAsset(file: File, project: string = currentProject, onProgress?: (percent: number) => void, documentPath?: string): Promise<{ url: string; name: string; mimetype: string }> {
    // 큰 사진은 여기서 한 번 줄여 올린다 — 서버는 받은 바이트를 그대로 보관하므로 줄일 수 있는
    // 유일한 자리다. 대상이 아니거나 실패하면 원본이 그대로 넘어온다(compressImage는 던지지 않는다).
    const { project: assetProject, path, href, name, mimetype } = await uploadProjectFile<{ project?: string; path: string; href?: string; name: string; mimetype: string }>(
      transport, '/api/upload', await compressImage(file), { project, ...(documentPath && !isExternalTabPath(documentPath) ? { documentPath } : {}) }, onProgress,
    )
    return { url: href ?? scopedUrl(`/api/asset?path=${encodeURIComponent(path)}&${projectQs(assetProject ?? project)}`), name, mimetype }
  }

  function fetchTmuxSessions(): Promise<TmuxSession[]> {
    // 명령어 버튼이 띄운 세션(mewcmd-*)은 터미널 탭 목록에서 감춘다 — 팝업으로만 본다
    return mewFetch('/api/tmux/sessions')
      .then(json<TmuxSession[]>)
      .then((sessions) => sessions.filter((s) => !isHiddenTmuxSession(s.name)))
  }

  function fetchSystemStats(signal?: AbortSignal, options?: { processes?: boolean }): Promise<SystemStats> {
    const query = options?.processes === false ? '?processes=0' : ''
    return mewFetch(`/api/system-stats${query}`, { signal }).then(json<SystemStats>)
  }

  function fetchSchedules(): Promise<SchedulesResponse> {
    return mewFetch('/api/schedules').then(json<SchedulesResponse>)
  }

  function saveSchedules(jobs: AgentJob[]): Promise<SchedulesResponse> {
    return mewFetch('/api/schedules', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobs }),
    }).then(json<SchedulesResponse>)
  }

  /** 예약을 기다리지 않고 지금 한 번 돌린다 — 크론이 도는 것과 같은 세션·같은 명령이다 */
  function runSchedule(id: string): Promise<{ ok: true; session: string }> {
    return mewFetch('/api/schedules/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    }).then(json<{ ok: true; session: string }>)
  }

  function fetchScheduleOutput(id: string): Promise<{ output: string }> {
    return mewFetch(`/api/schedules/${encodeURIComponent(id)}/output`, { cache: 'no-store' }).then(json<{ output: string }>)
  }

  // 프로젝트 탭마다 자기 메뉴를 띄우므로(활성 프로젝트 것만 보는 게 아니다) 프로젝트를 명시적으로 받는다
  function fetchCmdButtons(project: string, path = '', workspacePath?: string): Promise<{ buttons: CmdButtonState[] }> {
    const workspace = workspacePath === undefined ? '' : `&workspacePath=${encodeURIComponent(workspacePath)}`
    return mewFetch(`/api/cmd-buttons?${projectQs(project)}&path=${encodeURIComponent(path)}${workspace}`).then(json<{ buttons: CmdButtonState[] }>)
  }

  function cmdButtonResultQuery(project: string, name: string, path = '', workspacePath?: string, run?: string): string {
    const workspace = workspacePath === undefined ? '' : `&workspacePath=${encodeURIComponent(workspacePath)}`
    return `${projectQs(project)}&name=${encodeURIComponent(name)}&path=${encodeURIComponent(path)}${workspace}${run ? `&run=${encodeURIComponent(run)}` : ''}`
  }

  function fetchCmdButtonResult(project: string, name: string, path = '', workspacePath?: string, run?: string): Promise<CommandButtonRunResult> {
    return mewFetch(`/api/cmd-buttons/result?${cmdButtonResultQuery(project, name, path, workspacePath, run)}`, { cache: 'no-store' }).then(json<CommandButtonRunResult>)
  }

  function cmdButtonArchiveUrl(project: string, name: string, path = '', workspacePath?: string, run?: string): string {
    return appResourceUrl(`/api/cmd-buttons/archive?${cmdButtonResultQuery(project, name, path, workspacePath, run)}`)
  }

  function stopCmdButton(project: string, name: string, path = '', workspacePath?: string): Promise<{ ok: true }> {
    return mewFetch(`/api/cmd-buttons/stop?${cmdButtonResultQuery(project, name, path, workspacePath)}`, { method: 'POST' }).then(json<{ ok: true }>)
  }

  function runCmdButton(project: string, name: string, path = '', workspacePath?: string): Promise<{ ok: true; session: string }> {
    return mewFetch('/api/cmd-buttons/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, project, path, workspacePath }),
    }).then(json<{ ok: true; session: string }>)
  }

  /** 목록 전체를 통째로 저장한다 — 추가·수정·삭제 모두 이 한 경로를 쓴다 (term-buttons와 같은 방식) */
  function saveCmdButtons(project: string, buttons: CmdButton[], path = '', workspacePath?: string): Promise<{ buttons: CmdButtonState[] }> {
    return mewFetch('/api/cmd-buttons', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project, buttons, path, workspacePath }),
    }).then(json<{ buttons: CmdButtonState[] }>)
  }

  function projectActionsQuery(project: string, path = '', workspacePath?: string): string {
    const workspace = workspacePath === undefined ? '' : `&workspacePath=${encodeURIComponent(workspacePath)}`
    return `${projectQs(project)}&path=${encodeURIComponent(path)}${workspace}`
  }

  function fetchProjectActions(project: string, path = '', workspacePath?: string): Promise<ProjectActionsState> {
    return mewFetch(`/api/project-actions?${projectActionsQuery(project, path, workspacePath)}`).then(json<ProjectActionsState>)
  }

  function fetchAvailableProjectArtifacts(project: string, path = '', workspacePath?: string): Promise<{ artifacts: ProjectActionArtifact[] }> {
    return mewFetch(`/api/project-actions/available-artifacts?${projectActionsQuery(project, path, workspacePath)}`).then(json<{ artifacts: ProjectActionArtifact[] }>)
  }

  function availableProjectArtifactUrl(project: string, artifactPath: string, path = '', workspacePath?: string): string {
    return appResourceUrl(`/api/project-actions/available-artifact?${projectActionsQuery(project, path, workspacePath)}&artifactPath=${encodeURIComponent(artifactPath)}`)
  }

  function saveProjectActions(project: string, actions: ProjectAction[], path = '', workspacePath?: string): Promise<ProjectActionsState> {
    return mewFetch('/api/project-actions', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project, actions, path, workspacePath }),
    }).then(json<ProjectActionsState>)
  }

  function discoverProjectActions(project: string, path = '', workspacePath?: string): Promise<ProjectActionsState> {
    return mewFetch('/api/project-actions/discover', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project, path, workspacePath }),
    }).then(json<ProjectActionsState>)
  }

  function runProjectAction(project: string, id: string, path = '', workspacePath?: string): Promise<{ run: ProjectActionRun }> {
    return mewFetch('/api/project-actions/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project, id, path, workspacePath }),
    }).then(json<{ run: ProjectActionRun }>)
  }

  function projectActionArtifactUrl(project: string, runId: string, artifactPath: string, path = '', workspacePath?: string): string {
    return appResourceUrl(`/api/project-actions/artifacts?${projectActionsQuery(project, path, workspacePath)}&runId=${encodeURIComponent(runId)}&artifactPath=${encodeURIComponent(artifactPath)}`)
  }

  function projectActionArchiveUrl(project: string, runId: string, path = '', workspacePath?: string): string {
    return appResourceUrl(`/api/project-actions/archive?${projectActionsQuery(project, path, workspacePath)}&runId=${encodeURIComponent(runId)}`)
  }

  function fetchProjectPipelines(project: string, path = '', workspacePath?: string): Promise<ProjectPipelinesState> {
    return mewFetch(`/api/project-pipelines?${projectActionsQuery(project, path, workspacePath)}`).then(json<ProjectPipelinesState>)
  }

  function saveProjectPipelines(project: string, pipelines: ProjectPipeline[], path = '', workspacePath?: string): Promise<ProjectPipelinesState> {
    return mewFetch('/api/project-pipelines', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project, path, workspacePath, pipelines }),
    }).then(json<ProjectPipelinesState>)
  }

  function discoverProjectPipelines(project: string, path = '', workspacePath?: string): Promise<ProjectPipelinesState> {
    return mewFetch('/api/project-pipelines/discover', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project, path, workspacePath }),
    }).then(json<ProjectPipelinesState>)
  }

  function runProjectPipeline(project: string, id: string, path = '', workspacePath?: string, expectedRevision?: string): Promise<{ run: ProjectPipelineRun }> {
    return mewFetch('/api/project-pipelines/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project, path, workspacePath, id, expectedRevision }),
    }).then(json<{ run: ProjectPipelineRun }>)
  }

  function fetchReleaseProviders(project: string, path = '', workspacePath?: string): Promise<ReleaseProvidersState> {
    return mewFetch(`/api/release-providers?${projectActionsQuery(project, path, workspacePath)}`).then(json<ReleaseProvidersState>)
  }

  function saveReleaseConnection(project: string, input: SaveReleaseConnection, path = '', workspacePath?: string): Promise<ReleaseProvidersState> {
    return mewFetch('/api/release-providers/connection', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...input, project, path, workspacePath }),
    }).then(json<ReleaseProvidersState>)
  }

  function removeReleaseConnection(project: string, id: string, path = '', workspacePath?: string): Promise<ReleaseProvidersState> {
    return mewFetch(`/api/release-providers/connection/${encodeURIComponent(id)}?${projectActionsQuery(project, path, workspacePath)}`, { method: 'DELETE' }).then(json<ReleaseProvidersState>)
  }

  function refreshReleaseProvider(project: string, runId: string, path = '', workspacePath?: string): Promise<ReleaseProviderRun> {
    return mewFetch('/api/release-providers/refresh', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project, path, workspacePath, runId }),
    }).then(json<ReleaseProviderRun>)
  }

  function fetchTermButtons(): Promise<{ buttons: TermButton[] }> {
    return mewFetch('/api/term-buttons').then(json<{ buttons: TermButton[] }>)
  }

  /** 목록 전체를 통째로 저장한다 — 추가·수정·삭제 모두 이 한 경로를 쓴다 */
  function saveTermButtons(buttons: TermButton[]): Promise<{ buttons: TermButton[] }> {
    return mewFetch('/api/term-buttons', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ buttons }),
    }).then(json<{ buttons: TermButton[] }>)
  }

  function fetchIgnoreList(): Promise<IgnoreListState> {
    return mewFetch('/api/ignore').then(json<IgnoreListState>)
  }

  function fetchNotificationConfig(): Promise<NotificationConfigResponse> {
    return mewFetch('/api/notifications/config').then(json<NotificationConfigResponse>)
  }

  function saveNotificationSettings(patch: Partial<NotificationDeliverySettings>): Promise<{ settings: NotificationDeliverySettings }> {
    return mewFetch('/api/notifications/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }).then(json<{ settings: NotificationDeliverySettings }>)
  }

  function fetchNotificationInbox(): Promise<{ items: ServerNotificationItem[] }> {
    return mewFetch('/api/notifications/inbox').then(json<{ items: ServerNotificationItem[] }>)
  }

  function dismissNotificationInboxItem(id: string): Promise<{ ok: true; removed: boolean }> {
    return mewFetch(`/api/notifications/inbox/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(json<{ ok: true; removed: boolean }>)
  }

  function clearNotificationInbox(): Promise<{ ok: true; cleared: number }> {
    return mewFetch('/api/notifications/inbox', { method: 'DELETE' }).then(json<{ ok: true; cleared: number }>)
  }

  function subscribeWebPush(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    label?: string,
  ): Promise<{ subscription: PushSubscriptionSummary }> {
    return mewFetch('/api/notifications/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription, ...(label ? { label } : {}) }),
    }).then(json<{ subscription: PushSubscriptionSummary }>)
  }

  function unsubscribeWebPush(input: { id?: string; endpoint?: string }): Promise<{ ok: true; removed: boolean }> {
    return mewFetch('/api/notifications/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }).then(json<{ ok: true; removed: boolean }>)
  }

  function deleteWebPushSubscription(id: string): Promise<{ ok: true; removed: boolean }> {
    return mewFetch(`/api/notifications/push/subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(json<{ ok: true; removed: boolean }>)
  }

  function sendTestWebPush(id?: string): Promise<PushTestResult> {
    return mewFetch('/api/notifications/push/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(id ? { id } : {}),
    }).then(json<PushTestResult>)
  }

  function sendTestHostDesktopNotification(): Promise<HostDesktopTestResult> {
    return mewFetch('/api/notifications/desktop/test', { method: 'POST' }).then(json<HostDesktopTestResult>)
  }

  function createNotificationWebhook(input: WebhookInput): Promise<{ webhook: WebhookSummary }> {
    return mewFetch('/api/notifications/webhooks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }).then(json<{ webhook: WebhookSummary }>)
  }

  function updateNotificationWebhook(id: string, input: WebhookInput): Promise<{ webhook: WebhookSummary }> {
    return mewFetch(`/api/notifications/webhooks/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }).then(json<{ webhook: WebhookSummary }>)
  }

  function deleteNotificationWebhook(id: string): Promise<{ ok: true; removed: boolean }> {
    return mewFetch(`/api/notifications/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(json<{ ok: true; removed: boolean }>)
  }

  function testNotificationWebhook(id: string): Promise<WebhookTestResult> {
    return mewFetch(`/api/notifications/webhooks/${encodeURIComponent(id)}/test`, { method: 'POST' }).then(json<WebhookTestResult>)
  }

  /** 목록 전체를 통째로 저장한다 — 저장 즉시 모든 세션의 트리가 다시 그려진다 */
  function saveIgnoreList(names: string[]): Promise<IgnoreListState> {
    return mewFetch('/api/ignore', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ names }),
    }).then(json<IgnoreListState>)
  }

  function createTmuxSession(name: string): Promise<{ ok: true; name: string }> {
    return mewFetch('/api/tmux/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }).then(json<{ ok: true; name: string }>)
  }

  function killTmuxSession(name: string): Promise<{ ok: true }> {
    return mewFetch(`/api/tmux/sessions/${encodeURIComponent(name)}`, { method: 'DELETE' }).then(json<{ ok: true }>)
  }

  function renameTmuxSession(name: string, newName: string): Promise<{ ok: true; name: string }> {
    return mewFetch(`/api/tmux/sessions/${encodeURIComponent(name)}/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newName }),
    }).then(json<{ ok: true; name: string }>)
  }

  // ---- /db 데이터베이스 뷰 ----
  // 모든 요청은 활성 프로젝트로 스코프된다(프로젝트 격리). 변경은 서버에서 requireAuthenticated.

  const DB_BASE = '/api/db'
  const DB_VIEW_CACHE_MAX = 64
  const dbViewCache = new Map<string, DbView>()
  const inFlightDbViews = new Map<string, Promise<DbView>>()
  const knownNonPageDbs = new Set<string>()

  const dbScopeKey = (project: string, id: string) => `${project}\0${id}`
  const dbCacheKey = (project: string, id: string, allRows = false) => `${project}\0${id}\0${allRows ? '1' : '0'}`

  function rememberDbView(project: string, view: DbView, allRows = false): DbView {
    const scopeKey = dbScopeKey(project, view.id)
    if (Array.isArray(view.columns) && view.columns.length > 0) {
      if (view.columns[0]?.type === 'page') knownNonPageDbs.delete(scopeKey)
      else knownNonPageDbs.add(scopeKey)
    }
    const key = dbCacheKey(project, view.id, allRows)
    if (dbViewCache.has(key)) dbViewCache.delete(key)
    else if (dbViewCache.size >= DB_VIEW_CACHE_MAX) {
      const oldest = dbViewCache.keys().next().value
      if (oldest !== undefined) dbViewCache.delete(oldest)
    }
    dbViewCache.set(key, view)
    return view
  }

  function forgetDbView(project: string, id: string): void {
    knownNonPageDbs.delete(dbScopeKey(project, id))
    dbViewCache.delete(dbCacheKey(project, id, false))
    dbViewCache.delete(dbCacheKey(project, id, true))
  }

  function invalidateCachedDbViews(project: string, id: string): void {
    dbViewCache.delete(dbCacheKey(project, id, false))
    dbViewCache.delete(dbCacheKey(project, id, true))
  }

  function patchCachedDbViews(project: string, id: string, patch: (view: DbView) => DbView): void {
    for (const allRows of [false, true]) {
      const key = dbCacheKey(project, id, allRows)
      const current = dbViewCache.get(key)
      if (current) dbViewCache.set(key, patch(current))
    }
  }

  function applyDbEventToCachedView(view: DbView, event: DbEvent): DbView {
    switch (event.type) {
      case 'row.insert':
        return view.rows.some(r => r.id === event.row.id) ? view : { ...view, rows: [...view.rows, event.row] }
      case 'row.update':
        return {
          ...view,
          rows: view.rows.map(r => r.id === event.rowId ? { ...r, cells: { ...r.cells, [event.columnId]: event.value } } : r),
        }
      case 'row.delete':
        return { ...view, rows: view.rows.filter(r => r.id !== event.rowId) }
      case 'row.order':
        return { ...view, rows: orderRows(view.rows, event.rowIds) }
      case 'schema': {
        const valid = new Set(event.columns.map(c => c.id))
        return {
          ...view,
          columns: event.columns,
          rows: view.rows.map(r => {
            const cells: Record<string, unknown> = {}
            for (const c of event.columns) cells[c.id] = c.id in r.cells ? r.cells[c.id] : null
            for (const key of Object.keys(r.cells)) if (!valid.has(key)) delete cells[key]
            return { ...r, cells }
          }),
        }
      }
      case 'title':
        return { ...view, title: event.title }
    }
  }

  async function dbJson<T>(response: Response): Promise<T> {
    const value = await json<T>(response)
    collectDatabasePageMutations(value)
    return value
  }

  function dbList(project: string = currentProject): Promise<DbSummary[]> {
    return mewFetch(`${DB_BASE}?${projectQs(project)}`).then(dbJson<DbSummary[]>)
  }

  function dbCreate(title: string, project: string = currentProject, ownerPath?: string, table?: DatabaseTableData): Promise<DbView> {
    return mewFetch(DB_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, project, ownerPath, table }),
    }).then(dbJson<DbView>).then(view => rememberDbView(project, view, false))
  }

  function dbAttachExternal(schema: string, table: string, title?: string, project: string = currentProject): Promise<DbView> {
    return mewFetch(`${DB_BASE}/attach`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schema, table, title, project }),
    }).then(dbJson<DbView>).then(view => rememberDbView(project, view, false))
  }

  function dbGetView(id: string, project: string = currentProject, options?: { allRows?: boolean }): Promise<DbView> {
    const allRows = Boolean(options?.allRows)
    const key = dbCacheKey(project, id, allRows)
    const existing = inFlightDbViews.get(key)
    if (existing) return existing
    const query = new URLSearchParams({ project })
    if (allRows) query.set('allRows', 'true')
    const request = mewFetch(`${DB_BASE}/${encodeURIComponent(id)}?${query}`)
      .then(dbJson<DbView>)
      .then(view => rememberDbView(project, view, allRows))
      .finally(() => {
        if (inFlightDbViews.get(key) === request) inFlightDbViews.delete(key)
      })
    inFlightDbViews.set(key, request)
    return request
  }

  function dbPeekView(id: string, project: string = currentProject, options?: { allRows?: boolean }): DbView | null {
    const allRows = Boolean(options?.allRows)
    return dbViewCache.get(dbCacheKey(project, id, allRows))
      ?? (!allRows ? dbViewCache.get(dbCacheKey(project, id, true)) : undefined)
      ?? null
  }

  function dbRemove(id: string, project: string = currentProject): Promise<void> {
    return mewFetch(`${DB_BASE}/${encodeURIComponent(id)}?${projectQs(project)}`, { method: 'DELETE' })
      .then(dbJson<{ ok: true }>)
      .then(() => { forgetDbView(project, id) })
  }

  function dbEmptyTrash(project: string = currentProject): Promise<{ deleted: number }> {
    return mewFetch(`${DB_BASE}/trash?${projectQs(project)}`, { method: 'DELETE' })
      .then(dbJson<{ ok: true; deleted: number }>)
      .then(({ deleted }) => {
        for (const key of dbViewCache.keys()) {
          if (key.startsWith(`${project}\0`)) dbViewCache.delete(key)
        }
        return { deleted }
      })
  }

  function dbRename(id: string, title: string, project: string = currentProject): Promise<void> {
    return mewFetch(`${DB_BASE}/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, project }),
    })
      .then(dbJson<DbSummary>)
      .then(summary => {
        patchCachedDbViews(project, id, v => ({ ...v, title: summary.title }))
      })
  }

  function dbInsertRow(id: string, project: string = currentProject, cells?: Record<string, unknown>): Promise<DbRow> {
    return mewFetch(`${DB_BASE}/${encodeURIComponent(id)}/rows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cells ? { project, cells } : { project }),
    })
      .then(dbJson<DbRow>)
      .then(row => {
        patchCachedDbViews(project, id, v => applyDbEventToCachedView(v, { type: 'row.insert', row }))
        return row
      })
  }

  function dbUpdateCell(id: string, rowId: string, columnId: string, value: unknown, project: string = currentProject): Promise<unknown> {
    return mewFetch(`${DB_BASE}/${encodeURIComponent(id)}/rows/${encodeURIComponent(rowId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ columnId, value, project }),
    })
      .then(dbJson<{ value: unknown }>)
      .then((r) => {
        patchCachedDbViews(project, id, v => applyDbEventToCachedView(v, { type: 'row.update', rowId, columnId, value: r.value }))
        return r.value
      })
  }

  function dbDeleteRow(id: string, rowId: string, project: string = currentProject): Promise<{ pageBody?: string }> {
    return mewFetch(`${DB_BASE}/${encodeURIComponent(id)}/rows/${encodeURIComponent(rowId)}?${projectQs(project)}`, {
      method: 'DELETE',
    })
      .then(dbJson<{ ok: true; pageBody?: string }>)
      .then(({ pageBody }) => {
        patchCachedDbViews(project, id, v => applyDbEventToCachedView(v, { type: 'row.delete', rowId }))
        return pageBody === undefined ? {} : { pageBody }
      })
  }

  function dbRestoreRow(id: string, row: { id: string; cells: Record<string, unknown> }, beforeRowId: string | null, pageBody: string | undefined, project: string = currentProject): Promise<DbRow> {
    return mewFetch(`${DB_BASE}/${encodeURIComponent(id)}/rows/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project, row, beforeRowId, ...(pageBody === undefined ? {} : { pageBody }) }),
    }).then(dbJson<DbRow>).then(saved => { invalidateCachedDbViews(project, id); return saved })
  }

  function dbRestoreColumn(id: string, column: DbColumn, values: Record<string, unknown>, beforeColumnId: string | null, project: string = currentProject): Promise<DbColumn[]> {
    return mewFetch(`${DB_BASE}/${encodeURIComponent(id)}/columns/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project, column, values, beforeColumnId }),
    }).then(dbJson<DbColumn[]>).then(columns => { invalidateCachedDbViews(project, id); return columns })
  }

  function dbMoveRow(id: string, rowId: string, beforeRowId: string | null, project: string = currentProject): Promise<string[]> {
    return mewFetch(`${DB_BASE}/${encodeURIComponent(id)}/rows/${encodeURIComponent(rowId)}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ beforeRowId, project }),
    })
      .then(dbJson<{ rowIds: string[] }>)
      .then(({ rowIds }) => {
        patchCachedDbViews(project, id, v => applyDbEventToCachedView(v, { type: 'row.order', rowIds }))
        return rowIds
      })
  }

  function dbAddColumn(id: string, name: string, type: DbColumnType, project: string = currentProject): Promise<DbColumn> {
    return mewFetch(`${DB_BASE}/${encodeURIComponent(id)}/columns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, type, project }),
    })
      .then(dbJson<DbColumn>)
      .then(col => {
        patchCachedDbViews(project, id, v =>
          v.columns.some(c => c.id === col.id)
            ? v
            : { ...v, columns: [...v.columns, col], rows: v.rows.map(r => ({ ...r, cells: { ...r.cells, [col.id]: null } })) },
        )
        return col
      })
  }

  function dbRenameColumn(id: string, columnId: string, name: string, project: string = currentProject): Promise<DbColumn> {
    return mewFetch(`${DB_BASE}/${encodeURIComponent(id)}/columns/${encodeURIComponent(columnId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, project }),
    })
      .then(dbJson<DbColumn>)
      .then(col => {
        patchCachedDbViews(project, id, v => ({ ...v, columns: v.columns.map(c => c.id === columnId ? col : c) }))
        return col
      })
  }

  function dbUpdateColumn(id: string, columnId: string, change: { type?: DbColumnType; options?: string[] }, project: string = currentProject): Promise<DbColumn> {
    if (change.type !== undefined) forgetDbView(project, id)
    return mewFetch(`${DB_BASE}/${encodeURIComponent(id)}/columns/${encodeURIComponent(columnId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...change, project }),
    })
      .then(dbJson<DbColumn>)
      .then(col => {
        if (change.type === undefined) {
          patchCachedDbViews(project, id, v => ({ ...v, columns: v.columns.map(c => c.id === columnId ? col : c) }))
        }
        return col
      })
  }

  function dbDeleteColumn(id: string, columnId: string, project: string = currentProject): Promise<void> {
    return mewFetch(`${DB_BASE}/${encodeURIComponent(id)}/columns/${encodeURIComponent(columnId)}?${projectQs(project)}`, {
      method: 'DELETE',
    })
      .then(dbJson<{ ok: true }>)
      .then(() => {
        patchCachedDbViews(project, id, v => ({ ...v, columns: v.columns.filter(c => c.id !== columnId) }))
      })
  }

  function dbMoveColumn(id: string, columnId: string, beforeColumnId: string | null, project: string = currentProject): Promise<DbColumn[]> {
    return mewFetch(`${DB_BASE}/${encodeURIComponent(id)}/columns/${encodeURIComponent(columnId)}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ beforeColumnId, project }),
    })
      .then(dbJson<DbColumn[]>)
      .then(columns => {
        patchCachedDbViews(project, id, v => applyDbEventToCachedView(v, { type: 'schema', columns }))
        return columns
      })
  }

  const ALWAYS_WRAP_DB_METHODS = new Set<keyof EditorDbApi>(['create', 'attachExternal', 'remove', 'emptyTrash', 'changeColumnType'])

  function createDbApi(project?: string, ownerPath?: string): EditorDbApi {
    const api: EditorDbApi = {
      list: () => dbList(project),
      create: (title, table) => dbCreate(title, project, ownerPath, table),
      attachExternal: (schema, table, title) => dbAttachExternal(schema, table, title, project),
      getView: (id, options) => dbGetView(id, project, options),
      peekView: (id, options) => dbPeekView(id, project, options),
      remove: id => dbRemove(id, project),
      emptyTrash: () => dbEmptyTrash(project),
      rename: (id, title) => dbRename(id, title, project),
      insertRow: (id, cells) => dbInsertRow(id, project, cells),
      updateCell: (id, rowId, columnId, value) => dbUpdateCell(id, rowId, columnId, value, project),
      previewPageTitle: (path, title) => previewDatabasePageTitle(project ?? currentProject, path, title),
      deleteRow: (id, rowId) => dbDeleteRow(id, rowId, project),
      moveRow: (id, rowId, beforeRowId) => dbMoveRow(id, rowId, beforeRowId, project),
      restoreRow: (id, row, beforeRowId, pageBody) => dbRestoreRow(id, row, beforeRowId, pageBody, project),
      restoreColumn: (id, column, values, beforeColumnId) => dbRestoreColumn(id, column, values, beforeColumnId, project),
      addColumn: (id, name, type) => dbAddColumn(id, name, type, project),
      renameColumn: (id, columnId, name) => dbRenameColumn(id, columnId, name, project),
      changeColumnType: (id, columnId, type) => dbUpdateColumn(id, columnId, { type }, project),
      updateColumnOptions: (id, columnId, options) => dbUpdateColumn(id, columnId, { options }, project),
      editColumnOption: (id, columnId, option, edit) => mewFetch(`/api/db/${id}/columns/${columnId}/option`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project, option, ...edit }),
      }).then(dbJson<DbColumn>),
      deleteColumn: (id, columnId) => dbDeleteColumn(id, columnId, project),
      moveColumn: (id, columnId, beforeColumnId) => dbMoveColumn(id, columnId, beforeColumnId, project),
      subscribe: (id, listener) => subscribeDb(id, (event) => {
        const effProject = project ?? currentProject
        if (event.type === 'schema' && event.columns[0]?.type === 'page') {
          knownNonPageDbs.delete(dbScopeKey(effProject, id))
        }
        patchCachedDbViews(effProject, id, v => applyDbEventToCachedView(v, event))
        listener(event)
      }, project),
    }
    return new Proxy(api, {
      get(target, key: keyof EditorDbApi) {
        const method = target[key]
        if (key === 'subscribe' || key === 'list' || key === 'previewPageTitle' || key === 'peekView' || !method) return method
        return (...args: unknown[]) => {
          const effProject = project ?? currentProject
          const dbId = typeof args[0] === 'string' ? args[0] : ''
          if (dbId && !ALWAYS_WRAP_DB_METHODS.has(key) && knownNonPageDbs.has(dbScopeKey(effProject, dbId))) {
            return Reflect.apply(method, target, args)
          }
          return withDatabasePageMutations(effProject, () => Reflect.apply(method, target, args))
        }
      },
    })
  }

  const dbApi = createDbApi()

  // ---- 패키지 컴포넌트에 주입하는 서버 연동 객체 (모듈 상수 = 렌더 간 identity 안정) ----

  const editorApi: EditorApi = { fetchFile, uploadAsset: (file, onProgress) => uploadAsset(file, currentProject, onProgress), fetchLinkPreview, fetchTableLayout, saveTableLayout, db: dbApi }

  /** Capture a pane's file scope so background callbacks cannot follow another pane's focus. */
  function createEditorApi(project: string, ownerPath?: string, workspace?: { path: string; docsPath?: string } | null): EditorApi {
    const fetchBacklinks: NonNullable<EditorApi['fetchBacklinks']> = (path, signal) =>
      mewFetch(`/api/docs/backlinks?path=${encodeURIComponent(path)}&${projectQs(project)}`, { signal })
        .then(json<import('@mew/editor').DocumentBacklinksData>)
    const fetchPageParent: NonNullable<EditorApi['fetchPageParent']> = async (path, signal) => {
      if (path.startsWith('/')) return undefined
      for (const candidate of pageParentCandidates(path)) {
        const result = await mewFetch(`/api/raw?path=${encodeURIComponent(candidate)}&${projectQs(project)}`, { method: 'HEAD', signal })
        if (result.ok) return candidate
        if (result.status !== 403 && result.status !== 404) return json<never>(result)
      }
    }
    return {
      fetchFileCandidates: signal => fetchFullTree(project, signal).then(flattenFiles),
      searchFileMentions: project === 'docs' && workspace?.docsPath ? async (query, signal) => {
        const docsRoot = workspace.docsPath!.replaceAll('\\', '/').replace(/\/$/, '')
        const root = workspace.path.replaceAll('\\', '/').replace(/\/$/, '')
        const paths = await searchWorkspaceMentionPaths(query, signal)
        // Paths inside Documents already come from its own permission-filtered tree.
        return paths.map(path => relativeLinkPath(`${docsRoot}/_`, `${root}/${path}`)).filter(path => path.startsWith('../'))
      } : undefined,
      fetchBacklinks,
      fetchPageParent,
      async fetchParent(path, rowOwner, signal) {
        // Row synchronization stores a literal path relative to the row file.
        if (rowOwner && /\.md$/i.test(rowOwner) && !rowOwner.startsWith('/') && !path.startsWith('/')) {
          const target = resolveRelativePath(path, rowOwner.split('/').map(encodeURIComponent).join('/'))
          if (!target.startsWith('../') && target !== path) {
            const result = await mewFetch(`/api/raw?path=${encodeURIComponent(target)}&${projectQs(project)}`, { method: 'HEAD', signal })
            if (result.ok) return target
            if (result.status === 403 || result.status === 404) return undefined
            return json<never>(result)
          }
        }
        return (await fetchBacklinks(path, signal)).parents[0]?.path ?? fetchPageParent(path, signal)
      },
      fetchFile: path => fetchFile(path, project),
      resolveImageUrl: (src, path) => editorImageUrl(src, path, project, workspace, appResourceUrl),
      uploadAsset: (file, onProgress) => uploadAsset(file, project, onProgress, ownerPath),
      fetchLinkPreview,
      fetchTableLayout: path => fetchTableLayout(path, project),
      saveTableLayout: (path, tables) => saveTableLayout(path, tables, project),
      frontmatterOptions: {
        fetchColors: field => mewFetch(`/api/frontmatter-options?colors=true&field=${encodeURIComponent(field)}&${projectQs(project)}`)
          .then(json<{ optionColors: Record<string, number> }>).then(result => result.optionColors),
        fetch: field => mewFetch(`/api/frontmatter-options?field=${encodeURIComponent(field)}&${projectQs(project)}`)
          .then(json<{ options: string[] | null }>).then(result => result.options),
        update: (field, change) => mewFetch('/api/frontmatter-options', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project, field, ...change }),
        }).then(json<{ options: string[] }>).then(result => result.options),
      },
      db: createDbApi(project, ownerPath),
    }
  }

  const tmuxApi: TmuxPanelApi = {
    fetchSessions: fetchTmuxSessions,
    createSession: createTmuxSession,
    killSession: killTmuxSession,
    renameSession: renameTmuxSession,
  }

  function fetchUpdatesStatus(refresh = false): Promise<UpdatesStatus> {
    return mewFetch(`/api/updates/status${refresh ? '?refresh=1' : ''}`).then(json<UpdatesStatus>)
  }
  async function runUpdates(ids: string[], processConfirmation?: string): Promise<UpdatesStatus> {
    const response = await mewFetch('/api/updates/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, processConfirmation }),
    })
    if (response.status === 409) {
      const challenge = await response.clone().json().catch(() => null)
      if (challenge?.code === 'runtime_processes_running' && typeof challenge.confirmation === 'string' && challenge.confirmation
        && typeof challenge.error === 'string' && Array.isArray(challenge.processes) && challenge.processes.length
        && challenge.processes.every((row: UpdateProcessConfirmation['processes'][number]) => row && Number.isSafeInteger(row.pid) && row.pid > 0 && typeof row.label === 'string')) {
        throw new UpdateProcessConfirmationError(challenge)
      }
    }
    return json<UpdatesStatus>(response)
  }

  function fetchDocumentGraph(signal?: AbortSignal): Promise<import('../../shared/document-graph').DocumentGraphData> {
    return mewFetch('/api/docs/graph', { signal }).then(json<import('../../shared/document-graph').DocumentGraphData>)
  }

  function mutateDocumentPage(action: 'create' | 'rename' | 'delete' | 'move' | 'copy', path: string, name = '', destination = '', project = 'docs', unique = false): Promise<import('../../shared/document-pages').DocumentPageMutation> {
    return mewFetch(`/api/docs/pages/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, name, destination, project, unique }) }).then(json<import('../../shared/document-pages').DocumentPageMutation>)
  }
  return { ...transport, ...createPublicSharesClient(mewFetch), ...mutations, ...commands, ...harness, ...accountEditorTabs,
    ...projectSetup, ...skillLibrary, ...mcpManagement,
    drawingStorage, subscribeLive, scope, cache, fetchAuthStatus, login, logout, changePassword,
    getProject,
    setProject,
    fetchRootProjectTabs,
    saveRootProjectTabs,
    fetchRootProjectIcons,
    saveRootProjectIcon,
    fetchAgentTabs,
    fetchAgentTabWorkspaces,
    saveAgentTabs,
    fetchWorkspaceUi,
    saveWorkspaceUi,
    fetchAntigravityInstructions: readAntigravityInstructions,
    saveAntigravityInstructions: writeAntigravityInstructions,
    fetchProjects,
    fetchAgentTaskBindings,
    saveAgentTaskBindings,
    fetchAgentModels,
    resolveAgentFileLink,
    resolveAgentCwd,
    fetchAgentCwdSuggestions,
    scheduleAgentPrompt,
    fetchAgentScheduledPrompts,
    fetchAgentTabQueue,
    cancelAgentScheduledPrompt,
    countAgentTabScheduledPrompts,
    cancelAgentTabScheduledPrompts,
    updateAgentScheduledPrompt,
    setProjectIcon,
    setProjectLayout,
    createProject,
    renameProject,
    deleteProject,
    browseDirs,
    fetchFileFavorites,
    setFileFavorite,
    browseExternalEntries,
    createExternalDirectory,
    fetchExternalFile,
    saveExternalFile,
    renameExternalPath,
    deleteExternalPath,
    pasteExternalPath,
    createExternalFolder,
    initializeExternalGit,
    cloneExternalGit,
    fetchGitRepository,
    fetchGitHubAuth,
    disconnectGitHub,
    startGitHubLogin,
    stopGitHubLogin,
    fetchGitAiCommit,
    startGitAiCommit,
    stopGitAiCommit,
    approveGitAiCommit,
    createSubproject,
    initializeGitRepository,
    fetchGitLog,
    fetchGitRepositories,
    fetchGitCommit,
    fetchGitDiff,
    fetchGitWorkingTree,
    fetchGitWorkingTreeDiff,
    commitGitWorkingTree,
    discardGitWorkingTree,
    runGitCommitAction,
    fetchGitBranches,
    runGitBranchAction,
    runGitRemoteAction,
    fetchGitPulls,
    fetchGitPull,
    createGitPull,
    runGitPullAction,
    fetchWorktreePool,
    landWorktreeSlots,
    warmWorktreePool,
    acquireWorktreeSlot,
    fetchWorktreeSlotDiff,
    integrateWorktreeSlot,
    publishWorktreeSlotBranch,
    releaseWorktreeSlot,
    pruneWorktreePool,
    buildWorktreeBrief,
    fetchAgentTeams,
    createAgentTeam,
    updateAgentTeam,
    deleteAgentTeam,
    fetchAgentTeamRuns,
    fetchAgentTeamRun,
    startAgentTeamRun,
    resumeAgentTeamRun,
    cancelAgentTeamRun,
    deleteAgentTeamRun,
    clearAgentTeamSessionRuns,
    externalRawUrl,
    externalDownloadUrl,
    openExternalProject,
    fetchProjectRegistry,
    registerProject,
    renameRegisteredProject,
    fetchConnectedGitRepositories,
    cloneManagedProject,
    addMyProject,
    deleteRegisteredProject,
    fetchWorkspace,
    switchWorkspace,
    openSubproject,
    forgetSavedProject,
    setDocsRoot,
    importDocs,
    exportDocs,
    fetchMewUpdateStatus,
    runMewAction,
    fetchSkills,
    fetchAgentRuntimes,
    startAgentTerminal,
    stopAgentTerminal,
    installAgentRuntime,
    previewAgentRuntimeRemoval,
    uninstallAgentRuntime,
    logoutAgentRuntime,
    fetchAgentRuntimeSetting,
    saveAgentRuntimeSetting,
    deleteAgentRuntimeSetting,
    fetchAgentRuntimeAccount,
    runAgentAuthTerminal,
    cancelAgentAuthTerminal,
    fetchAgentAuthTerminalStatus,
    submitAgentAuthBrowserInput,
    fetchAgentDefault,
    saveAgentDefault,
    fetchTodos,
    createTodo,
    updateTodo,
    deleteTodo,
    isArchivedPath,
    updateProfile,
    fetchTree,
    fetchTreeV1,
    fetchFullTree,
    fetchFile,
    fetchFileAnchorPreview,
    searchFileNames,
    searchWorkspaceMentionPaths,
    searchProject,
    searchProjectStream,
    replaceInProjectFile,
    fetchFileHistory,
    fetchFileAtCommit,
    revertFileToCommit,
    saveFile,
    deleteFile,
    renamePath,
    createFolder,
    lintFile,
    copyFile,
    copyInto,
    uploadInto,
    uploadAgentAttachment,
    agentAttachmentUrl,
    downloadUrl,
    rawUrl,
    fetchRules,
    createNewDocument,
    fetchTableLayout,
    saveTableLayout,
    fetchMembers,
    fetchMemberProfiles,
    fetchComments,
    postComment,
    updateComment,
    deleteComment,
    fetchLinkPreview,
    uploadAsset,
    fetchTmuxSessions,
    fetchSystemStats,
    fetchSchedules,
    fetchScheduleOutput,
    saveSchedules,
    runSchedule,
    fetchCmdButtons,
    fetchCmdButtonResult,
    cmdButtonArchiveUrl,
    stopCmdButton,
    runCmdButton,
    saveCmdButtons,
    fetchProjectActions,
    fetchAvailableProjectArtifacts,
    availableProjectArtifactUrl,
    saveProjectActions,
    discoverProjectActions,
    runProjectAction,
    projectActionArtifactUrl,
    projectActionArchiveUrl,
    fetchProjectPipelines,
    saveProjectPipelines,
    discoverProjectPipelines,
    runProjectPipeline,
    fetchReleaseProviders,
    saveReleaseConnection,
    removeReleaseConnection,
    refreshReleaseProvider,
    fetchTermButtons,
    saveTermButtons,
    fetchIgnoreList,
    saveIgnoreList,
    fetchNotificationConfig,
    saveNotificationSettings,
    fetchNotificationInbox,
    dismissNotificationInboxItem,
    clearNotificationInbox,
    subscribeWebPush,
    unsubscribeWebPush,
    deleteWebPushSubscription,
    sendTestWebPush,
    sendTestHostDesktopNotification,
    createNotificationWebhook,
    updateNotificationWebhook,
    deleteNotificationWebhook,
    testNotificationWebhook,
    createTmuxSession,
    killTmuxSession,
    renameTmuxSession,
    dbApi,
    editorApi,
    createEditorApi,
    tmuxApi,
    fetchUpdatesStatus,
    runUpdates,
    fetchDocumentGraph,
    mutateDocumentPage,
    fetchTaskList,
    patchTaskList,
    registerDatabasePageMutations,
  }
}

export type WorkspaceClient = ReturnType<typeof createApiClient>

/** A client's scope is copied and frozen so later focus changes cannot retarget pending work. */
export function createWorkspaceClient(scope: WorkspaceScope): WorkspaceClient {
  if (!scope.workspacePath || !scope.projectPath) throw new TypeError('A workspace client requires both workspacePath and projectPath')
  return createApiClient(Object.freeze({ workspacePath: scope.workspacePath, projectPath: scope.projectPath }))
}

/** Compatibility adapter for callers outside a project workspace. */
export const workspaceClient = createApiClient()
export const {
  getProject,
  setProject,
  fetchRootProjectTabs,
  saveRootProjectTabs,
  fetchRootProjectIcons,
  saveRootProjectIcon,
  fetchAgentTabs,
  fetchAgentTabWorkspaces,
  saveAgentTabs,
  fetchWorkspaceUi,
  saveWorkspaceUi,
  fetchAntigravityInstructions,
  saveAntigravityInstructions,
  fetchProjects,
  fetchAgentTaskBindings,
  saveAgentTaskBindings,
  fetchAgentModels,
  resolveAgentFileLink,
  resolveAgentCwd,
  fetchAgentCwdSuggestions,
  scheduleAgentPrompt,
  fetchAgentScheduledPrompts,
  fetchAgentTabQueue,
  cancelAgentScheduledPrompt,
  countAgentTabScheduledPrompts,
  cancelAgentTabScheduledPrompts,
  updateAgentScheduledPrompt,
  setProjectIcon,
  setProjectLayout,
  createProject,
  renameProject,
  deleteProject,
  browseDirs,
  fetchFileFavorites,
  setFileFavorite,
  browseExternalEntries,
  createExternalDirectory,
  fetchExternalFile,
  saveExternalFile,
  renameExternalPath,
  deleteExternalPath,
  pasteExternalPath,
  createExternalFolder,
  initializeExternalGit,
  cloneExternalGit,
  fetchGitRepository,
  fetchGitHubAuth,
  disconnectGitHub,
  startGitHubLogin,
  stopGitHubLogin,
  fetchGitAiCommit,
  startGitAiCommit,
  stopGitAiCommit,
  approveGitAiCommit,
  createSubproject,
  initializeGitRepository,
  fetchGitLog,
  fetchGitRepositories,
  fetchGitCommit,
  fetchGitDiff,
  fetchGitWorkingTree,
  fetchGitWorkingTreeDiff,
  commitGitWorkingTree,
  discardGitWorkingTree,
  runGitCommitAction,
  fetchGitBranches,
  runGitBranchAction,
  runGitRemoteAction,
  fetchGitPulls,
  fetchGitPull,
  createGitPull,
  runGitPullAction,
  fetchWorktreePool,
  landWorktreeSlots,
  warmWorktreePool,
  acquireWorktreeSlot,
  fetchWorktreeSlotDiff,
  integrateWorktreeSlot,
  publishWorktreeSlotBranch,
  releaseWorktreeSlot,
  pruneWorktreePool,
  buildWorktreeBrief,
  fetchAgentTeams,
  createAgentTeam,
  updateAgentTeam,
  deleteAgentTeam,
  fetchAgentTeamRuns,
  fetchAgentTeamRun,
  startAgentTeamRun,
  resumeAgentTeamRun,
  cancelAgentTeamRun,
  deleteAgentTeamRun,
  clearAgentTeamSessionRuns,
  externalRawUrl,
  externalDownloadUrl,
  openExternalProject,
  fetchProjectRegistry,
  registerProject,
  renameRegisteredProject,
  fetchConnectedGitRepositories,
  cloneManagedProject,
  addMyProject,
  deleteRegisteredProject,
  fetchWorkspace,
  switchWorkspace,
  openSubproject,
  forgetSavedProject,
  setDocsRoot,
  importDocs,
  exportDocs,
  fetchMewUpdateStatus,
  runMewAction,
  fetchSkills,
  fetchAgentRuntimes,
  startAgentTerminal,
  stopAgentTerminal,
  installAgentRuntime,
  previewAgentRuntimeRemoval,
  uninstallAgentRuntime,
  logoutAgentRuntime,
  fetchAgentRuntimeSetting,
  saveAgentRuntimeSetting,
  deleteAgentRuntimeSetting,
  fetchAgentRuntimeAccount,
  runAgentAuthTerminal,
  cancelAgentAuthTerminal,
  fetchAgentAuthTerminalStatus,
  submitAgentAuthBrowserInput,
  fetchAgentDefault,
  saveAgentDefault,
  fetchTodos,
  createTodo,
  updateTodo,
  deleteTodo,
  isArchivedPath,
  updateProfile,
  fetchTree,
  fetchTreeV1,
  fetchFullTree,
  fetchFile,
  fetchFileAnchorPreview,
  searchFileNames,
  searchProject,
  searchProjectStream,
  replaceInProjectFile,
  fetchFileHistory,
  fetchFileAtCommit,
  revertFileToCommit,
  saveFile,
  deleteFile,
  renamePath,
  createFolder,
  lintFile,
  copyFile,
  copyInto,
  uploadInto,
  uploadAgentAttachment,
  agentAttachmentUrl,
  downloadUrl,
  rawUrl,
  fetchRules,
  createNewDocument,
  fetchTableLayout,
  saveTableLayout,
  fetchMembers,
  fetchMemberProfiles,
  fetchComments,
  postComment,
  updateComment,
  deleteComment,
  fetchLinkPreview,
  uploadAsset,
  fetchTmuxSessions,
  fetchSystemStats,
  fetchSchedules,
  fetchScheduleOutput,
  saveSchedules,
  runSchedule,
  fetchCmdButtons,
  fetchCmdButtonResult,
  cmdButtonArchiveUrl,
  stopCmdButton,
  runCmdButton,
  saveCmdButtons,
  fetchTermButtons,
  saveTermButtons,
  fetchIgnoreList,
  saveIgnoreList,
  fetchNotificationConfig,
  saveNotificationSettings,
  fetchNotificationInbox,
  dismissNotificationInboxItem,
  clearNotificationInbox,
  subscribeWebPush,
  unsubscribeWebPush,
  deleteWebPushSubscription,
  sendTestWebPush,
  sendTestHostDesktopNotification,
  createNotificationWebhook,
  updateNotificationWebhook,
  deleteNotificationWebhook,
  testNotificationWebhook,
  createTmuxSession,
  killTmuxSession,
  renameTmuxSession,
  dbApi,
  editorApi,
  createEditorApi,
  tmuxApi,
  fetchUpdatesStatus,
  runUpdates,
  fetchDocumentGraph,
  mutateDocumentPage,
  fetchTaskList,
  patchTaskList,
  registerDatabasePageMutations,
} = workspaceClient
