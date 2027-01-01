import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import net, { type Socket } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import tls from 'node:tls'
import http from 'node:http'
import test, { type TestContext } from 'node:test'
import express from 'express'
import { WebSocket, WebSocketServer } from 'ws'
import { localAppTarget, PORT_PREVIEW_WS_PREFIX, previewEntryPath, previewRemotePath } from '../shared/port-preview.ts'
import { createSession, destroySession, upsertUser, type AuthenticatedSession } from './auth.ts'
import { setFeature } from './access-policy.ts'
import { securityHeaders } from './security-headers.ts'
import { attachAuthContext } from './reqAuth.ts'
import { checkOrigin } from './authRoutes.ts'
import { bindRemoteSocket } from './remote-access-context.ts'
import { attachPortPreviewWebSocket, createPortPreviewMiddleware, createPortPreviewRoutes } from './port-preview.ts'
import { connectTestBrowser } from './test-browser.ts'

const owner: AuthenticatedSession = { email: 'app-preview@example.test', user: { hash: '', role: 'owner', mustChangePassword: false, createdAt: 1, passwordChangedAt: 0 } }
async function listen(server: net.Server, t: TestContext) {
  const sockets = new Set<Socket>()
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>(resolve => { for (const socket of sockets) socket.destroy(); server.close(() => resolve()) }))
  return 'http://127.0.0.1:' + (server.address() as { port: number }).port
}
async function tunnelTo(host: string, t: TestContext) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'mew-app-tunnel-'))
  t.after(() => rm(directory, { force: true, recursive: true }))
  const key = path.join(directory, 'key.pem'), cert = path.join(directory, 'cert.pem')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' })
  const destination = new URL(host)
  const tunnel = tls.createServer({ key: await readFile(key), cert: await readFile(cert) }, client => {
    const upstream = net.connect(Number(destination.port), destination.hostname)
    client.on('error', () => upstream.destroy()); upstream.on('error', () => client.destroy())
    client.once('close', () => upstream.destroy()); upstream.once('close', () => client.destroy())
    client.pipe(upstream).pipe(client)
  })
  return (await listen(tunnel, t)).replace('http:', 'https:')
}
function previewServer(scope?: (req: express.Request) => void) {
  const app = express(), server = http.createServer(app)
  if (scope) app.use((req, _res, next) => { scope(req); next() })
  app.use(securityHeaders)
  app.use(createPortPreviewMiddleware())
  app.use(checkOrigin)
  app.use('/api/port-preview', attachAuthContext, createPortPreviewRoutes())
  attachPortPreviewWebSocket(server)
  return { app, server }
}

test('entry preserves the URL and recognizes only loopback HTTP origins and scoped remote paths', () => {
  for (const url of ['https://[::1]:8443/app?q=hello%20there#route', 'http://127.0.0.2:3000/docs', 'http://localhost/',
    'https://127.0.0.1/?a=%2Ftest&b=b']) {
    assert.equal(new URL(previewEntryPath(url), 'https://mew.example').searchParams.get('url'), url)
  }
  for (const url of ['http://example.test/', 'file://localhost/app', 'http://user@localhost:3000/', '//localhost:3000/', 'http://localhost:0/', 'http://localhost\\@other/']) {
    assert.throws(() => localAppTarget(url))
  }
  assert.ok(previewRemotePath('/api/port-preview/v1.x/raw/assets/main.js?a=%2f'))
  assert.ok(previewRemotePath('/api/port-preview/ws?token=v1.x&path=/hmr', true))
  for (const path of ['/api/projects', '/api/port-preview/v1.x/raw/../../../auth/me', '/api/port-preview/v1.x/raw/%2f%2fhost', '//host/api/port-preview/ws']) {
    assert.equal(previewRemotePath(path), false)
  }
})

