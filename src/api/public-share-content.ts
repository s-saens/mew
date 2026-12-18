import type { PublicPageFile, PublicPageInfo, PublicShareInfo } from '../../shared/public-share.ts'
import type { FileVersion } from '../../shared/file-version.ts'
import type { DbView } from '@mew/editor'
export type { PublicShareFile } from '../../shared/public-share.ts'
import type { PublicShareFile } from '../../shared/public-share.ts'
import type { TreeNode } from './client.ts'
import { mewFetch } from '../utils/remote-transport.ts'

export interface PublicShareIdentity { type: 'f' | 'd'; id: string }
export type PublicShareMetadata = PublicShareInfo

export class PublicShareError extends Error {
  readonly status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

export function publicShareApiPath(share: PublicShareIdentity, action = '', filePath?: string): string {
  const base = `/api/public-shares/${share.type}/${encodeURIComponent(share.id)}${action ? '/' + action : ''}`
  return filePath === undefined ? base : `${base}?path=${encodeURIComponent(filePath)}`
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const timeout = AbortSignal.timeout(30_000)
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  const response = await mewFetch(url, { ...init, signal, cache: 'no-store', credentials: 'omit' })
  if (!response.ok) {
    const detail = await response.json().catch(() => null) as { error?: string } | null
    throw new PublicShareError(response.status, detail?.error ?? response.statusText)
  }
  return response.json() as Promise<T>
}

export function fetchPublicShare(share: PublicShareIdentity, signal?: AbortSignal): Promise<PublicShareMetadata> {
  return request(publicShareApiPath(share), { signal })
}
export function fetchPublicShareTree(share: PublicShareIdentity, path = '', signal?: AbortSignal): Promise<{ tree: TreeNode[] }> {
  return request(publicShareApiPath(share, 'tree', path), { signal })
}
export function fetchPublicShareFile(share: PublicShareIdentity, path: string, signal?: AbortSignal): Promise<PublicShareFile> {
  return request(publicShareApiPath(share, 'file', path), { signal })
}

export function waitForPublicFile<T extends PublicShareFile>(url: string, file: T, signal: AbortSignal): Promise<T | null> {
  const query = new URLSearchParams({ since: file.version.tag ?? '', databases: file.databaseRevision ?? '' })
  return request(`${url}&${query}`, { signal })
}

// Path-addressed public pages use project-relative paths under one project ID.
export function publicPageApiPath(project: string, action: '' | 'tree' | 'file' | 'raw', path: string, from?: string): string {
  const query = new URLSearchParams({ path, ...(from === undefined ? {} : { from }) })
  return `/api/public-shares/pages/${encodeURIComponent(project)}${action ? '/' + action : ''}?${query}`
}
export function fetchPublicPage(project: string, path: string, signal?: AbortSignal): Promise<PublicPageInfo> {
  return request(publicPageApiPath(project, '', path), { signal })
}
export function fetchPublicPageTree(project: string, path: string, signal?: AbortSignal): Promise<{ tree: TreeNode[] }> {
  return request(publicPageApiPath(project, 'tree', path), { signal })
}
export function fetchPublicPageFile(project: string, path: string, signal?: AbortSignal): Promise<PublicPageFile> {
  return request(publicPageApiPath(project, 'file', path), { signal })
}
export function savePublicPageFile(project: string, path: string, content: string, baseVersion: string, signal?: AbortSignal): Promise<{ version: FileVersion }> {
  return request(`/api/public-shares/pages/${encodeURIComponent(project)}/file`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, content, baseVersion }), signal,
  })
}
export function fetchPublicPageDatabase(project: string, from: string, id: string): Promise<DbView> {
  return request(`/api/public-shares/pages/${encodeURIComponent(project)}/db/${encodeURIComponent(id)}?${new URLSearchParams({ from })}`)
}
