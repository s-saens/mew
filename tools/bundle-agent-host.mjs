// Bundles server/agentHost.ts so each host process loads one JavaScript file. ADR 0239.
import fs from 'node:fs'
import path from 'node:path'
import { rolldown } from 'rolldown'
import { HOST_BUNDLE, HOST_INPUTS, HOST_SOURCE } from '../server/agent-host-script.ts'

const root = path.resolve(import.meta.dirname, '..')
const server = path.join(root, 'server')
const started = new Date()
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

const bundle = await rolldown({
  input: path.join(server, HOST_SOURCE),
  platform: 'node',
  resolve: { mainFields: ['module', 'main'] },
  // Native addons load relative to their installed package.
  external: ['node-pty', 'koffi', /\.node$/],
  plugins: [keepModuleLocation],
})
const temporary = path.join(server, `${HOST_BUNDLE}.${process.pid}.tmp`)
const { output } = await bundle.write({ file: temporary, format: 'esm', codeSplitting: false })
await bundle.close()

const inputs = output[0].moduleIds.filter(id => path.isAbsolute(id)).map(relative)
// Dependency installs change this file even when package files keep their archive mtimes.
inputs.push('../node_modules/.package-lock.json')
fs.writeFileSync(path.join(server, HOST_INPUTS), JSON.stringify(inputs))
// Date the bundle at the start so a source edited during the build counts as newer.
fs.utimesSync(temporary, started, started)
fs.renameSync(temporary, path.join(server, HOST_BUNDLE))
console.log(`server/${HOST_BUNDLE}: ${inputs.length - 1} modules`)