test('launch requires current command access, protects the Mew listener and invalidates content after logout', async t => {
  upsertUser(owner.email, owner.user)
  const token = createSession(owner.email), cookie = 'mew_session=' + token
  const { server } = previewServer()
  const mew = await listen(server, t)
  const upstream = await listen(http.createServer((_req, res) => { res.end('local app') }), t)
  const launch = (url: string, headers: Record<string, string> = { cookie }) => fetch(mew + previewEntryPath(url), { headers })
  assert.equal((await launch(upstream, {})).status, 403)
  assert.equal((await launch(mew)).status, 403)
  assert.equal((await launch('http://[::1]:4999/')).status, 403)
  assert.equal((await launch('http://localhost:' + (process.env.MEW_TEAM_PORT || '5000'))).status, 403)
  const issue = () => fetch(mew + '/api/port-preview/session', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ url: upstream }) })
  setFeature(owner.email, 'terminal', false)
  assert.equal((await launch(upstream)).status, 403)
  assert.equal((await issue()).status, 403)
  setFeature(owner.email, 'terminal', null)
  const session = await (await issue()).json() as { token: string; url: string }
  assert.equal(await (await fetch(mew + session.url)).text(), 'local app')
  assert.equal((await fetch(mew + '/api/port-preview/' + session.token + '/raw/', { headers: { cookie, 'x-mew-capability': 'port-preview' } })).status, 403)
  destroySession(token)
  assert.equal((await fetch(mew + session.url)).status, 403)
})

