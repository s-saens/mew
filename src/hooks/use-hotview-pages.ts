import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { indexHotview, replacePage, type Page } from '../utils/hotview-pages'

type Buffer = { source: string; pages: Page[] }

export function useHotviewPages(key: string, source: string | undefined, publish: (text: string) => void) {
  const [selection, select] = useState({ key, index: 0 })
  const [edited, setEdited] = useState<Buffer | null>(null)
  if (edited && edited.source !== source) setEdited(null)
  const buffer = useMemo(() => source === undefined ? null :
    edited?.source === source ? edited : { source, pages: indexHotview(source) }, [source, edited])
  const index = buffer && selection.key === key ? Math.min(selection.index, buffer.pages.length - 1) : 0
  const page = buffer?.pages[index]
  const current = useRef(buffer)
  useLayoutEffect(() => {
    current.current = buffer
  }, [buffer])
  const change = (text: string) => {
    if (!current.current) return
    const next = replacePage(current.current.source, current.current.pages, index, text)
    current.current = next
    setEdited(next)
    publish(next.source)
  }
  return {
    index, page, change, publish,
    value: page ? source?.slice(page.from, page.to) : undefined,
    count: buffer?.pages.length ?? 0,
    locateHeading(heading: number) {
      let target = 0
      while (buffer && target + 1 < buffer.pages.length && buffer.pages[target + 1].heading <= heading) target++
      return { target, local: heading - (buffer?.pages[target].heading ?? 0) }
    },
    go: (index: number) => select({ key, index }),
  }
}
