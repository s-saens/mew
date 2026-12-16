// Bundles the agent host (ADR 0239), the production server (ADR 0249), and the shared MCP relay so each
// process loads one JavaScript file instead of stripping types from every module.
import fs from 'node:fs'
import path from 'node:path'
import { rolldown } from 'rolldown'
import { BUNDLES } from '../server/bundle-freshness.mjs'

const root = path.resolve(import.meta.dirname, '..')
const server = path.join(root, 'server')
const relative = file => path.relative(server, file).split(path.sep).join('/')

// Modules find prompts, runners, and their own entry check through import.meta,
// so each one keeps pointing at its source file after bundling.
const keepModuleLocation = {
  name: 'keep-module-location',
  transform(code, id) {
    if (!path.isAbsolute(id) || !/import\.meta\.(url|dirname)/.test(code)) return
    const url = file => `new URL(${JSON.stringify(encodeURI('./' + relative(file)))}, import.meta.url)`
    return code
      .replace(/import\.meta\.url/g, () => `${url(id)}.href`)
      .replace(/import\.meta\.dirname/g, () => `process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:url').fileURLToPath(${url(id)}))`)
  },
}

// Native addons load relative to their installed package.
const nativeAddons = ['node-pty', 'koffi', /\.node$/]
// The server keeps installed packages external: they are already JavaScript, and several
// locate binaries or data files next to themselves. Workspace packages are TypeScript.
const installedPackage = id => !id.startsWith('.') && !path.isAbsolute(id) && !id.startsWith('@mew/') && !id.startsWith('\0')

async function bundle(entry, external) {
  const started = new Date()
  const build = await rolldown({
    input: path.join(server, entry.source),
    platform: 'node',
    resolve: { mainFields: ['module', 'main'] },
    external,
    plugins: [keepModuleLocation],
  })
  const temporary = path.join(server, `${entry.bundle}.${process.pid}.tmp`)
  const { output } = await build.write({ file: temporary, format: 'esm', codeSplitting: false })
  await build.close()

  const inputs = output[0].moduleIds.filter(id => path.isAbsolute(id)).map(relative)
  // Dependency installs change this file even when package files keep their archive mtimes.
  inputs.push('../node_modules/.package-lock.json')
  fs.writeFileSync(path.join(server, entry.inputs), JSON.stringify(inputs))
  // Date the bundle at the start so a source edited during the build counts as newer.
  fs.utimesSync(temporary, started, started)
  fs.renameSync(temporary, path.join(server, entry.bundle))
  console.log(`server/${entry.bundle}: ${inputs.length - 1} modules`)
}

await bundle(BUNDLES.host, nativeAddons)
await bundle(BUNDLES.sharedMcp, nativeAddons)
await bundle(BUNDLES.serve, id => installedPackage(id) || nativeAddons.some(item => typeof item === 'string' ? id === item : item.test(id)))