test('port shortcuts require a live login and only open the selected localhost app', async t => {
  upsertUser(owner.email, owner.user)
  const login = createSession(owner.email), cookie = 'mew_session=' + login
  const mew = await listen(previewServer().server, t)
  const requests: string[] = []
  const upstream = await listen(http.createServer((req, res) => {
    assert.ok(!req.headers.cookie?.includes('mew_session'))
    requests.push(req.method + ' ' + req.url + ' ' + (req.headers.origin ?? ''))
    if (req.url === '/inside' || req.url === '/outside') {
      res.writeHead(302, { Location: req.url === '/inside' ? '/next?q=1' : 'https://example.test/login' }); res.end(); return
    }
    res.setHeader('Set-Cookie', 'app=one')
    if (req.url === '/page') { res.setHeader('content-type', 'text/html'); res.end('<p>page</p>'); return }
    res.end(req.url + ' ' + (req.headers.cookie ?? ''))
  }), t)
  const local = 'http://localhost:' + new URL(upstream).port
  const shortcut = mew + '/p:' + new URL(upstream).port
  const headers = { cookie }
  assert.equal((await fetch(shortcut)).status, 403)
  assert.equal((await fetch(shortcut + '/')).status, 403)
  for (const port of ['0', '65536', '4321x', '4321@other.test', '4321//other.test']) {
    assert.equal((await fetch(mew + '/p:' + port, { headers })).status, 400, port)
  }
  for (const port of [new URL(mew).port, '4999', process.env.MEW_TEAM_PORT || '5000']) {
    assert.equal((await fetch(mew + '/p:' + port, { headers })).status, 403)
  }
  setFeature(owner.email, 'terminal', false)
  try { assert.equal((await fetch(shortcut, { headers: { cookie, accept: 'text/html' } })).status, 403) }
  finally { setFeature(owner.email, 'terminal', null) }
  assert.deepEqual(requests, [])
  const get = (path: string, extra: Record<string, string> = {}, init: RequestInit = {}) => fetch(path.startsWith('http') ? path : mew + path, { redirect: 'manual', ...init, headers: { ...headers, ...extra } })
  const base = new URL(shortcut).pathname
  assert.equal((await get(shortcut + '?q=1')).headers.get('location'), base + '/?q=1')
  const entry = await get(shortcut + '/')
  assert.equal(await entry.text(), '/ ')
  assert.match(entry.headers.get('cache-control')!, /no-store/)
  assert.equal(entry.headers.get('set-cookie'), null)
  assert.equal(entry.headers.get('content-security-policy'), "frame-ancestors 'self'")
  assert.equal(await (await get(shortcut + '/')).text(), '/ app=one')
  assert.equal((await get(shortcut + '/inside')).headers.get('location'), base + '/next?q=1')
  assert.equal((await get(shortcut + '/outside')).headers.get('location'), 'https://example.test/login')

  // Addresses without the prefix return to the app whose page used them.
  const lost = await get('/api/doc?q=1', { referer: shortcut + '/docs' }, { method: 'PUT' })
  assert.equal(lost.status, 307)
  assert.equal(lost.headers.get('location'), base + '/api/doc?q=1')
  assert.equal((await get('/api/doc', { referer: 'https://other.test' + base + '/' })).status, 404)

  // The page holds a session token. It must be useless without the login that opened the page.
  const document = await (await get(shortcut + '/page')).text()
  const token = /__mew_port_preview\/control\/(v1\.[\w-]+)/.exec(document)![1]
  const other = 'mew_session=' + createSession(owner.email)
  const control = JSON.stringify({ kind: 'cookie', cookie: 'app=two', url: local + '/' })
  const save = (init: RequestInit) => fetch(mew + '/__mew_port_preview/control/' + token, { method: 'POST', body: control, ...init })
  const socket = async (headers: Record<string, string>) => {
    const client = new WebSocket(mew.replace('http', 'ws') + PORT_PREVIEW_WS_PREFIX + '/' + token + '/', { headers })
    client.on('error', () => {})
    const [response] = await once(client, 'unexpected-response').then(([, res]) => [res as http.IncomingMessage])
    return response.statusCode
  }
  for (const headers of [{}, { cookie: other }]) {
    assert.equal((await fetch(mew + '/__mew_port_preview/' + token + '/', { headers })).status, 403)
    assert.equal((await save({ headers })).status, 403)
    assert.equal(await socket(headers as Record<string, string>), 403)
  }
  for (const origin of ['https://other.test', 'null']) assert.equal(await socket({ cookie, origin }), 403)
  assert.equal((await save({ headers })).status, 204)

  const count = requests.length
  assert.equal((await get(shortcut + '/app-worker.js', { 'service-worker': 'script' })).status, 403)
  assert.equal((await get(shortcut + '/save', { origin: 'https://other.test' }, { method: 'POST' })).status, 403)
  for (const site of ['cross-site', 'same-site']) {
    for (const session of [cookie, '']) {
      const confirm = await get(shortcut + '/docs?q="<b>', { 'sec-fetch-site': site, accept: 'text/html', cookie: session })
      assert.equal(confirm.status, 403)
      assert.match(await confirm.text(), new RegExp('<a href="' + base + '/docs\\?q=%22%3Cb%3E">'))
    }
  }
  assert.equal(requests.length, count)
  await get(shortcut + '/save', { origin: mew, 'sec-fetch-site': 'same-origin' }, { method: 'POST', body: 'x' })
  assert.equal(requests.at(-1), 'POST /save ' + local)

  destroySession(login)
  assert.equal((await get(shortcut + '/')).status, 403)
})

test('the Mewlink port-only bridge preserves raw request bytes and cannot move a session to another origin or transport', async t => {
  const content = Buffer.from([0, 250, 13, 10, 200])
  const upstream = await listen(http.createServer(async (req, res) => {
    if (req.url === '/away') { res.writeHead(302, { Location: 'https://example.test/' }); res.end(); return }
    if (req.url === '/echo') {
      assert.equal(req.headers.cookie, undefined)
      assert.equal(req.headers['x-mew-session'], undefined)
      assert.equal(req.headers.authorization, 'Bearer app-token')
      for await (const part of req) res.write(part)
      res.end(); return
    }
    res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'app=one; HttpOnly' }); res.end('<html><head></head><body>app</body></html>')
  }), t)
  let active = true
  const { server } = previewServer(req => {
    bindRemoteSocket(req.socket, { current: () => active ? owner : null, capability: req.url.endsWith('/session') ? undefined : 'port-preview' })
  })
  const mew = await listen(server, t)
  const handoff = await fetch(mew + '/api/port-preview/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: upstream, handoff: true }) })
  assert.equal(handoff.status, 403)
  const issue = await fetch(mew + '/api/port-preview/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: upstream + '/?query=1#entry' }) })
  assert.equal(issue.status, 200)
  const session = await issue.json() as { token: string; url: string }
  const raw = mew + '/api/port-preview/' + session.token + '/raw'
  const binary = await fetch(raw + '/echo', { method: 'PUT', headers: { 'content-type': 'application/octet-stream', 'x-mew-session': 'must-stay-on-host', authorization: 'Bearer app-token' }, body: content })
  assert.deepEqual(Buffer.from(await binary.arrayBuffer()), content)
  const first = await fetch(raw + '/')
  assert.equal(first.headers.get('set-cookie'), null)
  assert.match(await first.text(), /__mew_preview_runtime.js/)
  assert.equal((await fetch(raw + '/away')).status, 403)
  assert.equal((await fetch(mew + session.url)).status, 403)
  active = false
  assert.equal((await fetch(raw + '/')).status, 403)
})

