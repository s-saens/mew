import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Copy, Search, Trash, Xmark } from 'iconoir-react'
import { ActionMenu, ActionMenuItem, copyText, useDialog } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { useLongPress } from '../hooks/useLongPress'
import { useI18n } from '../i18n'
import { MAX_HISTORY_QUERY_LENGTH } from '../../shared/agent-session-search'
import type { SessionInfo } from '../utils/agentFold'
import { historyDisplayText, historyDisplayTitle } from '../utils/agent-history-display'
import { formatTime } from '../utils/agent-time'
import { AgentLoadingBubbles } from './agent-loading-bubbles'
import { runtimeOf } from './agentRuntimes'

export function useAgentHistorySearch(cwd: string | null) {
  const api = useWorkspaceApi()
  const [result, setResult] = useState<{ cwd: string | null; sessions: SessionInfo[] | null; error: string | null }>({
    cwd,
    sessions: null,
    error: null,
  })
  const request = useRef(0)

  const search = useCallback(async (query: string) => {
    const id = ++request.current
    setResult({ cwd, sessions: null, error: null })
    try {
      const response = await api.fetch('/api/agent/history/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd, query }),
      })
      if (!response.ok) throw new Error(response.statusText)
      const data = await response.json()
      if (id === request.current) {
        setResult({
          cwd,
          sessions: Array.isArray(data?.sessions) ? data.sessions : [],
          error: data?.error ?? null,
        })
      }
    } catch {
      if (id === request.current) {
        setResult({ cwd, sessions: [], error: 'failed' })
      }
    }
  }, [api, cwd])

  useEffect(() => () => { request.current += 1 }, [cwd])

  const deleteSession = useCallback(async (session: SessionInfo) => {
    const params = new URLSearchParams()
    if (cwd) params.set('cwd', cwd)
    if (session.runtime) params.set('runtime', session.runtime)
    const query = params.toString()
    const response = await api.fetch(`/api/agent/history/${encodeURIComponent(session.sessionId)}${query ? `?${query}` : ''}`, {
      method: 'DELETE',
    })
    if (!response.ok) throw new Error(response.statusText || 'delete failed')
    setResult((previous) => {
      if (previous.cwd !== cwd || !previous.sessions) return previous
      return {
        ...previous,
        sessions: previous.sessions.filter((item) => !(item.sessionId === session.sessionId && (item.runtime ?? null) === (session.runtime ?? null))),
      }
    })
  }, [api, cwd])

  return {
    sessions: result.cwd === cwd ? result.sessions : null,
    searchError: result.cwd === cwd ? result.error : null,
    search,
    deleteSession,
  }
}

export function useHistoryQueryInput(active: boolean, onSearch: (query: string) => void) {
  const [searchInput, setSearchInput] = useState('')
  const [composing, setComposing] = useState(false)
  const [requestedQuery, setRequestedQuery] = useState('')
  const searchCallback = useRef(onSearch)
  useLayoutEffect(() => { searchCallback.current = onSearch }, [onSearch])
  const query = searchInput.trim()
  const queryChanged = query !== requestedQuery

  useEffect(() => {
    if (!active || composing || query === requestedQuery) return
    const timeout = setTimeout(() => {
      setRequestedQuery(query)
      searchCallback.current(query)
    }, 250)
    return () => clearTimeout(timeout)
  }, [active, query, composing, requestedQuery])

  const submit = useCallback(() => {
    if (composing) return
    setRequestedQuery(query)
    searchCallback.current(query)
  }, [composing, query])

  return { searchInput, setSearchInput, setComposing, query, queryChanged, setRequestedQuery, submit }
}

