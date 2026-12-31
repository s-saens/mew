import type { YrsDocument, YrsPresence } from './yrs.ts'

export interface EditorOpenLinkOptions {
  newTab?: boolean
}

export type EditorOpenLink = (path: string, options?: EditorOpenLinkOptions) => void

export interface EditorDrawingOptions {
  initialImage?: { src: string; name: string }
  onClose: () => void
  onSave: (file: File, overwrite?: () => Promise<void>) => Promise<void>
}

export interface TreeDatabase {
  id: string
  title: string
  kind?: 'managed' | 'external'
}

/** 문서 트리 노드 — 호스트 앱이 서버에서 받아 Editor·FileTree 등에 넘긴다 */
export interface TreeNode {
  editable?: boolean
  rowPage?: { path: string; title: string; databaseId?: string; rowId?: string }
  /** Databases owned by this document (Documents tree only). */
  databases?: TreeDatabase[]
  name: string
  path: string
  type: 'file' | 'dir'
  children?: TreeNode[]
  /** 프로젝트 루트 바로 아래에서 발견한 `.mew`를 가진 하위 프로젝트 폴더 */
  project?: boolean
  icon?: string | null
  /** 폴더 자체가 Git 저장소 루트인지 */
  git?: boolean
  guestAccess?: { view: boolean; edit: boolean }
  publicShare?: 'view'
}

/** 호스트 앱의 useCollab이 넘기는 협업 세션 — 있으면 Y.XmlFragment가 본문의 진실 원천이 된다 */
export interface EditorCollab {
  ydoc: YrsDocument
  awareness: YrsPresence
  /** 첫 sync 응답 전에는 방이 "비어 있는지" 신뢰할 수 없다 — 시딩은 이 값이 true가 된 뒤에만 */
  synced: boolean
  /** 초기 시딩 검사가 끝났음을 협업 계층에 알린다 — 빈 파일에서 동시 접속 대기를 즉시 해제한다 */
  markSeeded?: () => void
}

// ── /db 데이터베이스 뷰 (노션 유사) ──────────────────────────────────────────
// 서버 databaseService/hub와 형태를 맞춘다 — 에디터는 fetch 경로·프로젝트·소켓 URL을 모른다.

export type { DatabaseTableData } from '../../../shared/database-table.ts'
import type { DatabaseTableData } from '../../../shared/database-table.ts'

export type DbColumnType = 'text' | 'number' | 'checkbox' | 'date' | 'select' | 'multi_select' | 'page'

export interface DbColumn {
  id: string
  name: string
  type: DbColumnType
  options?: string[]
  optionColors?: Record<string, number>
  primary?: boolean
}

export interface DbRow {
  id: string
  pos: number
  cells: Record<string, unknown> // columnId → value
  pagePath?: string
}

export interface DbView {
  id: string
  title: string
  kind: 'managed' | 'external'
  editable: boolean
  columns: DbColumn[]
  rows: DbRow[]
}

export interface DbSummary {
  id: string
  title: string
  kind: 'managed' | 'external'
  editable: boolean
  references?: { project: string; path: string; line: number }[]
  trashedAt?: string | null
}

/** 실시간 이벤트 — 서버 hub의 DbEvent와 동일 구조 */
export type DbEvent =
  | { type: 'row.insert'; row: DbRow }
  | { type: 'row.update'; rowId: string; columnId: string; value: unknown }
  | { type: 'row.delete'; rowId: string }
  | { type: 'row.order'; rowIds: string[] }
  | { type: 'schema'; columns: DbColumn[] }
  | { type: 'title'; title: string }

