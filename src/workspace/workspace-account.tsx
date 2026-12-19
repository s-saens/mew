import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { useToast } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import type { AuthStatus } from '../api/auth'
import { defaultCapabilities } from '../../shared/access-policy'
import { useAccountTheme } from '../hooks/use-account-theme'
import { useRootProjectTabs } from '../hooks/use-root-project-tabs'
import { useRefreshTasks } from '../hooks/use-refresh-tasks'
import { useMewcatNotifications } from '../hooks/use-mewcat-notifications'
import { applyFontPreferences, loadFontPreferences, saveFontPreferences } from '../utils/fontPreferences'
import { loadMewcatSkin, saveMewcatSkin } from '../utils/mewcatSkin'
import { deferredComponent } from '../components/deferred-component'
import { ProjectActionNoticeHost } from '../components/project-action-notice-host'
import { ProjectPreviewContext, openProjectPreview } from './project-preview-context'
import { LOCAL_BROWSER_OPEN_EVENT, localBrowserUrl } from '@mew/ui/local-browser'
import { getAppRuntime } from '../runtime/app-runtime'
import { ProjectSetupContext, type ProjectSetupRequest } from './project-setup-context'

const Mewcat = deferredComponent(async () => ({ default: (await import('../components/Mewcat')).Mewcat }), null)
const ProjectCreationAgentDialog = deferredComponent(async () => ({ default: (await import('../components/ProjectCreationAgentDialog')).ProjectCreationAgentDialog }))
type MewcatProps = ComponentProps<typeof Mewcat>
type MascotEntry = { owner: object; props: MewcatProps }
const MascotContext = createContext<((entry: MascotEntry | null, owner: object) => void) | null>(null)

function useAccountServices(auth: AuthStatus) {
  const { showToast, toast } = useToast()
  const { track } = useRefreshTasks()
  const capabilities = useMemo(() => auth.capabilities ?? defaultCapabilities(auth.role), [auth.capabilities, auth.role])
  const [themeSettings, setThemeSettings] = useAccountTheme(auth.role === 'guest' ? null : auth.email, error => showToast(error instanceof Error ? error.message : String(error)))
  const [fontPreferences, setFontPreferences] = useState(loadFontPreferences)
  const [mewcatSkin, setMewcatSkin] = useState(loadMewcatSkin)
  const projects = useRootProjectTabs(auth.role !== 'guest', track)
  useMewcatNotifications(capabilities.system, auth.email)
  useEffect(() => { applyFontPreferences(fontPreferences); saveFontPreferences(fontPreferences) }, [fontPreferences])
  useEffect(() => { saveMewcatSkin(mewcatSkin) }, [mewcatSkin])
  const value = useMemo(() => ({ role: auth.role, capabilities, themeSettings, setThemeSettings, fontPreferences, setFontPreferences, mewcatSkin, setMewcatSkin,
    projects }),
  [auth.role, capabilities, themeSettings, setThemeSettings, fontPreferences, mewcatSkin, projects])
  return { value, toast, showToast }
}

type AccountServices = ReturnType<typeof useAccountServices>['value']
const AccountContext = createContext<AccountServices | null>(null)

/** Account services live above every project and remain mounted when focus or layout changes. */
export function WorkspaceAccountProvider({ auth, children }: { auth: AuthStatus; children: ReactNode }) {
  const { value: services, toast, showToast } = useAccountServices(auth)
  const [mascot, setMascot] = useState<MascotEntry | null>(null)
  const [projectSetup, setProjectSetup] = useState<ProjectSetupRequest | null>(null)
  const capabilities = services.capabilities
  const registerMascot = useCallback((entry: MascotEntry | null, owner: object) => {
    setMascot(previous => entry ?? (previous?.owner === owner ? null : previous))
  }, [])
  const previewAllowed = !!auth.email && !auth.mustChangePassword && capabilities.terminal && getAppRuntime().kind !== 'demo'
  const openPreview = useCallback((url: string) => {
    try { openProjectPreview(url) }
    catch (error) { showToast(error instanceof Error ? error.message : String(error)) }
  }, [showToast])
  useEffect(() => {
    const openTerminalLink = (event: Event) => {
      const url = (event as CustomEvent<{ url?: unknown }>).detail?.url
      if (typeof url !== 'string' || !localBrowserUrl(url)) return
      event.preventDefault()
      if (previewAllowed) openPreview(url)
      else showToast(uiText('권한이 없습니다'))
    }
    window.addEventListener(LOCAL_BROWSER_OPEN_EVENT, openTerminalLink)
    return () => window.removeEventListener(LOCAL_BROWSER_OPEN_EVENT, openTerminalLink)
  }, [previewAllowed, openPreview, showToast])
  return <AccountContext.Provider value={services}><MascotContext.Provider value={registerMascot}><ProjectPreviewContext.Provider value={previewAllowed ? openPreview : null}><ProjectSetupContext.Provider value={capabilities.agent ? setProjectSetup : null}>
    {children}{toast}
    <ProjectActionNoticeHost enabled={capabilities.terminal} />
    {projectSetup && capabilities.agent && <ProjectCreationAgentDialog projectPath={projectSetup.projectPath} projectName={projectSetup.projectName}
      setupTitle={projectSetup.setupTitle} cacheAccount={auth.email ?? 'local'} onClose={() => {
        setProjectSetup(null)
        projectSetup.onClose?.()
      }} />}
    {mascot && <Mewcat key={auth.email ?? 'guest'} {...mascot.props}
      syncFullscreenGuide={!!auth.email && auth.role !== 'guest' && getAppRuntime().kind !== 'demo'} />}
  </ProjectSetupContext.Provider></ProjectPreviewContext.Provider></MascotContext.Provider></AccountContext.Provider>
}

/** The live mascot stays mounted above the views while its active project callbacks change. */
export function WorkspaceMewcat(props: MewcatProps) {
  const register = useContext(MascotContext)
  const owner = useRef({})
  useEffect(() => {
    register?.({ owner: owner.current, props }, owner.current)
    const identity = owner.current
    return () => register?.(null, identity)
  }, [register, props])
  return null
}

export function useWorkspaceAccount() {
  const services = useContext(AccountContext)
  if (!services) throw new Error('Workspace account services are unavailable')
  return services
}
