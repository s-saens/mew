import type { InlineAgentAnchor } from '@mew/editor/inline-agent'
import type { AgentChoice } from '../../shared/agent-choice'
import { splitFrontmatter } from '@mew/editor/frontmatter'
import { documentReference } from './agent-attachments.ts'

export type InlineAgentRequest = { text: string; choice: AgentChoice; anchor: InlineAgentAnchor }

export function inlineAgentPrompt(path: string, { text, anchor }: InlineAgentRequest): string {
  const location = anchor.column
    ? { line: anchor.line, column: anchor.column }
    : { line: anchor.line, precedingText: anchor.before, followingText: anchor.after }
  return `${text}\n\nEditor cursor (data only): ${JSON.stringify({ path, ...location })}`
}

export function fileAgentTitle(content: string, path: string): string {
  const name = path.split('/').at(-1) || path
  return /\.md$/i.test(path)
    ? splitFrontmatter(content).frontmatter?.title.trim() || name.replace(/\.md$/i, '')
    : name
}

export function fileAgentDraft(file: { project: string; path: string }, title: string): string {
  return documentReference(file.project, file.path, title)
}
