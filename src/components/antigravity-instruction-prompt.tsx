import { useId, useState } from 'react'
import { uiText } from '@mew/ui/i18n-core'
import { useI18n } from '../i18n'

export function AntigravityInstructionPrompt({ onChoose }: {
  onChoose: (disableInstructions: boolean, remember: boolean) => void
}) {
  const { t } = useI18n()
  const questionId = useId()
  const [remember, setRemember] = useState(false)
  const buttonClass = 'min-h-9 rounded-md px-4 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'

  return <div role="group" aria-labelledby={questionId} className="flex min-w-0 max-w-sm flex-col items-center gap-2">
    <p id={questionId} className="text-pretty leading-relaxed text-ink">{t('agent.antigravityInstructionQuestion')}</p>
    <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-xs text-ink-secondary">
      <input type="checkbox" role="switch" checked={remember} onChange={event => setRemember(event.target.checked)} className="dock-setting-switch shrink-0" />
      {t('agent.rememberInstructionChoice')}
    </label>
    <div className="flex flex-wrap justify-center gap-2">
      <button type="button" className={`${buttonClass} bg-accent text-ink-on-accent hover:bg-accent-strong`} onClick={() => onChoose(true, remember)}>{uiText('확인')}</button>
      <button type="button" className={`${buttonClass} border border-edge text-ink-secondary hover:bg-surface-hover`} onClick={() => onChoose(false, remember)}>{t('common.cancel')}</button>
    </div>
  </div>
}
