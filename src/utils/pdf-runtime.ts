import { GlobalWorkerOptions, getDocument, PDFDataRangeTransport, PDFWorker, version } from 'pdfjs-dist'
import type { InkStroke } from './pdf-geometry'

const assets = `/pdf-assets/${version}/`
GlobalWorkerOptions.workerSrc = `${assets}pdf.worker.mjs`

const CHUNK_SIZE = 256 * 1024
type PdfFetch = (url: string, init: RequestInit) => Promise<Response>

async function readRange(request: PdfFetch, url: string, signal: AbortSignal, begin: number, end: number, expected?: { revision: string; length: number }) {
  const response = await request(expected ? `${url}&revision=${encodeURIComponent(expected.revision)}` : url, {
    headers: { Range: `bytes=${begin}-${end - 1}` }, cache: 'no-store', signal,
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const revision = response.headers.get('X-Mew-Pdf-Revision')
  if (!revision || expected && expected.revision !== revision) throw new Error('Invalid PDF revision')
  const editable = response.headers.get('X-Mew-Pdf-Editable') === 'true'
  // A server that ignores Range can still supply the entire initial document.
  if (!expected && response.status === 200) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    return { revision, editable, bytes, length: bytes.length }
  }
  const range = response.headers.get('Content-Range')
  const length = expected?.length ?? Number(range?.split('/')[1])
  const limit = Math.min(end, length)
  if (response.status !== 206 || !Number.isSafeInteger(length) || limit <= begin ||
      range !== `bytes ${begin}-${limit - 1}/${length}`) throw new Error('Invalid PDF range')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.length !== limit - begin) throw new Error('Incomplete PDF range')
  return { revision, editable, bytes, length }
}

/** Overlap worker startup with the first read. Pin all subsequent reads to that response's revision. */
export async function loadPdf(url: string, request: PdfFetch, signal: AbortSignal, onRangeError: (error: unknown) => void) {
  const worker = new PDFWorker()
  try {
    const [first] = await Promise.all([readRange(request, url, signal, 0, CHUNK_SIZE), worker.promise])
    signal.throwIfAborted()
    const { revision, editable, bytes, length } = first
    const range = bytes.length < length ? new PDFDataRangeTransport(length, bytes, true) : null
    if (range) {
      range.requestDataRange = (begin, end) => {
        void readRange(request, url, signal, begin, end, { revision, length }).then(chunk => {
          if (!signal.aborted) range.onDataRange(begin, chunk.bytes)
        }).catch(error => { if (!signal.aborted) onRangeError(error) })
      }
    }
    const task = getDocument({
      worker, ...(range ? { range } : { data: bytes }),
      cMapUrl: `${assets}cmaps/`, cMapPacked: true, standardFontDataUrl: `${assets}standard_fonts/`,
      wasmUrl: `${assets}wasm/`, iccUrl: `${assets}iccs/`,
      disableAutoFetch: true, disableStream: true, rangeChunkSize: CHUNK_SIZE,
    })
    // Explicitly supplied workers belong to the viewer.
    signal.addEventListener('abort', () => {
      void task.destroy().catch(() => {}).finally(() => worker.destroy())
    }, { once: true })
    return { revision, editable, task }
  } catch (error) {
    worker.destroy()
    throw error
  }
}

export function exportPdf(bytes: Uint8Array, strokes: InkStroke[], signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./pdf-save-worker.ts', import.meta.url), { type: 'module' })
    const cleanup = () => { worker.terminate(); signal.removeEventListener('abort', abort) }
    const abort = () => { cleanup(); reject(new DOMException('Aborted', 'AbortError')) }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) { abort(); return }
    worker.onmessage = event => { cleanup(); if (event.data.error) reject(new Error(event.data.error)); else resolve(event.data.bytes) }
    worker.onerror = event => { cleanup(); reject(new Error(event.message)) }
    worker.postMessage({ bytes, strokes }, [bytes.buffer])
  })
}
