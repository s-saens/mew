import type { EditorView, ViewMutationRecord } from '@tiptap/pm/view'

type LinkElement = EditorView['dom']
export type WatchChildTitle = (path: string, show: (title?: string) => void) => () => void

/** Keep the visible title outside the link's ProseMirror content and clipboard serializer. */
export function childPageLinkContent(anchor: LinkElement) {
  const contentDOM = anchor.ownerDocument.createElement('span')
  const label = anchor.ownerDocument.createElement('span')
  label.dataset.childPageTitle = ''
  label.hidden = true
  anchor.append(contentDOM, label)
  return {
    dom: anchor, contentDOM,
    ignoreMutation: (mutation: ViewMutationRecord) =>
      mutation.type !== 'selection' && (label.contains(mutation.target) ||
        mutation.type === 'attributes' && (mutation.target === anchor || mutation.target === contentDOM)),
  }
}

export function showChildTitle(anchor: LinkElement, title?: string) {
  const label = anchor.lastElementChild as LinkElement | null
  if (!label?.hasAttribute('data-child-page-title')) return
  const source = anchor.firstElementChild as LinkElement
  const text = title?.trim() && title !== source.textContent ? title : ''
  const visible = text.length > 0
  if (source.hidden !== visible) source.hidden = visible
  if (label.hidden === visible) label.hidden = !visible
  if (label.textContent !== text) label.textContent = text
}

export function childPageLinkTitles() {
  type Group = { anchors: LinkElement[]; title?: string; unsubscribe?: () => void }
  const groups = new Map<string, Group>()
  let watching: WatchChildTitle | undefined
  function clear() {
    for (const group of groups.values()) group.unsubscribe?.()
    groups.clear()
  }
  return {
    update(targets: Map<string, LinkElement[]>, watch?: WatchChildTitle) {
      if (watch !== watching) clear()
      watching = watch
      for (const [path, group] of groups) {
        if (targets.has(path)) continue
        group.unsubscribe?.()
        groups.delete(path)
      }
      for (const [path, anchors] of targets) {
        const existing = groups.get(path)
        if (existing) {
          existing.anchors = anchors
          for (const anchor of anchors) showChildTitle(anchor, existing.title)
        } else {
          const group: Group = { anchors }
          groups.set(path, group)
          for (const anchor of anchors) showChildTitle(anchor)
          group.unsubscribe = watch?.(path, title => {
            group.title = title
            for (const anchor of group.anchors) showChildTitle(anchor, title)
          })
        }
      }
    },
    destroy: clear,
  }
}
