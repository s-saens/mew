import type MarkdownIt from 'markdown-it'
import Link from '@tiptap/extension-link'
import type { LinkOptions } from '@tiptap/extension-link'
import { getMarkRange, Mark } from '@tiptap/core'
import { Plugin, Selection, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { DOMSerializer, type MarkType, type Node as ProseMirrorNode, type ResolvedPos } from '@tiptap/pm/model'
import { documentPageLinkLabel } from '../../../../shared/document-pages.ts'
import { childPageLinkContent, childPageLinkTitles, showChildTitle, type WatchChildTitle } from './child-page-link-titles.ts'
import { isExternalHref, resolveRelativePath } from '../utils/fuzzy.ts'

export const isFileLinkHref = (href: string) => {
  const value = href.trim()
  return value !== '' && !value.startsWith('#') && !value.startsWith('?') && !isExternalHref(value)
}

export interface FileLinkContext { path: string; docsRoot: string; projectRoot?: string; watchChildTitle?: WatchChildTitle }

type FileLinkRange = { from: number; to: number; href: string }
type VirtualBlocksState = { active: boolean; blocks: { pos: number; node: ProseMirrorNode }[]; visible: Set<number> }
const fileLinkRangeCache = new WeakMap<ProseMirrorNode, Map<string, FileLinkRange[]>>()

function fileLinkRanges(doc: ProseMirrorNode, name: string) {
  const cached = fileLinkRangeCache.get(doc)?.get(name)
  if (cached) return cached
  const ranges: FileLinkRange[] = []
  doc.descendants((node, pos) => {
    if (!node.isText) return
    const link = node.marks.find(mark => mark.type.name === name)
    if (!link || !isFileLinkHref(link.attrs.href ?? '')) return
    const previous = ranges.at(-1)
    if (previous?.to === pos && previous.href === link.attrs.href) previous.to += node.nodeSize
    else ranges.push({ from: pos, to: pos + node.nodeSize, href: link.attrs.href })
  })
  if (!fileLinkRangeCache.has(doc)) fileLinkRangeCache.set(doc, new Map())
  fileLinkRangeCache.get(doc)!.set(name, ranges)
  return ranges
}

function adjacentFileLink($pos: ResolvedPos, backward: boolean, type: MarkType) {
  const node = backward ? $pos.nodeBefore : $pos.nodeAfter
  const link = node?.marks.find(mark => mark.type === type)
  if (!link || !isFileLinkHref(link.attrs.href ?? '')) return
  return getMarkRange(backward ? $pos.doc.resolve($pos.pos - 1) : $pos, type, link.attrs)
}

function nativeCaretSlot(view: EditorView) {
  const selection = view.dom.ownerDocument.getSelection()
  if (!selection?.isCollapsed) return null
  const focus = selection.focusNode
  const element = focus?.nodeType === 3 ? focus.parentElement : focus as typeof view.dom | null
  const slot = element?.closest?.('.mew-file-link-caret')
  return slot && view.dom.contains(slot) ? slot : null
}

function syncFileLinkSelection(view: EditorView, type: MarkType) {
  if (view.composing) return
  const slot = nativeCaretSlot(view)
  if (!slot) return
  const pos = view.posAtDOM(slot, 0)
  const { doc, selection } = view.state
  if (selection.head !== pos || !selection.empty) {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, pos)).removeStoredMark(type))
  }
}

function placeFileLinkCaret(view: EditorView, collapseSelection = false) {
  if (view.composing || !view.hasFocus() || (!view.state.selection.empty && !collapseSelection)) return false
  const pos = view.state.selection.head
  for (const slot of view.dom.querySelectorAll('.mew-file-link-caret')) {
    if (view.posAtDOM(slot, 0) !== pos) continue
    const native = view.dom.ownerDocument.getSelection()
    if (!native || !slot.firstChild) return false
    const caret = view.dom.ownerDocument.createRange()
    caret.setStart(slot.firstChild, 0)
    caret.collapse(true)
    native.removeAllRanges()
    native.addRange(caret)
    return true
  }
  return false
}

function fileLinkLineBoundary(view: EditorView, key: string, type: MarkType) {
  const { selection } = view.state
  const native = view.dom.ownerDocument.getSelection()
  if (!native?.modify || !native.focusNode || !view.dom.contains(native.focusNode)
    || !fileLinkRanges(selection.$head.parent, type.name).length) return

  // A selection can end inside a noneditable label. Start from its caret slot
  // so the browser measures the rendered line, including soft wraps.
  if (!native.isCollapsed && !placeFileLinkCaret(view, true)) native.collapse(native.focusNode, native.focusOffset)
  native.modify('move', key === 'End' ? 'forward' : 'backward', 'lineboundary')
  if (native.focusNode && view.dom.contains(native.focusNode)) return view.posAtDOM(native.focusNode, native.focusOffset)
}

