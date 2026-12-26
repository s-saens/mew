export type FastMode = 'off' | 'on' | 'fast' | 'ultrafast'
export type FastConfig = { configId: 'fast-mode' | 'fast'; values: FastMode[] }

export function isFastMode(value: unknown): value is FastMode {
  return value === 'off' || value === 'on' || value === 'fast' || value === 'ultrafast'
}

// Older Codex adapters called the standard speed boost "on".
export function supportedSpeed(config: FastConfig, value: FastMode): FastMode | undefined {
  if (config.values.includes(value)) return value
  if (config.configId !== 'fast-mode') return
  if (value === 'on' && config.values.includes('fast')) return 'fast'
  if (value === 'fast' && config.values.includes('on')) return 'on'
}
