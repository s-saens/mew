import test from 'node:test'
import assert from 'node:assert/strict'
import { Window } from 'happy-dom'

const win = new Window({ url: 'http://localhost' })
const w = win as unknown as Record<string, unknown>
for (const k of ['window', 'document', 'DOMParser', 'Node', 'Element', 'HTMLElement', 'Text', 'DocumentFragment', 'getComputedStyle', 'MutationObserver']) {
  if (k in globalThis) continue
  try {
    ;(globalThis as Record<string, unknown>)[k] = w[k]
  } catch {
    Object.defineProperty(globalThis, k, { value: w[k], configurable: true })
  }
}

const { Editor } = await import('@tiptap/core')
const { serverEditorExtensions } = await import('../serverExtensions.ts')
const { LineFocus, lineNumberAttrs } = await import('./lineFocus.ts')
const { clipboardTextSerializer } = await import('../utils/clipboardText.ts')

type Ed = InstanceType<typeof Editor>

function makeEditor(content = '', editable = true): Ed {
  return new Editor({
    element: document.createElement('div'),
    extensions: [...serverEditorExtensions(), LineFocus],
    content,
    editable,
  })
}

const md = (editor: Ed) => (editor.storage as any).markdown.getMarkdown() as string

function typeText(editor: Ed, text: string) {
  for (const ch of text) {
    const { from, to } = editor.state.selection
    const handled = editor.view.someProp('handleTextInput', (fn) => fn(editor.view, from, to, ch))
    if (!handled) {
      editor.view.dispatch(editor.state.tr.insertText(ch, from, to))
    }
  }
}

function pressKey(editor: Ed, key: string) {
  const event = new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  editor.view.dom.dispatchEvent(event as unknown as Event)
}

test('| + Space creates a blockquote and serializes as standard Markdown quote', () => {
  const editor = makeEditor('')
  try {
    editor.commands.setTextSelection(1)
    typeText(editor, '| 인용문')
    assert.equal(editor.state.doc.firstChild?.type.name, 'blockquote')
    assert.equal(md(editor).trim(), '> 인용문')
  } finally {
    editor.destroy()
  }
})

test('> + Space creates an open toggle instead of a blockquote and preserves trailing text', () => {
  const editor = makeEditor('기존 제목')
  try {
    editor.commands.setTextSelection(1)
    typeText(editor, '> ')
    const first = editor.state.doc.firstChild!
    assert.equal(first.type.name, 'toggle')
    assert.equal(first.attrs.open, true)
    assert.equal(first.firstChild?.type.name, 'toggleSummary')
    assert.equal(first.firstChild?.textContent, '기존 제목')
    assert.equal(first.child(1).type.name, 'toggleContent')
    assert.equal(md(editor).trim(), '<details open>\n<summary>기존 제목</summary>\n\n</details>')
  } finally {
    editor.destroy()
  }
})

test('toggle Enter, Backspace, collapse button, and arrow navigation work end-to-end', () => {
  const editor = makeEditor('')
  try {
    editor.commands.setTextSelection(1)
    typeText(editor, '> 토글 제목')
    pressKey(editor, 'Enter')
    typeText(editor, '하위 줄 1')
    pressKey(editor, 'Enter')
    typeText(editor, '하위 줄 2')
    pressKey(editor, 'Enter')
    // Empty trailing paragraph inside toggleContent -> Enter exits toggle.
    pressKey(editor, 'Enter')
    typeText(editor, '바깥 줄')

    assert.equal(editor.state.doc.childCount, 2)
    assert.equal(editor.state.doc.child(0).type.name, 'toggle')
    assert.equal(editor.state.doc.child(0).child(1).childCount, 2)
    assert.equal(editor.state.doc.child(1).type.name, 'paragraph')
    assert.equal(editor.state.doc.child(1).textContent, '바깥 줄')

    // Put caret inside toggleContent, then click toggle button to collapse.
    const toggleNode = editor.state.doc.child(0)
    const contentPos = 1 + toggleNode.firstChild!.nodeSize + 2
    editor.commands.setTextSelection(contentPos)
    const button = editor.view.dom.querySelector('.mew-toggle-button') as HTMLButtonElement
    assert.ok(button)
    assert.equal(button.getAttribute('aria-expanded'), 'true')
    button.click()

    assert.equal(editor.state.doc.child(0).attrs.open, false)
    assert.equal(button.getAttribute('aria-expanded'), 'false')
    // Caret moved out of hidden toggleContent into toggleSummary.
    assert.equal(editor.state.selection.$from.parent.type.name, 'toggleSummary')

    // ArrowDown from closed toggleSummary skips hidden content to '바깥 줄'.
    pressKey(editor, 'ArrowDown')
    assert.equal(editor.state.selection.$from.parent.textContent, '바깥 줄')

    // ArrowUp from '바깥 줄' skips hidden content back to toggleSummary.
    pressKey(editor, 'ArrowUp')
    assert.equal(editor.state.selection.$from.parent.type.name, 'toggleSummary')

    // Enter on closed toggleSummary inserts a paragraph after the toggle.
    const summaryEnd = 1 + editor.state.doc.child(0).firstChild!.nodeSize - 1
    editor.commands.setTextSelection(summaryEnd)
    pressKey(editor, 'Enter')
    assert.equal(editor.state.doc.childCount, 3)
    assert.equal(editor.state.doc.child(1).textContent, '')
    assert.equal(editor.state.doc.child(2).textContent, '바깥 줄')

    // Backspace at start of toggleSummary unwraps toggle and keeps children.
    editor.commands.setTextSelection(2)
    pressKey(editor, 'Backspace')
    assert.equal(editor.state.doc.child(0).type.name, 'paragraph')
    assert.equal(editor.state.doc.child(0).textContent, '토글 제목')
    assert.equal(editor.state.doc.child(1).textContent, '하위 줄 1')
    assert.equal(editor.state.doc.child(2).textContent, '하위 줄 2')
  } finally {
    editor.destroy()
  }
})

