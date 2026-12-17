import { wrappingInputRule } from '@tiptap/core'
import Blockquote from '@tiptap/extension-blockquote'

// Hotview maps `| ` to blockquote so `> ` can create collapsible toggle blocks.
// Markdown parsing and serialization remain standard `> ` blockquotes.
export const EditorBlockquote = Blockquote.extend({
  addInputRules() {
    return [
      wrappingInputRule({
        find: /^\s*\|\s$/,
        type: this.type,
      }),
    ]
  },
})
