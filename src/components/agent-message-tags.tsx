import { Folder } from 'iconoir-react'
import { AgentAttachmentIcon } from './agent-attachment-icon'
import { messageParts } from '../utils/agent-history-display'
import { withoutAttachmentTokens } from '../utils/agent-attachments'

/** Message text with small passive tags for its documents, projects, and files. It can sit inside a button. */
export function AgentMessageTags({ text, clean = value => value }: { text: string; clean?: (text: string) => string }) {
  return messageParts(text).map((part, index) => typeof part === 'string' ? clean(withoutAttachmentTokens(part))
    : <span key={index} data-agent-message-tag={part.kind} role="img" aria-label={part.name || undefined} title={part.name || undefined}
      className="mx-0.5 inline-flex h-4 max-w-32 items-center gap-0.5 rounded bg-ink/10 px-0.5 align-text-bottom text-[11px] leading-4 text-ink-secondary [&>svg]:size-3">
      {part.kind === 'project'
        ? <Folder width={12} height={12} className="shrink-0" aria-hidden="true" />
        : <AgentAttachmentIcon mimeType={part.kind === 'document' || part.kind === 'file' ? '' : `${part.kind}/`} path={part.kind === 'document' ? '' : part.name} />}
      {(part.kind === 'document' || part.kind === 'project') && part.name && <span className="min-w-0 truncate">{part.name}</span>}
    </span>)
}
