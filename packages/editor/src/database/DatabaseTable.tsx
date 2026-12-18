import { ActionMenu, ActionMenuItem, ActionMenuSeparator, canAutoFocusInput, MenuReorderHandle, useDragReorder, type DragItemProps } from '@mew/ui'
import { Table2Columns, TableRows } from 'iconoir-react'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
// /db 표의 프레젠테이션 — 서버 연동은 useDatabaseView(controller)가 넘겨주고, 여기선 렌더만 한다.
// TipTap을 모르므로 노드뷰(DatabaseView)와 독립 팝업(DatabasePanel)이 그대로 재사용한다.
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type InputHTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import type { EditorOpenLink, DbColumn, DbColumnType, DbRow } from '../types'
import { FrontmatterSelect } from '../editor/FrontmatterSelect'
import { Check } from '../editor/FrontmatterFieldMenu'
import { ADD_TYPES, TYPE_LABELS, type DatabaseController } from './useDatabaseView'
import { sortDatabaseRows, type DbSort } from './databaseSort'
import { DatabaseLayoutIcon } from './DatabaseLayoutIcon'
import { navigateDatabaseTable } from './databaseNavigation'
import { useDatabaseRowDelete } from './useDatabaseRowDelete'
import { activateDatabaseUndo, markDatabaseInput, releaseDatabaseUndo } from './databaseUndoKeys'

type MenuAnchor = { x: number; y: number; trigger: HTMLElement }
type SurfaceMenu = MenuAnchor & { cell?: { rowId: string; columnId: string } }
type ColumnMenuSource = 'context' | 'type-icon'
type ColumnMenu = MenuAnchor & { source: ColumnMenuSource; columnId: string }

const DatabaseTitleInput = memo(function DatabaseTitleInput({
  title,
  placeholder,
  ariaLabel,
  onRename,
}: {
  title: string
  placeholder: string
  ariaLabel: string
  onRename: (next: string) => void
}) {
  const [draft, setDraft] = useState(title)
  const [prevTitle, setPrevTitle] = useState(title)
  if (prevTitle !== title) {
    setPrevTitle(title)
    setDraft(title)
  }
  return (
    <input
      aria-label={ariaLabel}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => { if (e.target.value !== title) onRename(e.target.value) }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur()
      }}
      placeholder={placeholder}
      className="min-w-0 flex-1 rounded bg-transparent px-1 py-0.5 text-[17px] font-semibold leading-6 text-ink outline-none hover:bg-surface focus:bg-surface"
    />
  )
})

const DatabaseTableRow = memo(function DatabaseTableRow({
  row,
  columns,
  editable,
  primaryColumn,
  locale,
  onOpenPage,
  onLocalCell,
  onCommitCell,
  onUpdateColumnOptions,
  onEditColumnOption,
  rowRef,
  draggedColumn,
}: {
  rowRef?: (element: HTMLElement | null) => void
  draggedColumn?: string
  row: DbRow
  columns: DbColumn[]
  editable: boolean
  primaryColumn: string | undefined
  locale: string
  onOpenPage?: EditorOpenLink
  onLocalCell: (rowId: string, columnId: string, value: unknown) => void
  onCommitCell: (rowId: string, columnId: string, value: unknown) => void
  onUpdateColumnOptions: (columnId: string, options: string[]) => Promise<boolean>
  onEditColumnOption: (columnId: string, option: string, edit: { name?: string; hue?: number; remove?: boolean }) => Promise<boolean>
}) {
  return (
    <tr ref={rowRef} data-db-row-id={row.id} className="border-b border-edge-strong last:border-b-0 hover:bg-surface">
      {columns.map((col) => (
        <td key={col.id} data-db-cell data-db-column-id={col.id} data-tab-drag-placeholder={col.id === draggedColumn ? '' : undefined} tabIndex={-1} className="border-r border-edge-strong p-0.5 align-middle last:border-r-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
          <DatabaseCell
            col={col}
            row={row}
            editable={editable}
            primary={col.id === primaryColumn}
            locale={locale}
            onOpenPage={onOpenPage}
            onOptions={options => onUpdateColumnOptions(col.id, options)}
            onEditOption={(option, edit) => onEditColumnOption(col.id, option, edit)}
            onLocal={(value) => onLocalCell(row.id, col.id, value)}
            onCommit={(value) => onCommitCell(row.id, col.id, value)}
          />
        </td>
      ))}
    </tr>
  )
})

