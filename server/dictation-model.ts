import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'

export interface DictationModel {
  name: string
  url: string
  files: { name: string; size: number; sha256: string }[]
}

/**
 * NVIDIA Nemotron 3.5 ASR Streaming 0.6B (OpenMDW-1.1), exported to int8 ONNX by the sherpa-onnx
 * maintainer. The revision and hashes match the official sherpa-onnx release archive (ADR 0304).
 */
export const DICTATION_MODEL: DictationModel = {
  name: 'nemotron-3.5-asr-streaming-0.6b-320ms-int8',
  url: 'https://huggingface.co/csukuangfj2/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-320ms-int8-2026-06-11/resolve/424ce58898995b713f84341f2e1492f9207a26aa/',
  files: [
    { name: 'tokens.txt', size: 131_440, sha256: '729cc103155bafa785f9cd45746cd41cabe97eab7182fc04d594129587958f8a' },
    { name: 'joiner.int8.onnx', size: 9_504_438, sha256: '4101c7c679a0bc30483794b27a059e34e79232aa2068d78d51231a22c8b0d7ce' },
    { name: 'decoder.int8.onnx', size: 14_978_075, sha256: '19f9c98fc6d0a2c33a65a43b36fdb2e914c26c0aa9764be3aebc502a1e982fb0' },
    { name: 'encoder.int8.onnx', size: 657_601_518, sha256: 'f79c3fcc149f268b54b7d5754bdc2ba5c47c16b1fc70d15728a56f6efbf60ca5' },
  ],
}

export const dictationModelInstalled = (directory: string, model = DICTATION_MODEL) => existsSync(path.join(directory, model.name))

/** The final folder appears only after every file matches its hash. */
export async function downloadDictationModel(directory: string, onPercent: (percent: number) => void, model = DICTATION_MODEL): Promise<void> {
  const target = path.join(directory, model.name), partial = `${target}.partial`
  const total = model.files.reduce((sum, file) => sum + file.size, 0)
  let received = 0
  // ponytail: an interrupted download starts over; add Range requests if that becomes a complaint.
  await fs.rm(partial, { recursive: true, force: true })
  await fs.mkdir(partial, { recursive: true, mode: 0o700 })
  try {
    for (const file of model.files) {
      const response = await fetch(new URL(file.name, model.url))
      if (!response.ok || !response.body) throw new Error(`${file.name}: HTTP ${response.status}`)
      const hash = createHash('sha256')
      await pipeline(response.body, async function* (source: AsyncIterable<Uint8Array>) {
        for await (const chunk of source) {
          hash.update(chunk)
          received += chunk.length
          onPercent(Math.min(99, Math.floor(received / total * 100)))
          yield chunk
        }
      }, createWriteStream(path.join(partial, file.name)))
      if (hash.digest('hex') !== file.sha256) throw new Error(`${file.name}: checksum mismatch`)
    }
    await fs.rename(partial, target)
  } catch (error) {
    await fs.rm(partial, { recursive: true, force: true })
    throw error
  }
}
