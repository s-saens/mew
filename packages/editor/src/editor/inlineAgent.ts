export interface InlineAgentAnchor {
  line?: number
  column?: number
  before: string
  after: string
  coords: () => { left: number; top: number; bottom: number } | null
  focus: () => void
}

export type OpenInlineAgent = (anchor: InlineAgentAnchor) => void

/** Reserve a lone opening quote. A space after a closing string literal stays ordinary text. */
export function inlineAgentTrigger(prefix: string): number {
  if (prefix.endsWith('/ai') && /(?:^|\s)\/ai$/.test(prefix)) return 3
  return prefix.endsWith('"') && /^\s*"$/.test(prefix) ? 1 : 0
}

export function isInlineAgentSpace(event: InputEvent): boolean {
  return event.cancelable && !event.isComposing && event.inputType === 'insertText' && event.data === ' '
}
