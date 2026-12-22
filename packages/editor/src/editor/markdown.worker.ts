import { createMarkdownRenderer } from './renderMarkdown.ts'

const render = createMarkdownRenderer()
self.onmessage = ({ data }: MessageEvent<{ id: number; source: string }>) => {
  const { id, source } = data
  try { self.postMessage({ id, html: render(source) }) }
  catch { self.postMessage({ id }) }
}
