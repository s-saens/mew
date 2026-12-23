import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, SyntheticEvent } from 'react'
import {
  Check,
  Eye,
  MediaImage,
  MusicDoubleNote,
  Pause,
  Play,
  SoundHigh,
  SoundOff,
  Undo,
  VideoCamera,
  Xmark,
} from 'iconoir-react'
import { DialogFrame, HoverTipLayer, LoadingIndicator } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { DeferredDrawingEditor } from './drawing/deferred-drawing-editor'
import type { DrawingEditorHandle } from './drawing/DrawingEditor'
import { useUiLocale } from '@mew/ui/i18n'
import { useVideoCompressionPreview, type VideoCompressionResult } from './use-video-compression-preview'
import {
  IMAGE_SCALE_MIN,
  QUALITY_MAX,
  QUALITY_MIN,
  VIDEO_FPS_MIN,
  VIDEO_SPEED_MAX,
  VIDEO_SPEED_MIN,
  videoMaxFps,
  VIDEO_SCALE_MIN,
  audioBitrateForQuality,
  clampPercent,
  clampTrimRange,
  createAudioPresetSettings,
  createImagePresetSettings,
  createVideoPresetSettings,
  estimateAudioOutputBytes,
  estimateVideoOutputBytes,
  formatMediaBytes,
  formatMediaDuration,
  isOpusAudioEncoderSupported,
  isTrimModified,
  prepMediaKind,
  probeMediaFile,
  processAgentAudio,
  processAgentImage,
  processAgentVideo,
  reductionPercent,
  scaledDimensions,
  wavSampleRateForQuality,
  type AudioPrepSettings,
  type ImagePrepSettings,
  type ImageOutputType,
  type MediaPrepSettings,
  type MediaProbeInfo,
  type PrepMediaKind,
  type ProcessedMediaResult,
  type VideoPrepSettings,
} from '../utils/agent-media-compress'

export interface AgentMediaPrepDialogProps {
  files: File[]
  editing?: boolean
  preserveType?: ImageOutputType
  onConfirm: (files: File[]) => void | Promise<void>
  onCancel: () => void
}

interface MediaBatchEntry {
  id: string
  order: number
  file: File
  kind: PrepMediaKind | null
}

interface MediaPrepItemState {
  id: string
  order: number
  file: File
  kind: PrepMediaKind
  sourceUrl: string
  /** The unedited image the canvas draws on; sourceUrl follows the edited result. */
  originalUrl: string
  originalFile: File
  probe: MediaProbeInfo | null
  probing: boolean
  settings: MediaPrepSettings
  imagePreview: (ProcessedMediaResult & { url: string | null }) | null
  imageComputing: boolean
  videoPreview: VideoCompressionResult | null
}

/** The finished encode for the item's current settings; every settings change replaces the object. */
function currentVideoResult(item: MediaPrepItemState): VideoCompressionResult | null {
  return item.videoPreview?.settings === item.settings ? item.videoPreview : null
}


function initialSettingsForKind(kind: PrepMediaKind, animatedOrVector = false): MediaPrepSettings {
  if (kind === 'image') return createImagePresetSettings(animatedOrVector ? 'original' : 'optimal', 0, 0)
  if (kind === 'video') return createVideoPresetSettings('optimal', 0, 0, 0)
  return createAudioPresetSettings('optimal', 0)
}

function MediaKindGlyph({ kind, size = 14 }: { kind: PrepMediaKind; size?: number }) {
  if (kind === 'image') return <MediaImage width={size} height={size} aria-hidden="true" />
  if (kind === 'video') return <VideoCamera width={size} height={size} aria-hidden="true" />
  return <MusicDoubleNote width={size} height={size} aria-hidden="true" />
}

interface TrimBarProps {
  duration: number
  trimStart: number
  trimEnd: number
  currentTime: number
  playing: boolean
  waveform: number[] | null
  disabled?: boolean
  onTogglePlay: () => void
  onSeek: (time: number) => void
  onChange: (nextStart: number, nextEnd: number) => void
  onReset: () => void
}

