import { lazy, Suspense, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { EditPencil, Folder, Plus, Trash, Xmark } from 'iconoir-react'
import { ActionMenu, ActionMenuItem, ActionMenuSeparator, DialogFrame, MenuReorderHandle, useDragReorder } from '@mew/ui'
import { projectTabIndex } from '@mew/shortcuts'
import { useI18n } from '../i18n'
import { ProjectIcon } from './ProjectIcon'
import { CommandButtonMenu } from './CommandButtonMenu'
import { PanelCloseButton } from './panel-close-button'
import { DeferredProjectCatalogPanel as ProjectCatalogPanel } from './deferred-project-catalog'
import { cachedProjectCatalog, loadProjectCatalogSnapshot, prepareProjectCatalog, useProjectCatalogNames } from './project-catalog-cache'
import { projectPanelCopy } from './project-panel-copy'
import { projectDeleteCopy } from './project-delete-copy'
import { ProjectDeleteDialog } from './project-delete-dialog'
import { ProjectSelectionFrame } from './project-selection-frame'
import { WORKSPACE_PROJECT } from '../utils/active-project'
import { projectHierarchy, type ProjectHierarchyRow } from '../utils/project-hierarchy'
import { useWorkspaceDesktop, useWorkspaceView } from '../workspace/workspace-view-context'
import { useWorkspaceApi } from '../api/workspace-api-context'

const IconPicker = lazy(() => import('./IconPicker').then(module => ({ default: module.IconPicker })))

function labelOf(projectPath: string): string {
  const parts = projectPath.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts.at(-1) || projectPath
}

export function ProjectSwitcher({ paths, activePath, pendingPath, fallbackLabel, canOpen, canChangeIcon, canDelete = false, icons, onActivate, onIconChange, onNameChange, onOpen, onPreview, onRemove, onDelete, onReorder,
  sidebarHost, sidebarEnabled: sidebarRequested = false, sidebarOpen = false, onSidebarOpenChange, sidebarWidth = 240, onSidebarResize, onSidebarWidthChange, canUseCommands = false, activeWorkingPath, projectAdd, openRequested = false, selectionSignal, onOpenCatalogProject, beforeProjectMutation }: {
  paths: string[]
  activePath: string | null
  pendingPath?: string | null
  fallbackLabel: string
  canOpen: boolean
  canChangeIcon: boolean
  canDelete?: boolean
  icons: Record<string, string>
  onActivate: (path: string) => void
  onIconChange: (path: string, icon: string) => void
  onNameChange?: (path: string, name: string) => Promise<void> | void
  onOpen: () => void
  onPreview?: (path: string) => void
  onRemove?: (path: string) => void
  onDelete?: (path: string, onDeleted: () => void, deleteFiles: boolean) => Promise<void>
  onReorder?: (paths: string[]) => void
  sidebarHost?: HTMLElement | null
  sidebarEnabled?: boolean
  sidebarOpen?: boolean
  onSidebarOpenChange?: (open: boolean) => void
  sidebarWidth?: number
  onSidebarResize?: (event: React.PointerEvent) => void
  onSidebarWidthChange?: (width: number) => void
  canUseCommands?: boolean
  activeWorkingPath?: string | null
  projectAdd?: React.ReactNode
  openRequested?: boolean
  selectionSignal?: number
  onOpenCatalogProject?: (path: string) => Promise<boolean | void> | boolean | void
  beforeProjectMutation?: () => Promise<unknown>
}) {
  const view = useWorkspaceView()
  const mobile = !useWorkspaceDesktop()
  const active = view?.active ?? true
  const sidebarEnabled = !view?.compact && sidebarRequested
  const { t, locale } = useI18n()
  const { fetchProjectRegistry } = useWorkspaceApi()
  const copy = projectPanelCopy(locale)
  const deleteCopy = projectDeleteCopy(locale)
  const [catalogBusy, setCatalogBusy] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const menuElement = useRef<HTMLDivElement>(null)
  const sidebarList = useRef<HTMLDivElement>(null)
  const contextMenuElement = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [menuNode, setMenuNode] = useState<HTMLDivElement | null>(null)
  const lastSelectionSignal = useRef(0)
  const [contextMenu, setContextMenu] = useState<{ path: string; x: number; y: number; trigger: HTMLElement | null; container: HTMLElement | null } | null>(null)
  const [editingPath, setEditingPath] = useState<string | null>(null)
  const [nameDraft, setNameDraft] = useState('')
  const [savingName, setSavingName] = useState(false)
  const [deletingPath, setDeletingPath] = useState<string | null>(null)
  const [deletedProject, setDeletedProject] = useState<{ path: string } | null>(null)
  const iconTitleId = useId()
  const nameInputId = useId()
  const catalogNames = useProjectCatalogNames(fetchProjectRegistry)
  const displayNameOf = (path: string) => catalogNames.get(path) || labelOf(path)
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null)
  const suppressClickUntil = useRef(0)
  const label = activePath ? displayNameOf(activePath) : fallbackLabel
  const selectionPath = pendingPath ?? activePath
  const showingSidebar = sidebarEnabled && sidebarOpen && canOpen
  const panelId = useId()
  const mobileTitleId = useId()
  const rows = useMemo(() => projectHierarchy(paths), [paths])
  const labels = useMemo(() => {
    const counts = new Map<string, number>()
    for (const path of paths) counts.set(labelOf(path), (counts.get(labelOf(path)) ?? 0) + 1)
    return counts
  }, [paths])

  // Opening intent (hover, focus, press) starts the selector code and saved rows before the click lands.
  function prepareCatalog() {
    if (canOpen) prepareProjectCatalog(fetchProjectRegistry)
  }

  // Saved rows only (no code download) once the workspace settles, so even the first open shows projects at once.
  useEffect(() => {
    if (!canOpen || !active) return
    const timer = setTimeout(() => { if (!cachedProjectCatalog(fetchProjectRegistry)) void loadProjectCatalogSnapshot(fetchProjectRegistry).catch(() => {}) }, 2000)
    return () => clearTimeout(timer)
  }, [canOpen, active, fetchProjectRegistry])

  function closeMenu() {
    if (!active || catalogBusy) return
    setContextMenu(null)
    setMenu(null)
    if (view?.compact) requestAnimationFrame(() => view.restoreFocus?.()?.focus({ preventScroll: true }))
    else trigger.current?.focus({ preventScroll: true })
  }

  function cancelHold() {
    if (hold.current) clearTimeout(hold.current.timer)
    hold.current = null
  }
  function editProject(path: string) {
    cancelHold()
    setMenu(null)
    trigger.current?.focus({ preventScroll: true })
    setNameDraft(displayNameOf(path))
    setSavingName(false)
    setEditingPath(path)
  }
  async function saveEditingName(closeAfter = true) {
    if (!editingPath || !onNameChange || savingName) return
    const trimmed = nameDraft.trim()
    const effective = trimmed || labelOf(editingPath)
    if (effective === displayNameOf(editingPath)) {
      if (closeAfter) setEditingPath(null)
      return
    }
    setSavingName(true)
    try {
      await onNameChange(editingPath, trimmed)
      if (closeAfter) setEditingPath(null)
    } catch { /* Caller reports error; keep dialog open for retry. */ }
    finally { setSavingName(false) }
  }
  function openContextMenu(path: string, x: number, y: number, origin: HTMLElement | null = trigger.current) {
    cancelHold()
    setContextMenu({ path, x, y, trigger: origin, container: origin?.closest<HTMLElement>('[role="dialog"]') ?? null })
  }
  function focusList(list: HTMLElement | null) {
    const first = list?.querySelector<HTMLButtonElement>('[data-project-option], .mew-project-catalog-open')
      ?? list?.querySelector<HTMLButtonElement>('.mew-project-add-trigger:not(:disabled), [data-action-menu-item]:not(:disabled)')
      ?? list?.closest('[data-project-sidebar], [data-mobile-project-panel]')?.querySelector<HTMLButtonElement>('[data-project-scope] button[aria-pressed="true"]')
    first?.focus({ preventScroll: true })
  }
  function focusSidebar() {
    if (sidebarList.current?.checkVisibility({ visibilityProperty: true })) focusList(sidebarList.current)
    else requestAnimationFrame(() => focusList(sidebarList.current))
  }
  function openMenu(openOnly = false) {
    if (!canOpen || !trigger.current || catalogBusy) return
    if (sidebarEnabled) {
      const open = openOnly || !sidebarOpen || !sidebarList.current?.checkVisibility({ visibilityProperty: true })
      onSidebarOpenChange?.(open)
      if (open) focusSidebar()
      return
    }
    const box = trigger.current.getBoundingClientRect()
    if (mobile) trigger.current.focus({ preventScroll: true })
    setMenu({ x: box.left, y: box.bottom + 4 })
  }

  useEffect(() => {
    if (!active) return
    const select = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !canOpen || event.target instanceof Element && event.target.closest('[data-project-draft]')) return
      const chooseMenu = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing
        && (event.code === 'KeyP' || event.key.toLowerCase() === 'p')
      const index = projectTabIndex(event)
      if (!chooseMenu && index === null) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (catalogBusy) return
      const target = event.target instanceof Element ? event.target : document.activeElement
      if (event.repeat || (target?.closest('[role="dialog"], [aria-modal="true"]') && !target.closest('[data-mobile-project-panel]'))) return
      if (chooseMenu) {
        if (sidebarEnabled) {
          onSidebarOpenChange?.(true)
          focusSidebar()
          return
        }
        const box = trigger.current?.getBoundingClientRect()
        if (!menuElement.current) trigger.current?.focus({ preventScroll: true })
        if (box) setMenu({ x: box.left, y: box.bottom + 4 })
        focusList(menuElement.current)
        return
      }
      if (index === null) return
      const path = rows[index]?.path
      if (path && path !== selectionPath) { if (mobile && menuElement.current) closeMenu(); else setMenu(null); onActivate(path) }
    }
    window.addEventListener('keydown', select, true)
    return () => window.removeEventListener('keydown', select, true)
  }, [rows, selectionPath, canOpen, onActivate, sidebarEnabled, sidebarOpen, onSidebarOpenChange, mobile, catalogBusy, active])

  useLayoutEffect(() => {
    if (active && showingSidebar) focusList(sidebarList.current)
  }, [showingSidebar, sidebarHost, active])

  useEffect(() => {
    if (!active || !menu || !menuNode || openRequested) return
    if (menuNode.querySelector('[data-project-add-inline] [aria-expanded="true"]')) return
    const firstRow = () => menuNode.querySelector<HTMLButtonElement>('[data-project-option], .mew-project-catalog-open')
    const initial = firstRow()
    if (initial) { initial.focus({ preventScroll: true }); return }
    focusList(menuNode)
    const observer = new MutationObserver(() => {
      if (menuNode.querySelector('[data-project-add-inline] [aria-expanded="true"]')) { observer.disconnect(); return }
      const row = firstRow()
      if (!row) return
      const focused = document.activeElement
      if (!focused || focused === document.body || focused === trigger.current || focused === menuNode
        || focused.classList.contains('mew-project-add-trigger') || focused.hasAttribute('data-action-menu-item')) {
        row.focus({ preventScroll: true })
      }
      observer.disconnect()
    })
    observer.observe(menuNode, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [menu, menuNode, active, openRequested])

  const openSelectedMenu = useEffectEvent(() => openMenu(true))
  useEffect(() => {
    if (!active || !selectionSignal || selectionSignal === lastSelectionSignal.current) return
    lastSelectionSignal.current = selectionSignal
    openSelectedMenu()
  }, [selectionSignal, active])

  useEffect(() => { setMenu(null); setContextMenu(null) }, [sidebarEnabled])

  useEffect(() => {
    if (!active || !openRequested || !canOpen) return
    if (sidebarEnabled) onSidebarOpenChange?.(true)
    else {
      const box = trigger.current?.getBoundingClientRect()
      if (box) setMenu({ x: box.left, y: box.bottom + 4 })
    }
  }, [openRequested, canOpen, sidebarEnabled, onSidebarOpenChange, active])

  useEffect(() => {
    setMenu(null)
    setContextMenu(null)
    cancelHold()
  }, [activePath, canOpen, canChangeIcon])
  useEffect(() => {
    window.addEventListener('blur', cancelHold)
    window.addEventListener('resize', cancelHold)
    document.addEventListener('visibilitychange', cancelHold)
    return () => {
      cancelHold()
      window.removeEventListener('blur', cancelHold)
      window.removeEventListener('resize', cancelHold)
      document.removeEventListener('visibilitychange', cancelHold)
    }
  }, [])

  const content = <>
    <span className="flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden="true"><ProjectIcon icon={activePath ? icons[activePath] ?? 'i:folder' : 'i:folder'} size={16} /></span>
    <span className="max-w-[min(18rem,50vw)] truncate">{label}</span>
  </>

  function catalog() {
    return <ProjectCatalogPanel selection contextPath={contextMenu?.path} paths={paths} activePath={activePath} deletedProject={deletedProject} onFavoritesChange={onReorder}
      onContextMenu={(path, event) => { if (canChangeIcon) { event.preventDefault(); openContextMenu(path, event.clientX, event.clientY, event.currentTarget) } }}
      renderActions={path => showingSidebar && canUseCommands ? <CommandButtonMenu project={WORKSPACE_PROJECT} workspacePath={path === activePath ? activeWorkingPath ?? path : path} shortcutEnabled={active && path === activePath} title={`${displayNameOf(path)} · ${t('project.commands')}`} className="mew-project-command" /> : null} beforeMutation={beforeProjectMutation} onBusyChange={setCatalogBusy}
      onOpen={async path => {
        try {
          const result = await (onOpenCatalogProject ? onOpenCatalogProject(path) : onActivate(path))
          if (result !== false && !showingSidebar) {
            setContextMenu(null)
            setMenu(null)
            trigger.current?.focus({ preventScroll: true })
          }
          return result
        } finally {
          setCatalogBusy(false)
        }
      }} />
  }

  function _projectItems(inSidebar: boolean) {
    return <ProjectOrder rows={rows} activePath={activePath} onReorder={onReorder} renderItem={(path, move, index) => <>
      <ActionMenuItem style={{ flex: 1, minWidth: 0, width: 'auto' }} data-project-option={path} title={path} aria-keyshortcuts={index < 9 ? `Alt+${index + 1}` : undefined} role="menuitemradio" checked={path === activePath} closeOnSelect={!inSidebar}
        data-dialog-autofocus={!inSidebar && index === 0 || undefined}
        icon={<span className="flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden="true"><ProjectIcon icon={icons[path] ?? 'i:folder'} size={16} /></span>}
        hint={index < 9 && <kbd className="whitespace-nowrap font-sans text-[11px]">Alt+{index + 1}</kbd>}
        onPointerEnter={() => { if (path !== activePath) onPreview?.(path) }} onFocus={() => { if (path !== activePath) onPreview?.(path) }}
        onClick={() => { if (mobile && !inSidebar) closeMenu(); if (path !== selectionPath) onActivate(path) }}
        onContextMenu={event => { if (canChangeIcon) { event.preventDefault(); openContextMenu(path, event.clientX, event.clientY, event.currentTarget) } }}
        onKeyDown={event => { if (onReorder && event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) { event.preventDefault(); event.stopPropagation(); move(event.key === 'ArrowUp' ? -1 : 1); return } if (canChangeIcon && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) { event.preventDefault(); const box = event.currentTarget.getBoundingClientRect(); openContextMenu(path, box.left, box.bottom, event.currentTarget) } }}>
        <span className="min-w-0 flex-1 text-left"><span className="block truncate">{labelOf(path)}</span>
          {(labels.get(labelOf(path)) ?? 0) > 1 && <span className="block truncate text-[10px] text-ink-muted">{path}</span>}
        </span>
      </ActionMenuItem>
      {inSidebar && canUseCommands && <CommandButtonMenu key={`${path}:${path === activePath ? activeWorkingPath : path}`} project={WORKSPACE_PROJECT}
        workspacePath={path === activePath ? activeWorkingPath ?? path : path} shortcutEnabled={path === activePath}
        title={`${labelOf(path)} · ${t('project.commands')}`} className="mew-project-command" />}
    </>} />
  }

  void _projectItems
  const mobileContents = <div id={panelId} data-mobile-project-panel inert={!active} aria-busy={!active || undefined} className="mew-project-sidebar-body min-h-0">
        <div className="mew-project-sidebar-heading">
          <Folder width={14} height={14} aria-hidden="true" />
          <h2 id={mobileTitleId} className="min-w-0 flex-1 truncate">{copy.title}</h2>
          <div className="mew-project-heading-add" inert={catalogBusy || undefined}>{projectAdd ?? <button type="button" aria-label={t('project.add')} data-tip={t('project.add')} onClick={() => { closeMenu(); onOpen() }}><Plus width={18} height={18} /></button>}</div>
          <PanelCloseButton disabled={catalogBusy} aria-label={`${copy.title} · ${t('common.close')}`} onClick={closeMenu} />
        </div>
        <div className={projectAdd ? 'mew-project-sidebar-content' : 'contents'}>
        <div ref={menuElement} data-project-list-scope="all" aria-label={t('project.choose')} className="mew-project-sidebar-list"
          onKeyDown={event => {
            if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
            const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-action-menu-item]:not(:disabled)'))
            const index = items.indexOf(document.activeElement as HTMLButtonElement)
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
              : event.key === 'ArrowDown' ? (index + 1) % items.length
              : event.key === 'ArrowUp' ? (index - 1 + items.length) % items.length : null
            if (next !== null) { event.preventDefault(); items[next]?.focus({ preventScroll: true }) }
          }}>
          {catalog()}
        </div>
        </div>
      </div>
  function handleMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement
    if (target instanceof HTMLInputElement) {
      if (event.key === 'ArrowDown' && !event.nativeEvent.isComposing) {
        const first = event.currentTarget.querySelector<HTMLButtonElement>('.mew-project-catalog-open:not(:disabled), [data-project-option]:not(:disabled), .mew-project-add-trigger:not(:disabled), [data-action-menu-item]:not(:disabled)')
        if (first) { event.preventDefault(); event.stopPropagation(); first.focus({ preventScroll: true }) }
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End' || event.key === ' ' || event.key === 'Enter' || event.key === 'ArrowUp') {
        event.stopPropagation()
      }
      return
    }
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.stopPropagation(); return }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.mew-project-catalog-open:not(:disabled), [data-project-option]:not(:disabled), .mew-project-add-trigger:not(:disabled), [data-action-menu-item]:not(:disabled)'))
    if (!items.length) return
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : event.key === 'ArrowDown' ? (index + 1) % items.length
      : (index <= 0 ? items.length - 1 : index - 1)
    event.preventDefault()
    event.stopPropagation()
    items[next]?.focus({ preventScroll: true })
  }

  const compactHost = view?.compact ? view.root.current?.closest<HTMLElement>('[data-project-panel]') : null

  return <>
    <div data-project-switcher-container className="flex h-full min-w-0 items-stretch">
      {canOpen || canChangeIcon ? <button ref={trigger} type="button" data-project-switcher data-current-project={activePath ?? ''}
        data-header-menu-trigger={canOpen && !sidebarEnabled || undefined}
        aria-keyshortcuts={canOpen ? 'Alt+P' : undefined}
        aria-label={canOpen ? `${label} — ${t('project.choose')}` : label} aria-haspopup={canOpen && !sidebarEnabled ? mobile ? 'dialog' : 'menu' : undefined} aria-expanded={canOpen ? sidebarEnabled ? showingSidebar : !!menu : undefined}
        aria-controls={sidebarEnabled && showingSidebar ? panelId : mobile && menu ? panelId : undefined}
        title={activePath ?? label} className="flex h-full min-w-0 select-none items-center gap-1.5 px-2.5 text-xs text-ink hover:bg-surface-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
        style={{ WebkitTouchCallout: 'none' }}
        onPointerEnter={prepareCatalog} onFocus={prepareCatalog}
        onClick={() => { if (Date.now() >= suppressClickUntil.current) openMenu() }}
        onContextMenu={event => { if (canChangeIcon && activePath) { event.preventDefault(); openContextMenu(activePath, event.clientX, event.clientY) } }}
        onKeyDown={event => {
          if ((event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) && canChangeIcon && activePath) {
            event.preventDefault(); const box = event.currentTarget.getBoundingClientRect(); openContextMenu(activePath, box.left, box.bottom)
          } else if (canOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); openMenu(true) }
        }}
        onPointerDown={event => {
          cancelHold()
          prepareCatalog()
          if (!canChangeIcon || !activePath || event.pointerType === 'mouse' || !event.isPrimary) return
          const path = activePath
          hold.current = { x: event.clientX, y: event.clientY, timer: setTimeout(() => {
            suppressClickUntil.current = Date.now() + 1000
            const box = trigger.current?.getBoundingClientRect()
            openContextMenu(path, box?.left ?? event.clientX, (box?.bottom ?? event.clientY) + 4)
          }, 550) }
        }}
        onPointerMove={event => { if (hold.current && Math.hypot(event.clientX - hold.current.x, event.clientY - hold.current.y) > 10) cancelHold() }}
        onPointerUp={cancelHold} onPointerCancel={cancelHold} onPointerLeave={cancelHold}>
        {content}
      </button> : <div data-project-switcher data-current-project={activePath ?? ''} title={activePath ?? label} className="flex h-full min-w-0 items-center gap-1.5 px-2.5 text-xs text-ink">{content}</div>}
    </div>
    {showingSidebar && sidebarHost && createPortal(<aside id={panelId} data-project-sidebar data-workspace-panel="projects" aria-label={copy.title}
      className="mew-project-sidebar mew-panel-surface bg-surface-deep" style={{ width: sidebarWidth }}>
      <div className="mew-project-sidebar-body">
        <div className="mew-project-sidebar-heading">
          <Folder width={14} height={14} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{copy.title}</span>
          <div className="mew-project-heading-add" inert={catalogBusy || undefined}>{projectAdd ?? <button type="button" aria-label={t('project.add')} data-tip={t('project.add')} onClick={onOpen}><Plus width={18} height={18} /></button>}</div>
          <PanelCloseButton disabled={catalogBusy} aria-label={`${copy.title} · ${t('common.close')}`} onClick={() => { onSidebarOpenChange?.(false); trigger.current?.focus({ preventScroll: true }) }} />
        </div>
        <div className={projectAdd ? 'mew-project-sidebar-content' : 'contents'}>
        <div ref={sidebarList} data-project-list-scope="all" aria-label={t('project.choose')} className="mew-project-sidebar-list"
          onKeyDown={event => {
            if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
              || !event.currentTarget.contains(event.target as Node)) return
            const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-project-option]'))
            const row = (event.target as Element).closest('[data-project-row]')
            const index = items.findIndex(item => row?.contains(item))
            if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
              const target = event.key === 'ArrowRight' ? row?.querySelector<HTMLButtonElement>('.mew-project-command') : items[index]
              if (target) { event.preventDefault(); target.focus() }
              return
            }
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
              : event.key === 'ArrowDown' ? (index + 1) % items.length
              : event.key === 'ArrowUp' ? (index - 1 + items.length) % items.length : null
            if (next !== null) { event.preventDefault(); items[next]?.focus({ preventScroll: true }) }
          }}>
          {catalog()}
        </div>
        </div>
      </div>
      <div role="separator" tabIndex={0} aria-label={t('project.resizeSidebar')} aria-orientation="vertical" aria-valuenow={sidebarWidth} aria-valuemin={200} aria-valuemax={360}
        className="mew-project-sidebar-resize" onPointerDown={onSidebarResize}
        onKeyDown={event => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') {
            event.preventDefault()
            onSidebarWidthChange?.(event.key === 'Home' ? 200 : event.key === 'End' ? 360 : sidebarWidth + (event.key === 'ArrowRight' ? 16 : -16))
          }
        }} />
    </aside>, sidebarHost)}
    {canOpen && !sidebarEnabled && menu && (mobile ? compactHost
      ? <ProjectSelectionFrame host={compactHost} labelledBy={mobileTitleId} onClose={closeMenu} restoreFocus={view?.restoreFocus} busy={catalogBusy}>{mobileContents}</ProjectSelectionFrame>
      : <DialogFrame labelledBy={mobileTitleId} onClose={closeMenu} busy={catalogBusy} size="settings" overlayClassName="mew-project-selection-overlay" className="mew-mobile-project-panel">{mobileContents}</DialogFrame> : <ActionMenu ref={element => { menuElement.current = element; setMenuNode(element); if (element) element.dataset.projectMenu = '' }} variant="header" autoFocus={false} x={menu.x} y={menu.y} label={t('project.choose')} trigger={trigger.current}
      outsideIgnore={() => deletingPath ? document.body : contextMenuElement.current ?? (menuElement.current?.querySelector('[data-project-add-inline] [aria-expanded="true"]') ? document.body : null)}
      onClose={() => { setContextMenu(null); setMenu(null) }}>
      <div className="mew-project-menu-content" onKeyDown={handleMenuKeyDown}>
        {catalog()}
        <ActionMenuSeparator />
        <div className="mew-project-menu-add">{projectAdd ?? <ActionMenuItem icon={<Plus />} onClick={onOpen}>{t('project.add')}</ActionMenuItem>}</div>
      </div>
    </ActionMenu>)}
    {contextMenu && canChangeIcon && <ActionMenu key="project-actions" x={contextMenu.x} y={contextMenu.y} label={displayNameOf(contextMenu.path)} ref={contextMenuElement} trigger={contextMenu.trigger}
      portalContainer={contextMenu.container} onClose={() => setContextMenu(null)}>
      <ActionMenuItem icon={<EditPencil />} onClick={() => editProject(contextMenu.path)}>{t('project.edit')}</ActionMenuItem>
      {canOpen && onRemove && paths.includes(contextMenu.path) && <ActionMenuItem icon={<Xmark />} onClick={() => onRemove(contextMenu.path)}>{deleteCopy.removeFromMine}</ActionMenuItem>}
      {canDelete && onDelete && <ActionMenuItem icon={<Trash />} danger onClick={() => setDeletingPath(contextMenu.path)}>{deleteCopy.remove}</ActionMenuItem>}
    </ActionMenu>}
    {deletingPath && canDelete && onDelete && <ProjectDeleteDialog key={deletingPath} path={deletingPath} onDelete={async (path, deleteFiles) => {
      let notified = false
      const notifyDeleted = () => { if (!notified) { notified = true; setDeletedProject({ path }) } }
      await onDelete(path, notifyDeleted, deleteFiles)
      notifyDeleted()
    }} onClose={() => setDeletingPath(null)} />}
    {editingPath && canChangeIcon && <DialogFrame labelledBy={iconTitleId} busy={savingName} onClose={() => setEditingPath(null)}>
      <div className="p-3">
        <div className="mb-2 flex items-center justify-between gap-2"><h2 id={iconTitleId} className="text-sm font-semibold text-ink">{t('project.editTitle')}</h2>
          <button type="button" disabled={savingName} onClick={() => setEditingPath(null)} className="flex h-6 w-6 items-center justify-center text-ink-secondary hover:text-ink disabled:opacity-40" aria-label={t('common.close')} data-tip={t('common.close')}><Xmark width={14} height={14} aria-hidden="true" /></button></div>
        {onNameChange && <form className="mb-3" onSubmit={event => { event.preventDefault(); void saveEditingName(true) }}>
          <label htmlFor={nameInputId} className="mb-1 block text-xs font-medium text-ink-secondary">{t('project.displayName')}</label>
          <div className="flex items-center gap-1.5">
            <input
              id={nameInputId}
              type="text"
              value={nameDraft}
              disabled={savingName}
              maxLength={120}
              placeholder={labelOf(editingPath)}
              autoComplete="off"
              spellCheck={false}
              onChange={event => setNameDraft(event.target.value)}
              className="h-8 min-w-0 flex-1 rounded border border-edge-strong bg-surface-deep px-2 text-xs text-ink placeholder:text-ink-secondary focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={savingName || (nameDraft.trim() || labelOf(editingPath)) === displayNameOf(editingPath)}
              className="inline-flex h-8 shrink-0 items-center justify-center rounded bg-accent px-2.5 text-xs font-medium text-ink-on-accent hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
            >
              {t('common.save')}
            </button>
          </div>
        </form>}
        {onNameChange && <p className="mb-1.5 text-xs font-medium text-ink-secondary">{t('project.icon')}</p>}
        <Suspense fallback={<div role="status" aria-label={t('common.loading')} className="h-52" />}>
          <IconPicker value={icons[editingPath] ?? ''} onChange={icon => {
            const target = editingPath
            const pendingName = onNameChange && (nameDraft.trim() || labelOf(target)) !== displayNameOf(target)
            onIconChange(target, icon)
            if (pendingName) void saveEditingName(true)
            else setEditingPath(null)
          }} />
        </Suspense>
      </div>
    </DialogFrame>}
  </>
}

