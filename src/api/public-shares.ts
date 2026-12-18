import type { PublicShare, PublicShareSetting } from '../../shared/public-share.ts'
import type { mewFetch } from '../utils/remote-transport.ts'
import { json } from './response.ts'

export function createPublicSharesClient(fetch: typeof mewFetch) {
  async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
    const timeout = AbortSignal.timeout(30_000)
    return fetch(url, { ...init, signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout }).then(json<T>)
  }

  async function fetchPublicShare(project: string, path: string, signal?: AbortSignal): Promise<PublicShare | null> {
    const result = await request<{ share: PublicShare | null }>(`/api/public-shares?project=${encodeURIComponent(project)}&path=${encodeURIComponent(path)}`, { signal })
    return result.share
  }

  async function listPublicShares(project: string, signal?: AbortSignal): Promise<PublicShare[]> {
    const result = await request<{ shares: PublicShare[] }>(`/api/public-shares/list?project=${encodeURIComponent(project)}`, { signal })
    return result.shares
  }

  /** `descendants` also clears nested publications so the whole subtree follows this setting. */
  async function setPublicShare(project: string, path: string, mode: PublicShareSetting, signal?: AbortSignal, descendants = false): Promise<PublicShare | null> {
    const result = await request<{ share: PublicShare | null }>('/api/public-shares', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project, path, mode, ...(descendants ? { descendants: true } : {}) }), signal,
    })
    return result.share
  }

  /** Sets the custom address name of a published item; null or empty returns it to its random code. */
  async function setPublicShareName(project: string, path: string, name: string | null, signal?: AbortSignal): Promise<PublicShare> {
    const result = await request<{ share: PublicShare }>('/api/public-shares/name', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project, path, name }), signal,
    })
    return result.share
  }

  return { fetchPublicShare, listPublicShares, setPublicShare, setPublicShareName }
}
