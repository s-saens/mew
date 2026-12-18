import { useEffect, useRef, useState, type FormEvent, type SVGProps } from 'react'
import { Check, Copy, EditPencil, Eye, Link } from 'iconoir-react'
import { ActionMenu, ActionMenuItem, LoadingIndicator } from '@mew/ui'
import type { PublicShare, PublicShareMode, PublicShareSetting } from '../../shared/public-share'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { publicShareUrl } from '../utils/public-share-url'
import { ApiResponseError } from '../api/response'
import { useI18n } from '../i18n'
import { publicShareCopy } from './public-share-copy'
import './public-share-controls.css'

/** Iconoir has no crossed-out eye; this keeps its stroke style for the private choice. */
export function EyeOff(props: SVGProps<SVGSVGElement>) {
  return <svg width="1.5em" height="1.5em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" {...props}>
    <path d="M3 13c3.6-8 14.4-8 18 0" /><path d="M12 17a3 3 0 1 1 0-6 3 3 0 0 1 0 6Z" /><path d="M4 4l16 16" />
  </svg>
}

const MODES = ['off', 'view', 'edit'] as const
const ICONS = { off: EyeOff, view: Eye, edit: EditPencil }

export function PublicShareBadge({ mode, className = '' }: { mode?: PublicShareMode; className?: string }) {
  const { locale } = useI18n()
  if (!mode) return null
  const label = publicShareCopy[locale][mode === 'edit' ? 'editBadge' : 'viewBadge']
  const Icon = ICONS[mode]
  return <span role="img" aria-label={label} data-tip={label} data-public-share={mode} className={`inline-flex shrink-0 items-center text-ink-secondary ${className}`}>
    <Icon width={13} height={13} aria-hidden="true" />
  </span>
}

export function EditorPublishingButton({ project, path, className, onNotice }: {
  project: string
  path: string
  className: string
  onNotice: (message: string) => void
}) {
  const { locale } = useI18n()
  const label = publicShareCopy[locale].title
  const [anchor, setAnchor] = useState<{ x: number; y: number; trigger: HTMLButtonElement } | null>(null)
  return <>
    <button type="button" className={className} data-editor-publishing aria-label={label} data-tip={label}
      aria-haspopup="menu" aria-expanded={!!anchor} onClick={event => {
        const trigger = event.currentTarget
        const rect = trigger.getBoundingClientRect()
        setAnchor(anchor ? null : { x: rect.left + rect.width / 2 - 130, y: rect.bottom + 4, trigger })
      }}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
        <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    </button>
    {anchor && <ActionMenu {...anchor} label={label} onClose={() => setAnchor(null)} outsideIgnore={() => anchor.trigger}>
      <PublishingPanel project={project} path={path} onNotice={onNotice} />
    </ActionMenu>}
  </>
}

function EditorPublicLink({ share, onNotice }: { share: PublicShare; onNotice: (message: string) => void }) {
  const { locale } = useI18n()
  const copy = publicShareCopy[locale]
  let url: string, display: string
  try { url = publicShareUrl(share.url); display = decodeURI(url) }
  catch { return <span role="alert" className="text-xs text-danger">{copy.linkUnavailable}</span> }
  async function copyLink() {
    try { await navigator.clipboard.writeText(url); onNotice(copy.copied) }
    catch { onNotice(`${copy.copyFailed} ${url}`) }
  }
  return <ActionMenuItem icon={<Copy />} aria-label={copy.copyLink} data-tip={copy.copyLink} onClick={() => void copyLink()}>
    <span className="mew-publishing-full-url">{display}</span>
  </ActionMenuItem>
}

type PublicationTarget = { project: string; path: string }
type ExplorerPublishingOptions = {
  /** Known mode from the tree, or undefined while it is unknown. */
  mode: PublicShareSetting | undefined
  /** Folders and pages with children can apply the choice to every nested item. */
  folder?: boolean
  onChanged: (share: PublicShare | null) => void
  onCopyLink?: () => void
}

export function PublishingMenuItem(props: PublicationTarget & ExplorerPublishingOptions) {
  const { locale } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const Icon = ICONS[props.mode ?? 'off']
  return expanded ? <PublishingPanel {...props} />
    : <ActionMenuItem icon={<Icon />} closeOnSelect={false} aria-expanded={false} onClick={() => setExpanded(true)}>{publicShareCopy[locale].title}</ActionMenuItem>
}

type PublishingPanelProps = PublicationTarget & Partial<ExplorerPublishingOptions> & {
  onNotice?: (message: string) => void
}