function fileLinkArrowTarget(view: EditorView, backward: boolean, extend: boolean, type: MarkType) {
  const { selection, doc } = view.state
  if (!selection.empty && !extend) return
  const { $head } = selection
  let range = adjacentFileLink($head, backward, type)
  if (!range) {
    // A single unmarked space between chips belongs to the visual gap.
    const adjacent = backward ? $head.nodeBefore : $head.nodeAfter
    if (adjacent?.text === ' ' && !adjacent.marks.length && adjacentFileLink($head, !backward, type)) {
      range = adjacentFileLink(doc.resolve($head.pos + (backward ? -1 : 1)), backward, type)
    }
  }
  if (range) return backward ? range.from : range.to

  if (!(backward ? $head.nodeBefore : $head.nodeAfter)) {
    // Enter or leave a link row in the model. A native move into an ignored
    // caret widget can leave the model in the previous paragraph until keyup.
    const edge = doc.resolve(backward ? $head.before() : $head.after())
    const next = Selection.findFrom(edge, backward ? -1 : 1)
    const leavingLink = adjacentFileLink($head, !backward, type)
    if (!next && leavingLink) return $head.pos
    if (next instanceof TextSelection && (leavingLink || adjacentFileLink(next.$head, backward, type))) return next.head
  }

  // Skip the widget's own text when the next character is ordinary prose.
  const slot = nativeCaretSlot(view)
  if (slot?.firstChild && !extend) view.dom.ownerDocument.getSelection()?.collapse(slot.firstChild, backward ? 0 : 1)
}

function normalizePath(path: string): string {
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return '/' + parts.join('/')
}

