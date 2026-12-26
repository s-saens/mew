import type { ToolEntry } from './agentFold'

export type PermissionToolCall = { toolCallId?: string; title?: string | null; kind?: string | null; rawInput?: unknown }
export type PermissionPrompt = { action: 'command' | 'edit' | 'other'; title: string; description?: string }

const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined

/**
 * Separate what will run from the agent's explanation of it, so an approval can ask a real question.
 * `known` is the tool row the request refers to; Codex sends file approvals without a title of their own.
 */
export function describePermission(toolCall: PermissionToolCall, reason?: string, known?: ToolEntry): PermissionPrompt {
  const raw = toolCall.rawInput
  const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const kind = toolCall.kind ?? known?.kind
  const title = text(toolCall.title) ?? text(known?.title)
  const message = text(raw)
  // Prime sends the body as a plain string and uses the title as its explanation.
  const command = text(Array.isArray(input.command) ? input.command.join(' ') : input.command)
    ?? (kind === 'execute' ? message ?? title : undefined)
  const detail = command ?? title ?? ''
  const description = text(reason) ?? text(input.description) ?? (message ? title : undefined)
  return {
    action: command ? 'command' : kind === 'edit' || kind === 'delete' || kind === 'move' ? 'edit' : 'other',
    title: detail,
    ...(description && description !== detail ? { description } : {}),
  }
}
