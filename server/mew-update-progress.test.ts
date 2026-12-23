import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { parseMewUpdateProgress } from './mewUpdate.ts'

test('parseMewUpdateProgress validates phases and clamps percent', () => {
  assert.deepEqual(parseMewUpdateProgress({ phase: 'downloading', percent: 42.6, downloadedBytes: 426, totalBytes: 1000 }), {
    phase: 'downloading',
    percent: 43,
    downloadedBytes: 426,
    totalBytes: 1000,
  })
  assert.deepEqual(parseMewUpdateProgress({ phase: 'building', percent: null }), {
    phase: 'building',
    percent: null,
  })
  assert.deepEqual(parseMewUpdateProgress({ phase: 'restarting', percent: 150 }), {
    phase: 'restarting',
    percent: 100,
  })
  assert.equal(parseMewUpdateProgress({ phase: 'unknown', percent: 50 }), null)
  assert.equal(parseMewUpdateProgress(null), null)
})

test('prepareRuntime reports download, verify, and extract progress events', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-progress-test-'))
  try {
    const payload = path.join(root, 'payload')
    await fs.mkdir(path.join(payload, 'server'), { recursive: true })
    await fs.mkdir(path.join(payload, 'dist'), { recursive: true })
    await fs.mkdir(path.join(payload, 'bin'), { recursive: true })
    await fs.writeFile(path.join(payload, 'mew-runtime.json'), JSON.stringify({
      version: '0.9.0',
      platform: 'linux',
      arch: 'x64',
      nodeMajor: 24,
      entrypoint: 'server/cli-host.js',
    }))
    await fs.writeFile(path.join(payload, 'server/cli-host.js'), '')
    await fs.writeFile(path.join(payload, 'dist/index.html'), '')
    await fs.writeFile(path.join(payload, 'bin/tmux'), '#!/bin/sh\n', { mode: 0o755 })

    const archivePath = path.join(root, 'mew-runtime-linux-x64.tar.gz')
    execFileSync('tar', ['-czf', archivePath, '-C', payload, 'mew-runtime.json', 'server', 'dist', 'bin'])
    const bytes = await fs.readFile(archivePath)
    const sha = createHash('sha256').update(bytes).digest('hex')

    const events: Array<{ phase: string; percent: number | null }> = []
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/SHA256SUMS')) {
        return new Response(`${sha}  mew-runtime-linux-x64.tar.gz\n`, { status: 200 })
      }
      if (url.endsWith('/mew-runtime-linux-x64.tar.gz')) {
        const midpoint = Math.max(1, Math.floor(bytes.length / 2))
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes.subarray(0, midpoint))
            controller.enqueue(bytes.subarray(midpoint))
            controller.close()
          },
        })
        return new Response(body, {
          status: 200,
          headers: { 'content-length': String(bytes.length) },
        })
      }
      return new Response('not found', { status: 404 })
    }

    const { prepareRuntime } = (await import(new URL('../apps/cli/src/runtime.mjs', import.meta.url).href)) as {
      prepareRuntime: (options: {
        cacheDir: string
        version: string
        target: { platform: string; arch: string; nodeMajor: number }
        fetchImpl: typeof fetch
        onProgress: (event: { phase: string; percent: number | null }) => void
        releaseBase: string
      }) => Promise<string>
    }
    await prepareRuntime({
      cacheDir: path.join(root, 'cache'),
      version: '0.9.0',
      target: { platform: 'linux', arch: 'x64', nodeMajor: 24 },
      fetchImpl,
      onProgress: (event: { phase: string; percent: number | null }) => events.push(event),
      releaseBase: 'https://example.test/releases',
    })

    assert.equal(events[0]?.phase, 'checking')
    assert.ok(events.some(e => e.phase === 'downloading' && e.percent === 100))
    assert.ok(events.some(e => e.phase === 'verifying'))
    assert.ok(events.some(e => e.phase === 'extracting'))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
