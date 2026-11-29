import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { encodedPowerShell, powershell } from './windows/storage.ts'

/** OS-reported executable and birth time. Only the first arguments needed to identify a script are retained. */
export interface ProcessImage {
  pid: number
  start: string
  executable: string
  args: string[]
}

const execute = promisify(execFile)
const outputOptions = { timeout: 15_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }

async function linuxImage(pid: number): Promise<ProcessImage | undefined> {
  const directory = '/proc/' + pid
  try {
    if ((await fs.stat(directory)).uid !== process.geteuid!()) return
    const [executable, command, stat] = await Promise.all([
      fs.readlink(directory + '/exe'), fs.readFile(directory + '/cmdline', 'utf8'), fs.readFile(directory + '/stat', 'utf8'),
    ])
    // The parenthesized command can itself contain spaces and closing parentheses. Field 22 is starttime.
    const start = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]
    if (!start || !executable) return
    return { pid, executable, start, args: command.split('\0', 6) }
  } catch (error) {
    if (!['ESRCH', 'ENOENT', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
  }
}

const windowsInventory = `
$ErrorActionPreference='Stop'
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$rows=@(Get-CimInstance Win32_Process FILTER | Where-Object { $_.ExecutablePath -and $_.CommandLine } | ForEach-Object {
  $owner=Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid -ErrorAction SilentlyContinue
  if($owner.Sid -eq $sid){
    [PSCustomObject]@{pid=$_.ProcessId; start=$_.CreationDate.ToUniversalTime().Ticks.ToString(); executable=$_.ExecutablePath; command=$_.CommandLine}
  }
})
ConvertTo-Json -InputObject $rows -Compress
`

// Windows quotes can enclose parts of a token. Backslashes escape quotes in pairs.
export function windowsProcessArguments(command: string): string[] {
  const args: string[] = []
  let i = 0
  while (i < command.length && args.length < 6) {
    while (command[i] === ' ' || command[i] === '\t') i++
    if (i === command.length) break
    let value = '', quoted = false
    while (i < command.length && (quoted || (command[i] !== ' ' && command[i] !== '\t'))) {
      let slashes = 0
      while (command[i] === '\\') { i++; slashes++ }
      if (command[i] === '"') {
        value += '\\'.repeat(Math.floor(slashes / 2))
        if (slashes % 2) value += '"'
        else if (quoted && command[i + 1] === '"') { value += '"'; i++ }
        else quoted = !quoted
        i++
      } else {
        value += '\\'.repeat(slashes)
        if (i < command.length && (quoted || !/[ \t]/.test(command[i]))) value += command[i++]
      }
    }
    args.push(value)
  }
  return args
}

export async function readUpdateProcessImages(pid?: number): Promise<ProcessImage[]> {
  if (pid !== undefined && (!Number.isSafeInteger(pid) || pid < 1)) return []
  if (process.platform === 'linux' || process.platform === 'android') {
    const ids = pid ? [pid] : (await fs.readdir('/proc')).filter(name => /^\d+$/.test(name)).map(Number)
    const rows: ProcessImage[] = []
    for (let i = 0; i < ids.length; i += 32) {
      for (const row of await Promise.all(ids.slice(i, i + 32).map(linuxImage))) if (row) rows.push(row)
    }
    return rows
  }
  if (process.platform === 'darwin') {
    const script = path.join(import.meta.dirname, 'macos', 'update-process-inventory.pl')
    const { stdout } = await execute('/usr/bin/perl', [script, ...(pid ? [String(pid)] : [])], outputOptions)
    return JSON.parse(stdout)
  }
  if (process.platform === 'win32') {
    const script = windowsInventory.replace('FILTER', pid ? `-Filter 'ProcessId = ${pid}'` : '')
    const { stdout } = await execute(powershell(), encodedPowerShell(script), outputOptions)
    const rows: (Omit<ProcessImage, 'args'> & { command: string })[] = JSON.parse(stdout)
    return rows.map(({ pid, start, executable, command }) => ({ pid, start, executable, args: windowsProcessArguments(command) }))
  }
  throw new Error('이 운영 체제에서 업데이트 대상 프로세스를 확인할 수 없습니다.')
}
