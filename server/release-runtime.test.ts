import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { parse as parseYaml } from 'yaml'
import { compileRuntimeSource, stageRuntimeSources, validateCompiledImports, validateRuntimeLinks } from './release-runtime.ts'
import { verifiedDownload } from './release-tmux.ts'
import { readDocumentationDependencies } from './documentation-skills.ts'
import { MEWCAT_HELP_TOPICS } from '../shared/mewcat-assistant.ts'

const exec = promisify(execFile)
const repository = path.resolve(import.meta.dirname, '..')

async function fixture(run: (root: string, output: string) => Promise<void>) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-release-test-'))
  const root = path.join(temporary, 'source'), output = path.join(temporary, 'runtime')
  await fs.mkdir(root)
  try { await run(root, output) }
  finally { await fs.rm(temporary, { recursive: true, force: true }) }
}

async function write(root: string, file: string, value: string) {
  await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true })
  await fs.writeFile(path.join(root, file), value)
}

test('runtime fixture resolves compiled imports, native worker URLs, package exports and JSON', async () => fixture(async (root, output) => {
  const files: Record<string, string> = {
    'package.json': '{"name":"runtime-fixture","type":"module","workspaces":["packages/*"]}',
    'package-lock.json': '{}', LICENSE: 'fixture license',
    'dist/index.html': '<main>fixture</main>', 'dist/assets/app.js': 'export {}',
    '.env': 'SECRET=private', '.data/users.json': '{"private":true}',
    'server/private.test.ts': 'throw new Error("not shipped")',
    'server/fixtures/private.json': '{"private":true}',
    'server/demo-repository-fixture.mjs': 'import "../tools/private-fixture.mjs"',
    'server/worker.ts': 'export const worker: string = "compiled"',
    'server/browser-dependencies.ts': 'export const install: boolean = true',
    'server/release-providers-routes.ts': 'export const applicationRoute = true',
    'server/release-runtime.ts': 'throw new Error("build tool must not ship")',
    'server/login-desktop-x11.py': 'import ctypes\n',
    'server/worker.mjs': 'export { worker } from "./worker.ts"',
    'server/entry.ts': `import './release-providers-routes.ts';
import { value } from '../shared/value.ts';
import { number } from '@mew/fixture';
import data from '../shared/data.json';
const worker = new URL('./worker.ts', import.meta.url);
const command = 'worker.ts';
const templateCommand = \`node \${'flag'} server/worker.ts\`;
console.log(JSON.stringify({value, number, data, worker: worker.pathname.endsWith('worker.js'), command, templateCommand}));`,
    'shared/value.ts': 'export { value } from "./nested"',
    'shared/nested.ts': 'export const value: string = "ok"',
    'shared/data.json': '{"enabled":true}',
    'packages/fixture/package.json': '{"name":"@mew/fixture","type":"module","exports":{".":{"import":"./src/index.ts"}}}',
    'packages/fixture/src/index.ts': 'export const number: number = 42',
    'native/remote-desktop/install.mjs': 'export const optional = true',
    'native/remote-desktop/.mew-ready': 'private marker',
    'native/remote-desktop/runtime/native.node': 'private build',
    'native/remote-desktop/capture-macos.dylib': 'local native build',
    'native/remote-desktop/debug.log': 'private diagnostics',
    'native/remote-desktop/mew-desktop-package.json': 'local installed package manifest',
    'native/remote-desktop/notices/installed.txt': 'local installed package notices',
    'native/remote-desktop/prebuilt/local.zip': 'unreviewed local package',
    'native/remote-desktop/rust/Cargo.toml': '[package]\nname = "fixture"\n',
    'native/remote-desktop/rust/Cargo.lock': 'version = 4\n',
    'native/remote-desktop/rust/src/lib.rs': 'pub fn fixture() {}\n',
    'native/remote-desktop/rust/vendor/local/lib.rs': 'local vendor cache must not ship',
    'public/mewcat/default/skin.json': '{"name":"fixture"}',
    'resources/skills/english-technical-docs/SKILL.md': '---\nname: english-technical-docs\ndescription: Fixture\n---\nRead ../technical-docs-common/workflow.md',
    'resources/skills/english-technical-docs/agents/openai.yaml': 'interface:\n  display_name: "English docs"\n',
    'resources/skills/technical-docs-common/workflow.md': '# Shared fixture workflow\n',
    'resources/help/start.md': '---\ndescription: Fixture product help\n---\nUse mew_get_context.',
    'docs/private.md': 'Unrelated documentation must not ship.',
    '.mew/docs/development/contract.md': 'Project context must not ship.',
    'assets/mewpet/capybara/source/source.json': '{"generator":"fixture"}',
  }
  for (const [file, value] of Object.entries(files)) await write(root, file, value)
  await stageRuntimeSources(root, output, { version: '0.1.0', platform: 'linux', arch: 'x64', nodeMajor: 24, entrypoint: 'server/cli-host.js', browserDependencies: 'server/browser-dependencies.js', tmuxVersion: '3.7c' })
  await fs.mkdir(path.join(output, 'node_modules', '@mew'), { recursive: true })
  await fs.symlink('../../packages/fixture', path.join(output, 'node_modules', '@mew', 'fixture'))
  await validateRuntimeLinks(output)
  await validateCompiledImports(output)
  assert.match(await fs.readFile(path.join(output, 'server/release-providers-routes.js'), 'utf8'), /applicationRoute/)
  await assert.rejects(fs.access(path.join(output, 'server/release-runtime.js')), { code: 'ENOENT' })
  const { stdout } = await exec(process.execPath, [path.join(output, 'server', 'entry.js')])
  assert.deepEqual(JSON.parse(stdout), { value: 'ok', number: 42, data: { enabled: true }, worker: true, command: 'worker.js', templateCommand: 'node flag server/worker.js' })
  assert.match(await fs.readFile(path.join(output, 'server', 'worker.mjs'), 'utf8'), /worker\.js/)
  assert.equal(await fs.readFile(path.join(output, 'server', 'login-desktop-x11.py'), 'utf8'), files['server/login-desktop-x11.py'])
  assert.equal(JSON.parse(await fs.readFile(path.join(output, 'packages', 'fixture', 'package.json'), 'utf8')).exports['.'].import, './src/index.js')
  for (const file of ['.env', '.data/users.json', 'server/private.test.js', 'server/fixtures/private.json', 'server/demo-repository-fixture.mjs', 'native/remote-desktop/.mew-ready', 'native/remote-desktop/runtime/native.node', 'native/remote-desktop/capture-macos.dylib', 'native/remote-desktop/debug.log', 'native/remote-desktop/rust/vendor/local/lib.rs', 'native/remote-desktop/mew-desktop-package.json', 'native/remote-desktop/notices/installed.txt', 'native/remote-desktop/prebuilt/local.zip']) {
    await assert.rejects(fs.stat(path.join(output, file)), { code: 'ENOENT' })
  }
  assert.equal((await fs.readFile(path.join(output, 'mew-runtime.json'), 'utf8')).includes('server/cli-host.js'), true)
  assert.equal(JSON.parse(await fs.readFile(path.join(output, 'mew-runtime.json'), 'utf8')).browserDependencies, 'server/browser-dependencies.js')
  assert.match(await fs.readFile(path.join(output, 'server/browser-dependencies.js'), 'utf8'), /export const install = true/)
  for (const file of Object.keys(files).filter(file => file.startsWith('resources/skills/'))) assert.equal(await fs.readFile(path.join(output, file), 'utf8'), files[file])
  await assert.rejects(fs.stat(path.join(output, 'native/remote-desktop')), { code: 'ENOENT' })
  assert.equal(await fs.readFile(path.join(output, 'resources/help/start.md'), 'utf8'), files['resources/help/start.md'])
  for (const file of ['docs/private.md', '.mew/docs/development/contract.md', 'assets/mewpet/capybara/source/source.json']) {
    await assert.rejects(fs.stat(path.join(output, file)), { code: 'ENOENT' })
  }
}))

