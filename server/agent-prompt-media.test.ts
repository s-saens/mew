import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ClientSideConnection, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import { spawn } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import { buildAgentPromptContentBlocks } from './agent-prompt-media.ts'
import { AGENT_ATTACHMENT_PROJECT } from '../shared/agent-attachment.ts'

test('buildAgentPromptContentBlocks selects image, audio, and resource_link blocks from ACP promptCapabilities', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-prompt-media-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const tempAssets = path.join(root, '.mew', 'temp', 'assets')
  fs.mkdirSync(tempAssets, { recursive: true })

  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const mp3Bytes = Buffer.from('ID3-audio-sample')
  const mp4Bytes = Buffer.from('ftypmp42-video-sample')
  const pdfBytes = Buffer.from('%PDF-1.7\n')
  const photoPath = path.join(tempAssets, 'shot.png')
  const voicePath = path.join(tempAssets, 'voice.mp3')
  const clipPath = path.join(tempAssets, 'clip.mp4')
  const docPath = path.join(tempAssets, 'spec.pdf')
  const secretPath = path.join(root, 'secret.txt')
  fs.writeFileSync(photoPath, pngBytes)
  fs.writeFileSync(voicePath, mp3Bytes)
  fs.writeFileSync(clipPath, mp4Bytes)
  fs.writeFileSync(docPath, pdfBytes)
  fs.writeFileSync(secretPath, 'do-not-read')

  const attachments = [
    { project: '.workspace', path: '.mew/temp/assets/shot.png', mimeType: 'image/png' },
    { project: '.workspace', path: '.mew/temp/assets/voice.mp3', mimeType: 'audio/mpeg' },
    { project: '.workspace', path: '.mew/temp/assets/clip.mp4', mimeType: 'video/mp4' },
    { project: '.workspace', path: '.mew/temp/assets/spec.pdf', mimeType: 'application/pdf' },
  ]
  const promptText = [
    'check these',
    '[[.workspace:.mew/temp/assets/shot.png]]',
    '[[.workspace:.mew/temp/assets/voice.mp3]]',
    '[[.workspace:.mew/temp/assets/clip.mp4]]',
    '[[.workspace:.mew/temp/assets/spec.pdf]]',
  ].join('\n')

  // Runtime supporting both image + audio (e.g. Antigravity ACP)
  const fullBlocks = await buildAgentPromptContentBlocks({
    promptText,
    attachments,
    promptCapabilities: { image: true, audio: true, embeddedContext: true },
    workspaceRoot: root,
    account: null,
  })
  assert.equal(fullBlocks.length, 5, 'each attachment emits exactly one block with no duplicate resource_link')
  assert.deepEqual(fullBlocks[0], { type: 'text', text: promptText })
  assert.deepEqual(fullBlocks[1], { type: 'image', data: pngBytes.toString('base64'), mimeType: 'image/png' })
  assert.deepEqual(fullBlocks[2], { type: 'audio', data: mp3Bytes.toString('base64'), mimeType: 'audio/mpeg' })
  assert.deepEqual(fullBlocks[3], {
    type: 'resource_link',
    uri: pathToFileURL(fs.realpathSync(clipPath)).href,
    name: 'clip.mp4',
    mimeType: 'video/mp4',
  })
  assert.deepEqual(fullBlocks[4], {
    type: 'resource_link',
    uri: pathToFileURL(fs.realpathSync(docPath)).href,
    name: 'spec.pdf',
    mimeType: 'application/pdf',
  })

  // Runtime supporting image only (e.g. Claude, Codex, Hermes, Kimi)
  const imageOnlyBlocks = await buildAgentPromptContentBlocks({
    promptText,
    attachments,
    promptCapabilities: { image: true, audio: false },
    workspaceRoot: root,
    account: null,
  })
  assert.equal(imageOnlyBlocks.length, 5)
  assert.equal(imageOnlyBlocks[1].type, 'image')
  assert.deepEqual(imageOnlyBlocks[2], {
    type: 'resource_link',
    uri: pathToFileURL(fs.realpathSync(voicePath)).href,
    name: 'voice.mp3',
    mimeType: 'audio/mpeg',
  }, 'audio degrades to resource_link when runtime does not advertise audio capability')
  assert.equal(imageOnlyBlocks[3].type, 'resource_link')
  assert.equal(imageOnlyBlocks[4].type, 'resource_link')

  // Runtime supporting neither inline image nor audio
  const textOnlyBlocks = await buildAgentPromptContentBlocks({
    promptText,
    images: [{ data: 'aW5saW5l', mimeType: 'image/png' }],
    imageRefs: [{ path: '.mew/temp/assets/shot.png', mimeType: 'image/png' }],
    attachments,
    promptCapabilities: {},
    workspaceRoot: root,
    account: null,
  })
  assert.equal(textOnlyBlocks.filter(block => block.type === 'image' || block.type === 'audio').length, 0)
  assert.equal(textOnlyBlocks.filter(block => block.type === 'resource_link').length, 4)

  // Prompt containing only upload tokens (e.g. saved prompt / reload) still loads disk media
  const tokenOnlyBlocks = await buildAgentPromptContentBlocks({
    promptText: 'listen [[.workspace:.mew/temp/assets/voice.mp3]] and look [[.workspace:.mew/temp/assets/shot.png]]',
    promptCapabilities: { image: true, audio: true },
    workspaceRoot: root,
    account: null,
  })
  assert.equal(tokenOnlyBlocks.length, 3)
  assert.equal(tokenOnlyBlocks[1].type, 'audio')
  assert.equal(tokenOnlyBlocks[2].type, 'image')

  // Rejects path traversal and non-upload files cleanly without throwing
  const unsafeBlocks = await buildAgentPromptContentBlocks({
    promptText: 'unsafe',
    attachments: [
      { project: '.workspace', path: '.mew/temp/assets/../../../secret.txt', mimeType: 'text/plain' },
      { project: '.workspace', path: 'secret.txt', mimeType: 'text/plain' },
      { project: '.workspace', path: '.mew/temp/assets/missing.png', mimeType: 'image/png' },
    ],
    promptCapabilities: { image: true, audio: true },
    workspaceRoot: root,
    account: null,
  })
  assert.deepEqual(unsafeBlocks, [{ type: 'text', text: 'unsafe' }])

  // Standalone inline images without attachments still pass when image capability is enabled
  const standalone = await buildAgentPromptContentBlocks({
    promptText: 'standalone',
    images: [{ data: 'aGVsbG8=', mimeType: 'image/png' }],
    promptCapabilities: { image: true },
    workspaceRoot: root,
    account: null,
  })
  assert.deepEqual(standalone, [
    { type: 'text', text: 'standalone' },
    { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' },
  ])
})

