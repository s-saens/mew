import { useEffect, useState, type ReactNode } from 'react'
import { Brain } from 'iconoir-react'
import { useUiLocale } from '@mew/ui/i18n'
import { uiText } from '@mew/ui/i18n-core'
import type { AgentRuntimeStatus } from '../api/client'
import type { AgentChoice } from '../../shared/agent-choice'
import { cachedAgentRuntimes, refreshAgentRuntimes, subscribeAgentRuntimes } from '../utils/agentPickerCache'
import { loadRuntimeOrder } from '../utils/agent-runtime-options'
import { orderAgentRuntimes, runtimeOf } from './agentRuntimes'
import { RuntimeQuotaIcon } from './runtime-quota-icon'
import { HeaderSelect } from './agent-header-select'
import { unresolvedOption, type useAgentChoiceCatalog } from '../hooks/use-agent-choice-catalog'

/** 입력칸의 런타임 아이콘 — 모델·노력도·권한처럼 위로 펼치는 드롭다운. 설치된 런타임만 고르고, 아이콘마다 남은 구독 한도를 채워 보인다. */
export function ComposerRuntimeButton({
  runtime,
  account,
  model,
  visible = true,
  connectedRuntime = '',
  disabled = false,
  ariaLabel,
  fallbackAllWhenUnknown = false,
  onSelect,
  onReturnToInput,
  onSubmit,
}: {
  runtime: string
  account: string
  /** 고른 모델의 표시 이름 — 모델 묶음별 한도를 고를 때 쓴다 */
  model?: string | null
  /** 화면에 보이지 않는 입력창은 한도를 구독하지 않는다 */
  visible?: boolean
  connectedRuntime?: string
  disabled?: boolean
  ariaLabel?: string
  fallbackAllWhenUnknown?: boolean
  onSelect: (runtime: string) => void
  onReturnToInput?: () => void
  onSubmit?: () => void
}) {
  useUiLocale()
  const [statuses, setStatuses] = useState<AgentRuntimeStatus[] | null>(cachedAgentRuntimes)
  useEffect(() => {
    void refreshAgentRuntimes().then(setStatuses).catch(() => undefined)
    return subscribeAgentRuntimes(setStatuses)
  }, [])

  const known = Array.isArray(statuses)
  const ordered = orderAgentRuntimes(loadRuntimeOrder())
  const options = ordered
    .filter(item => (
      item.id === runtime
      || item.id === connectedRuntime
      || (known
        ? statuses.some(status => status.id === item.id && status.installed && !status.installing && !status.removing)
        : fallbackAllWhenUnknown)
    ))
    .map(item => ({ id: item.id, label: item.label, icon: <RuntimeQuotaIcon runtime={item.id} account={account} model={item.id === runtime ? model : null} /> }))

  const current = runtime ? runtimeOf(runtime) : null
  const title = current ? uiText('에이전트: {p0}', { p0: current.label }) : uiText('에이전트 선택')

  return (
    <HeaderSelect
      className="composer-runtime-select w-8 shrink-0"
      value={runtime}
      options={options}
      title={title}
      ariaLabel={ariaLabel ?? title}
      disabled={disabled || options.length === 0}
      trigger={
        <span className="flex w-full items-center justify-center">
          {current ? <RuntimeQuotaIcon runtime={current.id} account={account} model={model} enabled={visible} /> : <Brain width={14} height={14} aria-hidden="true" />}
          <span className="sr-only">{current?.label ?? uiText('에이전트 선택')}</span>
        </span>
      }
      onPick={onSelect}
      onReturnToInput={onReturnToInput}
      onSubmit={onSubmit}
    />
  )
}

/** 에이전트 입력창 하단과 같은 스타일의 런타임·모델·사고 수준 선택 줄. */
export function AgentComposerChoiceBar({
  label,
  account,
  value,
  catalog,
  disabled = false,
  onChange,
  children,
}: {
  label: string
  account: string
  value: AgentChoice | null
  catalog: ReturnType<typeof useAgentChoiceCatalog>
  disabled?: boolean
  onChange: (value: AgentChoice) => void
  /** 모델 선택 바로 뒤에 둘 것(에이전트 입력창처럼 남은 한도 배터리) */
  children?: ReactNode
}) {
  useUiLocale()
  const runtime = value?.runtime ?? ''
  const { catalog: currentCatalog, resolved, composite, selected, displayModels, efforts, withModel, withEffort } = catalog
  const loadingModels = !!runtime && !currentCatalog
  const modelOptions = [
    ...unresolvedOption(selected.model, loadingModels),
    ...displayModels.map(model => ({ id: model.modelId, label: model.name })),
  ]
  const showEffort = efforts.length > 0
  const effortValue = (composite ? selected.effort : resolved?.thinkingId) ?? ''
  const effortOptions = [
    ...unresolvedOption(effortValue, loadingModels),
    ...efforts.map(option => ({ id: option.id, label: option.name })),
  ]

  return (
    <div data-composer-settings className="flex min-h-8 min-w-0 flex-1 items-center gap-1">
      <ComposerRuntimeButton
        runtime={runtime}
        account={account}
        model={displayModels.find(model => model.modelId === selected.model)?.name}
        ariaLabel={`${label} ${uiText('에이전트')}`}
        fallbackAllWhenUnknown
        disabled={disabled}
        onSelect={next => onChange({ runtime: next, modelId: '' })}
      />
      <HeaderSelect
        className="composer-model-select max-w-52"
        value={selected.model}
        options={modelOptions}
        title={uiText('모델')}
        ariaLabel={`${label} ${uiText('모델')}`}
        searchable
        disabled={disabled || !runtime}
        onPick={next => { const choice = withModel(next); if (choice) onChange(choice) }}
      />
      {children}
      {showEffort && (
        <HeaderSelect
          className="max-w-28 shrink-0"
          value={effortValue}
          options={effortOptions}
          title={uiText('사고')}
          ariaLabel={`${label} ${uiText('사고')}`}
          disabled={disabled}
          onPick={next => { const choice = withEffort(next); if (choice) onChange(choice) }}
        />
      )}
    </div>
  )
}
