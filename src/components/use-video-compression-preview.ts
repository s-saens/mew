import { useCallback, useEffect, useRef, useState } from 'react'
import {
  processAgentVideo,
  renderCompressedVideoFrame,
  type MediaProbeInfo,
  type ProcessedMediaResult,
  type VideoPrepSettings,
} from '../utils/agent-media-compress'

/** A finished encode. It is current only while `settings` is the item's settings object. */
export interface VideoCompressionResult {
  settings: VideoPrepSettings
  result: ProcessedMediaResult
  url: string | null
}

export interface VideoCompressionTarget {
  id: string
  file: File
  probe: MediaProbeInfo
  settings: VideoPrepSettings
  /** Encode matching the current settings, if finished. */
  ready: VideoCompressionResult | null
}

interface VideoCompressionJob {
  settings: VideoPrepSettings
  report?: (ratio: number) => void
  start: () => Promise<ProcessedMediaResult>
}

interface Options {
  target: VideoCompressionTarget | null
  showOriginal: boolean
  playing: boolean
  setPlaying: (playing: boolean) => void
  /** Playhead in source time. */
  currentTime: number
  setCurrentTime: (time: number) => void
  onResult: (id: string, result: VideoCompressionResult) => void
}

const FRAME_DELAY_MS = 100
const ENCODE_DELAY_MS = 400

/**
 * Shows the frame under the playhead at the selected compression first, then swaps in the
 * complete compressed video once its background encode finishes.
 */