test('Mewlink resolves absolute app references in HTML, stylesheets and modules on the isolated preview origin', async t => {
  const largeChunk = Buffer.alloc(8 * 1024 * 1024 + 1, 32)
  const upstream = await listen(http.createServer((req, res) => {
    const origin = 'http://' + req.headers.host
    if (req.url === '/large.js') {
      res.setHeader('content-type', 'text/javascript')
      res.write(`import "${origin}/dep.js";`)
      res.end(largeChunk)
    } else if (req.url === '/style.css') {
      res.setHeader('content-type', 'text/css')
      res.end(`@import "${origin}/theme.css"; body{background:url('${origin}/logo.svg?q=1#x')}`)
    } else if (req.url === '/script.js') {
      res.setHeader('content-type', 'text/javascript')
      res.end(`export { x } from '${origin}/dep.js'; import('${origin}/lazy.js'); import('./relative.js'); export const path = window.location.pathname;`)
    } else {
      res.setHeader('content-type', 'text/html')
      res.end(`<base href="${origin}/sub/"><script nonce="app" type="module" src="${origin}/script.js"></script>
        <link rel="stylesheet" href="//${req.headers.host}/style.css"><img src="relative.png" srcset="${origin}/one.png 1x, ${origin}/two.png 2x">
        <a href="https://external.invalid/help">Help</a><style>.logo{background:url(${origin}/logo.svg)}</style>`)
    }
  }), t)
  const { server } = previewServer(req => bindRemoteSocket(req.socket, { current: () => owner, capability: 'port-preview' }))
  const mew = await listen(server, t)
  const issued = await fetch(mew + '/api/port-preview/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: upstream }) })
  const { token } = await issued.json() as { token: string }
  const read = async (file: string) => (await fetch(mew + '/api/port-preview/' + token + '/raw/' + file)).text()
  const html = await read('')
  assert.match(html, /<script src="\/__mew_preview_runtime\.js"/)
  assert.match(html, /<base href="\/sub\/"/)
  assert.match(html, /nonce="app" type="module" src="\/script\.js"/)
  assert.match(html, /href="\/style\.css"/)
  assert.match(html, /src="relative\.png" srcset="\/one\.png 1x, \/two\.png 2x"/)
  assert.match(html, /href="https:\/\/external\.invalid\/help"/)
  assert.match(html, /url\(\/logo\.svg\)/)
  assert.doesNotMatch(html, /__mew_port_preview\/|127\.0\.0\.1/)
  assert.equal(await read('style.css'), '@import "/theme.css"; body{background:url(\'/logo.svg?q=1#x\')}')
  assert.equal(await read('script.js'), `export { x } from "/dep.js"; import("/lazy.js"); import('./relative.js'); export const path = window.location.pathname;`)
  const large = await read('large.js'), prefix = 'import "' + upstream + '/dep.js";'
  assert.ok(large.startsWith(prefix))
  assert.equal(large.length, prefix.length + largeChunk.length)
})

test('a direct native login can hand one isolated app tab to a browser with an empty cookie jar', { timeout: 15000 }, async t => {
  upsertUser(owner.email, owner.user)
  const login = createSession(owner.email), cookie = 'mew_session=' + login
  const { server } = previewServer()
  const released = new Promise<void>(resolve => server.on('request', (req, res) => {
    if (req.method === 'DELETE' && req.url?.includes('/control/')) res.once('finish', resolve)
  }))
  const mew = await listen(server, t)
  const upstream = await listen(http.createServer((req, res) => {
    assert.equal(req.headers.cookie, undefined)
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<output></output><script>document.querySelector("output").textContent = location.pathname + location.search + location.hash</script>')
  }), t)
  const createHandoff = (headers: Record<string, string> = { cookie }) => fetch(mew + '/api/port-preview/session', {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ url: upstream + '/start?q=hi#there', handoff: true }),
  })
  assert.equal((await createHandoff({})).status, 403)
  const issued = await (await createHandoff()).json() as { handoff: string }
  assert.deepEqual(Object.keys(issued), ['handoff'])
  assert.match(issued.handoff, /^\/__mew_app\?handoff=[A-Za-z0-9_-]{43}$/)
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const tab = await browser.newPage()
  const entry = await tab.goto(mew + issued.handoff)
  assert.equal(entry?.status(), 200)
  assert.match(entry!.headers()['referrer-policy'], /no-referrer/)
  await tab.frameLocator('iframe').getByText('/start?q=hi#there', { exact: true }).waitFor({ timeout: 5000 })
  assert.deepEqual(await tab.context().cookies(), [])
  assert.equal((await fetch(mew + issued.handoff)).status, 403)
  const content = await tab.locator('iframe').getAttribute('src')
  assert.ok(content)
  await tab.goto('about:blank')
  await released
  assert.equal((await fetch(mew + content)).status, 403)

  const abandoned = await (await createHandoff()).json() as { handoff: string }
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  t.mock.timers.tick(65_000)
  assert.equal((await fetch(mew + abandoned.handoff)).status, 403)
  const revoked = await (await createHandoff()).json() as { handoff: string }
  destroySession(login)
  assert.equal((await fetch(mew + revoked.handoff)).status, 403)
})

