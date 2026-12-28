import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { compile } from '@tailwindcss/node'
import { selectedPillTab, selectedTab, unselectedPillTab, unselectedTab } from '../../packages/ui/src/tab-styles.ts'
import { applyThemePalette, THEME_PRESETS } from './theme-color.ts'
import { connectTestBrowser } from '../../server/test-browser.ts'

test('selected tabs are brighter than unselected tabs in every preset', async () => {
  const src = path.resolve(import.meta.dirname, '..')
  const styles = { docked: [selectedTab, unselectedTab], pill: [selectedPillTab, unselectedPillTab] }
  const compiler = await compile(await fs.readFile(path.join(src, 'index.css'), 'utf8'), { base: src, onDependency() {} })
  const css = compiler.build(Object.values(styles).flat().join(' ').split(' '))
  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage()
    await page.setContent(`<style>${css}</style><canvas width="1" height="1"></canvas>${Object.entries(styles).map(([kind, [on, off]]) => `<i id="${kind}-on" class="${on}"></i><i id="${kind}-off" class="${off}"></i>`).join('')}`)
    for (const { id, palette } of THEME_PRESETS) {
      const tokens: Record<string, string> = {}, classes = new Set<string>()
      applyThemePalette(palette, { style: { setProperty: (name: string, value: string) => { tokens[name] = value } }, classList: { toggle: (name: string, on: boolean) => { if (on) classes.add(name) } } } as never)
      await page.locator('html').evaluate((el, { tokens, name }) => {
        el.className = name
        for (const [token, value] of Object.entries(tokens)) el.style.setProperty(token, value)
      }, { tokens, name: [...classes].join(' ') })
      const level = (selector: string) => page.locator(selector).evaluate(el => {
        const view = el.ownerDocument.defaultView!, context = el.ownerDocument.querySelector('canvas')!.getContext('2d')!
        for (const color of [view.getComputedStyle(el.ownerDocument.documentElement).getPropertyValue('--color-surface-deep'), view.getComputedStyle(el).backgroundColor]) { context.fillStyle = color; context.fillRect(0, 0, 1, 1) }
        return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).reduce((sum, value) => sum + value)
      })
      for (const kind of Object.keys(styles)) assert.ok(await level(`#${kind}-on`) > await level(`#${kind}-off`), `${id}: ${kind}`)
    }
  } finally { await browser.close() }
})
