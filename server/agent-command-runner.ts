// The command runner survives Mew/browser restarts and writes the result before exiting.
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify, stripVTControlCharacters } from 'node:util'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import * as pty from 'node-pty'
import { preparePtyHelper } from '../packages/tmux-term/src/server/pty-helper.ts'
import { writeFileAtomic } from './dataDir.ts'
import type { StoredAgentCommand } from './agent-commands.ts'
import { killMemoryScope, memoryScopeCommand } from './agent-memory.ts'
import { stopProcessGroup } from './platform/process.ts'
import { windowsCommand } from './platform/windows/command.ts'
import { windowsPowerShellEnv } from './platform/windows/storage.ts'
import { terminalBackend } from '../packages/tmux-term/src/server/backends/index.ts'
import { accountGitCredentialEnv } from './account-git-credentials.ts'

const exec = promisify(execFile)
export const COMMAND_PREVIEW_CHARS = 512 * 1024

export async function runAgentCommand(directory: string): Promise<void> {
  const recordFile = path.join(directory, 'record.json')
  const record = JSON.parse(fs.readFileSync(recordFile, 'utf8')) as StoredAgentCommand
  const archiveFile = path.join(directory, 'output.gz')
  const archiveFd = fs.openSync(`${archiveFile}.tmp`, 'w', 0o600)
  let archiveError: unknown
  let archiveBytes = 0
  let terminal: pty.IPty | undefined
  let memoryScope: string | undefined
  let preview = ''
  let truncated = false
  let interrupted = false
  let exited = false
  let forceStop: NodeJS.Timeout | undefined
  const marker = `\x1b]mew-complete-${crypto.randomUUID()}\x07`
  const drainedFile = path.join(directory, 'drained')
  const completionFile = path.join(directory, 'completion.json')
  let lastOutput = Date.now()
  let pendingOutput = ''
  const interrupt = () => {
    if (exited || interrupted) return
    interrupted = true
    killMemoryScope(memoryScope, 'SIGTERM')
    if (terminal) stopProcessGroup(terminal.pid, 'SIGTERM')
    forceStop = setTimeout(() => {
      killMemoryScope(memoryScope, 'SIGKILL')
      if (terminal) stopProcessGroup(terminal.pid, 'SIGKILL')
    }, 2_000)
  }
  const stopTimer = setInterval(() => {
    if (fs.existsSync(path.join(directory, 'stop'))) interrupt()
    // ConPTY may consume unknown OSC markers. Its wrapper keeps the console open
    // until completion is known and the last output has drained to this client.
    if (process.platform === 'win32' && fs.existsSync(completionFile) && Date.now() - lastOutput >= 150) {
      fs.writeFileSync(drainedFile, '', { mode: 0o600 })
    }
  }, 200)
  const resize = () => {
    if (!exited) try { terminal?.resize(process.stdout.columns || 80, process.stdout.rows || 24) } catch { /* exited */ }
  }
  const input = (data: Buffer) => { if (!exited) try { terminal?.write(data.toString()) } catch { /* exited */ } }
  const display = (data: string) => {
    preview += data
    if (preview.length > COMMAND_PREVIEW_CHARS) { truncated = true; preview = preview.slice(-COMMAND_PREVIEW_CHARS) }
    if (!archiveError) try {
      // Concatenated gzip members are standard gzip. Compressing each PTY chunk synchronously
      // bounds memory without pausing the PTY (which can lose its final bytes on fast exit).
      const compressed = gzipSync(data, { level: 1 })
      let written = 0
      while (written < compressed.length) written += fs.writeSync(archiveFd, compressed, written)
      archiveBytes += written
    } catch (error) { archiveError = error; interrupt() }
    // A closed attach client must never prevent archiving.
    if (!process.stdout.destroyed) process.stdout.write(data)
  }
  process.stdout.on('error', () => {})
  process.on('SIGTERM', interrupt)
  process.on('SIGHUP', interrupt)
  process.on('SIGWINCH', resize)
  try {
    if (fs.existsSync(path.join(directory, 'stop'))) {
      interrupted = true
      throw new Error('실행 전에 취소되었습니다')
    }
    preparePtyHelper()
    const shell = process.env.SHELL && path.isAbsolute(process.env.SHELL) ? process.env.SHELL : '/bin/sh'
    // Keep the slave open until its last byte reaches us: PTY close can discard unread output.
    // All user text is an argument; neither the command nor file paths become wrapper syntax.
    const wrapper = '"$1" -lc "$2"; result=$?; printf "%s" "$4"; while [ ! -f "$3" ]; do sleep 0.02; done; exit "$result"'
    const command = process.platform === 'win32'
      ? { ...windowsCommand(recordFile, completionFile, drainedFile), unit: undefined }
      : memoryScopeCommand('/bin/sh', ['-c', wrapper, 'mew-command', shell, record.command, drainedFile, marker])
    memoryScope = command.unit
    const baseEnv = process.platform === 'win32' ? windowsPowerShellEnv(process.env) : process.env
    const env = { ...baseEnv, TERM: 'xterm-256color' }
    terminal = pty.spawn(command.cmd, command.args, {
      name: 'xterm-256color', cwd: record.cwd,
      cols: process.stdout.columns || 80, rows: process.stdout.rows || 24,
      env: (record.owner ? accountGitCredentialEnv(env, record.owner) : env) as Record<string, string>,
    })
    terminal.onData(data => {
      lastOutput = Date.now()
      if (process.platform === 'win32') { display(data); return }
      pendingOutput += data
      const end = pendingOutput.indexOf(marker)
      if (end !== -1) {
        display(pendingOutput.slice(0, end))
        pendingOutput = pendingOutput.slice(end + marker.length)
        fs.writeFileSync(drainedFile, '', { mode: 0o600 })
      } else {
        // Keep only a possible split marker, so small interactive prompts appear immediately.
        let keep = 0
        for (let size = 1; size < marker.length && size <= pendingOutput.length; size++) {
          if (pendingOutput.endsWith(marker.slice(0, size))) keep = size
        }
        display(pendingOutput.slice(0, pendingOutput.length - keep))
        pendingOutput = keep ? pendingOutput.slice(-keep) : ''
      }
    })
    if (process.stdin.isTTY) process.stdin.setRawMode(true)
    process.stdin.on('data', input)
    process.stdin.resume()
    const result = await new Promise<{ exitCode: number; signal?: number }>(resolve => terminal!.onExit(resolve))
    if (pendingOutput) display(pendingOutput)
    exited = true
    record.exitCode = result.exitCode
    record.state = interrupted || result.signal ? 'interrupted' : result.exitCode === 0 ? 'completed' : 'failed'
  } catch (error) {
    exited = true
    record.state = interrupted ? 'interrupted' : 'failed'
    record.error = error instanceof Error ? error.message : String(error)
    display(`\r\n${record.error}\r\n`)
  } finally {
    if (interrupted && terminal) {
      killMemoryScope(memoryScope, 'SIGKILL')
      // The wrapper may exit on TERM before a child that ignores it. Do not leave that group behind.
      stopProcessGroup(terminal.pid, 'SIGKILL')
    }
    // node-pty's Windows ConPTY cleanup destroys outSocket but leaves _inSocket and the conout worker referenced.
    if (terminal) {
      const agent = (terminal as {
        _agent?: {
          _closeTimeout?: ReturnType<typeof setTimeout>
          _inSocket?: { destroy?: () => void }
          _outSocket?: { destroy?: () => void }
          _conoutSocketWorker?: {
            _drainTimeout?: ReturnType<typeof setTimeout>
            _worker?: { terminate?: () => Promise<number> }
          }
        }
      })._agent
      if (agent?._closeTimeout) clearTimeout(agent._closeTimeout)
      if (agent?._conoutSocketWorker?._drainTimeout) clearTimeout(agent._conoutSocketWorker._drainTimeout)
      try { agent?._inSocket?.destroy?.() } catch { /* closed */ }
      try { agent?._outSocket?.destroy?.() } catch { /* closed */ }
      void agent?._conoutSocketWorker?._worker?.terminate?.().catch(() => {})
    }
    clearInterval(stopTimer)
    clearTimeout(forceStop)
    process.off('SIGTERM', interrupt)
    process.off('SIGHUP', interrupt)
    process.off('SIGWINCH', resize)
    process.stdin.off('data', input)
    process.stdin.pause()
    if (process.stdin.isTTY) process.stdin.setRawMode(false)
    try {
      if (!archiveBytes && !archiveError) fs.writeSync(archiveFd, gzipSync(''))
      fs.closeSync(archiveFd)
      if (archiveError) {
        record.state = 'failed'
        record.error = `출력 저장 실패: ${archiveError instanceof Error ? archiveError.message : String(archiveError)}`
      } else {
        fs.renameSync(`${archiveFile}.tmp`, archiveFile)
        record.archived = true
      }
    } catch (error) {
      record.state = 'failed'
      record.error = `출력 저장 실패: ${error instanceof Error ? error.message : String(error)}`
    }
    // A bounded, inert text preview avoids replaying terminal control sequences in the browser.
    const text = stripVTControlCharacters(preview).replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    writeFileAtomic(path.join(directory, 'preview.txt'), text)
    record.previewTruncated = truncated
    record.finishedAt = Date.now()
    writeFileAtomic(recordFile, JSON.stringify(record))
    // A worker started on a legacy backend still owns its tmux cleanup.
    if (!process.env.HC_TERMINAL_ID) {
      await exec(terminalBackend.binary, terminalBackend.controlArgs(['kill-session', '-t', record.session]), { windowsHide: true, timeout: 3_000 }).catch(() => {})
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flush = () => new Promise<void>(resolve => {
    if (process.stdout.destroyed || !process.stdout.writable) { resolve(); return }
    process.stdout.write('', () => resolve())
  })
  runAgentCommand(process.argv[2]).then(
    async () => {
      process.exitCode = 0
      await flush()
      if (process.platform === 'win32') process.exit(0)
    },
    async error => {
      console.error(error)
      process.exitCode = 1
      await flush()
      if (process.platform === 'win32') process.exit(1)
    },
  )
}
