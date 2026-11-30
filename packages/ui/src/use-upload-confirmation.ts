import { useCallback, useEffect, useRef } from 'react'
import { uiText } from './i18n-core'
import { useDialog } from './use-dialog'

const LARGE_UPLOAD_BYTES = 1_000_000_000

/** Ask once per large file, even when several drops arrive while a dialog is open. */
export function useUploadConfirmation() {
  const { confirm, dialog } = useDialog()
  const mounted = useRef(true)
  const pending = useRef(Promise.resolve(true))
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const selectUploads = useCallback(async (files: File[]) => {
    const selected: File[] = []
    for (const file of files) {
      if (file.size > LARGE_UPLOAD_BYTES) {
        const answer = pending.current.then(() => mounted.current && confirm({
          message: uiText('1 GB가 넘는 파일을 업로드할까요?'),
          detail: file.name,
          confirmLabel: uiText('계속 업로드'),
        }))
        pending.current = answer
        if (!await answer) continue
      }
      selected.push(file)
    }
    return mounted.current ? selected : []
  }, [confirm])

  return { selectUploads, dialog }
}
