import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const source = readFileSync(new URL('../mew', import.meta.url), 'utf8')
const requirements = source.slice(source.indexOf('is_termux() {'), source.indexOf('# ── process'))

function run(body: string, env: { os?: string; interactive?: number; accept?: number; nodeOk?: string; prefix?: string; available?: string; cwd?: string } = {}) {
  const script = `set -eu
say() { printf '%s\\n' "$*"; }
die() { printf 'error: %s\\n' "$*" >&2; exit 1; }
${requirements}
uname() { if [ "$1" = -o ]; then printf '%s\\n' "${env.os || 'Android'}"; else printf 'Linux\\n'; fi; }
command() {
  if [ "$1" = -v ]; then
    case " $AVAILABLE " in *" $2 "*) return 0;; *) return 1;; esac
  fi
  builtin command "$@"
}
interactive() { return "${env.interactive ?? 0}"; }
yes_no() { return "${env.accept ?? 0}"; }
pkg() { printf 'PKG'; printf ' <%s>' "$@"; printf '\\n'; INSTALLED=1; }
sudo() { printf 'UNEXPECTED SUDO\\n'; return 1; }
node_version_ok() { [ "${env.nodeOk ?? '$INSTALLED'}" = 1 ]; }
INSTALLED=0
${body}`
  return spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    cwd: env.cwd,
    env: { ...process.env, MEW_NODE: '', PREFIX: env.prefix ?? '/data/data/com.termux/files/usr', AVAILABLE: env.available ?? 'pkg' },
  })
}

test('Termux installs Node with pkg without nvm', () => {
  const result = run('need_node')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /PKG <install> <-y> <nodejs-lts> <npm>/)
  assert.doesNotMatch(result.stdout, /nvm|SUDO/)
})

test('Termux installs missing tools with pkg and no sudo', () => {
  const result = run('need_build_tools', { available: 'pkg tmux' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /PKG <install> <-y> <clang> <make> <python>/)
  assert.doesNotMatch(result.stdout, /SUDO|build-essential/)
})

test('Termux declined or noninteractive install gives a manual command', () => {
  for (const options of [{ accept: 1 }, { interactive: 1 }]) {
    const result = run('need_build_tools', options)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /pkg install/)
    assert.doesNotMatch(result.stdout, /PKG|SUDO/)
  }
})

test('npm can run the install script for the locked node-pty version', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'))
  const { version } = lock.packages['node_modules/node-pty']
  assert.equal(manifest.allowScripts?.[`node-pty@${version}`], true)
})

test('Termux checks the installed PTY with Node before proceeding', t => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'mew-termux-pty-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const pty = path.join(cwd, 'node_modules/node-pty')
  mkdirSync(pty, { recursive: true })
  const body = `npm() { [ "$1" = ci ]; }; install_dependencies; echo ready`
  writeFileSync(path.join(pty, 'index.js'), "require('./build/Release/pty.node')\n")
  const missing = run(body, { cwd })
  assert.notEqual(missing.status, 0)
  assert.match(missing.stderr, /pty\.node/)
  assert.doesNotMatch(missing.stdout, /ready/)

  writeFileSync(path.join(pty, 'index.js'), 'module.exports = {}\n')
  const installed = run(body, { cwd })
  assert.equal(installed.status, 0, installed.stderr)
  assert.match(installed.stdout, /ready/)
})

test('existing valid Node is left alone', () => {
  const result = run('need_node', { nodeOk: '1' })
  assert.equal(result.status, 0, result.stderr)
  assert.doesNotMatch(result.stdout, /PKG/)
})

