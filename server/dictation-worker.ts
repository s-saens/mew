import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { tidyTranscript, type DictationLanguage, type SpokenLanguage } from '../shared/dictation.ts'
import { Transcriber } from './dictation-transcriber.ts'

// Speech recognition runs in its own process: decoding blocks the event loop, and exiting is
// the only way to return the model's memory. `server/dictation.ts` starts and stops it.

export type DictationWorkerRequest =
  | { type: 'start'; id: number; sampleRate: number } & SpokenLanguage
  | { type: 'audio'; id: number; pcm: Uint8Array }
  | { type: 'stop' | 'cancel'; id: number }
export type DictationWorkerMessage = { type: 'text'; id: number; text: string } | { type: 'done'; id: number }

interface Stream {
  acceptWaveform(input: { samples: Float32Array; sampleRate: number }): void
  setOption(key: 'language', value: DictationLanguage | 'auto'): void
}
interface Recognizer {
  createStream(): Stream
  isReady(stream: Stream): boolean
  decode(stream: Stream): void
  getResult(stream: Stream): { tokens: string[]; timestamps: number[]; ys_probs: number[] }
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

const transcribe = (spoken: SpokenLanguage, sampleRate: number) => new Transcriber(spoken, sampleRate, language => {
  const stream = recognizer.createStream()
  stream.setOption('language', language)
  return {
    hear: samples => stream.acceptWaveform({ samples, sampleRate }),
    words() {
      while (recognizer.isReady(stream)) recognizer.decode(stream)
      const { tokens, timestamps, ys_probs } = recognizer.getResult(stream)
      return { tokens, times: timestamps, scores: ys_probs }
    },
  }
})

const sessions = new Map<number, { transcriber: Transcriber; sent: string }>()
const send = (message: DictationWorkerMessage) => process.send?.(message)

function report(id: number, transcript: string, final = false) {
  const session = sessions.get(id)!
  const text = tidyTranscript(transcript, final)
  if (text.length <= session.sent.length) return
  send({ type: 'text', id, text: text.slice(session.sent.length) })
  session.sent = text
}

process.on('message', (message: DictationWorkerRequest) => {
  if (message.type === 'start') {
    sessions.set(message.id, { transcriber: transcribe(message, message.sampleRate), sent: '' })
    return
  }
  const session = sessions.get(message.id)
  if (!session) return
  if (message.type === 'cancel') { sessions.delete(message.id); return }
  if (message.type === 'audio') {
    const view = new DataView(message.pcm.buffer, message.pcm.byteOffset, message.pcm.byteLength)
    const samples = Float32Array.from({ length: message.pcm.byteLength >> 1 }, (_, index) => view.getInt16(index * 2, true) / 32768)
    report(message.id, session.transcriber.hear(samples))
    return
  }
  report(message.id, session.transcriber.finish(), true)
  sessions.delete(message.id)
  send({ type: 'done', id: message.id })
})
process.on('disconnect', () => process.exit(0))
