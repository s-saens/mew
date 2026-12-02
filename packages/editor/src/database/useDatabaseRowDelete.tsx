import { useState } from 'react'
import { ConfirmDialog } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { databaseRowTitle } from './databaseLayout'
import type { DatabaseController } from './useDatabaseView'

export function useDatabaseRowDelete(ctrl: DatabaseController) {
  const [rowId, request] = useState<string | null>(null)
  const view = ctrl.view
  const row = rowId ? view?.rows.find(row => row.id === rowId) : undefined
  const dialog = view && row && ctrl.editable && !ctrl.changingColumn ? <ConfirmDialog
    message={view.columns[0]?.type === 'page' ? uiText('이 행과 하위 문서를 함께 삭제할까요?') : uiText('항목을 삭제할까요?')}
    detail={databaseRowTitle(row, view.columns) || uiText('제목 없음')}
    confirmLabel={uiText('삭제')} danger
    onConfirm={() => { request(null); ctrl.deleteRow(row.id) }}
    onCancel={() => request(null)}
  /> : null
  return { request, dialog }
}