test('source setup pins the active nvm Node and preserves it when the shell changes', t => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'mew-node-pin-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const config = path.join(directory, 'config.env')
  const nvmBin = path.join(directory, 'nvm bin')
  const otherBin = path.join(directory, 'other')
  for (const bin of [nvmBin, otherBin]) {
    mkdirSync(bin)
    writeFileSync(path.join(bin, 'node'), `#!/bin/sh
case "$2" in
  process.versions.node) echo 24.16.0 ;;
  process.execPath) printf '%s\\n' "$0" ;;
esac
`, { mode: 0o700 })
  }
  writeFileSync(config, 'MEW_WORKSPACE=/fixture\n')
  const setup = source.slice(source.indexOf('cmd_setup() {'), source.indexOf('cmd_update() {'))
  const configHelpers = source.slice(source.indexOf('set_config() {'), source.indexOf('url() {'))
  const script = `set -euo pipefail
say(){ :; }; die(){ printf '%s\\n' "$*" >&2; exit 1; }
${configHelpers}
${requirements}
${setup}
need_build_tools(){ :; }; is_termux(){ return 1; }
npm(){ command -v node; }
create_first_owner(){ :; }; start_server(){ printf '%s\\n' "$MEW_NODE"; }
print_first_owner_link(){ :; }; url(){ :; }
unattended=true
cmd_setup
`
  const setupWith = (currentNvmBin: string) => spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${otherBin}:${process.env.PATH}`, CONFIG: config, CONFIG_DIR: directory, NVM_BIN: currentNvmBin, MEW_NODE: '' },
  })
  for (const currentNvmBin of [nvmBin, otherBin]) {
    const result = setupWith(currentNvmBin)
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.stdout.trim().split('\n'), Array(3).fill(path.join(nvmBin, 'node')))
  }
  assert.match(readFileSync(config, 'utf8'), /^MEW_WORKSPACE=\/fixture\nMEW_NODE=.*nvm\\ bin\/node\n$/)
  writeFileSync(config, 'MEW_WORKSPACE=/fixture\n')
  const pathNode = setupWith('')
  assert.equal(pathNode.status, 0, pathNode.stderr)
  assert.deepEqual(pathNode.stdout.trim().split('\n'), Array(3).fill(path.join(otherBin, 'node')))
  writeFileSync(config, 'MEW_NODE=/nonexistent/mew-test-node\n')
  const invalid = setupWith(nvmBin)
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /invalid MEW_NODE/)
})

test('Termux reports an unusable Node after package installation', () => {
  const result = run('need_node', { nodeOk: '0' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Node still cannot run or is too old/)
})

test('Termux detection excludes ordinary Linux with a similar prefix', () => {
  const result = run('if is_termux; then exit 1; fi', { os: 'GNU/Linux' })
  assert.equal(result.status, 0, result.stderr)
})

test('unattended Termux installs missing packages without asking', () => {
  const result = run('unattended=true; need_node; need_build_tools', { interactive: 1, accept: 1 })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /<nodejs-lts> <npm>/)
  assert.match(result.stdout, /<clang> <make> <python>/)
  assert.doesNotMatch(result.stdout, /<tmux>/)
})

test('Termux PostgreSQL uses a private socket and reuses its cluster', t => {
  const state = mkdtempSync(path.join(os.tmpdir(), 'mew-termux-pg-'))
  t.after(() => rmSync(state, { recursive: true, force: true }))
  const helper = readFileSync(new URL('../tools/termux-postgres.sh', import.meta.url), 'utf8')
  const result = run(`${helper}
STATE_DIR=$TEST_STATE
AVAILABLE='pg_ctl'
initdb() { echo init; printf '18\\n' > "$2/PG_VERSION"; }
pg_ctl() {
  case "${'$'}{*: -1}" in
    status) [ -f "$STATE_DIR/running" ] ;;
    start) printf '%s\\n' "$*"; touch "$STATE_DIR/running" ;;
    stop) rm "$STATE_DIR/running" ;;
  esac
}
start_termux_postgres
start_termux_postgres
printf '%s\\n' "$DATABASE_URL"
stop_termux_postgres`.replace('$TEST_STATE', JSON.stringify(state)))
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.match(/^init$/gm)?.length, 1)
  assert.match(result.stdout, /-h '' -k .*\/postgres\/socket start/)
  const connection = new URL(result.stdout.trim().split('\n').at(-1)!)
  assert.equal(connection.searchParams.get('host'), path.join(state, 'postgres/socket'))
  assert.equal(statSync(path.join(state, 'postgres/socket')).mode & 0o777, 0o700)
})
