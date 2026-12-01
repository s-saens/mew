import { createContext, useContext } from 'react'
import { uiText } from '@mew/ui/i18n-core'
import { localAppPreviewTarget, localAppPreviewUrl } from '../utils/port-preview-url'

export const ProjectPreviewContext = createContext<((url: string) => void) | null>(null)

export function useProjectPreview() { return useContext(ProjectPreviewContext) }

/** Keep the new tab in the click gesture, including when Mew runs inside the device launcher. */
export function openProjectPreview(raw: string) {
  const url = new URL(raw)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error(uiText('브라우저 주소가 올바르지 않습니다'))
  const target = localAppPreviewTarget(url.href) ? localAppPreviewUrl(url.href) : url.href
  window.open(target, '_blank', 'noopener,noreferrer')
}