test('permission revocation stops open WebSocket and event streams', { timeout: 10000 }, async t => {
  upsertUser(owner.email, owner.user)
  const cookie = 'mew_session=' + createSession(owner.email)
  const upstream = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write('data: ready\n\n')
  })
  const hmr = new WebSocketServer({ server: upstream })
  hmr.on('connection', socket => socket.on('message', value => socket.send(value)))
  const target = await listen(upstream, t), { server } = previewServer()
  const mew = await listen(server, t)
  const issue = await fetch(mew + '/api/port-preview/session', {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ url: target + '/events' }),
  })
  const session = await issue.json() as { token: string; url: string }
  const ws = new WebSocket(mew.replace('http:', 'ws:') + PORT_PREVIEW_WS_PREFIX + '/' + session.token + '/hmr', 'hmr')
  await once(ws, 'open')
  const echo = once(ws, 'message')
  ws.send('ready')
  assert.equal(String((await echo)[0]), 'ready')
  const response = await fetch(mew + session.url)
  const reader = response.body!.getReader()
  assert.equal(Buffer.from((await reader.read()).value!).toString(), 'data: ready\n\n')
  const ended = once(ws, 'close')
  setFeature(owner.email, 'terminal', false)
  t.after(() => setFeature(owner.email, 'terminal', null))
  await ended
  await assert.rejects(reader.read())
})

