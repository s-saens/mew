import { withoutProviderImageLinks } from './agent-attachment.ts'
import { restoredAgentReplyPrompt, type AgentReplyReference } from './agent-reply.ts'
import { selectedRuntimePrompt } from './selected-runtime-prompt.ts'

/** CLI-injected user-role notices (compaction summary, background task, user-interrupt marker). Whole message only. */
const HARNESS_NOTICE =
  /^\s*(?:This session is being continued from a previous conversation that ran out of context\. The summary below covers|<task-notification>[\s\S]*<\/task-notification>\s*$|\[Request interrupted by user[^\]\r\n]*\]\s*$)/

export function isHarnessNotice(text: string): boolean {
  return HARNESS_NOTICE.test(text)
}

/** Decode length-delimited wrappers before filtering their contents or any appended runtime context. */
export function restoreUserPrompt(prompt: string, stripContext?: (body: string) => string): { text: string; reply?: AgentReplyReference } | null {
  const restored = restoredAgentReplyPrompt(prompt)
  const unquoted = restored?.text ?? prompt
  const request = selectedRuntimePrompt(unquoted)?.text ?? unquoted
  const body = stripContext ? stripContext(request) : request
  if (!body && !restored) return null
  return { text: withoutProviderImageLinks(body), ...(restored ? { reply: restored.reply } : {}) }
}
