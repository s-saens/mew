import { useEffect, useRef, useState } from 'react'
import { uiText } from '@mew/ui/i18n-core'
import type { DictationSettings as Settings, DictationStatus } from '../../shared/dictation'
import { mewFetch } from '../utils/remote-transport'
import { DictationLanguageField, SettingsSelectRow, settingsGroup } from './language-settings'

const hint = 'text-xs text-ink-muted'
const size = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`

async function request(settings?: Settings): Promise<DictationStatus> {
  const response = await mewFetch('/api/dictation/settings', settings
    ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings) }
    : { cache: 'no-store' })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
  return body
}

function gpuHint({ name, problem, bytes }: DictationStatus['gpu'], chosen: boolean): string | null {
  if (problem === 'platform') return uiText('GPU는 Linux와 WSL의 NVIDIA 그래픽카드에서만 쓸 수 있습니다.')
  if (problem === 'missing') return uiText('NVIDIA 그래픽카드를 찾지 못했습니다.')
  if (problem === 'old') return uiText('{p0}: GTX 16 시리즈 이상과 드라이버 580 이상이 필요합니다.', { p0: name })
  return bytes && !chosen ? uiText('{p0}에서 실행하려면 {p1}를 더 내려받습니다.', { p0: name, p1: size(bytes) }) : null
}

/** The spoken language of this browser, and the models and device that every speaker on the server shares. */
export function DictationSettings({ portalContainer }: { portalContainer: HTMLElement | null }) {
  const [status, setStatus] = useState<DictationStatus | null>(null)
  const [saving, setSaving] = useState(false), [error, setError] = useState('')
  const mounted = useRef(true)
  const run = (settings?: Settings) => request(settings)
    .then(next => { if (mounted.current) { setStatus(next); setError('') } })
    .catch(cause => { if (mounted.current) setError(cause instanceof Error ? cause.message : uiText('저장하지 못했습니다')) })
  useEffect(() => {
    mounted.current = true
    void run()
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    if (!status?.downloads.some(({ state }) => typeof state === 'number')) return
    const timer = setTimeout(() => void run(), 1000)
    return () => clearTimeout(timer)
  }, [status])

  function save(change: Partial<Settings>) {
    if (!status || saving) return
    setSaving(true)
    void run({ ...status.settings, ...change }).finally(() => { if (mounted.current) setSaving(false) })
  }

  const settings = status?.settings
  const failed = status?.gpu.failed || status?.downloads.some(({ state }) => state === 'failed')
  const missing = status?.downloads.some(({ state }) => state === 'missing')
  const device = status && gpuHint(status.gpu, settings?.device === 'gpu')
  return <div className="flex flex-col gap-3">
    <div className={settingsGroup}><DictationLanguageField label={uiText('말하는 언어')} portalContainer={portalContainer} /></div>
    {status && !status.supported && <p className={`${settingsGroup} ${hint}`}>{uiText('Mew가 실행 중인 기기에서 음성 인식을 지원하지 않습니다.')}</p>}
    {status?.supported && settings && <>
      <div className={settingsGroup}>
        <SettingsSelectRow label={uiText('보정 모델')} value={settings.correction} disabled={saving} portalContainer={portalContainer} onChange={value => save({ correction: value as Settings['correction'] })}
          options={[{ value: 'cohere-nano', label: uiText('{p0} (추천)', { p0: 'Cohere Nano' }) }, { value: 'qwen3-asr', label: 'Qwen3-ASR' }, { value: 'off', label: uiText('보정 안 함') }]} />
        {settings.correction === 'qwen3-asr' && <p className={hint}>{uiText('러시아어, 튀르키예어, 힌디어도 보정합니다. 숫자는 말한 대로 풀어 씁니다.')}</p>}
        <SettingsSelectRow label={uiText('실시간 인식 장치')} value={settings.device} disabled={saving} portalContainer={portalContainer} onChange={value => save({ device: value as Settings['device'] })}
          options={[{ value: 'cpu', label: uiText('CPU만 사용') }, { value: 'gpu', label: 'GPU', disabled: status.gpu.problem !== null }]} />
        {device && <p className={hint}>{device}</p>}
        {settings.device === 'gpu' && status.gpu.failed && <p role="alert" className="text-xs text-danger-ink">{uiText('GPU에서 실행하지 못해 CPU를 쓰고 있습니다.')}</p>}
      </div>
      <div role="group" aria-label={uiText('모델')} className={settingsGroup}>
        <div className="text-xs font-semibold">{uiText('모델')}</div>
        {status.downloads.map(({ label, bytes, state }) => <div key={label} className="flex items-baseline gap-3 text-xs">
          <span className="min-w-0 flex-1 text-ink-secondary">{label}</span>
          <span className={`shrink-0 tabular-nums ${state === 'failed' ? 'text-danger-ink' : 'text-ink-muted'}`}>
            {state === 'installed' ? uiText('설치됨') : state === 'failed' ? uiText('받기 실패') : state === 'missing' ? size(bytes) : `${state}% / ${size(bytes)}`}
          </span>
        </div>)}
        {(failed || missing) && <button type="button" disabled={saving} onClick={() => save({})}
          className="min-h-7 self-start rounded border border-edge-strong px-2 text-xs text-ink-secondary hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 pointer-coarse:min-h-11">
          {failed ? uiText('다시 시도') : uiText('다운로드')}
        </button>}
      </div>
    </>}
    {error && <p role="alert" className="select-text text-xs text-danger-ink">{error}</p>}
  </div>
}
