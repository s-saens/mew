#!/usr/bin/env node
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { detectInstallChannel, parseOptions } from '../src/options.mjs'
import { runtimeTarget, prepareRuntime, resolveLaunchVersion } from '../src/runtime.mjs'
import { launch, runHost, openBrowser } from '../src/launcher.mjs'
import { daemonControl, requestDaemon, startBackground, saveLaunchSettings } from '../src/daemon.mjs'
import { stagePersistentCli, registerAutoStart, unregisterAutoStart } from '../src/startup.mjs'
import { bootstrapWindows } from '../src/windows-bootstrap.mjs'
import { removeMew } from '../src/remove.mjs'

const { version } = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'))
const help = `Mew ${version}

Usage: mew-ide [start|status|stop|disable-autostart|remove|uninstall] [options]  (alias: mew)

  --workspace <path>   Working folder (default: current folder)
  --data-dir <path>    Persistent accounts and conversations
  --cache-dir <path>   Versioned runtime directory
  --port <number>     Local port (default: 5000, 0: available port)
  --foreground        Keep Mew attached to this terminal
  --native-windows    Run Mew natively on x64 Windows without WSL
  --no-autostart      Do not register login startup
  --no-open           Do not open the browser
  --owner-email <mail> Explicit legacy account automation
  --installer         Private Windows installer transport
  --keep-data         With remove/uninstall: keep accounts, conversations, config, and local Postgres
  -y, --yes           With remove/uninstall: skip confirmation prompt
  --dry-run           With remove/uninstall: preview what would be removed without changing files
  -h, --help          Show help
  -v, --version       Show version

Installed via install.sh (Linux/macOS/WSL) or install.ps1 (Windows), which supply Node.js 24.
Mew prepares local Postgres automatically on Linux, macOS, and WSL.
Run mew start to open or reopen Mew. Use mew stop to stop it without deleting data.
Use remove (or uninstall) to remove Mew cleanly; add --keep-data to preserve accounts and conversations.
Existing source data: --data-dir <existing-installation>/.data`

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

async function execute(options) {
  if (process.platform === 'win32' && !options.nativeWindows) {
    if (options.action === 'remove') {
      throw new Error('Use "mew remove" from your native Windows installation (mew.cmd), or uninstall the managed WSL app from Windows Settings > Apps.')
    }
    if (options.action === 'start') runtimeTarget()
    const result = await bootstrapWindows({ version, packageRoot, options })
    return result.exitCode ?? 0
  }
  if (options.action === 'remove') {
    await removeMew(options, { packageRoot, entry: fileURLToPath(import.meta.url), version })
    return 0
  }
  if (options.action === 'disable-autostart') {
    const unload = process.platform === 'darwin' && !(await requestDaemon(options, 'status'))
    await unregisterAutoStart({ entry: fileURLToPath(import.meta.url), nodePath: process.execPath, options, version }, { unload })
    console.log('Mew login startup is disabled. Existing files and running work are preserved.')
    return 0
  }
  if (options.service && await requestDaemon(options, 'status')) return 0
  if (!options.installer && !options.service) {
    const running = await requestDaemon(options, options.action === 'start' ? 'open' : options.action)
    if (running) {
      if (running.url && options.open) openBrowser(running.url)
      console.log(running.url ? `Mew: ${new URL(running.url).origin}` : running.stopping ? 'Mew is stopping.' : running.ready ? 'Mew is running.' : 'Mew is starting.')
      return 0
    }
    if (options.action !== 'start') { console.log('Mew is not running.'); return 0 }
  }
  const target = runtimeTarget()
  if (options.service || options.foreground) {
    const control = options.service ? daemonControl(options) : undefined
    try {
      const code = await launch({ prepare: prepareRuntime, options, version, target, control, host: runHost })
      return options.service && [130, 143].includes(code) ? 0 : code
    } catch (error) {
      if (control?.stopRequested) return 0
      throw error
    }
  }
  console.log('Preparing Mew, its runtime, and login startup…')
  const launchVersion = await resolveLaunchVersion({ cliVersion: version, cacheDir: options.cacheDir })
  await prepareRuntime({ cacheDir: options.cacheDir, version: launchVersion, target, log: console.log })
  const installed = await stagePersistentCli({ packageRoot, version, dataDir: options.dataDir })
  options = await saveLaunchSettings(options)
  if (options.autostart) await registerAutoStart({ entry: installed.entry, nodePath: installed.nodePath, options, version })
  const url = await startBackground(installed.entry, options, { node: installed.nodePath })
  if (options.open) openBrowser(url)
  console.log(`Mew: ${new URL(url).origin}\nRunning in the background. Run mew stop (or mew-ide stop) to stop it.`)
  return 0
}

try {
  const args = process.argv.slice(2)
  // Native Windows bootstrap wrappers always inject --native-windows.
  const noCommand = args.length === 0 || (args.length === 1 && args[0] === '--native-windows')
  const options = noCommand ? { help: true } : parseOptions(args)
  if (options.help) console.log(help)
  else if (options.version) console.log(version)
  else {
    options.installChannel ??= detectInstallChannel(packageRoot, options.installer)
    process.exitCode = await execute(options)
  }
} catch (error) {
  console.error(`[mew] ${error.message}`)
  process.exitCode = Number.isInteger(error?.exitCode) ? error.exitCode : 1
}
