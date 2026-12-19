import { apexDurationBeforeLanding, motionCycleDuration, motionFrameAt, motionMovementSpeed, nextMotionBoundary } from '../utils/mewcat-motion'
import { mewpetMotionEnabled } from '../../shared/mewpet-motion'
import { createPortal } from 'react-dom'
import { useMewcatAssistant, type MewcatAssistantOptions } from '../hooks/use-mewcat-assistant'
import { MewcatAssistant } from './mewcat-assistant'
import { useI18n } from '../i18n'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useMewcatNotices, useNotificationPreferences } from '../utils/mewcat-notifications'
import { MewcatNotifications } from './mewcat-notifications'
import { MewcatFullscreenGuide, MewcatInstallGuide } from './mewcat-fullscreen-guide'
import { useStartupGuide } from '../hooks/use-startup-guide'
import { MewcatResources } from './mewcat-resources'
import { MewcatBreak } from './mewcat-break'
import { useMewcatBreak } from '../hooks/use-mewcat-break'
import type { MewcatSkin } from '../utils/mewcatSkin'
import { useMewcatSpriteSkin } from '../hooks/use-mewcat-sprite-skins'
import { MEWCAT_CYCLE_MS, roamActivity, spriteAction, transitionAction, type MewcatActivity as Activity, type MewcatAnimation, type MewcatTransitionAction, type SpriteSkin } from '../utils/mewcat-sprites'
import { getMewcatDraftPreview, resolveMewcatPreviewSkin, subscribeMewcatPreview, useMewcatDraftPreview } from '../utils/mewcat-motion-preview'
import { MewcatSprite } from './mewcat-sprite'
import { paintSpriteFrame } from '../utils/mewcat-sprite-render'
import { useMewcatSize } from '../utils/mewcat-size-preferences'
import { mewcatViewport } from '../utils/mewcat-viewport'
import { getVirtualKeyboard } from '@mew/ui/virtual-keyboard'

const MAX_THROW_SPEED = 1_400
const THROW_SPEED_SCALE = 0.5
const WALL_BOUNCE = 0.5
function movementBounds(cat: HTMLElement, giant: boolean, normalSize: number, groundInset: number) {
  const { zoom, left, top, width, height } = mewcatViewport(cat)
  const size = giant ? Math.min(width * 1.18, height * 1.08) : normalSize
  const overflow = giant ? size * 0.18 : 0
  const ground = giant ? top + height - size + groundInset * size : Math.max(top, top + height - size + groundInset * size)
  return {
    size, ground, zoom,
    minX: left - overflow,
    maxX: Math.max(left - overflow, left + width - size + overflow),
    minY: giant ? Math.min(top, ground) - height * 0.5 : top,
  }
}
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
function nextActivity(): 'idle' | 'walk' | 'run' { const options = ['idle', 'walk', 'run'] as const; return options[Math.floor(Math.random() * options.length)] }

