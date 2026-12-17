import { useEffect, useRef, useState, type SVGProps } from 'react'
import { EditPencil, Eye, Link } from 'iconoir-react'
import { ActionMenuItem } from '@mew/ui'
import type { PublicShare, PublicShareMode, PublicShareSetting } from '../../shared/public-share'
import { fetchPublicShare, setPublicShare } from '../api/public-shares'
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
  const [error, setError] = useState<'load' | 'save' | null>(null)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  useEffect(() => {
    if (!expanded || current !== undefined) return
    const controller = new AbortController()
    void fetchPublicShare(project, path, controller.signal)
      .then(share => setCurrent(share?.mode ?? 'off'), () => { if (!controller.signal.aborted) setError('load') })
    return () => controller.abort()
  }, [expanded, current, project, path])

  async function apply(next: PublicShareSetting, descendants: boolean) {
    if (saving || current === undefined || next === current && !descendants) return
    setSaving(true); setError(null)
    try {
      const share = await setPublicShare(project, path, next, undefined, descendants)
      if (!mounted.current) return
      setCurrent(share?.mode ?? 'off')
      onChanged(share)
    } catch { if (mounted.current) setError('save') }
    finally { if (mounted.current) setSaving(false) }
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
    {onCopyLink && current !== undefined && current !== 'off' && <ActionMenuItem icon={<Link />} onClick={onCopyLink}>{copy.copyLink}</ActionMenuItem>}
    {error && <p role="alert" className="px-2 pb-1 text-xs text-danger">{error === 'load' ? copy.loadFailed : copy.saveFailed}</p>}
  </div>
}

function SubtreeIcon(props: SVGProps<SVGSVGElement>) {
  return <svg width="1.5em" height="1.5em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" {...props}>
    <rect x="3" y="3" width="7" height="5" rx="1" /><rect x="14" y="10" width="7" height="5" rx="1" /><rect x="14" y="17" width="7" height="4" rx="1" />
    <path d="M6.5 8v11H14M6.5 12.5H14" />
  </svg>
}
