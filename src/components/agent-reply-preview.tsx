import type { Ref } from 'react'
import { Undo, Xmark } from 'iconoir-react'
import { HoverTipLayer, keepFocusOnPress } from '@mew/ui'
import { useUiLocale } from '@mew/ui/i18n'
import { uiText } from '@mew/ui/i18n-core'
import type { AgentReplyReference } from '../../shared/agent-reply'
import { useMobileKeyboard } from '../hooks/use-mobile-keyboard'
import { agentReplyTagText } from '../utils/agent-replies'

const tagClass = 'inline-flex h-6 max-w-[min(100%,18rem)] min-w-0 shrink-0 items-center gap-1 rounded-md bg-accent/10 px-1.5 align-middle text-xs text-ink-secondary'
const jumpClass = 'hover:bg-accent/20 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent'

function jumpLabel({ kind, excerpt }: AgentReplyReference) {
  const source = kind === 'user' ? uiText('내 메시지에 답장') : uiText('에이전트에게 답장')
  return uiText('답장 원문 보기 · {p0} · {p1}', { p0: source, p1: excerpt })
}

function ReplyTagBody({ excerpt }: { excerpt: string }) {
  return <>
    <Undo className="shrink-0 text-accent" width={13} height={13} aria-hidden="true" />
    <span className="min-w-0 truncate">{agentReplyTagText(excerpt)}</span>
  </>
}

/** Inline reply tag shown inside sent, queued, and scheduled message bubbles. */
export function AgentReplyLink({ reply, onJump }: {
  reply: AgentReplyReference
  onJump?: (reply: AgentReplyReference) => void
}) {
  if (!onJump) return <span data-agent-reply-reference className={tagClass}><ReplyTagBody excerpt={reply.excerpt} /></span>
  return <button type="button" data-agent-reply-reference
    onClick={event => {
      event.stopPropagation()
      onJump(reply)
    }}
    aria-label={jumpLabel(reply)}
    className={`${tagClass} relative ${jumpClass}`}>
    <ReplyTagBody excerpt={reply.excerpt} />
  </button>
}

/** Reply tag pinned inside the composer input; the x cancels the reply. */
export function AgentReplyPreview({ ref, target, onJump, onDismiss }: {
  ref: Ref<HTMLDivElement>
  target: AgentReplyReference | null
  onJump: (reply: AgentReplyReference) => void
  onDismiss: () => void
}) {
  useUiLocale()
  const keyboardOpen = useMobileKeyboard()
  if (!target) return null
  const dismissLabel = uiText('답장 취소')

  return <div ref={ref} data-agent-reply-preview className="flex min-w-0 shrink-0 px-1.5 pt-1.5">
    <span className={`${tagClass} pr-0.5`}>
      <button type="button" data-agent-reply-reference onClick={() => onJump(target)}
        aria-label={jumpLabel(target)}
        className={`-ml-1 flex min-w-0 items-center gap-1 self-stretch rounded-md pl-1 pr-0.5 ${jumpClass}`}>
        <span className="contents" role="status"><ReplyTagBody excerpt={target.excerpt} /></span>
      </button>
      <HoverTipLayer className="shrink-0">
        <button type="button" aria-label={dismissLabel} data-tip={dismissLabel}
          onPointerDown={event => {
            keepFocusOnPress(event)
            if (event.pointerType !== 'touch' || keyboardOpen) return
            const focused = event.currentTarget.ownerDocument.activeElement
            // A dismissed Android keyboard can leave the editor focused.
            if (focused instanceof HTMLElement && (focused.isContentEditable || focused.matches('input, textarea'))) focused.blur()
          }}
          onClick={onDismiss}
          className="flex size-5 items-center justify-center rounded text-ink-muted hover:bg-accent/20 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:size-7">
          <Xmark width={13} height={13} aria-hidden="true" />
        </button>
      </HoverTipLayer>
    </span>
  </div>
}
