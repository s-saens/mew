import { useEffect, useState } from 'react'
import { uiText } from '@mew/ui/i18n-core'
import { useWorkspaceApi } from '../api/workspace-api-context'
import type { AgentModelCatalog } from '../api/client'
import type { AgentChoice } from '../../shared/agent-choice'
import { panelModelState, splitModelVariant, usesCompositeEffort } from '../../shared/codex-models'

/** 실제 기본값을 아직 모를 때만 보이는 빈 항목 — "기본"이라고 뭉뚱그리지 않는다. */
export const unresolvedOption = (value: string, loading: boolean) =>
  value ? [] : [{ id: '', label: loading ? uiText('불러오는 중…') : '—' }]

/**
 * 연결하지 않은 런타임의 모델·노력도 후보 — 서버의 모델 조회 캐시를 쓴다.
 * 작업별 선택 폼과 입력창의 "다음 런타임" 선택이 같이 쓴다.
 *
 * resolveDefaults: 아직 고르지 않은 값을 새 세션이 실제로 시작할 값으로 채워 보여 준다(`resolved`·`selected`).
 * withModel·withEffort가 돌려주는 선택에는 직접 고른 값만 담는다.
 */
export function useAgentChoiceCatalog(choice: AgentChoice | null, { resolveDefaults = false } = {}) {
  const { fetchAgentModels } = useWorkspaceApi()
  const runtime = choice?.runtime ?? ''
  const [catalog, setCatalog] = useState<AgentModelCatalog & { runtime: string; failed: boolean } | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!runtime) return
    const controller = new AbortController()
    setCatalog(null)
    void fetchAgentModels(runtime, controller.signal)
      .then(({ models, thinking, defaults }) => { if (!controller.signal.aborted) setCatalog({ runtime, models, thinking, defaults, failed: false }) })
      .catch(() => { if (!controller.signal.aborted) setCatalog({ runtime, models: [], failed: true }) })
    return () => controller.abort()
  }, [runtime, retry, fetchAgentModels])

  const current = catalog?.runtime === runtime ? catalog : null
  const models = current?.models ?? []
  const composite = usesCompositeEffort(runtime, current?.thinking)
  const defaults = resolveDefaults ? current?.defaults : undefined
  const resolve = (value: AgentChoice): AgentChoice => ({
    ...value,
    modelId: value.modelId || defaults?.modelId || '',
    ...(!composite && !value.thinkingId && defaults?.thinkingId ? { thinkingId: defaults.thinkingId, thinkingConfigId: current?.thinking?.configId } : {}),
  })
  const resolved = choice && resolve(choice)
  const modelId = resolved?.modelId ?? ''
  const selected = composite ? splitModelVariant(runtime, modelId, models) : { model: modelId, effort: null }
  // Claude's own 'default' entry duplicates the blank default option, which resolved menus do not have.
  const displayModels = runtime ? panelModelState(runtime, { currentModelId: modelId, availableModels: models })!.availableModels.filter(model => !(!resolveDefaults && runtime === 'claude' && model.modelId === 'default' && modelId !== 'default')) : []
  const efforts = composite
    ? [...new Set(models.flatMap(item => {
      const variant = splitModelVariant(runtime, item.modelId, models)
      return variant.model === selected.model && variant.effort ? [variant.effort] : []
    }))].map(id => ({ id, name: current?.thinking?.options.find(option => option.id === id)?.name ?? id }))
    : [...current?.thinking?.options ?? []]
  if (!composite && resolveDefaults && resolved?.thinkingId && !efforts.some(option => option.id === resolved.thinkingId)) {
    efforts.push({ id: resolved.thinkingId, name: resolved.thinkingId })
  }
  if (composite && selected.effort && !efforts.some(option => option.id === selected.effort)) {
    efforts.push({ id: selected.effort, name: selected.effort })
  }
  const withModel = (next: string): AgentChoice | null => {
    if (!choice) return null
    if (!composite) return { ...choice, modelId: next }
    const exact = splitModelVariant(runtime, next, models)
    const variants = models.filter(item => splitModelVariant(runtime, item.modelId, models).model === next)
    const variant = variants.find(item => splitModelVariant(runtime, item.modelId, models).effort === selected.effort)
      ?? variants.find(item => splitModelVariant(runtime, item.modelId, models).effort === 'medium') ?? variants[0]
    return { ...choice, modelId: exact.effort ? next : variant?.modelId ?? next }
  }
  const withEffort = (next: string): AgentChoice | null => {
    if (!choice) return null
    return composite
      ? { ...choice, modelId: models.find(item => { const variant = splitModelVariant(runtime, item.modelId, models); return variant.model === selected.model && variant.effort === next })?.modelId ?? modelId }
      : { runtime, modelId: choice.modelId, ...(next ? { thinkingId: next, thinkingConfigId: current?.thinking?.configId ?? choice.thinkingConfigId } : {}) }
  }
  return { catalog: current, defaults, resolve, resolved, composite, selected, displayModels, efforts, withModel, withEffort, retry: () => setRetry(next => next + 1) }
}
