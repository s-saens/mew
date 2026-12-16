import { spawn } from 'node:child_process'

// The server handles SIGHUP itself. Give it a new session so closing the
// command PTY cannot hang it up. The launcher redirects fd 2 to mew.log.
const child = spawn(process.execPath, ['server/serve.ts'], {
  detached: true,
  stdio: ['ignore', 2, 2],
})
child.once('spawn', () => {
  console.log(child.pid)
  child.unref()
})