test('compiled import validation rejects missing runtime modules', async () => fixture(async (root, output) => {
  await write(root, 'sibling.ts', 'export {}')
  await write(output, 'server/broken.js', compileRuntimeSource('import "./missing.ts"', path.join(root, 'entry.ts')))
  await assert.rejects(validateCompiledImports(output), /Unresolved runtime import/)
}))

test('runtime links preserve internal executables and reject escape chains', async () => fixture(async (_root, output) => {
  await write(output, 'node_modules/tool/cli.js', 'export {}')
  await fs.mkdir(path.join(output, 'node_modules', '.bin'))
  await fs.symlink('../tool/cli.js', path.join(output, 'node_modules', '.bin', 'tool'))
  const alias = path.join(path.dirname(output), 'alias')
  await fs.symlink(output, alias, 'junction')
  await validateRuntimeLinks(alias)
  await fs.symlink('../../outside', path.join(output, 'node_modules', 'escape'))
  await assert.rejects(validateRuntimeLinks(output), /escapes archive/)
}))

test('tmux binary download must match the pinned digest', () => {
  const bytes = new TextEncoder().encode('fixture binary')
  assert.equal(verifiedDownload(bytes, createHash('sha256').update(bytes).digest('hex')), bytes)
  assert.throws(() => verifiedDownload(bytes, '0'.repeat(64)), /checksum mismatch/)
})

