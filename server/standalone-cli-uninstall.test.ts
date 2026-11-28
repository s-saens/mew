import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { standaloneCliUninstallSpec } from './standaloneCliUninstall.ts'

for (const id of ['claude', 'codex'] as const) {
  test(`remove the verified ${id} native launcher and releases, preserve other files and provider data`, { skip: process.platform === 'win32' }, t => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-standalone-'))
    const original = process.env.HOME
    process.env.HOME = home
    t.after(() => {
      if (original === undefined) delete process.env.HOME
      else process.env.HOME = original
      fs.rmSync(home, { recursive: true, force: true })
    })
    const launcher = path.join(home, '.local', 'bin', id)
    fs.mkdirSync(path.dirname(launcher), { recursive: true })
    const profile = path.join(home, '.' + id)
    fs.mkdirSync(profile)
    fs.writeFileSync(path.join(profile, 'profile-sentinel'), 'profile')

    let binary: string, current: string, unrelated: string
    if (id === 'claude') {
      const versions = path.join(home, '.local', 'share', 'claude', 'versions')
      fs.mkdirSync(versions, { recursive: true })
      binary = path.join(versions, '2.1.1')
      current = binary
      unrelated = path.join(versions, 'notes')
    } else {
      const root = path.join(profile, 'packages', 'standalone')
      const release = path.join(root, 'releases', '1.2.3-linux')
      fs.mkdirSync(path.join(release, 'bin'), { recursive: true })
      fs.writeFileSync(path.join(release, 'codex-package.json'), JSON.stringify({ variant: 'codex', version: '1.2.3', target: 'linux', entrypoint: 'bin/codex' }))
      fs.symlinkSync(release, path.join(root, 'current'))
      binary = path.join(release, 'bin', 'codex')
      current = path.join(root, 'current', 'bin', 'codex')
      unrelated = path.join(root, 'releases', 'notes')
    }
    fs.writeFileSync(binary, 'fixture executable', { mode: 0o755 })
    fs.writeFileSync(unrelated, 'local')
    fs.writeFileSync(launcher, 'custom wrapper')
    assert.equal(standaloneCliUninstallSpec(id, launcher), undefined)
    fs.unlinkSync(launcher)
    fs.symlinkSync(current, launcher)
    const spec = standaloneCliUninstallSpec(id, launcher)!
    // Re-check ownership inside the child in case the user replaced their launcher after inspection.
    fs.unlinkSync(launcher)
    fs.symlinkSync(unrelated, launcher)
    assert.throws(() => execFileSync(spec.cmd, spec.args, { stdio: 'pipe' }))
    assert.equal(fs.existsSync(binary), true)
    fs.unlinkSync(launcher)
    fs.symlinkSync(current, launcher)
    execFileSync(spec.cmd, spec.args, { stdio: 'pipe' })
    assert.equal(fs.lstatSync(launcher, { throwIfNoEntry: false }), undefined)
    assert.equal(fs.existsSync(binary), false)
    assert.equal(fs.readFileSync(path.join(profile, 'profile-sentinel'), 'utf8'), 'profile')
    assert.equal(fs.readFileSync(unrelated, 'utf8'), 'local')
  })
}