function MediaTrimBar({
  duration,
  trimStart,
  trimEnd,
  currentTime,
  playing,
  waveform,
  disabled,
  onTogglePlay,
  onSeek,
  onChange,
  onReset,
}: TrimBarProps) {
  const trackRef = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState<'start' | 'end' | 'seek' | null>(null)
  const modified = isTrimModified(trimStart, trimEnd, duration)
  const span = Math.max(0, trimEnd - trimStart)
  const startPct = duration > 0 ? (trimStart / duration) * 100 : 0
  const endPct = duration > 0 ? (trimEnd / duration) * 100 : 100
  const playPct = duration > 0 ? Math.max(0, Math.min(100, (currentTime / duration) * 100)) : 0

  const timeFromClientX = useCallback((clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || duration <= 0) return 0
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    return Math.round(ratio * duration * 100) / 100
  }, [duration])

  const applyHandle = useCallback((role: 'start' | 'end' | 'seek', time: number) => {
    if (role === 'start') {
      const clamped = clampTrimRange(Math.min(time, trimEnd - 0.2), trimEnd, duration)
      onChange(clamped.trimStart, clamped.trimEnd)
      onSeek(clamped.trimStart)
    } else if (role === 'end') {
      const clamped = clampTrimRange(trimStart, Math.max(time, trimStart + 0.2), duration)
      onChange(clamped.trimStart, clamped.trimEnd)
      onSeek(clamped.trimEnd)
    } else {
      onSeek(Math.max(trimStart, Math.min(trimEnd, time)))
    }
  }, [duration, onChange, onSeek, trimEnd, trimStart])

  const handlePointerDown = (role: 'start' | 'end' | 'seek') => (event: ReactPointerEvent<HTMLElement>) => {
    if (disabled || duration <= 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(role)
    applyHandle(role, timeFromClientX(event.clientX))
  }

  const handlePointerMove = (role: 'start' | 'end' | 'seek') => (event: ReactPointerEvent<HTMLElement>) => {
    if (dragging !== role) return
    applyHandle(role, timeFromClientX(event.clientX))
  }

  const handlePointerUp = (role: 'start' | 'end' | 'seek') => (event: ReactPointerEvent<HTMLElement>) => {
    if (dragging !== role) return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    setDragging(null)
  }

  const handleKeyDown = (role: 'start' | 'end') => (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (disabled || duration <= 0) return
    const step = event.shiftKey ? 0.1 : 0.5
    let next: number | null = null
    if (event.key === 'ArrowLeft') next = (role === 'start' ? trimStart : trimEnd) - step
    else if (event.key === 'ArrowRight') next = (role === 'start' ? trimStart : trimEnd) + step
    else if (event.key === 'Home') next = role === 'start' ? 0 : trimStart + 0.2
    else if (event.key === 'End') next = role === 'start' ? trimEnd - 0.2 : duration
    if (next === null) return
    event.preventDefault()
    applyHandle(role, next)
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-edge bg-surface-raised/80 px-2.5 py-2">
      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
        <div className="flex items-center gap-1.5 font-medium text-ink">
          <span>{uiText('구간 자르기')}</span>
          <span className="tabular-nums text-ink-secondary">
            {formatMediaDuration(trimStart)} – {formatMediaDuration(trimEnd)} ({formatMediaDuration(span)})
          </span>
        </div>
        <button
          type="button"
          onClick={onReset}
          disabled={disabled || !modified}
          aria-label={uiText('구간 초기화')}
          data-tip={uiText('구간 초기화')}
          className="flex h-6 w-6 items-center justify-center rounded-md text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-35"
        >
          <Undo width={13} height={13} aria-hidden="true" />
        </button>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onTogglePlay}
          disabled={disabled || duration <= 0}
          aria-label={playing ? uiText('일시정지') : uiText('선택 구간 재생')}
          data-tip={playing ? uiText('일시정지') : uiText('선택 구간 재생')}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-edge-strong bg-surface text-ink transition-colors hover:bg-surface-hover disabled:opacity-40"
        >
          {playing
            ? <Pause width={14} height={14} aria-hidden="true" />
            : <Play width={14} height={14} aria-hidden="true" />}
        </button>

        <div
          ref={trackRef}
          onPointerDown={handlePointerDown('seek')}
          onPointerMove={handlePointerMove('seek')}
          onPointerUp={handlePointerUp('seek')}
          onPointerCancel={handlePointerUp('seek')}
          className={`relative flex-1 select-none touch-none overflow-visible rounded-md border border-edge-strong bg-surface-deep/70 ${waveform ? 'h-10' : 'h-7'}`}
        >
          {waveform && waveform.length > 0 && (
            <div className="pointer-events-none absolute inset-x-1 inset-y-1 flex items-center gap-[1.5px]">
              {waveform.map((peak, idx) => {
                const posPct = ((idx + 0.5) / waveform.length) * 100
                const inRange = posPct >= startPct && posPct <= endPct
                return (
                  <span
                    key={idx}
                    className={`flex-1 rounded-full ${inRange ? 'bg-accent/80' : 'bg-ink-muted/30'}`}
                    style={{ height: `${Math.max(12, Math.round(peak * 100))}%` }}
                  />
                )
              })}
            </div>
          )}

          {/* Dimmed excluded edges */}
          <div
            className="pointer-events-none absolute inset-y-0 left-0 rounded-l-md bg-black/35"
            style={{ width: `${startPct}%` }}
          />
          <div
            className="pointer-events-none absolute inset-y-0 right-0 rounded-r-md bg-black/35"
            style={{ width: `${Math.max(0, 100 - endPct)}%` }}
          />

          {/* Selected range highlight border */}
          <div
            className="pointer-events-none absolute inset-y-0 border-y-2 border-accent bg-accent/10"
            style={{ left: `${startPct}%`, width: `${Math.max(0, endPct - startPct)}%` }}
          />

          {/* Playhead */}
          {duration > 0 && (
            <div
              className="pointer-events-none absolute inset-y-0 w-0.5 bg-ink-bright"
              style={{ left: `${playPct}%` }}
            />
          )}

          {/* Start handle */}
          <div
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-label={uiText('시작 지점')}
            aria-valuemin={0}
            aria-valuemax={Math.round(Math.max(0, trimEnd - 0.2) * 100) / 100}
            aria-valuenow={trimStart}
            aria-valuetext={formatMediaDuration(trimStart)}
            onPointerDown={handlePointerDown('start')}
            onPointerMove={handlePointerMove('start')}
            onPointerUp={handlePointerUp('start')}
            onPointerCancel={handlePointerUp('start')}
            onKeyDown={handleKeyDown('start')}
            style={{ left: `${startPct}%` }}
            className="absolute inset-y-0 -ml-2.5 flex w-5 cursor-ew-resize items-center justify-center focus:outline-none"
          >
            <span className="h-full w-2 rounded-l-sm bg-accent shadow-sm ring-1 ring-black/25" />
          </div>

          {/* End handle */}
          <div
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-label={uiText('끝 지점')}
            aria-valuemin={Math.round(Math.min(duration, trimStart + 0.2) * 100) / 100}
            aria-valuemax={Math.round(duration * 100) / 100}
            aria-valuenow={trimEnd}
            aria-valuetext={formatMediaDuration(trimEnd)}
            onPointerDown={handlePointerDown('end')}
            onPointerMove={handlePointerMove('end')}
            onPointerUp={handlePointerUp('end')}
            onPointerCancel={handlePointerUp('end')}
            onKeyDown={handleKeyDown('end')}
            style={{ left: `${endPct}%` }}
            className="absolute inset-y-0 -ml-2.5 flex w-5 cursor-ew-resize items-center justify-center focus:outline-none"
          >
            <span className="h-full w-2 rounded-r-sm bg-accent shadow-sm ring-1 ring-black/25" />
          </div>
        </div>
      </div>
    </div>
  )
}

