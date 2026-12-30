import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

async function databaseFixture(source: string) {
  const candidates = [source]
  const bundle = await build({ input: 'virtual:database.tsx', write: false, platform: 'browser', output: { format: 'esm' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{ name: 'database-fixture', resolveId(id) {
      if (id === 'virtual:database.tsx') return id
      if (/\.css(?:\?inline)?$/.test(id)) return 'virtual:database-style'
    }, async load(id) {
      if (id === 'virtual:database.tsx') return source
      if (id === 'virtual:database-style') return 'export default ""'
      if (id.endsWith('.tsx')) candidates.push(await fs.readFile(id, 'utf8'))
    } }],
  })
  const compiler = await compile(await fs.readFile(path.join(root, 'src/index.css'), 'utf8'), { base: path.join(root, 'src'), onDependency() {} })
  return {
    code: bundle.output.find(o => o.type === 'chunk')!.code,
    css: compiler.build([...new Set(candidates.join('\n').match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))]) + await fs.readFile(path.join(root, 'packages/editor/src/editor/editor.css'), 'utf8'),
  }
}

test('document property option colors, rename and deletion persist in standalone and DB-bound fields', { timeout: 30_000 }, async () => {
  const source = `import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {FrontmatterPanel} from ${JSON.stringify(path.join(root, 'packages/editor/src/editor/FrontmatterPanel.tsx'))};
import {splitFrontmatter,joinFrontmatter} from ${JSON.stringify(path.join(root, 'packages/editor/src/utils/frontmatter.ts'))};
import {editSelection} from ${JSON.stringify(path.join(root, 'shared/selection-options.ts'))};
const bound=location.search.includes('bound');
const columns=[{id:'status',name:'status',type:'select',options:['Draft','Done'],optionColors:{}},{id:'tags',name:'tags',type:'multi_select',options:['One','Two'],optionColors:{}}];
const db={getView:async()=>({columns:structuredClone(columns)}),async editColumnOption(id,columnId,option,edit){const col=columns.find(c=>c.id===columnId);if(window.failEdit)throw Error('Save failed');const next=editSelection(col.options,col.optionColors,option,edit);Object.assign(col,{options:next.options,optionColors:next.optionColors});return structuredClone(col)}};
const api={fetch:async key=>[...columns.find(c=>c.name===key).options],fetchColors:async key=>({...columns.find(c=>c.name===key).optionColors}),async update(key,change){if(window.failEdit)throw Error('Save failed');const col=columns.find(c=>c.name===key);col.options=[...new Set([...col.options,...change.add])].filter(v=>!change.remove.includes(v));col.optionColors={...col.optionColors,...change.optionColors};return [...col.options]}};
const initial={title:'Example',fields:[{key:'status',type:'select',value:'Draft',options:['Draft','Done']},{key:'tags',type:'multi-select',value:'["One","Two"]',options:['One','Two']},...(bound?[{key:'_mew_database',value:'db'},{key:'_mew_row',value:'row'}]:[])]};
function Fixture(){const [value,setValue]=React.useState(joinFrontmatter(initial,'Body'));const [key,setKey]=React.useState(0);window.saved=value;return <><button onClick={()=>setKey(k=>k+1)}>Reload</button><FrontmatterPanel key={key} data={splitFrontmatter(value).frontmatter} optionsApi={bound?undefined:api} databaseApi={db} onChange={next=>setValue(joinFrontmatter(next,'Body'))}/></>}
createRoot(document.getElementById('root')).render(<Fixture/>);`
  const { code, css } = await databaseFixture(source)
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) for (const bound of [false, true]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, isMobile: width < 500, hasTouch: width < 500 })
      page.setDefaultTimeout(4000)
      await page.route('http://mew-db.test/**', route => route.fulfill(route.request().url().endsWith('/app.js')
        ? { contentType: 'text/javascript', body: code }
        : { contentType: 'text/html', body: `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script type="module" src="/app.js"></script></html>` }))
      await page.goto(`http://mew-db.test/${bound ? '?bound' : ''}`)
      await page.getByRole('combobox', { name: 'status', exact: true }).click()
      const choices = page.getByRole('dialog', { name: 'status', exact: true })
      await choices.getByRole('button', { name: 'Draft 색상', exact: true }).click()
      await choices.getByRole('button', { name: '색상 12', exact: true }).click()
      await choices.getByRole('button', { name: 'Draft 항목 편집', exact: true }).click()
      await choices.getByRole('listbox').getByRole('textbox', { name: '항목 이름', exact: true }).waitFor()
      assert.equal(await choices.getByRole('option', { name: 'Draft', exact: true }).count(), 0)
      await choices.getByRole('textbox', { name: '항목 이름', exact: true }).fill('In progress')
      await choices.getByRole('textbox', { name: '항목 이름', exact: true }).press('Enter')
      await choices.getByRole('option', { name: 'In progress', exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Reload', exact: true }).click()
      const status = page.locator('.frontmatter-property').filter({ has: page.getByRole('combobox', { name: 'status', exact: true }) })
      assert.equal(await status.locator('.frontmatter-choice-tag').evaluate(el => el.style.getPropertyValue('--option-hue')), '210')
      await page.getByRole('combobox', { name: 'status', exact: true }).click()
      await choices.getByRole('button', { name: 'In progress 항목 삭제', exact: true }).click()
      await choices.getByRole('option', { name: 'In progress', exact: true }).waitFor({ state: 'detached' })
      assert.equal(await page.getByRole('combobox', { name: 'status', exact: true }).textContent(), '선택')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'tags', exact: true }).click()
      const tags = page.getByRole('dialog', { name: 'tags', exact: true })
      if (width < 500 && bound) {
        const input = tags.getByRole('combobox')
        await input.tap()
        await page.evaluate(`
          document.querySelector('#root').style.paddingTop = '460px'
          Object.defineProperty(visualViewport, 'height', { configurable: true, value: 360 })
          visualViewport.dispatchEvent(new Event('resize'))
        `)
        await input.fill('Three')
        const add = tags.getByRole('option', { name: /Three/ })
        await add.waitFor()
        const box = await tags.boundingBox()
        assert.ok(box && box.y >= 8 && box.y + box.height <= 353, JSON.stringify(box))
        assert.ok(await input.evaluate(el => el === el.ownerDocument.activeElement))
        await input.fill('')
        await page.evaluate(`
          document.querySelector('#root').style.paddingTop = ''
          delete visualViewport.height
          visualViewport.dispatchEvent(new Event('resize'))
        `)
      }
      await page.evaluate('window.failEdit = true')
      await tags.getByRole('button', { name: 'One 항목 삭제', exact: true }).click()
      await page.getByRole('alert').first().waitFor()
      assert.equal(await page.getByRole('button', { name: 'tags', exact: true }).textContent(), 'OneTwo')
      await page.evaluate('window.failEdit = false')
      await tags.getByRole('button', { name: 'One 항목 삭제', exact: true }).click()
      await tags.getByRole('option', { name: 'One', exact: true }).waitFor({ state: 'detached' })
      assert.equal(await page.getByRole('button', { name: 'tags', exact: true }).textContent(), 'Two')
      await page.close()
    }
  } finally { await browser.close() }
})

