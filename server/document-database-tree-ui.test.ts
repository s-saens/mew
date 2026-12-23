import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { build } from 'rolldown'
import { connectTestBrowser } from './test-browser.ts'

test('document browser nests owned DB row pages under a virtual DB node and shows empty/non-page DBs', { timeout: 45_000 }, async t => {
  const root = path.resolve(import.meta.dirname, '..')
  const source = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { FileTree } from '${root}/src/components/FileTree.tsx';
import { I18nProvider } from '${root}/src/i18n.tsx';

const noop = () => {};
const tree = [
  {
    name: 'Diary',
    path: 'Diary',
    type: 'dir',
    databases: [
      { id: 'db-diary', title: 'Diary DB', kind: 'managed' },
      { id: 'db-empty', title: 'Empty Notes DB', kind: 'managed' },
    ],
    children: [
      { name: '_Diary.md', path: 'Diary/_Diary.md', type: 'file', databases: [{ id: 'db-diary', title: 'Diary DB', kind: 'managed' }, { id: 'db-empty', title: 'Empty Notes DB', kind: 'managed' }] },
      { name: 'MY LIFE.md', path: 'Diary/MY LIFE.md', type: 'file', rowPage: { path: 'Diary/MY LIFE.md', title: 'MY LIFE', databaseId: 'db-diary', rowId: 'r1' } },
      { name: 'LIFEDICTIONARY.md', path: 'Diary/LIFEDICTIONARY.md', type: 'file' },
      { name: 'Schedule.md', path: 'Diary/Schedule.md', type: 'file' },
      { name: 'Moved.md', path: 'Diary/Moved.md', type: 'file', rowPage: { path: 'Diary/Moved.md', title: 'Moved Row', databaseId: 'db-foreign', rowId: 'r9' } },
    ],
  },
  {
    name: 'Notes.md',
    path: 'Notes.md',
    type: 'file',
    databases: [{ id: 'db-plain', title: 'Plain Table DB', kind: 'managed' }],
  },
];

function Fixture() {
  const [opened, setOpened] = React.useState([]);
  window.opened = opened;
  return <I18nProvider>
    <aside style={{ width: 280 }}>
      <FileTree
        tree={tree}
        project="docs"
        documentPages
        stateKey="db-tree-fixture"
        workspacePath="/fixture"
        documentsPath="/fixture/docs"
        selectedPath={null}
        readOnly={false}
        presence={{}}
        searchFocusSignal={0}
        newFileSignal={{ n: 0, parentPath: null }}
        revealSignal={0}
        onSelect={(p) => setOpened(prev => [...prev, p])}
        onFileCreated={noop}
        onFolderCreated={noop}
        onRenamed={noop}
        onDeleted={noop}
        onNotice={noop}
        registerSearchCancel={noop}
      />
    </aside>
  </I18nProvider>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
`
  const bundle = await build({
    input: 'virtual:db-tree-ui.tsx',
    write: false,
    platform: 'browser',
    output: { format: 'esm', codeSplitting: false },
    onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'db-tree-fixture',
      resolveId(id) {
        if (id === 'virtual:db-tree-ui.tsx') return id
        if (id === '@mew/editor') return path.join(root, 'packages/editor/src/index.ts')
        if (id === '@mew/editor/frontmatter') return path.join(root, 'packages/editor/src/utils/frontmatter.ts')
        if (id.endsWith('.css')) return 'virtual:style'
      },
      load(id) {
        if (id === 'virtual:db-tree-ui.tsx') return source
        if (id === 'virtual:style') return ''
      },
    }],
  })
  const script = bundle.output.find(item => item.type === 'chunk')!.code
  const browser = await connectTestBrowser()
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
  page.setDefaultTimeout(5000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  t.after(async () => { await page.close(); await browser.close() })
  await page.route('http://127.0.0.1/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>' }))
  await page.route('http://127.0.0.1/fixture.js', route => route.fulfill({ contentType: 'application/javascript', body: script }))
  await page.goto('http://127.0.0.1/')
  await page.locator('[data-document-page="Diary"] button[aria-expanded]').waitFor({ state: 'visible' })
  if (errors.length) assert.fail(`pageerrors: ${errors.join('\n')}`)

  // Expand Diary folder.
  await page.locator('[data-document-page="Diary"] button[aria-expanded]').click()
  const diaryNode = page.locator('[data-document-page="Diary"]')
  await diaryNode.locator('[data-database-group="db-diary"]').waitFor({ state: 'visible' })
  await diaryNode.locator('[data-database-group="db-empty"]').waitFor({ state: 'visible' })

  // Regular and foreign-DB pages are direct children of Diary; MY LIFE is hidden inside collapsed Diary DB.
  assert.equal(await diaryNode.locator('[data-document-page="Diary/LIFEDICTIONARY.md"]').count(), 1)
  assert.equal(await diaryNode.locator('[data-document-page="Diary/Schedule.md"]').count(), 1)
  assert.equal(await diaryNode.locator('[data-document-page="Diary/Moved.md"]').count(), 1)
  assert.equal(await diaryNode.locator('[data-document-page="Diary/MY LIFE.md"]').count(), 0)

  // Expanding Diary DB reveals its row page inside the DB group node.
  await diaryNode.locator('[data-database-group="db-diary"] button[aria-expanded]').click()
  await diaryNode.locator('[data-database-group="db-diary"] [data-document-page="Diary/MY LIFE.md"]').waitFor({ state: 'visible' })

  // Clicking the empty DB opens its owning document.
  await diaryNode.locator('[data-database-node="db-empty"]').click()
  assert.equal(await page.evaluate('window.opened.at(-1)'), 'Diary/_Diary.md')

  // Single-file owner document shows a chevron and expands to reveal its non-page DB.
  const notesNode = page.locator('[data-document-page="Notes.md"]')
  await notesNode.locator('button[aria-expanded]').click()
  await notesNode.locator('[data-database-group="db-plain"]').waitFor({ state: 'visible' })
  await notesNode.locator('[data-database-node="db-plain"]').click()
  assert.equal(await page.evaluate('window.opened.at(-1)'), 'Notes.md')
})
