import { shortestQuota } from '../../shared/agent-quota'
import { useRuntimeStatuses } from '../hooks/use-runtime-statuses'
import { useI18n } from '../i18n'
import { quotaLabel, statusRuntimes } from '../utils/agent-usage'
import { runtimeOf } from './agentRuntimes'

/**
 * A runtime's icon, filled from the bottom to its remaining subscription quota. Every place that shows quota on an icon uses this.
 * Runtimes without a readable subscription, and API key connections, keep the plain icon.
 */
export function RuntimeQuotaIcon({ runtime, account, model, enabled = true }: {
  runtime: string
  account: string
  /** Display name of the selected model, for providers that limit groups of models. */
  model?: string | null
  /** Off while hidden, so the shared model does not refresh for a view nobody sees. */
  enabled?: boolean
}) {
  const { locale } = useI18n()
  const { now, statusOf } = useRuntimeStatuses(account, [runtime], enabled)
  const { Glyph, label: name } = runtimeOf(runtime)
  const status = statusOf(runtime)
  if (!statusRuntimes.has(runtime) || status?.authentication === 'api_key') return <Glyph />
  const quota = shortestQuota(status?.quota ?? [], now, model)
  const label = `${name} · ${quotaLabel(locale, quota)}`
  return <span data-quota-glyph role={quota ? 'meter' : 'img'} aria-label={label} data-tip={label} className="quota-glyph-gauge"
    aria-valuemin={quota ? 0 : undefined} aria-valuemax={quota ? 100 : undefined}
    aria-valuenow={quota ? Math.floor(quota.remainingPercent) : undefined} aria-valuetext={quota ? label : undefined}>
    <Glyph />
    {quota && <span aria-hidden="true" className="absolute inset-0 flex text-accent" style={{ clipPath: `inset(${100 - quota.remainingPercent}% 0 0)` }}><Glyph /></span>}
  </span>
}
