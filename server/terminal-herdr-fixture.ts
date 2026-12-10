import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { TestContext } from 'node:test'
import { promisify } from 'node:util'
import { findHerdrCoreExecutable, managedHerdrEnv } from '@mew/tmux-term/server'

const exec = promisify(execFile)

export function isolateHerdr(t: TestContext) {
  const hc = findHerdrCoreExecutable()
  if (!hc || process.platform === 'win32') { t.skip('A POSIX herdr-core installation is required'); return null }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-hc-'))
  const namespace = path.basename(directory).toLowerCase()
  const settings = {
    XDG_CONFIG_HOME: path.join(directory, 'config'),
    XDG_STATE_HOME: path.join(directory, 'state'),
    XDG_RUNTIME_DIR: directory,
    MEW_HC_SESSION: namespace,
    MEW_MULTIPLEXER_NAMESPACE: namespace,
  }
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]))
  Object.assign(process.env, settings)
  const env = managedHerdrEnv()
  t.after(async () => {
    await exec(hc, ['server', 'stop'], { env, timeout: 5000 }).catch(() => {})
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    fs.rmSync(directory, { recursive: true, force: true })
  })
  return { hc, directory, env }
}
