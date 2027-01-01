import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'rolldown'
import { connectTestBrowser } from './test-browser.ts'

test('the installed app separates device port shortcuts from anonymous public shares', { timeout: 20_000 }, async t => {
  const entry = 'virtual:share.ts'
  const bundle = await build({
    input: entry, write: false, platform: 'browser', output: { format: 'iife' },
    plugins: [{
      name: 'fixture',
      resolveId(id) { if (id === entry) return id },
      load(id) {
        if (id !== entry) return
        return `
          import { initializeRemoteApp, remoteAppPreview } from '${new URL('../src/utils/remote-app.ts', import.meta.url).pathname}'
          import { publicShareUrl } from '${new URL('../src/utils/public-share-url.ts', import.meta.url).pathname}'
          initializeRemoteApp().then(auth => parent.postMessage({
            type: 'fixture-result', auth, preview: remoteAppPreview(), search: location.search,
            url: publicShareUrl('/share/f/' + 'a'.repeat(43)),
          }, location.origin)).catch(error => parent.postMessage({ type: 'fixture-error', message: error.message }, location.origin))
        `
      },
    }],
  })
  const code = bundle.output.find(item => item.type === 'chunk')!.code
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const token = 'a'.repeat(43), address = 'https://share-frame.test'
  await page.route(address + '/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path.startsWith('/__mew_ui/')) return route.fulfill({ contentType: 'text/html', body: `<script>${code}</script>` })
    const context = {
      type: 'mew-app-context', instance: 'fixture-instance', previewBaseUrl: 'https://mew.run/public-owner/home',
      previewDomain: 'preview.example.test', sharePath: path,
      initialAuth: { authenticated: false, email: null, role: 'guest', mustChangePassword: false },
    }
    return route.fulfill({ contentType: 'text/html', body: `
      <iframe src="/__mew_ui/fixture_abcdefghijklmnop/index.html"></iframe>
      <script>
        window.addEventListener('message', event => {
          if (event.data?.type === 'fixture-result') window.fixtureResult = event.data
          if (event.data?.type === 'fixture-error') window.fixtureError = event.data.message
          if (event.data?.type === 'mew-app-ready') event.ports[0].postMessage(${JSON.stringify(context)})
        })
      </script>` })
  })
  async function open(path: string) {
    await page.goto(address + path)
    await page.waitForFunction('window.fixtureResult || window.fixtureError')
    assert.equal(await page.evaluate('window.fixtureError'), undefined)
    return await page.evaluate('window.fixtureResult') as { auth: { authenticated: boolean }; search: string; url: string; preview?: unknown }
  }
  const result = await open(`/share/d/${token}`)
  assert.equal(result.auth.authenticated, false)
  assert.equal(new URLSearchParams(result.search).get('sharePath'), `/share/d/${token}`)
  assert.equal(result.url, `https://mew.run/public-owner/home/share/f/${token}`)
  assert.equal(result.preview, undefined)
  const invalid = await open('/share/d/invalid')
  assert.equal(new URLSearchParams(invalid.search).has('sharePath'), false)
  for (const path of ['/', '/start']) {
    const shortcut = await open('/p:4321' + (path === '/' ? '' : path))
    assert.equal(new URLSearchParams(shortcut.search).has('sharePath'), false)
    assert.deepEqual(shortcut.preview, { url: 'http://localhost:4321' + path, domain: 'preview.example.test' })
  }
  assert.deepEqual(errors, [])
})
