import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import { WebSocket } from 'ws'
import { DICTATION_WS_PATH, tidyTranscript, type DictationMessage } from '../shared/dictation.ts'
import { attachDictationWebSocket } from './dictation.ts'
import type { DictationModel } from './dictation-model.ts'
import { createDictationSetup } from './dictation-setup.ts'

test('tidying removes hesitation sounds and spacing noise but keeps real words', () => {
  assert.equal(tidyTranscript(' 음, 이 함수를  어 고쳐 주세요. '), '이 함수를 고쳐 주세요.')
  assert.equal(tidyTranscript('Um, open the uh settings.  Then, hmm, close it.'), 'open the settings. Then, close it.')
  assert.equal(tidyTranscript('make a U', true), 'make a U')
  assert.equal(tidyTranscript('在 另 一 种 情 况 下, 这 个 人 会 React'), '在另一种情况下, 这个人会 React')
  assert.equal(tidyTranscript('음악 어디 그 저 엄마 umbrella human'), '음악 어디 그 저 엄마 umbrella human')
})

test('tidying a growing transcript only ever appends', () => {
  const full = ' 그래 음, 음악을 어 틀어 줘.  어디 있지? 在 另 一 种 Um human error\uFFFD'
  let previous = ''
  for (let end = 0; end <= full.length; end++) {
    const text = tidyTranscript(full.slice(0, end))
    assert.ok(text.startsWith(previous) || previous.startsWith(text), `${previous} -> ${text}`)
    if (text.length > previous.length) previous = text
  }
  assert.equal(previous, tidyTranscript(full, true))
})

