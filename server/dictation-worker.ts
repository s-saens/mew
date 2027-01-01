import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { tidyTranscript, type DictationCorrection, type DictationLanguage, type SpokenLanguage } from '../shared/dictation.ts'
import { correctedText, correctionLanguage, paddedSeconds, QWEN_TOKENS, worthCorrecting } from './dictation-corrector.ts'
import { Transcriber } from './dictation-transcriber.ts'

// Speech recognition runs in its own process: decoding blocks the event loop, and exiting is
// the only way to return the model's memory. `server/dictation.ts` starts and stops it.

export type DictationWorkerRequest =
  | { type: 'start'; id: number; sampleRate: number } & SpokenLanguage
  | { type: 'audio'; id: number; pcm: Uint8Array }
  | { type: 'stop' | 'cancel'; id: number }
export type DictationWorkerMessage =
  | { type: 'text'; id: number; text: string }
  | { type: 'revise'; id: number; before: string; after: string }
  | { type: 'done'; id: number }

/** After Stop, a correction that takes longer than this is dropped, and the typed text stays. */
const CORRECTION_WAIT_MS = 5000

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

interface Corrector {
  createStream(): Stream & { setOption(key: 'language', value: string): void }
  decodeAsync(stream: Stream): Promise<{ text: string; tokens: string[] }>
}

// `server/dictation-setup.ts` decides these. The second path is empty when correction is off.
const [model, correctionModel, provider, correction] = process.argv.slice(2) as [string, string, 'cpu' | 'cuda', DictationCorrection]
const precision = provider === 'cuda' ? '' : '.int8'
const { OnlineRecognizer, OfflineRecognizer } = createRequire(import.meta.url)('sherpa-onnx-node') as {
  OnlineRecognizer: new (config: object) => Recognizer
  OfflineRecognizer: { createAsync(config: object): Promise<Corrector> }
}
const recognizer = new OnlineRecognizer({
  featConfig: { sampleRate: 16_000, featureDim: 80 },
  modelConfig: {
    transducer: {
      encoder: path.join(model, `encoder${precision}.onnx`),
      decoder: path.join(model, `decoder${precision}.onnx`),
      joiner: path.join(model, `joiner${precision}.onnx`),
    },
    tokens: path.join(model, 'tokens.txt'),
    // More threads barely speed up one stream; two leave the machine to the agents.
    numThreads: Math.min(2, os.availableParallelism()),
    provider,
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

interface Session {
  transcriber: Transcriber
  sampleRate: number
  language: string | null
  sent: string
  /** How much of `sent` belongs to passages that have ended. */
  corrected: number
  /** Settles after the last correction of this recording. */
  corrections?: Promise<void>
}
const sessions = new Map<number, Session>()
const send = (message: DictationWorkerMessage) => process.send?.(message)

let corrector: Promise<Corrector | null> | null = null
/** The model may still be downloading, so a later recording looks again. */
function loadCorrector() {
  if (corrector || !correctionModel || !existsSync(correctionModel)) return
  corrector = OfflineRecognizer.createAsync({
    featConfig: { sampleRate: 16_000, featureDim: 80 },
    modelConfig: {
      ...correction === 'qwen3-asr' ? {
        qwen3Asr: {
          convFrontend: path.join(correctionModel, 'conv_frontend.onnx'),
          encoder: path.join(correctionModel, 'encoder.int8.onnx'),
          decoder: path.join(correctionModel, 'decoder.int8.onnx'),
          tokenizer: path.join(correctionModel, 'tokenizer'),
          maxTotalLen: 1024, maxNewTokens: QWEN_TOKENS,
        },
        tokens: '',
      } : {
        cohereTranscribe: {
          encoder: path.join(correctionModel, 'encoder.onnx'),
          decoder: path.join(correctionModel, 'decoder.onnx'),
          language: 'en', usePunct: 1, useItn: 1,
        },
        tokens: path.join(correctionModel, 'tokens.txt'),
      },
      numThreads: Math.min(2, os.availableParallelism()),
      // Both models are int8, which a GPU runs slower than a CPU.
      provider: 'cpu',
      debug: 0,
    },
  }).catch(error => { console.error('[mew:dictation] Correction model failed to load:', error); return null })
}

/** Passages of all speakers take turns, off the event loop, while live recognition goes on. */
let corrections: Promise<void> = Promise.resolve()

function correct(id: number, session: Session, transcript: string, final: boolean) {
  for (const { samples, end } of session.transcriber.utterances.splice(0)) {
    const from = session.corrected, seconds = samples.length / session.sampleRate
    session.corrected = Math.min(session.sent.length, tidyTranscript(transcript.slice(0, end), final).length)
    const before = session.sent.slice(from, session.corrected).trim(), { language } = session
    if (!corrector || !language || !worthCorrecting(correction, before, seconds)) continue
    session.corrections = corrections = corrections.then(async () => {
      const recognizer = await corrector
      if (!recognizer || sessions.get(id) !== session) return
      const stream = recognizer.createStream()
      stream.setOption('language', language)
      const length = paddedSeconds(correction, seconds), padded = new Float32Array(Math.round(length * session.sampleRate))
      padded.set(samples)
      stream.acceptWaveform({ samples: padded, sampleRate: session.sampleRate })
      const after = correctedText(correction, before, await recognizer.decodeAsync(stream), length)
      if (after && sessions.get(id) === session) send({ type: 'revise', id, before, after })
    }).catch(error => console.error('[mew:dictation] Correction failed:', error))
  }
}

function report(id: number, session: Session, transcript: string, final = false) {
  const text = tidyTranscript(transcript, final)
  if (text.length > session.sent.length) {
    send({ type: 'text', id, text: text.slice(session.sent.length) })
    session.sent = text
  }
  correct(id, session, transcript, final)
}

process.on('message', (message: DictationWorkerRequest) => {
  if (message.type === 'start') {
    loadCorrector()
    sessions.set(message.id, {
      transcriber: transcribe(message, message.sampleRate), sampleRate: message.sampleRate,
      language: correctionLanguage(correction, message.language), sent: '', corrected: 0,
    })
    return
  }
  const session = sessions.get(message.id)
  if (!session) return
  if (message.type === 'cancel') { sessions.delete(message.id); return }
  if (message.type === 'audio') {
    const view = new DataView(message.pcm.buffer, message.pcm.byteOffset, message.pcm.byteLength)
    const samples = Float32Array.from({ length: message.pcm.byteLength >> 1 }, (_, index) => view.getInt16(index * 2, true) / 32768)
    report(message.id, session, session.transcriber.hear(samples))
    return
  }
  report(message.id, session, session.transcriber.finish(), true)
  const late = new Promise<void>(resolve => { setTimeout(resolve, CORRECTION_WAIT_MS) })
  void Promise.race([session.corrections, late]).then(() => {
    if (sessions.delete(message.id)) send({ type: 'done', id: message.id })
  })
})
process.on('disconnect', () => process.exit(0))
