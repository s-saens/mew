// Optional native builds are independent. Release packages still use the scripts.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

function buildHelper(name) {
  const crate = path.resolve(import.meta.dirname, '../native', name)
  const binary = 'mew-' + name
  const output = path.join(crate, binary)
  const build = spawnSync('cargo', ['build', '--locked', '--release', '--quiet'], { cwd: crate, stdio: 'inherit' })
  if (build.status !== 0) {
    console.warn(`native/${name}: build failed, using the Node implementation`)
    fs.rmSync(output, { force: true })
    return
  }
  const temporary = `${output}.${process.pid}.tmp`
  fs.copyFileSync(path.join(crate, 'target/release', binary), temporary)
  fs.chmodSync(temporary, 0o755)
  // Rename so a runtime starting the relay never sees a half-written binary.
  fs.renameSync(temporary, output)
  console.log(`native/${name}/${binary}: built`)
}

if (process.platform === 'win32') {
  console.log('native/mcp-relay: skipped on Windows (named pipes use the script relay)')
} else if (spawnSync('cargo', ['--version'], { stdio: 'ignore' }).status !== 0) {
  console.log('native/mcp-relay: Cargo not found, using the script relay')
} else {
  buildHelper('mcp-relay')
  if (process.platform === 'linux') {
    buildHelper('shared-mcp-relay')
    buildHelper('history-parser')
  }
}