test('database table enlarges cells and titles consistently inside the editor and standalone panel', { timeout: 30_000 }, async () => {
  const source = `import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {DatabaseTable} from ${JSON.stringify(path.join(root, 'packages/editor/src/database/DatabaseTable.tsx'))};
window.addedRows=0;
function Fixture(){const [name,setName]=React.useState('Review');const [editable,setEditable]=React.useState(true);const [title,setTitle]=React.useState('Tasks');
const ctrl={view:{title,kind:'managed',columns:[{id:'name',name:'Name',type:'text'},{id:'age',name:'Age',type:'number'}],rows:[{id:'a',cells:{name,age:7}},{id:'b',cells:{name:'Hi',age:8}}]},editable,loading:false,error:null,addRow(){window.addedRows++},setTitleDraft:setTitle,renameTitle(){},localCell(row,col,value){if(col==='name')setName(value)},commitCell(){}};
return <><button onClick={()=>setEditable(false)}>Read only</button><div className="tiptap"><DatabaseTable ctrl={ctrl}/><div className="tableWrapper"><table><thead><tr><th>Markdown</th></tr></thead><tbody><tr><td>Body</td></tr></tbody></table></div></div><div id="panel"><DatabaseTable ctrl={ctrl}/></div></>}
createRoot(document.getElementById('root')).render(<Fixture/>);`
  const { code, css } = await databaseFixture(source)
  const browser = await connectTestBrowser()
  try {
    for (const width of [390, 1100]) for (const theme of ['dark', 'light']) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, isMobile: width < 500, hasTouch: width < 500 })
      await page.route('http://mew-db.test/**', route => route.fulfill(route.request().url().endsWith('/app.js')
        ? { contentType: 'text/javascript', body: code }
        : { contentType: 'text/html', body: `<!doctype html><html class="${theme}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script type="module" src="/app.js"></script></html>` }))
      await page.goto('http://mew-db.test/')
      await page.locator('.mew-database-table').first().waitFor()
      const measure = (selector: string) => page.locator(selector).evaluate(table => {
        const win = table.ownerDocument.defaultView!
        const cell = win.getComputedStyle(table.querySelector('td')!)
        const head = win.getComputedStyle(table.querySelector('th')!)
        const surface = table.closest('[data-db-surface]') ?? table.parentElement!.parentElement!
        const container = win.getComputedStyle(surface)
        const title = win.getComputedStyle(surface.firstElementChild!)
        const grid = win.getComputedStyle(table.parentElement!)
        const header = win.getComputedStyle(table.querySelector('thead')!)
        const input = table.querySelector('td input')
        return { padding: cell.padding, inputFont: input ? win.getComputedStyle(input).fontSize : null,
          titleFont: surface.querySelector('[data-db-title-cell] input, [data-db-title-cell] > span') ? win.getComputedStyle(surface.querySelector('[data-db-title-cell] input, [data-db-title-cell] > span')!).fontSize : null,
          headerFont: win.getComputedStyle(table.querySelector('th span') ?? table.querySelector('th')!).fontSize,
          inputPadding: input ? win.getComputedStyle(input).padding : null,
          rowHeight: table.querySelector('tbody tr')!.getBoundingClientRect().height, headerHeight: table.querySelector('thead tr')!.getBoundingClientRect().height,
          background: head.backgroundColor, headerSurface: header.backgroundColor, titleSurface: title.backgroundColor,
          cellBorder: cell.borderRightColor, border: container.borderWidth, titleBorder: title.borderWidth, gridBorder: grid.borderColor,
          fillsHost: Math.abs(surface.getBoundingClientRect().width - surface.parentElement!.getBoundingClientRect().width) < 1,
          fillsContainer: Math.abs(table.getBoundingClientRect().width - table.parentElement!.clientWidth) < 1, radius: grid.borderRadius, surface: container.backgroundColor }
      })
      const editor = await measure('.tiptap .mew-database-table')
      const panel = await measure('#panel .mew-database-table')
      assert.deepEqual(editor, panel, `${width}px ${theme}: editor and standalone table styles match`)
      assert.equal(editor.fillsContainer, true, 'the database container hugs the table without unused space')
      assert.equal(editor.fillsHost, false, 'short database blocks do not fill the editor width')
      assert.equal(editor.padding, '2px', 'cells gain 2px padding on each side')
      assert.equal(editor.inputFont, '13px')
      assert.equal(editor.headerFont, '12px')
      assert.equal(editor.titleFont, '17px')
      assert.equal(editor.inputPadding, width < 500 ? '6px 8px' : '4px 8px')
      assert.equal(editor.rowHeight, width < 500 ? 35 : 31)
      assert.ok(Math.abs(editor.headerHeight - (width < 500 ? 41 : 33)) <= 0.5, 'headers gain padding around usable controls, including collapsed border rounding')
      assert.equal(editor.background, 'rgba(0, 0, 0, 0)')
      assert.equal(editor.radius, '6px')
      const markdown = await measure('.tableWrapper table')
      assert.notEqual(markdown.padding, editor.padding, 'Markdown table keeps its own cell spacing')
      assert.notEqual(markdown.background, editor.background, 'Markdown table keeps its header surface')
      assert.match(editor.headerSurface, /(?:\/ |, )0\.2\)$/, 'column headers use a 20% surface tint')
      assert.equal(editor.titleSurface, 'rgba(0, 0, 0, 0)', 'the title blends into the document')
      assert.equal(editor.cellBorder, markdown.cellBorder, 'database grid lines match the Markdown table borders')
      assert.equal(editor.gridBorder, markdown.cellBorder, 'only the table grid has an outer border')
      assert.equal(editor.border, '0px', 'the database block has no border')
      assert.equal(editor.titleBorder, '0px', 'the title has no border')
      for (const surface of [page.locator('.tiptap [data-db-surface]'), page.locator('#panel [data-db-surface]')]) {
        const addRow = surface.getByRole('button', { name: '행 추가', exact: true })
        const addColumn = surface.getByRole('button', { name: '열 추가', exact: true })
        assert.equal(await addRow.textContent(), '', 'row addition displays only its icon')
        assert.equal(await addColumn.textContent(), '', 'column addition displays only its icon')
        const bars = await surface.evaluate(element => {
          const win = element.ownerDocument.defaultView!, grid = element.querySelector('[data-db-grid]')!
          const row = element.querySelector('[data-db-add-row]')!, column = element.querySelector('[data-db-add-column]')!
          const bounds = grid.getBoundingClientRect(), rowBounds = row.getBoundingClientRect(), columnBounds = column.getBoundingClientRect()
          return { rowHeight: rowBounds.height, columnWidth: columnBounds.width, rowWidth: rowBounds.width, columnHeight: columnBounds.height,
            gridWidth: bounds.width, gridHeight: bounds.height, rowBelow: rowBounds.top >= bounds.bottom, columnAfter: columnBounds.left >= bounds.right,
            rowBorder: win.getComputedStyle(row).borderWidth, columnBorder: win.getComputedStyle(column).borderWidth,
            controlsOutside: !grid.contains(row) && !grid.contains(column) }
        })
        assert.equal(bars.rowHeight, width < 500 ? 32 : 20)
        assert.equal(bars.columnWidth, bars.rowHeight, 'both bars have the same thin cross-axis size')
        assert.equal(bars.rowWidth, bars.gridWidth)
        assert.equal(bars.columnHeight, bars.gridHeight)
        assert.equal(bars.rowBelow && bars.columnAfter && bars.controlsOutside, true, 'add bars sit outside the bordered data grid')
        assert.equal(bars.rowBorder, '0px')
        assert.equal(bars.columnBorder, '0px')
        assert.equal(await surface.locator('thead th').count(), 2, 'the add bar is not an empty table column')
        assert.equal(await surface.locator('tbody tr').first().locator('td').count(), 2)
        if (width < 500) await addRow.tap()
        else { await addRow.focus(); await addRow.press('Enter') }
      }
      assert.equal(await page.evaluate('window.addedRows'), 2, 'both icon-only row controls retain their action')
      await page.locator('.tiptap').getByRole('textbox').first().fill('A database title much longer than its table '.repeat(8))
      const longTitle = await measure('.tiptap .mew-database-table')
      assert.equal(longTitle.fillsContainer, true, 'a long title does not stretch the database beyond the table')
      assert.equal(longTitle.fillsHost, false, 'a long title does not force full editor width')
      const table = page.locator('.tiptap .mew-database-table')
      const longValue = '내용에 맞춰 가로로 늘어나는 데이터베이스 열 '.repeat(12)
      await table.getByRole('textbox', { name: 'Name', exact: true }).first().fill(longValue)
      const assertScroll = async () => {
        for (const selector of ['.tiptap .mew-database-table', '#panel .mew-database-table']) {
          const bounds = await page.locator(selector).evaluate(table => {
            const scroller = table.parentElement!, win = table.ownerDocument.defaultView!
            const cells = table.querySelectorAll('tbody tr:first-child td')
            scroller.scrollLeft = scroller.scrollWidth
            return { width: table.getBoundingClientRect().width, overflow: scroller.scrollWidth > scroller.clientWidth,
              scrollLeft: scroller.scrollLeft, overflowX: win.getComputedStyle(scroller).overflowX,
              nameWidth: cells[0].getBoundingClientRect().width, ageWidth: cells[1].getBoundingClientRect().width,
              pageWidth: table.ownerDocument.documentElement.scrollWidth }
          })
          assert.ok(bounds.width > width, `${selector}: long values expand the table beyond the viewport`)
          assert.ok(bounds.nameWidth > bounds.ageWidth * 3, 'each column follows its own content width')
          assert.equal(bounds.overflowX, 'auto')
          assert.equal(bounds.overflow, true)
          assert.ok(bounds.scrollLeft > 0, 'overflow is scrollable inside the database')
          assert.ok(bounds.pageWidth <= width, 'the document itself does not overflow')
        }
      }
      await assertScroll()
      await page.getByRole('button', { name: 'Read only', exact: true }).click()
      assert.equal(await page.getByRole('button', { name: '행 추가', exact: true }).count(), 0)
      assert.equal(await page.getByRole('button', { name: '열 추가', exact: true }).count(), 0)
      await assertScroll()
      await page.close()
    }
  } finally { await browser.close() }
})

