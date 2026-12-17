import { InputRule, Node, mergeAttributes } from '@tiptap/core'
import { Fragment, type Node as PMNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import MarkdownIt from 'markdown-it'

const summaryMarkdown = new MarkdownIt({ html: true, linkify: false, typographer: false })
const TOGGLE_INPUT_RE = /^\s*>\s$/

// The server headless editor (serverExtensions.ts) compiles this file without the DOM lib, where these resolve to any.
type DomElement = EditorView['dom']
type DomNode = DomElement['childNodes'][number]
type DomEvent = { preventDefault(): void; stopPropagation(): void }

export interface ToggleOptions {
  HTMLAttributes: Record<string, unknown>
  a11y: {
    collapseLabel: () => string
    expandLabel: () => string
  }
}

function isEmptyParagraph(node: PMNode | null | undefined): boolean {
  if (!node || node.type.name !== 'paragraph') return false
  return node.content.size === 0 || (node.childCount === 1 && node.firstChild?.type.name === 'hardBreak')
}

function isSingleEmptyParagraph(contentNode: PMNode): boolean {
  return contentNode.childCount === 1 && isEmptyParagraph(contentNode.firstChild)
}

function normalizeDetailsDom(root: DomElement): void {
  const detailsList = Array.from<DomElement>(root.querySelectorAll('details')).reverse()
  const doc = root.ownerDocument
  for (const details of detailsList) {
    const children = Array.from<DomNode>(details.childNodes)
    let summary = children.find(
      (child): child is DomElement => child.nodeType === 1 && (child as DomElement).tagName === 'SUMMARY',
    )
    if (!summary) {
      summary = doc.createElement('summary')
      details.insertBefore(summary, details.firstChild)
    } else if (!summary.hasAttribute('data-mew-toggle-parsed')) {
      const rendered = summaryMarkdown.renderInline(summary.innerHTML)
      if (rendered !== summary.innerHTML) summary.innerHTML = rendered
      summary.setAttribute('data-mew-toggle-parsed', '1')
    }

    const existingContent = Array.from<DomElement['children'][number]>(details.children).find(
      (child) => child.tagName === 'DIV' && child.getAttribute('data-type') === 'toggle-content',
    )
    if (existingContent) continue

    const contentWrapper = doc.createElement('div')
    contentWrapper.setAttribute('data-type', 'toggle-content')
    for (const child of Array.from<DomNode>(details.childNodes)) {
      if (child === summary) continue
      if (child.nodeType === 3 && !(child.textContent ?? '').trim()) {
        child.remove()
        continue
      }
      contentWrapper.appendChild(child)
    }
    if (!contentWrapper.childNodes.length) {
      contentWrapper.appendChild(doc.createElement('p'))
    }
    details.appendChild(contentWrapper)
  }
}

export const ToggleSummary = Node.create({
  name: 'toggleSummary',
  content: 'inline*',
  defining: true,
  isolating: true,

  parseHTML() {
    return [{ tag: 'summary' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['summary', mergeAttributes(HTMLAttributes, { class: 'mew-toggle-summary' }), 0]
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: PMNode) {
          state.renderInline(node)
        },
        parse: {},
      },
    }
  },
})

export const ToggleContent = Node.create({
  name: 'toggleContent',
  content: 'block+',
  defining: true,
  isolating: true,

  parseHTML() {
    return [{ tag: 'div[data-type="toggle-content"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'toggle-content', class: 'mew-toggle-content' }), 0]
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: PMNode) {
          state.renderContent(node)
        },
        parse: {},
      },
    }
  },
})