/** 데이터베이스 뷰가 쓰는 서버 연동 — 프로젝트 스코프는 호스트가 붙인다 */
export interface EditorDbApi {
  list: () => Promise<DbSummary[]>
  create: (title: string, table?: DatabaseTableData) => Promise<DbView>
  attachExternal: (schema: string, table: string, title?: string) => Promise<DbView>
  getView: (id: string, options?: { allRows?: boolean }) => Promise<DbView>
  /** Synchronous warm cache peek for instant stale-while-revalidate mounts. */
  peekView?: (id: string, options?: { allRows?: boolean }) => DbView | null
  remove: (id: string) => Promise<void>
  emptyTrash?: () => Promise<{ deleted: number }>
  rename: (id: string, title: string) => Promise<void>
  insertRow: (id: string, cells?: Record<string, unknown>) => Promise<DbRow>
  updateCell: (id: string, rowId: string, columnId: string, value: unknown) => Promise<unknown>
  /** Preview a linked page title without changing its path; settle only this draft after saving. */
  previewPageTitle?: (path: string, title: string) => (confirmedTitle?: string) => void
  /** Page databases return the removed page body so undo can restore it. */
  deleteRow: (id: string, rowId: string) => Promise<void | { pageBody?: string }>
  /** Undo support: re-create a deleted row with its id, cells, place and page body. */
  restoreRow?: (id: string, row: { id: string; cells: Record<string, unknown> }, beforeRowId: string | null, pageBody?: string) => Promise<DbRow>
  /** Undo support: put a non-primary column's definition, values and place back, re-creating it if deleted. */
  restoreColumn?: (id: string, column: DbColumn, values: Record<string, unknown>, beforeColumnId: string | null) => Promise<DbColumn[]>
  /** Move a row before another (null = to the end); hosts without it hide row handles. */
  moveRow?: (id: string, rowId: string, beforeRowId: string | null) => Promise<string[]>
  addColumn: (id: string, name: string, type: DbColumnType) => Promise<DbColumn>
  renameColumn: (id: string, columnId: string, name: string) => Promise<DbColumn>
  changeColumnType: (id: string, columnId: string, type: DbColumnType) => Promise<DbColumn>
  updateColumnOptions: (id: string, columnId: string, options: string[]) => Promise<DbColumn>
  editColumnOption?: (id: string, columnId: string, option: string, edit: { name?: string; hue?: number; remove?: boolean }) => Promise<DbColumn>
  deleteColumn: (id: string, columnId: string) => Promise<void>
  /** Move a column before another (null = to the end); hosts without it keep column order fixed. */
  moveColumn?: (id: string, columnId: string, beforeColumnId: string | null) => Promise<DbColumn[]>
  /** 실시간 구독 — 반환된 함수를 호출하면 구독 해제 */
  subscribe: (id: string, onEvent: (event: DbEvent | { type: 'invalidate' }) => void) => () => void
}

/** 호스트 앱이 주입하는 서버 연동 — 에디터는 fetch 경로·인증을 모른다 */
/** 문서 안 표의 등장 순서대로의 열 너비(px). null = 그 표는 저장된 너비 없음 */
export type TableWidths = (number[] | null)[]

export interface FrontmatterOptionsApi {
  fetch: (field: string) => Promise<string[] | null>
  fetchColors?: (field: string) => Promise<Record<string, number>>
  update: (field: string, change: { add: string[]; remove: string[]; seed: string[]; optionColors?: Record<string, number> }) => Promise<string[]>
}

export interface DocumentBacklinksData {
  documents: { path: string; title: string }[]
  parents: { path: string; title: string }[]
  skipped: number
}

export interface EditorApi {
  resolveImageUrl?: (src: string, documentPath: string) => string
  fetchFileCandidates?: (signal?: AbortSignal) => Promise<string[]>
  /** Extra matches outside the document tree, relative to the same root as fetchFileCandidates. */
  searchFileMentions?: (query: string, signal: AbortSignal) => Promise<string[]>
  fetchParent?: (path: string, rowOwner: string | undefined, signal: AbortSignal) => Promise<string | undefined>
  fetchBacklinks?: (path: string, signal?: AbortSignal) => Promise<DocumentBacklinksData>
  /** Representative of the page folder containing `path`, found from the disk hierarchy. */
  fetchPageParent?: (path: string, signal?: AbortSignal) => Promise<string | undefined>
  fetchFile: (path: string) => Promise<{ path: string; content: string; editable: boolean }>
  uploadAsset: (file: File, onProgress?: (percent: number) => void) => Promise<{ url: string; name: string; mimetype: string }>
  fetchLinkPreview: (url: string) => Promise<{ title: string | null; description: string | null }>
  /** 표 열 너비 — md가 담지 못하는 레이아웃이라 호스트가 본문 밖(.mew/)에 저장한다 */
  fetchTableLayout?: (path: string) => Promise<TableWidths>
  saveTableLayout?: (path: string, tables: TableWidths) => Promise<void>
  frontmatterOptions?: FrontmatterOptionsApi
  db: EditorDbApi
}