test('database sort menu left of search sorts rows in every view and keeps headers free of sort buttons', { timeout: 30_000 }, async () => {
  const source = `import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {DatabaseCollection} from ${JSON.stringify(path.join(root, 'packages/editor/src/database/DatabaseCollection.tsx'))};
function Fixture(){const [editable,setEditable]=React.useState(true);
const ctrl={view:{id:'sort',title:'Tasks',kind:'managed',columns:[{id:'name',name:'Name',type:'text'},{id:'age',name:'Age',type:'number'}],rows:[{id:'a',cells:{name:'Review',age:7}},{id:'b',cells:{name:'Hi',age:8}}]},editable,loading:false,error:null,addRow(){},setTitleDraft(){},renameTitle(){},localCell(){},commitCell(){}};
return <><button onClick={()=>setEditable(false)}>Read only</button><div id="one"><DatabaseCollection ctrl={ctrl}/></div><div id="two"><DatabaseCollection ctrl={ctrl}/></div></>}
createRoot(document.getElementById('root')).render(<Fixture/>);`
  const { code, css } = await databaseFixture(source)
  const browser = await connectTestBrowser()
  try {
    for (const width of [390, 1100]) {
      const touch = width < 500
      const page = await browser.newPage({ viewport: { width, height: 800 }, isMobile: touch, hasTouch: touch })
      page.setDefaultTimeout(4000)
      await page.route('http://mew-db.test/**', route => route.fulfill(route.request().url().endsWith('/app.js')
        ? { contentType: 'text/javascript', body: code }
        : { contentType: 'text/html', body: `<!doctype html><html class="dark" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script type="module" src="/app.js"></script></html>` }))
      await page.goto('http://mew-db.test/')
      const one = page.locator('#one'), menu = page.getByRole('menu', { name: '정렬', exact: true })
      const press = async (locator: ReturnType<typeof page.locator>) => { if (touch) await locator.tap(); else await locator.click() }
      const names = () => one.locator('tbody tr td:first-child input').evaluateAll(inputs => inputs.map(input => (input as unknown as { value: string }).value))
      const sortButton = one.getByRole('button', { name: '정렬', exact: true })
      assert.equal(await one.locator('thead th button[aria-label*="정렬"]').count(), 0, 'column headers no longer carry sort buttons')
      const [sortBox, searchBox] = [await sortButton.boundingBox(), await one.getByRole('button', { name: '검색', exact: true }).boundingBox()]
      assert.ok(sortBox!.x + sortBox!.width <= searchBox!.x + 1 && Math.abs(sortBox!.y - searchBox!.y) < 1, 'the sort button sits directly left of search')
      await press(sortButton)
      assert.deepEqual(await menu.getByRole('menuitemcheckbox').allTextContents(), ['Name', 'Age'], 'only columns are offered until a sort is chosen')
      await press(menu.getByRole('menuitemcheckbox', { name: 'Name', exact: true }))
      assert.deepEqual(await names(), ['Hi', 'Review'])
      assert.equal(await one.locator('th').first().getAttribute('aria-sort'), 'ascending')
      assert.equal(await page.locator('#two th').first().getAttribute('aria-sort'), 'none', 'each displayed database owns its sorting')
      await press(menu.getByRole('menuitemcheckbox', { name: '내림차순', exact: true }))
      assert.deepEqual(await names(), ['Review', 'Hi'])
      assert.equal(await one.locator('th').first().getAttribute('aria-sort'), 'descending')
      await press(menu.getByRole('menuitemcheckbox', { name: 'Age', exact: true }))
      assert.deepEqual(await names(), ['Hi', 'Review'], 'switching columns keeps the chosen direction')
      assert.equal(await one.locator('th').nth(1).getAttribute('aria-sort'), 'descending')
      await page.screenshot({ path: path.join(os.tmpdir(), `mew-db-sort-menu-${width}.png`) })
      await press(menu.getByRole('menuitem', { name: '정렬 해제', exact: true }))
      assert.equal(await menu.count(), 0, 'clearing closes the menu')
      assert.deepEqual(await names(), ['Review', 'Hi'], 'clearing restores server order')
      await sortButton.focus()
      await page.keyboard.press('Enter')
      await menu.getByRole('menuitemcheckbox', { name: 'Name', exact: true }).focus()
      await page.keyboard.press('Enter')
      await page.keyboard.press('Escape')
      assert.deepEqual(await names(), ['Hi', 'Review'], 'keyboard selection sorts too')
      await press(one.getByRole('combobox', { name: '데이터베이스 뷰', exact: true })); await press(page.getByRole('option', { name: '카드', exact: true }))
      assert.deepEqual(await one.locator('[data-db-card]').evaluateAll(cards => cards.map(card => card.getAttribute('data-db-card'))), ['b', 'a'], 'cards follow the same sort')
      await press(one.getByRole('combobox', { name: '데이터베이스 뷰', exact: true })); await press(page.getByRole('option', { name: '표', exact: true }))
      await one.locator('thead th').first().click({ button: 'right' })
      await page.getByRole('menuitem', { name: '열 제목 숨기기', exact: true }).click()
      assert.equal(await one.locator('thead').count(), 0, 'the header row can be hidden from the column menu')
      assert.equal(await page.locator('#two thead').count(), 1)
      await one.locator('tbody td').first().click({ button: 'right' })
      await page.getByRole('menuitem', { name: '열 제목 표시', exact: true }).click()
      assert.equal(await one.locator('thead').count(), 1, 'the cell menu restores hidden titles')
      await page.getByRole('button', { name: 'Read only', exact: true }).click()
      await press(sortButton)
      await press(menu.getByRole('menuitemcheckbox', { name: '내림차순', exact: true }))
      assert.equal(await one.locator('th').first().getAttribute('aria-sort'), 'descending', 'read-only databases also allow local sorting')
      assert.deepEqual(await one.locator('tbody tr').evaluateAll(rows => rows.map(row => row.getAttribute('data-db-row-id'))), ['a', 'b'])
      await page.close()
    }
  } finally { await browser.close() }
})

test('database rows reorder from a handle left of the hovered row with mouse, touch and keyboard', { timeout: 30_000 }, async () => {
  const source = `import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {DatabaseTable} from ${JSON.stringify(path.join(root, 'packages/editor/src/database/DatabaseTable.tsx'))};
import {moveId, orderRows} from ${JSON.stringify(path.join(root, 'shared/database-row-order.ts'))};
window.moves=[];
function Fixture(){const [rows,setRows]=React.useState(['Alpha','Beta','Gamma'].map((name,pos)=>({id:name.toLowerCase(),pos,cells:{name}})));const [sort,setSort]=React.useState(null);
const ctrl={view:{id:'db',title:'Tasks',kind:'managed',columns:[{id:'name',name:'Name',type:'text'}],rows},editable:true,loading:false,error:null,addRow(){},setTitleDraft(){},renameTitle(){},localCell(){},commitCell(){},
moveRow(rowId,before){window.moves.push([rowId,before]);setRows(prev=>orderRows(prev,moveId(prev.map(row=>row.id),rowId,before)))}};
return <div style={{padding:'24px 48px'}}><button onClick={()=>setSort({columnId:'name',direction:'ascending'})}>sort</button><DatabaseTable ctrl={ctrl} sort={sort}/></div>}
createRoot(document.getElementById('root')).render(<Fixture/>);`
  const { code, css } = await databaseFixture(source)
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const touch = width < 500
      const page = await browser.newPage({ viewport: { width, height: 700 }, isMobile: touch, hasTouch: touch })
      page.setDefaultTimeout(4000)
      await page.route('http://mew-db.test/**', route => route.fulfill(route.request().url().endsWith('/app.js')
        ? { contentType: 'text/javascript', body: code }
        : { contentType: 'text/html', body: `<!doctype html><html class="dark" lang="ko"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script type="module" src="/app.js"></script></html>` }))
      await page.goto('http://mew-db.test/')
      const names = () => page.locator('tbody tr td:first-child input').evaluateAll(inputs => inputs.map(input => (input as unknown as { value: string }).value))
      const row = (name: string) => page.locator(`tr[data-db-row-id="${name.toLowerCase()}"]`)
      const handle = page.locator('[data-db-row-handle]')
      assert.equal(await handle.count(), 0, 'no handle before a row is hovered')
      if (touch) await row('Gamma').locator('td').tap()
      else await row('Gamma').hover()
      await handle.waitFor()
      const box = async (locator: ReturnType<typeof page.locator>) => (await locator.boundingBox())!
      const [h, r, grid] = [await box(handle), await box(row('Gamma')), await box(page.locator('[data-db-grid]'))]
      assert.ok(h.x + h.width <= grid.x + 1, 'the handle sits outside the table on its left')
      assert.ok(Math.abs(h.y + h.height / 2 - (r.y + r.height / 2)) <= 1, 'the handle centers on the hovered row')
      assert.equal(await handle.getAttribute('aria-label'), 'Gamma 행 · 드래그해서 순서 변경')
      await page.screenshot({ path: path.join(os.tmpdir(), `mew-db-row-handle-${width}.png`) })
      const target = await box(row('Alpha'))
      const start = { x: h.x + h.width / 2, y: h.y + h.height / 2 }
      if (touch) {
        const cdp = await page.context().newCDPSession(page)
        const touchAt = (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: start.x, y }] })
        await touchAt('touchStart', start.y)
        for (let y = start.y; y >= target.y + 2; y -= 6) await touchAt('touchMove', y)
        await touchAt('touchMove', target.y + 2)
        await touchAt('touchEnd', target.y + 2)
      } else {
        await page.mouse.move(start.x, start.y)
        await page.mouse.down()
        for (let y = start.y; y >= target.y + 2; y -= 6) await page.mouse.move(start.x, y)
        await page.mouse.move(start.x, target.y + 2)
        await page.mouse.up()
      }
      await page.waitForFunction('window.moves.length === 1')
      assert.deepEqual(await page.evaluate('window.moves'), [['gamma', 'alpha']])
      assert.deepEqual(await names(), ['Gamma', 'Alpha', 'Beta'])
      await row('Beta').locator('td').focus()
      await handle.focus()
      await page.keyboard.press('ArrowUp')
      assert.deepEqual(await names(), ['Gamma', 'Beta', 'Alpha'], 'the handle moves its row with arrow keys')
      const sort = page.getByRole('button', { name: 'sort', exact: true })
      if (touch) await sort.tap(); else await sort.click()
      if (touch) await row('Beta').locator('td').tap(); else await row('Beta').hover()
      assert.equal(await handle.count(), 0, 'sorted tables hide the handle because stored order is not shown')
      await page.close()
    }
  } finally { await browser.close() }
})

