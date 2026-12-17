import { SelectField } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import type { AgentChoice } from '../../shared/agent-choice'
import { ACP_RUNTIMES } from '../utils/agent-runtime-options'
import { useI18n } from '../i18n'
import { useAgentChoiceCatalog } from '../hooks/use-agent-choice-catalog'

/** 런타임 + 모델 + 노력도 선택. unsetLabel이 있으면 "고르지 않음"도 고를 수 있다. */
interface ChoiceProps {
  /** 같은 화면에 여러 벌이 있을 때 접근성 이름을 가르는 앞머리 */
  label: string
  value: AgentChoice | null
  unsetLabel?: string
  compact?: boolean
  installed?: ReadonlySet<string>
  disabled?: boolean
  onChange: (value: AgentChoice | null) => void
}

export function AgentChoiceFields(props: ChoiceProps) {
  const catalog = useAgentChoiceCatalog(props.value)
  return <AgentChoiceControls {...props} catalog={catalog} />
}

export function AgentChoiceControls({ label, value, unsetLabel, disabled = false, compact = false, installed, onChange, catalog }: ChoiceProps & {
  catalog: ReturnType<typeof useAgentChoiceCatalog>
}) {
  useUiLocale()
  const { t } = useI18n()
  const runtime = value?.runtime ?? ''
  const { catalog: currentCatalog, composite: compositeModel, selected, displayModels, efforts, withModel, withEffort, retry } = catalog
  const changeModel = (next: string) => { const choice = withModel(next); if (choice) onChange(choice) }
  const changeEffort = (next: string) => { const choice = withEffort(next); if (choice) onChange(choice) }
  const query = selected.model.trim().toLocaleLowerCase()
  const matchingModels = displayModels.some(model => model.modelId === selected.model)
    ? displayModels
    : displayModels.filter(model => `${model.name} ${model.modelId}`.toLocaleLowerCase().includes(query))
  const modelOptions = [
    { value: '', label: t('agentChoice.defaultModel') },
    ...matchingModels.map(model => ({ value: model.modelId, label: compact || model.name === model.modelId ? model.name : `${model.name} · ${model.modelId}` })),
    ...(!currentCatalog || (!currentCatalog.failed && matchingModels.length === 0)
      ? [{ value: '__model_status__', label: t(!currentCatalog ? 'common.loading' : 'agentChoice.noModels'), disabled: true }]
      : []),
  ]
  const field = (name: string) => `${label} ${name}`

  return (
    <div className={compact ? 'flex min-w-0 flex-1 flex-wrap items-start gap-1.5' : 'grid min-w-0 gap-2'}>
      <div className={compact ? 'min-w-0 flex-[1_1_6rem]' : undefined}>
        {!compact && <div className="mb-1 text-xs text-ink-muted">{t('agentChoice.agent')}</div>}
        <SelectField compact={compact} label={field(t('agentChoice.agent'))} value={runtime} disabled={disabled}
          onChange={(next) => onChange(next ? { runtime: next, modelId: '' } : null)}
          options={[
            ...(unsetLabel ? [{ value: '', label: unsetLabel }] : value ? [] : [{ value: '', label: uiText('에이전트 선택'), disabled: true }]),
            ...ACP_RUNTIMES.map(item => ({
              value: item.id, label: item.label, disabled: !!installed && !installed.has(item.id),
            })),
          ]} />
      </div>
      {value && <>
        <div className={compact ? 'min-w-0 flex-[2_1_8rem]' : undefined}>
          {!compact && <div className="mb-1 text-xs text-ink-muted">{t('agentChoice.model')}</div>}
          <SelectField compact={compact} key={runtime} editable placeholder={compact ? t('agentChoice.defaultModel') : undefined} label={field(t('agentChoice.model'))} value={selected.model} options={modelOptions} disabled={disabled} onChange={changeModel} />
          {currentCatalog?.failed && <div className="mt-1 flex items-center gap-2 text-xs">
            <span role="alert" className="text-danger">{t('agentChoice.modelsFailed')}</span>
            <button type="button" disabled={disabled} onClick={retry} className="shrink-0 rounded px-1 py-1 text-accent hover:bg-surface-raised disabled:opacity-40">{t('project.retry')}</button>
          </div>}
        </div>
        {(efforts.length > 0 || (!compositeModel && value.thinkingId)) && <div className={compact ? 'min-w-0 flex-[1_1_5rem]' : undefined}>
          {!compact && <div className="mb-1 text-xs text-ink-muted">{t('agentChoice.effort')}</div>}
          <SelectField compact={compact} label={field(t('agentChoice.effort'))} disabled={disabled} value={compositeModel ? selected.effort ?? '' : value.thinkingId ?? ''}
            options={[
              ...(!compositeModel ? [{ value: '', label: t('agentChoice.defaultEffort') }] : []),
              ...efforts.map(option => ({ value: option.id, label: option.name })),
              ...(!compositeModel && value.thinkingId && !efforts.some(option => option.id === value.thinkingId)
                ? [{ value: value.thinkingId, label: value.thinkingId }] : []),
            ]}
            onChange={changeEffort} />
        </div>}
      </>}
    </div>
  )
}
