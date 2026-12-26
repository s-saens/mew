import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('a focused panel draws its frame above positioned content without moving the panel', async () => {
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build(['absolute'])
  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 300 } })
    await page.setContent(`<style>${css}</style><div class="mew-panel-surface absolute" tabindex="-1" style="inset:20px"><div style="position:relative;z-index:5;height:100%;background:#000"></div></div>`)
    const panel = page.locator('.mew-panel-surface')
    await panel.focus()
    const frame = await panel.evaluate(element => {
      const win = element.ownerDocument.defaultView!
      const own = win.getComputedStyle(element), after = win.getComputedStyle(element, '::after')
      return [own.position, own.outlineStyle, after.zIndex, after.borderTopWidth, after.pointerEvents]
    })
    assert.deepEqual(frame, ['absolute', 'none', '50', '1px', 'none'])
    const pixel = await page.screenshot({ clip: { x: 20, y: 100, width: 1, height: 1 } })
    await panel.evaluate(element => element.blur())
    assert.notDeepEqual(await page.screenshot({ clip: { x: 20, y: 100, width: 1, height: 1 } }), pixel)
  } finally {
    await browser.close()
  }
})
