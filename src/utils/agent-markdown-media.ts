import type MarkdownIt from 'markdown-it'
import { editorImageUrl } from './editor-image-url.ts'
import { mediaKind } from './media.ts'

export interface AgentMediaContext {
  workspacePath?: string | null
  resourceUrl?: (url: string) => string
}

interface MediaEnvironment {
  media?: AgentMediaContext
  hasMedia?: boolean
}

function mediaPath(src: string) {
  if (/^\/api\/(?:fs\/)?(?:raw|asset)\?/.test(src)) {
    return new URLSearchParams(src.split('?')[1]).get('path') ?? ''
  }
  return src.split(/[?#]/)[0]
}

function mediaSource(src: string, env: MediaEnvironment) {
  env.hasMedia = true
  const root = env.media?.workspacePath
  if (/^(?:https?:|\/\/|blob:|data:)/i.test(src)) return src
  // Markdown encodes Windows separators. Match drive paths in file URL form
  // while resolving them, then restore the native drive for server files.
  const drive = /^[a-z]:(?:\/|%5c)/i.test(src)
  const path = drive ? '/' + src.replace(/%5c/gi, '/') : src
  const workspace = root && /^[a-z]:/i.test(root) ? '/' + root : root
  return editorImageUrl(path, '', '.workspace', workspace ? { path: workspace } : null, url => {
    const resource = url.replace(/^\/api\/fs\/raw\?path=%2F(?=[a-z]%3A%2F)/i, '/api/fs/raw?path=')
    return env.media?.resourceUrl?.(resource) ?? resource
  })
}

export function installAgentMedia(md: MarkdownIt) {
  const escape = md.utils.escapeHtml
  function player(kind: 'audio' | 'video', src: string, label: string) {
    const inline = kind === 'video' ? ' playsinline' : ''
    return `<${kind} controls preload="metadata"${inline} src="${escape(src)}" aria-label="${escape(label)}"></${kind}>`
  }

  const image = md.renderer.rules.image!
  md.renderer.rules.image = (tokens, index, options, env, renderer) => {
    const token = tokens[index]
    const src = token.attrGet('src') ?? ''
    const kind = mediaKind(mediaPath(src))
    const url = mediaSource(src, env)
    if (kind === 'audio' || kind === 'video') return player(kind, url, token.content || mediaPath(src))
    token.attrSet('src', url)
    token.attrSet('aria-busy', 'true')
    return image(tokens, index, options, env, renderer) + '<span class="mew-image-skeleton" aria-hidden="true"></span>'
  }

  // Keep the original file link and keep native controls outside its click target.
  md.renderer.rules.link_close = (tokens, index, options, env, renderer) => {
    const close = renderer.renderToken(tokens, index, options)
    let start = index - 1
    while (start >= 0 && tokens[start].type !== 'link_open') {
      if (tokens[start].type === 'image') return close
      start--
    }
    const link = tokens[start]
    const src = link?.attrGet('href')
    if (!src || link.markup === 'linkify' || link.markup === 'autolink' || /^(?:#|\?|data:|mailto:)/i.test(src)) return close
    const path = mediaPath(src)
    const kind = mediaKind(path)
    if (kind !== 'image' && kind !== 'audio' && kind !== 'video' && !/\.svg$/i.test(path)) return close
    const label = path.split('/').pop() || path
    const url = mediaSource(src, env)
    if (kind === 'video' || kind === 'audio') return close + player(kind, url, label)
    return close + `<img aria-busy="true" loading="lazy" src="${escape(url)}" alt="${escape(label)}"><span class="mew-image-skeleton" aria-hidden="true"></span>`
  }
}