/** 화면 맨 아래를 자유롭게 오가며, 눌러서 잠깐 놀아 줄 수 있는 Mew의 고양이. */
export function Mewcat({ skin, hidden = false, portalTarget, assistant, onOpenSettings, syncFullscreenGuide = false }: { syncFullscreenGuide?: boolean; onOpenSettings?: () => void; hidden?: boolean; portalTarget?: HTMLElement | null; skin: MewcatSkin | null; assistant?: MewcatAssistantOptions & { onConnect: () => void; onRuntimeChange: (runtime: string) => void } }) {
  const savedSpriteSkin = useMewcatSpriteSkin(skin)
  const draftPreview = useMewcatDraftPreview()
  const spriteSkin = useMemo(() => resolveMewcatPreviewSkin(savedSpriteSkin, draftPreview), [savedSpriteSkin, draftPreview])
  const [activated, setActivated] = useState(false)
  const startup = useStartupGuide(syncFullscreenGuide)
  const helper = useMewcatAssistant(assistant ? { ...assistant, enabled: assistant.enabled && activated } : { account: 'guest', enabled: false, runtime: null, projectRoot: null, onAction: async () => {} })
  const anchorRef = useRef<HTMLDivElement>(null)
  const remainingMs = useMewcatBreak()
  const notices = useMewcatNotices()
  const preferences = useNotificationPreferences()
  const [bubbleOpen, setBubbleOpen] = useState(false)
  const closeBubble = useCallback(() => setBubbleOpen(false), [])
  const approvalId = preferences.visual && preferences.mewcat ? notices.findLast(notice => notice.kind === 'permission')?.id : undefined
  const [prevApprovalId, setPrevApprovalId] = useState(approvalId)
  if (prevApprovalId !== approvalId) {
    setPrevApprovalId(approvalId)
    if (approvalId !== undefined) setBubbleOpen(false)
  }
  const canOpenBubble = !!assistant?.enabled
  const visibleGuide = approvalId === undefined ? startup.guide : null
  if (bubbleOpen && (hidden || remainingMs !== null || skin === null || !canOpenBubble)) {
    setBubbleOpen(false)
  }
  const showBubble = bubbleOpen && skin !== null && canOpenBubble
  if (hidden) return null
  const content = remainingMs !== null ? <MewcatBreak remainingMs={remainingMs}><MewcatActive spriteSkin={spriteSkin} baseSpriteSkin={savedSpriteSkin} attention={false} giant /></MewcatBreak> : <>
    <MewcatNotifications hasCat={skin !== null}>
      {noticeId => skin !== null && <MewcatActive spriteSkin={spriteSkin} baseSpriteSkin={savedSpriteSkin} anchorRef={anchorRef}
        attention={!!visibleGuide || showBubble || noticeId !== undefined} noticeId={noticeId}
        onTap={canOpenBubble && !visibleGuide ? () => { setActivated(true); setBubbleOpen(open => !open) } : undefined} onDrag={closeBubble} expanded={showBubble} />}
    </MewcatNotifications>
    {visibleGuide ? visibleGuide === 'install'
      ? <MewcatInstallGuide anchorRef={spriteSkin ? anchorRef : undefined} install={startup.install} onInstalled={startup.installed} hidden={startup.preferences.install} onHiddenChange={value => startup.setHidden('install', value)} onClose={() => startup.dismiss('install')} />
      : <MewcatFullscreenGuide anchorRef={spriteSkin ? anchorRef : undefined} saving={startup.saving} saveFailed={startup.saveFailed} hidden={startup.preferences.fullscreen} onHiddenChange={value => startup.setHidden('fullscreen', value)} onClose={() => startup.dismiss('fullscreen')} />
      : showBubble && assistant ? <MewcatResources onOpenSettings={onOpenSettings ? () => { closeBubble(); onOpenSettings() } : undefined} anchorRef={anchorRef} assistant={<MewcatAssistant embedded state={helper} runtime={assistant.runtime} onConnect={() => { closeBubble(); assistant.onConnect() }} onRuntimeChange={assistant.onRuntimeChange} />} onClose={closeBubble} /> : null}
  </>
  return portalTarget ? createPortal(content, portalTarget) : content
}

