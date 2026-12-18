import { uiText } from '@mew/ui/i18n-core'
// /db 뷰의 서버 연동·실시간 상태를 캡슐화한 훅 — TipTap 노드뷰(DatabaseView)와
// 독립 패널(DatabasePanel, 전체 DB 팝업용)이 같은 로직을 공유하도록 분리했다.
// 렌더는 DatabaseTable이, 순수 상태 계산은 databaseState.ts가 담당한다.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DbColumn, DbColumnType, DbRow, DbView, EditorDbApi } from '../types'
import { applyDbEvent, setCell } from './databaseState'
import { moveId } from '../../../../shared/database-row-order.ts'
import { createDatabaseHistory } from './databaseHistory'

// 컬럼 타입 라벨/글리프 — 헤더·열 추가 메뉴에서 공유한다
export const TYPE_LABELS: Record<DbColumnType, string> = {
  get text() { return uiText("텍스트") },
  get number() { return uiText("숫자") },
  get checkbox() { return uiText("체크박스") },
  get date() { return uiText("날짜") },
  get select() { return uiText("단일선택") },
  get multi_select() { return uiText("다중선택") },
  get page() { return uiText("페이지") },
}
export const ADD_TYPES: DbColumnType[] = ['text', 'number', 'checkbox', 'date', 'select', 'multi_select']

type PageTitleDraft = { value: string; baseline: string; finish: (confirmedTitle?: string) => void }

function withPagePaths(view: DbView, confirmed: DbView): DbView {
  const rows = new Map(confirmed.rows.map(row => [row.id, row]))
  return { ...view, rows: view.rows.map(row => rows.has(row.id) ? { ...row, pagePath: rows.get(row.id)!.pagePath } : row) }
}

export interface DatabaseController {
  view: DbView | null
  loading: boolean
  error: string | null
  changingColumn: string | null
  /** 참조(readonly)·external이 아니고 서버가 편집을 허용할 때만 true */
  editable: boolean
  /** 제목 입력 중간 상태(커밋 없이 로컬만) */
  setTitleDraft: (title: string) => void
  renameTitle: (title: string) => void
  addRow: () => void
  createRow?: (cells?: Record<string, unknown>) => Promise<DbRow | undefined>
  deleteRow: (rowId: string) => void
  /** Present only when the host can persist row order. */
  moveRow?: (rowId: string, beforeRowId: string | null) => void
  commitCell: (rowId: string, columnId: string, value: unknown) => void
  localCell: (rowId: string, columnId: string, value: unknown) => void
  /** Live page-title preview without re-rendering the entire table on every keystroke. */
  previewCellTitle?: (rowId: string, columnId: string, value: string) => void
  addColumn: (type: DbColumnType, name?: string) => Promise<DbColumn | undefined>
  renameColumn: (columnId: string, name: string) => void
  deleteColumn: (columnId: string) => void
  /** Present only when the host can persist column order. */
  moveColumn?: (columnId: string, beforeColumnId: string | null) => void
  changeColumnType: (columnId: string, type: DbColumnType) => void
  updateColumnOptions: (columnId: string, options: string[]) => Promise<boolean>
  editColumnOption: (columnId: string, option: string, edit: { name?: string; hue?: number; remove?: boolean }) => Promise<boolean>
  /** Revert or replay this view's own edits, newest first. */
  undo: () => void
  redo: () => void
}

type ColumnSnapshot = { column: DbColumn; values: Record<string, unknown>; before: string | null }

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const pageBodyOf = (result: void | { pageBody?: string }) => result ? result.pageBody : undefined