async function fixture(t: TestContext, { corrupt = false, authorize, correct = false }: { corrupt?: boolean; authorize?: () => boolean; correct?: boolean } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-dictation-'))
  const files = { 'tokens.txt': Buffer.from('tokens'), 'encoder.onnx': Buffer.alloc(200_000, 7) }
  let downloads = 0
  const origin = http.createServer((req, res) => {
    downloads++
    res.end(corrupt ? 'corrupt' : files[req.url!.slice(1) as keyof typeof files])
  }).listen(0, '127.0.0.1')
  await once(origin, 'listening')
  const model: DictationModel = {
    name: 'fixture', label: 'Live', url: `http://127.0.0.1:${(origin.address() as { port: number }).port}/`,
    files: Object.entries(files).map(([name, data]) => ({ name, size: data.length, sha256: createHash('sha256').update(data).digest('hex') })),
  }
  const server = http.createServer()
  const named = (name: string): DictationModel => ({ ...model, name, label: name })
  const setup = createDictationSetup({
    directory, file: path.join(directory, '..', `${path.basename(directory)}.json`), correction: correct ? 'cohere-nano' : 'off',
    models: {
      live: model, 'cohere-nano': named('correction'), 'qwen3-asr': named('qwen'),
      gpuRuntime: { ...named('runtime'), prepare: folder => fs.rename(path.join(folder, 'tokens.txt'), path.join(folder, 'prepared')) }, gpuLive: named('gpu-live'),
    },
    gpu: async () => ({ name: 'Fixture GPU', problem: null }),
  })
  attachDictationWebSocket(server, { setup, authorize, workerUrl: new URL('./fixtures/dictation-worker.mjs', import.meta.url) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = `ws://127.0.0.1:${(server.address() as { port: number }).port}${DICTATION_WS_PATH}`
  t.after(async () => {
    server.close(); origin.close()
    await fs.rm(directory, { recursive: true, force: true })
    await fs.rm(`${directory}.json`, { force: true })
  })
  const open = async () => {
    const ws = new WebSocket(address), frames: DictationMessage[] = []
    ws.on('message', raw => frames.push(JSON.parse(raw.toString())))
    const closed = once(ws, 'close')
    await once(ws, 'open')
    return { ws, frames, closed }
  }
  const install = async () => {
    const client = await open()
    client.ws.send(JSON.stringify({ type: 'start', sampleRate: 16_000, language: 'ko-KR' }))
    await client.closed
    return client.frames
  }
  return { directory, setup, address, open, install, downloads: () => downloads }
}

test('the first use downloads and verifies the model once, even for simultaneous clients', async t => {
  const { directory, install, downloads } = await fixture(t)
  const [first, second] = await Promise.all([install(), install()])
  for (const frames of [first, second]) {
    assert.deepEqual(frames[0], { type: 'download', percent: 0 })
    assert.deepEqual(frames.at(-1), { type: 'installed' })
  }
  assert.equal(downloads(), 2, 'one request per file')
  assert.deepEqual(await fs.readdir(directory), ['fixture'])
  assert.equal((await fs.stat(path.join(directory, 'fixture', 'encoder.onnx'))).size, 200_000)
})

test('a corrupt download is reported and leaves nothing behind', async t => {
  const { directory, install } = await fixture(t, { corrupt: true })
  t.mock.method(console, 'error', () => {})
  assert.deepEqual((await install()).at(-1), { type: 'error', code: 'download' })
  assert.deepEqual(await fs.readdir(directory), [])
})

test('streams stay separate, stop flushes the last text, and a dead process is replaced', async t => {
  const { open, install } = await fixture(t)
  await install()
  const one = await open(), two = await open()
  one.ws.send(JSON.stringify({ type: 'start', sampleRate: 16_000, language: 'ko-KR' }))
  two.ws.send(JSON.stringify({ type: 'start', sampleRate: 48_000, language: 'en-US', detect: true }))
  one.ws.send(Buffer.alloc(1600)); two.ws.send(Buffer.alloc(4800)); one.ws.send(Buffer.alloc(800))
  one.ws.send(JSON.stringify({ type: 'stop' })); two.ws.send(JSON.stringify({ type: 'stop' }))
  await Promise.all([one.closed, two.closed])
  const text = (frames: DictationMessage[]) => frames.flatMap(frame => frame.type === 'text' ? [frame.text] : []).join('')
  assert.equal(text(one.frames), '+1600+800 2400@16000 ko-KR')
  assert.equal(text(two.frames), '+4800 4800@48000 en-US?')
  assert.deepEqual(one.frames.at(-1), { type: 'done' })

  const crashed = await open()
  crashed.ws.send(JSON.stringify({ type: 'start', sampleRate: 16_000, language: 'ko-KR' })); crashed.ws.send(Buffer.alloc(2))
  await crashed.closed
  assert.deepEqual(crashed.frames, [{ type: 'error', code: 'failed' }])
  const next = await open()
  next.ws.send(JSON.stringify({ type: 'start', sampleRate: 16_000, language: 'ko-KR' })); next.ws.send(JSON.stringify({ type: 'stop' }))
  await next.closed
  assert.equal(text(next.frames), ' 0@16000 ko-KR')
})

test('the correction model arrives in the background, and its corrections reach the client', async t => {
  const { directory, open, install } = await fixture(t, { correct: true })
  await install()
  assert.deepEqual(await fs.readdir(directory), ['fixture'], 'the first use waits for the live model only')
  const client = await open()
  client.ws.send(JSON.stringify({ type: 'start', sampleRate: 16_000, language: 'ko-KR' })); client.ws.send(JSON.stringify({ type: 'stop' }))
  await client.closed
  assert.deepEqual(client.frames, [{ type: 'text', text: ' 0@16000 ko-KR' }, { type: 'revise', before: '0', after: 'correction' }, { type: 'done' }])
  while (!(await fs.readdir(directory)).includes('correction')) await new Promise(resolve => setTimeout(resolve, 10))
})

test('chosen models are downloaded and used, and a GPU that does not work gives way to the CPU', async t => {
  const { directory, setup, open, install } = await fixture(t, { correct: true })
  const dictate = async () => {
    const client = await open()
    client.ws.send(JSON.stringify({ type: 'start', sampleRate: 16_000, language: 'ko-KR' })); client.ws.send(JSON.stringify({ type: 'stop' }))
    await client.closed
    return client.frames.flatMap(frame => frame.type === 'revise' ? [frame.after] : [])
  }
  await install()
  assert.deepEqual(await dictate(), ['correction'])

  await setup.save({ correction: 'qwen3-asr', device: 'gpu' })
  assert.deepEqual(JSON.parse(await fs.readFile(`${directory}.json`, 'utf8')), { correction: 'qwen3-asr', device: 'gpu' })
  assert.equal(setup.plan().gpu, false, 'the CPU works until the GPU files are complete')
  let status = await setup.status()
  assert.deepEqual(status.downloads.map(({ label }) => label), ['Live', 'runtime', 'gpu-live', 'qwen'])
  while (status.downloads.some(({ state }) => state !== 'installed')) { await new Promise(resolve => setTimeout(resolve, 10)); status = await setup.status() }
  assert.equal(status.gpu.bytes, 0)
  assert.deepEqual(await fs.readdir(path.join(directory, 'runtime')), ['encoder.onnx', 'prepared'])

  const { args, env } = setup.plan()
  assert.deepEqual(args, [path.join(directory, 'gpu-live'), path.join(directory, 'qwen'), 'cuda', 'qwen3-asr'])
  assert.equal(env.LD_PRELOAD, path.join(directory, 'runtime', 'libonnxruntime.so'))
  t.mock.method(process.stderr, 'write', () => true)
  assert.deepEqual(await dictate(), ['qwen'], 'the next recording uses the new choice')
  while (!(await setup.status()).gpu.failed) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(setup.plan().args[2], 'cpu')

  await setup.save({ correction: 'off', device: 'gpu' })
  assert.equal(setup.plan().gpu, true, 'saving again retries the GPU')
  assert.deepEqual(await dictate(), [])
})

test('a fourth speaker is refused and invalid requests are closed', async t => {
  const { open, install } = await fixture(t)
  await install()
  const speakers = await Promise.all(Array.from({ length: 3 }, open))
  for (const speaker of speakers) {
    speaker.ws.send(JSON.stringify({ type: 'start', sampleRate: 16_000, language: 'ko-KR' })); speaker.ws.send(Buffer.alloc(10))
    await once(speaker.ws, 'message')
  }
  const fourth = await open()
  fourth.ws.send(JSON.stringify({ type: 'start', sampleRate: 16_000, language: 'ko-KR' }))
  await fourth.closed
  assert.deepEqual(fourth.frames, [{ type: 'error', code: 'busy' }])
  for (const message of ['nonsense', '{"type":"start","sampleRate":1,"language":"ko-KR"}', '{"type":"start","sampleRate":16000}', '{"type":"start","sampleRate":16000,"language":"xx"}', '{"type":"stop"}']) {
    const client = await open()
    client.ws.send(message)
    assert.equal((await client.closed)[0], 1008, message)
  }
  for (const speaker of speakers) speaker.ws.close()
})

test('unauthorized sockets are rejected before the upgrade', async t => {
  const { address } = await fixture(t, { authorize: () => false })
  const [error] = await once(new WebSocket(address), 'error')
  assert.match(error.message, /401/)
})
