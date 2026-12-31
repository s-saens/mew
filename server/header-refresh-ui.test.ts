import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')

test('top bar refresh button sits immediately left of the hamburger menu and reloads the page', async () => {
  const app = await fs.readFile(path.join(root, 'src/App.tsx'), 'utf8')
  const refreshIndex = app.indexOf('data-header-refresh')
  const menuIndex = app.indexOf('<HeaderMenu items={headerMenuItems}')
  assert.ok(refreshIndex > 0, 'refresh button is rendered')
  assert.ok(menuIndex > refreshIndex, 'refresh button is rendered before the hamburger menu')
  const between = app.slice(refreshIndex, menuIndex)
  assert.ok(!between.includes('<HeaderMenu'), 'no other header menu between refresh and hamburger')
  assert.match(app.slice(refreshIndex - 400, refreshIndex), /aria-label=\{t\('common\.refresh'\)\}/)
  assert.match(app.slice(refreshIndex - 400, menuIndex), /onClick=\{\(\) => window\.location\.reload\(\)\}/)
})

test('hamburger menu offers app installation directly above updates', async () => {
  const app = await fs.readFile(path.join(root, 'src/App.tsx'), 'utf8')
  assert.match(app, /\.\.\.\(appInstall\.install \? \[\{ id: 'install-app', group: 'mew'[^\n]*\n\s*\.\.\.\(caps\.system \? \[\{ id: 'mew-update'/)
})