export function fileLinkKind(href: string, context?: FileLinkContext): 'document' | 'subdocument' | 'outside-docs' | null {
  if (!isFileLinkHref(href)) return null
  if (!context) return 'document'
  try { decodeURIComponent(href.trim().split(/[?#]/)[0]) } catch { return 'document' }
  const source = normalizePath(context.path)
  const directory = source.slice(0, source.lastIndexOf('/'))
  const target = resolveRelativePath(source, href)
  const docsRoot = normalizePath(context.docsRoot)
  if (!target.startsWith(`${docsRoot === '/' ? '' : docsRoot}/`)) return 'outside-docs'
  const name = source.slice(source.lastIndexOf('/') + 1)
  const representative = name === `_${directory.split('/').at(-1)}.md` || name === 'MOC.md' || name === '_MOC.md'
  const childRoot = representative ? directory : source.replace(/\.md$/i, '')
  return target !== source && /\.md$/i.test(target) && target.startsWith(`${childRoot}/`) ? 'subdocument' : 'document'
}

// Derive presentation from href without adding persisted mark attributes or changing Markdown.
const localFileParsers = new WeakSet<MarkdownIt>()

export const EditorLink = Link.extend<LinkOptions & { getFileLinkContext: () => FileLinkContext | undefined }>({
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      ArrowRight: ({ editor }) => {
        // Tiptap's default link exit inserts a space before our navigation
        // plugin runs. File-link caret slots already support typing here.
        const { $from } = editor.state.selection
        if ($from.parentOffset !== $from.parent.content.size || adjacentFileLink($from, true, this.type)) return false
        return Mark.handleExit({ editor, mark: Link })
      },
    }
  },
  addOptions() {
    return { ...this.parent!(), protocols: ['file'], getFileLinkContext: () => undefined }
  },
  addStorage() {
    return {
      ...this.parent?.(),
      markdown: {
        parse: {
          setup(md: MarkdownIt) {
            if (localFileParsers.has(md)) return
            const validate = md.validateLink.bind(md)
            md.validateLink = href => /^file:\/\/(?:localhost)?\//i.test(href) || validate(href)
            localFileParsers.add(md)
          },
        },
      },
    }
  },
  addMarkView() {
    return ({ mark, inline, view }) => {
      const spec = mark.type.spec.toDOM!(mark, inline)
      const { dom } = DOMSerializer.renderSpec(view.dom.ownerDocument, spec)
      const anchor = dom as typeof view.dom
      return anchor.hasAttribute('data-file-link') ? childPageLinkContent(anchor) : { dom: anchor }
    }
  },
  addProseMirrorPlugins() {
    let startingComposition = false
    let decoratedDoc: ProseMirrorNode | undefined
    let decoratedVisible: ReadonlySet<number> | undefined
    let virtualPlugin: Plugin<VirtualBlocksState> | null | undefined
    let decorations = DecorationSet.empty
    const deleteLink = (view: EditorView, backward: boolean) => {
      const { selection } = view.state
      if (!view.editable || !selection.empty) return false
      const range = adjacentFileLink(selection.$from, backward, this.type)
      if (!range) return false
      view.dispatch(view.state.tr.delete(range.from, range.to))
      return true
    }
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        view: (view) => {
          const titles = childPageLinkTitles()
          const update = () => {
            const context = this.options.getFileLinkContext()
            const targets = new Map<string, (typeof view.dom)[]>()
            for (const anchor of view.dom.querySelectorAll<typeof view.dom>('a[data-file-link]')) {
              const href = anchor.getAttribute('href') ?? ''
              const kind = fileLinkKind(href, context)
              if (kind && anchor.getAttribute('data-file-link-kind') !== kind) anchor.setAttribute('data-file-link-kind', kind)
              if (kind === 'subdocument' && context?.watchChildTitle) {
                const path = resolveRelativePath(context.path, href)
                if (anchor.firstElementChild?.textContent === documentPageLinkLabel(path)) {
                  const anchors = targets.get(path)
                  if (anchors) anchors.push(anchor)
                  else targets.set(path, [anchor])
                  continue
                }
              }
              showChildTitle(anchor)
            }
            titles.update(targets, context?.watchChildTitle)
            if (!startingComposition) placeFileLinkCaret(view)
          }
          update()
          return { update, destroy: titles.destroy }
        },
        props: {
          decorations: state => {
            // The virtual renderer uses the link predicate above, so resolve its
            // plugin once without importing its runtime module back here.
            if (virtualPlugin === undefined) virtualPlugin = state.plugins.find(plugin =>
              (plugin as Plugin & { key?: string }).key?.startsWith('mewVirtualBlocks$')) as Plugin<VirtualBlocksState> | undefined
              ?? null
            const virtual = virtualPlugin?.getState(state)
            const visible = virtual?.active ? virtual.visible : undefined
            const sameVisible = decoratedVisible === visible || (decoratedVisible && visible
              && decoratedVisible.size === visible.size && [...visible].every(pos => decoratedVisible!.has(pos)))
            if (decoratedDoc === state.doc && sameVisible) return decorations
            decoratedDoc = state.doc
            decoratedVisible = visible
            const ranges = fileLinkRanges(state.doc, this.name)
            let shown = ranges
            if (visible && virtual) {
              shown = []
              for (const pos of visible) {
                let low = 0, high = virtual.blocks.length - 1
                while (low <= high) {
                  const middle = (low + high) >>> 1
                  const block = virtual.blocks[middle]
                  if (block.pos < pos) low = middle + 1
                  else if (block.pos > pos) high = middle - 1
                  else {
                    const end = pos + block.node.nodeSize
                    let first = 0, last = ranges.length
                    while (first < last) {
                      const index = (first + last) >>> 1
                      if (ranges[index].from < pos) first = index + 1
                      else last = index
                    }
                    for (let index = first; index < ranges.length && ranges[index].from < end; index++) {
                      if (ranges[index].to <= end) shown.push(ranges[index])
                    }
                    break
                  }
                }
              }
            }
            decorations = DecorationSet.create(state.doc, shown.flatMap(range =>
              ([-1, 1] as const).map(side => Decoration.widget(side < 0 ? range.from : range.to, (view: EditorView) => {
                // A noneditable mark alone has no browser caret slot at a paragraph
                // edge. Editable, view-only text provides one without changing Markdown.
                const slot = view.dom.ownerDocument.createElement('span')
                slot.className = 'mew-file-link-caret'
                slot.textContent = '\u200b'
                // An inline-block would trap native line navigation inside the slot.
                slot.style.paddingInlineEnd = '5px'
                return slot
              }, { side, marks: [], raw: true, ignoreSelection: true, key: `file-link-caret:${range.from}:${range.to}:${side}` }))))
            return decorations
          },
          handleClick: (view, pos, event) => {
            if (!view.editable || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false
            const target = event.target as typeof view.dom | null
            if (target?.closest('a')) return false
            if (!fileLinkRanges(view.state.doc, this.name).some(range => pos === range.from || pos === range.to)) return false
            view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)).removeStoredMark(this.type))
            view.focus()
            return placeFileLinkCaret(view)
          },
          handleKeyDown: (view, event) => {
            // Key repeat can arrive before keyup synchronizes a native move.
            syncFileLinkSelection(view, this.type)
            const { key, shiftKey } = event
            if (key === 'Backspace' || key === 'Delete') return deleteLink(view, key === 'Backspace')
            if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing || view.composing) return false
            const { doc, selection } = view.state
            if (!(selection instanceof TextSelection)) return false
            let head: number | undefined
            if (key === 'ArrowLeft' || key === 'ArrowRight') head = fileLinkArrowTarget(view, key === 'ArrowLeft', shiftKey, this.type)
            if (key === 'Home' || key === 'End') head = fileLinkLineBoundary(view, key, this.type)
            if (head === undefined) return false

            // Commit the browser and model positions together so immediate typing
            // uses the new boundary before the asynchronous selectionchange event.
            view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, shiftKey ? selection.anchor : head, head))
              .removeStoredMark(this.type).scrollIntoView())
            if (!shiftKey) placeFileLinkCaret(view)
            return true
          },
          handleDOMEvents: {
            keyup: (view, event) => {
              // A native arrow move from another line can enter an ignored widget
              // without ProseMirror seeing the new selection.
              if (event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End') {
                syncFileLinkSelection(view, this.type)
              }
              return false
            },
            compositionstart: view => {
              if (!view.editable || !view.state.selection.empty) return false
              const slot = nativeCaretSlot(view)
              if (!slot || view.posAtDOM(slot, 0) !== view.state.selection.head) return false
              // Explicit stored marks let ProseMirror start composition outside ignored widget DOM.
              startingComposition = true
              queueMicrotask(() => { startingComposition = false })
              const marks = view.state.storedMarks ?? view.state.selection.$from.marks()
              view.dispatch(view.state.tr.setStoredMarks(marks.filter(mark => mark.type !== this.type)))
              return false
            },
            beforeinput: (view, event) => {
              const input = event as { inputType?: string; data?: string | null; isComposing?: boolean; cancelable?: boolean }
              if (input.inputType === 'insertText' && input.data && input.cancelable
                && !input.isComposing && !view.composing && view.editable && view.state.selection.empty) {
                const slot = nativeCaretSlot(view)
                if (slot && view.posAtDOM(slot, 0) === view.state.selection.head) {
                  // Widget DOM mutations are ignored by ProseMirror, so commit
                  // ordinary text at the model boundary before the browser edits it.
                  event.preventDefault()
                  view.dispatch(view.state.tr.removeStoredMark(this.type).insertText(input.data).scrollIntoView())
                  return true
                }
              }
              if (input.inputType !== 'deleteContentBackward' && input.inputType !== 'deleteContentForward') return false
              if (!deleteLink(view, input.inputType === 'deleteContentBackward')) return false
              event.preventDefault()
              return true
            },
          },
        },
        appendTransaction: (_transactions, oldState, state) => {
          const selection = state.selection
          if (!(selection instanceof TextSelection)) return null
          const ranges = fileLinkRanges(state.doc, this.name)
          const snap = (pos: number, lower: boolean) => {
            const range = ranges.find(({ from, to }) => from < pos && pos < to)
            return range ? (lower ? range.from : range.to) : pos
          }
          // Treat the label as one item, including when navigating with arrow keys
          // or selecting across it. Deleting the whole link remains possible.
          const forward = selection.anchor <= selection.head
          const anchor = snap(selection.anchor, selection.empty ? selection.head < oldState.selection.head : forward)
          const head = selection.empty ? anchor : snap(selection.head, !forward)
          if (anchor === selection.anchor && head === selection.head) return null
          return state.tr.setSelection(TextSelection.create(state.doc, anchor, head)).removeStoredMark(this.type)
        },
      }),
    ]
  },
  renderHTML(props) {
    const href = String(props.HTMLAttributes.href ?? '').trim()
    const fileLink = isFileLinkHref(href)
    // Keep the standard Link renderer's URI validation and anchor semantics.
    return this.parent!({
      ...props,
      HTMLAttributes: {
        ...props.HTMLAttributes,
        'data-file-link': fileLink ? '' : null,
        'data-file-link-kind': fileLinkKind(href, this.options.getFileLinkContext()),
        contenteditable: fileLink ? 'false' : null,
      },
    })
  },
})