export function AgentHistorySearchForm({
  inputId,
  value,
  onChange,
  onCompositionStart,
  onCompositionEnd,
  onSubmit,
  compact = false,
  className = '',
}: {
  inputId: string
  value: string
  onChange: (value: string) => void
  onCompositionStart: () => void
  onCompositionEnd: (value: string) => void
  onSubmit: () => void
  compact?: boolean
  className?: string
}) {
  const { t } = useI18n()
  const inputRef = useRef<HTMLInputElement>(null)
  const iconButton = 'flex size-8 shrink-0 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-accent/10 hover:text-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent'
  return (
    <form
      className={className}
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      {!compact && <label htmlFor={inputId} className="mb-1 block text-ink-secondary">{t('agent.history.search')}</label>}
      <div className={compact
        ? 'flex h-9 items-center rounded-full bg-ink/5 px-0.5'
        : 'flex gap-1.5'}>
        <input
          ref={inputRef}
          id={inputId}
          aria-label={compact ? t('agent.history.search') : undefined}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={(event) => onCompositionEnd(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault()
          }}
          placeholder={t('agent.history.searchPlaceholder')}
          maxLength={MAX_HISTORY_QUERY_LENGTH}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
          className={compact
            ? 'peer h-full min-w-0 flex-1 bg-transparent pr-2 text-ink placeholder:text-ink-secondary'
            : 'h-9 min-w-0 flex-1 rounded border border-edge-bright bg-surface px-2 text-ink placeholder:text-ink-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent'}
        />
        <button
          type="submit"
          aria-label={t('agent.history.searchAction')}
          data-tip={t('agent.history.searchAction')}
          className={compact
            ? `${iconButton} order-first peer-not-placeholder-shown:text-accent`
            : 'flex size-9 shrink-0 items-center justify-center rounded bg-surface-hover text-ink hover:bg-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent'}
        >
          <Search width={16} height={16} strokeWidth={1.8} aria-hidden="true" />
        </button>
        {compact && value && (
          <button type="button" className={iconButton} aria-label={uiText('검색 지우기')} data-tip={uiText('검색 지우기')}
            onClick={event => {
              event.stopPropagation()
              onChange('')
              inputRef.current?.focus()
            }}>
            <Xmark width={16} height={16} aria-hidden="true" />
          </button>
        )}
      </div>
    </form>
  )
}

function AgentHistoryRow({
  session,
  taken,
  disabled,
  attachmentLabels,
  itemClassName,
  onPick,
  onMenu,
}: {
  session: SessionInfo
  taken: boolean
  disabled: boolean
  attachmentLabels: { image: string; video: string; audio: string; file: string; document: string }
  itemClassName: string
  onPick: (session: SessionInfo) => void
  onMenu?: (session: SessionInfo, x: number, y: number, trigger: HTMLElement | null) => void
}) {
  const pointer = useRef({ x: 0, y: 0 })
  const buttonRef = useRef<HTMLButtonElement>(null)
  const canOpenMenu = !!onMenu && !disabled
  const touch = useLongPress(() => {
    if (canOpenMenu) onMenu(session, pointer.current.x, pointer.current.y, buttonRef.current)
  })
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={() => {
        if (touch.consumeClick()) return
        onPick(session)
      }}
      onPointerDown={(event) => {
        pointer.current = { x: event.clientX, y: event.clientY }
        if (canOpenMenu && event.pointerType === 'touch') {
          touch.pressProps.onPointerDown()
        }
      }}
      onPointerMove={(event) => {
        if (Math.hypot(event.clientX - pointer.current.x, event.clientY - pointer.current.y) > 10) {
          touch.pressProps.onPointerCancel()
        }
      }}
      onPointerUp={touch.pressProps.onPointerUp}
      onPointerLeave={touch.pressProps.onPointerLeave}
      onPointerCancel={touch.pressProps.onPointerCancel}
      onContextMenu={(event) => {
        if (!canOpenMenu) return
        event.preventDefault()
        event.stopPropagation()
        const bounds = event.currentTarget.getBoundingClientRect()
        pointer.current = {
          x: event.clientX || bounds.left + 16,
          y: event.clientY || bounds.top + bounds.height / 2,
        }
        event.currentTarget.focus({ preventScroll: true })
        touch.pressProps.onContextMenu(event)
      }}
      onKeyDown={(event) => {
        if (!canOpenMenu) return
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault()
          event.stopPropagation()
          const bounds = event.currentTarget.getBoundingClientRect()
          onMenu(session, bounds.left + 16, bounds.bottom, event.currentTarget)
        }
      }}
      disabled={disabled}
      className={`flex w-full flex-col items-start gap-0.5 text-left disabled:opacity-40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${onMenu ? 'select-none [-webkit-touch-callout:none]' : ''} ${itemClassName}`}
    >
      <span className="flex w-full min-w-0 items-center gap-1.5">
        {session.runtime && (() => {
          const owner = runtimeOf(session.runtime)
          return <span className="shrink-0 text-ink-secondary" title={owner.label} aria-label={owner.label}><owner.Glyph /></span>
        })()}
        <span className="min-w-0 flex-1 truncate text-ink">{historyDisplayTitle(session.title || session.sessionId.slice(0, 8), attachmentLabels)}</span>
      </span>
      {session.snippet && <span className="line-clamp-2 w-full break-words text-ink-secondary">{historyDisplayText(session.snippet, attachmentLabels)}</span>}
      <span className="text-ink-muted">
        {taken ? uiText('이미 열려 있음') : formatTime(session.updatedAt ?? null)}
      </span>
    </button>
  )
}