test('database column headers drag to reorder with a live preview and edge auto-scroll', { timeout: 30_000 }, async () => {
  const source = `import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {DatabaseTable} from ${JSON.stringify(path.join(root, 'packages/editor/src/database/DatabaseTable.tsx'))};
import {moveId} from ${JSON.stringify(path.join(root, 'shared/database-row-order.ts'))};
window.moves=[];
const names=['Name','Alpha','Beta','Gamma','Delta','Epsilon','Zeta','Eta'];
function Fixture(){const [columns,setColumns]=React.useState(names.map(name=>({id:name.toLowerCase(),name,type:'text'})));
const rows=[{id:'r',pos:0,cells:Object.fromEntries(names.map(name=>[name.toLowerCase(),name]))}];
const ctrl={view:{id:'db',title:'Tasks',kind:'managed',columns,rows},editable:true,loading:false,error:null,addRow(){},setTitleDraft(){},renameTitle(){},localCell(){},commitCell(){},
moveColumn(id,before){window.moves.push([id,before]);setColumns(prev=>moveId(prev.map(c=>c.id),id,before).map(next=>prev.find(c=>c.id===next)))}};
return <div style={{padding:'24px 16px',maxWidth:'600px'}}><DatabaseTable ctrl={ctrl}/></div>}
createRoot(document.getElementById('root')).render(<Fixture/>);`
  const { code, css } = await databaseFixture(source)
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const touch = width < 500
      const page = await browser.newPage({ viewport: { width, height: 700 }, isMobile: touch, hasTouch: touch })
      page.setDefaultTimeout(4000)
      await page.route('http://mew-db.test/**', route => route.fulfill(route.request().url().endsWith('/app.js')
        ? { contentType: 'text/javascript', body: code }
        : { contentType: 'text/html', body: `<!doctype html><html class="dark" lang="ko"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script type="module" src="/app.js"></script></html>` }))
      await page.goto('http://mew-db.test/')
      const headers = () => page.locator('thead th').evaluateAll(cells => cells.map(cell => cell.getAttribute('data-db-column-id')))
      const cells = () => page.locator('tbody tr td').evaluateAll(cells => cells.map(cell => cell.getAttribute('data-db-column-id')))
      const header = (id: string) => page.locator(`thead th[data-db-column-id="${id}"]`)
      const grid = page.locator('[data-db-grid]')
      const cdp = touch ? await page.context().newCDPSession(page) : null
      const point = async (id: string) => { const box = (await header(id).boundingBox())!; return { x: box.x + box.width / 2, y: box.y + 6 } }
      const down = async (p: { x: number; y: number }) => {
        if (cdp) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] }); await page.waitForTimeout(450) }
        else { await page.mouse.move(p.x, p.y); await page.mouse.down() }
      }
      const move = async (p: { x: number; y: number }) => cdp ? cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] }) : page.mouse.move(p.x, p.y)
      const up = async () => cdp ? cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }) : page.mouse.up()
      const glide = async (from: { x: number; y: number }, toX: number) => { const step = toX > from.x ? 8 : -8; for (let x = from.x; step > 0 ? x < toX : x > toX; x += step) await move({ x, y: from.y }) ; await move({ x: toX, y: from.y }) }

      const gridStart = (await grid.boundingBox())!.x
      const corners = () => grid.evaluate(el => { const style = el.ownerDocument.defaultView!.getComputedStyle(el); return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius] })
      await grid.evaluate(el => { el.scrollLeft = 0 })
      await page.waitForFunction("!document.querySelector('[data-db-grid]').hasAttribute('data-scroll-before')")
      assert.deepEqual(await corners(), ['6px', '0px', '0px', '6px'], 'hidden columns on the right square the right corners')
      await grid.evaluate(el => { el.scrollLeft = el.scrollWidth })
      await page.waitForFunction("!document.querySelector('[data-db-grid]').hasAttribute('data-scroll-after')")
      assert.deepEqual(await corners(), ['0px', '6px', '6px', '0px'], 'the scrolled end rounds the right corners and squares the left')
      await grid.evaluate((el, shift) => { el.scrollLeft = shift }, 0)
      await grid.evaluate((el, shift) => { el.scrollLeft += shift }, (await point('alpha')).x - (gridStart + 100))
      const beta = await point('beta'), alpha = await point('alpha')
      await down(beta)
      await glide(beta, alpha.x - 10)
      assert.deepEqual((await headers()).slice(0, 3), ['name', 'beta', 'alpha'], `headers reorder live while dragging ${width}`)
      assert.deepEqual((await cells()).slice(0, 3), ['name', 'beta', 'alpha'], 'body cells follow the preview order')
      assert.equal(await header('beta').getAttribute('data-tab-drag-placeholder'), '', 'the destination slot is marked')
      assert.equal(await page.locator('td[data-tab-drag-placeholder]').getAttribute('data-db-column-id'), 'beta')
      await page.screenshot({ path: path.join(os.tmpdir(), `mew-db-column-drag-${width}.png`) })
      await up()
      assert.deepEqual(await page.evaluate('window.moves'), [['beta', 'alpha']])
      assert.equal(await page.locator('[data-tab-drag-placeholder], [data-tab-drag-preview]').count(), 0)

      const name = await point('name')
      await down(name)
      await glide(name, name.x + 120)
      await up()
      assert.equal((await headers())[0], 'name', 'the primary column stays first')
      assert.deepEqual(await page.evaluate('window.moves.length'), 1)

      await grid.evaluate(el => { el.scrollLeft = 0 })
      const gridBox = (await grid.boundingBox())!
      const first = (await headers())[1]
      const from = await point(first)
      await down(from)
      await glide(from, gridBox.x + gridBox.width - 6)
      await page.waitForTimeout(600)
      assert.ok(await grid.evaluate(el => el.scrollLeft) > 40, 'dragging at the right edge scrolls the table')
      await up()
      const order = await headers()
      assert.ok(order.indexOf(first) > 3, `the column moved toward the scrolled end: ${order}`)
      assert.equal(await page.locator('[data-db-cell-editor] + input').count(), 0, 'a drag does not start a rename')
      await page.close()
    }
  } finally { await browser.close() }
})

test('database edits undo and redo with Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y while the view is in use', { timeout: 45_000 }, async () => {
  const source = `import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {DatabaseTable} from ${JSON.stringify(path.join(root, 'packages/editor/src/database/DatabaseTable.tsx'))};
import {useDatabaseView} from ${JSON.stringify(path.join(root, 'packages/editor/src/database/useDatabaseView.ts'))};
import {moveId, orderRows} from ${JSON.stringify(path.join(root, 'shared/database-row-order.ts'))};
let seq=0;const uid=()=>'id'+(++seq);
const db={id:'db',title:'Tasks',kind:'managed',editable:true,columns:[{id:'name',name:'Name',type:'text',primary:true},{id:'note',name:'Note',type:'text'}],
rows:[{id:'r1',pos:0,cells:{name:'One',note:'first'}},{id:'r2',pos:1,cells:{name:'Two',note:'second'}}]};
window.db=db;
const copy=()=>JSON.parse(JSON.stringify(db));
const api={getView:async()=>copy(),subscribe:()=>()=>{},rename:async(id,title)=>{db.title=title},
insertRow:async()=>{const row={id:uid(),pos:db.rows.length,cells:Object.fromEntries(db.columns.map(c=>[c.id,c.primary?'New':null]))};db.rows.push(row);return JSON.parse(JSON.stringify(row))},
updateCell:async(id,rowId,col,value)=>{db.rows.find(r=>r.id===rowId).cells[col]=value;return value},
deleteRow:async(id,rowId)=>{db.rows=db.rows.filter(r=>r.id!==rowId);return {}},
restoreRow:async(id,row,before)=>{db.rows.push({id:row.id,pos:0,cells:{...row.cells}});db.rows=orderRows(db.rows,moveId(db.rows.map(r=>r.id),row.id,before));return row},
addColumn:async(id,name,type)=>{const col={id:uid(),name,type};db.columns.push(col);db.rows.forEach(r=>r.cells[col.id]=null);return col},
renameColumn:async(id,col,name)=>{const c=db.columns.find(c=>c.id===col);c.name=name;return c},
changeColumnType:async(id,col,type)=>{const c=db.columns.find(c=>c.id===col);c.type=type;db.rows.forEach(r=>{if(type==='number')r.cells[col]=null});return c},
updateColumnOptions:async(id,col,options)=>{const c=db.columns.find(c=>c.id===col);c.options=options;return c},
deleteColumn:async(id,col)=>{db.columns=db.columns.filter(c=>c.id!==col);db.rows.forEach(r=>delete r.cells[col])},
restoreColumn:async(id,column,values,before)=>{db.columns=db.columns.filter(c=>c.id!==column.id);db.columns.push({...column});db.rows.forEach(r=>r.cells[column.id]=values[r.id]??null);
const ids=moveId(db.columns.map(c=>c.id),column.id,before);db.columns=ids.map(i=>db.columns.find(c=>c.id===i));return db.columns}};
function Fixture(){const ctrl=useDatabaseView(api,'db');return <><textarea aria-label="Document"/><div style={{padding:24}}><DatabaseTable ctrl={ctrl}/></div></>}
createRoot(document.getElementById('root')).render(<Fixture/>);`
  const { code, css } = await databaseFixture(source)
  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 700 } })
    page.setDefaultTimeout(4000)
    await page.route('http://mew-db.test/**', route => route.fulfill(route.request().url().endsWith('/app.js')
      ? { contentType: 'text/javascript', body: code }
      : { contentType: 'text/html', body: `<!doctype html><html class="dark" lang="ko"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script type="module" src="/app.js"></script></html>` }))
    await page.goto('http://mew-db.test/')
    const headers = () => page.locator('thead th').evaluateAll(cells => cells.map(cell => cell.getAttribute('data-db-column-id')))
    const names = () => page.locator('tbody tr td:first-child input').evaluateAll(inputs => inputs.map(input => (input as unknown as { value: string }).value))
    const server = () => page.evaluate('JSON.parse(JSON.stringify(window.db))') as Promise<{ columns: { id: string }[]; rows: { id: string; cells: Record<string, unknown> }[] }>
    const note = page.locator('tbody tr').first().locator('td[data-db-column-id="note"] input')
    await note.waitFor()

    // Column deletion: Ctrl+Z brings back the column with its values; Ctrl+Shift+Z deletes it again.
    await page.locator('th[data-db-column-id="note"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '열 삭제' }).click()
    await page.waitForFunction('!document.querySelector(\'th[data-db-column-id="note"]\')')
    await page.keyboard.press('Control+z')
    await note.waitFor()
    assert.deepEqual(await headers(), ['name', 'note'])
    assert.equal(await note.inputValue(), 'first')
    await page.keyboard.press('Control+Shift+z')
    await page.waitForFunction('!document.querySelector(\'th[data-db-column-id="note"]\')')
    await page.keyboard.press('Control+z')
    await note.waitFor()

    // Cell edit: committed text reverts; uncommitted typing keeps the input's own undo.
    await note.fill('edited')
    await note.press('Enter')
    await page.waitForFunction('window.db.rows[0].cells.note === "edited"')
    await note.focus()
    await page.keyboard.press('Control+z')
    await page.waitForFunction('window.db.rows[0].cells.note === "first"')
    assert.equal(await note.inputValue(), 'first')
    await page.keyboard.press('Control+y')
    await page.waitForFunction('window.db.rows[0].cells.note === "edited"')
    await note.press('End')
    await page.keyboard.type('!')
    await page.keyboard.press('Control+z')
    assert.equal((await server()).rows[0].cells.note, 'edited', 'typing in progress is undone by the input, not the database')

    // Row deletion and addition.
    await page.locator('tbody tr').nth(1).locator('td').first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: '행 삭제' }).click()
    await page.getByRole('button', { name: '삭제', exact: true }).click()
    await page.waitForFunction('window.db.rows.length === 1')
    await page.keyboard.press('Control+z')
    await page.waitForFunction('window.db.rows.length === 2')
    assert.deepEqual(await names(), ['One', 'Two'])
    await page.getByRole('button', { name: '행 추가', exact: true }).click()
    await page.waitForFunction('window.db.rows.length === 3')
    await page.keyboard.press('Control+z')
    await page.waitForFunction('window.db.rows.length === 2')
    assert.deepEqual(await names(), ['One', 'Two'])

    // Working in other editable content hands Ctrl+Z back to it.
    await page.getByRole('textbox', { name: 'Document' }).fill('text')
    await page.keyboard.press('Control+z')
    assert.equal((await server()).rows.length, 2, 'the database ignores undo for other editors')
    await page.close()
  } finally { await browser.close() }
})

