import { useEffect, useState, useSyncExternalStore } from 'react'
import { scopedBrowserStorage } from '@mew/ui/browser-storage-scope'
import { writeBrowserStorage } from '@mew/ui/browser-storage'
import { mewFetch } from '../utils/remote-transport'
import { json } from '../api/response'
import { getAppInstallState, hasManualAppInstall, startAppInstallTracking, subscribeAppInstall } from '../utils/app-install'

export type StartupGuide = 'install' | 'fullscreen'
const preferenceKey = (guide: StartupGuide) => `mew:startup-guide:${guide}:hidden`
function hidden(guide: StartupGuide) { try { return scopedBrowserStorage().getItem(preferenceKey(guide)) === '1' } catch { return false } }

const fullscreenRoute = '/api/user-ui/fullscreen-guide'

export function useStartupGuide(syncFullscreenGuide: boolean) {
  const install = useSyncExternalStore(subscribeAppInstall, getAppInstallState)
  const [dismissed, setDismissed] = useState({ install: false, fullscreen: false })
  const [installHidden] = useState(() => hidden('install'))
  const [fullscreenHidden, setFullscreenHidden] = useState(() => syncFullscreenGuide ? null : hidden('fullscreen'))
  const [preferences, setPreferences] = useState({ install: installHidden, fullscreen: fullscreenHidden ?? false })
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  useEffect(() => {
    if (!syncFullscreenGuide) return
    let active = true
    void mewFetch(fullscreenRoute).then(json<{ hidden: boolean }>).then(
      state => { if (active) setFullscreenHidden(state?.hidden === true) },
      () => { if (active) setFullscreenHidden(false) },
    )
    return () => { active = false }
  }, [syncFullscreenGuide])
  const [accepted, setAccepted] = useState(false)
  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement)
  useEffect(() => {
    startAppInstallTracking()
    const entered = () => {
      setFullscreen(!!document.fullscreenElement)
      if (document.fullscreenElement) setDismissed(current => ({ ...current, fullscreen: true }))
    }
    document.addEventListener('fullscreenchange', entered)
    return () => document.removeEventListener('fullscreenchange', entered)
  }, [])
  const installEligible = install.secure && (install.available || hasManualAppInstall())
  const fullscreenEligible = document.fullscreenEnabled !== false && typeof document.documentElement.requestFullscreen === 'function'
  const guide: StartupGuide | null = install.installed || accepted || fullscreen ? null
    : !dismissed.install && !installHidden && installEligible ? 'install'
    : !dismissed.fullscreen && fullscreenHidden === false && fullscreenEligible ? 'fullscreen' : null
  return {
    guide, install,
    // Keep the visible guide open so its checkbox can be unchecked before dismissing it.
    preferences, saving, saveFailed,
    async setHidden(guide: StartupGuide, value: boolean) {
      setPreferences(current => ({ ...current, [guide]: value }))
      if (guide === 'install' || !syncFullscreenGuide) {
        writeBrowserStorage(preferenceKey(guide), value ? '1' : '0')
        return
      }
      setSaving(true)
      setSaveFailed(false)
      try {
        await mewFetch(fullscreenRoute, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hidden: value }), keepalive: true,
        }).then(json)
      } catch {
        setPreferences(current => ({ ...current, fullscreen: !value }))
        setSaveFailed(true)
      } finally {
        setSaving(false)
      }
    },
    dismiss(guide: StartupGuide) { setDismissed(current => ({ ...current, [guide]: true })) },
    installed() { setAccepted(true) },
  }
}
