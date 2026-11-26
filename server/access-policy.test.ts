import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import express from 'express'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { FEATURES, defaultCapabilities, normalizeFeatureOverrides, type AccessSettings } from '../shared/access-policy.ts'
import type { RequestAuth } from './reqAuth.ts'

test('retired Android, port preview, and member chat grants are discarded', () => {
  const overrides = { android: true, portPreview: false, browser: true, chat: true }
  for (const feature of Object.keys(overrides)) {
    assert.equal(FEATURES.some(activeFeature => activeFeature === feature), false)
    assert.equal(Object.hasOwn(defaultCapabilities('owner'), feature), false)
  }
  assert.deepEqual(normalizeFeatureOverrides(overrides), {})
})

test('account capabilities and canonical file rules are enforced across HTTP and live collaboration', { timeout: 30_000 }, async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-access-'))
  process.env.MEW_DATA_DIR = path.join(temp, 'data')
  process.env.MEW_WORKSPACE = path.join(temp, 'workspace')
  fs.mkdirSync(process.env.MEW_DATA_DIR, { recursive: true })
  for (const folder of ['docs/public', 'docs/private', 'other', 'dest']) fs.mkdirSync(path.join(process.env.MEW_WORKSPACE, folder), { recursive: true })
  fs.writeFileSync(path.join(process.env.MEW_DATA_DIR, 'guest-access.json'), JSON.stringify({ version: 1, projects: { docs: [{ path: 'public', view: true, edit: true }] } }))
  const { DATA_DIR } = await import('./dataDir.ts')
  assert.equal(DATA_DIR, process.env.MEW_DATA_DIR)
  const paths = await import('./paths.ts')
  const policy = await import('./access-policy.ts')
  const auth = await import('./auth.ts')
  const { createApiApp } = await import('./api.ts')
  const { attachCollabWebSocket } = await import('./collab.ts')
  const { resetTreeWatchers } = await import('./watcher.ts')
  const avatar = 'data:image/png;base64,dGVzdA=='
  const owner: RequestAuth = { role: 'owner', email: 'owner@example.test', mustChangePassword: false }
  const member: RequestAuth = { role: 'member', email: 'member@example.test', mustChangePassword: false }
  const guest: RequestAuth = { role: 'guest', email: null, mustChangePassword: false }
  for (const person of [owner, member]) auth.upsertUser(person.email!, { hash: 'unused', ...(person === member ? { avatarDataUrl: avatar } : {}), role: person.role as 'owner' | 'member', createdAt: 0, passwordChangedAt: 0, mustChangePassword: false })
  for (const [file, content] of Object.entries({ 'public/readme.md': 'visible needle', 'public/hidden.md': 'hidden needle', 'private/secret.md': 'secret needle', '.env': 'SECRET=true' })) fs.writeFileSync(path.join(paths.DOCS_ROOT, file), content)
  fs.symlinkSync(path.join(paths.DOCS_ROOT, 'private'), path.join(paths.DOCS_ROOT, 'alias'), 'dir')
  fs.symlinkSync(os.tmpdir(), path.join(paths.DOCS_ROOT, 'escape'), 'dir')
  const app = express()
  app.use((req, _res, next) => { req.auth = req.headers['x-test-account'] === 'owner' ? owner : req.headers['x-test-account'] === 'guest' ? guest : member; next() })
  app.use('/api', createApiApp())
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  const base = `http://127.0.0.1:${address.port}/api`
  async function request(route: string, method = 'GET', body?: unknown, account = 'member') {
    return fetch(base + route, { method, headers: { 'x-test-account': account, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
  }
  const sockets: WebSocket[] = []
  try {
    assert.equal(policy.canUse(member, 'agent'), false)
    assert.equal(policy.canUse(owner, 'terminal'), true)
    for (const [route, method] of [['/android/status', 'GET'], ['/android-url?url=http://localhost:8080', 'GET'], ['/android/commands/emulator/run', 'POST']]) {
      assert.equal((await request(route, method, undefined, 'owner')).status, 404, route)
    }
    for (const [route, method] of [
      ['/speech', 'GET'], ['/speech/config', 'PUT'], ['/speech/test', 'POST'], ['/speech/transcribe', 'POST'], ['/speech/install', 'POST'],
    ]) {
      assert.equal((await request(route, method, undefined, 'owner')).status, 404, route)
    }
    const chatFile = path.join(DATA_DIR, 'chat.json')
    const legacyChat = JSON.stringify({
      version: 2, messages: [{ id: 'old-message', author: owner.email, time: 1, text: 'Historical message' }], reads: {},
    })
    fs.writeFileSync(chatFile, legacyChat)
    for (const account of ['owner', 'member']) {
      assert.equal((await request('/chat', 'GET', undefined, account)).status, 404)
      assert.equal((await request('/chat', 'POST', { text: 'New message' }, account)).status, 404)
      assert.equal((await request('/chat', 'DELETE', { conversation: 'group' }, account)).status, 404)
      assert.equal((await request('/chat/read', 'POST', { conversation: 'group' }, account)).status, 404)
    }
    assert.equal((await request('/admin/access/feature', 'PUT', { subject: member.email, feature: 'chat', enabled: true }, 'owner')).status, 400)
    const mention = `@${owner.email} Please review this note.`
    const comment = await request('/comments', 'POST', { path: 'public/readme.md', anchor: { text: 'visible needle', prefix: '', line: 1 }, text: mention })
    assert.equal(comment.status, 200)
    const comments = await (await request('/comments?path=public/readme.md')).json() as { threads: { comments: { text: string }[] }[] }
    assert.equal(comments.threads[0]?.comments[0]?.text, mention)
    assert.equal(fs.readFileSync(chatFile, 'utf8'), legacyChat)
    for (const account of ['member', 'guest']) {
      assert.equal((await request('/agent-runtimes/codex/models', 'GET', undefined, account)).status, 403)
      assert.equal((await request('/git/github-auth', 'GET', undefined, account)).status, 403)
      assert.equal((await request('/git/remote', 'POST', { action: 'push', workspace: paths.WORKSPACE_ROOT }, account)).status, 403)
      assert.equal((await request('/git/branches', 'GET', undefined, account)).status, 403)
      assert.equal((await request('/git/branches', 'POST', { action: 'create', ref: 'HEAD', name: 'denied', workspace: paths.WORKSPACE_ROOT }, account)).status, 403)
      assert.equal((await request('/git/discard', 'POST', { files: ['file.txt'], workspace: paths.WORKSPACE_ROOT }, account)).status, 403)
      assert.equal((await request('/git/github-auth', 'POST', undefined, account)).status, 403)
      assert.equal((await request('/git/github-auth/unknown/stop', 'POST', undefined, account)).status, 403)
      assert.equal((await request('/git/github-auth/unknown/browser', 'POST', undefined, account)).status, 403)
    }
    policy.setFeature(member.email!, 'git', true)
    assert.equal((await request('/git/remote', 'POST', { action: 'pull', workspace: '/stale' }, 'owner')).status, 409)
    assert.equal((await request('/git/discard', 'POST', { files: ['file.txt'], workspace: '/stale' }, 'owner')).status, 409)
    assert.equal((await request('/git/github-auth/unknown/browser', 'POST')).status, 403, 'Git access alone does not grant the native browser')
    policy.setFeature(member.email!, 'nativeBrowser', true)
    assert.equal((await request('/git/github-auth/unknown/browser', 'POST')).status, 404, 'browser and Git grants permit only an existing GitHub authentication job')
    policy.setFeature(member.email!, 'nativeBrowser', null)
    assert.equal((await request('/git-connections/github', 'GET', undefined, 'guest')).status, 403)
    policy.setFeature(member.email!, 'git', null)
    assert.equal((await request('/fs/agent-guidance')).status, 403)
    assert.equal((await request('/fs/agent-guidance', 'PUT', { key: 'language', value: 'ko', revision: '' })).status, 403)
    assert.equal((await request('/fs/agent-guidance', 'PUT', {}, 'guest')).status, 403)
    assert.equal((await request('/fs/agent-guidance', 'GET', undefined, 'guest')).status, 403)
    const guidance = await request('/fs/agent-guidance', 'GET', undefined, 'owner')
    assert.equal(guidance.status, 200)
    const guidancePath = (await guidance.json() as { path: string }).path
    assert.equal(guidancePath, path.join(DATA_DIR, 'agent-accounts', createHash('sha256').update(owner.email!).digest('hex'), 'agent-guidance.md'))
    assert.equal((await request('/fs/file', 'PUT', { path: guidancePath, content: 'denied' })).status, 403)
    assert.equal((await request('/fs/file', 'PUT', { path: guidancePath, content: 'Shared instructions' }, 'owner')).status, 200)
    assert.equal(fs.readFileSync(guidancePath, 'utf8'), 'Shared instructions')
    const settings = await (await request('/fs/agent-guidance', 'GET', undefined, 'owner')).json() as { revision: string }
    const settingChange = { key: 'language', value: 'ko', revision: settings.revision }
    assert.equal((await request('/fs/agent-guidance', 'PUT', settingChange, 'owner')).status, 200)
    assert.equal((await request('/fs/agent-guidance', 'PUT', settingChange, 'owner')).status, 409)
    assert.equal((await request('/fs/agent-guidance', 'PUT', { ...settingChange, key: 'invalid' }, 'owner')).status, 400)
    const retrySettings = await (await request('/fs/agent-guidance', 'GET', undefined, 'owner')).json() as { revision: string; capacityRetry: { delaySeconds: number; maxRetries: number } }
    assert.deepEqual(retrySettings.capacityRetry, { delaySeconds: 30, maxRetries: 20 })
    const retryChange = { key: 'capacityRetry', value: { delaySeconds: 15, maxRetries: 0 }, revision: retrySettings.revision }
    assert.equal((await request('/fs/agent-guidance', 'PUT', retryChange)).status, 403)
    assert.equal((await request('/fs/agent-guidance', 'PUT', retryChange, 'owner')).status, 200)
    assert.equal((await request('/fs/agent-guidance', 'PUT', retryChange, 'owner')).status, 409)
    const savedRetrySettings = await (await request('/fs/agent-guidance', 'GET', undefined, 'owner')).json() as typeof retrySettings
    assert.deepEqual(savedRetrySettings.capacityRetry, retryChange.value)
    const beforeInvalidRetry = fs.readFileSync(guidancePath, 'utf8')
    for (const value of [{ delaySeconds: 0, maxRetries: 1 }, { delaySeconds: 30, maxRetries: 101 }, { delaySeconds: 30, maxRetries: 20, extra: true }]) {
      assert.equal((await request('/fs/agent-guidance', 'PUT', { ...retryChange, value, revision: savedRetrySettings.revision }, 'owner')).status, 400)
    }
    assert.equal(fs.readFileSync(guidancePath, 'utf8'), beforeInvalidRetry)
    assert.equal((await request('/fs/file', 'PUT', { path: guidancePath, content: 'stale', expectedContent: 'Shared instructions' }, 'owner')).status, 409)

    assert.deepEqual(policy.fileAccess(guest, 'docs', 'public/readme.md'), { view: true, edit: true })
    assert.equal(policy.fileAccess(guest, 'docs', '.env').view, false)
    const nestedRepo = path.join(paths.DOCS_ROOT, 'public', 'repository')
    fs.mkdirSync(path.join(nestedRepo, '.git'), { recursive: true })
    fs.writeFileSync(path.join(nestedRepo, '.git', 'config'), 'fixture git config')
    fs.writeFileSync(path.join(nestedRepo, 'note.md'), 'fixture')
    assert.equal((await request('/file?project=docs&path=public/repository/.git/config', 'GET', undefined, 'owner')).status, 200)
    assert.equal((await request('/file?project=docs&path=public/repository/.git/config', 'GET', undefined, 'guest')).status, 403)
    policy.setFileRule(member.email!, 'docs', 'public/repository/.git/config', 'view')
    assert.equal((await request('/file?project=docs&path=public/repository', 'DELETE')).status, 403)
    assert.equal(fs.existsSync(nestedRepo), true)
    assert.equal((await request('/file?project=docs&path=public/repository', 'DELETE', undefined, 'owner')).status, 200)
    assert.equal(fs.existsSync(nestedRepo), false)
    const protectedRepo = path.join(paths.DOCS_ROOT, 'public', 'with-dependencies')
    fs.mkdirSync(path.join(protectedRepo, 'node_modules'), { recursive: true })
    fs.writeFileSync(path.join(protectedRepo, 'node_modules', 'fixture'), 'fixture')
    assert.equal((await request('/file?project=docs&path=public/with-dependencies', 'DELETE', undefined, 'owner')).status, 403)
    assert.equal(fs.existsSync(protectedRepo), true)
    fs.rmSync(protectedRepo, { recursive: true, force: true })
    assert.equal((await request('/fs/cloud-storage')).status, 403)
    assert.equal((await request('/fs/cloud-storage', 'GET', undefined, 'guest')).status, 403)
    const cloudResponse = await request('/fs/cloud-storage', 'GET', undefined, 'owner')
    assert.equal(cloudResponse.status, 200)
    assert.ok(Array.isArray((await cloudResponse.json() as { folders: unknown }).folders))
    assert.equal((await request('/fs/favorites')).status, 403)
    const missingPath = path.join(temp, 'new-parent', 'new-project')
    for (const account of ['member', 'guest']) {
      assert.equal((await request('/fs/directory', 'POST', { path: missingPath }, account)).status, 403)
    }
    const missingResponse = await request(`/fs/entries?path=${encodeURIComponent(missingPath)}`, 'GET', undefined, 'owner')
    assert.equal(missingResponse.status, 404)
    assert.deepEqual((await missingResponse.json() as { missing: unknown }).missing, { path: missingPath, existingPath: temp, missingName: 'new-parent' })
    assert.equal(fs.existsSync(missingPath), false)
    assert.equal((await request('/fs/directory', 'POST', { path: missingPath }, 'owner')).status, 200)
    assert.equal(fs.statSync(missingPath).isDirectory(), true)
    assert.equal((await request('/fs/directory', 'POST', { path: '' }, 'owner')).status, 400)
    assert.equal((await request('/fs/favorites', 'GET', undefined, 'guest')).status, 403)
    assert.equal((await request('/fs/favorites', 'PUT', { path: temp, favorite: true })).status, 403)
    assert.equal((await request('/fs/favorites', 'PUT', { path: temp, favorite: true }, 'guest')).status, 403)
    assert.equal((await request('/fs/favorites', 'PUT', { path: 'relative', favorite: true }, 'owner')).status, 400)
    assert.equal((await request('/fs/favorites', 'PUT', { path: temp, favorite: true }, 'owner')).status, 200)
    const ownerFavorites = await (await request('/fs/favorites', 'GET', undefined, 'owner')).json() as { folders: { path: string }[] }
    assert.ok(ownerFavorites.folders.some(folder => folder.path === fs.realpathSync(temp)))
    const cwdSuggestions = `/agent-cwd/suggestions?input=${encodeURIComponent(paths.WORKSPACE_ROOT + path.sep)}`
    for (const account of ['member', 'guest']) {
      assert.equal((await request(cwdSuggestions, 'GET', undefined, account)).status, 403)
    }
    assert.equal((await request(cwdSuggestions, 'GET', undefined, 'owner')).status, 200)
    policy.setFeature(member.email!, 'serverFiles', true)
    assert.equal(policy.canUse(member, 'agent'), false)
    assert.equal(policy.canUse(member, 'terminal'), false)
    const serverFileSuggestions = await request(cwdSuggestions)
    assert.equal(serverFileSuggestions.status, 200, 'project folder suggestions work with serverFiles alone')
    assert.ok((await serverFileSuggestions.json() as { dirs: { name: string; path: string }[] }).dirs.some(folder => folder.name === 'docs' && folder.path === paths.DOCS_ROOT))
    assert.equal((await request('/agent-cwd')).status, 403, 'serverFiles does not grant agent session cwd validation')
    const memberResponse = await request('/fs/favorites')
    assert.equal(memberResponse.status, 200)
    const memberFavorites = await memberResponse.json() as { folders: { path: string }[] }
    assert.equal(memberFavorites.folders.some(folder => folder.path === fs.realpathSync(temp)), false)
    assert.equal((await request('/fs/favorites', 'PUT', { path: temp, favorite: true })).status, 200)
    assert.equal((await request('/fs/favorites', 'PUT', { path: temp, favorite: false })).status, 200)
    const ownerAgain = await (await request('/fs/favorites', 'GET', undefined, 'owner')).json() as { folders: { path: string }[] }
    assert.ok(ownerAgain.folders.some(folder => folder.path === fs.realpathSync(temp)))
    policy.setFeature(member.email!, 'serverFiles', null)
    assert.equal((await request(cwdSuggestions)).status, 403, 'revoking serverFiles removes folder suggestion access')
    assert.equal((await request('/admin/access')).status, 403)
    const access = await (await request('/admin/access', 'GET', undefined, 'owner')).json() as AccessSettings
    assert.equal(access.rows.find(row => row.subject === member.email)?.avatarDataUrl, avatar)
    assert.equal(access.rows.find(row => row.subject === 'guest')?.avatarDataUrl, null)
    assert.equal((await request('/admin/access/feature', 'PUT', { subject: member.email, feature: 'agent', enabled: true }, 'owner')).status, 200)
    assert.equal(policy.canUse(member, 'agent'), true)
    const externalPath = path.join(temp, 'outside.md')
    fs.writeFileSync(externalPath, '# External')
    const externalLink = `/agent-file-link?href=${encodeURIComponent(externalPath + ':2')}`
    assert.deepEqual(await (await request(externalLink)).json(), { target: null })
    policy.setFeature(member.email!, 'serverFiles', true)
    assert.deepEqual(await (await request(externalLink)).json(), { target: { external: true, path: externalPath, line: 2 } })
    assert.deepEqual(await (await request(`/fs/file?path=${encodeURIComponent(externalPath)}`)).json(), { path: externalPath, content: '# External' })
    policy.setFeature(member.email!, 'serverFiles', null)

    assert.equal(policy.canUse(member, 'terminal'), false)
    assert.equal((await request(cwdSuggestions)).status, 200, 'agent-only folder suggestions remain available')
    assert.equal((await request('/agent-sets')).status, 200)
    assert.equal((await request('/agent-runtimes/unknown/models')).status, 400)
    assert.equal((await request('/agent-runtimes/tmux/models')).status, 400)
    assert.equal((await request('/tmux/sessions')).status, 403)
    assert.equal((await request('/browser-dom/tabs')).status, 404)
    assert.equal((await request('/remote-desktop/status')).status, 404, 'removed desktop API is unavailable')
    assert.equal((await request('/admin/access/feature', 'PUT', { subject: 'guest', feature: 'terminal', enabled: true }, 'owner')).status, 400)
    assert.equal((await request('/admin/users/owner%40example.test/role', 'PUT', { role: 'member' }, 'owner')).status, 400)
    policy.setFeature(member.email!, 'agent', null)
    assert.equal(policy.canUse(member, 'agent'), false)
    policy.setFeature(member.email!, 'terminal', true)
    assert.equal((await request(cwdSuggestions)).status, 200, 'terminal-only folder suggestions remain available')
    policy.setFeature(member.email!, 'terminal', null)
    assert.equal((await request(cwdSuggestions)).status, 403)
    policy.setFileRule(member.email!, 'docs', '', 'deny')
    policy.setFileRule(member.email!, 'docs', 'public', 'edit')
    policy.setFileRule(member.email!, 'docs', 'public/hidden.md', 'deny')
    policy.setFeature(member.email!, 'git', true)
    assert.equal((await request('/git/github-auth?project=docs')).status, 403)
    assert.equal((await request('/git/github-auth?project=docs', 'POST')).status, 403)
    assert.equal((await request('/git/remote?project=docs', 'POST', { action: 'push', workspace: paths.WORKSPACE_ROOT })).status, 403)
    assert.equal((await request('/git/branches?project=docs')).status, 403)
    assert.equal((await request('/git/branches?project=docs', 'POST', { action: 'switch', ref: 'refs/heads/main', workspace: paths.WORKSPACE_ROOT })).status, 403)
    policy.setFeature(member.email!, 'git', null)
    assert.equal(policy.fileAccess(member, '.workspace', 'docs/private/secret.md').view, false)
    assert.equal(policy.fileAccess(member, 'docs', 'alias/secret.md').view, false)
    assert.equal(policy.fileAccess(owner, 'docs', 'escape/new.txt').edit, false)
    for (const route of ['file', 'raw', 'download', 'file-at-commit', 'file-history', 'table-layout', 'comments', 'pdf']) {
      assert.equal((await request(`/${route}?project=docs&path=private%2Fsecret.md`)).status, 403, route)
    }
    assert.equal((await request('/file?project=docs&path=public/readme.md')).status, 200)
    assert.equal((await request('/file', 'PUT', { project: 'docs', path: 'private/secret.md', content: 'tampered' })).status, 403)
    assert.equal(fs.readFileSync(path.join(paths.DOCS_ROOT, 'private/secret.md'), 'utf8'), 'secret needle')
    for (const [route, body] of [
      ['/rename', { oldPath: 'public', newPath: 'moved' }],
      ['/copy', { path: 'private/secret.md' }],
      ['/copy-into', { srcPath: 'public', destDir: '' }],
      ['/new-document', { relPath: 'private/new.md', title: 'No' }],
      ['/new-folder', { relPath: 'private/new' }],
      ['/search/replace', { path: 'private/secret.md', query: 'secret', replace: 'oops' }],
    ] as const) assert.equal((await request(route, 'POST', { project: 'docs', ...body })).status, 403, route)
    assert.equal((await request('/file?project=docs&path=public', 'DELETE')).status, 403)
    const tree = await (await request('/tree?project=docs&path=public&v=1')).json() as { entries: { path: string }[] }
    assert.deepEqual(tree.entries.map(item => item.path), ['public/readme.md'])
    const search = await (await request('/search?project=docs&q=needle')).json() as { results: { path: string }[] }
    assert.deepEqual(search.results.map(item => item.path), ['public/readme.md'])
    const fileSearch = await (await request('/search/files?q=secret')).json() as { results: { path: string }[] }
    assert.equal(fileSearch.results.length, 0)
    assert.equal((await request('/db?project=docs')).status, 403)
    assert.equal((await request('/db?project=.workspace')).status, 403)
    assert.equal((await request('/admin/access/path?project=docs&path=public')).status, 403)
    assert.equal((await request('/admin/access/feature', 'PUT', { subject: member.email, feature: 'terminal', enabled: true })).status, 403)
    fs.symlinkSync(path.join(paths.DOCS_ROOT, 'public'), path.join(paths.DOCS_ROOT, 'public/loop'), 'dir')
    assert.equal(policy.subtreeAccess(owner, 'docs', 'public', true), false)
    fs.unlinkSync(path.join(paths.DOCS_ROOT, 'public/loop'))
    assert.equal((await request('/file', 'PUT', { project: 'docs', path: 'public/readme.md', content: 'allowed', commit: false })).status, 200)
    policy.setFeature(member.email!, 'filesWrite', false)
    assert.equal((await request('/file', 'PUT', { project: 'docs', path: 'public/readme.md', content: 'no' })).status, 403)
    const readOnly = await (await request('/file?project=docs&path=public/readme.md')).json() as { editable: boolean }
    assert.equal(readOnly.editable, false)
    policy.setFeature(member.email!, 'filesWrite', true)
    attachCollabWebSocket(server, { authorize: req => {
      const room = new URL(req.url!, base).searchParams.get('room')!
      return policy.canUse(member, 'collaboration') && policy.fileAccess(member, 'docs', room.slice(5)).edit
    } })
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}/api/collab?room=docs:public/readme.md`)
    sockets.push(ws); await once(ws, 'open')
    const closed = once(ws, 'close')
    policy.setFileRule(member.email!, 'docs', 'public/readme.md', 'view')
    await closed
    policy.setFileRule(member.email!, 'docs', 'public/readme.md', 'edit')
    const secondSocket = new WebSocket(`ws://127.0.0.1:${address.port}/api/collab?room=docs:public/readme.md`)
    sockets.push(secondSocket); await once(secondSocket, 'open')
    const featureClosed = once(secondSocket, 'close')
    policy.setFeature(member.email!, 'collaboration', false)
    await featureClosed
    policy.setFeature(member.email!, 'filesRead', false)
    assert.equal((await request('/file?project=docs&path=public/readme.md')).status, 403)
    policy.setFeature(member.email!, 'filesRead', true)
    const scope = policy.workspaceScope()
    const wrongWorkspace = await request('/admin/access/path', 'PUT', { subject: member.email, project: 'docs', path: '', access: 'edit', workspace: scope + '-wrong' }, 'owner')
    assert.equal(wrongWorkspace.status, 409)
    assert.equal((await request('/guest-access', 'PUT', { project: 'docs', path: '', view: true, edit: true })).status, 410)
    const migrated = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'access-policy.json'), 'utf8'))
    assert.ok(migrated.workspaces[scope].guest.some((rule: { path: string }) => rule.path === 'docs/public'))
    paths.setWorkspaceRoot(path.join(temp, 'second'))
    fs.mkdirSync(paths.WORKSPACE_ROOT, { recursive: true })
    assert.equal(policy.fileAccess(guest, 'docs', 'public/readme.md').view, false)
    assert.equal(policy.fileAccess(member, 'docs', 'public/readme.md').edit, true)
  } finally {
    sockets.forEach(ws => ws.terminate())
    resetTreeWatchers()
    await new Promise<void>(resolve => server.close(() => resolve()))
    fs.rmSync(temp, { recursive: true, force: true })
  }
})
