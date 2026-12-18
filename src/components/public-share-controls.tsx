import { useEffect, useRef, useState, type FormEvent, type SVGProps } from 'react'
import { EditPencil, Eye, Link } from 'iconoir-react'
import { ActionMenuItem } from '@mew/ui'
import type { PublicShare, PublicShareMode, PublicShareSetting } from '../../shared/public-share'
import { fetchPublicShare, setPublicShare, setPublicShareName } from '../api/public-shares'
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

/** "Publishing" context-menu entry that expands in place into a grouped panel:
 *  private / view / edit choices, an optional subtree switch, and link copying. */
export function PublishingMenuItem({ project, path, mode, folder = false, onChanged, onCopyLink }: {
  project: string
  path: string
  /** Known mode from the tree, or undefined while it is unknown. */
  mode: PublicShareSetting | undefined
  /** Folders and pages with children can apply the choice to every nested item. */
  folder?: boolean
  onChanged: (share: PublicShare | null) => void
  onCopyLink?: () => void
}) {
  const { locale } = useI18n()
  const copy = publicShareCopy[locale]
  const [expanded, setExpanded] = useState(false)
  const [current, setCurrent] = useState<PublicShareSetting | undefined>(mode)
  const [cascade, setCascade] = useState(false)
  const [saving, setSaving] = useState(false)
  const [share, setShare] = useState<PublicShare | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  const [error, setError] = useState<'load' | 'save' | 'nameTaken' | 'nameReserved' | 'nameInvalid' | null>(null)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  useEffect(() => {
    if (!expanded) return
    const controller = new AbortController()
    void fetchPublicShare(project, path, controller.signal).then(found => {
      setShare(found)
      setCurrent(found?.mode ?? 'off')
    }, () => { if (!controller.signal.aborted) setError('load') })
    return () => controller.abort()
  }, [expanded, project, path])

  async function apply(next: PublicShareSetting, descendants: boolean) {
    if (saving || current === undefined || next === current && !descendants) return
    setSaving(true); setError(null)
    try {
      const saved = await setPublicShare(project, path, next, undefined, descendants)
      if (!mounted.current) return
      setShare(saved)
      setCurrent(saved?.mode ?? 'off')
      onChanged(saved)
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
      onChanged(saved)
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

  if (!expanded) {
    const Icon = ICONS[current ?? 'off']
    return <ActionMenuItem icon={<Icon />} closeOnSelect={false} aria-expanded={false} onClick={() => setExpanded(true)}>{copy.title}</ActionMenuItem>
  }
  const busy = saving || current === undefined
  return <div className="mew-publishing" role="group" aria-label={copy.title} aria-busy={busy || undefined}>
    <div className="mew-publishing-choices">
      {MODES.map(choice => {
        const Icon = ICONS[choice]
        return <ActionMenuItem key={choice} role="menuitemradio" checked={current === choice} closeOnSelect={false} disabled={busy}
          aria-label={copy[choice]} data-tip={copy[choice]} autoFocus={current === choice} style={{ justifyContent: 'center' }}
          icon={<Icon />} onClick={() => void apply(choice, cascade)} />
      })}
    </div>
    {folder && <ActionMenuItem role="menuitemcheckbox" checked={cascade} closeOnSelect={false} disabled={busy} data-publishing-cascade
      icon={<SubtreeIcon />} hint={<span className="mew-publishing-switch" aria-hidden="true" />} onClick={toggleCascade}>{copy.descendants}</ActionMenuItem>}
    {share && current !== 'off' && (naming === null
      ? <div className="mew-publishing-address">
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
