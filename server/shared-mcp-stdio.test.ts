import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import type { TestContext } from 'node:test'
import { BUNDLES, currentScript } from './bundle-freshness.mjs'
import { sharedMcpServers } from './shared-mcp.ts'
import { compatibleSharedRelay, preferSharedRelay, SHARED_RELAY_BINARY } from './shared-mcp-relay.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { PassThrough } from 'node:stream'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import { relaySharedMcp, createSharedMcpLocalTransport } from './shared-mcp-bridge.ts'
import { createSharedMcpConnection, markSharedMcpConnected, sharedMcpAuthStatus, sharedMcpEnvironment } from './shared-mcp-oauth.ts'

test('stdio bridge forwards notifications, server requests, responses and negotiated protocol without interpreting payloads', async () => {
  const input = new PassThrough(), output = new PassThrough()
  let text = ''; output.on('data', data => { text += data.toString() })
  const received: JSONRPCMessage[] = []
  let version = '', closed = false
  const remote: Transport = { start: async () => {}, send: async message => { received.push(message) }, close: async () => { closed = true }, setProtocolVersion: value => { version = value } }
  const close = await relaySharedMcp(new StdioServerTransport(input, output), remote)
  const request = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }
  const notification = { jsonrpc: '2.0', method: 'notifications/initialized' }
  const serverRequest: JSONRPCMessage = { jsonrpc: '2.0', id: 'server-2', method: 'roots/list' }
  const response: JSONRPCMessage = { jsonrpc: '2.0', id: 'server-2', result: { roots: [] } }
  input.write(JSON.stringify(request) + '\n' + JSON.stringify(notification) + '\n')
  remote.onmessage?.(serverRequest)
  input.write(JSON.stringify(response) + '\n')
  assert.deepEqual(received, [request, notification, response])
  assert.deepEqual(JSON.parse(text), serverRequest)
  assert.equal(version, '2025-11-25')
  await close()
  assert.equal(closed, true)
  assert.equal(input.listenerCount('data'), 0)
})

test('local MCP factory expands explicit environment references and fails safely on missing values', async () => {
  const transport = createSharedMcpLocalTransport({ command: '${MEW_MCP_FIXTURE_COMMAND}', env: { MEW_MCP_FIXTURE_COMMAND: process.execPath }, args: ['-e', 'process.stdin.resume()'] })
  await transport.start()
  assert.ok(transport.pid)
  await transport.close()
  assert.throws(() => createSharedMcpLocalTransport({ command: '${MEW_MISSING_MCP_FIXTURE_VARIABLE}' }), error => error instanceof Error && error.message === 'A required MCP environment variable is unavailable.')
})

test('local MCP keeps its source working directory for relative scripts', { timeout: 5000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-mcp-cwd-'))
  fs.writeFileSync(path.join(directory, 'relative-server.cjs'), `process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/message',params:{level:'info',data:'relative-fixture'}})+'\\n');process.stdin.resume()`)
  const transport = createSharedMcpLocalTransport({ command: process.execPath, args: ['relative-server.cjs'], cwd: directory })
  try {
    const received = new Promise<JSONRPCMessage>((resolve, reject) => { transport.onmessage = resolve; transport.onerror = reject })
    await transport.start()
    assert.deepEqual(await received, { jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'relative-fixture' } })
  } finally { await transport.close(); fs.rmSync(directory, { recursive: true, force: true }) }
})

test('shared environment resolves materialized references independent of field order and rejects cycles', () => {
  const environment = sharedMcpEnvironment({ env: { TOKEN: '${MEW_SHARED_FIXTURE_SECRET}', MEW_SHARED_FIXTURE_SECRET: 'private-fixture' } })
  assert.equal(environment.TOKEN, 'private-fixture')
  assert.throws(() => sharedMcpEnvironment({ env: { MEW_SHARED_FIXTURE_A: '${MEW_SHARED_FIXTURE_B}', MEW_SHARED_FIXTURE_B: '${MEW_SHARED_FIXTURE_A}' } }), /circular reference/)
})