export const Toggle = Node.create<ToggleOptions>({
  name: 'toggle',
  group: 'block',
  content: 'toggleSummary toggleContent',
  defining: true,

  addOptions() {
    return {
      HTMLAttributes: {},
      a11y: {
        collapseLabel: () => 'Collapse toggle',
        expandLabel: () => 'Expand toggle',
      },
    }
  },

  addAttributes() {
    return {
      open: {
        default: true,
        parseHTML: (element: DomElement) => element.hasAttribute('open'),
        renderHTML: (attrs: Record<string, unknown>) => (attrs.open ? { open: '' } : {}),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'details' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['details', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { 'data-type': 'toggle' }), 0]
  },

  addNodeView() {
    const { a11y } = this.options
    return ({ node, getPos, editor }) => {
      const { document } = globalThis as unknown as { document: DomElement['ownerDocument'] }
      const dom = document.createElement('div')
      dom.className = 'mew-toggle'
      dom.dataset.type = 'toggle'

      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'mew-toggle-button'
      button.contentEditable = 'false'
      button.innerHTML = '<svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><path d="M4.2 2.4 8.6 6 4.2 9.6V2.4Z"/></svg>'

      const body = document.createElement('div')
      body.className = 'mew-toggle-body'

      let currentNode: PMNode = node
      let localOpen = Boolean(node.attrs.open)

      const syncOpen = (open: boolean) => {
        const next = String(open)
        if (dom.dataset.open !== next) dom.dataset.open = next
        if (button.getAttribute('aria-expanded') !== next) button.setAttribute('aria-expanded', next)
        const label = open ? a11y.collapseLabel() : a11y.expandLabel()
        if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label)
      }

      syncOpen(localOpen)

      button.addEventListener('mousedown', (event: DomEvent) => event.preventDefault())
      button.addEventListener('click', (event: DomEvent) => {
        event.preventDefault()
        event.stopPropagation()

        if (!editor.isEditable) {
          localOpen = !localOpen
          syncOpen(localOpen)
          return
        }

        if (typeof getPos !== 'function') return
        const pos = getPos()
        if (typeof pos !== 'number') return

        const { state, view } = editor
        const nodeAtPos = state.doc.nodeAt(pos)
        if (!nodeAtPos || nodeAtPos.type !== this.type) return
        const nextOpen = !nodeAtPos.attrs.open
        const tr = state.tr.setNodeMarkup(pos, undefined, { ...nodeAtPos.attrs, open: nextOpen })
        if (!nextOpen) {
          const summary = nodeAtPos.firstChild
          if (summary) {
            const contentStart = pos + 1 + summary.nodeSize
            const toggleEnd = pos + nodeAtPos.nodeSize - 1
            if (tr.selection.from >= contentStart && tr.selection.from <= toggleEnd) {
              const summaryEnd = pos + 1 + summary.nodeSize - 1
              tr.setSelection(TextSelection.create(tr.doc, summaryEnd))
            }
          }
        }
        view.dispatch(tr)
      })

      dom.append(button, body)

      return {
        dom,
        contentDOM: body,
        ignoreMutation: (mutation) => mutation.type !== 'selection' && button.contains(mutation.target),
        update: (updatedNode) => {
          if (updatedNode.type !== this.type) return false
          const nextOpen = Boolean(updatedNode.attrs.open)
          if (editor.isEditable || nextOpen !== Boolean(currentNode.attrs.open)) {
            localOpen = nextOpen
            syncOpen(localOpen)
          }
          currentNode = updatedNode
          return true
        },
      }
    }
  },

  addInputRules() {
    const toggleType = this.type
    return [
      new InputRule({
        find: TOGGLE_INPUT_RE,
        handler: ({ state, range }) => {
          const { $from } = state.selection
          if ($from.parent.type.name !== 'paragraph') return null
          const parentDepth = $from.depth - 1
          const parent = $from.node(parentDepth)
          const index = $from.index(parentDepth)
          if (!parent.canReplaceWith(index, index + 1, toggleType)) return null

          const summaryType = state.schema.nodes.toggleSummary
          const contentType = state.schema.nodes.toggleContent
          const paragraphType = state.schema.nodes.paragraph
          if (!summaryType || !contentType || !paragraphType) return null

          const paraStart = $from.before()
          const paraEnd = $from.after()
          const offsetAfterMarker = range.to - $from.start()
          const remaining = $from.parent.content.cut(offsetAfterMarker)

          const summary = summaryType.create(null, remaining)
          const content = contentType.create(null, paragraphType.create())
          const toggleNode = toggleType.create({ open: true }, [summary, content])

          const tr = state.tr
          tr.replaceWith(paraStart, paraEnd, toggleNode)
          tr.setSelection(TextSelection.create(tr.doc, paraStart + 2))
          tr.scrollIntoView()
        },
      }),
    ]
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { state, view } = this.editor
        const { $from, $to, empty } = state.selection
        const paragraphType = state.schema.nodes.paragraph
        if (!paragraphType) return false

        // 1) Inside toggleSummary: move/split into toggleContent if open, or insert paragraph after toggle if closed.
        if ($from.parent.type.name === 'toggleSummary' && $to.parent === $from.parent && $from.depth >= 2) {
          const toggleDepth = $from.depth - 1
          const toggleNode = $from.node(toggleDepth)
          if (toggleNode.type !== this.type) return false
          const togglePos = $from.before(toggleDepth)
          const summary = toggleNode.firstChild!
          const afterContent = summary.content.cut($to.parentOffset)
          const tr = state.tr

          if (toggleNode.attrs.open) {
            if (!empty || afterContent.size > 0) {
              tr.delete($from.pos, $from.end())
            }
            const mappedToggle = tr.doc.nodeAt(togglePos)!
            const mappedSummary = mappedToggle.firstChild!
            const mappedContent = mappedToggle.child(1)
            const contentStart = togglePos + 1 + mappedSummary.nodeSize + 1
            if (afterContent.size > 0) {
              const nextPara = paragraphType.create(null, afterContent)
              if (isSingleEmptyParagraph(mappedContent)) {
                tr.replaceWith(contentStart, contentStart + mappedContent.firstChild!.nodeSize, nextPara)
              } else {
                tr.insert(contentStart, nextPara)
              }
              tr.setSelection(TextSelection.create(tr.doc, contentStart + 1))
            } else {
              tr.setSelection(TextSelection.near(tr.doc.resolve(contentStart), 1))
            }
          } else {
            if (!empty || afterContent.size > 0) {
              tr.delete($from.pos, $from.end())
            }
            const mappedToggle = tr.doc.nodeAt(togglePos)!
            const insertPos = togglePos + mappedToggle.nodeSize
            tr.insert(insertPos, paragraphType.create(null, afterContent))
            tr.setSelection(TextSelection.create(tr.doc, insertPos + 1))
          }

          view.dispatch(tr.scrollIntoView())
          return true
        }

        // 2) On an empty trailing paragraph inside toggleContent: exit toggle into a paragraph after it.
        if (
          empty
          && $from.parent.type.name === 'paragraph'
          && $from.parent.content.size === 0
          && $from.depth >= 2
          && $from.node($from.depth - 1).type.name === 'toggleContent'
        ) {
          const contentDepth = $from.depth - 1
          const contentNode = $from.node(contentDepth)
          if ($from.index(contentDepth) !== contentNode.childCount - 1) return false

          const toggleDepth = contentDepth - 1
          const toggleNode = $from.node(toggleDepth)
          if (toggleNode.type !== this.type) return false
          const togglePos = $from.before(toggleDepth)

          const tr = state.tr
          if (contentNode.childCount > 1) {
            tr.delete($from.before(), $from.after())
          }
          const insertPos = tr.mapping.map(togglePos + toggleNode.nodeSize)
          const nextSibling = tr.doc.nodeAt(insertPos)
          if (nextSibling && isEmptyParagraph(nextSibling)) {
            tr.setSelection(TextSelection.create(tr.doc, insertPos + 1))
          } else {
            tr.insert(insertPos, paragraphType.create())
            tr.setSelection(TextSelection.create(tr.doc, insertPos + 1))
          }
          view.dispatch(tr.scrollIntoView())
          return true
        }

        return false
      },

      Backspace: () => {
        const { state, view } = this.editor
        const { $from, empty } = state.selection
        if (!empty || $from.parentOffset !== 0) return false
        const paragraphType = state.schema.nodes.paragraph
        if (!paragraphType) return false

        // 1) Start of toggleSummary: unwrap toggle into regular blocks.
        if ($from.parent.type.name === 'toggleSummary' && $from.depth >= 2) {
          const toggleDepth = $from.depth - 1
          const toggleNode = $from.node(toggleDepth)
          if (toggleNode.type !== this.type) return false
          const togglePos = $from.before(toggleDepth)
          const summary = toggleNode.firstChild!
          const content = toggleNode.child(1)

          const blocks: PMNode[] = [paragraphType.create(null, summary.content)]
          if (!isSingleEmptyParagraph(content)) {
            content.forEach((child) => blocks.push(child))
          }

          const tr = state.tr.replaceWith(togglePos, togglePos + toggleNode.nodeSize, Fragment.fromArray(blocks))
          tr.setSelection(TextSelection.create(tr.doc, togglePos + 1))
          view.dispatch(tr.scrollIntoView())
          return true
        }

        // 2) Start of first paragraph in toggleContent: merge into end of toggleSummary.
        if (
          $from.parent.type.name === 'paragraph'
          && $from.depth >= 2
          && $from.node($from.depth - 1).type.name === 'toggleContent'
          && $from.index($from.depth - 1) === 0
        ) {
          const contentDepth = $from.depth - 1
          const contentNode = $from.node(contentDepth)
          const toggleDepth = contentDepth - 1
          const toggleNode = $from.node(toggleDepth)
          if (toggleNode.type !== this.type) return false
          const togglePos = $from.before(toggleDepth)
          const summary = toggleNode.firstChild!
          const summaryEnd = togglePos + 1 + summary.nodeSize - 1
          const para = $from.parent
          const tr = state.tr

          if (para.content.size === 0) {
            if (contentNode.childCount > 1) {
              tr.delete($from.before(), $from.after())
            }
            tr.setSelection(TextSelection.create(tr.doc, summaryEnd))
          } else {
            const paraContent = para.content
            if (contentNode.childCount > 1) {
              tr.delete($from.before(), $from.after())
            } else {
              tr.delete($from.start(), $from.end())
            }
            tr.insert(summaryEnd, paraContent)
            tr.setSelection(TextSelection.create(tr.doc, summaryEnd))
          }

          view.dispatch(tr.scrollIntoView())
          return true
        }

        return false
      },

      ArrowDown: () => {
        const { state, view } = this.editor
        const { $from, empty } = state.selection
        if (!empty || $from.parent.type.name !== 'toggleSummary' || $from.depth < 2) return false
        const toggleDepth = $from.depth - 1
        const toggleNode = $from.node(toggleDepth)
        if (toggleNode.type !== this.type || toggleNode.attrs.open) return false
        const after = $from.after(toggleDepth)
        if (after >= state.doc.content.size) return true
        view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(after), 1)).scrollIntoView())
        return true
      },

      ArrowRight: () => {
        const { state, view } = this.editor
        const { $from, empty } = state.selection
        if (!empty || $from.parent.type.name !== 'toggleSummary' || $from.depth < 2) return false
        if ($from.parentOffset !== $from.parent.content.size) return false
        const toggleDepth = $from.depth - 1
        const toggleNode = $from.node(toggleDepth)
        if (toggleNode.type !== this.type || toggleNode.attrs.open) return false
        const after = $from.after(toggleDepth)
        if (after >= state.doc.content.size) return true
        view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(after), 1)).scrollIntoView())
        return true
      },

      ArrowUp: () => {
        const { state, view } = this.editor
        const { $from, empty } = state.selection
        if (!empty || $from.depth < 1) return false
        for (let d = $from.depth; d >= 1; d--) {
          const index = $from.index(d - 1)
          if (index === 0) continue
          const prev = $from.node(d - 1).child(index - 1)
          if (prev.type === this.type && !prev.attrs.open) {
            // Only intercept when cursor is on the first child of the block right after the closed toggle.
            if (d === $from.depth || $from.start() === $from.before(d) + ($from.depth - d) + 1) {
              const toggleStart = $from.before(d) - prev.nodeSize
              const summaryEnd = toggleStart + 1 + prev.firstChild!.nodeSize - 1
              view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, summaryEnd)).scrollIntoView())
              return true
            }
          }
          break
        }
        return false
      },

      ArrowLeft: () => {
        const { state, view } = this.editor
        const { $from, empty } = state.selection
        if (!empty || $from.parentOffset !== 0 || $from.depth < 1) return false
        for (let d = $from.depth; d >= 1; d--) {
          const index = $from.index(d - 1)
          if (index === 0) continue
          const prev = $from.node(d - 1).child(index - 1)
          if (prev.type === this.type && !prev.attrs.open) {
            const toggleStart = $from.before(d) - prev.nodeSize
            const summaryEnd = toggleStart + 1 + prev.firstChild!.nodeSize - 1
            view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, summaryEnd)).scrollIntoView())
            return true
          }
          break
        }
        return false
      },
    }
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: PMNode) {
          const summary = node.firstChild
          const content = node.childCount > 1 ? node.child(1) : null
          const openAttr = node.attrs.open ? ' open' : ''
          state.write(`<details${openAttr}>`)
          state.ensureNewLine()
          state.write('<summary>')
          if (summary) state.renderInline(summary)
          state.write('</summary>\n\n')
          if (content && !isSingleEmptyParagraph(content)) {
            state.renderContent(content)
          }
          state.write('</details>')
          state.closeBlock(node)
        },
        parse: {
          updateDOM(element: DomElement) {
            normalizeDetailsDom(element)
          },
        },
      },
    }
  },
})
