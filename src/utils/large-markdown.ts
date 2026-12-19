import type { ChangeSet } from '@codemirror/state'

export function largeMarkdown(path: string, text: string) {
  return path.endsWith('.md') && text.length >= 1_000_000
}

// Apply disjoint edits in the starting document's coordinates. Keep untouched
// ranges as string slices instead of visiting every CodeMirror line on input.
export function patchSource(source: string, changes: ChangeSet) {
  let result = ''
  let cursor = 0
  changes.iterChanges((from, to, _newFrom, _newTo, inserted) => {
    result += source.slice(cursor, from) + inserted.toString()
    cursor = to
  })
  return result + source.slice(cursor)
}