export function AgentHistoryRows({
  sessions,
  takenIds,
  loadingClaims,
  queryChanged,
  onPick,
  onDelete,
  itemClassName = 'px-2.5 py-1.5 hover:bg-surface-hover',
}: {
  sessions: SessionInfo[]
  takenIds: string[]
  loadingClaims: boolean
  queryChanged: boolean
  onPick: (session: SessionInfo) => void
  onDelete?: (session: SessionInfo) => Promise<void> | void
  itemClassName?: string
}) {
  useUiLocale()
  const { t } = useI18n()
  const dialogs = useDialog()
  const [menu, setMenu] = useState<{ session: SessionInfo; x: number; y: number; trigger: HTMLElement | null } | null>(null)
  const [deleteError, setDeleteError] = useState(false)
  const attachmentLabels = {
    image: uiText('(사진)'),
    video: uiText('(비디오)'),
    audio: uiText('(음성)'),
    file: uiText('(파일)'),
    document: uiText('(문서)'),
  }
  const handleDelete = async (session: SessionInfo) => {
    if (!onDelete) return
    setDeleteError(false)
    const title = historyDisplayTitle(session.title || session.sessionId.slice(0, 8), attachmentLabels)
    const confirmed = await dialogs.confirm({
      message: uiText('이 대화 기록을 삭제할까요?'),
      detail: `${title}\n${uiText('Mew의 대화 목록과 저장된 기록에서 삭제됩니다.')}`,
      danger: true,
      confirmLabel: t('common.delete'),
      cancelLabel: t('common.cancel'),
    })
    if (!confirmed) return
    try {
      await onDelete(session)
    } catch {
      setDeleteError(true)
    }
  }
  return (
    <>
      {deleteError && (
        <div role="alert" className="px-2.5 py-1.5 text-danger">
          {uiText('대화 기록을 삭제하지 못했습니다.')}
        </div>
      )}
      {sessions.map((session) => {
        const taken = takenIds.includes(session.sessionId)
        return (
          <AgentHistoryRow
            key={`${session.runtime ?? ''}:${session.sessionId}`}
            session={session}
            taken={taken}
            disabled={taken || loadingClaims || queryChanged}
            attachmentLabels={attachmentLabels}
            itemClassName={itemClassName}
            onPick={onPick}
            onMenu={(target, x, y, trigger) => setMenu({ session: target, x, y, trigger })}
          />
        )
      })}
      {menu && (
        <ActionMenu
          x={menu.x}
          y={menu.y}
          trigger={menu.trigger}
          label={uiText('대화 기록 메뉴')}
          onClose={() => setMenu(null)}
        >
          <ActionMenuItem
            icon={<Copy width={15} height={15} aria-hidden="true" />}
            onClick={() => {
              const target = menu.session
              setMenu(null)
              void copyText(target.sessionId)
            }}
          >
            {uiText('세션ID 복사')}
          </ActionMenuItem>
          {onDelete && (
            <ActionMenuItem
              danger
              icon={<Trash width={15} height={15} aria-hidden="true" />}
              onClick={() => {
                const target = menu.session
                setMenu(null)
                void handleDelete(target)
              }}
            >
              {t('common.delete')}
            </ActionMenuItem>
          )}
        </ActionMenu>
      )}
      {dialogs.dialog}
    </>
  )
}

