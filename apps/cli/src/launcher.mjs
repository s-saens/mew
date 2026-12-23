import { fork, spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import qrcode from 'qrcode-terminal'
import { acquireDataLock, checkLegacyInstance } from './lock.mjs'
import { windowsEnvironment, browserArgs } from './platform/index.mjs'
import { preparePostgres } from './postgres.mjs'
import { resolveLaunchVersion, writeCurrentRuntimePointer } from './runtime.mjs'
import { wslBrowserLaunch } from './wsl.mjs'

async function writeUpdateJob(stateDir, job) {
  if (!stateDir) return
  await fs.mkdir(stateDir, { recursive: true, mode: 0o700 })
  const target = path.join(stateDir, 'update-job.json')
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(temp, JSON.stringify(job) + '\n', { mode: 0o600 })
  await fs.rename(temp, target)
}

export async function checkPort(port) {
  if (!port) return
  const probe = createServer()
  await new Promise((resolve, reject) => {
    probe.once('error', error => reject(new Error(`포트 ${port}를 사용할 수 없습니다 (${error.code}). 기존 mew가 실행 중인지 확인하거나 --port를 지정하세요.`)))
    probe.listen(port, '127.0.0.1', () => probe.close(resolve))
  })
}

export function openBrowser(url, platform = process.platform, { env = process.env, spawnImpl = spawn, warn = console.error, ...context } = {}) {
  const wsl = wslBrowserLaunch(url, { platform, env, ...context })
  const command = wsl?.command || (platform === 'win32' ? path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : platform === 'darwin' ? 'open' : 'xdg-open')
  const child = spawnImpl(command, wsl?.args || (platform === 'win32' ? browserArgs(url) : [url]), { stdio: 'ignore', windowsHide: true })
  let warned = false
  const failed = () => { if (wsl && !warned) { warned = true; warn('[mew] Could not open the Windows browser. Enable Windows interop, then run Mew again to reopen its private setup page.') } }
  child.on('error', failed)
  if (wsl) child.once('exit', code => { if (code !== 0) failed() })
  child.unref()
}

export function runtimeEnvironment(runtime, options, env = process.env) {
  const environment = {
    ...env,
    MEW_DISTRIBUTION: 'release',
    MEW_INSTALL_CHANNEL: options.installChannel || '',
    MEW_INSTALL_VERSION: options.installVersion || '',
    ...(options.supervisedUpdate ? { MEW_SUPERVISED_UPDATE: '1' } : {}),
    MEW_OWNER_EMAIL: options.ownerEmail || '',
    MEW_WORKSPACE: options.workspace,
    MEW_DATA_DIR: options.dataDir,
    MEW_TEAM_PORT: String(options.port),
    MEW_BIND: '127.0.0.1',
    ...(options.databaseUrl || options.nativeWindows ? { DATABASE_URL: options.databaseUrl || '' } : {}),
    MEW_MULTIPLEXER: path.join(runtime, 'bin', process.platform === 'win32' ? 'psmux.exe' : 'tmux'),
    ...(process.platform === 'win32' ? { MEW_WINDOWS_PROCESS_HOST: path.join(runtime, 'native', 'windows', 'process-host.exe') } : {}),
    PATH: [path.join(runtime, 'bin'), path.dirname(process.execPath), path.join(runtime, 'node_modules', '.bin'), env.PATH || env.Path].filter(Boolean).join(path.delimiter),
  }
  return process.platform === 'win32' ? windowsEnvironment(environment) : environment
}

export async function runHost(runtime, options, { log = options.installer ? console.error : console.log, error = console.error, forkImpl = fork, input = process.stdin, output = process.stdout, browser = openBrowser, onReady, onControl, onUpdateRequest, reopenTimeout = 8000 } = {}) {
  const child = forkImpl(path.join(runtime, 'server/cli-host.js'), [], {
    cwd: options.workspace, env: runtimeEnvironment(runtime, options), execArgv: ['--max-semi-space-size=4'], stdio: options.installer ? ['inherit', process.stderr, process.stderr, 'ipc'] : ['inherit', 'inherit', 'inherit', 'ipc'],
  })
  let ready = false, prompting = false, printedRemote = '', exitSignal = null, databaseFailed = false, updateInProgress = false
  options.databaseFailure?.catch(() => { databaseFailed = true; error('The managed database stopped unexpectedly. Mew is stopping; check its local log.'); child.kill('SIGTERM') })
  const openRequests = []
  let firstReady
  const initialReady = new Promise(resolve => { firstReady = resolve })
  let pendingSetupRequests = 0
  const abort = new AbortController()
  let shutdownTimer, switchTimer
  const stop = signal => {
    exitSignal = signal; abort.abort()
    if (process.platform === 'win32' && child.connected) {
      child.send({ type: 'shutdown' })
      shutdownTimer = setTimeout(() => child.kill('SIGKILL'), 4000); shutdownTimer.unref()
    } else child.kill(signal)
  }
  onControl?.({
    stop,
    async reopen() {
      await initialReady
      if (!child.connected) throw new Error('Mew is not running.')
      return new Promise((resolve, reject) => {
        const request = {
          resolve: value => { clearTimeout(timer); resolve(value) },
          reject: error => { clearTimeout(timer); reject(error) },
        }
        const timer = setTimeout(() => {
          const index = openRequests.indexOf(request)
          if (index >= 0) openRequests.splice(index, 1)
          reject(new Error('Mew did not return a browser address. Try reopening it.'))
        }, reopenTimeout)
        openRequests.push(request)
        if (openRequests.length === 1) send({ type: 'setup-url-request' })
      })
    },
  })
  const interrupt = () => stop('SIGINT'), terminate = () => stop('SIGTERM')
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', terminate)
  let timeout
  const startTimeout = () => {
    clearTimeout(timeout)
    timeout = setTimeout(() => { if (!ready && !prompting) { error('mew 시작을 확인하지 못했습니다. 다시 실행하세요.'); child.kill('SIGTERM') } }, 60_000)
  }
  startTimeout()
  const send = message => { if (child.connected) child.send(message) }
  const installerInput = options.installer ? createInterface({ input, terminal: false, crlfDelay: Infinity }) : null
  installerInput?.on('line', line => {
    if (line !== 'MEW_INSTALLER_OPEN' || !ready || !child.connected) return
    pendingSetupRequests++
    send({ type: 'setup-url-request' })
  })
  installerInput?.on('close', () => { if (!abort.signal.aborted) stop('SIGTERM') })
  const onMessage = async message => {
    if (!message || typeof message !== 'object') return
    if (message.type === 'mew-update-request') {
      if (updateInProgress) {
        send({ type: 'mew-update-result', ok: false, error: 'An update is already running.' })
        return
      }
      if (!onUpdateRequest) {
        send({ type: 'mew-update-result', ok: false, error: 'Supervised updates are not active for this launcher.' })
        return
      }
      updateInProgress = true
      const result = await onUpdateRequest({
        version: message.version,
        startedAt: message.startedAt,
        onProgress(progress) {
          send({ type: 'mew-update-progress', version: message.version, startedAt: message.startedAt, progress })
        },
      })
      if (result?.ok) {
        send({ type: 'mew-update-result', ok: true, version: result.version, switching: true })
        switchTimer = setTimeout(() => stop('SIGTERM'), 120)
        switchTimer.unref()
      } else {
        updateInProgress = false
        send({ type: 'mew-update-result', ok: false, error: result?.error || 'Update failed.' })
      }
      return
    }
    if (message.type === 'setup-needed') {
      prompting = true
      clearTimeout(timeout)
      const email = options.ownerEmail
      if (!email?.trim()) { error('This runtime requires obsolete terminal account setup. Use the current Mew release for browser setup.'); child.kill('SIGTERM'); return }
      prompting = false
      startTimeout()
      send({ type: 'setup-owner', email: email.trim() })
      return
    }
    if (message.type === 'owner-created') {
      if (options.ownerEmail) log(`첫 계정: ${message.email}\n임시 비밀번호: ${message.password}\n브라우저에서 로그인한 뒤 비밀번호를 바꾸세요.`)
      return
    }
    if (message.type === 'ready') {
      if (ready && pendingSetupRequests === 0 && openRequests.length === 0) return
      const reopening = ready
      let browserUrl = message.url
      if (message.setupUrl) {
        const base = new URL(message.url), setup = new URL(message.setupUrl)
        if (setup.username || setup.password || setup.origin !== base.origin || setup.pathname !== base.pathname || setup.search !== base.search || !/^#setup=[A-Za-z0-9_-]{43}$/.test(setup.hash)) throw new Error('Invalid local administrator setup address.')
        browserUrl = message.setupUrl
      }
      ready = true
      firstReady()
      await onReady?.(browserUrl)
      for (const request of openRequests.splice(0)) request.resolve(browserUrl)
      if (reopening && pendingSetupRequests > 0) pendingSetupRequests--
      clearTimeout(timeout)
      if (!reopening) {
        log(`워크스페이스: ${options.workspace}\nmew: ${message.url}\n외부 접속: 메뉴 → Mewlink → 기기 등록\n종료: Ctrl+C`)
        if (message.setupUrl && !options.installer) {
          const setupToken = new URLSearchParams(new URL(message.setupUrl).hash.slice(1)).get('setup')
          if (setupToken) {
            log(`\n보안 토큰 (1시간 유효): ${setupToken}`)
            log('브라우저에서 위 주소를 열고 보안 토큰을 입력하세요. 다시 발급: mew token')
          }
        }
      }
      if (options.installer) output.write(`MEW_INSTALLER_READY ${JSON.stringify({ url: browserUrl })}\n`)
      else if (options.open) browser(browserUrl)
      return
    }
    if (message.type === 'remote-status') {
      const status = message.status
      const url = status?.state === 'online' ? status.url : status?.state === 'registering' ? status.registrationUrl : ''
      if (!url) { printedRemote = ''; return }
      if (url === printedRemote) return
      printedRemote = url
      log(`${status.state === 'online' ? '외부 접속 주소' : 'Mewlink 등록 완료'}: ${url}`)
      qrcode.generate(url, { small: true }, qr => log(qr))
      return
    }
    if (message.type === 'error') {
      for (const request of openRequests.splice(0)) request.reject(new Error('Could not reopen Mew.'))
      if (options.installer && message.code === 'setup-reopen-failed' && pendingSetupRequests > 0) {
        pendingSetupRequests--
        output.write('MEW_INSTALLER_ERROR {"code":"reopen-failed"}\n')
      }
      error(message.message)
    }
  }
  const pendingMessages = new Set()
  child.on('message', message => {
    const task = onMessage(message).catch(failure => { error(failure.message); child.kill('SIGTERM') }).finally(() => pendingMessages.delete(task))
    pendingMessages.add(task)
  })
  try {
    const { code, signal } = await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', (code, signal) => resolve({ code, signal }))
    })
    while (pendingMessages.size) await Promise.allSettled([...pendingMessages])
    return databaseFailed ? 1 : exitSignal === 'SIGINT' ? 130 : exitSignal === 'SIGTERM' ? 143 : code ?? (signal || !ready ? 1 : 0)
  } finally {
    firstReady()
    for (const request of openRequests.splice(0)) request.reject(new Error('Mew stopped.'))
    abort.abort()
    installerInput?.close()
    clearTimeout(timeout)
    clearTimeout(shutdownTimer)
    clearTimeout(switchTimer)
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', terminate)
  }
}

