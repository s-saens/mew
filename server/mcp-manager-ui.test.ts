import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'
import type { HarnessInventory, HarnessMutation } from '../shared/agent-harness.ts'
import type { McpManagedServer, McpManagementInventory, McpManagementMutation } from '../shared/mcp-management.ts'

const root = path.resolve(import.meta.dirname, '..')
function contrast(foreground: string, background: string) {
  const luminance = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).map(value => { const channel = Number(value) / (color.startsWith('color(') ? 1 : 255); return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4 }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0)
  const a = luminance(foreground), b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}
test('MCP manager sorts connections by what they need, protects drafts and keeps native originals on desktop/mobile', { timeout: 90000 }, async t => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentHarnessButtons} from '${root}/src/components/agent-harness-modal.tsx';
createRoot(document.getElementById('root')).render(<AgentHarnessButtons cwd="/project"/>);`
  const bundle = await build({ input: 'virtual:mcp-manager.tsx', write: false, platform: 'browser', onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) }, output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'mcp-manager-fixture',
    resolveId(id) { if (id === 'virtual:mcp-manager.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' },
    load(id) { if (id === 'virtual:mcp-manager.tsx') return source; if (id === 'virtual:style') return '' },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const content = (await Promise.all(['src/components/agent-settings-list.tsx', 'src/components/agent-panel-popup.tsx', 'src/components/mcp-manager.tsx', 'src/components/agent-usage-select.tsx', 'src/components/mcp-manager-fields.tsx', 'src/components/agent-harness-modal.tsx', 'src/components/shared-mcp-connection.tsx', 'packages/ui/src/select-field.tsx'].map(file => fs.readFile(path.join(root, file), 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  await fs.mkdir('/tmp/mew-mcp-manager-review', { recursive: true })
  for (const width of [1200, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, locale: 'ko-KR', hasTouch: width < 768, isMobile: width < 768, reducedMotion: 'reduce' })
    page.setDefaultTimeout(5000)
    const errors: string[] = [], mutations: McpManagementMutation[] = [], nativeMutations: HarnessMutation[] = [], connectionActions: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const usage = (enabled = true) => ({ common: enabled, project: null, enabled })
    const makeServer = (name: string, groupId: string | null, enabled = true): McpManagedServer => ({ name, endpoint: groupId === 'cloudflare' ? `https://${name}.mcp.cloudflare.com/mcp` : 'https://example.com/mcp', transport: 'http', groupId, inferredGroup: !!groupId, usage: usage(enabled), effectiveEnabled: enabled, connection: { status: name === 'bindings' ? 'needs_auth' : name === 'builds' ? 'error' : 'connected' } })
    const inventory: McpManagementInventory = {
      canManage: true, revision: { registry: 'registry', common: 'common', project: 'project' }, projectRoot: '/project',
      groups: [{ id: 'cloudflare', name: 'Cloudflare', suggested: true, usage: usage(), members: ['bindings', 'builds'], enabledCount: 1 }],
      servers: [makeServer('bindings', 'cloudflare'), makeServer('builds', 'cloudflare', false), makeServer('search', null)],
      cloudflare: { url: 'https://mcp.cloudflare.com/mcp', existingUnified: null, suggestedName: 'cloudflare-api', candidates: [{ name: 'bindings', endpoint: 'https://bindings.mcp.cloudflare.com/mcp', unified: false, effectiveEnabled: true }, { name: 'builds', endpoint: 'https://builds.mcp.cloudflare.com/mcp', unified: false, effectiveEnabled: false }] },
    }
    const harness: HarnessInventory = {
      canManageSharedMcp: true,
      scopes: [{ id: 'mew', label: 'Mew', path: 'Mew installation', global: true }, { id: 'global', label: '전역', path: '/home/test', global: true }],
      agents: [{ id: 'mew', label: 'Mew' }, { id: 'claude', label: 'Claude' }],
      locations: [{ id: 'mew-mcp', kind: 'mcp', agent: 'mew', scope: 'mew', label: 'Mew', path: 'Mew account MCP', writable: true }, { id: 'native', kind: 'mcp', agent: 'claude', scope: 'global', label: 'Claude', path: '/home/test/.claude.json', writable: true }],
      items: [{ id: 'external-cloud', location: 'native', name: 'cloudflare-native', description: 'External Cloudflare MCP', path: '/home/test/.claude.json', writable: true }], warnings: [],
    }
    let nativeScans = 0
    let failCreate = false, connectionStatus: 'connected' | 'needs_auth' | 'disconnected' = 'needs_auth'
    function recalculate() {
      for (const group of inventory.groups) {
        group.members = inventory.servers.filter(server => server.groupId === group.id).map(server => server.name)
        group.usage.enabled = group.usage.project ?? group.usage.common
      }
      for (const server of inventory.servers) { server.usage.enabled = server.usage.project ?? server.usage.common; server.effectiveEnabled = server.usage.enabled && (inventory.groups.find(group => group.id === server.groupId)?.usage.enabled ?? true) }
      for (const group of inventory.groups) group.enabledCount = inventory.servers.filter(server => server.groupId === group.id && server.effectiveEnabled).length
    }
    await page.route('http://mew-mcp-manager.test/**', async route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      if (url.pathname === '/api/agent/mcp-management') {
        if (route.request().method() === 'POST') {
          const value = route.request().postDataJSON() as McpManagementMutation
          mutations.push(value)
          if (value.action === 'create-server') {
            if (failCreate) { failCreate = false; return route.fulfill({ status: 409, json: { error: '이름이 이미 있습니다. 다른 이름을 입력하세요.' } }) }
            inventory.servers.push(makeServer(value.name, null))
          }
          if (value.action === 'usage') {
            const target = value.target === 'group' ? inventory.groups.find(group => group.id === value.id)! : inventory.servers.find(server => server.name === value.id)!
            if (value.scope === 'common') target.usage.common = value.enabled!; else target.usage.project = value.enabled
          }
          if (value.action === 'create-group') inventory.groups.push({ id: 'group-created', name: value.name, suggested: false, usage: usage(), members: value.members ?? [], enabledCount: 0 })
          if (value.action === 'rename-group') inventory.groups.find(group => group.id === value.id)!.name = value.name
          if (value.action === 'remove-group') { inventory.groups = inventory.groups.filter(group => group.id !== value.id); inventory.servers.filter(server => server.groupId === value.id).forEach(server => { server.groupId = null }) }
          if (value.action === 'assign') inventory.servers.filter(server => value.names.includes(server.name)).forEach(server => { server.groupId = value.groupId })
          if (value.action === 'consolidate-cloudflare') {
            if (!inventory.cloudflare.existingUnified) { inventory.servers.push(makeServer(value.name, 'cloudflare')); inventory.cloudflare.existingUnified = value.name }
            inventory.servers.filter(server => value.disable.includes(server.name)).forEach(server => { if (value.scope === 'common') server.usage.common = false; else server.usage.project = false })
          }
          recalculate()
          return route.fulfill({ json: { ok: true } })
        }
        return route.fulfill({ json: inventory })
      }
      if (url.pathname === '/api/agent/harness/detail') return route.fulfill({ json: { item: harness.items.find(item => item.id === url.searchParams.get('id')), revision: 'native-revision', content: '{"type":"http","url":"https://bindings.mcp.cloudflare.com/mcp"}', files: [] } })
      if (url.pathname === '/api/agent/harness') {
        if (route.request().method() === 'POST') {
          const value = route.request().postDataJSON() as HarnessMutation
          nativeMutations.push(value)
          if (failCreate) { failCreate = false; return route.fulfill({ status: 409, json: { error: '이름이 이미 있습니다. 다른 이름을 입력하세요.' } }) }
          inventory.servers.push(makeServer(value.name ?? 'cloudflare-native', null))
          return route.fulfill({ json: { ok: true } })
        }
        nativeScans++
        return route.fulfill({ json: harness })
      }
      if (url.pathname === '/api/agent/mcp/status') return route.fulfill({ json: { name: url.searchParams.get('name'), status: connectionStatus } })
      if (url.pathname.startsWith('/api/agent/mcp/')) {
        const action = url.pathname.split('/').at(-1)!
        connectionActions.push(action)
        connectionStatus = action === 'connect' ? 'connected' : 'disconnected'
        const connected = inventory.servers.find(server => server.name === route.request().postDataJSON().name)
        if (connected) connected.connection = { status: connectionStatus }
        return route.fulfill({ json: { name: route.request().postDataJSON().name, status: connectionStatus } })
      }
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${width >= 768 ? 'dark' : ''}" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body{margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
    })
    const choose = async (name: string, label: string) => { await page.getByRole('combobox', { name, exact: true }).click(); const list = page.getByRole('listbox', { name, exact: true }); const bounds = (await list.boundingBox())!; assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 844); await list.getByRole('option', { name: label, exact: true }).click() }
    const back = async () => { await page.getByRole('button', { name: '목록으로', exact: true }).click() }
    const opener = page.getByRole('button', { name: 'MCP 관리', exact: true })
    await page.goto('http://mew-mcp-manager.test/')
    await opener.click()
    const section = (name: string) => page.getByRole('region', { name, exact: true })
    await section('연결이 필요합니다').getByRole('button', { name: 'bindings', exact: true }).waitFor()
    await section('사용 안 함').getByRole('button', { name: 'builds', exact: true }).waitFor()
    await section('사용 중').getByRole('button', { name: 'search', exact: true }).waitFor()
    assert.equal(await page.getByRole('dialog').getByText('묶음').count(), 0, 'groups are not part of the interface')
    assert.match(await page.getByRole('button', { name: 'bindings', exact: true }).innerText(), /로그인하면 쓸 수 있습니다/)
    assert.equal(await page.getByRole('button', { name: 'bindings 로그인', exact: true }).innerText(), '로그인', 'the next step is spelled out')
    for (const text of ['연결됨', '로그인하면 쓸 수 있습니다']) {
      const colors = await page.getByText(text, { exact: true }).evaluate(el => { const view = el.ownerDocument.defaultView!, probe = el.ownerDocument.body.appendChild(el.ownerDocument.createElement('i')); probe.style.backgroundColor = 'var(--color-surface)'; const background = view.getComputedStyle(probe).backgroundColor; probe.remove(); return { foreground: view.getComputedStyle(el).color, background } })
      assert.ok(contrast(colors.foreground, colors.background) >= 4.5, `${text} has readable contrast in the active theme: ${JSON.stringify(colors)}`)
    }
    if (process.env.MEW_MCP_MANAGER_CAPTURE === '1') await page.screenshot({ path: `/tmp/mew-mcp-manager-review/manager-${width}.png` })
    await page.getByRole('switch', { name: 'search 사용', exact: true }).click()
    await section('사용 안 함').getByRole('button', { name: 'search', exact: true }).waitFor()
    assert.deepEqual([mutations.at(-1)], [{ action: 'usage', scope: 'common', target: 'server', id: 'search', enabled: false, cwd: '/project', revision: inventory.revision }])
    assert.deepEqual(connectionActions, [], 'usage changes do not revoke authorization')
    await page.getByRole('button', { name: 'search', exact: true }).click()
    const reach = (label: string) => page.getByRole('combobox', { name: '사용할 곳', exact: true }).filter({ hasText: label }).waitFor()
    await reach('사용 안 함')
    for (const [label, common, project] of [['이 프로젝트만', false, true], ['이 프로젝트만 빼고', true, false], ['모든 프로젝트', true, null]] as const) {
      await choose('사용할 곳', label)
      await reach(label)
      const saved = inventory.servers.find(server => server.name === 'search')!.usage
      assert.deepEqual([saved.common, saved.project], [common, project], label)
    }
    await back()
    await page.getByRole('button', { name: '연결 추가', exact: true }).click()
    await page.getByRole('list', { name: '서비스 고르기', exact: true }).getByRole('button', { name: 'GitHub', exact: true }).waitFor()
    if (process.env.MEW_MCP_MANAGER_CAPTURE === '1') await page.screenshot({ path: `/tmp/mew-mcp-manager-review/add-${width}.png` })
    await choose('사용할 곳', '모든 프로젝트')
    await page.getByRole('button', { name: '웹 주소', exact: true }).click()
    await page.getByRole('textbox', { name: '연결 이름', exact: true }).fill('new-connection')
    await page.getByRole('textbox', { name: '서버 URL', exact: true }).fill('https://example.com/mcp')
    await page.getByRole('button', { name: '닫기', exact: true }).click()
    await page.getByRole('alertdialog').waitFor()
    await page.getByRole('button', { name: '계속 편집', exact: true }).click()
    assert.equal(await page.getByRole('textbox', { name: '연결 이름', exact: true }).inputValue(), 'new-connection')
    failCreate = true
    await page.getByRole('button', { name: '추가만 하기', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: '이름이 이미' }).waitFor()
    assert.equal(await page.getByRole('textbox', { name: '연결 이름', exact: true }).inputValue(), 'new-connection')
    await page.getByRole('button', { name: '추가만 하기', exact: true }).click()
    await page.getByRole('heading', { name: 'new-connection', exact: true }).waitFor()
    await page.getByRole('region', { name: 'MCP 연결 상태', exact: true }).getByRole('button', { name: '로그인', exact: true }).click()
    await page.getByRole('button', { name: '로그아웃', exact: true }).waitFor()
    assert.equal((mutations.findLast(value => value.action === 'create-server') as { scope: string }).scope, 'common')
    assert.deepEqual(JSON.parse((mutations.findLast(value => value.action === 'create-server') as { content: string }).content), { type: 'http', url: 'https://example.com/mcp' })
    await page.getByRole('button', { name: '로그아웃', exact: true }).click()
    await page.getByRole('status').filter({ hasText: '연결 안 됨' }).waitFor()
    assert.deepEqual(connectionActions, ['connect', 'disconnect'])
    await back()
    await page.getByRole('button', { name: '연결 추가', exact: true }).click()
    await page.getByRole('button', { name: 'Notion', exact: true }).click()
    await page.getByRole('heading', { name: 'notion', exact: true }).waitFor()
    await page.getByRole('button', { name: '로그아웃', exact: true }).waitFor()
    assert.deepEqual([(mutations.at(-1) as { scope: string }).scope, connectionActions.at(-1)], ['project', 'connect'], 'picking a service adds it here and starts connecting')
    await back()
    assert.equal(harness.items.some(item => item.id === 'external-cloud'), true)
    assert.equal(nativeScans, 0, 'the managed list never scans native runtime folders')
    await page.getByRole('button', { name: '다른 도구에서 가져오기', exact: true }).click()
    assert.equal(await page.getByRole('dialog').count(), 1, 'the source editor replaces the manager rather than nesting dialogs')
    const closeBounds = (await page.getByRole('button', { name: '닫기', exact: true }).boundingBox())!
    assert.ok(closeBounds.x >= 0 && closeBounds.x + closeBounds.width <= width, 'the source view header remains usable on mobile')
    await page.getByRole('button', { name: 'cloudflare-native Claude 가져오기', exact: true }).click()
    await page.getByRole('status').filter({ hasText: 'Mew 공통으로 가져왔습니다' }).waitFor()
    assert.equal(nativeMutations.at(-1)?.action, 'import')
    assert.equal(harness.items.some(item => item.id === 'external-cloud'), true)
    const listButtons = page.getByRole('button', { name: '목록으로', exact: true })
    await listButtons.first().click()
    await section('사용 중').waitFor()
    assert.equal(await page.locator('select, datalist').count(), 0)
    assert.equal(await page.getByRole('dialog').getByText(/Bearer|api_key|secret=/i).count(), 0)
    assert.ok(await page.getByRole('dialog').evaluate(el => el.ownerDocument.documentElement.scrollWidth <= el.ownerDocument.defaultView!.innerWidth))
    await page.getByRole('button', { name: '닫기', exact: true }).focus()
    await page.keyboard.press('Shift+Tab')
    assert.ok(await opener.evaluate(el => !!el.ownerDocument.querySelector('[role=dialog]')?.contains(el.ownerDocument.activeElement)))
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('dialog').count(), 0)
    assert.ok(await opener.evaluate(el => el.ownerDocument.activeElement === el))
    inventory.canManage = false
    await opener.click()
    await section('사용 중').waitFor()
    assert.equal(await page.getByRole('button', { name: '연결 추가', exact: true }).isEnabled(), false)
    assert.equal(await page.getByRole('switch', { name: 'search 사용', exact: true }).isEnabled(), true, 'members may set project usage')
    await page.getByRole('switch', { name: 'search 사용', exact: true }).click()
    await section('사용 안 함').getByRole('button', { name: 'search', exact: true }).waitFor()
    assert.equal((mutations.at(-1) as { scope: string }).scope, 'project', 'members never change shared use')
    await page.getByRole('button', { name: 'search', exact: true }).click()
    await page.getByRole('region', { name: 'MCP 연결 상태', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: '로그아웃', exact: true }).count(), 0)
    await page.getByRole('combobox', { name: '사용할 곳', exact: true }).click()
    assert.deepEqual(await page.getByRole('option').allInnerTexts(), ['모든 프로젝트', '이 프로젝트만 빼고'])
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('button', { name: '설정 수정·삭제', exact: true }).count(), 0)
    await page.getByRole('button', { name: '닫기', exact: true }).click()
    assert.deepEqual(errors, [])
    await page.close()
  }
})