export function AgentEmptyHistory({
  actionsDisabled,
  cwd,
  active,
  takenIds,
  refreshClaims,
  onPick,
  popup = false,
}: {
  actionsDisabled: boolean
  cwd: string | null
  active: boolean
  takenIds: string[]
  refreshClaims: () => Promise<void>
  onPick: (session: SessionInfo) => void
  popup?: boolean
}) {
  useUiLocale()
  const { t } = useI18n()
  const inputId = useId()
  const { sessions, searchError, search, deleteSession } = useAgentHistorySearch(cwd)
  const [loadingClaims, setLoadingClaims] = useState(false)
  const {
    searchInput,
    setSearchInput,
    setComposing,
    query,
    queryChanged,
    submit,
  } = useHistoryQueryInput(active, search)
  const initialLoadRef = useRef<string | null>(null)
  const refreshClaimsRef = useRef(refreshClaims)
  useLayoutEffect(() => { refreshClaimsRef.current = refreshClaims }, [refreshClaims])

  useEffect(() => {
    if (!active) return
    const key = cwd ?? ''
    if (initialLoadRef.current === key) return
    initialLoadRef.current = key
    let cancelled = false
    setLoadingClaims(true)
    void search('')
    void refreshClaimsRef.current().finally(() => {
      if (!cancelled) setLoadingClaims(false)
    })
    return () => { cancelled = true }
  }, [active, cwd, search])

  const loading = sessions === null || queryChanged
  const showEmptyFallback = !loading && !searchError && !query && sessions.length === 0
  // Keep history visible and independently scrollable while the old transcript is hidden.
  const layer = 'visible absolute inset-3 overflow-y-auto'
  if (showEmptyFallback) {
    return (
      <div data-agent-empty-state="" className={`${layer} flex items-center justify-center text-center text-ink-muted`}>
        {t('agent.emptyConversation')}
      </div>
    )
  }

  return (
    <div
      data-agent-empty-state=""
      className={`${layer} flex flex-col ${popup ? 'pb-8' : ''}`}
    >
      <div data-agent-empty-history className="flex w-full flex-col gap-2 text-xs">
        <AgentHistorySearchForm
          inputId={inputId}
          value={searchInput}
          onChange={setSearchInput}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={(value) => { setComposing(false); setSearchInput(value) }}
          onSubmit={submit}
          compact
        />
        {searchError && (
          <div role="alert" className="rounded border border-danger/40 bg-surface/90 px-2.5 py-1.5 text-danger">
            {t('agent.history.searchFailed')}
          </div>
        )}
        {loading && <AgentLoadingBubbles label={t('common.loading')} compact active={active} />}
        {!loading && !searchError && sessions.length === 0 && (
          <div role="status" className="px-2.5 py-3 text-center text-ink-muted">
            {t('agent.history.noResults')}
          </div>
        )}
        {!loading && sessions.length > 0 && (
          <div role="region" aria-label={uiText('지난 세션')} className="overflow-hidden">
            <AgentHistoryRows
              sessions={sessions}
              takenIds={takenIds}
              loadingClaims={loadingClaims || actionsDisabled}
              queryChanged={queryChanged}
              onPick={onPick}
              onDelete={actionsDisabled ? undefined : deleteSession}
              itemClassName="px-2.5 py-2 enabled:cursor-pointer"
            />
          </div>
        )}
      </div>
    </div>
  )
}
