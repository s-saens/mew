import { motionFrameAt } from '../utils/mewcat-motion'
import { useLayoutEffect, useRef } from 'react'
import { MEWCAT_CYCLE_MS, type MewcatAnimation, type SpriteStrip } from '../utils/mewcat-sprites'
import { paintSpriteFrame, spriteSheetLayout } from '../utils/mewcat-sprite-render'

export function MewcatSprite({ strip, action = 'idle', playing = false, className = '', duration }: { strip: SpriteStrip; action?: MewcatAnimation; playing?: boolean; className?: string; duration?: number }) {
  const ref = useRef<SVGSVGElement>(null)
  useLayoutEffect(() => {
    const svg = ref.current!
    paintSpriteFrame(svg, strip, 0, action)
    if (!playing) return
    const cycle = duration ?? MEWCAT_CYCLE_MS[action]
    const started = performance.now()
    let frame = 0
    const tick = (now: number) => {
      paintSpriteFrame(svg, strip, motionFrameAt(action, (now - started) % cycle, strip.frames, cycle), action)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [strip, action, playing, duration])
  const layout = spriteSheetLayout(strip, 0)
  return <svg ref={ref} className={`mewcat-sprite ${className}`} viewBox={`0 0 ${layout.frameWidth} ${strip.height}`} preserveAspectRatio="xMidYMax meet" aria-hidden="true" focusable="false">
    <image href={layout.href} width={layout.width} height={layout.height} />
    <g transform={`scale(${layout.frameWidth / 48} ${strip.height / 48})`}><path className="mewcat-sprite-hit" d={strip.hitPaths[0]} fill="transparent" /></g>
  </svg>
}
