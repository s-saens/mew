import { useI18n } from '../i18n'
import './workspace-skeleton.css'

export function ProjectLoadingOverlay() {
  const { t } = useI18n()
  return <div data-project-loading role="status" aria-label={t('common.loading')}
    className="mew-skeleton-sweep pointer-events-none fixed inset-0 z-50 overflow-hidden">
    <span className="sr-only">{t('common.loading')}</span>
  </div>
}