test('buildAgentPromptContentBlocks resolves device-local mew-attachment files regardless of workspaceRoot', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-prompt-device-'))
  const dataDir = path.join(root, 'mew-data')
  const otherWorkspace = path.join(root, 'mew-link')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(otherWorkspace, { recursive: true })
  const prevDataDir = process.env.MEW_DATA_DIR
  process.env.MEW_DATA_DIR = dataDir
  t.after(() => {
    if (prevDataDir === undefined) delete process.env.MEW_DATA_DIR
    else process.env.MEW_DATA_DIR = prevDataDir
    fs.rmSync(root, { recursive: true, force: true })
  })

  const { saveAgentAttachment } = await import(`./agent-attachments.ts?t=${Date.now()}`)
  const temp = path.join(root, 'photo.tmp')
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x77])
  fs.writeFileSync(temp, pngBytes)
  const saved = saveAgentAttachment(temp, 'photo.png', 'image/png')
  assert.equal(saved.project, AGENT_ATTACHMENT_PROJECT)

  const blocks = await buildAgentPromptContentBlocks({
    promptText: `look [[${saved.project}:${saved.path}]]`,
    promptCapabilities: { image: true },
    workspaceRoot: otherWorkspace,
    account: null,
  })
  assert.deepEqual(blocks, [
    { type: 'text', text: `look [[${saved.project}:${saved.path}]]` },
    { type: 'image', data: pngBytes.toString('base64'), mimeType: 'image/png' },
  ])
})

test('primeAdapter advertises image promptCapabilities and forwards ACP image blocks to Prime RPC', { timeout: 15_000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-prime-images-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const rpcLog = path.join(dir, 'rpc.jsonl')
  const fakePrime = path.join(dir, 'fake-prime.mjs')
  fs.writeFileSync(fakePrime, `#!${process.execPath}
import fs from 'node:fs'
import readline from 'node:readline'
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
rl.on('line', (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  fs.appendFileSync(${JSON.stringify(rpcLog)}, JSON.stringify(msg) + '\\n')
  if (msg.type === 'get_state') {
    send({ type: 'response', id: msg.id, success: true, data: { sessionId: 'prime-1', model: { provider: 'p', id: 'm1' }, thinkingLevel: 'medium' } })
  } else if (msg.type === 'get_available_models') {
    send({ type: 'response', id: msg.id, success: true, data: { models: [{ provider: 'p', id: 'm1', name: 'M1' }] } })
  } else if (msg.type === 'prompt') {
    send({ type: 'response', id: msg.id, success: true, data: {} })
    send({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'ok' } })
    send({ type: 'turn_end' })
  }
})
`, { mode: 0o755 })

  const adapterPath = fileURLToPath(new URL('./primeAdapter.ts', import.meta.url))
  const child = spawn(process.execPath, [adapterPath], {
    cwd: dir,
    env: { ...process.env, MEW_PRIME_AGENT_EXECUTABLE: fakePrime },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  t.after(() => { try { child.kill('SIGKILL') } catch {} })

  const conn = new ClientSideConnection(
    () => ({
      sessionUpdate: async () => {},
      requestPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
    }),
    ndJsonStream(Writable.toWeb(child.stdin!), Readable.toWeb(child.stdout!)),
  )

  const init = await conn.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
  assert.equal(init.agentCapabilities?.promptCapabilities?.image, true)
  const session = await conn.newSession({ cwd: dir, mcpServers: [] })
  const res = await conn.prompt({
    sessionId: session.sessionId,
    prompt: [
      { type: 'text', text: 'describe this' },
      { type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png' },
      { type: 'resource_link', uri: 'file:///tmp/demo.mp4', name: 'demo.mp4', mimeType: 'video/mp4' },
    ],
  })
  assert.equal(res.stopReason, 'end_turn')

  const rpcCalls = fs.readFileSync(rpcLog, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const promptCall = rpcCalls.find(call => call.type === 'prompt')
  assert.ok(promptCall)
  assert.equal(promptCall.message, 'describe this')
  assert.deepEqual(promptCall.images, [{ type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png' }])
})
