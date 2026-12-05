import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

const exec = promisify(execFile)

test('Termux bootstrap dynamically resolves latest release, verifies SHA256SUMS, runs setup and exposes the mew command', {
  skip: process.platform !== 'linux',
}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-termux-test-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const home = path.join(directory, "user's home")
  const prefix = path.join(directory, 'usr')
  const bin = path.join(prefix, 'bin')
  const launcher = path.join(bin, 'mew')
  const source = path.join(directory, 'source')
  const archive = path.join(directory, 'source.tar.gz')
  const installer = path.join(directory, 'install.sh')
  const destination = path.join(home, '.local/opt/mew-termux-0.1.8')
  const legacyDestination = path.join(home, '.local/opt/mew-termux-0.1.7')
  for (const folder of [home, bin, source]) await fs.mkdir(folder, { recursive: true })
  await fs.symlink('/bin/bash', path.join(bin, 'bash'))
  await fs.writeFile(path.join(source, 'package-lock.json'), '{}')
  await fs.writeFile(path.join(source, 'mew'), `set -e
case "$1" in
  setup) test ! -t 0; test "$*" = "setup --termux-defaults"; test -s .mew-install-version; test -z "${'$'}{TEST_FAIL_SETUP:-}"; printf 'setup\\n' >> setup.log ;;
  *) printf '<%s>\\n' "$0" "$@" ;;
esac
`)
  execFileSync('tar', ['-czf', archive, '-C', directory, 'source'])
  const hash = createHash('sha256').update(await fs.readFile(archive)).digest('hex')
  const checksumsFile = path.join(directory, 'SHA256SUMS')
  await fs.writeFile(checksumsFile, `${hash}  mew-source.tar.gz\n`)
  await fs.copyFile(new URL('../../../install-termux.sh', import.meta.url), installer)
  for (const [name, body] of [
    ['uname', 'echo "${TEST_OS:-Android}"'],
    ['pkg', 'exit 1'],
    ['curl', `
out=""
url=""
head=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --head) head=1; shift ;;
    --output) out="$2"; shift 2 ;;
    --write-out) shift 2 ;;
    --proto|--proto-redir|--retry|--connect-timeout|--max-time) shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
if [ "$head" = 1 ]; then
  printf 'https://github.com/s-saens/mew/releases/tag/%s' "\${TEST_LATEST_TAG:-v0.1.8}"
  exit 0
fi
case "$url" in
  */SHA256SUMS) cp "$TEST_CHECKSUMS" "$out" ;;
  */mew-source.tar.gz) cp "$TEST_ARCHIVE" "$out" ;;
  *) exit 22 ;;
esac
`],
  ]) {
    await fs.writeFile(path.join(bin, name), '#!/bin/sh\n' + body + '\n', { mode: 0o755 })
  }
  const env = {
    ...process.env, HOME: home, PREFIX: prefix, PATH: bin + ':' + process.env.PATH,
    TEST_INSTALLER: installer, TEST_ARCHIVE: archive, TEST_CHECKSUMS: checksumsFile,
  }
  const run = (overrides = {}) => exec('script', ['-qec', 'cat "$TEST_INSTALLER" | bash', '/dev/null'], {
    env: { ...env, ...overrides },
  })

  await assert.rejects(run({ TEST_OS: 'GNU/Linux' }), error => /native Termux/.test(error.stdout))
  await assert.rejects(run({ TEST_ARCHIVE: installer }), error => /checksum verification failed/.test(error.stdout))
  await assert.rejects(fs.stat(destination), { code: 'ENOENT' })
  await fs.mkdir(destination, { recursive: true })
  await fs.writeFile(path.join(destination, 'user-file'), 'keep')
  await assert.rejects(run(), error => /Preserving an existing/.test(error.stdout))
  assert.equal(await fs.readFile(path.join(destination, 'user-file'), 'utf8'), 'keep')
  await fs.rm(destination, { recursive: true })

  await fs.writeFile(launcher, 'unrelated command')
  await assert.rejects(run(), error => /Preserving an existing command/.test(error.stdout))
  assert.equal(await fs.readFile(launcher, 'utf8'), 'unrelated command')
  await fs.rm(launcher)
  await assert.rejects(run({ TEST_FAIL_SETUP: '1' }))
  await assert.rejects(fs.stat(launcher), { code: 'ENOENT' })

  await run()
  assert.equal(await fs.readFile(path.join(destination, '.mew-install-version'), 'utf8'), '0.1.8\n')
  await fs.rename(destination, legacyDestination)
  await fs.unlink(path.join(legacyDestination, '.mew-install-version'))
  await run({ TEST_ARCHIVE: '/missing' })
  assert.equal(await fs.readFile(path.join(legacyDestination, '.mew-install-version'), 'utf8'), '0.1.8\n')
  assert.equal(await fs.readFile(path.join(legacyDestination, 'setup.log'), 'utf8'), 'setup\nsetup\n')
  const { stdout } = await exec('mew', ['users', 'a b', ''], { cwd: directory, env })
  assert.equal(stdout, '<' + path.join(legacyDestination, 'mew') + '>\n<users>\n<a b>\n<>\n')
  assert.equal((await exec('mew-ide', ['status'], { cwd: directory, env })).stdout, '<' + path.join(legacyDestination, 'mew') + '>\n<status>\n')
  assert.equal((await exec('mew', [], { cwd: directory, env })).stdout, '<' + path.join(legacyDestination, 'mew') + '>\n<start>\n')
  assert.equal((await exec('mew-ide', [], { cwd: directory, env })).stdout, '<' + path.join(legacyDestination, 'mew') + '>\n<start>\n')
  await assert.rejects(fs.stat(legacyDestination + '.lock'), { code: 'ENOENT' })

  const updated = path.join(home, '.local/opt/mew-termux-0.1.9')
  const archive2 = path.join(directory, 'source-2.tar.gz')
  await fs.writeFile(path.join(source, 'extra.txt'), '0.1.9')
  execFileSync('tar', ['-czf', archive2, '-C', directory, 'source'])
  const hash2 = createHash('sha256').update(await fs.readFile(archive2)).digest('hex')
  const checksumsFile2 = path.join(directory, 'SHA256SUMS.2')
  await fs.writeFile(checksumsFile2, `${hash2}  mew-source.tar.gz\n`)
  await fs.mkdir(legacyDestination + '.lock')
  await assert.rejects(run({ TEST_LATEST_TAG: 'v0.1.9', TEST_ARCHIVE: archive2, TEST_CHECKSUMS: checksumsFile2 }), error => /Installation is locked/.test(error.stdout))
  await fs.rmdir(legacyDestination + '.lock')
  await fs.writeFile(path.join(bin, 'mew-ide'), 'unrelated-mew-ide')
  await run({ MEW_INSTALL_VERSION: '0.1.9', TEST_ARCHIVE: archive2, TEST_CHECKSUMS: checksumsFile2 })
  assert.equal(await fs.readFile(path.join(updated, '.mew-install-version'), 'utf8'), '0.1.9\n')
  assert.equal((await exec('mew', ['status'], { cwd: directory, env })).stdout, '<' + path.join(updated, 'mew') + '>\n<status>\n')
  assert.equal(await fs.readFile(path.join(bin, 'mew-ide'), 'utf8'), 'unrelated-mew-ide')
  assert.equal(await fs.readFile(path.join(legacyDestination, 'setup.log'), 'utf8'), 'setup\nsetup\n')
})