export function useVideoCompressionPreview({ target, showOriginal, playing, setPlaying, currentTime, setCurrentTime, onResult }: Options) {
  const sourceRef = useRef<HTMLVideoElement | null>(null)
  const resultRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const jobRef = useRef<VideoCompressionJob | null>(null)
  const [frameReady, setFrameReady] = useState(false)
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)

  const id = target?.id
  const settings = target?.settings
  const ready = target?.ready ?? null
  const resultVisible = !!ready?.url && loadedUrl === ready.url && !showOriginal
  // A finished encode without a URL means the original is what gets attached.
  const frameVisible = frameReady && !playing && !showOriginal && !(ready && !ready.url)

  const toResultTime = (time: number) => settings ? Math.max(0, (time - settings.trimStart) / settings.speed) : time
  const toSourceTime = (time: number) => settings ? settings.trimStart + time * settings.speed : time
  const activeElement = () => resultVisible ? resultRef.current : sourceRef.current
  const activeTime = () => {
    const el = activeElement()
    return el ? (resultVisible ? toSourceTime(el.currentTime) : el.currentTime) : currentTime
  }

  useEffect(() => { setFrameReady(false) }, [id])

  // Complete encode in the background; attaching adopts the same job instead of restarting it.
  useEffect(() => {
    if (!target || target.ready) return
    const controller = new AbortController()
    let promise: Promise<ProcessedMediaResult> | null = null
    const job: VideoCompressionJob = {
      settings: target.settings,
      start: () => promise ??= processAgentVideo(target.file, target.probe, target.settings, {
        signal: controller.signal,
        onProgress: ratio => {
          if (controller.signal.aborted) return
          setProgress(Math.min(99, Math.round(ratio * 100)))
          job.report?.(ratio)
        },
      }),
    }
    jobRef.current = job
    setProgress(0)
    const timer = setTimeout(() => {
      job.start().then(result => {
        if (controller.signal.aborted) return
        onResult(target.id, {
          settings: target.settings,
          result,
          url: result.keptOriginal ? null : URL.createObjectURL(result.file),
        })
      }, () => {})
    }, ENCODE_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
      if (jobRef.current === job) jobRef.current = null
    }
    // The settings object is replaced on every change, so it identifies the encode.
  }, [id, settings])

  // Compressed still for the playhead while the complete encode is not available.
  const frameTime = target && !ready && !playing ? currentTime : null
  useEffect(() => {
    if (!target || frameTime === null) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      renderCompressedVideoFrame(target.file, target.probe, target.settings, frameTime, controller.signal).then(frame => {
        const canvas = canvasRef.current
        if (frame && canvas && !controller.signal.aborted) {
          canvas.width = frame.displayWidth
          canvas.height = frame.displayHeight
          canvas.getContext('2d')?.drawImage(frame, 0, 0)
        }
        frame?.close()
        if (!controller.signal.aborted) setFrameReady(!!frame && !!canvas)
      }).catch(() => {
        if (!controller.signal.aborted) setFrameReady(false)
      })
    }, FRAME_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [id, settings, frameTime])

  const seek = (time: number) => {
    if (sourceRef.current) sourceRef.current.currentTime = time
    if (resultRef.current) resultRef.current.currentTime = toResultTime(time)
    setFrameReady(false)
    setCurrentTime(time)
  }

  /** Pauses and holds the visible picture so a settings change never flashes the original. */
  const holdForChange = () => {
    const el = activeElement()
    if (!el || !target) return
    const time = activeTime()
    el.pause()
    // The compressed element unmounts with this change, before its pause event is delivered.
    setPlaying(false)
    const canvas = canvasRef.current
    if (!frameVisible && canvas && el.videoWidth > 0 && el.readyState >= 2) {
      canvas.width = el.videoWidth
      canvas.height = el.videoHeight
      canvas.getContext('2d')?.drawImage(el, 0, 0)
      setFrameReady(true)
    }
    if (resultVisible && sourceRef.current) sourceRef.current.currentTime = time
    setCurrentTime(time)
  }

  /** Aligns the element about to be shown and carries playback over to it. */
  const handOver = (from: HTMLVideoElement | null, to: HTMLVideoElement | null, time: number) => {
    if (!from || !to) return
    const wasPlaying = !from.paused
    from.pause()
    to.currentTime = time
    if (wasPlaying) void to.play().catch(() => {})
  }

  const syncOriginalToggle = () => {
    if (!ready?.url || loadedUrl !== ready.url) return
    const time = activeTime()
    if (resultVisible) handOver(resultRef.current, sourceRef.current, time)
    else handOver(sourceRef.current, resultRef.current, toResultTime(time))
  }

  const handleResultLoaded = () => {
    if (resultRef.current) resultRef.current.currentTime = toResultTime(activeTime())
  }

  // The first completed seek means the matching frame is painted, so the swap is not visible.
  const handleResultSeeked = () => {
    if (!ready?.url || loadedUrl === ready.url) return
    setLoadedUrl(ready.url)
    setFrameReady(false)
    const source = sourceRef.current
    if (!showOriginal && source && !source.paused) handOver(source, resultRef.current, toResultTime(source.currentTime))
  }

  /** The encode for these settings, sharing work already done in the background. */
  const finish = useCallback(async (
    wanted: VideoPrepSettings,
    report: (ratio: number) => void,
    signal: AbortSignal,
  ): Promise<ProcessedMediaResult | null> => {
    const job = jobRef.current
    if (!job || job.settings !== wanted) return null
    job.report = report
    let onAbort = () => {}
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new DOMException('Aborted', 'AbortError'))
      signal.addEventListener('abort', onAbort, { once: true })
    })
    try {
      return await Promise.race([job.start(), aborted])
    } catch (err) {
      if (signal.aborted) throw err
      return null
    } finally {
      job.report = undefined
      signal.removeEventListener('abort', onAbort)
    }
  }, [])

  return {
    sourceRef,
    resultRef,
    canvasRef,
    resultVisible,
    frameVisible,
    canCompare: frameReady || (!!ready?.url && loadedUrl === ready.url),
    progress: target && !ready ? progress : null,
    activeElement,
    activeTime,
    seek,
    holdForChange,
    syncOriginalToggle,
    handleResultLoaded,
    handleResultSeeked,
    finish,
  }
}
