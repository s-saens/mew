import test from 'node:test'
import assert from 'node:assert/strict'
import { Window } from 'happy-dom'

const win = new Window({ url: 'http://localhost' })
const w = win as unknown as Record<string, unknown>
for (const k of ['window', 'document', 'DOMParser', 'Node', 'Element', 'HTMLElement', 'Text', 'DocumentFragment', 'getComputedStyle', 'MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  if (k in globalThis) continue
  try {
    ;(globalThis as Record<string, unknown>)[k] = w[k]
  } catch {
    Object.defineProperty(globalThis, k, { value: w[k], configurable: true })
  }
}

const { Editor } = await import('@tiptap/core')
const { serverEditorExtensions } = await import('../serverExtensions.ts')
const { insertUploadedFiles, markdownForAsset } = await import('./uploadInsertion.ts')

function md(editor: InstanceType<typeof Editor>): string {
  return (editor.storage as { markdown?: { getMarkdown: () => string } }).markdown?.getMarkdown() ?? ''
}

function makeFile(name: string, mimetype: string, body = 'data'): File {
  return new File([body], name, { type: mimetype })
}

test('uploads multiple selected files sequentially in order and spaces adjacent inline links', async () => {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: serverEditorExtensions(),
    content: 'Alpha.',
  })
  const events: string[] = []
  let inFlight = 0
  let maxInFlight = 0

  try {
    const files = [
      makeFile('first.txt', 'text/plain'),
      makeFile('second.txt', 'text/plain'),
      makeFile('photo.png', 'image/png'),
      makeFile('voice.mp3', 'audio/mpeg'),
      makeFile('clip.mp4', 'video/mp4'),
      makeFile('third.pdf', 'application/pdf'),
      makeFile('fourth.csv', 'text/csv'),
    ]
    await insertUploadedFiles({
      editor,
      files,
      pos: 7,
      focus: false,
      selectUploads: async (batch) => batch,
      upload: async (file) => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        events.push(`start:${file.name}`)
        await Promise.resolve()
        events.push(`end:${file.name}`)
        inFlight -= 1
        return { url: `../assets/${file.name}`, name: file.name, mimetype: file.type }
      },
      isActive: () => true,
      onError: (err) => {
        throw err
      },
    })

    assert.equal(maxInFlight, 1, 'uploads run sequentially to avoid server filename collisions')
    assert.deepEqual(events, [
      'start:first.txt', 'end:first.txt',
      'start:second.txt', 'end:second.txt',
      'start:photo.png', 'end:photo.png',
      'start:voice.mp3', 'end:voice.mp3',
      'start:clip.mp4', 'end:clip.mp4',
      'start:third.pdf', 'end:third.pdf',
      'start:fourth.csv', 'end:fourth.csv',
    ])
    assert.equal(
      md(editor),
      [
        'Alpha.[first.txt](../assets/first.txt) [second.txt](../assets/second.txt)',
        '',
        '![photo](../assets/photo.png)',
        '',
        '<audio src="../assets/voice.mp3" controls></audio>',
        '',
        '<video src="../assets/clip.mp4" controls></video>',
        '',
        '[third.pdf](../assets/third.pdf) [fourth.csv](../assets/fourth.csv)',
        '',
      ].join('\n'),
    )
  } finally {
    editor.destroy()
  }
})

test('focus=false never invokes editor focus while focus=true focuses on insertion', async () => {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: serverEditorExtensions(),
    content: 'Hello',
  })
  let focusCalls = 0
  const origViewFocus = editor.view.focus.bind(editor.view)
  editor.view.focus = () => {
    focusCalls += 1
    origViewFocus()
  }
  const origRaf = globalThis.requestAnimationFrame
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    cb(0)
    return 0
  }) as typeof requestAnimationFrame

  try {
    await insertUploadedFiles({
      editor,
      files: [makeFile('a.txt', 'text/plain'), makeFile('b.txt', 'text/plain')],
      pos: 6,
      focus: false,
      selectUploads: async (batch) => batch,
      upload: async (file) => ({ url: `../assets/${file.name}`, name: file.name, mimetype: file.type }),
      isActive: () => true,
      onError: (err) => { throw err },
    })
    assert.equal(focusCalls, 0)

    await insertUploadedFiles({
      editor,
      files: [makeFile('c.png', 'image/png')],
      pos: editor.state.doc.content.size - 1,
      focus: true,
      selectUploads: async (batch) => batch,
      upload: async (file) => ({ url: `../assets/${file.name}`, name: file.name, mimetype: file.type }),
      isActive: () => true,
      onError: (err) => { throw err },
    })
    assert.equal(focusCalls, 1)
  } finally {
    globalThis.requestAnimationFrame = origRaf
    editor.destroy()
  }
})

