export type RuntimeRemoval = 'uninstalled' | 'disconnected'
export type RuntimeRemovalPreview = { removesFiles: boolean; revision: string }

export type AgentRuntimeStatus = {
  id: string
  label: string
  surface: 'acp' | 'terminal'
  installed: boolean
  connectorInstalled?: boolean
  cliInstalled?: boolean
  removal?: RuntimeRemoval
  installing: boolean
  removing?: boolean
  installable: boolean
  uninstallable: boolean
  logoutable: boolean
  installBlocker?: 'configured-command'
  installation?: { state: 'running' | 'succeeded' | 'failed'; output: string }
}
