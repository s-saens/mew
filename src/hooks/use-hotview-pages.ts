import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Collab } from './useCollab'
import { sourceEdit } from '../utils/yrs-replica'
import { applySourceEdit, indexHotview, replacePage, type Page } from '../utils/hotview-pages'

type Buffer = { source: string; pages: Page[] }

export function useHotviewPages(key: string, source: string | undefined, publish: (text: string) => void, session?: Collab | null) {
  const [selection, select] = useState({ key, index: 0 })
  const share = session?.synced ? session.source : undefined
  // Two panes can publish to the same parent tab before the peer's matching
  // CRDT update arrives. Only apply deltas to their own replica's last version.
  const [edited, setEdited] = useState<(Buffer & { owner?: typeof share }) | null>(null)
  const usable = edited && (share ? edited.owner === share : edited.source === source)
  if (edited && !usable) setEdited(null)
  const buffer = useMemo(() => source === undefined ? null :
    usable ? edited : { source, pages: indexHotview(source) }, [source, edited, usable])
  const index = buffer && selection.key === key ? Math.min(selection.index, buffer.pages.length - 1) : 0
  const page = buffer?.pages[index]
  const current = useRef<Buffer | null>(buffer)
  const binding = useRef<{ publish: typeof publish; session?: Collab | null }>({ publish, session })
  useLayoutEffect(() => {
    binding.current = { publish, session }
    current.current = buffer
  }, [buffer, publish, session])
  useLayoutEffect(() => {
    if (!share || !current.current) return
    const { session } = binding.current
    const initial = share.initialize(current.current.source, !!session?.needsSeed)
    session?.markSeeded?.()
    function receive(next: Buffer) {
      current.current = next
      setEdited({ ...next, owner: share })
      binding.current.publish(next.source)
    }
    if (initial !== current.current.source) receive({ source: initial, pages: indexHotview(initial) })
    else setEdited({ ...current.current, owner: share })
    return share.subscribe(edits => {
      if (current.current) receive(edits.reduce(applySourceEdit, current.current))
    })
  }, [share])
  const change = (text: string) => {
    if (!current.current) return
    const before = current.current
    const range = before.pages[index]
    const next = replacePage(before.source, before.pages, index, text)
    binding.current.session?.source?.edit(sourceEdit(before.source.slice(range.from, range.to), text, range.from))
    current.current = next
    setEdited({ ...next, owner: binding.current.session?.source })
    publish(next.source)
  }
  return {
    index, page, change,
    nextPageSource() {
      const next = current.current?.pages[index + 1]
      return next && current.current?.source.slice(next.from, next.to)
    },
    publish(text: string) {
      if (current.current && share) {
        share.edit(sourceEdit(current.current.source, text))
        current.current = { source: text, pages: indexHotview(text) }
        setEdited({ ...current.current, owner: share })
      }
      publish(text)
    },
    value: page ? buffer?.source.slice(page.from, page.to) : undefined,
    count: buffer?.pages.length ?? 0,
    locateHeading(heading: number) {
      let target = 0
      while (buffer && target + 1 < buffer.pages.length && buffer.pages[target + 1].heading <= heading) target++
      return { target, local: heading - (buffer?.pages[target].heading ?? 0) }
    },
    go: (index: number) => select({ key, index }),
  }
}