test('the popup covers only its panel, leaves the rest usable and closes when the panel shows something else', { timeout: 60000 }, async t => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentHarnessButtons} from '${root}/src/components/agent-harness-modal.tsx';
import {AgentPopupHost} from '${root}/src/components/agent-panel-popup.tsx';
function Fixture(){const [element,setElement]=React.useState(null),[surface,setSurface]=React.useState('a'),[onScreen,setOnScreen]=React.useState(true);
window.setSurface=setSurface;window.setOnScreen=setOnScreen;
return <div style={{display:'flex',height:'100vh'}}><input aria-label="editor" style={{width:300}}/><AgentPopupHost value={{element,onScreen,surface}}><section id="panel" style={{display:'flex',flexDirection:'column',width:window.innerWidth-300}}><header style={{height:36,display:'flex'}}><AgentHarnessButtons cwd="/project"/></header><div id="body" ref={setElement} className="relative min-h-0 flex-1 overflow-hidden"/></section></AgentPopupHost></div>}
createRoot(document.getElementById('root')).render(<Fixture/>);`
  const bundle = await build({ input: 'virtual:panel.tsx', write: false, platform: 'browser', onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) }, output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'panel-fixture',
    resolveId(id) { if (id === 'virtual:panel.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' },
    load(id) { if (id === 'virtual:panel.tsx') return source; if (id === 'virtual:style') return '' },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const content = (await Promise.all(['agent-settings-list', 'agent-panel-popup', 'agent-usage-select', 'mcp-manager', 'mcp-manager-fields', 'agent-harness-modal', 'shared-mcp-connection', '../../packages/ui/src/select-field'].map(file => fs.readFile(path.join(root, `src/components/${file}.tsx`), 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  await fs.mkdir('/tmp/mew-mcp-manager-review', { recursive: true })
  for (const width of [720, 1300]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, locale: 'ko-KR', reducedMotion: 'reduce' })
    page.setDefaultTimeout(5000)
    const usage = { common: true, project: null, enabled: true }
    await page.route('http://mew-panel.test/**', async route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      if (url.pathname === '/api/agent/mcp-management') return route.fulfill({ json: { canManage: true, revision: { registry: '', common: '', project: '' }, projectRoot: '/project', groups: [], servers: [{ name: 'search', endpoint: 'https://example.com', transport: 'http', groupId: null, inferredGroup: false, usage, effectiveEnabled: true, connection: { status: 'connected', toolCount: 3 } }], cloudflare: { url: '', existingUnified: null, suggestedName: '', candidates: [] } } satisfies McpManagementInventory })
      if (url.pathname === '/api/agent/mcp/status') return route.fulfill({ json: { name: 'search', status: 'connected', toolCount: 3 } })
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark" lang="ko"><meta charset="utf-8"><style>${css}html,body{margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
    })
    await page.goto('http://mew-panel.test/')
    const opener = page.getByRole('button', { name: 'MCP 관리', exact: true }), dialog = page.getByRole('dialog')
    await opener.click()
    await page.getByRole('button', { name: 'search', exact: true }).click()
    const popup = page.locator('[data-agent-panel-popup]')
    assert.deepEqual(await popup.boundingBox(), await page.locator('#body').boundingBox(), 'the popup fills the panel body only')
    assert.equal(await popup.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).backdropFilter), 'blur(16px)')
    assert.equal(await page.getByLabel('연결 검색').isVisible(), width === 1300, 'the panel width decides whether the list stays beside the details')
    await page.screenshot({ path: `/tmp/mew-mcp-manager-review/panel-${width}.png` })
    const editor = page.getByRole('textbox', { name: 'editor', exact: true })
    await editor.click()
    await page.keyboard.type('still usable')
    await page.keyboard.press('Escape')
    assert.equal(await editor.inputValue(), 'still usable')
    assert.equal(await dialog.count(), 1, 'Esc outside the panel belongs to the editor')
    await page.evaluate('window.setOnScreen(false)')
    await page.waitForTimeout(200) // let the overlay registration follow the panel
    await opener.focus()
    await page.keyboard.press('Escape')
    assert.equal(await dialog.count(), 1, 'a hidden panel does not take Esc')
    await page.evaluate('window.setOnScreen(true)')
    await page.waitForTimeout(200) // let the overlay registration follow the panel
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await opener.click()
    await page.getByRole('button', { name: '연결 추가', exact: true }).click()
    await page.getByRole('button', { name: '웹 주소', exact: true }).click()
    await page.getByRole('textbox', { name: '연결 이름', exact: true }).fill('draft')
    await page.evaluate('window.setSurface("b")')
    await page.getByRole('alertdialog').getByRole('button', { name: '계속 편집', exact: true }).click()
    assert.equal(await page.getByRole('textbox', { name: '연결 이름', exact: true }).inputValue(), 'draft', 'a draft survives until it is discarded')
    await page.evaluate('window.setSurface("c")')
    await page.getByRole('alertdialog').getByRole('button', { name: '변경 버리기', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.close()
  }
})

test('stdio onboarding, save-and-connect, direct browser OAuth, session sync, and post-import flows work cleanly', { timeout: 90000 }, async t => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentHarnessButtons} from '${root}/src/components/agent-harness-modal.tsx';
window.__applied = 0;
createRoot(document.getElementById('root')).render(
  <AgentHarnessButtons
    cwd="/project"
    sessionMcpServers={['search']}
    canReloadSession={true}
    canApplyMcpChanges={true}
    onApplyMcpChanges={() => { window.__applied += 1 }}
  />
);`
  const bundle = await build({
    input: 'virtual:mcp-manager-v2.tsx',
    write: false,
    platform: 'browser',
    onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) },
    output: { format: 'iife' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'mcp-manager-v2-fixture',
      resolveId(id) { if (id === 'virtual:mcp-manager-v2.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' },
      load(id) {
        if (id === 'virtual:mcp-manager-v2.tsx') return source
        if (id === 'virtual:style') return ''
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const content = (await Promise.all([
    'src/components/agent-settings-list.tsx', 'src/components/agent-panel-popup.tsx',
    'src/components/mcp-manager.tsx',
    'src/components/agent-usage-select.tsx',
    'src/components/mcp-manager-fields.tsx',
    'src/components/agent-harness-modal.tsx',
    'src/components/shared-mcp-connection.tsx',
    'packages/ui/src/select-field.tsx',
  ].map(file => fs.readFile(path.join(root, file), 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1200, height: 844 }, locale: 'ko-KR', reducedMotion: 'reduce' })
  page.setDefaultTimeout(5000)

  const errors: string[] = []
  const mutations: McpManagementMutation[] = []
  const connectPayloads: Array<{ path: string; body: Record<string, unknown> }> = []
  page.on('pageerror', error => errors.push(error.message))

  const usage = (enabled = true) => ({ common: enabled, project: null, enabled })
  const inventory: McpManagementInventory = {
    canManage: true,
    revision: { registry: 'r1', common: 'c1', project: 'p1' },
    projectRoot: '/project',
    groups: [{ id: 'cloudflare', name: 'Cloudflare', suggested: true, usage: usage(), members: ['bindings'], enabledCount: 1, readyCount: 0 }],
    servers: [
      { name: 'bindings', endpoint: 'https://bindings.mcp.cloudflare.com/mcp', transport: 'http', groupId: 'cloudflare', inferredGroup: true, usage: usage(), effectiveEnabled: true, connection: { status: 'needs_auth' } },
      { name: 'search', endpoint: 'https://search.example.test/mcp', transport: 'http', groupId: null, inferredGroup: false, usage: usage(), effectiveEnabled: true, connection: { status: 'connected', toolCount: 3 } },
      { name: 'docs', endpoint: 'https://docs.example.test/mcp', transport: 'http', groupId: null, inferredGroup: false, usage: usage(), effectiveEnabled: true, connection: { status: 'connected', toolCount: 2 } },
    ],
    cloudflare: { url: 'https://mcp.cloudflare.com/mcp', existingUnified: null, suggestedName: 'cloudflare-api', candidates: [] },
  }
  const harness: HarnessInventory = {
    canManageSharedMcp: true,
    scopes: [{ id: 'mew', label: 'Mew', path: 'Mew installation', global: true }, { id: 'global', label: '전역', path: '/home/test', global: true }],
    agents: [{ id: 'mew', label: 'Mew' }, { id: 'claude', label: 'Claude' }],
    locations: [{ id: 'mew-mcp', kind: 'mcp', agent: 'mew', scope: 'mew', label: 'Mew', path: 'Mew account MCP', writable: true }, { id: 'native', kind: 'mcp', agent: 'claude', scope: 'global', label: 'Claude', path: '/home/test/.claude.json', writable: true }],
    items: [{ id: 'external-cloud', location: 'native', name: 'native-helper', description: 'Native Helper MCP', path: '/home/test/.claude.json', writable: true }],
    warnings: [],
  }
  const liveStatuses = new Map<string, Record<string, unknown>>([
    ['bindings', { name: 'bindings', status: 'needs_auth' }],
    ['search', { name: 'search', status: 'connected', toolCount: 3, toolNames: ['web_search', 'page_fetch', 'cite'] }],
    ['docs', { name: 'docs', status: 'connected', toolCount: 2, toolNames: ['read_doc', 'list_docs'] }],
  ])

  await page.route('http://mew-mcp-manager-v2.test/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
    if (url.pathname === '/api/agent/mcp-management') {
      if (route.request().method() === 'POST') {
        const value = route.request().postDataJSON() as McpManagementMutation
        mutations.push(value)
        if (value.action === 'create-server') {
          inventory.servers.push({
            name: value.name,
            endpoint: 'stdio',
            transport: 'stdio',
            groupId: null,
            inferredGroup: false,
            usage: usage(),
            effectiveEnabled: true,
            connection: { status: 'disconnected' },
          })
          liveStatuses.set(value.name, { name: value.name, status: 'disconnected' })
        }
        return route.fulfill({ json: { ok: true } })
      }
      return route.fulfill({ json: inventory })
    }
    if (url.pathname === '/api/agent/harness/detail') {
      return route.fulfill({ json: { item: harness.items[0], revision: 'rev-native', content: '{"type":"http","url":"https://helper.example.test/mcp"}', files: [] } })
    }
    if (url.pathname === '/api/agent/harness') {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as HarnessMutation
        if (body.action === 'import') {
          const importedName = body.name ?? 'native-helper'
          inventory.servers.push({
            name: importedName,
            endpoint: 'https://helper.example.test/mcp',
            transport: 'http',
            groupId: null,
            inferredGroup: false,
            usage: usage(),
            effectiveEnabled: true,
            connection: { status: 'disconnected' },
          })
          liveStatuses.set(importedName, { name: importedName, status: 'disconnected' })
        }
        return route.fulfill({ json: { ok: true } })
      }
      return route.fulfill({ json: harness })
    }
    if (url.pathname === '/api/agent/mcp/status') {
      const name = url.searchParams.get('name') ?? ''
      return route.fulfill({ json: liveStatuses.get(name) ?? { name, status: 'disconnected' } })
    }
    if (url.pathname === '/api/agent/mcp/connect') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      connectPayloads.push({ path: url.pathname, body })
      const name = String(body.name)
      if (name === 'bindings') {
        const next = { name, status: 'needs_auth', authMode: 'browser', ownsJob: true }
        liveStatuses.set(name, next)
        return route.fulfill({ status: 202, json: next })
      }
      const next = { name, status: 'connected', toolCount: 1, toolNames: ['local_ping'] }
      liveStatuses.set(name, next)
      const server = inventory.servers.find(item => item.name === name)
      if (server) server.connection = { status: 'connected', toolCount: 1 }
      return route.fulfill({ status: 202, json: next })
    }
    if (url.pathname === '/api/agent/mcp/authorize-url') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      connectPayloads.push({ path: url.pathname, body })
      return route.fulfill({ json: { url: 'https://auth.example.test/authorize?state=test-state' } })
    }
    if (url.pathname === '/api/agent/mcp/callback') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      connectPayloads.push({ path: url.pathname, body })
      const name = String(body.name)
      const next = { name, status: 'connected', toolCount: 2, toolNames: ['cf_list', 'cf_deploy'] }
      liveStatuses.set(name, next)
      const server = inventory.servers.find(item => item.name === name)
      if (server) server.connection = { status: 'connected', toolCount: 2 }
      inventory.groups[0].readyCount = 1
      return route.fulfill({ json: next })
    }
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body{margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
  })

  await page.goto('http://mew-mcp-manager-v2.test/')
  const opener = page.getByRole('button', { name: 'MCP 관리', exact: true })
  assert.match((await opener.getAttribute('data-tip')) ?? '', /1/)
  await opener.click()

  // 1. Tool counts and session sync banner + one-click apply
  assert.match(await page.getByRole('button', { name: 'search', exact: true }).innerText(), /도구 3/)
  const applyButton = page.getByRole('button', { name: '현재 대화에 적용', exact: true })
  await applyButton.waitFor()
  await applyButton.click()
  assert.equal(await page.evaluate(() => (globalThis as unknown as { __applied: number }).__applied), 1)
  await opener.click()

  // 2. Direct browser OAuth + manual callback paste flow
  await page.getByRole('button', { name: 'bindings 로그인', exact: true }).click()
  const approval = page.getByRole('link', { name: '로그인 페이지 열기', exact: true })
  await approval.waitFor()
  const colors = () => approval.evaluate(el => {
    const view = el.ownerDocument.defaultView!, probe = el.ownerDocument.body.appendChild(el.ownerDocument.createElement('i'))
    probe.style.color = 'var(--color-ink-on-accent)'
    const result = [view.getComputedStyle(el).color, view.getComputedStyle(probe).color]
    probe.remove()
    return result
  })
  for (const dark of [true, false]) {
    await approval.evaluate((el, dark) => el.ownerDocument.documentElement.classList.toggle('dark', dark), dark)
    await page.mouse.move(0, 0)
    assert.equal(...(await colors() as [string, string]), 'accent button uses the theme text color')
    await approval.hover()
    assert.equal(...(await colors() as [string, string]), 'accent button keeps its text color on hover')
  }
  await approval.waitFor()
  assert.equal(await approval.getAttribute('href'), 'https://auth.example.test/authorize?state=test-state')
  assert.equal(await approval.getAttribute('target'), '_blank')
  assert.deepEqual(connectPayloads.slice(-2), [
    { path: '/api/agent/mcp/connect', body: { name: 'bindings' } },
    { path: '/api/agent/mcp/authorize-url', body: { name: 'bindings' } },
  ])
  if (process.env.MEW_MCP_MANAGER_CAPTURE === '1') await page.screenshot({ path: '/tmp/mew-mcp-manager-review/login.png' })
  const callbackInput = page.getByRole('textbox', { name: '그 페이지의 주소를 복사해 여기에 붙여넣으세요', exact: true })
  await callbackInput.fill('http://127.0.0.1:43210/mcp/callback/id?code=ok&state=test-state')
  await page.getByRole('button', { name: '로그인 완료', exact: true }).click()
  await page.getByText('확인된 도구 (2)', { exact: true }).click()
  await page.getByText('cf_list', { exact: true }).waitFor()
  assert.equal(connectPayloads.at(-1)?.path, '/api/agent/mcp/callback')

  // 3. Preset selection + stdio mode (0 native <select>) + Save & Connect
  await page.getByRole('button', { name: '연결 추가', exact: true }).click()
  await page.getByRole('button', { name: '실행 명령', exact: true }).click()
  assert.equal(await page.locator('select, datalist').count(), 0)
  await page.getByRole('textbox', { name: '연결 이름', exact: true }).fill('local-stdio')
  await page.getByRole('textbox', { name: '실행 명령', exact: true }).fill('npx')
  await page.getByRole('textbox', { name: '인수 (한 줄에 하나)', exact: true }).fill('-y\n@example/mcp-server')
  await page.getByRole('textbox', { name: '환경 변수 (한 줄에 KEY=VALUE, 선택)', exact: true }).fill('API_TOKEN=${MY_TOKEN}')
  await page.getByRole('button', { name: '추가하고 연결', exact: true }).click()
  await page.getByRole('heading', { name: 'local-stdio', exact: true }).waitFor()
  const created = mutations.findLast(item => item.action === 'create-server') as { content: string }
  assert.deepEqual(JSON.parse(created.content), { type: 'stdio', command: 'npx', args: ['-y', '@example/mcp-server'], env: { API_TOKEN: '${MY_TOKEN}' } })
  assert.deepEqual(connectPayloads.at(-1), { path: '/api/agent/mcp/connect', body: { name: 'local-stdio' } })

  // 4. Native import follow-up actions (never auto-deletes original; jumps to Mew MCP to connect)
  await page.getByRole('button', { name: '다른 도구에서 가져오기', exact: true }).click()
  await page.getByRole('button', { name: 'native-helper Claude', exact: true }).click()
  await page.getByRole('button', { name: 'Mew에 가져오기', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Mew 공통으로 가져왔습니다' }).waitFor()
  assert.equal(harness.items.length, 1, 'native original is preserved after import')
  await page.getByRole('button', { name: '원본 삭제', exact: true }).waitFor()
  await page.getByRole('button', { name: '지금 연결', exact: true }).click()
  await page.getByRole('heading', { name: 'native-helper', exact: true }).waitFor()

  // 5. Non-owner guidance on a needs_auth server
  inventory.canManage = false
  liveStatuses.set('native-helper', { name: 'native-helper', status: 'needs_auth' })
  await page.getByRole('button', { name: '닫기', exact: true }).click()
  await opener.click()
  await page.getByRole('button', { name: 'native-helper', exact: true }).click()
  await page.getByText(/소유자/).first().waitFor()
  assert.equal(await page.getByRole('button', { name: '내 브라우저로 로그인', exact: true }).count(), 0)
  await page.getByRole('button', { name: '닫기', exact: true }).click()
  assert.deepEqual(errors, [])
  await page.close()
})

