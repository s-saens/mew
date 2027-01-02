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
    'server/dom-browser.ts': 'export const retired = true',
    'shared/dom-browser.ts': 'export const retired = true',
    'server/browser-dependencies.ts': 'export const install: boolean = true',
    'server/release-providers-routes.ts': 'export const applicationRoute = true',
    'server/release-runtime.ts': 'throw new Error("build tool must not ship")',
    'server/runtime-helper.py': 'import ctypes\n',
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
  await stageRuntimeSources(root, output, { version: '0.1.0', platform: 'linux', arch: 'x64', nodeMajor: 24, entrypoint: 'server/cli-host.js', tmuxVersion: '3.7c' })
  await fs.mkdir(path.join(output, 'node_modules', '@mew'), { recursive: true })
  await fs.symlink('../../packages/fixture', path.join(output, 'node_modules', '@mew', 'fixture'))
  await validateRuntimeLinks(output)
  await validateCompiledImports(output)
  assert.match(await fs.readFile(path.join(output, 'server/release-providers-routes.js'), 'utf8'), /applicationRoute/)
  for (const file of ['server/dom-browser.js', 'shared/dom-browser.js']) await assert.rejects(fs.access(path.join(output, file)), { code: 'ENOENT' })
  await assert.rejects(fs.access(path.join(output, 'server/release-runtime.js')), { code: 'ENOENT' })
  const { stdout } = await exec(process.execPath, [path.join(output, 'server', 'entry.js')])
  assert.deepEqual(JSON.parse(stdout), { value: 'ok', number: 42, data: { enabled: true }, worker: true, command: 'worker.js', templateCommand: 'node flag server/worker.js' })
  assert.match(await fs.readFile(path.join(output, 'server', 'worker.mjs'), 'utf8'), /worker\.js/)
  assert.equal(await fs.readFile(path.join(output, 'server', 'runtime-helper.py'), 'utf8'), files['server/runtime-helper.py'])
  assert.equal(JSON.parse(await fs.readFile(path.join(output, 'packages', 'fixture', 'package.json'), 'utf8')).exports['.'].import, './src/index.js')
  for (const file of ['.env', '.data/users.json', 'server/private.test.js', 'server/fixtures/private.json', 'server/demo-repository-fixture.mjs', 'native/remote-desktop/.mew-ready', 'native/remote-desktop/runtime/native.node', 'native/remote-desktop/capture-macos.dylib', 'native/remote-desktop/debug.log', 'native/remote-desktop/rust/vendor/local/lib.rs', 'native/remote-desktop/mew-desktop-package.json', 'native/remote-desktop/notices/installed.txt', 'native/remote-desktop/prebuilt/local.zip']) {
    await assert.rejects(fs.stat(path.join(output, file)), { code: 'ENOENT' })
  }
  assert.equal((await fs.readFile(path.join(output, 'mew-runtime.json'), 'utf8')).includes('server/cli-host.js'), true)
  await assert.rejects(fs.access(path.join(output, 'server/browser-dependencies.js')), { code: 'ENOENT' })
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
  await stageRuntimeSources(root, output, { version: '0.1.0', platform: 'linux', arch: 'x64', nodeMajor: 24, entrypoint: 'server/cli-host.js', tmuxVersion: '3.7c' })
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
  for (const skill of ['mew-project-setting', 'compact-docs', 'helper-agents']) {
    for (const file of ['SKILL.md', 'agents/openai.yaml']) {
      const relative = path.join('resources/skills', skill, file)
      assert.equal(await fs.readFile(path.join(output, relative), 'utf8'), await fs.readFile(path.join(repository, relative), 'utf8'))
    }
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
  await assert.rejects(fs.access(path.join(output, 'server/browser-dependencies.js')), { code: 'ENOENT' })
}))