test('a new tab through a single TLS tunnel to Mew runs modules, POST, WebSocket and SPA navigation in an isolated frame', { timeout: 25000 }, async t => {
  upsertUser(owner.email, owner.user)
  const html = '<!doctype html><html><head><title>App</title></head><body><output>Loading</output><button>Open route</button><script type="module" src="/index.js"></script></body></html>'
  const headers: http.IncomingHttpHeaders[] = []
  const appServer = http.createServer(async (req, res) => {
    headers.push(req.headers)
    if (req.url === '/index.js') {
      res.setHeader('content-type', 'text/javascript')
      res.end(`
        import { name } from '/module.js';
        const value = await fetch('/api/save', { method: 'POST', headers: { Authorization: 'Bearer app-request', 'X-App-Revision': 'three' }, body: 'native' }).then(r => r.text());
        const ws = new WebSocket('ws://' + location.host + '/hmr', 'vite-hmr');
        const reply = await new Promise(resolve => { ws.onopen = () => ws.send('update'); ws.onmessage = e => { resolve(e.data); ws.close(); }; });
        let isolated = false; try { parent.document } catch { isolated = true; }
        const output = document.querySelector('output');
        output.textContent = [name, value, reply, location.pathname, location.search, location.hash, isolated].join(' ');
        document.querySelector('button').onclick = () => { history.pushState({}, '', '/next?q=updated#done'); output.textContent = location.pathname + location.search + location.hash; };
      `)
    } else if (req.url === '/module.js') { res.setHeader('content-type', 'text/javascript'); res.end('export const name = "module"') }
    else if (req.url === '/api/save') { for await (const part of req) res.write(part); res.end() }
    else { res.setHeader('content-type', 'text/html'); res.end(html) }
  })
  const upstream = await listen(appServer, t)
  const hmr = new WebSocketServer({ server: appServer })
  hmr.on('connection', socket => socket.on('message', () => socket.send('hmr')))
  const { app, server } = previewServer()
  const mew = await listen(server, t)
  const tunnel = await tunnelTo(mew, t)
  const entry = previewEntryPath(upstream + '/deep/start?q=one#two')
  app.get('/', (_req, res) => res.type('html').send('<a target="_blank" rel="noopener" href="' + entry + '">Open app</a>'))
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ ignoreHTTPSErrors: true })
  await page.context().addCookies([{ name: 'mew_session', value: createSession(owner.email), url: tunnel, secure: true, httpOnly: true, sameSite: 'Lax' }])
  await page.context().setExtraHTTPHeaders({ authorization: 'Bearer tunnel-only', 'x-tunnel-identity': 'viewer' })
  await page.goto(tunnel)
  const opened = page.waitForEvent('popup')
  await page.getByRole('link').click()
  const tab = await opened
  await tab.waitForURL(tunnel + entry)
  const frame = tab.frameLocator('iframe')
  await frame.getByText('module native hmr /deep/start ?q=one #two true', { exact: true }).waitFor({ timeout: 6500 })
  await frame.getByRole('button').click()
  await frame.getByText('/next?q=updated#done', { exact: true }).waitFor()
  const shortcut = tunnel + '/p:' + new URL(upstream).port + '/deep/start?handoff=x&url=%2Ftest#two'
  await tab.goto(shortcut)
  await tab.getByText('module native hmr /deep/start ?handoff=x&url=%2Ftest #two false', { exact: true }).waitFor({ timeout: 6500 })
  assert.equal(tab.url(), shortcut)
  await tab.getByRole('button').click()
  await tab.getByText('/next?q=updated#done', { exact: true }).waitFor()
  await tab.reload()
  await tab.getByText('module native hmr /next ?q=updated #done false', { exact: true }).waitFor({ timeout: 6500 })
  assert.ok(headers.every(header => !header.cookie && !header['x-forwarded-for'] && !header['x-tunnel-identity'] && header.authorization !== 'Bearer tunnel-only'))
  assert.ok(headers.some(header => header.authorization === 'Bearer app-request' && header['x-app-revision'] === 'three'))
})

