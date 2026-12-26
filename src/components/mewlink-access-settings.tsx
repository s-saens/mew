import { useEffect, useState } from 'react'
import { Link, NavArrowDown, NavArrowRight, Xmark } from 'iconoir-react'
import { uiText } from '@mew/ui/i18n-core'
import type { MewlinkAccessOverview, MewlinkIdentityLink } from '../../shared/mewlink-identity.ts'
import { mewFetch } from '../utils/remote-transport.ts'

export function MewlinkAccessSettings({ email, revision, onUnlinked }: {
  email: string
  revision: number
  onUnlinked: () => void
}) {
  const [open, setOpen] = useState(false)
  return <details className="overflow-hidden rounded-xl border border-edge bg-surface-raised text-sm" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-2 font-medium text-ink transition-colors select-none hover:bg-surface-hover [&::-webkit-details-marker]:hidden">
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-edge bg-surface text-ink-secondary" aria-hidden="true">
          <Link width={14} height={14} />
        </span>
        <span className="truncate font-semibold text-ink-bright">{uiText('연결된 Mewlink 계정')}</span>
      </span>
      <span className="shrink-0 text-ink-secondary" aria-hidden="true">
        {open ? <NavArrowDown width={15} height={15} /> : <NavArrowRight width={15} height={15} />}
      </span>
    </summary>
    {open && <div className="border-t border-edge px-3 py-2"><LinkedIdentities key={revision} email={email} onUnlinked={onUnlinked} /></div>}
  </details>
}

function LinkedIdentities({ email, onUnlinked }: { email: string; onUnlinked: () => void }) {
  const [links, setLinks] = useState<MewlinkIdentityLink[] | null>(null)
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    void mewFetch('/api/admin/mewlink', { signal: controller.signal }).then(async response => {
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || uiText('Mewlink 계정 접근을 불러오지 못했습니다.'))
      if (!controller.signal.aborted) setLinks((result as MewlinkAccessOverview).links.filter(link => link.accountId === email))
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : uiText('Mewlink 계정 접근을 불러오지 못했습니다.'))
    })
    return () => controller.abort()
  }, [email])

  async function unlink(link: MewlinkIdentityLink) {
    setError('')
    setBusy(true)
    try {
      const response = await mewFetch(`/api/admin/mewlink/links/${encodeURIComponent(link.id)}`, { method: 'DELETE' })
      if (!response.ok) throw new Error((await response.json()).error || uiText('Mewlink 계정 접근을 변경하지 못했습니다.'))
      setLinks(current => current?.filter(item => item.id !== link.id) ?? null)
      setConfirming(null)
      onUnlinked()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : uiText('Mewlink 계정 접근을 변경하지 못했습니다.'))
    } finally { setBusy(false) }
  }

  return <div className="flex flex-col gap-1.5">
    {error && <p role="alert" className="py-1 text-xs text-danger-ink">{error}</p>}
    {!links && !error && <p role="status" className="py-1 text-xs text-ink-secondary">{uiText('불러오는 중…')}</p>}
    {links?.length === 0 && <p className="py-1 text-xs text-ink-secondary">{uiText('연결된 Mewlink 계정이 없습니다.')}</p>}
    {links?.map(link => <div key={link.id} className="rounded-lg border border-edge bg-surface px-2.5 py-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-ink">{link.identity.displayName}</div>
          <div className="truncate text-xs text-ink-secondary">{link.identity.provider}{link.identity.username ? ` · ${link.identity.username}` : ''}</div>
        </div>
        <button type="button" disabled={busy} onClick={() => setConfirming(link.id)} data-tip={uiText('연결 해제')}
          aria-label={uiText('{name} Mewlink 연결 해제', { name: link.identity.displayName })} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-danger-surface hover:text-danger-ink disabled:opacity-40"><Xmark width={15} height={15} aria-hidden="true" /></button>
      </div>
      {confirming === link.id && <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-edge pt-2">
        <span className="text-xs text-ink-secondary">{uiText('연결을 해제하면 이 계정의 Mewlink 접속이 종료됩니다.')}</span>
        <div className="flex items-center gap-1.5">
          <button type="button" disabled={busy} onClick={() => void unlink(link)} className="rounded-lg bg-danger px-2.5 py-1 text-xs font-medium text-ink-on-danger transition-colors hover:bg-danger-strong disabled:opacity-40">{uiText('연결 해제')}</button>
          <button type="button" disabled={busy} onClick={() => setConfirming(null)} aria-label={uiText('연결 해제 취소')} data-tip={uiText('취소')} className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-secondary hover:bg-surface-hover"><Xmark width={15} height={15} aria-hidden="true" /></button>
        </div>
      </div>}
    </div>)}
  </div>
}
