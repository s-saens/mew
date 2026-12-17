import { LoadingIndicator } from '@mew/ui/loading-indicator'
import { startupUiText as uiText } from '@mew/ui/i18n-startup'
import './workspace-skeleton.css'

export function PanelLoading({ transparent = false }: { transparent?: boolean } = {}) {
  return <div role="status" aria-label={uiText('불러오는 중…')} aria-busy="true" className={`flex h-full min-h-0 flex-1 items-center justify-center text-ink-secondary${transparent ? '' : ' mew-panel-surface bg-surface'}`}>
    <LoadingIndicator size={20} />
  </div>
}

const sidebarRows = ['w-3/4', 'w-1/2', 'w-2/3', 'w-5/6', 'w-1/3', 'w-3/5']
const editorRows = ['w-2/5', 'w-11/12', 'w-4/5', 'w-3/4', 'w-1/2', 'w-5/6', 'w-2/3']

export function StartupScreen() {
  return <div data-startup-screen role="status" aria-label={uiText('접속 중…')} aria-busy="true" className="mew-workspace flex h-dvh flex-col overflow-hidden">
    <div aria-hidden="true" className="flex h-9 shrink-0 items-center gap-2 border-b border-edge px-3">
      <span className="mew-skeleton-bone size-5" />
      <span className="mew-skeleton-bone h-3 w-28" />
      <span className="mew-skeleton-bone ml-auto size-5" />
    </div>
    <div aria-hidden="true" className="flex min-h-0 flex-1">
      <div className="hidden w-60 shrink-0 flex-col gap-3 border-r border-edge bg-surface-deep p-3 workspace-wide:flex">
        {sidebarRows.map((width, index) => <span key={index} className={`mew-skeleton-bone h-3 ${width}`} />)}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
        <span className="mew-skeleton-bone mb-2 h-5 w-40" />
        {editorRows.map((width, index) => <span key={index} className={`mew-skeleton-bone h-3 ${width}`} />)}
      </div>
    </div>
    <span className="sr-only">{uiText('접속 중…')}</span>
  </div>
}
