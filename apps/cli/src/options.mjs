import fs from 'node:fs'
import path from 'node:path'
import { parseEnv } from 'node:util'
import { hostPaths } from './platform/index.mjs'

export function detectInstallChannel(packageRoot, installer) {
  const marker = path.join(packageRoot, '.mew-install-channel')
  const markerValue = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : ''
  if (installer) {
    return markerValue === 'windows' ? 'windows' : undefined
  }
  if (markerValue === 'powershell' || markerValue === 'curl' || markerValue === 'windows') return markerValue
  if (fs.existsSync(path.join(packageRoot, '.mew-archive-sha256'))) return 'curl'
  return undefined
}

export function parseOptions(args, { env = process.env, cwd = process.cwd(), platform = process.platform, arch = process.arch } = {}) {
  const locations = hostPaths(env)
  const settingsIndex = args.indexOf('--settings')
  const settingsFile = settingsIndex < 0 ? null : args[settingsIndex + 1]
  if (settingsIndex >= 0 && (!settingsFile || settingsFile.startsWith('--'))) throw new Error('--settings requires a file path.')
  const configPath = settingsFile ? path.resolve(cwd, settingsFile) : path.join(locations.config, 'config.env')
  const saved = fs.existsSync(configPath) ? parseEnv(fs.readFileSync(configPath, 'utf8')) : {}
  const values = { ...saved, ...env }
  const options = {
    workspace: path.resolve(cwd),
    dataDir: path.resolve(cwd, values.MEW_DATA_DIR || locations.data),
    cacheDir: path.resolve(cwd, values.MEW_DATA_DIR || locations.data) + '.runtimes',
    port: Number(values.MEW_TEAM_PORT || 5000),
    ownerEmail: '', open: true, installer: false, service: false, foreground: false, autostart: true, action: 'start', help: false, version: false,
    keepData: false, yes: false, dryRun: false,
    databaseUrl: values.DATABASE_URL || '',
    stateDir: locations.state,
    settingsFile: settingsFile ? configPath : undefined,
    legacyPidfile: path.join(locations.state, 'mew.pid'),
  }
  let actionSet = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (!actionSet && ['start', 'stop', 'status', 'token', 'update', 'disable-autostart', 'remove', 'uninstall'].includes(arg)) {
      options.action = arg === 'uninstall' ? 'remove' : arg
      actionSet = true
    }
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--version' || arg === '-v') options.version = true
    else if (arg === '--no-open') options.open = false
    else if (arg === '--native-windows') options.nativeWindows = true
    else if (arg === '--installer') { options.installer = true; options.open = false; options.foreground = true; options.autostart = false }
    else if (arg === '--service') { options.service = true; options.open = false; options.foreground = true; options.autostart = false }
    else if (arg === '--install-channel') {
      const channel = args[++i]
      if (!['curl', 'powershell', 'windows'].includes(channel)) throw new Error('Invalid Mew service installation channel.')
      options.installChannel = channel
    }
    else if (arg === '--foreground') options.foreground = true
    else if (arg === '--no-autostart') options.autostart = false
    else if (arg === '--keep-data') options.keepData = true
    else if (arg === '--yes' || arg === '-y') options.yes = true
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--setup-in-browser') { /* Browser setup is the default. */ }
    else if (['--workspace', '--data-dir', '--cache-dir', '--port', '--owner-email', '--settings'].includes(arg)) {
      const value = args[++i]
      if (!value || value.startsWith('--')) throw new Error(`${arg} 값을 입력하세요.`)
      if (arg === '--settings') continue
      if (arg === '--port') { options.port = Number(value); options.explicitPort = true }
      else if (arg === '--owner-email') options.ownerEmail = value
      else options[{ '--workspace': 'workspace', '--data-dir': 'dataDir', '--cache-dir': 'cacheDir' }[arg]] = path.resolve(cwd, value)
    } else throw new Error(`알 수 없는 옵션: ${arg}. --help로 사용법을 확인하세요.`)
  }
  if (!options.help && !options.version && (options.keepData || options.yes || options.dryRun) && options.action !== 'remove') {
    throw new Error('--keep-data, --yes, and --dry-run can only be used with remove or uninstall.')
  }
  if (options.nativeWindows && !options.help && !options.version) {
    if (platform !== 'win32' || arch !== 'x64') throw new Error('--native-windows requires Windows with x64 Node.js.')
    if (options.installer) throw new Error('--native-windows cannot be combined with --installer.')
    options.databaseUrl = options.databaseUrl.trim()
  }
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) throw new Error('포트는 0~65535 정수여야 합니다. 0은 사용 가능한 포트를 자동으로 선택합니다.')
  if (!options.help && !options.version && options.action === 'start') {
    let stat = null
    try { stat = fs.statSync(options.workspace) } catch { /* Missing or unreadable workspace is reported below. */ }
    if (!stat?.isDirectory()) {
      const error = new Error(stat ? '워크스페이스는 폴더여야 합니다.' : `워크스페이스 폴더를 찾을 수 없습니다: ${options.workspace}`)
      error.exitCode = 78
      throw error
    }
  }
  return options
}