test('CLI releases require the verified Windows x64 runtime and check ARM64 outside the release', async () => {
  const workflows = path.join(repository, '.github/workflows')
  const release = parseYaml(await fs.readFile(path.join(workflows, 'cli-release.yml'), 'utf8'))
  const matrix = release.jobs.runtime.strategy.matrix.include as { platform: string; arch: string }[]
  assert.deepEqual(matrix.map(({ platform, arch }) => platform + '-' + arch).sort(), ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64'])
  assert.equal(release.jobs['windows-native'].uses, './.github/workflows/windows-native-check.yml')
  assert.equal(release.jobs['windows-native'].with.x64_only, true)
  assert.ok(release.jobs.release.needs.includes('windows-native'))
  assert.match(release.jobs.release.if, /needs\.windows-native\.result == 'success'/)
  const native = parseYaml(await fs.readFile(path.join(workflows, 'windows-native-check.yml'), 'utf8'))
  assert.deepEqual(Object.keys(native.on), ['workflow_dispatch', 'push', 'workflow_call'])
  assert.equal(native.on.workflow_call.inputs.x64_only.default, false)
  assert.deepEqual(native.permissions, { contents: 'read' })
  const job = native.jobs.native
  // A reusable workflow sees its caller's event, so a release from a pushed tag must select x64 before the push case.
  assert.match(job.strategy.matrix.arch, /inputs\.x64_only && '\["x64"\]' \|\| github\.event_name == 'push' && '\["arm64"\]' \|\| '\["x64", "arm64"\]'/)
  const bootstrapTest = job.steps.findIndex((step: { run?: string }) => step.run?.includes('install-windows.test.ps1'))
  const verify = job.steps.findIndex((step: { run?: string }) => step.run?.includes('release-windows-verify.ts'))
  const upload = job.steps.findIndex((step: { uses?: string }) => step.uses?.startsWith('actions/upload-artifact@'))
  assert.ok(bootstrapTest >= 0 && verify > bootstrapTest && upload > verify)
  assert.equal(job.steps[bootstrapTest].shell, 'powershell')
})

test('a dispatched release publishes only an unused version from main', async () => fixture(async (_root, output) => {
  const workflow = parseYaml(await fs.readFile(path.join(repository, '.github/workflows/cli-release.yml'), 'utf8'))
  assert.equal(workflow.on.workflow_dispatch.inputs.publish.default, false)
  assert.match(workflow.jobs.release.if, /^needs\.metadata\.outputs\.publish == 'true' && /)
  assert.equal(workflow.jobs.release.environment, 'cli-release')
  const push = workflow.jobs.container.steps.find((step: { with?: { push?: string } }) => step.with?.push)
  assert.equal(push.with.push, "${{ needs.metadata.outputs.publish == 'true' }}")

  const origin = path.join(output, 'origin'), checkout = path.join(output, 'checkout'), outputs = path.join(output, 'outputs')
  const git = async (cwd: string, ...args: string[]) => (await exec('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd })).stdout.trim()
  await write(origin, 'apps/cli/package.json', '{"version":"1.2.3"}')
  await git(origin, 'init', '-q', '-b', 'main')
  await git(origin, 'add', '.')
  await git(origin, 'commit', '-qm', 'one')
  const first = await git(origin, 'rev-parse', 'HEAD')
  await git(origin, 'commit', '-qm', 'two', '--allow-empty')
  const second = await git(origin, 'rev-parse', 'HEAD')
  await git(output, 'clone', '-q', origin, checkout)
  const script = workflow.jobs.metadata.steps.find((step: { id?: string }) => step.id === 'version').run
  const run = async (env: Record<string, string>) => {
    await fs.writeFile(outputs, '')
    await exec('/bin/bash', ['-e', '-c', script], { cwd: checkout, env: { ...process.env, GITHUB_OUTPUT: outputs, GITHUB_REF_TYPE: 'branch', GITHUB_REF: 'refs/heads/main', GITHUB_REF_NAME: 'main', GITHUB_SHA: second, PUBLISH: 'true', ...env } })
    return fs.readFile(outputs, 'utf8')
  }
  assert.match(await run({}), /^publish=true$/m)
  assert.match(await run({ PUBLISH: 'false', GITHUB_REF: 'refs/heads/topic' }), /^publish=false$/m)
  await assert.rejects(run({ GITHUB_REF: 'refs/heads/topic' }), /Publish from main/)
  await git(origin, 'tag', '-a', 'v1.2.3', '-m', 'release', second)
  assert.match(await run({}), /^publish=true$/m)
  await assert.rejects(run({ GITHUB_SHA: first }), /already points to/)
  assert.match(await run({ PUBLISH: '', GITHUB_REF_TYPE: 'tag', GITHUB_REF: 'refs/tags/v1.2.3', GITHUB_REF_NAME: 'v1.2.3' }), /^publish=true$/m)
  await assert.rejects(run({ GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v1.2.4' }), /Tag must be v1\.2\.3/)
}))

test('unified release workflow publishes all ten assets without npm publishing and rejects incomplete releases', async () => fixture(async (root, output) => {
  const workflow = parseYaml(await fs.readFile(path.join(repository, '.github/workflows/cli-release.yml'), 'utf8'))
  assert.equal(workflow.jobs.npm, undefined)
  assert.ok(workflow.jobs.release.needs.includes('runtime'))
  assert.ok(workflow.jobs.release.needs.includes('windows-native'))
  assert.ok(workflow.jobs.release.needs.includes('standalone'))
  assert.deepEqual(workflow.jobs['container-smoke'].needs, ['metadata', 'runtime'])
  assert.ok(workflow.jobs.container.needs.includes('container-smoke'))
  assert.ok(workflow.jobs.container.needs.includes('release'))
  assert.match(workflow.jobs.container.if, /needs\.container-smoke\.result == 'success'/)
  assert.match(workflow.jobs.container.if, /needs\.release\.result == 'success'/)
  assert.ok(workflow.jobs.standalone.steps.some((step: { run?: string }) => step.run?.includes('mew-source.tar.gz')))
  const releaseStep = workflow.jobs.release.steps.find((step: { run?: string }) => step.run)
  const files = [
    'install-termux.sh',
    'install.ps1',
    'install.sh',
    'mew-cli-standalone.tar.gz',
    'mew-runtime-darwin-arm64.tar.gz',
    'mew-runtime-darwin-x64.tar.gz',
    'mew-runtime-linux-arm64.tar.gz',
    'mew-runtime-linux-x64.tar.gz',
    'mew-runtime-win32-x64.tar.gz',
    'mew-source.tar.gz',
  ]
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
  const env = { ...process.env, PATH: `${path.dirname(gh)}:${process.env.PATH}`, FAKE_RELEASE: fakeRelease, RELEASE_TAG: 'v0.1.0', REPOSITORY: 'fixture/repository' }
  const run = async (name: string, additional = {}) => {
    const cwd = path.join(output, name)
    const artifacts = path.join(cwd, 'artifacts')
    await fs.mkdir(artifacts, { recursive: true })
    for (const file of files) {
      await write(artifacts, file, file)
      await write(artifacts, `${file}.sha256`, `${createHash('sha256').update(file).digest('hex')}  ${file}\n`)
    }
    return exec('/bin/bash', ['-e', '-c', releaseStep.run], { cwd, env: { ...env, ...additional } })
  }
  await run('complete')
  await write(fakeRelease, 'SHA256SUMS', sums.filter(line => !line.endsWith('install-termux.sh')).join('\n') + '\n')
  await assert.rejects(run('missing-termux-installer'), /Command failed/)
  await write(fakeRelease, 'SHA256SUMS', sums.filter(line => !line.endsWith('mew-runtime-win32-x64.tar.gz')).join('\n') + '\n')
  await assert.rejects(run('missing-native-runtime'), /Command failed/)
  await write(fakeRelease, 'SHA256SUMS', sums.join('\n') + '\n')
  await write(fakeRelease, files[0], 'corrupted bytes')
  await assert.rejects(run('corrupt'), /Command failed/)
}))

test('sync codec packages are production dependencies', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(repository, 'package.json'), 'utf8'))
  const source = await fs.readFile(path.join(repository, 'server/syncCodec.ts'), 'utf8')
  const packages = [...source.matchAll(/from '([^.'][^']*)'/g)].map(match => match[1].split('/')[0]).filter(name => !name.startsWith('node:'))
  assert.ok(packages.includes('lib0'))
  for (const name of packages) assert.ok(pkg.dependencies[name], `${name} must be a production dependency`)
})