export function AgentMediaPrepDialog({ files, onConfirm, onCancel, editing, preserveType }: AgentMediaPrepDialogProps) {
  useUiLocale()
  const titleId = useId()

  const initialEntries = useMemo<MediaBatchEntry[]>(() => files.map((file, index) => ({
    id: `media-${index}`,
    order: index,
    file,
    kind: prepMediaKind(file),
  })), [files])

  const nonMediaEntries = useMemo(() => initialEntries.filter(entry => entry.kind === null), [initialEntries])

  const [items, setItems] = useState<MediaPrepItemState[]>(() => initialEntries
    .filter((entry): entry is MediaBatchEntry & { kind: PrepMediaKind } => entry.kind !== null)
    .map(entry => ({
      id: entry.id,
      order: entry.order,
      file: entry.file,
      kind: entry.kind,
      sourceUrl: '',
      originalUrl: URL.createObjectURL(entry.file),
      originalFile: entry.file,
      probe: null,
      probing: true,
      settings: initialSettingsForKind(entry.kind),
      imagePreview: null,
      imageComputing: false,
      videoPreview: null,
    }))
    .map(item => ({ ...item, sourceUrl: item.originalUrl })))

  const [activeId, setActiveId] = useState<string>(() => items[0]?.id ?? '')
  const [opusSupported, setOpusSupported] = useState(true)
  const [showOriginal, setShowOriginal] = useState(false)
  const [canvasIds, setCanvasIds] = useState<string[]>([])
  const editorsRef = useRef(new Map<string, DrawingEditorHandle>())
  const editedRef = useRef(new Map<string, File>())
  const [failure, setFailure] = useState('')
  const saving = useRef(false)
  const [processing, setProcessing] = useState(false)
  const [progressPercent, setProgressPercent] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const itemsRef = useRef(items)
  itemsRef.current = items
  const cleanupTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Revoke object URLs on unmount
  useEffect(() => {
    if (cleanupTimer.current) clearTimeout(cleanupTimer.current)
    return () => {
      abortRef.current?.abort()
      cleanupTimer.current = setTimeout(() => {
        for (const item of itemsRef.current) {
          URL.revokeObjectURL(item.sourceUrl)
          URL.revokeObjectURL(item.originalUrl)
          if (item.imagePreview?.url) URL.revokeObjectURL(item.imagePreview.url)
          if (item.videoPreview?.url) URL.revokeObjectURL(item.videoPreview.url)
        }
      }, 0)
    }
  }, [])

  // Probe Opus support + all media files on mount
  useEffect(() => {
    let cancelled = false
    void isOpusAudioEncoderSupported().then(supported => {
      if (!cancelled) setOpusSupported(supported)
    })
    for (const item of itemsRef.current) {
      void probeMediaFile(item.file).then(probe => {
        if (cancelled) return
        setItems(current => current.map(entry => {
          if (entry.id !== item.id) return entry
          let nextSettings: MediaPrepSettings
          if (entry.kind === 'image') {
            nextSettings = createImagePresetSettings(probe.animatedOrVector ? 'original' : 'optimal', probe.width, probe.height)
          } else if (entry.kind === 'video') {
            const video: VideoPrepSettings = createVideoPresetSettings('optimal', probe.width, probe.height, probe.duration)
            nextSettings = { ...video, fps: Math.min(video.fps, videoMaxFps(probe.fps)) }
          } else {
            nextSettings = createAudioPresetSettings('optimal', probe.duration)
          }
          return { ...entry, probe, probing: false, settings: nextSettings }
        }))
      })
    }
    return () => { cancelled = true }
  }, [])

  const activeIndex = useMemo(() => {
    const idx = items.findIndex(item => item.id === activeId)
    return idx >= 0 ? idx : 0
  }, [activeId, items])

  const activeItem = items[activeIndex] ?? null

  // Images open straight onto the drawing canvas. 20MB is the drawing editor's input limit.
  const isDrawable = (item: MediaPrepItemState) => item.kind === 'image' && !!item.probe?.decodable
    && (item.file.size <= 20 * 1024 * 1024 || canvasIds.includes(item.id))
  const activeDrawable = !!activeItem && isDrawable(activeItem)

  // Visited canvases stay mounted (hidden) so switching files keeps drawings and undo history.
  useEffect(() => {
    if (activeDrawable) setCanvasIds(ids => ids.includes(activeItem.id) ? ids : [...ids, activeItem.id])
  }, [activeDrawable, activeItem?.id])

  const storeVideoResult = useCallback((id: string, next: VideoCompressionResult) => {
    setItems(current => current.map(entry => {
      if (entry.id !== id) return entry
      if (entry.videoPreview?.url) URL.revokeObjectURL(entry.videoPreview.url)
      return { ...entry, videoPreview: next }
    }))
  }, [])
  const videoPreview = useVideoCompressionPreview({
    target: activeItem?.kind === 'video' && activeItem.probe?.decodable
      ? {
          id: activeItem.id,
          file: activeItem.file,
          probe: activeItem.probe,
          settings: activeItem.settings as VideoPrepSettings,
          ready: currentVideoResult(activeItem),
        }
      : null,
    showOriginal,
    playing,
    setPlaying,
    currentTime,
    setCurrentTime,
    onResult: storeVideoResult,
  })

  const videoSpeed = activeItem?.kind === 'video' ? (activeItem.settings as VideoPrepSettings).speed : 1
  useEffect(() => {
    const video = videoPreview.sourceRef.current
    if (video) {
      video.preservesPitch = false
      video.playbackRate = videoSpeed
    }
  }, [activeItem?.id, activeItem?.probing, videoSpeed])

  // Reset playback state when switching items
  useEffect(() => {
    setShowOriginal(false)
    setPlaying(false)
    if (activeItem && (activeItem.kind === 'video' || activeItem.kind === 'audio')) {
      const s = activeItem.settings as VideoPrepSettings | AudioPrepSettings
      setCurrentTime(s.trimStart)
    } else {
      setCurrentTime(0)
    }
  }, [activeItem?.id])

  // Live image compression preview for active image (debounced for smooth sliders)
  const activeImageSettingsKey = activeItem?.kind === 'image' && !activeItem.probing
    ? `${activeItem.id}:${activeItem.sourceUrl}:${activeItem.settings.preset}:${(activeItem.settings as ImagePrepSettings).scalePercent}:${(activeItem.settings as ImagePrepSettings).quality}`
    : null

  useEffect(() => {
    if (!activeImageSettingsKey || !activeItem || activeItem.kind !== 'image') return
    if (!activeItem.probe?.decodable) return
    let cancelled = false
    const targetId = activeItem.id
    const targetFile = activeItem.file
    const targetSettings = activeItem.settings as ImagePrepSettings

    setItems(current => current.map(entry => entry.id === targetId ? { ...entry, imageComputing: true } : entry))
    const timer = setTimeout(() => {
      void processAgentImage(targetFile, targetSettings, preserveType).then(result => {
        if (cancelled) return
        const nextUrl = result.keptOriginal ? null : URL.createObjectURL(result.file)
        setItems(current => current.map(entry => {
          if (entry.id !== targetId) return entry
          if (entry.imagePreview?.url) URL.revokeObjectURL(entry.imagePreview.url)
          return {
            ...entry,
            imageComputing: false,
            imagePreview: { ...result, url: nextUrl },
          }
        }))
      }).catch(() => {
        if (cancelled) return
        setItems(current => current.map(entry => entry.id === targetId ? { ...entry, imageComputing: false } : entry))
      })
    }, 60)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [activeImageSettingsKey, preserveType])

  // Precompute non-active raster images once probed so total size readout is accurate
  const pendingBackgroundImageIds = useMemo(() => items
    .filter(item => item.kind === 'image' && !item.probing && item.probe?.decodable && !item.imagePreview && !item.imageComputing && item.id !== activeItem?.id)
    .map(item => item.id)
    .join(','), [activeItem?.id, items])

  useEffect(() => {
    if (!pendingBackgroundImageIds) return
    let cancelled = false
    const ids = pendingBackgroundImageIds.split(',').filter(Boolean)
    for (const id of ids) {
      const target = itemsRef.current.find(entry => entry.id === id)
      if (!target || target.kind !== 'image') continue
      void processAgentImage(target.file, target.settings as ImagePrepSettings).then(result => {
        if (cancelled) return
        const nextUrl = result.keptOriginal ? null : URL.createObjectURL(result.file)
        setItems(current => current.map(entry => {
          if (entry.id !== id) return entry
          if (entry.imagePreview?.url) URL.revokeObjectURL(entry.imagePreview.url)
          return { ...entry, imagePreview: { ...result, url: nextUrl } }
        }))
      }).catch(() => {})
    }
    return () => { cancelled = true }
  }, [pendingBackgroundImageIds])

  const updateActiveSettings = (updater: (current: MediaPrepItemState) => MediaPrepSettings) => {
    if (!activeItem) return
    if (activeItem.kind === 'video') videoPreview.holdForChange()
    setShowOriginal(false)
    const targetId = activeItem.id
    setItems(current => current.map(entry => entry.id === targetId ? { ...entry, settings: updater(entry) } : entry))
  }

  const applyToAllSameKind = () => {
    if (!activeItem) return
    const sourceKind = activeItem.kind
    const sourceSettings = activeItem.settings
    setItems(current => current.map(entry => {
      if (entry.kind !== sourceKind || entry.id === activeItem.id) return entry
      const probe = entry.probe
      if (sourceKind === 'image') {
        const s = sourceSettings as ImagePrepSettings
        const next = s.preset !== 'custom'
          ? createImagePresetSettings(s.preset, probe?.width ?? 0, probe?.height ?? 0)
          : { ...s }
        if (entry.imagePreview?.url) URL.revokeObjectURL(entry.imagePreview.url)
        return { ...entry, settings: next, imagePreview: null }
      }
      if (sourceKind === 'video') {
        const s = sourceSettings as VideoPrepSettings
        const prev = entry.settings as VideoPrepSettings
        const next = s.preset !== 'custom'
          ? createVideoPresetSettings(s.preset, probe?.width ?? 0, probe?.height ?? 0, probe?.duration ?? 0, {
              speed: s.speed,
              mute: s.mute,
              trimStart: prev.trimStart,
              trimEnd: prev.trimEnd,
            })
          : { ...prev, preset: 'custom' as const, scalePercent: s.scalePercent, quality: s.quality, fps: s.fps, speed: s.speed, mute: s.mute }
        return { ...entry, settings: next }
      }
      const s = sourceSettings as AudioPrepSettings
      const prev = entry.settings as AudioPrepSettings
      const next = s.preset !== 'custom'
        ? createAudioPresetSettings(s.preset, probe?.duration ?? 0, { trimStart: prev.trimStart, trimEnd: prev.trimEnd })
        : { ...prev, preset: 'custom' as const, quality: s.quality }
      return { ...entry, settings: next }
    }))
  }

  const removeItem = (id: string) => {
    if (processing) return
    const target = items.find(item => item.id === id)
    if (target) {
      URL.revokeObjectURL(target.sourceUrl)
      URL.revokeObjectURL(target.originalUrl)
      editedRef.current.delete(id)
      if (target.imagePreview?.url) URL.revokeObjectURL(target.imagePreview.url)
      if (target.videoPreview?.url) URL.revokeObjectURL(target.videoPreview.url)
    }
    const next = items.filter(item => item.id !== id)
    if (next.length === 0) {
      if (nonMediaEntries.length > 0) onConfirm(nonMediaEntries.map(entry => entry.file))
      else onCancel()
      return
    }
    setItems(next)
    if (activeId === id) setActiveId(next[0].id)
  }

  const seekActiveMedia = (timeSec: number) => {
    if (activeItem?.kind === 'video') {
      videoPreview.seek(timeSec)
      return
    }
    if (audioRef.current) audioRef.current.currentTime = timeSec
    setCurrentTime(timeSec)
  }

  const activePlayer = () => activeItem?.kind === 'video' ? videoPreview.activeElement() : audioRef.current
  const activePlayerTime = () => activeItem?.kind === 'video' ? videoPreview.activeTime() : audioRef.current?.currentTime ?? 0

  const togglePlayback = () => {
    const el = activePlayer()
    if (!el || !activeItem || (activeItem.kind !== 'video' && activeItem.kind !== 'audio')) return
    const settings = activeItem.settings as VideoPrepSettings | AudioPrepSettings
    if (!el.paused) {
      el.pause()
      setPlaying(false)
      return
    }
    const time = activePlayerTime()
    if (time < settings.trimStart || time >= settings.trimEnd - 0.05) seekActiveMedia(settings.trimStart)
    void el.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
  }

  const handleMediaTimeUpdate = (event: SyntheticEvent<HTMLMediaElement>) => {
    const el = activePlayer()
    // The hidden original or compressed counterpart also reports its seeks.
    if (!el || el !== event.currentTarget || !activeItem) return
    const settings = activeItem.settings as VideoPrepSettings | AudioPrepSettings
    const time = activePlayerTime()
    setCurrentTime(time)
    if (!el.paused && settings.trimEnd > 0 && time >= settings.trimEnd) {
      el.pause()
      seekActiveMedia(settings.trimStart)
      setPlaying(false)
    }
  }

  const toggleOriginal = () => {
    if (activeItem?.kind === 'video') videoPreview.syncOriginalToggle()
    setShowOriginal(value => !value)
  }

  const applyDrawing = async (id: string, file: File) => {
    editedRef.current.set(id, file)
    const probe = await probeMediaFile(file)
    const sourceUrl = URL.createObjectURL(file)
    setItems(current => current.map(item => {
      if (item.id !== id) return item
      if (item.sourceUrl !== item.originalUrl) URL.revokeObjectURL(item.sourceUrl)
      if (item.imagePreview?.url) URL.revokeObjectURL(item.imagePreview.url)
      return { ...item, file, sourceUrl, probe, imagePreview: null, imageComputing: false }
    }))
  }

  const handleConfirm = async () => {
    if (processing) return
    const controller = new AbortController()
    abortRef.current = controller
    setFailure('')
    setProcessing(true)
    setProgressPercent(0)
    try {
      // Finishes open text/strokes and exports changes the debounce has not delivered yet.
      // Snapshot: a flush re-renders the editor, which re-registers its handle in the live map.
      for (const editor of [...editorsRef.current.values()]) {
        if (!await editor.flush()) { setProcessing(false); return }
      }
      const resultsByOrder = new Map<number, File>()
      for (const nonMedia of nonMediaEntries) resultsByOrder.set(nonMedia.order, nonMedia.file)

      const total = items.length
      for (let i = 0; i < total; i++) {
        if (controller.signal.aborted) return
        const item = items[i]
        const base = i / total
        const weight = 1 / total
        const report = (ratio: number) => {
          setProgressPercent(Math.min(99, Math.round((base + ratio * weight) * 100)))
        }
        if (item.kind === 'image') {
          const edited = editedRef.current.get(item.id)
          if (!edited && item.imagePreview && !item.imageComputing) {
            resultsByOrder.set(item.order, item.imagePreview.file)
          } else {
            const processed = await processAgentImage(edited ?? item.file, item.settings as ImagePrepSettings, preserveType)
            resultsByOrder.set(item.order, processed.file)
          }
          report(1)
        } else if (item.kind === 'video') {
          const probe = item.probe ?? await probeMediaFile(item.file)
          const settings = item.settings as VideoPrepSettings
          let processed = currentVideoResult(item)?.result
            ?? await videoPreview.finish(settings, report, controller.signal)
          // Retry a failed background encode; an original kept for its size is a valid result.
          if (!processed || (processed.keptOriginal && !processed.originalWasSmaller)) {
            processed = await processAgentVideo(item.file, probe, settings, {
              onProgress: report,
              signal: controller.signal,
            })
          }
          if (settings.speed !== 1 && processed.keptOriginal) {
            throw new Error(uiText('동영상 속도를 변경할 수 없습니다. 1×로 다시 시도하세요.'))
          }
          resultsByOrder.set(item.order, processed.file)
        } else {
          const processed = await processAgentAudio(item.file, item.settings as AudioPrepSettings, {
            onProgress: report,
            signal: controller.signal,
          })
          resultsByOrder.set(item.order, processed.file)
        }
      }
      if (controller.signal.aborted) return
      setProgressPercent(100)
      const ordered = [...resultsByOrder.entries()].sort((a, b) => a[0] - b[0]).map(([, file]) => file)
      saving.current = true
      await onConfirm(ordered)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setProcessing(false)
        setProgressPercent(0)
        return
      }
      setFailure(err instanceof Error ? err.message : uiText('업로드 실패'))
      setProcessing(false)
      setProgressPercent(0)
    } finally {
      saving.current = false
      abortRef.current = null
    }
  }

  const handleCancelOrAbort = () => {
    if (saving.current) return
    if (processing) {
      abortRef.current?.abort()
      setProcessing(false)
      setProgressPercent(0)
      return
    }
    onCancel()
  }

  // Escape, Back and backdrop clicks step out of drawing input first and never discard a drawing.
  const handleDismiss = () => {
    if (!processing && activeItem && editorsRef.current.get(activeItem.id)?.dismiss()) return
    if (!processing && editedRef.current.size > 0) return
    handleCancelOrAbort()
  }

  const sameKindCount = activeItem ? items.filter(item => item.kind === activeItem.kind).length : 0

  const estimateForItem = useCallback((item: MediaPrepItemState): { bytes: number; exact: boolean } => {
    if (item.kind === 'image') {
      if (item.imagePreview) return { bytes: item.imagePreview.file.size, exact: true }
      return { bytes: item.file.size, exact: item.settings.preset === 'original' }
    }
    if (item.kind === 'video') {
      const probe = item.probe ?? { width: 0, height: 0, duration: 0, decodable: false }
      const s = item.settings as VideoPrepSettings
      const ready = currentVideoResult(item)
      if (ready) return { bytes: ready.result.file.size, exact: true }
      const exact = s.preset === 'original' && !isTrimModified(s.trimStart, s.trimEnd, probe.duration) && !s.mute && s.speed === 1
      return { bytes: estimateVideoOutputBytes(item.file.size, probe, s), exact }
    }
    const probe = item.probe ?? { duration: 0, decodable: false }
    const s = item.settings as AudioPrepSettings
    const exact = s.preset === 'original' && !isTrimModified(s.trimStart, s.trimEnd, probe.duration)
    return { bytes: estimateAudioOutputBytes(item.file.size, probe, s, opusSupported), exact }
  }, [opusSupported])

  const totals = useMemo(() => {
    let original = 0
    let target = 0
    let allExact = true
    for (const item of items) {
      original += item.file.size
      const est = estimateForItem(item)
      target += est.bytes
      if (!est.exact) allExact = false
    }
    return { original, target, allExact, delta: reductionPercent(original, target) }
  }, [estimateForItem, items])

  if (!activeItem) return null

  const activeEstimate = estimateForItem(activeItem)
  const activeDelta = reductionPercent(activeItem.file.size, activeEstimate.bytes)
  const activeProbe = activeItem.probe
  const totalAttachCount = items.length + nonMediaEntries.length

  const activeSummaryText = (() => {
    if (activeItem.kind === 'image') {
      const s = activeItem.settings as ImagePrepSettings
      const origDims = activeProbe?.decodable ? `${activeProbe.width}×${activeProbe.height} · ` : ''
      const outDims = activeProbe?.decodable
        ? (() => {
            if (activeItem.imagePreview?.keptOriginal) return `${activeProbe.width}×${activeProbe.height} · `
            const d = scaledDimensions(activeProbe.width, activeProbe.height, s.scalePercent, false)
            return `${d.width}×${d.height} · `
          })()
        : ''
      const origLabel = `${origDims}${formatMediaBytes(activeItem.file.size)}`
      const nextLabel = `${outDims}${formatMediaBytes(activeEstimate.bytes)}`
      const pct = activeDelta < 0 ? ` (${activeDelta}%)` : ''
      return `${origLabel} → ${nextLabel}${pct}`
    }
    if (activeItem.kind === 'video') {
      const s = activeItem.settings as VideoPrepSettings
      const origDims = activeProbe?.decodable && activeProbe.width > 0 ? `${activeProbe.width}×${activeProbe.height} · ` : ''
      const outDims = activeProbe?.decodable && activeProbe.width > 0
        ? (() => {
            if (currentVideoResult(activeItem)?.result.keptOriginal) return `${activeProbe.width}×${activeProbe.height} · `
            const d = scaledDimensions(activeProbe.width, activeProbe.height, s.scalePercent, true)
            return `${d.width}×${d.height} · `
          })()
        : ''
      const nextBytes = activeEstimate.exact
        ? formatMediaBytes(activeEstimate.bytes)
        : uiText('예상 {p0}', { p0: formatMediaBytes(activeEstimate.bytes) })
      const pct = activeDelta < 0 ? ` (${activeDelta}%)` : ''
      return `${origDims}${formatMediaBytes(activeItem.file.size)} → ${outDims}${nextBytes}${pct}`
    }
    const nextBytes = activeEstimate.exact
      ? formatMediaBytes(activeEstimate.bytes)
      : uiText('예상 {p0}', { p0: formatMediaBytes(activeEstimate.bytes) })
    const pct = activeDelta < 0 ? ` (${activeDelta}%)` : ''
    return `${formatMediaBytes(activeItem.file.size)} → ${nextBytes}${pct}`
  })()

  const compressedUrl = activeItem.kind === 'image' ? activeItem.imagePreview?.url : null
  const canCompare = activeItem.kind === 'video' ? videoPreview.canCompare : !!compressedUrl
  const originalKeptForSize = activeItem.kind === 'video'
    ? currentVideoResult(activeItem)?.result.originalWasSmaller
    : activeItem.imagePreview?.originalWasSmaller

  return (
    <DialogFrame
      labelledBy={titleId}
      busy={processing}
      onClose={handleDismiss}
      overlayClassName="p-2 sm:p-4"
      className={`flex max-h-[94dvh] flex-col text-ink ${items.some(isDrawable) ? 'h-[94dvh] max-w-5xl' : 'max-w-2xl'}`}
    >
      <HoverTipLayer className="flex min-h-0 flex-1 flex-col">
        <div
          data-media-prep-dialog
          onKeyDown={event => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !processing) {
              event.preventDefault()
              void handleConfirm()
            }
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
        {failure && <div role="alert" className="px-3 py-2 text-sm text-danger">{failure}</div>}
        {/* Compact Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-edge px-3 py-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
              <MediaKindGlyph kind={activeItem.kind} size={14} />
            </span>
            <h2 id={titleId} className="truncate text-[13px] font-semibold text-ink-bright">
              {activeItem.file.name || uiText('미디어 첨부')}
            </h2>
            {items.length > 1 && (
              <span className="shrink-0 rounded-full bg-surface-raised px-1.5 py-0.5 text-[11px] tabular-nums text-ink-secondary">
                {activeIndex + 1}/{items.length}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {(canCompare || (activeDrawable && activeItem.imageComputing)) && (
              <button
                type="button"
                disabled={!canCompare}
                onClick={toggleOriginal}
                className={`flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors disabled:opacity-50 ${showOriginal
                  ? 'border-accent/40 bg-accent/15 text-accent'
                  : 'border-edge bg-surface-raised text-ink hover:border-accent/50 hover:bg-surface-hover'}`}
              >
                <Eye width={15} height={15} aria-hidden="true" />
                {showOriginal ? uiText('압축 결과 보기') : uiText('원본 보기')}
              </button>
            )}
            <button
              type="button"
              onClick={handleCancelOrAbort}
              aria-label={uiText('닫기')}
              data-tip={uiText('닫기')}
              className="flex h-7 w-7 items-center justify-center rounded-md text-ink-secondary transition-colors hover:bg-surface-raised hover:text-ink"
            >
              <Xmark width={16} height={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Preview Stage */}
        <div className={`relative flex flex-1 flex-col items-center justify-center overflow-hidden bg-surface-deep/75 ${activeDrawable ? 'min-h-[260px] pb-2' : 'min-h-[144px] px-3 py-2.5'}`}>
          {canvasIds.map(id => {
            const item = items.find(entry => entry.id === id)
            if (!item) return null
            return (
              <div key={id} data-media-prep-canvas inert={processing} hidden={id !== activeItem.id} className="relative min-h-0 w-full flex-1">
                <DeferredDrawingEditor
                  context="attachment"
                  compressedPreview={id === activeItem.id && !showOriginal ? compressedUrl : null}
                  initialImage={{ src: item.originalFile, name: item.originalFile.name }}
                  onClose={handleCancelOrAbort}
                  onSave={file => applyDrawing(id, file)}
                  onHandle={handle => { if (handle) editorsRef.current.set(id, handle); else editorsRef.current.delete(id) }}
                />
              </div>
            )
          })}
          {activeDrawable ? null : activeItem.probing ? (
            <LoadingIndicator size={20} />
          ) : !activeProbe?.decodable ? (
            <div className="flex flex-col items-center gap-1.5 text-center text-ink-secondary">
              <MediaKindGlyph kind={activeItem.kind} size={28} />
              <p className="text-[12px]">{uiText('미리보기를 불러올 수 없어 원본으로 첨부합니다.')}</p>
            </div>
          ) : activeItem.kind === 'image' ? (
            <div className="relative flex max-h-[38dvh] w-full items-center justify-center">
              <img
                src={!showOriginal && compressedUrl ? compressedUrl : activeItem.sourceUrl}
                alt={activeItem.file.name}
                className="max-h-[38dvh] max-w-full rounded-md object-contain shadow-sm"
              />
            </div>
          ) : activeItem.kind === 'video' ? (
            <div
              data-media-prep-video
              data-preview={videoPreview.frameVisible ? 'frame' : videoPreview.resultVisible ? 'compressed' : 'original'}
              className="relative overflow-hidden rounded-md bg-black shadow-sm"
              // Sized from the source so a smaller output shows its lost detail, not a smaller picture.
              style={activeProbe.width > 0 && activeProbe.height > 0
                ? {
                    aspectRatio: `${activeProbe.width} / ${activeProbe.height}`,
                    width: `min(100%, ${activeProbe.width}px, calc(36dvh * ${activeProbe.width / activeProbe.height}))`,
                  }
                : { aspectRatio: '16 / 9', width: '100%', maxHeight: '36dvh' }}
            >
              {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
              <video
                key={activeItem.id}
                ref={videoPreview.sourceRef}
                src={activeItem.sourceUrl}
                muted={(activeItem.settings as VideoPrepSettings).mute}
                playsInline
                onTimeUpdate={handleMediaTimeUpdate}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
                onClick={togglePlayback}
                className="absolute inset-0 h-full w-full cursor-pointer object-contain"
              />
              {currentVideoResult(activeItem)?.url && (
                // eslint-disable-next-line jsx-a11y/media-has-caption
                <video
                  key={currentVideoResult(activeItem)!.url}
                  ref={videoPreview.resultRef}
                  src={currentVideoResult(activeItem)!.url!}
                  preload="auto"
                  playsInline
                  onLoadedData={videoPreview.handleResultLoaded}
                  onSeeked={videoPreview.handleResultSeeked}
                  onTimeUpdate={handleMediaTimeUpdate}
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onEnded={() => {
                    setPlaying(false)
                    seekActiveMedia((activeItem.settings as VideoPrepSettings).trimStart)
                  }}
                  onClick={togglePlayback}
                  className={`absolute inset-0 h-full w-full cursor-pointer object-contain ${videoPreview.resultVisible ? '' : 'invisible'}`}
                />
              )}
              <canvas
                ref={videoPreview.canvasRef}
                className={`pointer-events-none absolute inset-0 h-full w-full object-contain ${videoPreview.frameVisible ? '' : 'invisible'}`}
              />
            </div>
          ) : (
            <div className="flex w-full max-w-md flex-col items-center gap-2 py-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-full border border-edge-strong bg-surface text-accent shadow-sm">
                <MusicDoubleNote width={22} height={22} aria-hidden="true" />
              </div>
              {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
              <audio
                key={activeItem.id}
                ref={audioRef}
                src={activeItem.sourceUrl}
                onTimeUpdate={handleMediaTimeUpdate}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
                className="sr-only"
              />
              <div className="text-[12px] font-medium tabular-nums text-ink">
                {formatMediaDuration(currentTime)} / {formatMediaDuration(activeProbe.duration)}
              </div>
            </div>
          )}

          {/* Size & status readout pill */}
          <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
            <span
              data-media-prep-summary
              className="rounded-full border border-edge-strong bg-surface/95 px-2.5 py-0.5 font-medium tabular-nums text-ink"
            >
              {activeSummaryText}
            </span>
            {videoPreview.progress !== null && !processing && (
              <span data-media-prep-encoding className="rounded-full bg-surface-raised px-2 py-0.5 tabular-nums text-ink-secondary">
                {uiText('압축 중… {p0}%', { p0: videoPreview.progress })}
              </span>
            )}
            {originalKeptForSize && (
              <span className="rounded-full bg-surface-raised px-2 py-0.5 text-ink-secondary">
                {uiText('원본이 더 작아 원본 유지')}
              </span>
            )}
            {activeItem.kind === 'image' && activeProbe?.animatedOrVector && activeItem.settings.preset === 'original' && (
              <span className="rounded-full bg-surface-raised px-2 py-0.5 text-ink-secondary">
                {uiText('GIF/SVG는 기본적으로 원본을 유지합니다.')}
              </span>
            )}
          </div>
        </div>

        {/* Controls Section */}
        <div className="flex max-h-[32dvh] shrink-0 flex-col gap-2 overflow-y-auto border-t border-edge bg-surface px-3 py-2.5">
          {/* Trim Bar for Video and Audio */}
          {(activeItem.kind === 'video' || activeItem.kind === 'audio') && activeProbe?.decodable && activeProbe.duration > 0 && (
            <MediaTrimBar
              duration={activeProbe.duration}
              trimStart={(activeItem.settings as VideoPrepSettings | AudioPrepSettings).trimStart}
              trimEnd={(activeItem.settings as VideoPrepSettings | AudioPrepSettings).trimEnd}
              currentTime={currentTime}
              playing={playing}
              waveform={activeItem.kind === 'audio' ? activeProbe.waveform : null}
              disabled={processing}
              onTogglePlay={togglePlayback}
              onSeek={seekActiveMedia}
              onChange={(nextStart, nextEnd) => {
                updateActiveSettings(item => ({ ...item.settings, trimStart: nextStart, trimEnd: nextEnd }))
              }}
              onReset={() => {
                updateActiveSettings(item => ({ ...item.settings, trimStart: 0, trimEnd: activeProbe.duration }))
                seekActiveMedia(0)
              }}
            />
          )}

          {sameKindCount > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              {sameKindCount > 1 && (
                <button
                  type="button"
                  disabled={processing}
                  onClick={applyToAllSameKind}
                  className="flex items-center gap-1 rounded-md border border-edge-strong bg-surface-raised px-2 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink disabled:opacity-40"
                >
                  <Check width={12} height={12} aria-hidden="true" />
                  <span>{uiText('전체 적용')}</span>
                </button>
              )}
            </div>
          )}

          {/* Sliders & Per-Kind Options */}
          {activeProbe?.decodable && activeItem.kind === 'image' && (() => {
            const s = activeItem.settings as ImagePrepSettings
            return (
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 sm:gap-3">
                <label className="flex items-center gap-3 rounded-lg border border-edge bg-surface-raised/60 px-3 py-1.5 text-xs focus-within:border-accent/60">
                  <span className="w-10 shrink-0 text-ink-secondary">{uiText('크기')}</span>
                  <input
                    type="range"
                    min={IMAGE_SCALE_MIN}
                    max={100}
                    step={1}
                    disabled={processing}
                    aria-label={uiText('크기')}
                    value={s.scalePercent}
                    onChange={e => {
                      const nextScale = clampPercent(Number(e.target.value), IMAGE_SCALE_MIN, 100)
                      updateActiveSettings(item => {
                        const prev = item.settings as ImagePrepSettings
                        return {
                          preset: 'custom',
                          scalePercent: nextScale,
                          quality: prev.preset === 'original' ? 75 : prev.quality,
                        }
                      })
                    }}
                    className="h-1.5 min-w-0 flex-1 cursor-pointer accent-accent"
                  />
                  <span className="w-12 shrink-0 rounded-md bg-accent/10 py-0.5 text-center font-semibold tabular-nums text-accent">{s.scalePercent}%</span>
                </label>

                <label className="flex items-center gap-3 rounded-lg border border-edge bg-surface-raised/60 px-3 py-1.5 text-xs focus-within:border-accent/60">
                  <span className="w-10 shrink-0 text-ink-secondary">{uiText('품질')}</span>
                  <input
                    type="range"
                    min={QUALITY_MIN}
                    max={QUALITY_MAX}
                    step={1}
                    disabled={processing}
                    aria-label={uiText('품질')}
                    value={Math.min(QUALITY_MAX, Math.max(QUALITY_MIN, s.quality))}
                    onChange={e => {
                      const nextQuality = clampPercent(Number(e.target.value), QUALITY_MIN, QUALITY_MAX)
                      updateActiveSettings(item => {
                        const prev = item.settings as ImagePrepSettings
                        return {
                          preset: 'custom',
                          scalePercent: prev.scalePercent,
                          quality: nextQuality,
                        }
                      })
                    }}
                    className="h-1.5 min-w-0 flex-1 cursor-pointer accent-accent"
                  />
                  <span className="w-12 shrink-0 rounded-md bg-accent/10 py-0.5 text-center font-semibold tabular-nums text-accent">
                    {s.preset === 'original' ? '100%' : `${s.quality}%`}
                  </span>
                </label>
              </div>
            )
          })()}

          {activeProbe?.decodable && activeItem.kind === 'video' && (() => {
            const s = activeItem.settings as VideoPrepSettings
            const maxFps = videoMaxFps(activeProbe.fps)
            return (
              <div className="flex flex-col gap-2">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="flex items-center gap-2 text-[12px]">
                    <span className="w-10 shrink-0 text-ink-secondary">{uiText('크기')}</span>
                    <input
                      type="range"
                      min={VIDEO_SCALE_MIN}
                      max={100}
                      step={1}
                      disabled={processing}
                      aria-label={uiText('크기')}
                      value={s.scalePercent}
                      onChange={e => {
                        const nextScale = clampPercent(Number(e.target.value), VIDEO_SCALE_MIN, 100)
                        updateActiveSettings(item => {
                          const prev = item.settings as VideoPrepSettings
                          return {
                            ...prev,
                            preset: 'custom',
                            scalePercent: nextScale,
                            quality: prev.preset === 'original' ? 60 : prev.quality,
                          }
                        })
                      }}
                      className="h-1.5 flex-1 cursor-pointer accent-accent"
                    />
                    <span className="w-10 shrink-0 text-right tabular-nums text-ink">{s.scalePercent}%</span>
                  </label>

                  <label className="flex items-center gap-2 text-[12px]">
                    <span className="w-10 shrink-0 text-ink-secondary">{uiText('화질')}</span>
                    <input
                      type="range"
                      min={QUALITY_MIN}
                      max={QUALITY_MAX}
                      step={1}
                      disabled={processing}
                      aria-label={uiText('화질')}
                      value={Math.min(QUALITY_MAX, Math.max(QUALITY_MIN, s.quality))}
                      onChange={e => {
                        const nextQuality = clampPercent(Number(e.target.value), QUALITY_MIN, QUALITY_MAX)
                        updateActiveSettings(item => ({
                          ...(item.settings as VideoPrepSettings),
                          preset: 'custom',
                          quality: nextQuality,
                        }))
                      }}
                      className="h-1.5 flex-1 cursor-pointer accent-accent"
                    />
                    <span className="w-10 shrink-0 text-right tabular-nums text-ink">
                      {s.preset === 'original' ? '100%' : `${s.quality}%`}
                    </span>
                  </label>
                </div>

                {activeProbe.duration > 0 && (
                  <label className="flex items-center gap-2 text-[12px]">
                    <span className="w-14 shrink-0 text-ink-secondary">{uiText('재생 속도')}</span>
                    <input
                      type="range"
                      min={VIDEO_SPEED_MIN}
                      max={VIDEO_SPEED_MAX}
                      step={0.05}
                      disabled={processing}
                      aria-label={uiText('재생 속도')}
                      value={s.speed}
                      onChange={e => {
                        const speed = Math.min(VIDEO_SPEED_MAX, Math.max(VIDEO_SPEED_MIN, Number(e.target.value)))
                        updateActiveSettings(item => ({ ...item.settings, speed }))
                      }}
                      className="h-1.5 flex-1 cursor-pointer accent-accent"
                    />
                    <span className="w-24 shrink-0 text-right tabular-nums text-ink">
                      {`${s.speed.toFixed(2)}× · ${formatMediaDuration((s.trimEnd - s.trimStart) / s.speed)}`}
                    </span>
                  </label>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <label className="flex flex-1 items-center gap-2 text-[12px]">
                    <span className="w-14 shrink-0 text-ink-secondary">{uiText('프레임')}</span>
                    <input
                      type="range"
                      min={VIDEO_FPS_MIN}
                      max={maxFps}
                      step={1}
                      disabled={processing}
                      aria-label={uiText('프레임')}
                      value={Math.min(maxFps, s.fps)}
                      onChange={e => {
                        const fps = Math.min(maxFps, Math.max(VIDEO_FPS_MIN, Math.round(Number(e.target.value))))
                        updateActiveSettings(item => {
                          const prev = item.settings as VideoPrepSettings
                          return { ...prev, preset: 'custom', fps, quality: prev.preset === 'original' ? 60 : prev.quality }
                        })
                      }}
                      className="h-1.5 flex-1 cursor-pointer accent-accent"
                    />
                    <span className="w-14 shrink-0 text-right tabular-nums text-ink">{`${Math.min(maxFps, s.fps)} fps`}</span>
                  </label>

                  <button
                    type="button"
                    disabled={processing}
                    aria-pressed={s.mute}
                    onClick={() => updateActiveSettings(item => ({ ...(item.settings as VideoPrepSettings), mute: !(item.settings as VideoPrepSettings).mute }))}
                    className={`flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition-colors ${s.mute
                      ? 'border-accent bg-accent text-ink-on-accent hover:bg-accent-strong'
                      : 'border-edge-strong bg-surface-raised text-ink-secondary hover:bg-surface-hover hover:text-ink'}`}
                  >
                    {s.mute
                      ? <SoundOff width={13} height={13} aria-hidden="true" />
                      : <SoundHigh width={13} height={13} aria-hidden="true" />}
                    <span>{uiText('오디오 제거')}</span>
                  </button>
                </div>
              </div>
            )
          })()}

          {activeProbe?.decodable && activeItem.kind === 'audio' && (() => {
            const s = activeItem.settings as AudioPrepSettings
            const detail = s.preset === 'original'
              ? '100%'
              : opusSupported
                ? `${Math.round(audioBitrateForQuality(s.quality) / 1000)} kbps`
                : `${Math.round(wavSampleRateForQuality(s.quality) / 1000)} kHz`
            return (
              <label className="flex items-center gap-2 text-[12px]">
                <span className="w-10 shrink-0 text-ink-secondary">{uiText('품질')}</span>
                <input
                  type="range"
                  min={QUALITY_MIN}
                  max={QUALITY_MAX}
                  step={1}
                  disabled={processing}
                  aria-label={uiText('품질')}
                  value={Math.min(QUALITY_MAX, Math.max(QUALITY_MIN, s.quality))}
                  onChange={e => {
                    const nextQuality = clampPercent(Number(e.target.value), QUALITY_MIN, QUALITY_MAX)
                    updateActiveSettings(item => ({
                      ...(item.settings as AudioPrepSettings),
                      preset: 'custom',
                      quality: nextQuality,
                    }))
                  }}
                  className="h-1.5 flex-1 cursor-pointer accent-accent"
                />
                <span className="w-16 shrink-0 text-right tabular-nums text-ink">{detail}</span>
              </label>
            )
          })()}

          {/* Multi-file strip */}
          {(items.length > 1 || nonMediaEntries.length > 0) && (
            <div className="flex items-center gap-1.5 overflow-x-auto pt-0.5">
              {items.map(item => {
                const selected = item.id === activeItem.id
                return (
                  <div
                    key={item.id}
                    className={`group relative flex shrink-0 items-center rounded-md border transition-colors ${selected
                      ? 'border-accent bg-accent/10'
                      : 'border-edge-strong bg-surface-raised hover:border-edge-bright'}`}
                  >
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => setActiveId(item.id)}
                      className="flex items-center gap-1.5 py-1 pr-6 pl-1.5 text-[11px] text-ink"
                    >
                      {item.kind === 'image' && item.probe?.decodable ? (
                        <img
                          src={item.imagePreview?.url ?? item.sourceUrl}
                          alt=""
                          className="h-6 w-6 rounded object-cover"
                        />
                      ) : (
                        <span className="flex h-6 w-6 items-center justify-center rounded bg-surface-deep text-ink-secondary">
                          <MediaKindGlyph kind={item.kind} size={13} />
                        </span>
                      )}
                      <span className="max-w-[96px] truncate">{item.file.name}</span>
                    </button>
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => removeItem(item.id)}
                      aria-label={uiText('{p0} 제거', { p0: item.file.name })}
                      data-tip={uiText('{p0} 제거', { p0: item.file.name })}
                      className="absolute right-1 flex h-4 w-4 items-center justify-center rounded text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink"
                    >
                      <Xmark width={11} height={11} aria-hidden="true" />
                    </button>
                  </div>
                )
              })}
              {nonMediaEntries.length > 0 && (
                <span className="shrink-0 rounded-md border border-dashed border-edge-strong px-2 py-1 text-[11px] text-ink-secondary">
                  {uiText('일반 파일 {count}개 함께 첨부', { count: nonMediaEntries.length })}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-edge bg-surface-raised/60 px-3 py-2">
          {processing ? (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-deep">
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-150"
                  style={{ width: `${Math.max(5, progressPercent)}%` }}
                />
              </div>
              <span className="shrink-0 text-[11px] font-medium tabular-nums text-ink-secondary">
                {uiText('압축 중… {p0}%', { p0: progressPercent })}
              </span>
            </div>
          ) : totalAttachCount === 1 && activeItem.kind === 'image' ? null : (
            <div className="min-w-0 truncate text-[11px] tabular-nums text-ink-secondary">
              {formatMediaBytes(totals.original)} →{' '}
              <span className="font-medium text-ink">
                {totals.allExact ? formatMediaBytes(totals.target) : uiText('예상 {p0}', { p0: formatMediaBytes(totals.target) })}
              </span>
              {totals.delta < 0 ? ` (${totals.delta}%)` : ''}
            </div>
          )}

          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleCancelOrAbort}
              className="rounded-lg border border-edge-strong bg-surface px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:bg-surface-hover"
            >
              {uiText('취소')}
            </button>
            <button
              type="button"
              data-dialog-autofocus
              disabled={processing}
              onClick={() => void handleConfirm()}
              className="rounded-lg bg-accent px-3.5 py-1.5 text-[12px] font-medium text-ink-on-accent transition-colors hover:bg-accent-strong disabled:opacity-45"
            >
              {editing ? uiText('저장') : totalAttachCount > 1
                ? uiText('첨부 ({count})', { count: totalAttachCount })
                : uiText('첨부')}
            </button>
          </div>
        </div>
        </div>
      </HoverTipLayer>
    </DialogFrame>
  )
}
