import { uiText } from '@mew/ui/i18n-core'
import type { PermissionPrompt } from '../utils/permission-prompt'

/** Explain the requested work, show exactly what will run, then ask about it right above the buttons. */
export function AgentPermissionPrompt({ prompt, answered = false }: { prompt: PermissionPrompt; answered?: boolean }) {
  const { action, title, description } = prompt
  return (
    <div className="mb-2 space-y-1.5 text-xs">
      {description
        ? <p className="select-text break-words text-ink [overflow-wrap:anywhere]">{description}</p>
        : action === 'command' && !answered && <p className="text-ink-muted">{uiText('에이전트가 명령어 설명을 보내지 않았습니다. 내용을 직접 확인해 주세요.')}</p>}
      <div className={`max-h-40 select-text overflow-y-auto whitespace-pre-wrap break-words rounded bg-surface-raised px-2 py-1.5 text-ink-secondary [overflow-wrap:anywhere] ${action === 'command' ? 'font-mono' : ''}`}>{title || uiText('도구 실행')}</div>
      {!answered && <p className="font-medium text-ink">
        {uiText(action === 'command' ? '이 명령어를 실행할까요?' : action === 'edit' ? '이 파일 변경을 허용할까요?' : '이 작업을 허용할까요?')}
      </p>}
    </div>
  )
}
