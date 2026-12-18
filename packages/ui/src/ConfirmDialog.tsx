import { uiText } from './i18n-core.ts'
import { useUiLocale } from './i18n.ts'
import { useId } from 'react'
import { DialogFrame } from './dialog-frame'

// App-owned confirmation/alert; destructive actions initially focus Cancel.
export function ConfirmDialog({ message, detail, confirmLabel = uiText("확인"), cancelLabel = uiText("취소"), danger = false, onConfirm, onCancel }: {
  message: string
  detail?: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  onConfirm: () => void
  onCancel?: () => void
}) {
  useUiLocale()
  const id = useId()
  return <DialogFrame labelledBy={id} describedBy={detail ? `${id}-detail` : undefined} onClose={onCancel ?? onConfirm} className="max-w-sm max-h-[90dvh] overflow-y-auto">
    <div className="p-4">
      <h2 id={id} className={`${onCancel ? '' : 'select-text'} whitespace-pre-wrap break-words text-sm font-semibold text-ink-bright`}>{message}</h2>
      {detail && <p id={`${id}-detail`} className={`${onCancel ? '' : 'select-text'} mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-secondary`}>{detail}</p>}
      <div className="mt-4 flex justify-end gap-1.5">
        {onCancel && <button type="button" data-dialog-autofocus={danger || undefined} onClick={onCancel} className="min-h-8 rounded-md px-3 text-sm text-ink-secondary pointer-coarse:min-h-10 hover:bg-surface-hover">{cancelLabel}</button>}
        <button type="button" data-dialog-autofocus={!danger || !onCancel || undefined} onClick={onConfirm} className={`min-h-8 rounded-md px-3 text-sm font-medium pointer-coarse:min-h-10 ${danger ? 'bg-danger-strong text-ink-on-danger hover:bg-danger' : 'bg-accent text-ink-on-accent hover:bg-accent-strong'}`}>{confirmLabel}</button>
      </div>
    </div>
  </DialogFrame>
}