export function useDatabaseView(api: EditorDbApi | null, dbId: string | null, readonly = false): DatabaseController {
  const initialCached = dbId && api?.peekView ? api.peekView(dbId) : null
  const [view, setView] = useState<DbView | null>(initialCached)
  const [loading, setLoading] = useState(!initialCached && Boolean(dbId && api))
  const [error, setError] = useState<string | null>(null)
  const [changingColumn, setChangingColumn] = useState<string | null>(null)
  const viewRef = useRef(view)
  const scope = useMemo(() => ({ api, dbId }), [api, dbId])
  const scopeRef = useRef(scope)
  const pageTitleDrafts = useRef(new Map<string, PageTitleDraft>())
  const pagePathReadSequence = useRef(0)

  useLayoutEffect(() => { viewRef.current = view; scopeRef.current = scope }, [view, scope])
  // One history per database; inverses call the API directly so undoing never records new steps.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a different database starts a new history
  const history = useMemo(() => createDatabaseHistory(), [scope])
  /** Server value of each cell before its first uncommitted local edit. */
  const cellBaselines = useRef(new Map<string, unknown>())

  useEffect(() => {
    const drafts = pageTitleDrafts.current = new Map<string, PageTitleDraft>()
    return () => { for (const draft of drafts.values()) draft.finish(draft.baseline) }
  }, [api, dbId])

  const retainPageTitleDrafts = useCallback((next: DbView): DbView => {
    const primary = next.columns[0]
    if (primary?.type !== 'page' || pageTitleDrafts.current.size === 0) return next
    for (const [rowId, draft] of pageTitleDrafts.current) next = setCell(next, rowId, primary.id, draft.value)
    return next
  }, [])

  const rowPlace = useCallback((rowId: string) => {
    const rows = viewRef.current?.rows ?? [], index = rows.findIndex(row => row.id === rowId)
    return index < 0 ? null : { cells: rows[index].cells, before: rows[index + 1]?.id ?? null }
  }, [])

  /** Full definition, every row's value and place — read fresh so rows past the default page are kept. */
  const snapshotColumn = useCallback(async (columnId: string): Promise<ColumnSnapshot | null> => {
    if (!api?.restoreColumn || !dbId) return null
    try {
      const full = await api.getView(dbId, { allRows: true })
      const index = full.columns.findIndex(column => column.id === columnId)
      if (index < 1) return null
      return { column: full.columns[index], values: Object.fromEntries(full.rows.map(row => [row.id, row.cells[columnId] ?? null])), before: full.columns[index + 1]?.id ?? null }
    } catch { return null }
  }, [api, dbId])
  const restoreSnapshot = useCallback((snapshot: ColumnSnapshot) => api!.restoreColumn!(dbId!, snapshot.column, snapshot.values, snapshot.before), [api, dbId])

  const replay = useCallback((direction: 'undo' | 'redo') => {
    if (!api || !dbId) return
    void history[direction]().then(async changed => {
      if (!changed || scopeRef.current !== scope) return
      const next = await api.getView(dbId)
      if (scopeRef.current === scope) { setView(retainPageTitleDrafts(next)); setError(null) }
    }).catch(async e => {
      if (scopeRef.current !== scope) return
      setError(e instanceof Error ? e.message : (direction === 'undo' ? uiText('실행 취소 실패') : uiText('다시 실행 실패')))
      try { const next = await api.getView(dbId); if (scopeRef.current === scope) setView(retainPageTitleDrafts(next)) } catch { /* Keep the error visible. */ }
    })
  }, [api, dbId, history, scope, retainPageTitleDrafts])
  const undo = useCallback(() => replay('undo'), [replay])
  const redo = useCallback(() => replay('redo'), [replay])

  // 최초 로드 (캐시 히트 시 즉시 렌더 후 백그라운드 재검증)
  useEffect(() => {
    if (!dbId || !api) {
      setLoading(false)
      return
    }
    let cancelled = false
    const sequence = ++pagePathReadSequence.current
    const cached = api.peekView?.(dbId) ?? null
    if (cached) {
      setView(prev => prev?.id === dbId ? prev : cached)
      setLoading(false)
    } else {
      setLoading(true)
    }
    api
      .getView(dbId)
      .then((v) => {
        if (!cancelled && sequence === pagePathReadSequence.current) {
          setView(retainPageTitleDrafts(v))
          setError(null)
        }
      })
      .catch((e) => {
        if (!cancelled && sequence === pagePathReadSequence.current) setError(e instanceof Error ? e.message : uiText("데이터베이스를 불러오지 못했습니다"))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [dbId, api, retainPageTitleDrafts])

  // 실시간 구독 — 서버 방송을 리듀서로 접어 넣는다(자기 에코 포함)
  useEffect(() => {
    if (!dbId || !api) return
    let cancelled = false
    const unsubscribe = api.subscribe(dbId, (event) => {
      if (event.type !== 'invalidate') setView((prev) => (prev ? retainPageTitleDrafts(applyDbEvent(prev, event)) : prev))
      const primary = viewRef.current?.columns[0]
      const reload = event.type === 'invalidate' || event.type === 'schema'
      if (reload || event.type === 'row.update' && primary?.type === 'page' && event.columnId === primary.id) {
        const sequence = ++pagePathReadSequence.current
        void api.getView(dbId).then(next => {
          if (cancelled || sequence !== pagePathReadSequence.current) return
          setView(prev => reload || !prev ? retainPageTitleDrafts(next) : withPagePaths(prev, next))
          if (event.type === 'invalidate') setError(null)
        }).catch(e => {
          if (cancelled || sequence !== pagePathReadSequence.current) return
          if (event.type === 'invalidate') setView(null)
          setError(e instanceof Error ? e.message : uiText("데이터베이스를 불러오지 못했습니다"))
        })
      }
    })
    return () => { cancelled = true; unsubscribe() }
  }, [dbId, api, retainPageTitleDrafts])

  // 참조(readonly)거나 external이면 편집 UI를 전부 감춘다 — 원본은 다른 노드/패널에서 편집한다
  const editable = (view?.editable ?? false) && !readonly

  const commitCell = useCallback(
    async (rowId: string, columnId: string, value: unknown) => {
      if (!api || !dbId) return
      const primary = viewRef.current?.columns[0]
      const pageTitle = primary?.type === 'page' && primary.id === columnId
      const draft = pageTitle ? pageTitleDrafts.current.get(rowId) : undefined
      const key = `${rowId}\0${columnId}`
      const before = cellBaselines.current.has(key) ? cellBaselines.current.get(key) : viewRef.current?.rows.find(row => row.id === rowId)?.cells[columnId]
      cellBaselines.current.delete(key)
      try {
        const saved = await api.updateCell(dbId, rowId, columnId, value)
        if (!sameValue(before, saved)) history.record({ undo: () => api.updateCell(dbId, rowId, columnId, before ?? null), redo: () => api.updateCell(dbId, rowId, columnId, saved) })
        if (scopeRef.current !== scope) return
        const currentDraft = pageTitleDrafts.current.get(rowId)
        const newer = pageTitle && currentDraft !== draft && currentDraft !== undefined
        if (pageTitle) {
          draft?.finish(String(saved ?? ''))
          if (currentDraft === draft) pageTitleDrafts.current.delete(rowId)
          else if (currentDraft) currentDraft.baseline = String(saved ?? '')
        }
        setView(prev => prev && !newer ? setCell(prev, rowId, columnId, saved) : prev)
        setError(null)
        if (pageTitle) {
          const sequence = ++pagePathReadSequence.current
          try {
            const confirmed = await api.getView(dbId)
            if (scopeRef.current === scope && sequence === pagePathReadSequence.current) setView(prev => prev ? withPagePaths(prev, confirmed) : prev)
          } catch (e) {
            if (scopeRef.current === scope && sequence === pagePathReadSequence.current) setError(e instanceof Error ? e.message : uiText("데이터베이스를 불러오지 못했습니다"))
          }
        }
      } catch (e) {
        if (scopeRef.current !== scope) return
        setError(e instanceof Error ? e.message : uiText("저장 실패"))
        const sequence = ++pagePathReadSequence.current
        let confirmed: DbView | undefined
        try { confirmed = await api.getView(dbId) } catch { /* Keep the editable draft when reloading also fails. */ }
        if (scopeRef.current !== scope) return
        if (pageTitle) {
          const confirmedTitle = confirmed?.rows.find(row => row.id === rowId)?.cells[columnId] ?? draft?.baseline
          draft?.finish(confirmedTitle === undefined ? undefined : String(confirmedTitle))
          if (pageTitleDrafts.current.get(rowId) === draft) {
            pageTitleDrafts.current.delete(rowId)
            if (confirmedTitle !== undefined) setView(prev => prev ? setCell(prev, rowId, columnId, confirmedTitle) : prev)
          }
          if (confirmed && sequence === pagePathReadSequence.current) setView(prev => prev ? withPagePaths(prev, confirmed) : prev)
        } else if (confirmed && sequence === pagePathReadSequence.current) setView(retainPageTitleDrafts(confirmed))
      }
    },
    [api, dbId, scope, retainPageTitleDrafts, history],
  )

  const previewCellTitle = useCallback((rowId: string, columnId: string, value: string) => {
    const current = viewRef.current, row = current?.rows.find(item => item.id === rowId)
    if (current?.kind === 'managed' && current.columns[0]?.type === 'page' && current.columns[0].id === columnId && row?.pagePath) {
      const previous = pageTitleDrafts.current.get(rowId)
      pageTitleDrafts.current.set(rowId, {
        value,
        baseline: previous?.baseline ?? String(row.cells[columnId] ?? ''),
        finish: api?.previewPageTitle?.(row.pagePath, value) ?? (() => {}),
      })
    }
  }, [api])

  const localCell = useCallback((rowId: string, columnId: string, value: unknown) => {
    const key = `${rowId}\0${columnId}`
    if (!cellBaselines.current.has(key)) cellBaselines.current.set(key, viewRef.current?.rows.find(row => row.id === rowId)?.cells[columnId])
    previewCellTitle(rowId, columnId, String(value ?? ''))
    setView((prev) => (prev ? setCell(prev, rowId, columnId, value) : prev))
  }, [previewCellTitle])

  const setTitleDraft = useCallback((title: string) => {
    setView((prev) => (prev ? { ...prev, title } : prev))
  }, [])

  const renameTitle = useCallback(
    async (title: string) => {
      if (!api || !dbId) return
      const trimmed = title.trim() || uiText("제목 없음")
      const previous = viewRef.current?.title
      setView((prev) => (prev && prev.title !== trimmed ? { ...prev, title: trimmed } : prev))
      try {
        await api.rename(dbId, trimmed)
        if (previous !== undefined && previous !== trimmed) history.record({ undo: () => api.rename(dbId, previous), redo: () => api.rename(dbId, trimmed) })
      } catch (e) {
        setError(e instanceof Error ? e.message : uiText("제목 변경 실패"))
      }
    },
    [api, dbId, history],
  )

  const createRow = useCallback(async (cells: Record<string, unknown> = {}) => {
    if (!api || !dbId) return
    try {
      const entries = Object.entries(cells)
      let row = entries.length > 0 ? await api.insertRow(dbId, cells) : await api.insertRow(dbId)
      setView(prev => prev ? applyDbEvent(prev, { type: 'row.insert', row }) : prev)
      // Fallback for mock/legacy APIs that ignore the optional cells argument on insertRow.
      for (const [columnId, value] of entries) {
        const current = row.cells[columnId]
        const matches = current === value || (Array.isArray(current) && Array.isArray(value)
          && current.length === value.length && current.every((item, i) => item === value[i]))
        if (!matches) {
          const saved = await api.updateCell(dbId, row.id, columnId, value)
          row = { ...row, cells: { ...row.cells, [columnId]: saved } }
          setView(prev => prev ? setCell(prev, row.id, columnId, saved) : prev)
        }
      }
      setError(null)
      if (api.restoreRow) {
        const created = row
        let removed = { cells: created.cells, before: null as string | null, body: undefined as string | undefined }
        history.record({
          undo: async () => {
            const place = rowPlace(created.id) ?? { cells: created.cells, before: null }
            removed = { ...place, body: pageBodyOf(await api.deleteRow(dbId, created.id)) }
          },
          redo: () => api.restoreRow!(dbId, { id: created.id, cells: removed.cells }, removed.before, removed.body),
        })
      }
      return row
    } catch (e) { setError(e instanceof Error ? e.message : uiText("행 추가 실패")) }
  }, [api, dbId, history, rowPlace])
  const addRow = useCallback(() => { void createRow() }, [createRow])

  const deleteRow = useCallback(
    async (rowId: string) => {
      if (!api || !dbId) return
      const place = rowPlace(rowId)
      try {
        let body = pageBodyOf(await api.deleteRow(dbId, rowId))
        setView((prev) => (prev ? applyDbEvent(prev, { type: 'row.delete', rowId }) : prev))
        if (api.restoreRow && place) history.record({
          undo: () => api.restoreRow!(dbId, { id: rowId, cells: place.cells }, place.before, body),
          redo: async () => { body = pageBodyOf(await api.deleteRow(dbId, rowId)) },
        })
      } catch (e) {
        setError(e instanceof Error ? e.message : uiText("행 삭제 실패"))
      }
    },
    [api, dbId, history, rowPlace],
  )

  const moveRow = useCallback(async (rowId: string, beforeRowId: string | null) => {
    if (!api?.moveRow || !dbId) return
    const rowIds = viewRef.current?.rows.map(row => row.id) ?? []
    setView(prev => prev ? applyDbEvent(prev, { type: 'row.order', rowIds: moveId(rowIds, rowId, beforeRowId) }) : prev)
    try {
      const saved = await api.moveRow(dbId, rowId, beforeRowId)
      setView(prev => prev ? applyDbEvent(prev, { type: 'row.order', rowIds: saved }) : prev)
      setError(null)
      const previousBefore = rowIds[rowIds.indexOf(rowId) + 1] ?? null
      if (previousBefore !== beforeRowId) history.record({ undo: () => api.moveRow!(dbId, rowId, previousBefore), redo: () => api.moveRow!(dbId, rowId, beforeRowId) })
    } catch (e) {
      setError(e instanceof Error ? e.message : uiText('행 순서 변경 실패'))
      setView(prev => prev ? applyDbEvent(prev, { type: 'row.order', rowIds }) : prev)
    }
  }, [api, dbId, history])

  const addColumn = useCallback(
    async (type: DbColumnType, requestedName?: string) => {
      if (!api || !dbId) return
      try {
        const baseName = requestedName ?? TYPE_LABELS[type]
        const names = new Set(viewRef.current?.columns.map(column => column.name))
        let name = baseName, suffix = 2
        while (names.has(name)) name = `${baseName} ${suffix++}`
        const col = await api.addColumn(dbId, name, type)
        // 서버가 addColumn 응답 전에 schema 이벤트를 방송하고 자기 자신도 그 에코를 받으므로,
        // 이미 반영됐으면 건너뛴다 — id로 중복 확인(row.insert와 동일한 에코 조정, 열 중복 방지).
        setView((prev) => {
          if (!prev) return prev
          if (prev.columns.some((c) => c.id === col.id)) return prev
          return {
            ...prev,
            columns: [...prev.columns, col],
            rows: prev.rows.map((r) => ({ ...r, cells: { ...r.cells, [col.id]: null } })),
          }
        })
        setError(null)
        if (api.restoreColumn) {
          let removed: ColumnSnapshot | null = null
          history.record({
            undo: async () => { removed = await snapshotColumn(col.id); await api.deleteColumn(dbId, col.id) },
            redo: async () => { if (removed) await restoreSnapshot(removed) },
          })
        }
        return col
      } catch (e) {
        setError(e instanceof Error ? e.message : uiText("열 추가 실패"))
      }
    },
    [api, dbId, history, snapshotColumn, restoreSnapshot],
  )

  const renameColumn = useCallback(
    async (columnId: string, name: string) => {
      if (!api || !dbId) return
      const trimmed = name.trim()
      if (!trimmed) return
      const previous = viewRef.current?.columns.find(column => column.id === columnId)?.name
      setView((prev) =>
        prev ? { ...prev, columns: prev.columns.map((c) => (c.id === columnId ? { ...c, name: trimmed } : c)) } : prev,
      )
      try {
        await api.renameColumn(dbId, columnId, trimmed)
        if (previous !== undefined && previous !== trimmed) history.record({ undo: () => api.renameColumn(dbId, columnId, previous), redo: () => api.renameColumn(dbId, columnId, trimmed) })
      } catch (e) {
        setError(e instanceof Error ? e.message : uiText("열 이름 변경 실패"))
      }
    },
    [api, dbId, history],
  )

  const deleteColumn = useCallback(
    async (columnId: string) => {
      if (!api || !dbId) return
      try {
        const snapshot = await snapshotColumn(columnId)
        await api.deleteColumn(dbId, columnId)
        setView((prev) => (prev ? { ...prev, columns: prev.columns.filter((c) => c.id !== columnId) } : prev))
        if (snapshot) history.record({ undo: () => restoreSnapshot(snapshot), redo: () => api.deleteColumn(dbId, columnId) })
      } catch (e) {
        setError(e instanceof Error ? e.message : uiText("열 삭제 실패"))
      }
    },
    [api, dbId, history, snapshotColumn, restoreSnapshot],
  )

  const moveColumn = useCallback(async (columnId: string, beforeColumnId: string | null) => {
    if (!api?.moveColumn || !dbId) return
    const previous = viewRef.current?.columns ?? []
    const byId = new Map(previous.map(column => [column.id, column]))
    setView(prev => prev ? { ...prev, columns: moveId(previous.map(column => column.id), columnId, beforeColumnId).map(id => byId.get(id)!) } : prev)
    try {
      const columns = await api.moveColumn(dbId, columnId, beforeColumnId)
      setView(prev => prev ? { ...prev, columns } : prev)
      setError(null)
      const previousBefore = previous[previous.findIndex(column => column.id === columnId) + 1]?.id ?? null
      if (previousBefore !== beforeColumnId) history.record({ undo: () => api.moveColumn!(dbId, columnId, previousBefore), redo: () => api.moveColumn!(dbId, columnId, beforeColumnId) })
    } catch (e) {
      setError(e instanceof Error ? e.message : uiText('열 순서 변경 실패'))
      setView(prev => prev ? { ...prev, columns: previous } : prev)
    }
  }, [api, dbId, history])

  const changeColumnType = useCallback(async (columnId: string, type: DbColumnType) => {
    if (!api || !dbId) return
    setChangingColumn(columnId)
    try {
      const current = viewRef.current?.columns, previous = current?.find(column => column.id === columnId)?.type
      // The primary column converts losslessly between text and page; other columns restore their values.
      const snapshot = current?.[0]?.id === columnId ? null : await snapshotColumn(columnId)
      await api.changeColumnType(dbId, columnId, type)
      setView(await api.getView(dbId))
      setError(null)
      if (snapshot) history.record({ undo: () => restoreSnapshot(snapshot), redo: () => api.changeColumnType(dbId, columnId, type) })
      else if (previous && previous !== type) history.record({ undo: () => api.changeColumnType(dbId, columnId, previous), redo: () => api.changeColumnType(dbId, columnId, type) })
    } catch (e) {
      setError(e instanceof Error ? e.message : uiText("열 타입 변경 실패"))
    } finally { setChangingColumn(null) }
  }, [api, dbId, history, snapshotColumn, restoreSnapshot])

  const updateColumnOptions = useCallback(async (columnId: string, options: string[]) => {
    if (!api || !dbId) return false
    try {
      const snapshot = await snapshotColumn(columnId)
      const column = await api.updateColumnOptions(dbId, columnId, options)
      setView(prev => prev ? { ...prev, columns: prev.columns.map(c => c.id === columnId ? column : c) } : prev)
      setError(null)
      if (snapshot) history.record({ undo: () => restoreSnapshot(snapshot), redo: () => api.updateColumnOptions(dbId, columnId, options) })
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : uiText("선택 항목 저장 실패"))
      return false
    }
  }, [api, dbId, history, snapshotColumn, restoreSnapshot])

  const editColumnOption = useCallback(async (columnId: string, option: string, edit: { name?: string; hue?: number; remove?: boolean }) => {
    if (!api?.editColumnOption || !dbId) return false
    try {
      const snapshot = await snapshotColumn(columnId)
      await api.editColumnOption(dbId, columnId, option, edit)
      setView(await api.getView(dbId))
      setError(null)
      if (snapshot) history.record({ undo: () => restoreSnapshot(snapshot), redo: () => api.editColumnOption!(dbId, columnId, option, edit) })
      return true
    } catch (e) { setError(e instanceof Error ? e.message : uiText('선택 항목 저장 실패')); return false }
  }, [api, dbId, history, snapshotColumn, restoreSnapshot])

  return {
    view,
    loading,
    error,
    changingColumn,
    editable,
    setTitleDraft,
    renameTitle,
    addRow,
    createRow,
    deleteRow,
    moveRow: api?.moveRow ? moveRow : undefined,
    commitCell,
    localCell,
    previewCellTitle,
    addColumn,
    renameColumn,
    deleteColumn,
    moveColumn: api?.moveColumn ? moveColumn : undefined,
    undo,
    redo,
    changeColumnType,
    updateColumnOptions,
    editColumnOption,
  }
}
