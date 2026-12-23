import fs from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, fork, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'

const execute = promisify(execFile)

async function verifyHost(child: ChildProcess, preview: boolean) {
  const closed = once(child, 'close')
  const lines = child.stdout && createInterface({ input: child.stdout })
  let readinessTimeout: NodeJS.Timeout | undefined
  let exitCode: unknown
  try {
    const ready = new Promise<string>((resolve, reject) => {
      readinessTimeout = setTimeout(() => reject(new Error('Packaged Windows startup timed out')), 60_000)
      void closed.then(([code]) => reject(new Error(`Packaged Windows process exited before readiness (${code})`)), reject)
      if (preview) {
        lines?.on('line', line => {
          const match = /^mew: (http:\/\/127\.0\.0\.1:\d+)\s*$/.exec(line)
          if (match) resolve(match[1]!)
        })
      } else {
        child.on('message', (message: { type?: string; message?: string; url?: string }) => {
          if (message.type === 'error') reject(new Error(message.message))
          if (message.type === 'ready' && message.url) resolve(message.url)
        })
      }
    })
    const url = await ready
    const response = await fetch(`${url}/api/auth/me`, { signal: AbortSignal.timeout(5000) })
    if (!response.ok) throw new Error('Packaged Windows authentication bootstrap failed')
    if (preview && !(await response.json() as { setupRequired?: boolean }).setupRequired) throw new Error('The native Windows CLI did not enable fresh administrator setup')
    const html = await fetch(url, { signal: AbortSignal.timeout(5000) })
    if (!html.ok || !(await html.text()).includes('<html')) throw new Error('Packaged Windows UI assets failed')
  } finally {
    clearTimeout(readinessTimeout)
    lines?.close()
    const forced = setTimeout(() => child.kill(), 5000)
    try {
      if (child.connected) child.send({ type: 'shutdown' }, () => {})
      exitCode = (await closed)[0]
    } finally { clearTimeout(forced) }
  }
  if (preview && exitCode !== 143) throw new Error(`Windows CLI did not finish its shutdown (${exitCode})`)
}

if (process.platform !== 'win32') throw new Error('Windows verification requires Windows')
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-runtime-verify-'))
try {
  const source = path.resolve(import.meta.dirname, '..')
  const cli = await import(pathToFileURL(path.join(source, 'apps/cli/src/runtime.mjs')).href)
  const version = JSON.parse(await fs.readFile(path.join(source, 'apps/cli/package.json'), 'utf8')).version
  const artifact = path.resolve(process.argv[2], `mew-runtime-win32-${process.arch}.tar.gz`)
  const cache = path.join(temporary, 'cache')
  const runtime = await cli.prepareRuntime({ version, target: cli.runtimeTarget(), cacheDir: cache, fetchImpl: async (url: string) => new Response(Readable.toWeb(createReadStream(url.endsWith('SHA256SUMS') ? artifact + '.sha256' : artifact)) as ReadableStream) })
  const workspace = path.join(temporary, 'workspace'), data = path.join(temporary, 'data')
  await fs.mkdir(workspace)
  const env = { ...process.env, LOCALAPPDATA: path.join(temporary, 'local'), DATABASE_URL: '', MEW_DATA_DIR: data, MEW_WORKSPACE: workspace, MEW_TEAM_PORT: '0', MEW_BIND: '127.0.0.1', MEW_DISTRIBUTION: 'release', MEW_MULTIPLEXER: path.join(runtime, 'bin/psmux.exe'), MEW_WINDOWS_PROCESS_HOST: path.join(runtime, 'native/windows/process-host.exe') }
  await execute(process.execPath, ['--test', 'server/platform.test.ts', 'server/windows-native.test.ts'], { cwd: source, env, timeout: 120_000, maxBuffer: 1024 * 1024 })
  if (process.arch === 'x64') {
    // Deliver a termination event to the CLI from the fixture without forcing
    // termination via ChildProcess.kill(), which cannot signal on Windows.
    const preload = `data:text/javascript,${encodeURIComponent(`
      process.once('message', () => {
        process.emit('SIGTERM')
        process.disconnect()
      })
      process.channel.unref()
    `)}`
    const child = fork(path.join(source, 'apps/cli/bin/mew.mjs'), ['--native-windows', '--foreground', '--no-autostart', '--no-open', '--port', '0', '--cache-dir', cache], {
      cwd: workspace, env,
      stdio: ['ignore', 'pipe', 'inherit', 'ipc'], execArgv: ['--import', preload],
    })
    await verifyHost(child, true)
  } else {
    const child = fork(path.join(runtime, 'server/cli-host.js'), [], {
      cwd: workspace, env: { ...env, MEW_OWNER_EMAIL: 'owner@example.test' },
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: [],
    })
    await verifyHost(child, false)
  }
} finally {
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 15, retryDelay: 200 }).catch(error => {
    console.warn(`[release-windows-verify] cleanup failed for ${temporary}:`, error)
  })
}
