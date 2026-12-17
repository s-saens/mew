import { publicMewBaseUrl } from './port-preview-url.ts'
import { parsePublicPagePath, parsePublicSharePath } from '../../shared/app-route.ts'

/** Full public address for a server-provided host-relative page or legacy capability path. */
export function publicShareUrl(address: string): string {
  if (!/^\/[^/?#]/.test(address) || /[?#\\]/.test(address) || !parsePublicSharePath(address) && !parsePublicPagePath(address)) throw new Error('공개 링크가 올바르지 않습니다.')
  return `${publicMewBaseUrl()}${address}`
}