test('database column deletion, types, creatable choices, page links and failed edits work on desktop and touch layouts', { timeout: 30_000 }, async () => {
  const source = `import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {DatabaseTable} from ${JSON.stringify(path.join(root, 'packages/editor/src/database/DatabaseTable.tsx'))};
import {useDatabaseView} from ${JSON.stringify(path.join(root, 'packages/editor/src/database/useDatabaseView.ts'))};
import {editSelection} from ${JSON.stringify(path.join(root, 'shared/selection-options.ts'))};
let view={id:'db',title:'People',kind:'managed',editable:true,columns:[{id:'name',name:'제목',type:'text',primary:true},{id:'status',name:'상태',type:'text'},{id:'tags',name:'태그',type:'multi_select',options:['개발','문서']}],rows:[{id:'a',pos:0,cells:{name:'송상훈',status:'초안',tags:['개발']}}]};
const clone=()=>structuredClone(view), listeners=new Set();
const api={getView:async()=>clone(),subscribe(id,fn){listeners.add(fn);return()=>listeners.delete(fn)},
async changeColumnType(id,columnId,type){view.columns=view.columns.map(c=>c.id===columnId?{...c,type,options:type==='select'?['초안']:c.options}:c);if(type==='page')view.rows[0].pagePath='People/송상훈.md';listeners.forEach(fn=>fn({type:'schema',columns:clone().columns}));return clone().columns.find(c=>c.id===columnId)},
async updateColumnOptions(id,columnId,options){view.columns=view.columns.map(c=>c.id===columnId?{...c,options}:c);return clone().columns.find(c=>c.id===columnId)},
async editColumnOption(id,columnId,option,edit){const column=view.columns.find(c=>c.id===columnId);const next=editSelection(column.options??[],column.optionColors??{},option,edit);Object.assign(column,{options:next.options,optionColors:next.optionColors});for(const row of view.rows){const value=row.cells[columnId];row.cells[columnId]=Array.isArray(value)?value.flatMap(v=>v===option?edit.remove?[]:[next.name]:[v]):value===option?edit.remove?null:next.name:value;}listeners.forEach(fn=>fn({type:'schema',columns:clone().columns}));return clone().columns.find(c=>c.id===columnId)},
async updateCell(id,rowId,columnId,value){if(columnId==='name'&&!String(value).trim())throw Error('대표열 값은 필수입니다');view.rows.find(r=>r.id===rowId).cells[columnId]=value;return value},
async insertRow(){const row={id:'b',pos:1,cells:{name:'다른 행'}};view.rows.push(row);return row},
async deleteRow(id,rowId){view.rows=view.rows.filter(r=>r.id!==rowId)},
async deleteColumn(id,columnId){view.columns=view.columns.filter(c=>c.id!==columnId)},
async addColumn(id,name,type){if(view.columns.some(c=>c.name===name))throw Error('열 이름 중복');const col={id:'new'+view.columns.length,name,type};view.columns.push(col);return col}};
function Fixture(){const ctrl=useDatabaseView(api,'db');return <DatabaseTable ctrl={ctrl} onOpenPage={path=>window.openedPage=path}/>}
createRoot(document.getElementById('root')).render(<Fixture/>);`
  const { code, css } = await databaseFixture(source)
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, isMobile: width < 500, hasTouch: width < 500 })
      page.setDefaultTimeout(4000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://mew-db.test/**', route => route.fulfill(route.request().url().endsWith('/app.js')
        ? { contentType: 'text/javascript', body: code }
        : { contentType: 'text/html', body: `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script type="module" src="/app.js"></script></html>` }))
      await page.goto('http://mew-db.test/')
      const title = page.getByRole('textbox', { name: '제목', exact: true })
      await title.waitFor()
      assert.equal(await title.getAttribute('required'), '')
      const headers = page.locator('thead')
      assert.equal(await headers.getByText('×', { exact: true }).count(), 0)
      assert.equal(await headers.getByTitle('열 삭제', { exact: true }).count(), 0)
      await title.focus()
      await page.keyboard.press('Shift+F10')
      const menu = page.getByRole('menu', { name: '열 메뉴', exact: true })
      const cellMenu = page.getByRole('menu', { name: '셀 메뉴', exact: true })
      const removeRow = cellMenu.getByRole('menuitem', { name: '행 삭제', exact: true })
      const removeColumn = cellMenu.getByRole('menuitem', { name: '열 삭제', exact: true })
      assert.equal(await menu.count(), 0, 'cell keyboard menus do not change column types')
      await removeRow.waitFor()
      assert.equal(await removeColumn.count(), 0, 'the primary column is protected in the cell menu')
      await page.keyboard.press('Escape')
      assert.equal(await title.evaluate(el => el === el.ownerDocument.activeElement), true)
      await title.click({ button: 'right' })
      assert.equal(await menu.count(), 0, 'cell right-clicks do not change column types')
      await page.keyboard.press('Escape')
      const titleHeader = page.locator('thead th').first()
      await titleHeader.click({ button: 'right' })
      assert.deepEqual(await menu.getByRole('menuitemcheckbox').allTextContents(), ['텍스트', '페이지'])
      const deleteColumn = menu.getByRole('menuitem', { name: '열 삭제', exact: true })
      assert.equal(await deleteColumn.count(), 0, 'the primary column is protected')
      await page.screenshot({ path: `/tmp/mew-db-header-menu-${width}.png` })
      await page.keyboard.press('Escape')
      const typeButton = page.getByRole('button', { name: '제목 열 타입 변경', exact: true })
      await typeButton.focus()
      await page.keyboard.press('Shift+F10')
      await menu.waitFor()
      await page.keyboard.press('Escape')
      assert.equal(await typeButton.evaluate(el => el === el.ownerDocument.activeElement), true)

      await page.locator('thead th').nth(1).click({ button: 'right' })
      assert.equal(await menu.getByRole('menuitemcheckbox', { name: '페이지', exact: true }).count(), 0)
      await menu.getByRole('menuitemcheckbox', { name: '단일선택', exact: true }).click()
      await page.getByRole('combobox', { name: '상태', exact: true }).click()
      assert.equal(await page.getByRole('option').first().evaluate(el => el.getBoundingClientRect().height), width < 500 ? 24 : 20, 'single-select options use compact desktop and touch spacing')
      await page.getByRole('combobox', { name: '검색 또는 새 항목', exact: true }).fill('진행')
      await page.getByRole('option', { name: '“진행” 추가', exact: true }).click()
      assert.equal(await page.getByRole('combobox', { name: '상태', exact: true }).textContent(), '진행')
      await page.getByRole('combobox', { name: '상태', exact: true }).click()
      assert.equal(await page.getByRole('option', { name: '진행', exact: true }).getAttribute('aria-selected'), 'true')
      await page.keyboard.press('Escape')

      await page.locator('tbody').getByRole('button', { name: '태그', exact: true }).click()
      assert.equal(await page.getByRole('option').first().evaluate(el => el.getBoundingClientRect().height), width < 500 ? 24 : 20, 'multi-select options use the same compact spacing')
      await page.getByRole('option', { name: '문서', exact: true }).click()
      assert.equal(await page.getByRole('option', { name: '문서', exact: true }).getAttribute('aria-selected'), 'true')
      await page.getByRole('option', { name: '개발', exact: true }).click()
      assert.equal(await page.getByRole('option', { name: '개발', exact: true }).getAttribute('aria-selected'), 'false')
      await page.keyboard.press('Escape')
      assert.equal(await page.locator('tbody').getByRole('button', { name: '태그', exact: true }).textContent(), '문서')

      await page.locator('tbody').getByRole('button', { name: '태그', exact: true }).click()
      await page.getByRole('button', { name: '문서 색상', exact: true }).click()
      await page.getByRole('button', { name: '색상 12', exact: true }).click()
      await page.getByRole('button', { name: '문서 항목 편집', exact: true }).click()
      await page.getByRole('textbox', { name: '항목 이름', exact: true }).fill('문서화')
      await page.getByRole('textbox', { name: '항목 이름', exact: true }).press('Enter')
      await page.getByRole('option', { name: '문서화', exact: true }).waitFor()
      assert.equal(await page.locator('tbody .frontmatter-choice-tag').filter({ hasText: '문서화' }).evaluate(el => el.style.getPropertyValue('--option-hue')), '210')
      await page.getByRole('button', { name: '문서화 항목 삭제', exact: true }).click()
      await page.getByRole('option', { name: '문서화', exact: true }).waitFor({ state: 'detached' })
      assert.equal(await page.locator('tbody').getByRole('button', { name: '태그', exact: true }).textContent(), '선택')
      await page.keyboard.press('Escape')
      await page.getByRole('combobox', { name: '상태', exact: true }).click()
      await page.getByRole('button', { name: '진행 항목 편집', exact: true }).click()
      await page.getByRole('textbox', { name: '항목 이름', exact: true }).fill('진행 중')
      await page.getByRole('textbox', { name: '항목 이름', exact: true }).press('Enter')
      await page.getByRole('option', { name: '진행 중', exact: true }).waitFor()
      assert.equal(await page.getByRole('combobox', { name: '상태', exact: true }).textContent(), '진행 중')
      await page.getByRole('button', { name: '진행 중 항목 삭제', exact: true }).click()
      await page.getByRole('option', { name: '진행 중', exact: true }).waitFor({ state: 'detached' })
      assert.equal(await page.getByRole('combobox', { name: '상태', exact: true }).textContent(), '선택')
      await page.keyboard.press('Escape')

      await titleHeader.getByText('제목', { exact: true }).click({ button: 'right' })
      await menu.getByRole('menuitemcheckbox', { name: '페이지', exact: true }).click()
      await page.getByRole('button', { name: '송상훈 페이지 열기', exact: true }).click()
      assert.equal(await page.locator('body').evaluate(el => Reflect.get(el.ownerDocument.defaultView!, 'openedPage')), 'People/송상훈.md')
      assert.equal(await title.evaluate(input => {
        const cell = input.closest('td')!.getBoundingClientRect(), bounds = input.getBoundingClientRect()
        return bounds.left >= cell.left && bounds.right <= cell.right
      }), true, 'the page title input stays inside its own column')
      const pageButton = page.getByRole('button', { name: '송상훈 페이지 열기', exact: true })
      await pageButton.locator('svg path').click({ button: 'right' })
      assert.equal(await menu.count(), 0, 'page cells do not open column type menus')
      await removeRow.click()
      const confirmPageRow = page.getByRole('dialog', { name: '이 행과 하위 문서를 함께 삭제할까요?' })
      const confirmBox = (await confirmPageRow.boundingBox())!
      assert.ok(confirmBox.width <= 384 && confirmBox.height <= (width < 500 ? 140 : 130), `compact confirmation ${confirmBox.width}x${confirmBox.height}`)
      const cancelHeight = (await confirmPageRow.getByRole('button', { name: '취소', exact: true }).boundingBox())!.height
      assert.equal(cancelHeight, width < 500 ? 40 : 32, 'touch keeps a 40px target; mouse uses 32px')
      await confirmPageRow.getByRole('button', { name: '취소', exact: true }).click()
      assert.equal(await title.inputValue(), '송상훈')
      await typeButton.locator('svg path').click({ button: 'right' })
      await menu.waitFor()
      await page.keyboard.press('Escape')
      assert.equal(await typeButton.evaluate(el => el === el.ownerDocument.activeElement), true, 'header SVG context menus restore the enclosing button')
      await title.fill('')
      await title.press('Tab')
      await page.getByRole('alert').filter({ hasText: '대표열 값은 필수입니다' }).waitFor()
      assert.equal(await title.inputValue(), '송상훈', 'rejected edit reloads the saved primary value')
      assert.equal(await page.locator('.mew-database-table').count(), 1, 'failed edits keep the table available')
      await page.getByRole('button', { name: '제목 열 타입 변경', exact: true }).click()
      const bounds = await menu.boundingBox()
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width, 'type menu fits the viewport')
      assert.equal(await menu.getByRole('menuitemcheckbox', { name: '페이지', exact: true }).getAttribute('aria-checked'), 'true')
      await menu.getByRole('menuitemcheckbox', { name: '텍스트', exact: true }).click()
      await page.getByRole('button', { name: '송상훈 페이지 열기', exact: true }).waitFor({ state: 'detached' })
      assert.equal(await title.inputValue(), '송상훈', 'page-to-text conversion keeps the primary value')
      for (const name of ['텍스트', '텍스트 2']) {
        await page.getByRole('button', { name: '열 추가', exact: true }).click()
        await page.getByRole('menu', { name: '열 추가', exact: true }).getByRole('menuitem', { name: '텍스트', exact: true }).click()
        await page.locator('thead').getByRole('button', { name, exact: true }).waitFor()
      }
      assert.equal(await page.locator('select, datalist').count(), 0)
      const statusType = headers.getByRole('button', { name: '상태 열 타입 변경', exact: true })
      await statusType.click()
      await menu.waitFor()
      assert.equal(await deleteColumn.count(), 0, 'clicking the type icon does not offer column deletion')
      await page.keyboard.press('Escape')
      await statusType.press('Shift+F10')
      await deleteColumn.waitFor()
      await page.keyboard.press('Escape')
      await statusType.click({ button: 'right' })
      await deleteColumn.click()
      await statusType.waitFor({ state: 'detached' })
      assert.deepEqual(await headers.locator('[data-db-cell-editor]').allTextContents(), ['제목', '태그', '텍스트', '텍스트 2'])
      await page.getByRole('button', { name: '행 추가', exact: true }).click()
      const secondRowCell = page.locator('tbody tr').nth(1).getByRole('textbox', { name: '텍스트 2', exact: true })
      await secondRowCell.click({ button: 'right' })
      await removeColumn.click()
      await headers.getByText('텍스트 2', { exact: true }).waitFor({ state: 'detached' })
      assert.deepEqual(await headers.locator('[data-db-cell-editor]').allTextContents(), ['제목', '태그', '텍스트'])
      await page.locator('tbody tr').nth(1).getByRole('textbox', { name: '텍스트', exact: true }).press('ContextMenu')
      await removeRow.click()
      const confirmRow = page.getByRole('dialog', { name: '항목을 삭제할까요?' })
      assert.ok(await confirmRow.getByText('다른 행', { exact: true }).isVisible())
      await confirmRow.getByRole('button', { name: '삭제', exact: true }).click()
      await page.locator('tbody tr').nth(1).waitFor({ state: 'detached' })
      assert.equal(await title.inputValue(), '송상훈')
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})

