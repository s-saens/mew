import { DICTATION_WS_PATH, type DictationErrorCode, type DictationMessage, type DictationRequest, type SpokenLanguage } from '../../shared/dictation.ts'

export type DictationFailure = DictationErrorCode | 'browser' | 'permission' | 'microphone' | 'connection'
export type DictationState = 'starting' | 'recording' | 'finishing' | { downloading: number }

export interface DictationEvents {
  onState(state: DictationState): void
  onText(text: string): void
  /** A more accurate reading of a passage that `onText` delivered before. */
  onRevise(before: string, after: string): void
  /** Input loudness from 0 (room silence) to 1 (loud speech), about 20 times a second. */
  onLevel(level: number): void
  /** Called exactly once, when the microphone and the connection are both released. */
  onEnd(result: { failure?: DictationFailure; installed?: boolean }): void
}

export interface Dictation {
  /** Stop recording and wait for the last words. */
  stop(): void
  cancel(): void
}

/** The last words and their correction normally take about a second. The server gives up on a correction after five. */
const SILENCE_TIMEOUT_MS = 10_000

export function soundLevel(pcm: ArrayBuffer): number {
  const samples = new Int16Array(pcm)
  let sum = 0
  for (const sample of samples) sum += sample * sample
  const decibels = 20 * Math.log10(Math.sqrt(sum / (samples.length || 1)) / 32768)
  return Math.max(0, Math.min(1, (decibels + 55) / 40))
}

function microphoneSource(stream: MediaStream): { context: AudioContext; source: MediaStreamAudioSourceNode } {
  const context = new AudioContext({ sampleRate: 16_000 })
  try { return { context, source: context.createMediaStreamSource(stream) } }
  catch {
    // Firefox cannot resample a microphone; the server accepts the device rate instead.
    void context.close()
    const native = new AudioContext()
    return { context: native, source: native.createMediaStreamSource(stream) }
  }
}

/** Call from a user gesture. Capture starts before the connection opens, so no first word is lost. */
export function startDictation(openSocket: (url: string) => WebSocket, spoken: SpokenLanguage, events: DictationEvents): Dictation {
  let stream: MediaStream | undefined, context: AudioContext | undefined, socket: WebSocket | undefined
  let ended = false, stopping = false, finishTimer: ReturnType<typeof setTimeout> | undefined
  const waiting: (string | ArrayBuffer)[] = []

  const releaseMicrophone = () => {
    stream?.getTracks().forEach(track => track.stop())
    if (context && context.state !== 'closed') void context.close()
    stream = context = undefined
  }
  const end = (result: { failure?: DictationFailure; installed?: boolean } = {}) => {
    if (ended) return
    ended = true
    clearTimeout(finishTimer)
    releaseMicrophone()
    socket?.close()
    events.onEnd(result)
  }
  const send = (data: string | ArrayBuffer) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(data)
    else waiting.push(data)
  }
  const request = (message: DictationRequest) => send(JSON.stringify(message))

  function connect() {
    socket = openSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${DICTATION_WS_PATH}`)
    socket.onopen = () => { for (const data of waiting.splice(0)) socket!.send(data) }
    socket.onmessage = event => {
      if (ended) return
      if (stopping) expectMore()
      const message = JSON.parse(event.data) as DictationMessage
      if (message.type === 'text') events.onText(message.text)
      else if (message.type === 'revise') events.onRevise(message.before, message.after)
      else if (message.type === 'download') { releaseMicrophone(); events.onState({ downloading: message.percent }) }
      else if (message.type === 'installed') end({ installed: true })
      else if (message.type === 'done') end()
      else if (message.type === 'error') end({ failure: message.code })
    }
    socket.onclose = () => end({ failure: 'connection' })
  }

  async function begin() {
    events.onState('starting')
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') { end({ failure: 'browser' }); return }
    try {
      const granted = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      if (ended) { granted.getTracks().forEach(track => track.stop()); return }
      stream = granted
      const microphone = microphoneSource(granted)
      context = microphone.context
      await context.audioWorklet.addModule(new URL('./dictation-capture.js?no-inline', import.meta.url))
      if (ended) return
      const capture = new AudioWorkletNode(context, 'dictation-capture', { numberOfOutputs: 0 })
      capture.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
        if (ended || stopping) return
        events.onLevel(soundLevel(data))
        send(data)
      }
      // Unplugging the device or revoking permission ends the track without an error.
      granted.getAudioTracks()[0]?.addEventListener('ended', stop)
      request({ type: 'start', sampleRate: context.sampleRate, ...spoken })
      connect()
      microphone.source.connect(capture)
      void context.resume()
      events.onState('recording')
    } catch (error) {
      end({ failure: (error as DOMException)?.name === 'NotAllowedError' ? 'permission' : 'microphone' })
    }
  }
  /** After Stop, the connection counts as lost when nothing arrives for a while. A busy server may need longer in total. */
  function expectMore() {
    clearTimeout(finishTimer)
    finishTimer = setTimeout(() => end({ failure: 'connection' }), SILENCE_TIMEOUT_MS)
  }
  function finish() {
    releaseMicrophone()
    request({ type: 'stop' })
    events.onState('finishing')
    expectMore()
  }
  function stop() {
    if (ended || stopping) return
    stopping = true
    // Before the microphone opens there is nothing to transcribe.
    if (!stream || !socket) end()
    else finish()
  }

  void begin()
  return { stop, cancel: () => end() }
}
