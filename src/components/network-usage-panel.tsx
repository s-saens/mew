import { useId, useSyncExternalStore } from 'react'
import { useUiLocale } from '@mew/ui/i18n'
import { uiText } from '@mew/ui/i18n-core'
import { ArrowDown, ArrowUp } from 'iconoir-react'
import { networkUsage } from '../utils/network-usage.ts'
import { formatNetworkBytes } from '../utils/network-format.ts'

const formatBytes = (bytes: number) => formatNetworkBytes(bytes).replace(/^(\d+) /, '$1.0 ')

export function NetworkUsagePanel() {
  useUiLocale()
  const usage = useSyncExternalStore(networkUsage.subscribe, networkUsage.getSnapshot)
  const titleId = useId()
  const received = usage.other.received, sent = usage.other.sent
  const rate = { received: usage.rate.other.received, sent: usage.rate.other.sent }
  const rows = [
    { name: uiText('네트워크 속도'), values: rate, unit: '/s' },
    { name: uiText('누적 사용량'), values: { received, sent }, unit: '' },
  ]
  return <section aria-labelledby={titleId} className="mt-4 border-t border-edge pt-3">
    <table aria-labelledby={titleId} className="w-full text-xs tabular-nums">
      <thead><tr className="text-ink-secondary">
        <th scope="col" className="pb-1.5 text-left"><h3 id={titleId} className="text-sm font-semibold text-ink">{uiText('네트워크 사용량')}</h3></th>
        <th scope="col" className="pb-1.5 pl-2 text-right font-normal"><span className="inline-flex items-center gap-1"><ArrowUp width={12} height={12} aria-hidden="true" />{uiText('업로드')}</span></th>
        <th scope="col" className="pb-1.5 pl-2 text-right font-normal"><span className="inline-flex items-center gap-1"><ArrowDown width={12} height={12} aria-hidden="true" />{uiText('다운로드')}</span></th>
      </tr></thead>
      <tbody>{rows.map(row => <tr key={row.name} className="border-t border-edge">
        <th scope="row" className="py-1.5 text-left font-normal text-ink-secondary">{row.name}</th>
        <td className="whitespace-nowrap py-1.5 pl-2 text-right text-ink">{formatBytes(row.values.sent)}{row.unit}</td>
        <td className="whitespace-nowrap py-1.5 pl-2 text-right text-ink">{formatBytes(row.values.received)}{row.unit}</td>
      </tr>)}</tbody>
    </table>
    <p className="mt-1 text-[11px] leading-5 text-ink-secondary">{uiText('현재 탭을 연 이후의 추정치입니다. 새로고침하면 초기화됩니다.')}</p>
  </section>
}