test('empty database headers allow type changes while read-only and busy headers block them', { timeout: 30_000 }, async () => {
  const source = `import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {DatabaseTable} from ${JSON.stringify(path.join(root, 'packages/editor/src/database/DatabaseTable.tsx'))};
function Fixture(){const [mode,setMode]=React.useState('editable');const [type,setType]=React.useState('text');
const ctrl={view:{id:'empty',title:'Empty',kind:'managed',columns:[{id:'name',name:'Title',type}],rows:[]},editable:mode!=='readonly',changingColumn:mode==='busy'?'name':null,loading:false,error:null,setTitleDraft(){},renameTitle(){},changeColumnType(id,value){setType(value)}};
return <>{['editable','readonly','busy'].map(value=><button key={value} onClick={()=>setMode(value)}>{value}</button>)}<DatabaseTable ctrl={ctrl}/></>}
createRoot(document.getElementById('root')).render(<Fixture/>);`
  const { code, css } = await databaseFixture(source)
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, isMobile: width < 500, hasTouch: width < 500 })
      page.setDefaultTimeout(4000)
      await page.route('http://mew-db.test/**', route => route.fulfill(route.request().url().endsWith('/app.js')
        ? { contentType: 'text/javascript', body: code }
        : { contentType: 'text/html', body: `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script type="module" src="/app.js"></script></html>` }))
      await page.goto('http://mew-db.test/')
      const header = page.locator('thead th').first()
      const menu = page.getByRole('menu', { name: '열 메뉴', exact: true })
      await header.click({ button: 'right' })
      assert.deepEqual(await menu.getByRole('menuitemcheckbox').allTextContents(), ['텍스트', '페이지'])
      await menu.getByRole('menuitemcheckbox', { name: '페이지', exact: true }).click()
      const typeButton = header.getByRole('button', { name: 'Title 열 타입 변경', exact: true })
      await typeButton.focus()
      await typeButton.press('ContextMenu')
      assert.equal(await menu.getByRole('menuitemcheckbox', { name: '페이지', exact: true }).getAttribute('aria-checked'), 'true')
      await page.keyboard.press('Escape')
      for (const mode of ['readonly', 'busy']) {
        await page.getByRole('button', { name: mode, exact: true }).click()
        assert.equal(await typeButton.isDisabled(), true)
        if (mode === 'busy') {
          assert.equal(await page.getByRole('button', { name: '행 추가', exact: true }).isDisabled(), true)
          assert.equal(await page.getByRole('button', { name: '열 추가', exact: true }).isDisabled(), true)
        }
        await header.click({ button: 'right' })
        assert.equal(await menu.count(), 0, `${mode}: no type menu on right-click`)
        await header.focus()
        await header.press('Shift+F10')
        assert.equal(await menu.count(), 0, `${mode}: no keyboard type menu`)
      }
      await page.getByRole('button', { name: 'editable', exact: true }).click()
      await typeButton.click()
      await menu.getByRole('menuitemcheckbox', { name: '텍스트', exact: true }).click()
      await header.click({ button: 'right' })
      assert.equal(await menu.getByRole('menuitemcheckbox', { name: '텍스트', exact: true }).getAttribute('aria-checked'), 'true')
      await page.close()
    }
  } finally { await browser.close() }
})