function PublishingPanel({ project, path, mode, folder = false, onChanged, onCopyLink, onNotice }: PublishingPanelProps) {
  const { locale, t } = useI18n()
  const { fetchPublicShare, setPublicShare, setPublicShareName } = useWorkspaceApi()
  const copy = publicShareCopy[locale]
  const [current, setCurrent] = useState<PublicShareSetting | undefined>(mode)
  const [cascade, setCascade] = useState(false)
  const [saving, setSaving] = useState(false)
  const [share, setShare] = useState<PublicShare | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  const [error, setError] = useState<'load' | 'save' | 'nameTaken' | 'nameReserved' | 'nameInvalid' | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    const controller = new AbortController()
    void fetchPublicShare(project, path, controller.signal).then(found => {
      if (controller.signal.aborted) return
      setShare(found)
      setCurrent(found?.mode ?? 'off')
    }, () => { if (!controller.signal.aborted) setError('load') })
    return () => { mounted.current = false; controller.abort() }
  }, [fetchPublicShare, project, path])

  async function apply(next: PublicShareSetting, descendants: boolean) {
    if (saving || current === undefined || next === current && !descendants) return
    setSaving(true); setError(null)
    try {
      const saved = await setPublicShare(project, path, next, undefined, descendants)
      if (!mounted.current) return
      setShare(saved)
      setCurrent(saved?.mode ?? 'off')
      if (!saved) setNaming(null)
      onChanged?.(saved)
    } catch { if (mounted.current) setError('save') }
    finally { if (mounted.current) setSaving(false) }
  }
  async function saveName(event: FormEvent) {
    event.preventDefault()
    if (saving || naming === null) return
    setSaving(true); setError(null)
    try {
      const saved = await setPublicShareName(project, path, naming.trim() || null)
      if (!mounted.current) return
      setShare(saved); setNaming(null)
      onChanged?.(saved)
    } catch (failure) {
      if (!mounted.current) return
      const code = failure instanceof ApiResponseError ? failure.code : undefined
      setError(code === 'name-taken' ? 'nameTaken' : code === 'name-reserved' ? 'nameReserved' : code === 'name-invalid' ? 'nameInvalid' : 'save')
    } finally { if (mounted.current) setSaving(false) }
  }
  function toggleCascade() {
    const next = !cascade
    setCascade(next)
    // Turning it on applies the current choice to the subtree right away.
    if (next && current !== undefined) void apply(current, true)
  }

  const busy = saving || current === undefined
  return <div className="mew-publishing" data-editor-panel={onNotice ? '' : undefined} role="group" aria-label={copy.title} aria-busy={busy || undefined}>
    {onNotice && <div className="mew-publishing-heading">
      <span>{copy.title}</span>
      <span aria-live="polite">{current && copy[current]}</span>
    </div>}
    {current === undefined
      ? !error && <div className="flex h-8 items-center justify-center" role="status"><LoadingIndicator size={16} /></div>
      : <div className="mew-publishing-choices">
          {MODES.map(choice => {
            const Icon = ICONS[choice]
            return <ActionMenuItem key={choice} role="menuitemradio" checked={current === choice} closeOnSelect={false} disabled={busy}
              aria-label={copy[choice]} data-tip={copy[choice]} autoFocus={current === choice} style={{ justifyContent: 'center' }}
              icon={<Icon />} onClick={() => void apply(choice, cascade)} />
          })}
        </div>}
    {folder && <ActionMenuItem role="menuitemcheckbox" checked={cascade} closeOnSelect={false} disabled={busy} data-publishing-cascade
      icon={<SubtreeIcon />} hint={<span className="mew-publishing-switch" aria-hidden="true" />} onClick={toggleCascade}>{copy.descendants}</ActionMenuItem>}
    {share && current !== 'off' && (naming === null
      ? <div className="mew-publishing-address">
        {onNotice && <EditorPublicLink share={share} onNotice={onNotice} />}
        {onCopyLink && <ActionMenuItem icon={<Link />} hint={<span className="mew-publishing-url" data-tip={decodeURIComponent(share.url)}>{decodeURIComponent(share.url)}</span>} onClick={onCopyLink}>{copy.copyLink}</ActionMenuItem>}
        <ActionMenuItem icon={<EditPencil />} closeOnSelect={false} aria-label={copy.editAddress} data-tip={copy.editAddress}
          onClick={() => { setError(null); setNaming(share.name ?? '') }} />
      </div>
      : <form className="mew-publishing-name" onSubmit={event => void saveName(event)}>
        <span aria-hidden="true">/</span>
        {/* Keys stay in the field; Escape still closes the menu through the overlay's capture handler. */}
        <input autoFocus value={naming} maxLength={64} disabled={saving} aria-label={copy.addressName} placeholder={share.code ?? copy.addressPlaceholder}
          aria-describedby={share.mode === 'edit' ? 'mew-publishing-guessable' : undefined}
          onChange={event => setNaming(event.target.value.toLowerCase())} onKeyDown={event => event.stopPropagation()} />
        <button type="submit" disabled={saving} aria-label={t('common.save')} data-tip={t('common.save')} className="shrink-0 rounded p-1 text-accent hover:bg-surface-hover">
          <Check width={16} height={16} aria-hidden />
        </button>
      </form>)}
    {naming && share?.mode === 'edit' && <p id="mew-publishing-guessable" className="px-2 pb-1 text-xs text-ink-secondary">{copy.guessable}</p>}
    {error && <p role="alert" className="px-2 pb-1 text-xs text-danger">{error === 'load' ? copy.loadFailed : error === 'save' ? copy.saveFailed : copy[error]}</p>}
  </div>
}

function SubtreeIcon(props: SVGProps<SVGSVGElement>) {
  return <svg width="1.5em" height="1.5em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" {...props}>
    <rect x="3" y="3" width="7" height="5" rx="1" /><rect x="14" y="10" width="7" height="5" rx="1" /><rect x="14" y="17" width="7" height="4" rx="1" />
    <path d="M6.5 8v11H14M6.5 12.5H14" />
  </svg>
}
