import { useState } from 'react'
import { Xmark } from 'iconoir-react'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import { AgentAttachmentIcon } from './agent-attachment-icon'
import { AgentQueueSettings } from './agent-queue-settings'
import { AgentMessageTags } from './agent-message-tags'
import { withoutAttachmentTokens } from '../utils/agent-attachments'
import { messageWords } from '../utils/agent-history-display'
import type { AgentAttachmentInput } from '../../shared/agent-attachment'
import type { AgentMessageSettings } from '../utils/agentFold'
import type { AgentStartupQueueEntry } from '../utils/agent-startup-queue'

/** 세션이 열리기 전(시작·런타임 전환) 쌓인 메시지 — 일반 작업 큐와 같은 줄 모양으로 보인다. */
export function AgentStartupQueueView({ entries, runtime, onCancel }: {
  entries: readonly AgentStartupQueueEntry<{ text: string; attachments: AgentAttachmentInput[]; settings?: AgentMessageSettings }>[]
  runtime: string
  onCancel: (id: number) => void
}) {
  useUiLocale()
  const [expanded, setExpanded] = useState<number | null>(null)
  if (!entries.length) return null
  return <div data-agent-startup-queue className="agent-tray max-h-[109px] space-y-1 overflow-y-auto overscroll-contain px-2 py-1.5">
    {entries.map(({ id, payload }) => {
      const open = expanded === id
      const text = withoutAttachmentTokens(payload.text).trim()
      return <div key={id} data-startup-prompt={id} className="flex items-center gap-2">
        <span aria-hidden="true" className="flex h-6 w-5 shrink-0 items-center justify-center text-ink-muted opacity-40">
          <svg width="12" height="14" viewBox="0 0 12 14" fill="currentColor">
            <circle cx="4" cy="3" r="1" /><circle cx="8" cy="3" r="1" />
            <circle cx="4" cy="7" r="1" /><circle cx="8" cy="7" r="1" />
            <circle cx="4" cy="11" r="1" /><circle cx="8" cy="11" r="1" />
          </svg>
        </span>
        <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : id)}
          aria-label={messageWords(text) || uiText('첨부 파일 {p0}개', { p0: payload.attachments.length })} title={open ? uiText('접기') : uiText('펼치기')}
          className={`flex min-w-0 flex-1 gap-1 text-left text-ink-secondary focus-visible:outline-2 focus-visible:outline-ink ${open ? 'flex-col items-stretch' : 'items-center'}`}>
          <span className={open ? 'min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-4 select-text' : 'min-w-0 truncate'}><AgentMessageTags text={text} /></span>
          {open && <AgentQueueSettings settings={payload.settings} runtime={runtime} />}
          {payload.attachments.length > 0 && <span data-startup-attachments className={open ? 'flex flex-wrap gap-1' : 'flex max-w-1/2 shrink-0 gap-1 overflow-hidden'}>
            {payload.attachments.map(file => <span key={`${file.project}:${file.path}`} title={file.path.split('/').pop()}
              className="inline-flex max-w-full shrink-0 items-center gap-1 rounded-md bg-ink/10 p-1 text-ink-secondary">
              <AgentAttachmentIcon mimeType={file.mimeType} path={file.path} />
            </span>)}
          </span>}
        </button>
        <button type="button" onClick={() => onCancel(id)} aria-label={uiText('대기 메시지 취소')} title={uiText('대기 메시지 취소')}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-ink">
          <Xmark width={14} height={14} aria-hidden="true" />
        </button>
      </div>
    })}
  </div>
}
