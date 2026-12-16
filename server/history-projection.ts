import { spawn } from 'node:child_process'
import path from 'node:path'

export const historyParser = path.resolve(import.meta.dirname, '../native/history-parser/mew-history-parser')
type Projection = [string | null, 'user' | 'assistant' | null, string]
const limit = 1024 * 1024

function valid(row: unknown): row is Projection | null {
  return row === null || (Array.isArray(row) && row.length === 3 &&
    (row[0] === null || typeof row[0] === 'string') &&
    (row[1] === 'user' || row[1] === 'assistant' || row[1] === null) && typeof row[2] === 'string')
}

async function* frames(stream: AsyncIterable<Buffer>) {
  let pending = ''
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for await (const chunk of stream) {
    pending += decoder.decode(chunk, { stream: true })
    if (pending.length > 2 * limit) throw new Error('Oversized History reply')
    for (let end = pending.indexOf('\n'); end >= 0; end = pending.indexOf('\n')) {
      yield pending.slice(0, end)
      pending = pending.slice(end + 1)
    }
  }
}

/** One in-flight batch. Keep the original lines until the entire reply validates. */
export async function* projectHistory(input: AsyncIterable<string>, runtime: 'codex' | 'claude',
  binary = historyParser, timeoutMs = 3000): AsyncGenerator<string | Projection> {
  const child = spawn(binary, [runtime], { stdio: ['pipe', 'pipe', 'ignore'], env: {} })
  const stop = () => { child.kill('SIGKILL') }
  child.on('error', () => child.stdout.destroy())
  child.stdin.on('error', stop)
  const replies = frames(child.stdout)
  let id = 0, disabled = false
  let batch: string[] = [], bytes = 0
  async function flush(): Promise<(string | Projection)[]> {
    const lines = batch
    batch = []
    bytes = 0
    const timer = setTimeout(stop, timeoutMs)
    try {
      if (!id && (await replies.next()).value !== 'mew-history-v1') throw new Error('History protocol mismatch')
      child.stdin.write(JSON.stringify([++id, lines.length]) + '\n' + lines.join('\n') + '\n')
      const reply = JSON.parse((await replies.next()).value ?? '')
      if (!Array.isArray(reply) || reply[0] !== id || !Array.isArray(reply[1]) ||
        reply[1].length !== lines.length || !reply[1].every(valid)) throw new Error('Invalid History batch')
      return lines.map((line, i) => reply[1][i] ?? line)
    } catch {
      disabled = true
      stop()
      return lines
    } finally { clearTimeout(timer) }
  }
  try {
    for await (const line of input) {
      const size = Buffer.byteLength(line) + 1
      if (batch.length && (bytes + size > limit || batch.length === 256)) yield* await flush()
      if (disabled || size > limit) yield line
      else { batch.push(line); bytes += size }
    }
    if (batch.length) yield* await flush()
  } finally {
    stop()
    await replies.return(undefined)
  }
}
