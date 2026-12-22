import { Extension } from '@tiptap/core'
import type MarkdownIt from 'markdown-it'

const cache = new Map<string, string>()
const budget = 2_000_000
let weight = 0
let worker: Worker | undefined
let sequence = 0
const pending = new Map<number, { source: string; promise: Promise<void>; finish: () => void }>()

function remember(source: string, html: string) {
  if (cache.has(source)) return
  const size = source.length + html.length
  if (size > budget) return
  while (cache.size >= 3 || weight + size > budget) {
    const [key, value] = cache.entries().next().value!
    weight -= key.length + value.length
    cache.delete(key)
  }
  cache.set(source, html)
  weight += size
}

function reset() {
  worker?.terminate()
  worker = undefined
  for (const job of pending.values()) job.finish()
  pending.clear()
}

function startWorker() {
  const parser = new Worker(new URL('./markdown.worker.ts', import.meta.url), { type: 'module' })
  parser.onmessage = ({ data }: MessageEvent<{ id: number; html?: string }>) => {
    const job = pending.get(data.id)
    if (!job) return
    if (typeof data.html === 'string') remember(job.source, data.html)
    pending.delete(data.id)
    job.finish()
  }
  parser.onerror = event => { event.preventDefault(); reset() }
  parser.onmessageerror = reset
  return parser
}

export function needsPreparation(source: string) {
  return typeof Worker !== 'undefined' && source.length >= 16_384 && source.length < budget && !cache.has(source)
}

export async function prepareMarkdown(source: string) {
  if (!needsPreparation(source)) return
  for (const job of pending.values()) if (job.source === source) return job.promise
  try {
    worker ??= startWorker()
    const id = ++sequence
    let resolve!: () => void
    const promise = new Promise<void>(done => { resolve = done })
    const timer = setTimeout(reset, 5000)
    pending.set(id, { source, promise, finish() { clearTimeout(timer); resolve() } })
    worker.postMessage({ id, source })
    return promise
  } catch { reset() }
}

// Replace only markdown-it's string rendering. Tiptap still owns normalization,
// extension DOM hooks, schema parsing and the synchronous fallback.
const wrapped = new WeakSet<MarkdownIt>()
function setup(md: MarkdownIt) {
  if (wrapped.has(md)) return
  wrapped.add(md)
  const render = md.render.bind(md)
  md.render = (source, env) => {
    const html = cache.get(source)
    if (env !== undefined || source.length < 16_384) return render(source, env)
    if (html === undefined) {
      const rendered = render(source)
      remember(source, rendered)
      return rendered
    }
    cache.delete(source)
    cache.set(source, html)
    return html
  }
}

export const PreparedMarkdown = Extension.create({
  name: 'preparedMarkdown',
  addStorage: () => ({ markdown: { parse: { setup } } }),
})