test('repository source graph stages without missing imports or optional helper resources', async () => fixture(async (root, output) => {
  for (const directory of ['server', 'shared', 'packages', 'public/mewcat', 'resources/help', 'resources/skills']) {
    const source = path.join(repository, directory)
    await fs.cp(source, path.join(root, directory), { recursive: true, filter: file => !/(?:^|\/)(?:node_modules|\.data|\.git)(?:\/|$)/.test(path.relative(source, file)) })
  }
  for (const file of ['package.json', 'package-lock.json', 'LICENSE', 'src/utils/layout-presets.ts', 'src/utils/dock-layout.ts']) {
    await write(root, file, await fs.readFile(path.join(repository, file), 'utf8'))
  }
  await write(root, 'dist/index.html', '<main>isolated graph fixture</main>')
  await stageRuntimeSources(root, output, { version: '0.1.0', platform: 'linux', arch: 'x64', nodeMajor: 24, entrypoint: 'server/cli-host.js', browserDependencies: 'server/browser-dependencies.js', tmuxVersion: '3.7c' })
  await validateCompiledImports(output)
  await validateRuntimeLinks(output)
  const inventory = 'server/platform/macos/update-process-inventory.pl'
  assert.deepEqual(await fs.readFile(path.join(output, inventory)), await fs.readFile(path.join(repository, inventory)))
  for (const topic of MEWCAT_HELP_TOPICS) {
    const file = `resources/help/${topic}.md`
    const content = await fs.readFile(path.join(output, file), 'utf8')
    assert.equal(content, await fs.readFile(path.join(repository, file), 'utf8'))
    const metadata = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)
    assert.ok(metadata, `packaged help metadata: ${topic}`)
    assert.equal(typeof parseYaml(metadata[1]).description, 'string')
    assert.ok(parseYaml(metadata[1]).description.trim(), `packaged help description: ${topic}`)
  }
  for (const name of ['korean', 'english', 'japanese', 'chinese']) {
    const file = path.join(output, 'resources/skills', `${name}-technical-docs`, 'SKILL.md')
    assert.match(await fs.readFile(file, 'utf8'), /technical-docs-common\/workflow\.md/)
  }
  for (const file of ['SKILL.md', 'agents/openai.yaml']) {
    const relative = path.join('resources/skills/mew-project-setting', file)
    assert.equal(await fs.readFile(path.join(output, relative), 'utf8'), await fs.readFile(path.join(repository, relative), 'utf8'))
  }
  for (const file of ['workflow.md', 'structure.md', 'translation.md']) await fs.access(path.join(output, 'resources/skills/technical-docs-common', file))
  const dependencies = readDocumentationDependencies(path.join(output, 'resources/skills'))
  for (const skill of dependencies.packages) {
    for (const file of skill.files.filter(file => !file.path.split('/').some(part => part.startsWith('.')))) {
      const bytes = await fs.readFile(path.join(output, 'resources/skills/.vendor', skill.name, file.path))
      assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, `packaged ${skill.name}/${file.path}`)
    }
  }
  const checks: Record<string, string[]> = {
    'server/cli-host.js': ['./instance-lock.js', './serve.js'],
    'server/agent-commands.js': ['./agent-command-runner.js'],
    'server/schedules.js': ['runAgentJob.js'],
    'server/primeAdapter.js': ['primePermissionGate.js'],
    'server/agentRuntimes.js': ['primeAdapter.js', 'installAntigravityAcp.js'],
    'server/remote-access-rtc.mjs': ['./remote-access-ice.js'],
    'server/api.js': ['server/runMewUpdate.js'],
  }
  for (const [file, references] of Object.entries(checks)) {
    const source = await fs.readFile(path.join(output, file), 'utf8')
    for (const reference of references) assert.ok(source.includes(reference), `${file} must reference ${reference}`)
  }
  // Execute only the compiled read-only prerequisite checker, with a fixture
  // executable for each role. This never starts the packaged host or a browser.
  await fs.symlink(path.join(repository, 'node_modules'), path.join(output, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  const bin = path.join(root, 'bin')
  await fs.mkdir(bin)
  if (process.platform === 'linux') {
    for (const command of ['Xvfb', 'python3']) await fs.writeFile(path.join(bin, command), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    await fs.writeFile(path.join(bin, 'ffmpeg'), '#!/bin/sh\nprintf "%s\\n" " D  x11grab X11 capture" " V....D libx264 H.264"\n', { mode: 0o755 })
  }
  const { stdout } = await exec(process.execPath, [path.join(output, 'server/browser-dependencies.js'), '--check'], {
    env: { ...process.env, PATH: [bin, process.env.PATH].join(path.delimiter), XDG_CONFIG_HOME: path.join(root, 'config'), LOCALAPPDATA: path.join(root, 'local'), MEW_CHROME_EXECUTABLE: process.execPath, MEW_CHROMIUM_EXECUTABLE: process.execPath },
    timeout: 30_000,
  })
  assert.match(stdout, /Browser dependencies ready/)
}))

test('CLI releases require the verified Windows x64 runtime and retain manual ARM64 checks', async () => {
  const workflows = path.join(repository, '.github/workflows')
  const release = parseYaml(await fs.readFile(path.join(workflows, 'cli-release.yml'), 'utf8'))
  const matrix = release.jobs.runtime.strategy.matrix.include as { platform: string; arch: string }[]
  assert.deepEqual(matrix.map(({ platform, arch }) => platform + '-' + arch).sort(), ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64'])
  assert.equal(release.jobs['windows-native'].uses, './.github/workflows/windows-native-check.yml')
  assert.equal(release.jobs['windows-native'].with.x64_only, true)
  assert.ok(release.jobs.release.needs.includes('windows-native'))
  assert.match(release.jobs.release.if, /needs\.windows-native\.result == 'success'/)
  const native = parseYaml(await fs.readFile(path.join(workflows, 'windows-native-check.yml'), 'utf8'))
  assert.deepEqual(Object.keys(native.on), ['workflow_dispatch', 'workflow_call'])
  assert.equal(native.on.workflow_call.inputs.x64_only.default, false)
  assert.deepEqual(native.permissions, { contents: 'read' })
  const job = native.jobs.native
  assert.match(job.strategy.matrix.arch, /inputs\.x64_only && '\["x64"\]' \|\| '\["x64", "arm64"\]'/)
  const bootstrapTest = job.steps.findIndex((step: { run?: string }) => step.run?.includes('install-windows.test.ps1'))
  const verify = job.steps.findIndex((step: { run?: string }) => step.run?.includes('release-windows-verify.ts'))
  const upload = job.steps.findIndex((step: { uses?: string }) => step.uses?.startsWith('actions/upload-artifact@'))
  assert.ok(bootstrapTest >= 0 && verify > bootstrapTest && upload > verify)
  assert.equal(job.steps[bootstrapTest].shell, 'powershell')
})

test('npm-only workflow skips runtime builds and verifies the complete existing release', async () => fixture(async (root, output) => {
  const workflow = parseYaml(await fs.readFile(path.join(repository, '.github/workflows/cli-release.yml'), 'utf8'))
  assert.equal(workflow.jobs.runtime.if, 'inputs.publish_npm != true')
  assert.equal(workflow.jobs['windows-native'].if, 'inputs.publish_npm != true')
  assert.equal(workflow.jobs.standalone.if, 'inputs.publish_npm != true')
  assert.ok(workflow.jobs.release.needs.includes('standalone'))
  assert.match(workflow.jobs.release.if, /always\(\)/)
  assert.equal(workflow.jobs.npm.environment, 'npm-publish')
  assert.equal(workflow.jobs.npm.permissions['id-token'], 'write')
  const releaseStep = workflow.jobs.release.steps.find((step: { run?: string }) => step.run)
  const files = ['mew-runtime-linux-x64.tar.gz', 'mew-runtime-linux-arm64.tar.gz', 'mew-runtime-darwin-x64.tar.gz', 'mew-runtime-darwin-arm64.tar.gz', 'mew-runtime-win32-x64.tar.gz', 'mew-cli-standalone.tar.gz', 'install.sh', 'install.ps1']
  const fakeRelease = path.join(root, 'published')
  const sums = []
  for (const file of files) {
    await write(fakeRelease, file, file)
    sums.push(`${createHash('sha256').update(file).digest('hex')}  ${file}`)
  }
  await write(fakeRelease, 'SHA256SUMS', sums.join('\n') + '\n')
  const gh = path.join(root, 'bin', 'gh')
  await write(root, 'bin/gh', `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args[1] === 'view') process.exit(process.env.FAKE_MISSING === 'true' ? 1 : 0);
if (args[1] !== 'download') { console.error('Unexpected release mutation'); process.exit(1); }
const output = args[args.indexOf('--dir') + 1];
const patterns = args.flatMap((arg, index) => arg === '--pattern' ? [args[index + 1]] : []);
for (const name of fs.readdirSync(process.env.FAKE_RELEASE)) {
  if (patterns.some(pattern => path.matchesGlob(name, pattern))) fs.copyFileSync(path.join(process.env.FAKE_RELEASE, name), path.join(output, name));
}
`)
  await fs.chmod(gh, 0o755)
  await write(root, 'bin/sha256sum', `#!/usr/bin/env node
const fs = require('node:fs'), crypto = require('node:crypto');
const lines = fs.readFileSync(process.argv.at(-1), 'utf8').trim().split('\\n');
for (const line of lines) {
  const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
  if (!match || crypto.createHash('sha256').update(fs.readFileSync(match[2])).digest('hex') !== match[1]) process.exit(1);
}
`)
  await fs.chmod(path.join(root, 'bin', 'sha256sum'), 0o755)
  const env = { ...process.env, PATH: `${path.dirname(gh)}:${process.env.PATH}`, PUBLISH_NPM: 'true', FAKE_RELEASE: fakeRelease, RELEASE_TAG: 'mew-cli-v0.1.0', REPOSITORY: 'fixture/repository' }
  const run = async (name: string, additional = {}) => {
    const cwd = path.join(output, name)
    await fs.mkdir(cwd, { recursive: true })
    return exec('/bin/bash', ['-e', '-c', releaseStep.run], { cwd, env: { ...env, ...additional } })
  }
  await run('complete')
  await write(fakeRelease, 'SHA256SUMS', sums.filter(line => !line.endsWith('install.ps1')).join('\n') + '\n')
  await assert.rejects(run('missing-powershell-installer'), /Command failed/)
  await write(fakeRelease, 'SHA256SUMS', sums.filter(line => !line.endsWith('mew-runtime-win32-x64.tar.gz')).join('\n') + '\n')
  await assert.rejects(run('missing-native-runtime'), /Command failed/)
  await write(fakeRelease, 'SHA256SUMS', sums.slice(0, 5).join('\n') + '\n')
  await assert.rejects(run('missing-installers'), /Command failed/)
  await write(fakeRelease, 'SHA256SUMS', sums[0] + '\n')
  await assert.rejects(run('subset'), /Command failed/)
  await write(fakeRelease, 'SHA256SUMS', sums.join('\n') + '\n')
  await write(fakeRelease, files[0], 'corrupted bytes')
  await assert.rejects(run('corrupt'), /Command failed/)
  await assert.rejects(run('missing', { FAKE_MISSING: 'true' }), /Publish the tagged runtime release/)
}))

test('npm publication skips identical versions and rejects changed bytes or registry errors', async () => fixture(async (root, output) => {
  const workflow = parseYaml(await fs.readFile(path.join(repository, '.github/workflows/cli-release.yml'), 'utf8'))
  const npmStep = workflow.jobs.npm.steps.find((step: { id?: string }) => step.id === 'package')
  const publishStep = workflow.jobs.npm.steps.find((step: { run?: string }) => step.run === 'npm publish --access public')
  assert.equal(publishStep.if, "steps.package.outputs.publish == 'true'")
  await write(root, 'bin/npm', `#!/usr/bin/env node
const action = process.argv[2];
if (action === 'pack') { console.log(JSON.stringify([{integrity: 'sha512-fixture'}])); process.exit(0); }
if (action !== 'view') process.exit(1);
const registry = process.env.FAKE_REGISTRY;
if (registry === 'same' || registry === 'different') { console.log(JSON.stringify(registry === 'same' ? 'sha512-fixture' : 'sha512-other')); process.exit(0); }
const code = registry === 'missing' ? 'E404' : 'E401';
console.log(JSON.stringify({error: {code}})); console.error('npm error ' + code); process.exit(1);
`)
  const npm = path.join(root, 'bin', 'npm')
  await fs.chmod(npm, 0o755)
  const run = async (registry: string) => {
    const cwd = path.join(output, registry), result = path.join(cwd, 'step-output')
    await write(cwd, 'package.json', '{"name":"@fixture/mew-cli","version":"0.1.0"}')
    await exec('/bin/bash', ['-e', '-c', npmStep.run], { cwd, env: { ...process.env, PATH: `${path.dirname(npm)}:${process.env.PATH}`, FAKE_REGISTRY: registry, GITHUB_OUTPUT: result } })
    return fs.readFile(result, 'utf8')
  }
  assert.equal(await run('same'), 'publish=false\n')
  assert.equal(await run('missing'), 'publish=true\n')
  await assert.rejects(run('different'), /different package bytes/)
  await assert.rejects(run('unauthorized'), /E401/)
}))
