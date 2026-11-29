import { useEffect, useState } from 'react'
import { Xmark } from 'iconoir-react'
import { uiText } from '@mew/ui/i18n-core'
import type { MewlinkAccessOverview, MewlinkIdentityLink } from '../../shared/mewlink-identity.ts'
import { mewFetch } from '../utils/remote-transport.ts'

export function MewlinkAccessSettings({ email, revision, onUnlinked }: {
  email: string
  revision: number
  onUnlinked: () => void
}) {
  const [open, setOpen] = useState(false)
  return <details className="mb-3 border-t border-edge pt-2 text-sm" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium text-ink">{uiText('연결된 Mewlink 계정')}</summary>
    {open && <LinkedIdentities key={revision} email={email} onUnlinked={onUnlinked} />}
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

  return <>
    {error && <p role="alert" className="py-1 text-danger">{error}</p>}
    {!links && !error && <p role="status" className="py-1 text-ink-secondary">{uiText('불러오는 중…')}</p>}
    {links?.length === 0 && <p className="py-1 text-ink-secondary">{uiText('연결된 Mewlink 계정이 없습니다.')}</p>}
    {links?.map(link => <div key={link.id} className="py-1">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 break-words">{link.identity.displayName} · {link.identity.provider}{link.identity.username && ` · ${link.identity.username}`}</span>
        <button type="button" disabled={busy} onClick={() => setConfirming(link.id)} data-tip={uiText('연결 해제')}
          aria-label={uiText('{name} Mewlink 연결 해제', { name: link.identity.displayName })} className="shrink-0 rounded p-1 text-ink-secondary hover:bg-surface-raised disabled:opacity-40"><Xmark width={16} height={16} aria-hidden="true" /></button>
      </div>
      {confirming === link.id && <div className="flex flex-wrap items-center gap-2">
        <span>{uiText('연결을 해제하면 이 계정의 Mewlink 접속이 종료됩니다.')}</span>
        <button type="button" disabled={busy} onClick={() => void unlink(link)} className="rounded bg-accent px-2 py-1 text-ink-on-accent">{uiText('연결 해제')}</button>
        <button type="button" disabled={busy} onClick={() => setConfirming(null)} aria-label={uiText('연결 해제 취소')} data-tip={uiText('취소')} className="rounded p-1 text-ink-secondary hover:bg-surface-raised"><Xmark width={16} height={16} aria-hidden="true" /></button>
      </div>}
    </div>)}
  </>
}
