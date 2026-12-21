import { useEffect, useState } from 'react'
import { useWorkspaceApi } from '../api/workspace-api-context'
import type { AgentModelOption, AgentThinkingOption } from '../api/client'
import type { AgentChoice } from '../../shared/agent-choice'
import { panelModelState, splitModelVariant, usesCompositeEffort } from '../../shared/codex-models'

/**
 * 연결하지 않은 런타임의 모델·노력도 후보 — 서버의 모델 조회 캐시를 쓴다.
 * 작업별 선택 폼과 입력창의 "다음 런타임" 선택이 같이 쓴다.
 */
export function useAgentChoiceCatalog(choice: AgentChoice | null) {
  const { fetchAgentModels } = useWorkspaceApi()
  const runtime = choice?.runtime ?? ''
  const [catalog, setCatalog] = useState<{ runtime: string; models: AgentModelOption[]; thinking?: AgentThinkingOption | null; failed: boolean } | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!runtime) return
    const controller = new AbortController()
    setCatalog(null)
    void fetchAgentModels(runtime, controller.signal)
      .then(({ models, thinking }) => { if (!controller.signal.aborted) setCatalog({ runtime, models, thinking, failed: false }) })
      .catch(() => { if (!controller.signal.aborted) setCatalog({ runtime, models: [], failed: true }) })
    return () => controller.abort()
  }, [runtime, retry, fetchAgentModels])

  const current = catalog?.runtime === runtime ? catalog : null
  const models = current?.models ?? []
  const modelId = choice?.modelId ?? ''
  const composite = usesCompositeEffort(runtime, current?.thinking)
  const selected = composite ? splitModelVariant(runtime, modelId, models) : { model: modelId, effort: null }
  // Claude's own 'default' entry duplicates the blank "기본" option.
  const displayModels = runtime ? panelModelState(runtime, { currentModelId: modelId, availableModels: models })!.availableModels.filter(model => !(runtime === 'claude' && model.modelId === 'default' && modelId !== 'default')) : []
  const efforts = composite
    ? [...new Set(models.flatMap(item => {
      const variant = splitModelVariant(runtime, item.modelId, models)
      return variant.model === selected.model && variant.effort ? [variant.effort] : []
    }))].map(id => ({ id, name: current?.thinking?.options.find(option => option.id === id)?.name ?? id }))
    : current?.thinking?.options ?? []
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
      : { runtime, modelId, ...(next ? { thinkingId: next, thinkingConfigId: current?.thinking?.configId ?? choice.thinkingConfigId } : {}) }
  }
  return { catalog: current, composite, selected, displayModels, efforts, withModel, withEffort, retry: () => setRetry(next => next + 1) }
}
