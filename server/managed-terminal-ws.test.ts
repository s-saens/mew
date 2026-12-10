import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { attachTmuxWebSocket, createTerminalManager } from '@mew/tmux-term/server'
import { isolateHerdr } from './terminal-herdr-fixture.ts'

test('the existing terminal WebSocket attaches to hc and closes when its process exits', { timeout: 15_000 }, async t => {
  const fixture = isolateHerdr(t)
  if (!fixture) return
  const cwd = fixture.directory
  const session = 'mewcmd-websocket-fixture'
  const manager = createTerminalManager({ cwd })
  const server = createServer()
  attachTmuxWebSocket(server, { cwd, authorize: () => true, originAllowed: () => true })
  await manager.startCommand(session, 'printf "enter text: "; IFS= read -r input; printf "received:%s\\n" "$input"; sleep 0.2', cwd)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const socket = new WebSocket(`ws://127.0.0.1:${address.port}/api/tmux/ws?session=${session}`)
  try {
    let output = ''
    socket.on('message', data => { output += data.toString() })
    const closed = once(socket, 'close')
    const deadline = Date.now() + 5000
    while (!output.includes('enter text:')) {
      assert.ok(Date.now() < deadline, 'the initial prompt must fit the default terminal size')
      await delay(25)
    }
    socket.send(JSON.stringify({ type: 'input', data: 'hc websocket\r' }))
    assert.equal((await closed)[0], 4001)
    assert.match(output, /received:hc websocket/)
    assert.equal((await manager.list()).some(row => row.name === session), false)
  } finally {
    socket.terminate()
    server.close()
  }
})
