import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { tidyTranscript, type DictationLanguage } from '../shared/dictation.ts'

// Speech recognition runs in its own process: decoding blocks the event loop, and exiting is
// the only way to return the model's memory. `server/dictation.ts` starts and stops it.

export type DictationWorkerRequest =
  | { type: 'start'; id: number; sampleRate: number; language: DictationLanguage }
  | { type: 'audio'; id: number; pcm: Uint8Array }
  | { type: 'stop' | 'cancel'; id: number }
export type DictationWorkerMessage = { type: 'text'; id: number; text: string } | { type: 'done'; id: number }

interface Stream {
  acceptWaveform(input: { samples: Float32Array; sampleRate: number }): void
  inputFinished(): void
  setOption(key: 'language', value: DictationLanguage): void
}
interface Recognizer {
  createStream(): Stream
  isReady(stream: Stream): boolean
  decode(stream: Stream): void
  getResult(stream: Stream): { text: string }
}

const model = process.argv[2]
const { OnlineRecognizer } = createRequire(import.meta.url)('sherpa-onnx-node') as { OnlineRecognizer: new (config: object) => Recognizer }
const recognizer = new OnlineRecognizer({
  featConfig: { sampleRate: 16_000, featureDim: 80 },
  modelConfig: {
    transducer: {
      encoder: path.join(model, 'encoder.int8.onnx'),
      decoder: path.join(model, 'decoder.int8.onnx'),
      joiner: path.join(model, 'joiner.int8.onnx'),
    },
    tokens: path.join(model, 'tokens.txt'),
    // More threads barely speed up one stream; two leave the machine to the agents.
    numThreads: Math.min(2, os.availableParallelism()),
    provider: 'cpu',
    debug: 0,
  },
})

const sessions = new Map<number, { stream: Stream; sampleRate: number; sent: string }>()
const send = (message: DictationWorkerMessage) => process.send?.(message)

function decode(id: number, final = false) {
  const session = sessions.get(id)!
  while (recognizer.isReady(session.stream)) recognizer.decode(session.stream)
  const text = tidyTranscript(recognizer.getResult(session.stream).text, final)
  if (text.length <= session.sent.length) return
  send({ type: 'text', id, text: text.slice(session.sent.length) })
  session.sent = text
}

process.on('message', (message: DictationWorkerRequest) => {
  if (message.type === 'start') {
    const stream = recognizer.createStream()
    stream.setOption('language', message.language)
    sessions.set(message.id, { stream, sampleRate: message.sampleRate, sent: '' })
    return
  }
  const session = sessions.get(message.id)
  if (!session) return
  if (message.type === 'cancel') { sessions.delete(message.id); return }
  if (message.type === 'audio') {
    const view = new DataView(message.pcm.buffer, message.pcm.byteOffset, message.pcm.byteLength)
    const samples = Float32Array.from({ length: message.pcm.byteLength >> 1 }, (_, index) => view.getInt16(index * 2, true) / 32768)
    session.stream.acceptWaveform({ samples, sampleRate: session.sampleRate })
    decode(message.id)
    return
  }
  // The model looks ahead, so silence is what pushes the last words out.
  session.stream.acceptWaveform({ samples: new Float32Array(session.sampleRate), sampleRate: session.sampleRate })
  session.stream.inputFinished()
  decode(message.id, true)
  sessions.delete(message.id)
  send({ type: 'done', id: message.id })
})
process.on('disconnect', () => process.exit(0))
