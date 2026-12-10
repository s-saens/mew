import { getRenderedAttributes } from '@tiptap/core'
import { TaskItem } from '@tiptap/extension-list'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'

// Upstream @tiptap/extension-list's TaskItem NodeView renders a visually-hidden <span> inside
// <label contenteditable="false"> before contentDOM and rewrites its textContent on every update.
// During Korean/CJK IME composition cancellation in Chromium under React, ProseMirror's DOMObserver
// flushes between beforeinput and input, shrinking/growing that preceding text node while Blink's
// InputMethodController still holds its pre-edit PlainTextRange offset — shifting the caret out of
// the task item onto the next line. Keeping the accessible name solely on <input aria-label> avoids
// mutating any text node preceding contentDOM while preserving screen-reader accessibility.
export const EditorTaskItem = TaskItem.extend({
  addNodeView() {
    return ({ node, HTMLAttributes, getPos, editor }) => {
      const listItem = document.createElement('li')
      const checkboxWrapper = document.createElement('label')
      const checkbox = document.createElement('input')
      const content = document.createElement('div')
      let currentNode: ProseMirrorNode = node

      const checkboxLabel = (targetNode: ProseMirrorNode) =>
        this.options.a11y?.checkboxLabel?.(targetNode, Boolean(targetNode.attrs.checked))
        || `Task item checkbox for ${targetNode.textContent || 'empty task item'}`

      const updateA11y = (targetNode: ProseMirrorNode) => {
        const label = checkboxLabel(targetNode)
        if (checkbox.getAttribute('aria-label') !== label) {
          checkbox.setAttribute('aria-label', label)
        }
      }

      const setAttributeIfChanged = (key: string, value: unknown) => {
        const next = String(value)
        if (listItem.getAttribute(key) !== next) {
          listItem.setAttribute(key, next)
        }
      }

      updateA11y(node)

      checkboxWrapper.contentEditable = 'false'
      checkbox.type = 'checkbox'
      checkbox.addEventListener('mousedown', event => event.preventDefault())
      checkbox.addEventListener('change', event => {
        if (!editor.isEditable && !this.options.onReadOnlyChecked) {
          checkbox.checked = !checkbox.checked
          return
        }

        const { checked } = event.target as HTMLInputElement

        if (editor.isEditable && typeof getPos === 'function') {
          editor
            .chain()
            .focus(undefined, { scrollIntoView: false })
            .command(({ tr }) => {
              const position = getPos()
              if (typeof position !== 'number') return false
              const nodeAtPos = tr.doc.nodeAt(position)
              tr.setNodeMarkup(position, undefined, {
                ...nodeAtPos?.attrs,
                checked,
              })
              return true
            })
            .run()
        }

        if (!editor.isEditable && this.options.onReadOnlyChecked) {
          if (!this.options.onReadOnlyChecked(currentNode, checked)) {
            checkbox.checked = !checkbox.checked
          }
        }
      })

      for (const [key, value] of Object.entries(this.options.HTMLAttributes)) {
        setAttributeIfChanged(key, value)
      }

      listItem.dataset.checked = String(node.attrs.checked)
      checkbox.checked = Boolean(node.attrs.checked)

      checkboxWrapper.append(checkbox)
      listItem.append(checkboxWrapper, content)

      for (const [key, value] of Object.entries(HTMLAttributes)) {
        setAttributeIfChanged(key, value)
      }

      let prevRenderedAttributeKeys = new Set(Object.keys(HTMLAttributes))

      return {
        dom: listItem,
        contentDOM: content,
        ignoreMutation: mutation => mutation.type !== 'selection' && checkboxWrapper.contains(mutation.target),
        update: updatedNode => {
          if (updatedNode.type !== this.type) {
            return false
          }

          currentNode = updatedNode
          const checked = Boolean(updatedNode.attrs.checked)
          const checkedAttr = String(updatedNode.attrs.checked)
          if (listItem.dataset.checked !== checkedAttr) {
            listItem.dataset.checked = checkedAttr
          }
          if (checkbox.checked !== checked) {
            checkbox.checked = checked
          }
          updateA11y(updatedNode)

          const newHTMLAttributes = getRenderedAttributes(updatedNode, editor.extensionManager.attributes)
          const newKeys = new Set(Object.keys(newHTMLAttributes))
          const staticAttrs = this.options.HTMLAttributes

          for (const key of prevRenderedAttributeKeys) {
            if (!newKeys.has(key)) {
              if (key in staticAttrs) {
                setAttributeIfChanged(key, staticAttrs[key])
              } else {
                listItem.removeAttribute(key)
              }
            }
          }

          for (const [key, value] of Object.entries(newHTMLAttributes)) {
            if (value === null || value === undefined) {
              if (key in staticAttrs) {
                setAttributeIfChanged(key, staticAttrs[key])
              } else {
                listItem.removeAttribute(key)
              }
            } else {
              setAttributeIfChanged(key, value)
            }
          }

          prevRenderedAttributeKeys = newKeys
          return true
        },
      }
    }
  },
})
