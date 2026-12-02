import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { CONTAINER_UPDATE_MESSAGE, latestMewRelease, ORIGINAL_INSTALLER_MESSAGE, packagedMewInstall, packagedMewUpdate, releaseUpdateInstructionFor } from './mewReleaseUpdate.ts'

const cliAssets = ['install.sh', 'SHA256SUMS', 'mew-cli-standalone.tar.gz', 'mew-runtime-linux-arm64.tar.gz']
const termuxAssets = ['install-termux.sh', 'mew-source.tar.gz']
const windowsAssets = ['mew-windows-setup-x64.exe', 'mew-windows-setup-x64.exe.sha256']
const powershellAssets = ['install.ps1', 'SHA256SUMS', 'mew-cli-standalone.tar.gz', 'mew-runtime-win32-x64.tar.gz']
const containerAssets = ['SHA256SUMS', 'mew-runtime-linux-x64.tar.gz', 'mew-runtime-linux-arm64.tar.gz']

const release = (tag: string, assets: string[], options = {}) => ({
  tag_name: tag, draft: false, prerelease: false,
  assets: assets.map(name => ({ name, state: 'uploaded' })),
  ...options,
})

test('the application root identifies source installs, CLI launchers, container images, and Termux archives without consulting Git', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-install-channel-'))
  t.after(() => fs.rm(root, { force: true, recursive: true }))

  assert.equal(packagedMewInstall(root, {}), null)
  for (const channel of ['curl', 'windows', 'powershell', 'container']) {
    assert.deepEqual(packagedMewInstall(root, {
      MEW_DISTRIBUTION: 'release', MEW_INSTALL_CHANNEL: channel, MEW_INSTALL_VERSION: '0.2.1',
    }), { channel, version: '0.2.1' })
  }
  assert.deepEqual(packagedMewInstall(root, { MEW_DISTRIBUTION: 'release', MEW_INSTALL_CHANNEL: 'npm', MEW_INSTALL_VERSION: '0.2.1' }), { channel: 'unknown', version: '0.2.1' })
  assert.deepEqual(packagedMewInstall(root, { MEW_DISTRIBUTION: 'release' }), { channel: 'unknown', version: null })
  assert.equal(releaseUpdateInstructionFor(root, { MEW_DISTRIBUTION: 'release', MEW_INSTALL_CHANNEL: 'container' }), CONTAINER_UPDATE_MESSAGE)
  assert.equal(releaseUpdateInstructionFor(root, { MEW_DISTRIBUTION: 'release', MEW_INSTALL_CHANNEL: 'curl' }), ORIGINAL_INSTALLER_MESSAGE)

  await fs.writeFile(path.join(root, '.mew-termux-source'), 'source commit\n')
  assert.deepEqual(packagedMewInstall(root, {}), { channel: 'termux', version: null })
  await fs.writeFile(path.join(root, '.mew-install-version'), '0.2.2\n')
  assert.deepEqual(packagedMewInstall(root, {}), { channel: 'termux', version: '0.2.2' })

  await fs.rm(path.join(root, '.mew-termux-source'))
  await fs.writeFile(path.join(root, 'mew-runtime.json'), '{}')
  assert.deepEqual(packagedMewInstall(root, {}), { channel: 'unknown', version: null })
  await fs.writeFile(path.join(root, 'mew-runtime.json'), JSON.stringify({ version: '0.3.0' }))
  assert.deepEqual(packagedMewInstall(root, { MEW_INSTALL_CHANNEL: 'container' }), { channel: 'container', version: '0.3.0' })
})

test('GitHub checks only discover complete releases for their channel and platform', async () => {
  const responses = [
    release('mew-cli-v0.9.0', cliAssets),
    release('v0.10.0', cliAssets),
    release('v0.11.0', cliAssets.slice(0, -1)),
    release('v0.12.0', cliAssets, { draft: true }),
    release('v0.13.0', cliAssets, { prerelease: true }),
    release('v0.14.0', cliAssets, {
      assets: cliAssets.map(name => ({ name, state: 'new' })),
    }),
    release('v0.15.0', [...cliAssets.slice(0, -1), 'mew-runtime-darwin-arm64.tar.gz']),
    release('v0.16.0', powershellAssets),
    release('v0.17.0', powershellAssets.slice(0, -1)),
    release('v0.18.0', containerAssets),
    release('mew-windows-v0.8.0', windowsAssets),
    release('mew-windows-v0.9.0', windowsAssets.slice(0, -1)),
    release('mew-termux-v0.7.0', termuxAssets, { prerelease: true }),
    release('mew-termux-v0.8.0', termuxAssets.slice(0, -1), { prerelease: true }),
  ]
  const fetchRelease = async () => Response.json(responses)
  assert.equal(await latestMewRelease('curl', { fetchRelease, platform: 'linux', arch: 'arm64' }), '0.10.0')
  assert.equal(await latestMewRelease('curl', { fetchRelease, platform: 'darwin', arch: 'arm64' }), '0.15.0')
  assert.equal(await latestMewRelease('windows', { fetchRelease }), '0.8.0')
  assert.equal(await latestMewRelease('powershell', { fetchRelease }), '0.16.0')
  assert.equal(await latestMewRelease('termux', { fetchRelease }), '0.7.0')
  assert.equal(await latestMewRelease('container', { fetchRelease, platform: 'linux', arch: 'x64' }), '0.18.0')
  assert.equal(await latestMewRelease('container', { fetchRelease, platform: 'linux', arch: 'arm64' }), '0.18.0')
  await assert.rejects(() => latestMewRelease('curl', { fetchRelease, platform: 'linux', arch: 'x64' }), /최신 배포 버전/)
})