export async function launch({ prepare, options, version, target, prepareDatabase = preparePostgres, host = runHost, control }) {
  await checkLegacyInstance(options.legacyPidfile)
  if (options.explicitPort || options.port !== 5000) await checkPort(options.port)
  else {
    let found = false
    for (let port = 5000; port < 5020; port++) {
      try { await checkPort(port); options = { ...options, port }; found = true; break } catch (error) { if (port === 5019) throw error }
    }
    if (!found) throw new Error('No local port is available for Mew.')
  }
  const unlock = await acquireDataLock(options.dataDir)
  let database
  const log = options.installer ? console.error : console.log
  try {
    await control?.start()
    let activeVersion = await resolveLaunchVersion({ cliVersion: version, cacheDir: options.cacheDir })
    let activeRuntime = await prepare({ cacheDir: options.cacheDir, version: activeVersion, target, log })
    if (!options.nativeWindows || options.databaseUrl?.trim()) {
      database = await prepareDatabase(activeRuntime, { dataDir: options.dataDir, databaseUrl: options.databaseUrl, env: runtimeEnvironment(activeRuntime, options) })
    }
    let pendingUpdate = null
    let inFlightUpdate = null
    let isFirstRun = true
    for (;;) {
      let hostReady = false
      let exitCode = 0
      const hooks = {
        onControl(value) {
          control?.host(value)
          if (value?.stop) control?.setShutdown?.(() => value.stop('SIGTERM'))
          if (value?.stop && control?.setUpdate) {
            control.setUpdate(async (nextVersion, onProgress) => {
              if (inFlightUpdate) return { ok: false, error: 'An update is already running.' }
              const result = await hooks.onUpdateRequest({ version: nextVersion, startedAt: Date.now(), onProgress })
              if (result?.ok) {
                const timer = setTimeout(() => value.stop('SIGTERM'), 120)
                timer.unref?.()
                return { ok: true, version: result.version, switching: true }
              }
              return { ok: false, error: result?.error || 'Update failed.' }
            })
          }
        },
        async onReady(url) {
          hostReady = true
          if (inFlightUpdate) {
            const done = inFlightUpdate
            inFlightUpdate = null
            await writeUpdateJob(options.stateDir, {
              state: 'succeeded',
              startedAt: done.startedAt,
              finishedAt: Date.now(),
              message: null,
              progress: { phase: 'restarting', percent: 100 },
            }).catch(() => {})
          }
          control?.ready(url)
        },
        async onUpdateRequest({ version: nextVersion, startedAt, onProgress }) {
          if (!nextVersion || typeof nextVersion !== 'string') return { ok: false, error: 'Invalid target version.' }
          if (nextVersion === activeVersion) return { ok: false, error: `Already running Mew ${activeVersion}.` }
          try {
            let lastPersist = 0
            const nextRuntime = await prepare({
              cacheDir: options.cacheDir,
              version: nextVersion,
              target,
              log,
              onProgress(progress) {
                onProgress?.(progress)
                const now = Date.now()
                if (now - lastPersist >= 200 || progress.percent === 100 || progress.phase !== 'downloading') {
                  lastPersist = now
                  void writeUpdateJob(options.stateDir, {
                    state: 'running',
                    startedAt: typeof startedAt === 'number' ? startedAt : now,
                    finishedAt: null,
                    message: null,
                    progress,
                  }).catch(() => {})
                }
              },
            })
            void writeUpdateJob(options.stateDir, {
              state: 'running',
              startedAt: typeof startedAt === 'number' ? startedAt : Date.now(),
              finishedAt: null,
              message: null,
              progress: { phase: 'switching', percent: 100 },
            }).catch(() => {})
            pendingUpdate = {
              version: nextVersion,
              previousVersion: activeVersion,
              runtime: nextRuntime,
              previousRuntime: activeRuntime,
              startedAt: typeof startedAt === 'number' ? startedAt : Date.now(),
            }
            return { ok: true, version: nextVersion }
          } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) }
          }
        },
      }
      try {
        exitCode = await host(activeRuntime, {
          ...options,
          installVersion: activeVersion,
          supervisedUpdate: !options.installer,
          open: isFirstRun ? options.open : false,
          databaseUrl: database?.databaseUrl,
          databaseFailure: database?.failure,
        }, hooks)
      } catch (error) {
        if (!inFlightUpdate || hostReady || control?.stopRequested) throw error
        exitCode = 1
      }
      isFirstRun = false
      if (pendingUpdate && !control?.stopRequested) {
        const next = pendingUpdate
        pendingUpdate = null
        inFlightUpdate = next
        if (options.cacheDir) {
          await writeCurrentRuntimePointer(options.cacheDir, {
            version: next.version,
            previousVersion: next.previousVersion,
          })
        }
        activeVersion = next.version
        activeRuntime = next.runtime
        continue
      }
      if (inFlightUpdate && !hostReady && !control?.stopRequested) {
        const failed = inFlightUpdate
        inFlightUpdate = null
        console.error(`[mew] Mew ${failed.version} failed to start (exit ${exitCode}); rolling back to ${failed.previousVersion}.`)
        if (options.cacheDir) {
          await writeCurrentRuntimePointer(options.cacheDir, {
            version: failed.previousVersion,
            previousVersion: failed.version,
          }).catch(() => {})
        }
        await writeUpdateJob(options.stateDir, {
          state: 'failed',
          startedAt: failed.startedAt,
          finishedAt: Date.now(),
          message: `Mew ${failed.version} failed to start; rolled back to ${failed.previousVersion}.`,
        }).catch(() => {})
        activeVersion = failed.previousVersion
        activeRuntime = failed.previousRuntime
        continue
      }
      return exitCode
    }
  } finally {
    try { await database?.stop() } finally { try { await control?.close() } finally { await unlock() } }
  }
}