test('Vite updates a running project in the same preview frame through a TLS tunnel', { timeout: 25_000 }, async t => {
  upsertUser(owner.email, owner.user)
  const directory = await mkdtemp(path.join(os.tmpdir(), 'mew-preview-vite-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(path.join(directory, 'index.html'), '<main id="value"></main><script type="module" src="/main.js"></script>')
  await writeFile(path.join(directory, 'main.js'), `
    import { value } from './value.js'
    document.getElementById('value').textContent = value
    import.meta.hot.accept('./value.js', update => {
      document.getElementById('value').textContent = 'updated: ' + update.value
    })
  `)
  const source = path.join(directory, 'value.js')
  await writeFile(source, "export const value = 'original'")
  const { createServer } = await import('vite')
  const vite = await createServer({ root: directory, configFile: false, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } })
  t.after(() => vite.close())
  await vite.listen()
  const address = vite.httpServer?.address()
  assert.ok(address && typeof address === 'object')
  const direct = await listen(previewServer().server, t)
  const tunnel = await tunnelTo(direct, t)
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ ignoreHTTPSErrors: true })
  await page.context().addCookies([{ name: 'mew_session', value: createSession(owner.email), url: tunnel, secure: true, httpOnly: true, sameSite: 'Lax' }])
  const connected = page.waitForEvent('console', { predicate: message => message.text().includes('[vite] connected'), timeout: 8000 })
  await Promise.all([connected, page.goto(tunnel + previewEntryPath('http://127.0.0.1:' + address.port + '/'))])
  const frame = page.frameLocator('iframe')
  await frame.getByText('original', { exact: true }).waitFor({ timeout: 5000 })
  await writeFile(source, "export const value = 'changed'")
  await frame.getByText('updated: changed', { exact: true }).waitFor({ timeout: 5000 })
})

test('an app at /p:PORT scripts its own frames and keeps its storage apart from Mew', { timeout: 20_000 }, async t => {
  upsertUser(owner.email, owner.user)
  const assets: string[] = []
  const upstream = await listen(http.createServer((req, res) => {
    if (req.url === '/child') { res.setHeader('content-type', 'text/html'); res.end('<p>loaded</p>'); return }
    if (req.url === '/logo.svg') { assets.push(req.url); res.setHeader('content-type', 'image/svg+xml'); res.end('<svg xmlns="http://www.w3.org/2000/svg" width="7" height="7"/>'); return }
    res.setHeader('content-type', 'text/html')
    res.end(`<output></output><iframe id="written"></iframe><iframe id="loaded"></iframe><script type="module">
      const load = (frame, key, value) => new Promise(resolve => { frame.onload = () => resolve(frame.contentDocument); frame[key] = value })
      const written = await load(document.querySelector('#written'), 'srcdoc', '<img src="/logo.svg"><p>written</p>')
      const loaded = await load(document.querySelector('#loaded'), 'src', '/child')
      const visits = Number(localStorage.visits ?? 0) + 1
      localStorage.clear()
      localStorage.visits = visits
      localStorage.setItem('other', 'x')
      document.querySelector('output').textContent = [written.body.textContent, written.images[0].naturalWidth, loaded.body.textContent, visits, localStorage.getItem('visits'), Object.keys(localStorage).sort(), location.href].join(' ')
    </script>`)
  }), t)
  const { app, server } = previewServer()
  app.get('/', (_req, res) => { res.type('html').send('Mew') })
  const mew = await listen(server, t)
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.context().addCookies([{ name: 'mew_session', value: createSession(owner.email), url: mew, httpOnly: true, sameSite: 'Lax' }])
  await page.goto(mew)
  await page.locator('body').evaluate(body => { body.ownerDocument.defaultView!.localStorage.setItem('visits', 'mew') })
  const port = new URL(upstream).port, address = mew + '/p:' + port
  await page.goto(address + '#two')
  const result = (visits: number) => page.getByText(`written 7 loaded ${visits} ${visits} other,visits http://localhost:${port}/#two`, { exact: true }).waitFor({ timeout: 5000 })
  await result(1)
  assert.equal(page.url(), address + '/#two')
  await page.reload()
  await result(2)
  assert.deepEqual(assets, ['/logo.svg', '/logo.svg'])
  await page.goto(mew)
  assert.equal(await page.locator('body').evaluate(body => body.ownerDocument.defaultView!.localStorage.getItem('visits')), 'mew')
})
