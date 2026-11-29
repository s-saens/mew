import { useId } from 'react'
import { Check, Xmark } from 'iconoir-react'
import { DialogFrame, HoverTipLayer } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import type { UpdateProcessConfirmation } from '../../shared/updates'

export function UpdateProcessDialog({ challenge, onAnswer }: { challenge: UpdateProcessConfirmation; onAnswer: (approved: boolean) => void }) {
  const id = useId()
  const confirm = uiText('종료하고 업데이트')
  const cancel = uiText('취소')
  return <DialogFrame labelledBy={id} describedBy={id + '-impact'} onClose={() => onAnswer(false)}>
    <div className="p-4">
      <h2 id={id} className="text-sm font-semibold text-ink-bright">{uiText('실행 중인 프로세스를 종료하고 업데이트할까요?')}</h2>
      <p id={id + '-impact'} className="mt-1 text-xs text-ink-secondary">{uiText('아래 프로세스에서 진행 중인 작업도 중단됩니다.')}</p>
      <ul className="mt-2 max-h-[45dvh] overflow-auto text-xs text-ink-secondary">
        {challenge.processes.map(({ pid, label }) => <li key={pid} className="break-words">{label} <span className="whitespace-nowrap tabular-nums">(PID {pid})</span></li>)}
      </ul>
      <HoverTipLayer className="mt-3 flex justify-end gap-1">
        <button type="button" aria-label={cancel} data-tip={cancel} data-dialog-autofocus className="rounded p-2 text-ink-secondary hover:bg-surface-hover"
          onClick={() => onAnswer(false)}><Xmark width={18} height={18} aria-hidden /></button>
        <button type="button" aria-label={confirm} data-tip={confirm} className="rounded p-2 text-danger hover:bg-surface-hover"
          onClick={() => onAnswer(true)}><Check width={18} height={18} aria-hidden /></button>
      </HoverTipLayer>
    </div>
  </DialogFrame>
}