test('database arrows navigate title, headers and visible cells without changing values or escaping the table', { timeout: 45_000 }, async () => {
  const source = `import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {DatabaseCollection} from ${JSON.stringify(path.join(root, 'packages/editor/src/database/DatabaseCollection.tsx'))};
const columns=[{id:'name',name:'Name',type:'page'},{id:'note',name:'Note',type:'text'},{id:'count',name:'Count',type:'number'},{id:'status',name:'Status',type:'select',options:['Draft','Done']},{id:'tags',name:'Tags',type:'multi_select',options:['One','Two']},{id:'done',name:'Done',type:'checkbox'},{id:'date',name:'Date',type:'date'}];
const initialRows=[{id:'a',pagePath:'Records/Zulu.md',cells:{name:'Zulu',note:'First note',count:7,status:'Draft',tags:['One'],done:false,date:'2026-10-30'}},{id:'b',pagePath:'Records/Alpha.md',cells:{name:'Alpha',note:'Second note',count:9,status:'Done',tags:['Two'],done:true,date:'2026-10-31'}}];
window.commits=[];window.opened=[];
function Fixture(){const [readonly,setReadonly]=React.useState(false),[empty,setEmpty]=React.useState(false),[title,setTitle]=React.useState('Records'),[cols,setColumns]=React.useState(columns),[rows,setRows]=React.useState(initialRows);
const ctrl={view:{id:'navigation',title,kind:'managed',columns:cols,rows:empty?[]:rows},editable:!readonly,loading:false,error:null,setTitleDraft:setTitle,renameTitle(value){window.commits.push({title:value})},renameColumn(id,name){setColumns(cols=>cols.map(col=>col.id===id?{...col,name}:col))},localCell(rowId,columnId,value){setRows(rows=>rows.map(row=>row.id===rowId?{...row,cells:{...row.cells,[columnId]:value}}:row))},commitCell(rowId,columnId,value){window.commits.push({rowId,columnId,value})},addRow(){}};
return <><button onClick={()=>setReadonly(value=>!value)}>Read only</button><button onClick={()=>setEmpty(value=>!value)}>Empty</button><button onClick={()=>setColumns(cols=>cols.slice(0,-1))}>Remove last column</button><div id="first"><DatabaseCollection ctrl={ctrl} onOpenPage={path=>window.opened.push(path)} onConvertToTable={()=>window.converted=true}/></div><div id="second"><DatabaseCollection ctrl={ctrl}/></div></>}
createRoot(document.getElementById('root')).render(<Fixture/>);`
  const { code, css } = await databaseFixture(source)
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) for (const theme of ['dark', 'light']) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, isMobile: width < 500, hasTouch: width < 500 })
      page.setDefaultTimeout(4000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://mew-db.test/**', route => route.fulfill(route.request().url().endsWith('/app.js')
        ? { contentType: 'text/javascript', body: code }
        : { contentType: 'text/html', body: `<!doctype html><html class="${theme}" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script type="module" src="/app.js"></script></html>` }))
      await page.goto('http://mew-db.test/')
      const first = page.locator('#first'), table = first.locator('.mew-database-table')
      const title = first.locator('[data-db-title-cell]'), headers = table.locator('thead th[data-db-cell]')
      const cell = (row: number, column: number) => table.locator('tbody tr').nth(row).locator('td[data-db-cell]').nth(column)
      const focused = async (locator: ReturnType<typeof page.locator>) => {
        await page.waitForFunction(el => el === el?.ownerDocument.activeElement, await locator.elementHandle())
      }
      const arrow = async (key: string, destination: ReturnType<typeof page.locator>) => {
        await page.keyboard.press(key)
        const input = destination.locator('input:not(:disabled):not([readonly]):not([type="checkbox"])')
        await focused(await input.count() ? input : destination)
      }
      await title.getByRole('textbox').focus()
      await arrow('ArrowDown', headers.nth(0))
      await arrow('ArrowDown', cell(0, 0))
      await page.keyboard.press('End')
      await page.keyboard.type('!')
      assert.equal(await cell(0, 0).getByRole('textbox').inputValue(), 'Zulu!', 'page titles accept typing immediately after navigation')
      assert.deepEqual(await page.evaluate('window.opened'), [], 'navigation to a page title does not open the page')
      await page.keyboard.press('Backspace')
      await arrow('ArrowRight', cell(0, 1))
      await arrow('ArrowDown', cell(1, 1))
      await arrow('ArrowDown', cell(1, 1))
      await arrow('ArrowUp', cell(0, 1))
      await arrow('ArrowUp', headers.nth(1))
      await arrow('ArrowUp', title)
      await arrow('ArrowUp', title)
      await arrow('ArrowRight', title)
      await arrow('ArrowDown', headers.nth(1))
      await arrow('ArrowLeft', headers.nth(0))
      await arrow('ArrowLeft', headers.nth(0))
      await page.keyboard.press('Shift+F10')
      await page.getByRole('menu', { name: '열 메뉴', exact: true }).waitFor()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Escape')
      await focused(headers.nth(0))
      await arrow('ArrowRight', headers.nth(1))
      const noteHeader = headers.nth(1)
      const nameButton = noteHeader.getByRole('button', { name: 'Note', exact: true })
      const headerInput = noteHeader.getByRole('textbox')
      const headerControls = [
        noteHeader.getByRole('button', { name: 'Note 열 타입 변경', exact: true }),
      ]
      const headerLayout = async (nameSlot: typeof nameButton) => {
        const header = (await noteHeader.boundingBox())!
        const slots = await Promise.all([nameSlot, ...headerControls].map(async control => {
          assert.ok(await control.isVisible(), 'the name and type controls stay in the header')
          const box = (await control.boundingBox())!
          return { left: box.x - header.x, width: box.width }
        }))
        return { width: header.width, height: header.height, slots }
      }
      const layoutBeforeRename = await headerLayout(nameButton)
      await page.keyboard.press('Enter')
      await headerInput.waitFor()
      await focused(headerInput)
      assert.deepEqual(await headerLayout(headerInput), layoutBeforeRename, 'renaming uses only the existing name slot')
      await headerInput.fill('A draft name much wider than the original field label')
      assert.deepEqual(await headerLayout(headerInput), layoutBeforeRename, 'typing stays within the name slot')
      await headerInput.fill('Memo')
      await page.keyboard.press('ArrowDown')
      await focused(cell(0, 1).getByRole('textbox'))
      const savedName = noteHeader.getByRole('button', { name: 'Memo', exact: true })
      if (width < 500) await savedName.tap()
      else await savedName.click()
      await headerInput.waitFor()
      assert.equal(await headerInput.inputValue(), 'Memo')
      assert.equal(await noteHeader.getByTitle('열 삭제', { exact: true }).count(), 0, 'renaming has no inline delete button')
      await headerInput.fill('Canceled')
      await headerInput.press('Escape')
      await headers.nth(1).getByRole('button', { name: 'Memo', exact: true }).waitFor()
      await focused(headers.nth(1))
      await page.keyboard.press('F2')
      await headerInput.press('Enter')
      await focused(headers.nth(1))
      await arrow('ArrowDown', cell(0, 1))

      const note = cell(0, 1).getByRole('textbox')
      await focused(note)
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.type('Edited note')
      assert.equal(await note.inputValue(), 'Edited note', 'arrow navigation allows typing without a click or edit key')
      await note.dispatchEvent('keydown', { key: 'ArrowDown', isComposing: true, bubbles: true })
      await focused(note)
      await note.press('Enter')
      await focused(cell(0, 1))
      await page.keyboard.press('F2')
      await focused(note)
      await note.evaluate(el => el.setSelectionRange(3, 3))
      await page.keyboard.press('ArrowRight')
      await focused(note)
      assert.equal(await note.evaluate(el => el.selectionStart), 4)
      await note.press('Shift+ArrowLeft')
      await focused(note)
      assert.notEqual(await note.evaluate(el => el.selectionStart), await note.evaluate(el => el.selectionEnd))
      await note.evaluate(el => el.setSelectionRange(0, 0))
      await arrow('ArrowLeft', cell(0, 0))
      await page.keyboard.press('End')
      await arrow('ArrowRight', cell(0, 1))
      await note.evaluate(el => el.setSelectionRange(el.value.length, el.value.length))
      await arrow('ArrowRight', cell(0, 2))
      assert.ok((await page.evaluate('window.commits') as { value?: string }[]).some(commit => commit.value === 'Edited note'), 'navigation blurs and saves the edited cell')
      const number = cell(0, 2).getByRole('textbox')
      await focused(number)
      assert.equal(await number.getAttribute('inputmode'), 'decimal')
      await number.evaluate(el => el.setSelectionRange(0, 0))
      await arrow('ArrowLeft', cell(0, 1))
      await page.keyboard.press('End')
      await arrow('ArrowRight', cell(0, 2))
      await number.evaluate(el => el.setSelectionRange(el.value.length, el.value.length))
      await arrow('ArrowRight', cell(0, 3))
      await arrow('ArrowLeft', cell(0, 2))
      await number.focus()
      await arrow('ArrowDown', cell(1, 2))
      assert.equal(await number.inputValue(), '7', 'up/down navigation does not increment numbers')
      await cell(0, 0).focus()
      await page.keyboard.press('Enter')
      await focused(cell(0, 0).getByRole('textbox'))
      assert.deepEqual(await page.evaluate('window.opened'), [], 'editing page titles does not open the page')
      await page.keyboard.press('Escape')
      await focused(cell(0, 0))

      await cell(0, 3).focus()
      await arrow('ArrowDown', cell(1, 3))
      await arrow('ArrowUp', cell(0, 3))
      assert.equal(await cell(0, 3).getByRole('combobox').textContent(), 'Draft', 'grid arrows do not change selections')
      await page.keyboard.press('Enter')
      const choice = page.getByRole('dialog', { name: 'Status', exact: true })
      await choice.waitFor()
      const search = choice.getByRole('combobox')
      await search.focus()
      await search.press('ArrowDown')
      await focused(search)
      await search.press('Enter')
      await choice.waitFor({ state: 'detached' })
      assert.equal(await cell(0, 3).getByRole('combobox').textContent(), 'Draft')
      await focused(cell(0, 3).getByRole('combobox'))
      await page.keyboard.press('Escape')
      await focused(cell(0, 3))
      await arrow('ArrowRight', cell(0, 4))
      await page.keyboard.press('Enter')
      await page.getByRole('dialog', { name: 'Tags', exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      await focused(cell(0, 4))
      await arrow('ArrowRight', cell(0, 5))
      await page.keyboard.press('Enter')
      assert.equal(await cell(0, 5).getByRole('checkbox').isChecked(), true)
      await arrow('ArrowLeft', cell(0, 4))
      await arrow('ArrowRight', cell(0, 5))
      await arrow('ArrowRight', cell(0, 6))
      await arrow('ArrowRight', cell(0, 6))
      const scroller = table.locator('..')
      if (width < 500) assert.ok(await scroller.evaluate(el => el.scrollLeft) > 0, 'navigation reveals columns inside the table scroller')
      await page.screenshot({ path: `/tmp/mew-db-navigation-${width}-${theme}.png` })
      await page.keyboard.press('F2')
      const date = cell(0, 6).locator('input')
      await focused(date)
      await arrow('ArrowDown', cell(1, 6))
      assert.equal(await date.inputValue(), '2026-10-30')
      await cell(0, 1).focus()
      await cell(0, 1).dispatchEvent('keydown', { key: 'ArrowDown', isComposing: true, bubbles: true })
      await focused(cell(0, 1))
      await page.keyboard.press('Control+ArrowDown')
      await focused(cell(0, 1))

      await first.getByRole('button', { name: '정렬', exact: true }).click()
      await page.getByRole('menu', { name: '정렬', exact: true }).getByRole('menuitemcheckbox', { name: 'Name', exact: true }).click()
      await page.keyboard.press('Escape')
      assert.equal(await cell(0, 0).getByRole('textbox').inputValue(), 'Alpha')
      await headers.nth(0).focus()
      await arrow('ArrowDown', cell(0, 0))
      await arrow('ArrowDown', cell(1, 0))
      assert.equal(await cell(1, 0).getByRole('textbox').inputValue(), 'Zulu', 'navigation follows displayed sorting')
      await first.getByRole('button', { name: '검색', exact: true }).click()
      await first.getByRole('textbox', { name: '데이터베이스 검색', exact: true }).fill('Alpha')
      await headers.nth(0).focus()
      await arrow('ArrowDown', cell(0, 0))
      await arrow('ArrowDown', cell(0, 0))
      assert.equal(await table.locator('tbody tr').count(), 1, 'navigation follows filtered rows')
      await first.getByRole('button', { name: '검색', exact: true }).click()
      await page.getByRole('button', { name: 'Empty', exact: true }).click()
      await headers.nth(2).focus()
      await arrow('ArrowDown', headers.nth(2))
      await arrow('ArrowUp', title)
      await arrow('ArrowDown', headers.nth(2))
      await page.getByRole('button', { name: 'Empty', exact: true }).click()
      await page.getByRole('button', { name: 'Read only', exact: true }).click()
      await title.focus()
      await arrow('ArrowDown', headers.nth(2))
      await arrow('ArrowDown', cell(0, 2))
      await arrow('ArrowLeft', cell(0, 1))
      await arrow('ArrowUp', headers.nth(1))
      await headers.nth(0).focus()
      await arrow('ArrowDown', cell(0, 0))
      await page.keyboard.press('Enter')
      assert.deepEqual(await page.evaluate('window.opened'), ['Records/Alpha.md'], 'read-only page cells retain page opening')
      await cell(0, 6).focus()
      await arrow('ArrowUp', headers.nth(6))
      await arrow('ArrowUp', title)
      await page.getByRole('button', { name: 'Remove last column', exact: true }).click()
      await title.focus()
      await arrow('ArrowDown', headers.nth(5))
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})