function ProjectOrder({ rows, activePath, onReorder, renderItem }: {
  rows: ProjectHierarchyRow[]
  activePath: string | null
  onReorder?: (paths: string[]) => void
  renderItem: (path: string, move: (direction: number) => void, index: number) => React.ReactNode
}) {
  const { t } = useI18n()
  function reorder(from: number, to: number) {
    if (!onReorder || from === to || to < 0 || to >= rows.length) return
    const next = rows.map(row => row.path)
    next.splice(to, 0, next.splice(from, 1)[0])
    onReorder(next)
  }
  const drag = useDragReorder({ axis: 'y', handleOnly: true, onReorder: reorder })
  return rows.map(({ path, depth, index }, visualIndex) => {
    const { ref, ...handleProps } = drag.getItemProps(visualIndex)
    return <div key={path} ref={ref} role="none" data-project-row={path} data-project-depth={depth} data-active={path === activePath || undefined} style={{ paddingLeft: Math.min(depth, 5) * 12 }} className={`mew-sortable-menu-row ${drag.dragIndex === visualIndex ? 'opacity-60' : ''}`}>
      {onReorder && rows.length > 1 && <MenuReorderHandle {...handleProps}
        data-project-drag-handle={path} aria-label={`${labelOf(path)} · ${t('project.reorder')}`} data-tip={t('project.reorder')}
        onClick={event => { event.stopPropagation(); drag.consumeClick() }}
        onMove={direction => reorder(index, index + direction)} />}
      {renderItem(path, direction => reorder(index, index + direction), index)}
    </div>
  })
}
