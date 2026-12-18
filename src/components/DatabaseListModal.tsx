// 이 프로젝트의 모든 데이터베이스를 한 팝업에서 열람/편집한다 — 헤더의 원통 아이콘으로 연다.
// 왼쪽 목록에서 고르면 오른쪽에 DatabasePanel(노드뷰와 같은 표)을 편집 가능 상태로 띄운다.
import { useEffect, useId, useMemo, useState } from 'react'
import { DatabasePanel, DbGlyph } from '@mew/editor/database'
import type { DbSummary, EditorDbApi, EditorOpenLink } from '@mew/editor'
import { DialogFrame } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { Trash } from 'iconoir-react'
import { PanelCloseButton } from './panel-close-button'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { useI18n } from '../i18n'

const TRASH_RETENTION_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000

function remainingTrashDays(trashedAt: string): number {
  const parsed = Date.parse(trashedAt)
  if (!Number.isFinite(parsed)) return TRASH_RETENTION_DAYS
  const expiresAt = parsed + TRASH_RETENTION_DAYS * DAY_MS
  return Math.max(0, Math.ceil((expiresAt - Date.now()) / DAY_MS))
}

export function DatabaseListModal({ onClose, onOpenPage, api: apiProp, project: projectProp, initialDbId, readonly = false, showCatalog = true }: {
  onClose: () => void
  onOpenPage?: EditorOpenLink
  api?: EditorDbApi
  project?: string
  initialDbId?: string
  readonly?: boolean
  showCatalog?: boolean
}) {
  const workspaceApi = useWorkspaceApi()
  const api = apiProp ?? workspaceApi.dbApi
  const project = projectProp ?? workspaceApi.getProject()
  const { t } = useI18n()
  const titleId = useId()
  const [items, setItems] = useState<DbSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(initialDbId ?? null)
  const [tab, setTab] = useState<'active' | 'trash'>('active')
  const [confirmEmpty, setConfirmEmpty] = useState(false)
  const [emptying, setEmptying] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  useEffect(() => {
    if (!showCatalog) return
    let cancelled = false
    api
      .list()
      .then((list) => {
        if (cancelled) return
        setItems(list)
        const initial = initialDbId ? list.find((item) => item.id === initialDbId) : null
        if (initial?.trashedAt) setTab('trash')
        const firstActive = list.find((item) => !item.trashedAt)
        setSelected((s) => s ?? firstActive?.id ?? list[0]?.id ?? null)
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : t('database.listLoadFailed'))
      })
    return () => {
      cancelled = true
    }
  }, [api, t, showCatalog, initialDbId])

  const activeItems = useMemo(() => items?.filter((item) => !item.trashedAt) ?? [], [items])
  const trashedItems = useMemo(() => items?.filter((item) => !!item.trashedAt) ?? [], [items])
  const visibleItems = tab === 'trash' ? trashedItems : activeItems
  const selectedItem = items?.find((item) => item.id === selected) ?? null
  const references = selectedItem?.references ?? []
  const selectedIsTrashed = !!selectedItem?.trashedAt

  const switchTab = (next: 'active' | 'trash') => {
    setTab(next)
    setConfirmEmpty(false)
    const list = next === 'trash' ? trashedItems : activeItems
    if (!list.some((item) => item.id === selected)) {
      setSelected(list[0]?.id ?? null)
    }
  }

  const handleEmptyTrash = async () => {
    if (!api.emptyTrash || emptying || trashedItems.length === 0) return
    setEmptying(true)
    setError(null)
    try {
      await api.emptyTrash()
      setItems((current) => current?.filter((item) => !item.trashedAt) ?? [])
      if (selectedIsTrashed) setSelected(null)
      setConfirmEmpty(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : t('database.listLoadFailed'))
    } finally {
      setEmptying(false)
    }
  }

  const handleDeleteTrashed = async (id: string) => {
    if (deletingId) return
    setDeletingId(id)
    setError(null)
    try {
      await api.remove(id)
      const remaining = trashedItems.filter((item) => item.id !== id)
      setItems((current) => current?.filter((item) => item.id !== id) ?? [])
      if (selected === id) setSelected(remaining[0]?.id ?? null)
    } catch (e) {
      setError(e instanceof Error ? e.message : t('database.listLoadFailed'))
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <DialogFrame labelledBy={titleId} onClose={onClose} className="flex h-[80dvh] max-w-4xl flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b border-edge px-3 py-2">
        <DbGlyph className="shrink-0 text-ink-muted" />
        <h2 id={titleId} className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{t('database.title')}</h2>
        <span className="shrink-0 text-[11px] text-ink-muted">{project}</span>
        <PanelCloseButton onClick={onClose} aria-label={t('common.close')} />
      </header>
      <div className="flex min-h-0 flex-1">
        {/* 왼쪽: DB 목록 + 휴지통 */}
        {showCatalog && <div className="flex w-32 shrink-0 flex-col border-r border-edge sm:w-56">
          <div role="tablist" aria-label={t('database.title')} className="flex shrink-0 border-b border-edge text-xs">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'active'}
              onClick={() => switchTab('active')}
              className={`flex flex-1 items-center justify-center gap-1 px-2 py-1.5 font-medium transition-colors ${
                tab === 'active' ? 'border-b-2 border-accent text-ink' : 'text-ink-muted hover:text-ink'
              }`}
            >
              <span className="truncate">{t('database.title')}</span>
              {items !== null && <span className="tabular-nums text-[10px] opacity-75">{activeItems.length}</span>}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'trash'}
              onClick={() => switchTab('trash')}
              className={`flex flex-1 items-center justify-center gap-1 px-2 py-1.5 font-medium transition-colors ${
                tab === 'trash' ? 'border-b-2 border-accent text-ink' : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Trash width={12} height={12} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{uiText('휴지통')}</span>
              {items !== null && <span className="tabular-nums text-[10px] opacity-75">{trashedItems.length}</span>}
            </button>
          </div>
          <div className="flex-1 overflow-y-auto">
            {error ? (
              <div className="select-text px-3 py-4 text-center text-xs text-danger-strong">{error}</div>
            ) : items === null ? (
              <div className="px-3 py-4 text-center text-xs text-ink-muted">{t('common.loading')}</div>
            ) : visibleItems.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-ink-muted">
                {tab === 'trash' ? uiText('휴지통이 비어 있습니다') : t('database.none')}
              </div>
            ) : (
              visibleItems.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setSelected(d.id)}
                  className={`flex w-full items-center gap-2 border-b border-edge px-3 py-2 text-left text-xs last:border-b-0 hover:bg-surface-hover ${
                    selected === d.id ? 'bg-surface-hover text-ink' : 'text-ink-secondary'
                  }`}
                >
                  <DbGlyph className="shrink-0 text-ink-muted" size={13} />
                  <span className="min-w-0 flex-1 truncate">{d.title}</span>
                  {d.trashedAt ? (
                    <span className="shrink-0 rounded bg-surface px-1 py-0.5 text-[9px] tabular-nums text-ink-muted">
                      D-{remainingTrashDays(d.trashedAt)}
                    </span>
                  ) : d.kind === 'external' ? (
                    <span className="shrink-0 rounded bg-surface px-1 py-0.5 text-[9px] text-ink-muted">{t('database.external')}</span>
                  ) : null}
                </button>
              ))
            )}
          </div>
          {tab === 'trash' && (
            <div className="shrink-0 border-t border-edge p-2 text-xs">
              <p className="mb-1.5 text-[10px] text-ink-muted">{uiText('30일 후 자동 삭제')}</p>
              {api.emptyTrash && (confirmEmpty ? (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={emptying || trashedItems.length === 0}
                    onClick={() => { void handleEmptyTrash() }}
                    className="flex-1 rounded bg-danger px-2 py-1 text-[11px] font-medium text-ink-on-danger hover:bg-danger-strong disabled:opacity-40"
                  >
                    {uiText('영구 삭제')}
                  </button>
                  <button
                    type="button"
                    disabled={emptying}
                    onClick={() => setConfirmEmpty(false)}
                    className="rounded border border-edge px-2 py-1 text-[11px] text-ink-secondary hover:bg-surface-hover disabled:opacity-40"
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={emptying || trashedItems.length === 0}
                  onClick={() => setConfirmEmpty(true)}
                  className="flex w-full items-center justify-center gap-1 rounded border border-edge px-2 py-1 text-[11px] text-danger-strong hover:bg-danger-strong/10 disabled:opacity-40"
                >
                  <Trash width={12} height={12} aria-hidden="true" />
                  <span>{uiText('휴지통 비우기')}</span>
                </button>
              ))}
            </div>
          )}
        </div>}

        {/* 오른쪽: 선택한 DB */}
        <div className="min-w-0 flex-1 overflow-auto p-3 pl-8">
          {selected ? (
            <>
              {selectedIsTrashed && selectedItem?.trashedAt && (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded border border-edge bg-surface px-2.5 py-1.5 text-xs">
                  <span className="text-ink-secondary">
                    {uiText('{p0}일 후 자동 삭제', { p0: remainingTrashDays(selectedItem.trashedAt) })}
                  </span>
                  <button
                    type="button"
                    disabled={deletingId === selected}
                    onClick={() => { void handleDeleteTrashed(selected) }}
                    className="rounded px-2 py-0.5 text-[11px] text-danger-strong hover:bg-danger-strong/10 disabled:opacity-40"
                  >
                    {uiText('영구 삭제')}
                  </button>
                </div>
              )}
              {showCatalog && !selectedIsTrashed && <section aria-label={uiText('데이터베이스 참조')} className="mb-3 border-b border-edge pb-2 text-xs">
                <h3 className="mb-1 font-medium text-ink-secondary">{uiText('데이터베이스 참조')} ({references.length})</h3>
                {references.length ? <ul className="space-y-1 text-ink-secondary">
                  {references.map((reference, index) => <li key={JSON.stringify([reference.project, reference.path, reference.line, index])} className="break-all select-text">
                    <span>{reference.project}</span> / <span>{reference.path}</span> : <span>{uiText('줄')} {reference.line}</span>
                  </li>)}
                </ul> : <p className="text-ink-muted">{uiText('항목 없음')}</p>}
              </section>}
              <DatabasePanel key={selected} api={api} dbId={selected} readonly={selectedIsTrashed || (readonly && selected === initialDbId)} onOpenPage={(path, options) => { onClose(); onOpenPage?.(path, options) }} />
            </>
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-ink-muted">
              {tab === 'trash'
                ? uiText('휴지통이 비어 있습니다')
                : items && activeItems.length === 0 ? t('database.createHint') : t('database.selectHint')}
            </div>
          )}
        </div>
      </div>
    </DialogFrame>
  )
}
