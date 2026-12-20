import type { Doc } from 'yjs'
import type { Awareness } from 'y-protocols/awareness'
import type { AuthStatus } from '../api/auth.ts'
import type { WorkspaceScope } from '../../shared/workspace-scope.ts'

export interface AppTransport {
  readonly resourceGeneration?: number
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
  upload?(input: string, body: FormData, onProgress: (percent: number) => void): Promise<Response>
  socket(url: string, protocols?: string | string[]): WebSocket
  close(): void
}

export interface CollaborationSession {
  source?: import('../utils/yrs-replica.ts').YrsSource
  needsSeed?: boolean
  ydoc: Doc
  awareness: Awareness
  synced: boolean
  connected: boolean
  markSeeded?: () => void
}

export interface CollaborationProvider {
  open(
    identity: { project: string; path: string; authEmail: string | null } & Partial<WorkspaceScope>,
    onState: (session: CollaborationSession) => void,
  ): { close(): void }
  close(): void
}

export interface AppRuntime {
  kind?: 'live' | 'demo'
  transport?: AppTransport
  collaboration?: CollaborationProvider
  initialAuth?: AuthStatus
  basePath?: string
  controls?: { label: string; reset(): void }
  onLoggedOut?(): void
  onAuthChanged?(status: AuthStatus): boolean
  publicBaseUrl?: string
  resourceUrl?(url: string): string
  prepareResourceUrl?(url: string, signal?: AbortSignal): Promise<string>
  releaseResourceUrl?(url: string): void
}

let runtime: AppRuntime = {}

/** Select the execution environment before loading the application entrypoint. */
export function configureAppRuntime(next: AppRuntime): void {
  const previous = runtime
  runtime = next
  if (previous.transport !== next.transport) previous.transport?.close()
  if (previous.collaboration !== next.collaboration) previous.collaboration?.close()
}

export function getAppRuntime(): AppRuntime {
  return runtime
}

/** DOM resource consumers need the same environment boundary as fetch callers. */
export function appResourceUrl(url: string): string {
  return runtime.resourceUrl?.(url) ?? url
}

/** Custom-scheme hosts still expose a conventional URL to existing socket callers. */
export function appSocketUrl(url: string): URL {
  return new URL(url, location.protocol === 'mew-app:' ? 'https://workspace/' : location.href)
}

/** Expensive downloads are prepared only after an explicit user action. */
export async function prepareAppResourceUrl(url: string, signal?: AbortSignal): Promise<string> {
  return runtime.prepareResourceUrl?.(url, signal) ?? url
}

/** Keep application navigation inside the entrypoint selected by its host. */
export function normalizeWorkspaceLocation(): void {
  if (location.pathname.startsWith('/__mew_ui/')) return
  const path = runtime.basePath ?? '/'
  if (location.pathname !== path) history.replaceState(null, '', path)
}
