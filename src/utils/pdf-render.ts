import { MAX_PAGE_PIXELS } from './pdf-geometry.ts'

type Job = { page: number; render: () => Promise<void> }

/** Prioritize the current reading position, even when React mounts the previous page first. */
export class PdfRenderQueue {
  private pending = new Set<Job>()
  private active?: Job
  private current = 1
  private first = 1
  private last = 1
  private direction = 1

  focus(current: number, first: number, last: number) {
    if (current !== this.current) this.direction = Math.sign(current - this.current)
    this.current = current
    this.first = first
    this.last = last
  }

  private priority(page: number) {
    if (page === this.current) return 0
    if (page >= this.first && page <= this.last) return 1
    return Math.sign(page - this.current) === this.direction ? 2 : 3
  }

  run(page: number, render: Job['render']) {
    const job = { page, render }
    this.pending.add(job)
    queueMicrotask(this.next)
    return () => {
      this.pending.delete(job)
      // A cancelled getPage may still be waiting for the network.
      if (this.active === job) {
        this.active = undefined
        queueMicrotask(this.next)
      }
    }
  }

  private next = () => {
    if (this.active) return
    let job: Job | undefined
    for (const candidate of this.pending) {
      if (!job || this.priority(candidate.page) < this.priority(job.page)) job = candidate
    }
    if (!job) return
    this.pending.delete(job)
    this.active = job
    void job.render().finally(() => {
      if (this.active !== job) return
      this.active = undefined
      this.next()
    })
  }
}

type Raster = { canvas: HTMLCanvasElement; scale: number; ratio: number }

/** Only finished paper canvases from this document. Never retain ink or a PDF.js page. */
export class PdfPageCache {
  private pages = new Map<number, Raster>()
  private pixels = 0
  private enabled = false

  setReading(enabled: boolean) {
    this.enabled = enabled
    if (!enabled) for (const number of this.pages.keys()) this.drop(number)
  }

  // React releases outgoing canvases before the incoming page can take its raster.
  prioritize(number: number) {
    const item = this.pages.get(number)
    if (!item) return
    this.pages.delete(number)
    this.pages.set(number, item)
  }

  take(number: number, scale: number, ratio: number) {
    const item = this.pages.get(number)
    if (!item) return
    if (item.scale !== scale || item.ratio !== ratio) {
      this.drop(number)
      return
    }
    this.pages.delete(number)
    this.pixels -= item.canvas.width * item.canvas.height
    return item.canvas
  }

  remember(number: number, item: Raster) {
    const { canvas } = item
    canvas.remove()
    if (!this.enabled) {
      canvas.width = canvas.height = 0
      return
    }
    this.drop(number)
    this.pages.set(number, item)
    this.pixels += canvas.width * canvas.height
    while (this.pages.size > 4 || this.pixels > MAX_PAGE_PIXELS) this.drop(this.pages.keys().next().value!)
  }

  private drop(number: number) {
    const item = this.pages.get(number)
    if (!item) return
    this.pages.delete(number)
    this.pixels -= item.canvas.width * item.canvas.height
    item.canvas.width = item.canvas.height = 0
  }
}
