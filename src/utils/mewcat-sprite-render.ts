import type { MewcatActivity, MewcatAnimation, SpriteStrip } from './mewcat-sprites.ts'

export type SpriteSheetLayout = {
  frameWidth: number
  href: string
  width: number
  height: number
  x: number
  y: number
  clipPath: string
}

export function spriteSheetLayout(strip: SpriteStrip, frame: number): SpriteSheetLayout {
  const frameWidth = strip.width / strip.frames
  const sheet = strip.atlas
  const href = sheet ? sheet.src : strip.src
  const width = sheet ? sheet.width : strip.width
  const height = sheet ? sheet.height : strip.height
  const offsetY = sheet ? sheet.y : 0
  return {
    frameWidth,
    href,
    width,
    height,
    x: frame === 0 ? 0 : -frame * frameWidth,
    y: offsetY === 0 ? 0 : -offsetY,
    clipPath: `inset(${offsetY}px ${width - (frame + 1) * frameWidth}px ${height - offsetY - strip.height}px ${frame * frameWidth}px)`,
  }
}

export function paintSpriteFrame(svg: SVGSVGElement, strip: SpriteStrip, frame: number, _action: MewcatActivity | MewcatAnimation = 'idle'): void {
  const layout = spriteSheetLayout(strip, frame)
  if (svg.dataset.source === strip.src && svg.dataset.frame === String(frame) && svg.dataset.sheet === layout.href) return
  svg.dataset.source = strip.src
  svg.dataset.frame = String(frame)
  svg.dataset.sheet = layout.href
  const viewBox = `0 0 ${layout.frameWidth} ${strip.height}`
  if (svg.getAttribute('viewBox') !== viewBox) svg.setAttribute('viewBox', viewBox)
  const image = svg.querySelector('image')!
  if (image.getAttribute('href') !== layout.href) image.setAttribute('href', layout.href)
  if (image.getAttribute('width') !== String(layout.width)) image.setAttribute('width', String(layout.width))
  if (image.getAttribute('height') !== String(layout.height)) image.setAttribute('height', String(layout.height))
  image.setAttribute('x', String(layout.x))
  image.setAttribute('y', String(layout.y))
  image.style.clipPath = layout.clipPath
  const transform = `scale(${layout.frameWidth / 48} ${strip.height / 48})`
  const hitGroup = svg.querySelector('g')!
  if (hitGroup.getAttribute('transform') !== transform) hitGroup.setAttribute('transform', transform)
  svg.querySelector('path')!.setAttribute('d', strip.hitPaths[frame])
}