test('date cells fit localized dates without clipping or excess right margin', { timeout: 30_000 }, async () => {
  const source = `import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {DatabaseTable} from ${JSON.stringify(path.join(root, 'packages/editor/src/database/DatabaseTable.tsx'))};
import {DatabaseRowDialog} from ${JSON.stringify(path.join(root, 'packages/editor/src/database/DatabaseRowDialog.tsx'))};
const initial={id:'diary',title:'Diary',columns:[
  {id:'title',name:'제목',type:'page',options:[],optionColors:{}},
  {id:'date',name:'날짜',type:'date',options:[],optionColors:{}},
],rows:[
  {id:'r1',cells:{title:'첫 기록',date:'2025-12-31'}},
  {id:'r2',cells:{title:'둘째 기록',date:'2026-11-30'}},
  {id:'r3',cells:{title:'셋째 기록',date:''}},
]};
function Fixture(){
  const [rows,setRows]=React.useState(initial.rows);
  const [open,setOpen]=React.useState(false);
  const ctrl={
    view:{...initial,rows},editable:true,loading:false,error:null,changingColumn:false,columnMenu:null,setColumnMenu(){},
    localCell(rowId,colId,val){setRows(rs=>rs.map(r=>r.id===rowId?{...r,cells:{...r.cells,[colId]:val}}:r));},
    commitCell(rowId,colId,val){window.committed.push([rowId,colId,val]);},
    addRow(){},addColumn(){},deleteRow(){},deleteColumn(){},renameColumn(){},changeColumnType(){},renameDatabase(){},updateColumnOptions(){},editColumnOption(){},
  };
  return <><button onClick={()=>setOpen(true)}>Details</button><DatabaseTable ctrl={ctrl}/>{open&&<DatabaseRowDialog ctrl={ctrl} row={rows[0]} onClose={()=>setOpen(false)}/>}</>;
}
window.committed=[];
createRoot(document.getElementById('root')).render(<Fixture/>);`
  const { code, css } = await databaseFixture(source)
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) for (const theme of ['dark', 'light']) {
      const context = await browser.newContext({ viewport: { width, height: 800 }, isMobile: width < 500, hasTouch: width < 500 })
      const page = await context.newPage()
      page.setDefaultTimeout(4000)
      const errors: string[] = []
      page.on('pageerror', err => errors.push(err.message))
      await page.route('http://mew-date.test/**', route => route.fulfill(route.request().url().endsWith('/app.js')
        ? { contentType: 'text/javascript', body: code }
        : { contentType: 'text/html', body: `<!doctype html><html lang="ko" class="${theme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><body class="bg-surface-deep text-ink"><div id="root"></div><script type="module" src="/app.js"></script></body></html>` }))
      await page.goto('http://mew-date.test/')
      await page.locator('.mew-database-table input[type="date"]').first().waitFor()

      const titleCenters = await page.locator('tbody td:first-child input').evaluateAll(inputs =>
        inputs.map(input => {
          const { top, height } = input.getBoundingClientRect()
          return top + height / 2
        }))
      const cdp = await context.newCDPSession(page)
      await cdp.send('DOM.enable')
      const { root: doc } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true })
      type ShadowBoxes = { inputRight: number; editWidth: number; editRight: number; fieldsWidth: number; fieldsRight: number; indicatorLeft: number; indicatorRight: number }
      const dateInputs: ShadowBoxes[] = []
      type DomNode = { nodeId: number; localName?: string; attributes?: string[]; children?: DomNode[]; shadowRoots?: DomNode[] }
      const findDateInputs = (node: DomNode) => {
        const clsIdx = node.attributes?.indexOf('class') ?? -1
        const cls = clsIdx >= 0 ? node.attributes![clsIdx + 1] : ''
        if (node.localName === 'input' && cls.split(/\s+/).includes('mew-db-date')) return [node]
        const found: DomNode[] = []
        for (const child of node.children ?? []) found.push(...findDateInputs(child))
        for (const sr of node.shadowRoots ?? []) found.push(...findDateInputs(sr))
        return found
      }
      const findPseudo = (node: DomNode, target: string): DomNode | null => {
        const pseudoIdx = node.attributes?.indexOf('pseudo') ?? -1
        if (pseudoIdx >= 0 && node.attributes?.[pseudoIdx + 1] === target) return node
        for (const child of node.children ?? []) { const hit = findPseudo(child, target); if (hit) return hit }
        for (const sr of node.shadowRoots ?? []) { const hit = findPseudo(sr, target); if (hit) return hit }
        return null
      }
      for (const node of findDateInputs(doc as DomNode)) {
        const inputBox = (await cdp.send('DOM.getBoxModel', { nodeId: node.nodeId })).model
        const edit = findPseudo(node, '-webkit-datetime-edit')!
        const fields = findPseudo(node, '-webkit-datetime-edit-fields-wrapper')!
        const indicator = findPseudo(node, '-webkit-calendar-picker-indicator')!
        const editBox = (await cdp.send('DOM.getBoxModel', { nodeId: edit.nodeId })).model
        const fieldsBox = (await cdp.send('DOM.getBoxModel', { nodeId: fields.nodeId })).model
        const indicatorBox = (await cdp.send('DOM.getBoxModel', { nodeId: indicator.nodeId })).model
        const titleCenter = titleCenters[dateInputs.length]
        for (const box of [fieldsBox.content, indicatorBox.content]) {
          assert.ok(Math.abs((box[1] + box[5]) / 2 - titleCenter) <= 0.5, 'date fields and picker align with the page title')
        }
        dateInputs.push({
          inputRight: inputBox.border[2],
          editWidth: editBox.content[2] - editBox.content[0],
          editRight: editBox.content[2],
          fieldsWidth: fieldsBox.content[2] - fieldsBox.content[0],
          fieldsRight: fieldsBox.content[2],
          indicatorLeft: indicatorBox.border[0],
          indicatorRight: indicatorBox.border[2],
        })
      }
      assert.equal(dateInputs.length, 3)
      for (const box of dateInputs) {
        assert.ok(box.fieldsRight <= box.editRight + 0.5, 'date fields fit inside datetime-edit without right-side clipping')
        assert.ok(box.editWidth - box.fieldsWidth <= 1, 'datetime-edit does not leave excess internal trailing space')
        assert.ok(box.indicatorLeft >= box.fieldsRight - 0.5, 'picker indicator sits after date fields without overlapping')
        assert.ok(box.inputRight - box.indicatorRight <= 4.5, 'right padding after the picker indicator stays compact')
      }

      const metrics = await page.locator('.mew-database-table').evaluate(table => {
        const rows = [...table.querySelectorAll('tbody tr')].map(tr => tr.getBoundingClientRect().height)
        const cell = table.querySelector('tbody tr:first-child td:last-child')!
        const input = cell.querySelector('input[type="date"]')!
        return {
          rows,
          cellRightGap: cell.getBoundingClientRect().right - input.getBoundingClientRect().right,
          inputPaddingRight: table.ownerDocument.defaultView!.getComputedStyle(input).paddingRight,
        }
      })
      assert.equal(metrics.rows[0], width < 500 ? 35 : 31, 'populated date rows keep standard compact row height')
      assert.equal(metrics.inputPaddingRight, '4px')
      assert.ok(metrics.cellRightGap <= 2.5)

      const firstDate = page.locator('.mew-database-table input[type="date"]').first()
      await firstDate.fill('2026-12-05')
      await firstDate.press('Enter')
      assert.deepEqual(await page.locator('.mew-database-table').evaluate(() => (globalThis as { committed?: unknown[] }).committed), [['r1', 'date', '2026-12-05']])

      await page.getByRole('button', { name: 'Details', exact: true }).click()
      const dialogDate = page.getByRole('dialog').locator('input[type="date"]')
      await dialogDate.waitFor()
      assert.equal(await dialogDate.inputValue(), '2026-12-05')

      assert.deepEqual(errors, [])
      await context.close()
    }
  } finally { await browser.close() }
})

