// Builds the native stdio MCP relay when Cargo is available; Mew falls back to
// server/mcp-line-relay.mjs otherwise. ADR 0248.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const crate = path.resolve(import.meta.dirname, '../native/mcp-relay')
const output = path.join(crate, 'mew-mcp-relay')
if (process.platform === 'win32') {
  console.log('native/mcp-relay: skipped on Windows (named pipes use the script relay)')
  process.exit(0)
}
if (spawnSync('cargo', ['--version'], { stdio: 'ignore' }).status !== 0) {
  console.log('native/mcp-relay: Cargo not found, using the script relay')
  process.exit(0)
}
const build = spawnSync('cargo', ['build', '--release', '--quiet'], { cwd: crate, stdio: 'inherit' })
if (build.status !== 0) {
  // The script relay keeps working, so a failed optional build must not fail the app build.
  console.warn('native/mcp-relay: build failed, using the script relay')
  fs.rmSync(output, { force: true })
  process.exit(0)
}
const temporary = `${output}.${process.pid}.tmp`
fs.copyFileSync(path.join(crate, 'target/release/mew-mcp-relay'), temporary)
fs.chmodSync(temporary, 0o755)
// Rename so a runtime starting the relay never sees a half-written binary.
fs.renameSync(temporary, output)
console.log('native/mcp-relay/mew-mcp-relay: built')
