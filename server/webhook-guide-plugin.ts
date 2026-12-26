import { readFileSync } from 'node:fs'
import MarkdownIt from 'markdown-it'
import type { Plugin } from 'vite'
import { LOCALES, type Locale } from '../src/i18n-locales.ts'

const markdown = new MarkdownIt()

function renderWebhookGuide(locale: Locale) {
  const directory = locale === 'en' ? '' : `${locale}/`
  const source = readFileSync(new URL(`../docs/${directory}configuration/webhooks.md`, import.meta.url), 'utf8')
  const title = markdown.utils.escapeHtml(source.split('\n')[0].replace(/^# /, ''))
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${title} · Mew</title>
<style>
  :root { color-scheme: light dark; font: 1rem/1.65 system-ui, sans-serif }
  body { margin: auto; max-width: 46rem; padding: 1rem clamp(1rem, 4vw, 3rem) 3rem; overflow-wrap: anywhere }
  h1, h2 { line-height: 1.3; text-wrap: balance }
  h1 { font-size: 1.65rem }
  h2 { font-size: 1.2rem; margin-top: 1.6em }
  ul, ol { padding-inline-start: 1.4rem }
  li + li { margin-top: .6rem }
  code { font-size: .9em; background: color-mix(in srgb, currentColor 8%, transparent); padding: .1em .25em }
  a { color: light-dark(#09604b, #94e3c1); text-underline-offset: .18em }
</style>
</head>
<body><main>${markdown.render(source)}</main></body>
</html>`
}

// Serve the same public guide in development and in the installed UI, including offline hosts.
export function webhookGuidePlugin() {
  const pages = new Map<string, Locale>(LOCALES.map(locale => [`guides/webhooks-${locale}.html`, locale] as const))
  return {
    name: 'mew-webhook-guides',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0].slice(1)
        const locale = path && pages.get(path)
        if (!locale) return next()
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(renderWebhookGuide(locale))
      })
    },
    generateBundle() {
      for (const [fileName, locale] of pages) {
        this.emitFile({ type: 'asset', fileName, source: renderWebhookGuide(locale) })
      }
    },
  } satisfies Plugin
}