test('pasting multiple images without pos replaces initial selection without overwriting earlier inserted images', async () => {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: serverEditorExtensions(),
    content: '',
  })
  try {
    await insertUploadedFiles({
      editor,
      files: [makeFile('one.png', 'image/png'), makeFile('two.png', 'image/png')],
      selectUploads: async (batch) => batch,
      upload: async (file) => ({ url: `../assets/${file.name}`, name: file.name, mimetype: file.type }),
      isActive: () => true,
      onError: (err) => { throw err },
    })
    assert.equal(md(editor), '![one](../assets/one.png)\n\n![two](../assets/two.png)\n')
  } finally {
    editor.destroy()
  }
})

test('tracks insertion position across concurrent document edits while uploads are pending', async () => {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: serverEditorExtensions(),
    content: 'Start end',
  })
  try {
    let step = 0
    await insertUploadedFiles({
      editor,
      files: [makeFile('a.txt', 'text/plain'), makeFile('b.txt', 'text/plain')],
      pos: 7, // right before "end"
      focus: false,
      selectUploads: async (batch) => batch,
      upload: async (file) => {
        step += 1
        if (step === 1) {
          editor.commands.insertContentAt(1, 'PREFIX ')
        } else if (step === 2) {
          editor.commands.insertContentAt(1, 'MORE ')
        }
        return { url: `../assets/${file.name}`, name: file.name, mimetype: file.type }
      },
      isActive: () => true,
      onError: (err) => { throw err },
    })
    assert.equal(md(editor), 'MORE PREFIX Start [a.txt](../assets/a.txt) [b.txt](../assets/b.txt)end\n')
  } finally {
    editor.destroy()
  }
})

test('skips files declined during confirmation and preserves prior insertions on later upload failure', async () => {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: serverEditorExtensions(),
    content: 'Body',
  })
  const errors: unknown[] = []
  try {
    await insertUploadedFiles({
      editor,
      files: [
        makeFile('kept.txt', 'text/plain'),
        makeFile('declined.zip', 'application/zip'),
        makeFile('fails.txt', 'text/plain'),
        makeFile('unreached.txt', 'text/plain'),
      ],
      pos: 5,
      focus: false,
      selectUploads: async (batch) => batch.filter((f) => f.name !== 'declined.zip'),
      upload: async (file) => {
        if (file.name === 'fails.txt') throw new Error('upload boom')
        return { url: `../assets/${file.name}`, name: file.name, mimetype: file.type }
      },
      isActive: () => true,
      onError: (err) => errors.push(err),
    })

    assert.equal(errors.length, 1)
    assert.match((errors[0] as Error).message, /upload boom/)
    assert.equal(md(editor), 'Body[kept.txt](../assets/kept.txt)\n')
  } finally {
    editor.destroy()
  }
})

test('aborts cleanly if document becomes inactive mid-batch without inserting stale assets or errors', async () => {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: serverEditorExtensions(),
    content: 'Initial',
  })
  let active = true
  const errors: unknown[] = []
  let cleared = 0
  try {
    await insertUploadedFiles({
      editor,
      files: [makeFile('first.txt', 'text/plain'), makeFile('second.txt', 'text/plain')],
      pos: 8,
      focus: false,
      selectUploads: async (batch) => batch,
      upload: async (file) => {
        if (file.name === 'second.txt') {
          active = false
          throw new Error('stale network error')
        }
        return { url: `../assets/${file.name}`, name: file.name, mimetype: file.type }
      },
      isActive: () => active,
      onClearError: () => { cleared += 1 },
      onError: (err) => errors.push(err),
    })

    assert.equal(cleared, 1)
    assert.deepEqual(errors, [])
    assert.equal(md(editor), 'Initial[first.txt](../assets/first.txt)\n')
    assert.equal(markdownForAsset('../assets/img.webp', 'img.webp', 'image/webp'), '![img](../assets/img.webp)')
  } finally {
    editor.destroy()
  }
})