function MewcatActive({ spriteSkin, baseSpriteSkin, anchorRef, attention, noticeId, giant = false, onTap, onDrag, expanded }: { spriteSkin?: SpriteSkin; baseSpriteSkin?: SpriteSkin; anchorRef?: RefObject<HTMLDivElement | null>; attention: boolean; noticeId?: number; giant?: boolean; onTap?: () => void; onDrag?: () => void; expanded?: boolean }) {
  const { t } = useI18n()
  const size = useMewcatSize()
  const sizeRef = useRef(size)
  const resizeRef = useRef<(() => void) | null>(null)
  const baseSpriteSkinRef = useRef(baseSpriteSkin ?? spriteSkin)
  const spriteSkinRef = useRef(spriteSkin)
  const attentionRef = useRef(attention)
  const interactionRef = useRef({ onTap, onDrag })
  useLayoutEffect(() => {
    baseSpriteSkinRef.current = baseSpriteSkin ?? spriteSkin
    spriteSkinRef.current = spriteSkin
    resizeRef.current?.()
  }, [baseSpriteSkin, spriteSkin])
  useLayoutEffect(() => {
    sizeRef.current = size
    resizeRef.current?.()
  }, [size])
  useLayoutEffect(() => {
    attentionRef.current = attention
    interactionRef.current = { onTap, onDrag }
  }, [attention, onTap, onDrag])
  const localRef = useRef<HTMLDivElement>(null)
  const catRef = anchorRef ?? localRef
  const lastNotice = useRef(0)
  useEffect(() => {
    if (!spriteSkinRef.current || !noticeId || noticeId <= lastNotice.current) return
    lastNotice.current = noticeId
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const art = catRef.current?.querySelector('.mewcat-art')
    const nod = art?.animate([
      { transform: 'rotate(0deg)' },
      { transform: 'rotate(3deg)', offset: 0.45 },
      { transform: 'rotate(0deg)' },
    ], { duration: 420, easing: 'ease-in-out' })
    return () => nod?.cancel()
  }, [noticeId, catRef])
  useEffect(() => {
    const cat = catRef.current
    if (!cat) return
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const enabled = (action: Parameters<typeof mewpetMotionEnabled>[0]) => mewpetMotionEnabled(action, spriteSkinRef.current?.motion)
    const cycle = (action: Activity | MewcatTransitionAction) => motionCycleDuration(action, spriteSkinRef.current?.motion?.durations[action === 'land' ? 'landing' : action] ?? MEWCAT_CYCLE_MS[action], spriteSkinRef.current?.motion)
    let activity: Activity = spriteSkinRef.current ? nextActivity() : 'idle'
    if (activity === 'run' && !enabled('run')) activity = 'walk'
    let transition: { action: MewcatTransitionAction; from: Activity; started: number; duration: number } | undefined
    let pendingRoam: { next: 'idle' | 'walk' | 'run' | 'jump'; duration: number; at: number } | undefined
    let jumpAfterStop = false
    let previewing = false
    const visibleAction = () => transition?.action ?? (enabled(spriteAction(activity)) ? spriteAction(activity) : 'idle')
    const currentStrip = () => spriteSkinRef.current?.sprites[visibleAction()]
    const groundInset = () => {
      const strip = spriteSkinRef.current?.sprites.idle
      return strip ? strip.bottomPadding / Math.max(strip.width / strip.frames, strip.height) : 1 / 48
    }
    let bounds = movementBounds(cat, giant, sizeRef.current, groundInset())
    let x = giant ? (bounds.minX + bounds.maxX) / 2 : clamp(window.innerWidth * 0.3 / bounds.zoom, bounds.minX, bounds.maxX)
    let y = bounds.ground
    let direction = 1
    let activityStarted = performance.now()
    let activityEnds = performance.now() + 1000
    let horizontalVelocity = 0
    let verticalVelocity = 0
    let lastFrame = performance.now()
    let frameDuration = 16
    let animationFrame = 0
    let pointerId: number | undefined
    let dragging = false
    let grabStartX = 0
    let grabStartY = 0
    let grabX = 0
    let grabY = 0
    let lastPointerX = 0
    let lastPointerY = 0
    let lastPointerAt = 0
    const setActivity = (next: Activity, now: number, duration = 0, animate = true) => {
      pendingRoam = undefined
      jumpAfterStop = false
      if ((next === 'run' || next === 'love') && !enabled(next)) { next = 'idle'; duration = cycle('idle') }
      const action = animate && !reducedMotion ? transitionAction(activity, next) : undefined
      const transitionDuration = action ? action === 'apex' && spriteSkinRef.current?.motion?.stride ? apexDurationBeforeLanding(cycle(action), bounds.ground - y, verticalVelocity, frameDuration) : cycle(action) : 0
      transition = action && transitionDuration && enabled(action) && spriteSkinRef.current?.sprites[action] ? { action, from: activity, started: now, duration: transitionDuration } : undefined
      if (activity !== next) activityStarted = now
      activity = next
      activityEnds = duration ? now + duration + (transition && next !== 'takeoff' && next !== 'land' ? transition.duration : 0) : 0
      if (pointerId === undefined && next !== 'jump' && next !== 'fall' && next !== 'struggle') y = bounds.ground
    }
    const launch = (now: number) => {
      horizontalVelocity = direction * 90 * (spriteSkinRef.current?.motion?.movementSpeed ?? 1)
      verticalVelocity = -640
      setActivity('jump', now)
    }
    const startJump = (now: number) => {
      if (attentionRef.current || !enabled('jump')) { setActivity('idle', now); return }
      if (enabled('takeoff') && spriteSkinRef.current?.sprites.takeoff) setActivity('takeoff', now, cycle('takeoff'))
      else launch(now)
    }
    const startRoam = (next: 'idle' | 'walk' | 'run' | 'jump', now: number, duration: number) => {
      if (next === 'jump') {
        const stop = transitionAction(activity, 'idle')
        if (!reducedMotion && stop && enabled(stop) && spriteSkinRef.current?.sprites[stop]) {
          setActivity('idle', now)
          jumpAfterStop = true
        } else startJump(now)
      } else setActivity(next, now, duration)
    }
    const chooseRoam = (now: number) => {
      let next = roamActivity(Math.random(), reducedMotion)
      if (!enabled(next)) next = 'walk'
      const duration = next === 'jump' ? 0 : next === 'idle' ? 900 + Math.random() * 1800 : next === 'walk' ? 2200 + Math.random() * 2400 : 1000 + Math.random() * 1500
      if (!reducedMotion && next !== activity && (activity === 'walk' || activity === 'run' || activity === 'idle')) {
        const at = nextMotionBoundary(activityStarted, now, cycle(activity))
        if (at > now) {
          pendingRoam = { next, duration, at }
          activityEnds = 0
          return
        }
      }
      startRoam(next, now, duration)
    }
    const render = () => {
      const spriteSvg = cat.querySelector<SVGSVGElement>('.mewcat-sprite')
      if (transition && (!enabled(transition.action) || !spriteSkinRef.current?.sprites[transition.action])) transition = undefined
      cat.dataset.activity = activity
      if (transition) cat.dataset.transition = transition.action
      else delete cat.dataset.transition
      cat.style.transform = `translate3d(${x}px, ${y}px, 0) scaleX(${direction < 0 ? -1 : 1})`
      const strip = currentStrip()
      const frameActivity = transition?.action ?? (enabled(spriteAction(activity)) ? activity : 'idle')
      if (spriteSvg && strip) paintSpriteFrame(spriteSvg, strip, motionFrameAt(frameActivity, performance.now() - (transition?.started ?? activityStarted), strip.frames, transition?.duration ?? cycle(frameActivity)), frameActivity)
    }
    const followPointer = () => {
      x = clamp(lastPointerX / bounds.zoom - grabX * bounds.size, bounds.minX, bounds.maxX)
      y = clamp(lastPointerY / bounds.zoom - grabY * bounds.size, bounds.minY, bounds.ground)
    }
    const resize = () => {
      bounds = movementBounds(cat, giant, sizeRef.current, groundInset())
      cat.style.width = `${bounds.size}px`
      cat.style.height = `${bounds.size}px`
      x = clamp(x, bounds.minX, bounds.maxX)
      if (dragging) followPointer()
      else if (activity === 'jump' || activity === 'fall') {
        y = Math.max(bounds.minY, y)
        if (y >= bounds.ground) {
          y = bounds.ground
          if (verticalVelocity >= 0) {
            verticalVelocity = 0
            setActivity('land', performance.now(), cycle('land'))
          }
        }
      } else y = bounds.ground
      render()
    }
    const tick = (now: number) => {
      const delta = Math.min(0.05, (now - lastFrame) / 1000)
      frameDuration = Math.max(16, delta * 1000)
      lastFrame = now
      if (!spriteSkinRef.current) {
        setActivity('idle', now, 0, false)
        render()
        animationFrame = window.requestAnimationFrame(tick)
        return
      }
      if (transition && now - transition.started >= transition.duration) {
        const completed = transition.action
        transition = undefined
        activityStarted = now
        if (completed === 'landing') {
          previewing = false
          setActivity('idle', now, cycle('idle'), false)
        } else if (jumpAfterStop) startJump(now)
      }
      // A captured pointer owns position, even before the mouse sends its next move.
      // Never let roaming, gravity or ground correction run while the cat is held.
      if (pointerId !== undefined) {
        if (dragging) followPointer()
        render()
        animationFrame = window.requestAnimationFrame(tick)
        return
      }
      if ((activity === 'run' && !enabled('run')) || (activity === 'takeoff' && !enabled('jump'))) setActivity('walk', now, 2200)
      const pausedByAttention = attentionRef.current && !previewing
      if (activity === 'idle' || activity === 'walk' || activity === 'run' || activity === 'takeoff') {
        if (pausedByAttention && (activity !== 'idle' || activityEnds || pendingRoam || jumpAfterStop)) {
          setActivity('idle', now)
        } else if (!pausedByAttention && pendingRoam && now >= pendingRoam.at) {
          const pending = pendingRoam
          startRoam(pending.next, now, pending.duration)
        } else if (!pausedByAttention && activity === 'idle' && !activityEnds && !transition && !pendingRoam) chooseRoam(now)
      }
      if (activity === 'idle' || activity === 'walk' || activity === 'run') {
        y = bounds.ground
        const speed = (state: Activity) => {
          if (state !== 'walk' && (state !== 'run' || !enabled('run'))) return 0
          const skin = spriteSkinRef.current, strip = skin?.sprites[state]
          return motionMovementSpeed(state, skin?.motion?.durations[state] ?? MEWCAT_CYCLE_MS[state], bounds.size, strip ? strip.width / strip.frames : 128, skin?.motion)
        }
        const progress = transition ? Math.min(1, (now - transition.started) / transition.duration) : 1
        const velocity = pausedByAttention ? 0 : transition ? speed(transition.from) + (speed(activity) - speed(transition.from)) * progress : speed(activity)
        x += direction * velocity * delta
        if (velocity && (x <= bounds.minX || x >= bounds.maxX)) {
          x = clamp(x, bounds.minX, bounds.maxX)
          direction *= -1
        }
      } else if (activity === 'jump' || activity === 'fall') {
        x += horizontalVelocity * delta
        verticalVelocity += 1600 * delta
        y += verticalVelocity * delta
        if (x <= bounds.minX || x >= bounds.maxX) {
          x = clamp(x, bounds.minX, bounds.maxX)
          horizontalVelocity = -horizontalVelocity * WALL_BOUNCE
          direction = horizontalVelocity < 0 ? -1 : 1
        }
        if (y < bounds.minY) {
          y = bounds.minY
          verticalVelocity = Math.max(0, -verticalVelocity * WALL_BOUNCE)
        }
        if (activity === 'jump' && verticalVelocity >= 0) setActivity('fall', now)
        if (y >= bounds.ground && verticalVelocity >= 0) {
          y = bounds.ground
          horizontalVelocity = 0
          verticalVelocity = 0
          setActivity('land', now, cycle('land'))
        }
      } else if (activity !== 'struggle') y = bounds.ground
      if (activityEnds && now >= activityEnds) {
        if (activity === 'takeoff') launch(now)
        else {
          previewing = false
          if (attentionRef.current) setActivity('idle', now)
          else chooseRoam(now)
        }
      }
      render()
      animationFrame = window.requestAnimationFrame(tick)
    }
    const onPointerDown = (event: PointerEvent) => {
      if (pointerId !== undefined || event.button !== 0) return
      event.preventDefault()
      previewing = false
      pointerId = event.pointerId
      dragging = activity === 'jump' || activity === 'fall' || y < bounds.ground
      if (dragging) interactionRef.current.onDrag?.()
      horizontalVelocity = verticalVelocity = 0
      grabStartX = lastPointerX = event.clientX
      grabStartY = lastPointerY = event.clientY
      // Preserve the exact grab point, especially when the character is larger than the viewport.
      grabX = (event.clientX / bounds.zoom - x) / bounds.size
      grabY = (event.clientY / bounds.zoom - y) / bounds.size
      lastPointerAt = performance.now()
      setActivity(dragging ? 'struggle' : 'idle', lastPointerAt, 0, false)
      cat.setPointerCapture(event.pointerId)
      render()
    }
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerId !== pointerId || !spriteSkinRef.current) return
      const now = performance.now()
      const elapsed = Math.max(0.01, (now - lastPointerAt) / 1000)
      horizontalVelocity = clamp(horizontalVelocity * 0.35 + (event.clientX - lastPointerX) / bounds.zoom / elapsed * 0.65, -MAX_THROW_SPEED, MAX_THROW_SPEED)
      verticalVelocity = clamp(verticalVelocity * 0.35 + (event.clientY - lastPointerY) / bounds.zoom / elapsed * 0.65, -MAX_THROW_SPEED, MAX_THROW_SPEED)
      lastPointerX = event.clientX
      lastPointerY = event.clientY
      lastPointerAt = now
      const dx = event.clientX - grabStartX
      const dy = event.clientY - grabStartY
      // Retain the small cat's downward pet gesture; the giant cat can be grabbed in any direction.
      if (!giant && !dragging && dy > 4) {
        horizontalVelocity = verticalVelocity = 0
        y = bounds.ground
        if (activity !== 'love') setActivity('love', now, cycle('love'))
      } else if (dragging || Math.hypot(dx, dy) > 4) {
        if (!dragging) interactionRef.current.onDrag?.()
        dragging = true
        setActivity('struggle', now)
        followPointer()
      }
      render()
    }
    const release = (event: PointerEvent, cancelled = false) => {
      if (event.pointerId !== pointerId) return
      pointerId = undefined
      if (cat.hasPointerCapture(event.pointerId)) cat.releasePointerCapture(event.pointerId)
      if (dragging) {
        dragging = false
        // A held cat should drop rather than reuse a stale flick when released much later.
        const scale = cancelled || performance.now() - lastPointerAt > 120 ? 0 : THROW_SPEED_SCALE
        horizontalVelocity *= scale
        verticalVelocity *= scale
        if (horizontalVelocity !== 0) direction = horizontalVelocity < 0 ? -1 : 1
        setActivity(verticalVelocity < 0 ? 'jump' : 'fall', performance.now())
      } else {
        if (spriteSkinRef.current) setActivity('love', performance.now(), cycle('love'))
        else setActivity('idle', performance.now(), 0, false)
        if (!cancelled && Math.hypot(event.clientX - grabStartX, event.clientY - grabStartY) <= 4) interactionRef.current.onTap?.()
      }
      render()
    }
    const onPointerUp = (event: PointerEvent) => release(event)
    const onPointerCancel = (event: PointerEvent) => release(event, true)
    // Claim the native touch gesture too: cancelling pointerdown alone can leave
    // the browser suppressing the first tap after a fast touch drag.
    const onTouchStart = (event: TouchEvent) => event.preventDefault()
    const previewMotion = (action: MewcatAnimation, now: number) => {
      if (pointerId !== undefined || !spriteSkinRef.current) return
      if (!enabled(action) || !spriteSkinRef.current.sprites[action]) return
      previewing = true
      pendingRoam = undefined
      jumpAfterStop = false
      if (action === 'idle' || action === 'walk' || action === 'run') {
        horizontalVelocity = 0
        verticalVelocity = 0
        y = bounds.ground
        const duration = action === 'idle'
          ? Math.max(1800, cycle('idle') * 2)
          : action === 'walk'
            ? Math.max(2600, cycle('walk') * 3)
            : Math.max(2000, cycle('run') * 4)
        const same = activity === action
        setActivity(action, now, duration, !same)
        if (same) activityStarted = now
        return
      }
      if (action === 'jump') {
        y = bounds.ground
        launch(now)
        activityStarted = now
        return
      }
      if (action === 'fall') {
        horizontalVelocity = 0
        verticalVelocity = 0
        y = Math.max(bounds.minY, bounds.ground - Math.max(128, bounds.size * 2.5))
        setActivity('fall', now, 0, false)
        activityStarted = now
        return
      }
      if (action === 'love' || action === 'struggle') {
        horizontalVelocity = 0
        verticalVelocity = 0
        y = bounds.ground
        setActivity(action, now, Math.max(1200, cycle(action) * 2), false)
        activityStarted = now
        return
      }
      const duration = cycle(action)
      if (action === 'takeoff') {
        horizontalVelocity = 0
        verticalVelocity = 0
        y = bounds.ground
        activity = enabled('jump') ? 'takeoff' : 'idle'
        transition = { action, from: 'idle', started: now, duration }
        activityStarted = now
        activityEnds = enabled('jump') ? now + duration : now + duration + cycle('idle')
        return
      }
      if (action === 'landing') {
        horizontalVelocity = 0
        verticalVelocity = 0
        y = bounds.ground
        activity = 'land'
        transition = { action, from: 'fall', started: now, duration }
        activityStarted = now
        activityEnds = now + duration
        return
      }
      if (action === 'apex') {
        horizontalVelocity = 0
        verticalVelocity = 0
        if (enabled('fall') && spriteSkinRef.current.sprites.fall) {
          const fallHeight = Math.max(128, bounds.size * 2.5, 0.5 * 1600 * Math.pow(Math.min(duration / 1000, 0.8), 2))
          y = Math.max(bounds.minY, bounds.ground - fallHeight)
          activity = 'fall'
          transition = { action, from: 'jump', started: now, duration }
          activityStarted = now
          activityEnds = 0
        } else {
          y = bounds.ground
          activity = 'idle'
          transition = { action, from: 'jump', started: now, duration }
          activityStarted = now
          activityEnds = now + duration + cycle('idle')
        }
        return
      }
      const [from, rawTo] = action.split('-') as ['idle' | 'walk' | 'run', 'idle' | 'walk' | 'run']
      const to: Activity = rawTo === 'run' && !enabled('run') ? 'idle' : rawTo
      horizontalVelocity = 0
      verticalVelocity = 0
      y = bounds.ground
      activity = to
      transition = { action, from, started: now, duration }
      activityStarted = now
      const afterDuration = to === 'idle'
        ? Math.max(1200, cycle('idle') * 2)
        : to === 'walk'
          ? Math.max(2000, cycle('walk') * 3)
          : Math.max(1800, cycle('run') * 3)
      activityEnds = now + duration + afterDuration
    }
    const unsubscribePreview = subscribeMewcatPreview(request => {
      const draft = getMewcatDraftPreview()
      spriteSkinRef.current = resolveMewcatPreviewSkin(baseSpriteSkinRef.current, draft)
      bounds = movementBounds(cat, giant, sizeRef.current, groundInset())
      if (request) previewMotion(request, performance.now())
      else {
        if (!draft) previewing = false
        if (pointerId === undefined && activity !== 'jump' && activity !== 'fall' && activity !== 'struggle') y = bounds.ground
      }
      render()
    })
    const viewport = window.visualViewport
    const keyboard = getVirtualKeyboard()
    cat.addEventListener('pointerdown', onPointerDown)
    cat.addEventListener('pointermove', onPointerMove)
    cat.addEventListener('pointerup', onPointerUp)
    cat.addEventListener('pointercancel', onPointerCancel)
    cat.addEventListener('lostpointercapture', onPointerCancel)
    cat.addEventListener('touchstart', onTouchStart, { passive: false })
    window.addEventListener('resize', resize)
    window.addEventListener('mew:workspace-zoom', resize)
    document.addEventListener('fullscreenchange', resize)
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    keyboard?.addEventListener('geometrychange', resize)
    resizeRef.current = resize
    resize()
    animationFrame = window.requestAnimationFrame(tick)
    return () => {
      unsubscribePreview()
      resizeRef.current = null
      window.cancelAnimationFrame(animationFrame)
      cat.removeEventListener('pointerdown', onPointerDown)
      cat.removeEventListener('pointermove', onPointerMove)
      cat.removeEventListener('pointerup', onPointerUp)
      cat.removeEventListener('pointercancel', onPointerCancel)
      cat.removeEventListener('lostpointercapture', onPointerCancel)
      cat.removeEventListener('touchstart', onTouchStart)
      if (pointerId !== undefined && cat.hasPointerCapture(pointerId)) cat.releasePointerCapture(pointerId)
      window.removeEventListener('resize', resize)
      window.removeEventListener('mew:workspace-zoom', resize)
      document.removeEventListener('fullscreenchange', resize)
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      keyboard?.removeEventListener('geometrychange', resize)
    }
  }, [giant, catRef])
  return <div ref={catRef} className={`mewcat text-accent${giant ? ' mewcat-break-cat' : ''}`} style={{ visibility: spriteSkin ? undefined : 'hidden' }} aria-hidden={!spriteSkin || undefined} data-notification={attention ? 'true' : undefined} aria-label={t('settings.mewcat')}
    role={onTap ? 'button' : undefined} tabIndex={onTap && spriteSkin ? 0 : undefined} aria-expanded={onTap ? expanded : undefined}
    onKeyDown={event => { if (onTap && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onTap() } }}>
    <div className="mewcat-art">{spriteSkin && <MewcatSprite strip={spriteSkin.sprites.idle} />}</div>
  </div>
}
