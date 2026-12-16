import { spawn } from 'node:child_process'

// The server handles SIGHUP itself. Give it a new session so closing the
// command PTY cannot hang it up. The launcher redirects fd 2 to mew.log.
// Runs the bundle when current, with the 4 MB semispace cap (ADR 0249).
const child = spawn(process.execPath, ['--max-semi-space-size=4', 'server/start.mjs'], {
  detached: true,
  stdio: ['ignore', 2, 2],
})
child.once('spawn', () => {
  console.log(child.pid)
  child.unref()
})