test('read-only toggle button collapses and expands locally without mutating doc', () => {
  const editor = makeEditor('<details open>\n<summary>읽기 전용</summary>\n\n본문\n\n</details>', false)
  try {
    const wrapper = editor.view.dom.querySelector('.mew-toggle') as HTMLElement
    const button = editor.view.dom.querySelector('.mew-toggle-button') as HTMLButtonElement
    assert.equal(wrapper.dataset.open, 'true')
    button.click()
    assert.equal(wrapper.dataset.open, 'false')
    assert.equal(button.getAttribute('aria-expanded'), 'false')
    assert.equal(editor.state.doc.firstChild?.attrs.open, true)
    button.click()
    assert.equal(wrapper.dataset.open, 'true')
  } finally {
    editor.destroy()
  }
})

test('details Markdown round-trip preserves open state, inline summary formatting, lists, and nested toggles', () => {
  const source = [
    '<details open>',
    '<summary>바깥 **토글**</summary>',
    '',
    '하위 문단',
    '',
    '- 항목 1',
    '- 항목 2',
    '',
    '<details>',
    '<summary>안쪽 토글</summary>',
    '',
    '중첩 본문',
    '',
    '</details>',
    '',
    '</details>',
  ].join('\n')

  const editor = makeEditor(source)
  try {
    const outer = editor.state.doc.firstChild!
    assert.equal(outer.type.name, 'toggle')
    assert.equal(outer.attrs.open, true)
    const saved1 = md(editor).trim()
    assert.equal(saved1, source)

    editor.commands.setContent(saved1)
    assert.equal(md(editor).trim(), source)
  } finally {
    editor.destroy()
  }
})

test('line numbers stay aligned across toggle blocks, nested lists, and following paragraphs', () => {
  const source = [
    '첫 줄',
    '',
    '<details open>',
    '<summary>토글</summary>',
    '',
    '내용',
    '',
    '- 항목',
    '',
    '</details>',
    '',
    '마지막 줄',
  ].join('\n')

  const editor = makeEditor(source)
  try {
    const attrs = lineNumberAttrs(editor.state.doc, undefined, 0, source)
    const mapped = attrs.map((a) => ({
      type: editor.state.doc.nodeAt(a.pos)?.type.name,
      line: a.lineNumbers,
    }))
    assert.deepEqual(mapped, [
      { type: 'paragraph', line: '1' },
      { type: 'toggle', line: '3' },
      { type: 'listItem', line: '8' },
      { type: 'paragraph', line: '12' },
    ])
  } finally {
    editor.destroy()
  }
})

test('clipboardTextSerializer copies toggle summary and body cleanly without HTML tags', () => {
  const editor = makeEditor('<details open>\n<summary>요약</summary>\n\n내용 1\n\n내용 2\n\n</details>')
  try {
    editor.commands.selectAll()
    const text = clipboardTextSerializer(editor.state.selection.content(), editor.view)
    assert.equal(text, '요약\n내용 1\n\n내용 2')
  } finally {
    editor.destroy()
  }
})
