import { useEffect, useRef, useState, type SVGProps } from 'react'
import { EditPencil, Eye } from 'iconoir-react'
import { ActionMenuItem } from '@mew/ui'
import type { PublicShare, PublicShareMode, PublicShareSetting } from '../../shared/public-share'
import { fetchPublicShare, setPublicShare } from '../api/public-shares'
import { useI18n } from '../i18n'
import { publicShareCopy } from './public-share-copy'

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

/** "Publishing" context-menu entry that expands in place into private / view / edit choices. */
export function PublishingMenuItem({ project, path, mode, onChanged }: {
  project: string
  path: string
  /** Known mode from the tree, or undefined while it is unknown. */
  mode: PublicShareSetting | undefined
  onChanged: (share: PublicShare | null) => void
}) {
  const { locale } = useI18n()
  const copy = publicShareCopy[locale]
  const [expanded, setExpanded] = useState(false)
  const [current, setCurrent] = useState<PublicShareSetting | undefined>(mode)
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

  async function choose(next: PublicShareSetting) {
    if (saving || current === undefined || next === current) return
    setSaving(true); setError(null)
    try {
      const share = await setPublicShare(project, path, next)
      if (!mounted.current) return
      setCurrent(share?.mode ?? 'off')
      onChanged(share)
    } catch { if (mounted.current) setError('save') }
    finally { if (mounted.current) setSaving(false) }
  }

  if (!expanded) {
    const Icon = ICONS[current ?? 'off']
    return <ActionMenuItem icon={<Icon />} closeOnSelect={false} aria-haspopup="true" aria-expanded={false} onClick={() => setExpanded(true)}>{copy.title}</ActionMenuItem>
  }
  return <div role="group" aria-label={copy.title} aria-busy={saving || current === undefined || undefined}>
    <div className="flex">
      {MODES.map(choice => {
        const Icon = ICONS[choice]
        return <ActionMenuItem key={choice} role="menuitemradio" checked={current === choice} closeOnSelect={false} disabled={saving || current === undefined}
          aria-label={copy[choice]} data-tip={copy[choice]} autoFocus={current === choice} style={{ justifyContent: 'center' }}
          icon={<Icon />} onClick={() => void choose(choice)} />
      })}
    </div>
    {error && <p role="alert" className="px-2 pb-1 text-xs text-danger">{error === 'load' ? copy.loadFailed : copy.saveFailed}</p>}
  </div>
}