test('a remote connection survives protocol probes, version negotiation and single refused requests', { timeout: 10_000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-mcp-probe-'))
  const requests: { method: string; version: string | undefined }[] = []
  // Behaves like mcp.supabase.com: no stateless protocol, no GET stream, and strict version headers.
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST') { res.writeHead(405).end(); return }
    let body = ''
    for await (const chunk of req) body += chunk
    const message = JSON.parse(body), version = req.headers['mcp-protocol-version'] as string | undefined
    requests.push({ method: message.method, version })
    const refuse = () => { res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":"Bad Request"}') }
    if (message.method !== 'initialize' && version !== '2025-06-18') return refuse()
    if (message.method === 'unsupported/method') return refuse()
    if (message.id === undefined) { res.writeHead(202).end(); return }
    const result = message.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } } : { tools: [] }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  fs.writeFileSync(path.join(directory, 'servers.json'), JSON.stringify({ mcpServers: { fixture: { type: 'http', url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp` } } }))
  const input = new PassThrough(), output = new PassThrough(), failures: unknown[] = []
  const lines = createInterface({ input: output })[Symbol.asyncIterator]()
  const connection = createSharedMcpConnection(directory, 'fixture')
  const close = await relaySharedMcp(new StdioServerTransport(input, output), connection.transport, { onFailure: error => failures.push(error) })
  t.after(async () => { await close(); await connection.close(); server.close(); server.closeAllConnections(); fs.rmSync(directory, { recursive: true, force: true }) })
  const call = async (id: number, method: string, params = {}) => {
    input.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    const reply = JSON.parse((await lines.next()).value ?? '')
    assert.equal(reply.id, id)
    return reply
  }
  assert.equal((await call(1, 'server/discover')).error.code, -32601, 'the client can fall back to initialize')
  assert.equal((await call(2, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'client', version: '1' } })).result.protocolVersion, '2025-06-18')
  input.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  assert.deepEqual((await call(3, 'tools/list')).result, { tools: [] })
  assert.ok((await call(4, 'unsupported/method')).error)
  assert.deepEqual((await call(5, 'tools/list')).result, { tools: [] }, 'the connection stays open')
  connection.transport.onerror?.(new Error('SSE stream disconnected: TypeError: terminated'))
  assert.deepEqual((await call(6, 'tools/list')).result, { tools: [] }, 'a stream the SDK reopens does not close the connection')
  assert.deepEqual(requests.filter(request => request.method !== 'initialize').map(request => request.version), Array(5).fill('2025-06-18'))
  assert.deepEqual(failures, [])
  assert.equal(sharedMcpAuthStatus(directory, 'fixture').status, 'connected')
})

test('stdio bridge notifies onFailure when upstream send fails so cached status can degrade', async () => {
  const input = new PassThrough(), output = new PassThrough()
  const failures: unknown[] = []
  const remote: Transport = {
    start: async () => {},
    send: async () => { throw new Error('HTTP 401 Unauthorized') },
    close: async () => {},
  }
  const close = await relaySharedMcp(new StdioServerTransport(input, output), remote, {
    onFailure: error => failures.push(error),
  })
  input.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n')
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(failures.length, 1)
  assert.match(String(failures[0]), /401/)
  await close()
})


test('only current Linux x64 bundles prefer Rust by default and explicit rollback wins', () => {
  assert.equal(preferSharedRelay(undefined, true, 'linux', 'x64'), true)
  assert.equal(preferSharedRelay(undefined, false, 'linux', 'x64'), false)
  assert.equal(preferSharedRelay(undefined, true, 'linux', 'arm64'), false)
  assert.equal(preferSharedRelay('1', false, 'linux', 'arm64'), true)
  assert.equal(preferSharedRelay('1', true, 'darwin', 'x64'), false)
  for (const setting of ['0', '', 'invalid']) assert.equal(preferSharedRelay(setting, true, 'linux', 'x64'), false)
})

const native = compatibleSharedRelay()

test('unset relay switch follows bundle freshness and keeps remote bindings in Node', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-selection-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  fs.writeFileSync(path.join(directory, 'servers.json'), JSON.stringify({ mcpServers: {
    local: { command: 'fixture' }, remote: { url: 'https://example.invalid/mcp' },
  } }))
  const previous = process.env.MEW_SHARED_MCP_RUST
  delete process.env.MEW_SHARED_MCP_RUST
  try {
    const [local, remote] = sharedMcpServers(directory)
    assert.ok('command' in local && 'command' in remote)
    const bundled = path.basename(currentScript(BUNDLES.sharedMcp)) === BUNDLES.sharedMcp.bundle
    assert.equal(local.command, native && bundled && process.arch === 'x64' ? SHARED_RELAY_BINARY : process.execPath)
    assert.equal(remote.command, process.execPath)
  } finally {
    if (previous !== undefined) process.env.MEW_SHARED_MCP_RUST = previous
  }
})

function fixture(t: TestContext, rust: boolean, source: string, command = '${NODE}') {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-stdio-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  fs.writeFileSync(path.join(directory, 'fixture.cjs'), source)
  const file = path.join(directory, 'servers.json')
  const local = { command, args: ['fixture.cjs', '${ARG}'], cwd: directory, env: { NODE: process.execPath, ARG: '${VALUE}', VALUE: '비공개🚀' } }
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { local, remote: { url: 'https://example.invalid/mcp' }, disabled: { command: 'unused', enabled: false } } }))
  markSharedMcpConnected(directory, 'local')
  const previous = process.env.MEW_SHARED_MCP_RUST
  process.env.MEW_SHARED_MCP_RUST = rust ? '1' : '0'
  let bindings
  try { bindings = sharedMcpServers(directory) } finally {
    if (previous === undefined) delete process.env.MEW_SHARED_MCP_RUST
    else process.env.MEW_SHARED_MCP_RUST = previous
  }
  assert.equal(bindings.length, 2)
  const [binding, remote] = bindings
  assert.ok('command' in binding && 'command' in remote)
  assert.equal(binding.command, rust ? SHARED_RELAY_BINARY : process.execPath)
  assert.equal(remote.command, process.execPath)
  assert.equal(binding.args[2], 'local')
  assert.doesNotMatch(JSON.stringify(bindings), /비공개|fixture\.cjs/)
  const start = () => {
    const child = spawn(binding.command, binding.args, { cwd: directory })
    const closed = once(child, 'close')
    t.after(() => { if (child.exitCode === null && !child.signalCode) child.kill() })
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    let stderr = ''
    child.stderr.on('data', data => { stderr += data })
    return {
      child, closed, stderr: () => stderr,
      send: (message: object) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\r\n'),
      read: async () => {
        const line = await lines.next()
        assert.equal(line.done, false, stderr)
        return JSON.parse(line.value)
      },
    }
  }
  return { directory, file, start, status: () => sharedMcpAuthStatus(directory, 'local') }
}

for (const rust of [false, true]) {
  const options = { skip: rust && !native, timeout: 12000 }
  const label = rust ? 'Rust' : 'Node'
  test(label + ' local binding interleaves both request directions and reaps the child on EOF', options, async t => {
    const f = fixture(t, rust, `
      const send = data => console.log(JSON.stringify({jsonrpc:'2.0', ...data}))
      require('node:readline').createInterface({input:process.stdin}).on('line', line => {
        const m = JSON.parse(line)
        if (m.method === 'initialize') {
          send({method:'roots/list', id:m.id})
          send({id:m.id, result:{pid:process.pid, protocolVersion:m.params.protocolVersion, arg:process.argv[2], env:process.env.ARG}})
        } else if (m.result) send({method:'notifications/message', params:m.result})
        else if (m.method === 'notifications/initialized') send({method:'notifications/tools/list_changed'})
      })`)
    const { send, read, child, closed, stderr } = f.start()
    const protocolVersion = '2025-11-25'
    send({ id: '동일', method: 'initialize', params: { protocolVersion } })
    assert.deepEqual(await read(), { jsonrpc: '2.0', method: 'roots/list', id: '동일' })
    const { result } = await read()
    const pid = result.pid
    assert.deepEqual(result, { pid, protocolVersion, arg: '비공개🚀', env: '비공개🚀' })
    if (rust) {
      const children = fs.readFileSync('/proc/' + child.pid + '/task/' + child.pid + '/children', 'utf8')
      assert.equal(children.trim(), String(pid))
      assert.equal(fs.readlinkSync('/proc/' + child.pid + '/exe'), SHARED_RELAY_BINARY)
    }
    send({ method: 'notifications/initialized' })
    send({ id: '동일', result: { roots: [] } })
    assert.equal((await read()).method, 'notifications/tools/list_changed')
    assert.deepEqual((await read()).params, { roots: [] })
    child.stdin.end()
    assert.equal((await closed)[0], 0)
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
    assert.equal(f.status().status, 'connected')
    assert.equal(stderr(), '')
  })

  test(label + ' reports a missing executable without leaking launch data', options, async t => {
    const f = fixture(t, rust, '', 'missing-비공개-executable')
    const { closed, stderr } = f.start()
    await closed
    assert.equal(f.status().status, 'error')
    assert.doesNotMatch(stderr() + JSON.stringify(f.status()), /비공개/)
  })
}

test('native selection rejects absent, incompatible and stalled executables', { skip: process.platform !== 'linux' }, t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-probe-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const file = path.join(directory, 'probe')
  assert.equal(compatibleSharedRelay(file), false)
  for (const body of ['echo wrong-protocol', 'exec sleep 2']) {
    fs.writeFileSync(file, '#!/bin/sh\n' + body, { mode: 0o700 })
    assert.equal(compatibleSharedRelay(file), false)
  }
})

for (const fault of ['crash', 'malformed', 'unexpected id', 'oversize', 'replacement', 'signal']) {
  test('Rust cleanup without replay after ' + fault, { skip: !native, timeout: 10000 }, async t => {
    const f = fixture(t, true, `
      require('node:fs').appendFileSync('runs', '1')
      console.log(JSON.stringify({jsonrpc:'2.0',method:'notifications/message',params:{pid:process.pid}}))
      process.on('SIGTERM', () => {})
      process.stdin.once('data', () => {
        switch (` + JSON.stringify(fault) + `) {
          case 'malformed': return console.log('비공개')
          case 'unexpected id': return console.log('{"jsonrpc":"2.0","id":99,"result":{}}')
          case 'oversize': return process.stdout.write(' '.repeat(11 * 1024 * 1024))
          default: process.exit(2)
        }
      })`)
    const { send, read, child, closed, stderr } = f.start()
    const { params: { pid } } = await read()
    if (fault === 'replacement') {
      fs.writeFileSync(f.file, JSON.stringify({ mcpServers: { local: { command: 'other' } } }))
      markSharedMcpConnected(f.directory, 'local')
    }
    if (fault === 'signal') child.kill('SIGTERM')
    else send({ method: 'tools/list', id: 1 })
    assert.equal((await closed)[0], fault === 'signal' ? 0 : 1)
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
    assert.equal(fs.readFileSync(path.join(f.directory, 'runs'), 'utf8'), '1')
    assert.equal(f.status().status, ['replacement', 'signal'].includes(fault) ? 'connected' : 'error')
    assert.doesNotMatch(stderr(), /비공개/)
  })
}

for (const fault of ['wrong version', 'timeout']) {
  test('Rust hands untouched stdin to the original bridge on bootstrap ' + fault, { skip: !native, timeout: 10000 }, async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-bootstrap-'))
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
    const script = path.join(directory, 'control.cjs')
    fs.writeFileSync(script, `
      if (process.argv[2] === '') {
        if (process.argv[4] !== process.cwd()) process.exit(1)
        require('node:fs').writeFileSync('probe', '1')
        if (process.argv[5] === 'timeout') setInterval(() => {}, 1000)
        else console.log(JSON.stringify({protocol:'incompatible',private:'비공개'}))
      } else process.stdin.pipe(process.stdout)`)
    const child = spawn(SHARED_RELAY_BINARY, [script, directory, fault, process.execPath], { cwd: directory })
    const closed = once(child, 'close')
    t.after(() => { if (child.exitCode === null) child.kill() })
    let output = ''
    child.stdout.on('data', data => { output += data })
    const input = '{"jsonrpc":"2.0","method":"initialize","id":1}\n'
    child.stdin.end(input)
    assert.equal((await closed)[0], 0)
    assert.equal(fs.readFileSync(path.join(directory, 'probe'), 'utf8'), '1')
    assert.equal(output, input)
  })
}