export function DatabaseTable({ ctrl, onOpenPage, toolbar, content, wide = false, visibleRows, onAddRow, onConvertToTable }: { ctrl: DatabaseController; onOpenPage?: EditorOpenLink; toolbar?: ReactNode; content?: ReactNode; wide?: boolean; visibleRows?: DbRow[]; onAddRow?: () => void; onConvertToTable?: () => void }) {
  const locale = useUiLocale()
  const { view, loading, error, editable } = ctrl
  const [addMenu, setAddMenu] = useState<MenuAnchor | null>(null)
  const [columnMenu, setColumnMenu] = useState<ColumnMenu | null>(null)
  const [surfaceMenu, setSurfaceMenu] = useState<SurfaceMenu | null>(null)
  const rowDelete = useDatabaseRowDelete(ctrl)
  const { ref: undoSurface, activate: activateUndo } = useUndoTarget(ctrl)
  const [sort, setSort] = useState<(DbSort & { databaseId: string }) | null>(null)
  const navigationColumn = useRef(0)
  const viewId = view?.id ?? ''
  const activeSort = sort?.databaseId === viewId ? sort : null
  const sortColumn = view?.columns.find(column => column.id === activeSort?.columnId)
  const rows = useMemo(() => sortDatabaseRows(visibleRows ?? view?.rows ?? [], sortColumn, activeSort, locale), [visibleRows, view?.rows, sortColumn, activeSort, locale])
  const menuColumn = view?.columns.find(col => col.id === columnMenu?.columnId)
  const columnDrag = useColumnReorder(view?.columns ?? [], editable && !ctrl.changingColumn && view?.kind === 'managed' ? ctrl.moveColumn : undefined)
  const primaryColumn = view?.kind === 'managed' ? view.columns[0]?.id : undefined
  const menuCell = surfaceMenu?.cell
  const cellEditable = editable && !ctrl.changingColumn
  const { surface: reorderSurface, rows: tableRows, rowRef: reorderRowRef, track: trackReorder, leave: leaveReorder, handle: reorderHandle } = useRowReorder(rows, primaryColumn, cellEditable && !activeSort && !content ? ctrl.moveRow : undefined)
  const showCellActions = cellEditable && menuCell && rows.some(row => row.id === menuCell.rowId)
    && view?.columns.some(column => column.id === menuCell.columnId)
  const handleSortColumn = useCallback((columnId: string) => {
    setSort(prev => {
      const current = prev?.databaseId === viewId ? prev : null
      if (current?.columnId !== columnId) return { databaseId: viewId, columnId, direction: 'ascending' }
      return current.direction === 'ascending' ? { ...current, direction: 'descending' } : null
    })
  }, [viewId])
  const handleColumnMenu = useCallback((columnId: string, trigger: HTMLElement, source: ColumnMenuSource, position?: { x: number; y: number }) => {
    const rect = trigger.getBoundingClientRect()
    setSurfaceMenu(null); setAddMenu(null)
    setColumnMenu({ source, columnId, x: position?.x ?? rect.left, y: position?.y ?? rect.bottom + 4, trigger })
  }, [])
  const openSurfaceMenu = (event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>, point?: { x: number; y: number }) => {
    const target = event.target as Element
    if (event.defaultPrevented || !event.currentTarget.contains(target)) return
    const td = target.closest<HTMLElement>('td[data-db-column-id]')
    const rowId = td?.closest('tr')?.dataset.dbRowId
    const columnId = td?.dataset.dbColumnId
    const cell = cellEditable && rowId && columnId ? { rowId, columnId } : undefined
    if (!cell && !onConvertToTable) return
    event.preventDefault()
    event.stopPropagation()
    const trigger = target.closest<HTMLElement>('input, button, [tabindex]') ?? event.currentTarget
    const rect = trigger.getBoundingClientRect()
    setColumnMenu(null)
    setAddMenu(null)
    setSurfaceMenu({ x: point?.x ?? rect.left, y: point?.y ?? rect.bottom, trigger, cell })
  }
  const typeChoices: DbColumnType[] = menuColumn?.id === primaryColumn ? ['text', 'page'] : ADD_TYPES
  const rowAdder = view && editable ? <button
    type="button" data-db-add-row aria-label={uiText('행 추가')} data-tip={uiText('행 추가')}
    disabled={!!ctrl.changingColumn}
    onClick={onAddRow ?? ctrl.addRow}
    className="col-start-1 row-start-2 flex h-5 w-full items-center justify-center rounded border-0 p-0 text-ink-muted hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:opacity-50 pointer-coarse:h-8"
  ><PlusIcon /></button> : null

  return (
    <div ref={undoSurface} onPointerDownCapture={activateUndo} onFocusCapture={activateUndo}
      onInputCapture={event => markDatabaseInput(event.target, true)} onBlurCapture={event => markDatabaseInput(event.target, false)}
      data-db-surface style={toolbar && !wide ? { minWidth: 'min(100%, 208px)' } : undefined} className={`min-w-0 max-w-full font-sans text-xs font-normal leading-4 ${wide ? '@container/db w-full' : 'w-fit'}`}
      onContextMenu={event => openSurfaceMenu(event, { x: event.clientX, y: event.clientY })}
      onKeyDown={event => {
        if (navigateDatabaseTable(event, navigationColumn)) return
        if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) openSurfaceMenu(event)
      }}>
      {/* 헤더: 원통 아이콘 + 제목 + 배지 + 행 수 */}
      <div data-db-cell data-db-title-cell tabIndex={editable ? -1 : 0} className="flex items-center gap-1.5 px-2 py-1 [contain:inline-size] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
        <DbGlyph className="shrink-0 text-ink-muted" />
        {editable ? (
          <DatabaseTitleInput
            ariaLabel={uiText('데이터베이스')}
            title={view?.title ?? ''}
            placeholder={uiText("제목 없음")}
            onRename={ctrl.renameTitle}
          />
        ) : (
          <span className="min-w-0 flex-1 truncate text-[17px] font-semibold leading-6 text-ink">{view?.title ?? uiText("데이터베이스")}</span>
        )}
        {view && !editable && (
          <span className="shrink-0 rounded bg-surface-hover px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
            {view.kind === 'external' ? uiText("외부 · 읽기 전용") : uiText("참조 · 읽기 전용")}
          </span>
        )}
        {view && view.rows.length > 0 && (
          <span className="shrink-0 text-[11px] tabular-nums text-ink-muted">{uiText("{count}개 행", { count: view.rows.length })}</span>
        )}
      </div>

      {toolbar}

      {error && view && <div role="alert" className="select-text px-2 py-1 text-xs text-danger-strong">{error}</div>}

      {loading ? (
        <div className="px-2 py-4 text-center text-xs text-ink-muted">{uiText("불러오는 중…")}</div>
      ) : error && !view ? (
        <div className="select-text px-2 py-4 text-center text-xs text-danger-strong">{error}</div>
      ) : !view ? (
        <div className="px-2 py-4 text-center text-xs text-ink-muted">{uiText("데이터베이스를 찾을 수 없습니다")}</div>
      ) : content ? content : (
        <div ref={reorderSurface} onPointerLeave={leaveReorder} className="relative grid w-fit max-w-full grid-cols-[minmax(0,1fr)_auto]">
        {reorderHandle}
        <div ref={trackScrollEdges} data-db-grid className="col-start-1 row-start-1 min-w-0 overflow-x-auto rounded-md border border-edge-strong bg-surface-deep data-[scroll-before]:rounded-l-none data-[scroll-after]:rounded-r-none">
          <table className="mew-database-table w-max max-w-none border-collapse whitespace-nowrap text-[13px] leading-[18px]">
            <thead className="bg-surface-raised/20">
              <tr className="border-b border-edge-strong">
                {columnDrag.columns.map((col, index) => (
                  <ColumnHeader
                    key={col.id}
                    col={col}
                    drag={columnDrag.itemProps(index)}
                    consumeDragClick={columnDrag.consumeClick}
                    editable={cellEditable}
                    locale={locale}
                    sortDirection={activeSort?.columnId === col.id ? activeSort.direction : undefined}
                    onSort={handleSortColumn}
                    onColumnMenu={handleColumnMenu}
                    onRename={ctrl.renameColumn}
                  />
                ))}
              </tr>
            </thead>
            <tbody onPointerOver={trackReorder} onFocus={trackReorder}>
              {tableRows.map((row, index) => (
                <DatabaseTableRow
                  key={row.id}
                  rowRef={reorderRowRef(index)}
                  row={row}
                  columns={columnDrag.columns}
                  draggedColumn={columnDrag.dragged}
                  editable={cellEditable}
                  primaryColumn={primaryColumn}
                  locale={locale}
                  onOpenPage={onOpenPage}
                  onLocalCell={ctrl.localCell}
                  onCommitCell={ctrl.commitCell}
                  onUpdateColumnOptions={ctrl.updateColumnOptions}
                  onEditColumnOption={ctrl.editColumnOption}
                />
              ))}
              {rows.length === 0 && (
                <tr>
                  <td
                    colSpan={view.columns.length}
                    className="px-2 py-3 text-center text-xs text-ink-muted"
                  >
                    {uiText("아직 행이 없습니다")}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {editable && <button type="button" data-db-add-column aria-label={uiText('열 추가')} data-tip={uiText('열 추가')}
          disabled={!!ctrl.changingColumn}
          onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect()
            setAddMenu({ x: rect.left, y: rect.bottom + 4, trigger: event.currentTarget })
          }}
          className="col-start-2 row-start-1 flex w-5 items-center justify-center rounded border-0 p-0 text-ink-muted hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:opacity-50 pointer-coarse:w-8">
          <PlusIcon />
        </button>}
        {rowAdder}
        </div>
      )}

      {content && rowAdder}
      {editable && addMenu && <ActionMenu {...addMenu} label={uiText('열 추가')} onClose={() => setAddMenu(null)}>
        {ADD_TYPES.map(type => <ActionMenuItem key={type} icon={<TypeIcon type={type} />} onClick={() => ctrl.addColumn(type)}>{TYPE_LABELS[type]}</ActionMenuItem>)}
      </ActionMenu>}
      {editable && columnMenu && menuColumn && <ActionMenu {...columnMenu} label={uiText('열 메뉴')} onClose={() => setColumnMenu(null)}>
        {typeChoices.map(type => <ActionMenuItem key={type} checked={menuColumn.type === type} disabled={!!ctrl.changingColumn}
          icon={<TypeIcon type={type} />} hint={<Check checked={menuColumn.type === type} />}
          onClick={() => { if (type !== menuColumn.type) ctrl.changeColumnType(menuColumn.id, type) }}>{TYPE_LABELS[type]}</ActionMenuItem>)}
        {onConvertToTable && <><ActionMenuSeparator /><ActionMenuItem icon={<DatabaseLayoutIcon kind="table" />} disabled={!!ctrl.changingColumn} onClick={onConvertToTable}>{uiText('표로 전환')}</ActionMenuItem></>}
        {columnMenu.source === 'context' && menuColumn.id !== primaryColumn && <>
          <ActionMenuSeparator />
          <ActionMenuItem icon={<Table2Columns />} danger disabled={!!ctrl.changingColumn}
            onClick={() => ctrl.deleteColumn(menuColumn.id)}>{uiText('열 삭제')}</ActionMenuItem>
        </>}
      </ActionMenu>}
      {surfaceMenu && (showCellActions || onConvertToTable) && <ActionMenu {...surfaceMenu}
        label={menuCell ? uiText('셀 메뉴') : undefined} onClose={() => setSurfaceMenu(null)}>
        {onConvertToTable && <ActionMenuItem icon={<DatabaseLayoutIcon kind="table" />} disabled={!!ctrl.changingColumn} onClick={onConvertToTable}>{uiText('표로 전환')}</ActionMenuItem>}
        {showCellActions && <>
          {onConvertToTable && <ActionMenuSeparator />}
          <ActionMenuItem icon={<TableRows />} danger onClick={() => rowDelete.request(menuCell.rowId)}>{uiText('행 삭제')}</ActionMenuItem>
          {menuCell.columnId !== primaryColumn && <ActionMenuItem icon={<Table2Columns />} danger onClick={() => ctrl.deleteColumn(menuCell.columnId)}>{uiText('열 삭제')}</ActionMenuItem>}
        </>}
      </ActionMenu>}
      {rowDelete.dialog}
    </div>
  )
}

