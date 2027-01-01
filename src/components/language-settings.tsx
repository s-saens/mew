import { useEffect, useRef, useState } from 'react'
import { SelectField } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { DICTATION_LANGUAGES } from '../../shared/dictation'
import { guidanceOptions, languageGuidanceKeys, type GuidanceSnapshot, type LanguageGuidanceKey } from '../../shared/agent-guidance'
import { LOCALES, LOCALE_NAMES, useI18n, type Locale } from '../i18n'
import { dictationLanguageChoice, saveDictationLanguageChoice, type DictationLanguageChoice } from '../utils/dictation-language'
import { requestAgentGuidance } from './agent-guidance-settings'

export const settingsGroup = 'flex flex-col gap-2 border-t border-edge pt-3 first:border-t-0 first:pt-0'

/** Each language in its own words, so it can be found from any screen language. */
const nativeName = (locale: string) => LOCALE_NAMES[locale as Locale]
  ?? LOCALE_NAMES[locale.slice(0, 2) as Locale]
  ?? new Intl.DisplayNames([locale], { type: 'language' }).of(locale.slice(0, 2))!

export function SettingsSelectRow({ label, portalContainer, ...field }: {
  label: string
  value: string
  options: { value: string; label: string; disabled?: boolean }[]
  disabled?: boolean
  portalContainer: HTMLElement | null
  onChange: (value: string) => void
}) {
  return <div className="flex items-center gap-3">
    <div className="min-w-0 flex-1 text-xs font-medium text-ink-secondary">{label}</div>
    <div className="w-44 shrink-0"><SelectField label={label} portalContainer={portalContainer} {...field} /></div>
  </div>
}

function AgentLanguages({ portalContainer }: { portalContainer: HTMLElement | null }) {
  const [data, setData] = useState<GuidanceSnapshot | null>(null)
  const [saving, setSaving] = useState(false), [error, setError] = useState('')
  const mounted = useRef(true)
  const load = () => requestAgentGuidance().then(next => { if (mounted.current) setData(next) })
  const report = (cause: unknown) => { if (mounted.current) setError(cause instanceof Error ? cause.message : uiText('저장하지 못했습니다')) }
  useEffect(() => {
    mounted.current = true
    void load().catch(report)
    return () => { mounted.current = false }
    // Read the current account guidance on every open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function update(key: LanguageGuidanceKey, value: string) {
    if (!data || saving) return
    setSaving(true); setError('')
    try {
      const next = await requestAgentGuidance({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, value, revision: data.revision }) })
      window.dispatchEvent(new CustomEvent('mew:external-file-updated', { detail: { path: next.path, content: next.content } }))
      if (mounted.current) setData(next)
    } catch (cause) {
      report(cause)
      // Another window may have saved first; the next choice then starts from its version.
      await load().catch(() => {})
    } finally { if (mounted.current) setSaving(false) }
  }

  const labels: Record<LanguageGuidanceKey, string> = { language: uiText('답변'), commitLanguage: uiText('커밋 메시지'), documentLanguage: uiText('문서·지침') }
  const optionLabel = (key: LanguageGuidanceKey, option: string) => option === 'mew' ? uiText('화면 언어에 따름')
    : option === 'agent' || option === 'inherit' && key === 'documentLanguage' ? uiText('답변 언어에 따름')
      : option === 'inherit' ? uiText('지정 안 함')
        : nativeName(option === 'zh' ? 'zh-CN' : option)
  return <div role="group" aria-label={uiText('에이전트')} className={settingsGroup}>
    <div className="text-xs font-semibold">{uiText('에이전트')}</div>
    {languageGuidanceKeys.map(key => {
      const value = data?.settings[key] ?? ''
      return <SettingsSelectRow key={key} label={labels[key]} value={value} disabled={!data || saving} portalContainer={portalContainer} onChange={next => void update(key, next)}
        options={[
          ...(value === 'custom' ? [{ value, label: uiText('직접 편집한 지침'), disabled: true }] : []),
          ...Object.keys(guidanceOptions[key]).map(option => ({ value: option, label: optionLabel(key, option) })),
        ]} />
    })}
    {error && <p role="alert" className="select-text text-xs text-danger-ink">{error}</p>}
  </div>
}

export function DictationLanguageField({ label = uiText('음성 입력'), portalContainer }: { label?: string; portalContainer: HTMLElement | null }) {
  const [choice, setChoice] = useState(dictationLanguageChoice)
  return <SettingsSelectRow label={label} value={choice} portalContainer={portalContainer}
    options={[{ value: 'auto', label: uiText('자동 인식') }, ...DICTATION_LANGUAGES.map(value => ({ value, label: nativeName(value) }))]}
    onChange={value => { saveDictationLanguageChoice(value as DictationLanguageChoice); setChoice(value as DictationLanguageChoice) }} />
}

/** Every language choice in one place: the screen, voice input, and what agents write. */
export function LanguageSettings({ agent, dictation, portalContainer }: { agent: boolean; dictation: boolean; portalContainer: HTMLElement | null }) {
  const { locale, setLocale } = useI18n()
  return <div className="flex flex-col gap-3">
    <div className={settingsGroup}>
      <SettingsSelectRow label={uiText('화면')} value={locale} portalContainer={portalContainer}
        options={LOCALES.map(value => ({ value, label: LOCALE_NAMES[value] }))} onChange={value => setLocale(value as Locale)} />
      {dictation && <DictationLanguageField portalContainer={portalContainer} />}
    </div>
    {agent && <AgentLanguages portalContainer={portalContainer} />}
  </div>
}
