import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { waitForTermuxHttp } from './termux-ready.mjs'

test('Termux reports an exited server PID even if its last HTTP response was ready', async t => {
  const child = spawn(process.execPath, ['-e', 'process.stdin.resume()'], { stdio: ['pipe', 'ignore', 'ignore'] })
  const exited = once(child, 'exit')
  t.after(() => child.stdin.end())
  const server = createServer(async (_req, res) => {
    child.stdin.end()
    await exited
    res.end(JSON.stringify({ authenticated: false, setupRequired: true }))
  }).listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  const expected = /Mew server process \d+ exited before HTTP startup completed/
  await assert.rejects(waitForTermuxHttp(url, child.pid), expected)
  await assert.rejects(waitForTermuxHttp(url, child.pid), expected)
})

test('Termux waits for Mew HTTP readiness rather than treating a live PID as ready', async t => {
  let requests = 0
  const server = createServer((req, res) => {
    assert.equal(req.url, '/api/auth/me')
    requests++
    if (requests === 1) return res.writeHead(503).end()
    if (requests === 2) return res.end('<html>not Mew</html>')
    res.end(JSON.stringify({ authenticated: false, setupRequired: true }))
  }).listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  await waitForTermuxHttp('http://127.0.0.1:' + server.address().port, process.pid, 2500)
  assert.equal(requests, 3)
})

test('Termux rejects an unreachable listener and an invalid PID', async t => {
  const server = createServer((_req, res) => res.writeHead(404).end()).listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  await assert.rejects(waitForTermuxHttp(url, process.pid, 300), {
    message: `Mew authentication endpoint ${url}/api/auth/me did not become ready within 0.3 seconds.`,
  })
  await assert.rejects(waitForTermuxHttp(url, -1), /Invalid Mew process ID/)
})