const ColumnHeader = memo(function ColumnHeader({
  col,
  editable,
  locale: _locale,
  onRename,
  onColumnMenu,
  sortDirection,
  onSort,
  drag,
  consumeDragClick,
}: {
  col: DbColumn
  editable: boolean
  locale: string
  onRename: (columnId: string, name: string) => void
  onColumnMenu: (columnId: string, trigger: HTMLElement, source: ColumnMenuSource, position?: { x: number; y: number }) => void
  sortDirection?: DbSort['direction']
  onSort: (columnId: string) => void
  drag?: DragItemProps
  consumeDragClick?: () => boolean
}) {
  const [renaming, setRenaming] = useState<'pointer' | 'keyboard' | null>(null)
  const [draft, setDraft] = useState(col.name)

  const sortLabel = sortDirection === 'ascending' ? uiText('{p0} 내림차순 정렬', { p0: col.name })
    : sortDirection === 'descending' ? uiText('{p0} 정렬 해제', { p0: col.name }) : uiText('{p0} 오름차순 정렬', { p0: col.name })
  const columnMenuHandlers = {
    onContextMenu: (event: MouseEvent<HTMLTableCellElement>) => {
      if (!editable) return
      event.preventDefault(); event.stopPropagation()
      const trigger = (event.target as Element).closest<HTMLElement>('input, button, [tabindex]') ?? event.currentTarget
      onColumnMenu(col.id, trigger, 'context', { x: event.clientX, y: event.clientY })
    },
    onKeyDown: (event: KeyboardEvent<HTMLTableCellElement>) => {
      if (!editable || !(event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey)) return
      event.preventDefault(); event.stopPropagation()
      onColumnMenu(col.id, event.target as HTMLElement, 'context')
    },
  }

  return (
    <th {...columnMenuHandlers} {...drag} data-db-column-id={col.id}
      onPointerDown={event => { if (!(event.target as Element).closest('input')) drag?.onPointerDown(event) }}
      onClickCapture={event => { if (consumeDragClick?.()) { event.preventDefault(); event.stopPropagation() } }}
      data-db-cell tabIndex={-1} aria-sort={sortDirection ?? 'none'} className="border-r border-edge-strong px-2.5 py-1 text-left align-middle last:border-r-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
      <div className="flex items-center justify-between gap-1">
        <button type="button" disabled={!editable} aria-label={uiText('{p0} 열 타입 변경', { p0: col.name })}
          data-tip={TYPE_LABELS[col.type]} onClick={event => onColumnMenu(col.id, event.currentTarget, 'type-icon')}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default pointer-coarse:h-8 pointer-coarse:w-8">
          <TypeIcon type={col.type} />
        </button>
        <div className="relative flex min-w-0 flex-1 items-center self-stretch">
          <button
            type="button"
            data-db-cell-editor
            disabled={!editable}
            onClick={event => {
              setDraft(col.name)
              setRenaming(event.detail === 0 ? 'keyboard' : 'pointer')
            }}
            className={`flex w-full min-w-0 items-center disabled:cursor-default ${renaming ? 'invisible' : ''}`}
            title={editable ? uiText("이름 변경") : col.name}
          >
            <span className="truncate text-xs font-medium text-ink-secondary">{col.name}</span>
          </button>
          {renaming && <input
            aria-label={col.name}
            autoFocus={renaming === 'keyboard' || canAutoFocusInput()}
            value={draft}
            onChange={event => setDraft(event.target.value)}
            onBlur={() => {
              setRenaming(null)
              if (draft !== col.name) onRename(col.id, draft)
            }}
            onKeyDown={event => {
              if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
              event.stopPropagation()
              const header = event.currentTarget.closest('th')
              setRenaming(null)
              requestAnimationFrame(() => header?.focus({ preventScroll: true }))
            }}
            className="absolute inset-0 h-full w-full min-w-0 rounded bg-surface-hover text-xs font-medium text-ink outline-none"
          />}
        </div>
        <button type="button" aria-label={sortLabel} data-tip={sortLabel} onClick={() => onSort(col.id)}
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:h-8 pointer-coarse:w-8 ${sortDirection ? 'text-accent' : 'text-ink-muted'}`}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={sortDirection === 'ascending' ? 'M12 20V4m-5 5 5-5 5 5' : sortDirection === 'descending' ? 'M12 4v16m-5-5 5 5 5-5' : 'M8 20V4m-4 4 4-4 4 4M16 4v16m-4-4 4 4 4-4'} />
          </svg>
        </button>
      </div>
    </th>
  )
})

export const DatabaseCell = memo(function DatabaseCell({
  col,
  row,
  editable,
  onLocal,
  onCommit,
  primary,
  onOpenPage,
  onOptions,
  onEditOption,
}: {
  col: DbColumn
  row: DbRow
  editable: boolean
  onLocal: (value: unknown) => void
  onCommit: (value: unknown) => void
  primary: boolean
  locale?: string
  onOpenPage?: EditorOpenLink
  onOptions: (options: string[]) => Promise<boolean>
  onEditOption: (option: string, edit: { name?: string; hue?: number; remove?: boolean }) => Promise<boolean>
}) {
  const value = row.cells[col.id]
  const text = value == null ? '' : String(value)
  const [savingOption, setSavingOption] = useState(false)
  const dirty = useRef(false)

  if (col.type === 'select' || col.type === 'multi_select') {
    const selected = col.type === 'multi_select' ? Array.isArray(value) ? value.filter(v => typeof v === 'string') : value == null ? [] : [String(value)] : value == null ? '' : String(value)
    return <div className="w-max min-w-full px-1 pointer-coarse:py-0.5">
      <FrontmatterSelect field={{ key: col.name, type: col.type === 'multi_select' ? 'multi-select' : 'select',
        options: col.options, optionColors: col.optionColors, value: Array.isArray(selected) ? JSON.stringify(selected) : selected }}
        onEditOption={onEditOption}
        readOnly={!editable} busy={savingOption}
        onChange={next => {
          const saved = col.type === 'multi_select' ? JSON.parse(next) : next || null
          onLocal(saved); onCommit(saved)
        }}
        onCreate={async field => {
          setSavingOption(true)
          try {
            if (!await onOptions(field.options ?? [])) return false
            const next = col.type === 'multi_select' ? JSON.parse(field.value) : field.value
            onLocal(next); onCommit(next)
            return true
          } finally { setSavingOption(false) }
        }} />
    </div>
  }

  if (col.type === 'page') {
    return <div className="flex w-max min-w-full items-center">
      <button type="button" disabled={!row.pagePath || !onOpenPage}
        aria-label={uiText('{p0} 페이지 열기', { p0: text })}
        data-tip={uiText('페이지 열기')} onClick={event => { if (row.pagePath) onOpenPage?.(row.pagePath, { newTab: event.ctrlKey || event.metaKey }) }}
        className={`flex min-w-0 items-center gap-1.5 px-2 py-1 text-xs text-left text-link hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent disabled:text-ink-muted pointer-coarse:py-1.5 ${editable ? 'shrink-0' : 'flex-1'}`}>
        <TypeIcon type="page" />{!editable && <span className="truncate">{text}</span>}
      </button>
      {editable && <ContentSizedInput fill={false} aria-label={col.name} required value={text}
        onChange={event => { dirty.current = true; onLocal(event.target.value) }}
        onBlur={event => { if (!dirty.current) return; dirty.current = false; onCommit(event.target.value) }}
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }}
        className="bg-transparent py-1 pr-2 text-xs text-ink outline-none focus:bg-surface pointer-coarse:py-1.5" />}
    </div>
  }

  if (col.type === 'checkbox') {
    return (
      <div className="flex min-h-6 items-center justify-center py-1 pointer-coarse:min-h-7 pointer-coarse:py-1.5">
        <input
          type="checkbox"
          aria-label={col.name}
          className="accent-accent"
          checked={value === true}
          disabled={!editable}
          onChange={(e) => {
            onLocal(e.target.checked) // 낙관적 갱신 — 실시간 에코가 서버 값으로 확정한다
            onCommit(e.target.checked)
          }}
        />
      </div>
    )
  }

  if (!editable) {
    return <div className="select-text min-h-6 px-2 py-1 text-xs text-ink pointer-coarse:min-h-7 pointer-coarse:py-1.5">{text}</div>
  }

  if (col.type === 'date') {
    return (
      <input
        type="date"
        aria-label={col.name}
        required={primary}
        value={text}
        onChange={(e) => { dirty.current = true; onLocal(e.target.value) }}
        onBlur={(e) => { if (!dirty.current) return; dirty.current = false; onCommit(e.target.value) }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur()
        }}
        className="mew-db-date block w-full min-w-0 bg-transparent py-[3px] pl-2 pr-1 text-xs text-ink outline-none focus:bg-surface pointer-coarse:py-[5px]"
      />
    )
  }

  const inputType = col.type === 'number' ? 'number' : 'text'
  return (
    <ContentSizedInput
      type={inputType}
      aria-label={col.name}
      required={primary}
      value={text}
      onChange={(e) => { dirty.current = true; onLocal(e.target.value) }}
      onBlur={(e) => { if (!dirty.current) return; dirty.current = false; onCommit(e.target.value) }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur()
      }}
      className="bg-transparent px-2 py-1 text-xs text-ink outline-none focus:bg-surface pointer-coarse:py-1.5"
    />
  )
})

function ContentSizedInput({ value, type = 'text', className, fill = true, ...props }: InputHTMLAttributes<HTMLInputElement> & { fill?: boolean }) {
  return <span className={`relative block w-max ${fill ? 'min-w-full' : 'shrink-0'}`}>
    <span aria-hidden="true" className={`invisible block whitespace-pre ${className ?? ''}`}>
      <span className={type === 'number' ? 'pr-5' : undefined}>{String(value ?? '') || '\u00a0'}</span>
    </span>
    <input {...props} type={type} value={value} className={`absolute inset-0 h-full w-full min-w-0 ${className ?? ''}`} />
  </span>
}

const TYPE_ICON_PATHS: Record<DbColumnType, string> = {
  text: 'M4 5h16M12 5v14M8 19h8',
  number: 'M9 3 7 21M17 3l-2 18M4 9h16M3 15h16',
  checkbox: 'm8 12 3 3 5-6M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z',
  date: 'M8 3v4M16 3v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
  select: 'M5 9h14l-7 7-7-7Z',
  multi_select: 'm3 6 2 2 3-4M11 6h10M3 12h4M11 12h10M3 18h4M11 18h10',
  page: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6ZM14 3v6h6M8 13h8M8 17h5',
}

export const TypeIcon = memo(function TypeIcon({ type }: { type: DbColumnType }) {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0"><path d={TYPE_ICON_PATHS[type]} /></svg>
})

// 데이터베이스를 상징하는 원통(cylinder) 아이콘 — 헤더·팝업 목록에서 공유한다
export const DbGlyph = memo(function DbGlyph({ className, size = 15 }: { className?: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <ellipse cx="12" cy="5" rx="8" ry="3" />
      <path d="M20 5v6c0 1.66-3.58 3-8 3s-8-1.34-8-3V5" />
      <path d="M20 11v6c0 1.66-3.58 3-8 3s-8-1.34-8-3v-6" />
    </svg>
  )
})

const PlusIcon = memo(function PlusIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
})

type RowHandle = { id: string; top: number; height: number }

/** One handle floats left of the hovered or focused row, outside the table's horizontal scroller. */
function useRowReorder(rows: DbRow[], primaryColumn: string | undefined, moveRow: ((rowId: string, beforeRowId: string | null) => void) | undefined) {
  const surface = useRef<HTMLDivElement>(null)
  const [handle, setHandle] = useState<RowHandle | null>(null)
  const [dragOrder, setDragOrder] = useState<string[] | null>(null)
  const order = useRef<string[]>([])
  // offsetTop ignores the reorder animation's transforms, so the handle lands on the row's final slot.
  const place = (row: Element | null | undefined) => {
    const tr = row as HTMLTableRowElement | null | undefined, table = tr?.closest('table')
    const box = surface.current?.getBoundingClientRect(), id = tr?.dataset.dbRowId
    const next = box && table && id ? { id, top: table.getBoundingClientRect().top - box.top + tr.offsetTop, height: tr.offsetHeight } : null
    setHandle(prev => prev?.id === next?.id && prev?.top === next?.top && prev?.height === next?.height ? prev : next)
  }
  const handleId = handle?.id
  // Moves, realtime edits and row growth shift the handled row; follow it after each commit.
  useLayoutEffect(() => {
    if (handleId) place(surface.current?.querySelector(`tr[data-db-row-id="${CSS.escape(handleId)}"]`))
  }, [rows, handleId])
  const commit = (rowId: string, beforeRowId: string | null) => moveRow?.(rowId, beforeRowId)
  const drag = useDragReorder({
    axis: 'y', handleOnly: true,
    onReorder: (from, to) => {
      const next = [...order.current]
      next.splice(to, 0, ...next.splice(from, 1))
      order.current = next
      setDragOrder(next)
    },
    onDrop: index => {
      const id = order.current[index]
      if (id && rows[index]?.id !== id) commit(id, order.current[index + 1] ?? null)
    },
  })
  const dragging = drag.dragIndex !== null
  const byId = new Map(rows.map(row => [row.id, row]))
  const shown = dragging && dragOrder ? dragOrder.flatMap(id => byId.get(id) ?? []) : rows
  const index = handle ? rows.findIndex(row => row.id === handle.id) : -1
  const active = moveRow && index >= 0 ? handle : null
  const { ref: _ref, ...handleProps } = drag.getItemProps(Math.max(0, index))
  return {
    rows: moveRow ? shown : rows,
    surface,
    rowRef: (rowIndex: number) => moveRow ? drag.getItemProps(rowIndex).ref : undefined,
    track: (event: { target: EventTarget }) => { if (moveRow && !dragging) place((event.target as Element).closest?.('tr[data-db-row-id]')) },
    leave: () => { if (!dragging && !surface.current?.contains(document.activeElement)) setHandle(null) },
    handle: active && <span className={`absolute -left-7 z-10 flex -translate-y-1/2 ${dragging ? 'opacity-0' : ''}`} style={{ top: active.top + active.height / 2 }}>
      <MenuReorderHandle data-db-row-handle {...handleProps}
        aria-label={uiText('{p0} 행 · 드래그해서 순서 변경', { p0: String((primaryColumn && rows[index]?.cells[primaryColumn]) ?? index + 1) })}
        onPointerDown={event => { order.current = rows.map(row => row.id); setDragOrder(order.current); handleProps.onPointerDown(event) }}
        onClick={() => { drag.consumeClick() }}
        onMove={direction => {
          const target = index + direction
          if (target < 0 || target >= rows.length) return
          commit(active.id, direction < 0 ? rows[target].id : rows[target + 1]?.id ?? null)
        }} />
    </span>,
  }
}

/** Square the grid's corners on a side that still has hidden columns; round them once scrolled to that end. */
function trackScrollEdges(grid: HTMLDivElement | null) {
  if (!grid) return
  const update = () => {
    grid.toggleAttribute('data-scroll-before', grid.scrollLeft > 1)
    grid.toggleAttribute('data-scroll-after', grid.scrollLeft + grid.clientWidth < grid.scrollWidth - 1)
  }
  update()
  const observer = new ResizeObserver(update)
  observer.observe(grid)
  if (grid.firstElementChild) observer.observe(grid.firstElementChild)
  grid.addEventListener('scroll', update, { passive: true })
  return () => { observer.disconnect(); grid.removeEventListener('scroll', update) }
}

// A blocking listener present at touchstart keeps later touchmoves cancelable, so the
// long-press drag can stop the table's native horizontal pan once it arms.
function keepTouchCancelable() {}

/** Column headers drag like tab bars: live reorder with sliding headers and edge auto-scroll; the primary column stays first. */
function useColumnReorder(columns: DbColumn[], moveColumn: ((columnId: string, beforeColumnId: string | null) => void) | undefined) {
  const [dragOrder, setDragOrder] = useState<string[] | null>(null)
  const order = useRef<string[]>([])
  const drag = useDragReorder({
    immediateMouseDrag: true,
    canReorder: (from, to) => from !== 0 && to !== 0,
    onReorder: (from, to) => {
      if (from === 0 || to === 0) return from
      const next = [...order.current]
      next.splice(to, 0, ...next.splice(from, 1))
      order.current = next
      setDragOrder(next)
    },
    onDrop: index => {
      const id = order.current[index]
      if (id && columns[index]?.id !== id) moveColumn?.(id, order.current[index + 1] ?? null)
    },
  })
  const byId = new Map(columns.map(column => [column.id, column]))
  const shown = drag.dragIndex !== null && dragOrder ? dragOrder.flatMap(id => byId.get(id) ?? []) : columns
  return {
    columns: shown,
    dragged: drag.dragIndex !== null && drag.dragIndex > 0 ? shown[drag.dragIndex]?.id : undefined,
    consumeClick: drag.consumeClick,
    itemProps: (index: number): DragItemProps | undefined => {
      if (!moveColumn) return undefined
      const props = drag.getItemProps(index)
      if (index === 0) return { ...props, onPointerDown: () => {} }
      const ref = (element: HTMLElement | null) => { props.ref(element); element?.addEventListener('touchmove', keepTouchCancelable, { passive: false }) }
      return { ...props, ref, onPointerDown: event => { order.current = columns.map(column => column.id); setDragOrder(order.current); props.onPointerDown(event) } }
    },
  }
}

/** Ctrl/Cmd+Z and redo keys reach this view's history while the user works in it (see databaseUndoKeys). */
function useUndoTarget(ctrl: DatabaseController) {
  const latest = useRef(ctrl)
  const surface = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => { latest.current = ctrl })
  return {
    ref: useCallback((element: HTMLDivElement | null) => {
      if (element) { surface.current = element; return }
      if (surface.current) releaseDatabaseUndo(surface.current)
      surface.current = null
    }, []),
    activate: useCallback(() => {
      if (surface.current && latest.current.editable) activateDatabaseUndo({ surface: surface.current, undo: () => latest.current.undo(), redo: () => latest.current.redo() })
    }, []),
  }
}
