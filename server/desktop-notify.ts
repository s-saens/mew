import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { HostDesktopTestResult, NoticeLevel } from '../shared/notifications.ts'

export interface HostDesktopSupport {
  supported: boolean
  platform: string | null
  command?: string
}

export interface HostDesktopNotifyInput {
  title: string
  body: string
  level?: NoticeLevel
}

type ExecFileFn = (
  file: string,
  args: string[],
  options: { timeout: number; env?: NodeJS.ProcessEnv; windowsHide?: boolean },
  callback: (error: Error | null) => void,
) => void

export interface HostDesktopOptions {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  exists?: (filePath: string) => boolean
  execFileImpl?: ExecFileFn
}

const NOTIFY_TIMEOUT_MS = 5_000

function sanitizeText(value: string, max: number): string {
  const cleaned = Array.from(value, ch => {
    const code = ch.charCodeAt(0)
    return code < 32 || code === 127 ? ' ' : ch
  }).join('').replace(/\s+/g, ' ').trim()
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned
}

function findInPath(binary: string, env: NodeJS.ProcessEnv, exists: (filePath: string) => boolean): string | null {
  const pathEnv = env.PATH ?? ''
  const delimiter = path.delimiter
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, binary)
    if (exists(candidate)) return candidate
  }
  return null
}

function defaultExists(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function detectHostDesktopSupport(options: HostDesktopOptions = {}): HostDesktopSupport {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const exists = options.exists ?? defaultExists

  if (platform === 'darwin') {
    const cmd = exists('/usr/bin/osascript') ? '/usr/bin/osascript' : findInPath('osascript', env, exists)
    return cmd ? { supported: true, platform: 'macOS', command: cmd } : { supported: false, platform: null }
  }
  if (platform === 'linux') {
    if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return { supported: false, platform: null }
    const cmd = findInPath('notify-send', env, exists)
    return cmd ? { supported: true, platform: 'Linux', command: cmd } : { supported: false, platform: null }
  }
  if (platform === 'win32') {
    return { supported: true, platform: 'Windows', command: 'powershell.exe' }
  }
  return { supported: false, platform: null }
}

const WINDOWS_TOAST_SCRIPT = [
  '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null;',
  '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null;',
  '$t = [System.Security.SecurityElement]::Escape($env:MEW_NOTIFY_TITLE);',
  '$b = [System.Security.SecurityElement]::Escape($env:MEW_NOTIFY_BODY);',
  '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument;',
  '$xml.LoadXml("<toast><visual><binding template=\'ToastGeneric\'><text>$t</text><text>$b</text></binding></visual></toast>");',
  '$toast = New-Object Windows.UI.Notifications.ToastNotification $xml;',
  '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier("mew").Show($toast);',
].join(' ')

const MACOS_NOTIFY_SCRIPT = 'on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv) sound name "default"\nend run'

export async function sendHostDesktopNotification(
  input: HostDesktopNotifyInput,
  options: HostDesktopOptions = {},
): Promise<HostDesktopTestResult> {
  const support = detectHostDesktopSupport(options)
  if (!support.supported || !support.command) {
    return { ok: false, error: 'Host desktop notifications are not available on this machine' }
  }
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const execImpl: ExecFileFn = options.execFileImpl ?? ((file, args, opts, cb) => {
    execFile(file, args, opts, err => cb(err))
  })
  const title = sanitizeText(input.title || 'mew', 120) || 'mew'
  const body = sanitizeText(input.body || '', 300)

  let file = support.command
  let args: string[]
  let runEnv: NodeJS.ProcessEnv = env

  if (platform === 'darwin') {
    args = ['-e', MACOS_NOTIFY_SCRIPT, '--', title, body]
  } else if (platform === 'linux') {
    const urgency = input.level === 'danger' ? 'critical' : 'normal'
    args = ['--app-name=mew', `--urgency=${urgency}`, '--', title, body]
  } else if (platform === 'win32') {
    file = support.command
    args = ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_TOAST_SCRIPT]
    runEnv = { ...env, MEW_NOTIFY_TITLE: title, MEW_NOTIFY_BODY: body }
  } else {
    return { ok: false, error: 'Unsupported host platform' }
  }

  return new Promise<HostDesktopTestResult>(resolve => {
    execImpl(file, args, { timeout: NOTIFY_TIMEOUT_MS, env: runEnv, windowsHide: true }, err => {
      if (!err) resolve({ ok: true })
      else resolve({ ok: false, error: err.message || 'Desktop notification failed' })
    })
  })
}
