import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { ConfirmDialog } from '@mew/ui'
import { useI18n } from '../i18n'
import { getAppInstallState, promptAppInstall, subscribeAppInstall } from '../utils/app-install'

/** `install` is null once Mew runs as an installed app. Render `dialog` for browsers that need manual steps. */
export function useAppInstallAction(): { install: (() => void) | null; dialog: ReactNode } {
  const { t } = useI18n()
  const { installed, platform } = useSyncExternalStore(subscribeAppInstall, getAppInstallState)
  const [guide, setGuide] = useState<'manual' | 'failed' | null>(null)
  const install = async () => {
    const outcome = await promptAppInstall()
    if (outcome === 'error') setGuide('failed')
    else if (outcome === 'unavailable') setGuide('manual')
  }
  return {
    install: installed ? null : () => { void install() },
    dialog: guide && !installed ? <ConfirmDialog message={t('mewcat.installApp')}
      detail={t(guide === 'failed' ? 'mewcat.installFailed' : platform === 'ios' ? 'mewcat.installIos' : 'mewcat.installBrowser')}
      onConfirm={() => setGuide(null)} /> : null,
  }
}
