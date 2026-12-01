import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createTerminalSocketDecoder } from './terminalSocketDecoder.ts'

test('legacy text output and v2 binary output share a decoder; obsolete control frames are ignored', () => {
  const decode = createTerminalSocketDecoder()
  const frame = '\0' + JSON.stringify({ type: 'browser-open', url: 'https://example.com/' })
  const bytes = new TextEncoder().encode(frame)
  assert.deepEqual(decode(frame), { output: frame })
  assert.deepEqual(decode(new TextEncoder().encode('mew-terminal-v2').buffer), {})
  assert.deepEqual(decode(bytes.buffer), { output: frame })
  assert.deepEqual(decode(frame), {})
  const utf8 = new TextEncoder().encode('한')
  assert.deepEqual(decode(utf8.slice(0, 1).buffer), { output: '' })
  assert.deepEqual(decode(utf8.slice(1).buffer), { output: '한' })
})
