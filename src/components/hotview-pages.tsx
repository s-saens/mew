import { ArrowLeft, ArrowRight } from 'iconoir-react'
import { uiText } from '@mew/ui/i18n-core'
import type { useHotviewPages } from '../hooks/use-hotview-pages'

export function HotviewPages({ index, count, go }: ReturnType<typeof useHotviewPages>) {
  if (count < 2) return null
  const button = 'flex size-6 items-center justify-center rounded hover:bg-surface-hover disabled:opacity-40'
  return <div data-hotview-pages className="flex shrink-0 items-center gap-1 text-xs tabular-nums">
    <button type="button" className={button} disabled={!index} aria-label={uiText('이전')} data-tip={uiText('이전')} onClick={() => go(index - 1)}><ArrowLeft width={14}/></button>
    <input aria-label={uiText('페이지')} type="range" min={1} max={count} value={index + 1} onChange={e => go(e.target.valueAsNumber - 1)} className="hidden w-20 accent-accent sm:block"/>
    <span>{index + 1} / {count}</span>
    <button type="button" className={button} disabled={index + 1 === count} aria-label={uiText('다음')} data-tip={uiText('다음')} onClick={() => go(index + 1)}><ArrowRight width={14}/></button>
  </div>
}