test('PowerShell, Termux, and container installations prefer unified vX.Y.Z tags and preserve legacy tag URLs', async t => {
  const mocked = t.mock.method(globalThis, 'fetch', async () => Response.json([
    release('mew-cli-v0.2.0', powershellAssets),
    release('v0.2.0', [...powershellAssets, ...termuxAssets, ...containerAssets]),
    release('mew-termux-v0.2.0', termuxAssets),
  ]))
  const unified = await packagedMewUpdate({ channel: 'powershell', version: '0.1.6' }, true)
  assert.equal(unified.available, true)
  assert.match(unified.updateInstruction!, /install\.ps1/)
  assert.equal(unified.updateUrl, 'https://github.com/s-saens/mew/releases/tag/v0.2.0')

  const unifiedTermux = await packagedMewUpdate({ channel: 'termux', version: '0.1.8' }, true)
  assert.equal(unifiedTermux.available, true)
  assert.equal(unifiedTermux.latestVersion, '0.2.0')
  assert.equal(unifiedTermux.updateUrl, 'https://github.com/s-saens/mew/releases/tag/v0.2.0')

  const container = await packagedMewUpdate({ channel: 'container', version: '0.1.8' }, true)
  assert.equal(container.available, true)
  assert.equal(container.supported, true)
  assert.equal(container.latestVersion, '0.2.0')
  assert.equal(container.updateInstruction, CONTAINER_UPDATE_MESSAGE)
  assert.equal(container.updateUrl, 'https://github.com/s-saens/mew/releases/tag/v0.2.0')

  mocked.mock.mockImplementation(async () => Response.json([release('mew-cli-v0.2.1', powershellAssets)]))
  const legacy = await packagedMewUpdate({ channel: 'powershell', version: '0.1.6' }, true)
  assert.equal(legacy.available, true)
  assert.equal(legacy.latestVersion, '0.2.1')
  assert.equal(legacy.updateUrl, 'https://github.com/s-saens/mew/releases/tag/mew-cli-v0.2.1')
})

test('release lookup follows pagination and stops on the final page', async () => {
  const pages: string[] = []
  const fetchRelease = async (url: string | URL | Request) => {
    const page = new URL(String(url)).searchParams.get('page')!
    pages.push(page)
    return page === '1'
      ? Response.json([], { headers: { link: '<https://example.test/>; rel="next"' } })
      : Response.json([release('mew-termux-v0.2.0', termuxAssets)])
  }
  assert.equal(await latestMewRelease('termux', { fetchRelease }), '0.2.0')
  assert.deepEqual(pages, ['1', '2'])
})

test('packaged update check shares concurrent refreshes and recovers from failed refreshes', async t => {
  let version = '0.11.0'
  let failed = false
  const request = t.mock.method(globalThis, 'fetch', async () => {
    return failed
      ? new Response(null, { status: 404 })
      : Response.json(version === 'invalid' ? [] : [release(`v${version}`, termuxAssets)])
  })
  const install = { channel: 'termux', version: '0.10.0' } as const
  const [first, concurrent] = await Promise.all([packagedMewUpdate(install, true), packagedMewUpdate(install, true)])
  assert.deepEqual(first, concurrent)
  assert.equal(first.currentVersion, '0.10.0')
  assert.equal(first.latestVersion, '0.11.0')
  assert.equal(first.available, true)
  assert.equal(first.error, null)
  assert.equal(first.updateUrl, 'https://github.com/s-saens/mew/releases/tag/v0.11.0')
  assert.deepEqual(await packagedMewUpdate(install, false), first)
  assert.equal(request.mock.callCount(), 1)

  failed = true
  const unavailable = await packagedMewUpdate(install, true)
  assert.equal(unavailable.available, false)
  assert.equal(unavailable.latestVersion, null)
  assert.match(unavailable.error!, /404/)
  failed = false
  version = '0.9.0'
  const recovered = await packagedMewUpdate(install, true)
  assert.equal(recovered.latestVersion, '0.9.0')
  assert.equal(recovered.available, false)
  assert.equal(recovered.error, null)
  assert.equal(recovered.updateInstruction, null)

  version = 'invalid'
  assert.match((await packagedMewUpdate(install, true)).error!, /최신 배포 버전/)
  const legacy = await packagedMewUpdate({ channel: 'unknown', version: null }, true)
  assert.equal(legacy.supported, false)
  assert.equal(request.mock.callCount(), 4)
})
