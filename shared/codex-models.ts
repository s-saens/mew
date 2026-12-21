export function splitCodexModelId(modelId: string): { model: string; effort: string | null } {
  if (typeof modelId !== 'string') return { model: '', effort: null }
  const match = /^(.*)\[([^\]]+)\]$/.exec(modelId)
  return match ? { model: match[1], effort: match[2] } : { model: modelId, effort: null }
}

export type ModelOption = { modelId: string; name: string }
export const MODEL_EFFORT_CONFIG_ID = 'mew:model-effort'

export function hasModelEffort(runtime: string) {
  return runtime === 'codex' || runtime === 'antigravity'
}

/** Antigravity uses synthetic composite effort only when no native ACP thinking option is advertised. */
export function usesCompositeEffort(runtime: string, thinking?: { configId?: string | null } | null) {
  if (!hasModelEffort(runtime)) return false
  return !(runtime === 'antigravity' && Boolean(thinking?.configId && thinking.configId !== MODEL_EFFORT_CONFIG_ID))
}

/** Antigravity IDs are opaque; only advertised effort labels define groups. */
export function splitModelVariant(runtime: string, modelId: string, models: ModelOption[] = []): { model: string; effort: string | null } {
  if (typeof modelId !== 'string') return { model: '', effort: null }
  if (runtime === 'codex') return splitCodexModelId(modelId)
  const list = Array.isArray(models) ? models : []
  const item = runtime === 'antigravity' ? list.find(entry => entry && entry.modelId === modelId) : undefined
  const match = item && typeof item.name === 'string' ? /^(.*) \((minimal|low|medium|high|xhigh)\)$/i.exec(item.name) : null
  return match ? { model: match[1], effort: match[2].toLowerCase() } : { model: modelId, effort: null }
}

export function modelVariantId(runtime: string, models: ModelOption[], model: string, effort: string) {
  if (!Array.isArray(models) || typeof model !== 'string' || typeof effort !== 'string') return undefined
  return models.find(item => {
    if (!item || typeof item.modelId !== 'string') return false
    const variant = splitModelVariant(runtime, item.modelId, models)
    return variant.model === model && variant.effort === effort
  })?.modelId
}

/** ACP keeps exact model/effort IDs for execution; the panel selects each axis separately. */
export function panelModelState<T extends { currentModelId: string; availableModels: ModelOption[] }>(runtime: string, models: T | null) {
  if (!hasModelEffort(runtime) || !models || !Array.isArray(models.availableModels)) return models
  const availableModels = new Map<string, ModelOption>()
  for (const item of models.availableModels) {
    if (!item || typeof item.modelId !== 'string') continue
    const rawName = typeof item.name === 'string' ? item.name : item.modelId
    const { model, effort } = splitModelVariant(runtime, item.modelId, models.availableModels)
    const suffix = ` (${effort})`
    const name = effort && rawName.toLowerCase().endsWith(suffix) ? rawName.slice(0, -suffix.length) : rawName
    if (!availableModels.has(model)) availableModels.set(model, { modelId: model, name })
  }
  return { currentModelId: splitModelVariant(runtime, models.currentModelId, models.availableModels).model, availableModels: [...availableModels.values()] }
}

/** Claude ACP advertises aliases ("opus", "default") with unversioned names; the version lives in the description. */
export function claudeModelName(name: string, description?: string | null) {
  if (typeof name !== 'string') return ''
  const desc = typeof description === 'string' ? description : ''
  const version = /\b([A-Z][A-Za-z]+) (\d+(?:\.\d+)*)\b/.exec(desc.split(' · ')[0] ?? '')
  if (!version || name.includes(version[0])) return name
  const [label, family] = version
  return name.startsWith(family) ? label + name.slice(family.length) : `${name} · ${label}`
}
