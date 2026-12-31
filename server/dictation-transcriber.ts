import type { DictationLanguage, SpokenLanguage } from '../shared/dictation.ts'

// The model has three weaknesses that this file works around. A stream may go deaf after a pause and
// miss whole sentences. When it detects the language by itself, it takes some faint speech for a random
// language, and it hardly hears any other language than the first. So a stream fixed to the preferred
// language does the work. At the start and after every pause a new stream joins, open to any language
// if the user wants detection, and takes over if it clearly understands more.

/** What one stream has recognized. Times are seconds since it opened; scores are log probabilities. */
export interface RecognizedWords { tokens: string[]; times: number[]; scores: number[] }
export interface SpeechStream {
  hear(samples: Float32Array): void
  words(): RecognizedWords
}
interface Listener { stream: SpeechStream; startedAt: number; used: number }

/** When no words come for this long, the utterance has ended or its language has changed. */
const PAUSE_SECONDS = 1
/** From the time of a recognized word to its end, roughly. */
const WORD_SECONDS = 0.3
/** A stream that starts in the middle of speech may never hear a word unless silence comes first. */
const ONSET_SECONDS = 0.5
/** During a longer pause, detection starts over this often. */
const RENEW_SECONDS = 4
/** Covers the pause and the model's delay. */
const REMEMBERED_SECONDS = 3
/** The model looks ahead, so silence is what pushes the last words out. */
const TAIL_SECONDS = 1

/** Expected number of correct tokens to collect before comparing two languages. */
const ENOUGH_EVIDENCE = 4
/** On recorded speech the right language usually had over 0.8 of the best evidence, a wrong one under 0.75. */
const FAIR_SHARE = 0.75

/** Letters that only one offered language uses. In the others, two streams must agree on the words. */
const OWN_LETTERS: Record<string, RegExp> = {
  ko: /\p{Script=Hangul}/u,
  ja: /[\p{Script=Hiragana}\p{Script=Katakana}]/u,
  ar: /\p{Script=Arabic}/u,
  hi: /\p{Script=Devanagari}/u,
}

const silence = (seconds: number, sampleRate: number) => new Float32Array(Math.round(seconds * sampleRate))

/** The latest audio, for streams that start late. Times are seconds since the recording began. */
class RecentAudio {
  private chunks: Float32Array[] = []
  private length = 0
  private heard = 0
  private readonly sampleRate: number
  constructor(sampleRate: number) { this.sampleRate = sampleRate }

  get end() { return this.heard / this.sampleRate }

  add(samples: Float32Array) {
    this.chunks.push(samples)
    this.length += samples.length
    this.heard += samples.length
    while (this.length - this.chunks[0].length >= REMEMBERED_SECONDS * this.sampleRate) this.length -= this.chunks.shift()!.length
  }

  since(time: number) {
    const oldest = this.heard - this.length
    const skip = Math.min(this.length, Math.max(0, Math.round(time * this.sampleRate) - oldest))
    const samples = new Float32Array(this.length)
    let offset = 0
    for (const chunk of this.chunks) { samples.set(chunk, offset); offset += chunk.length }
    return { samples: samples.subarray(skip), startedAt: (oldest + skip) / this.sampleRate }
  }
}

/** Transcribes one recording. The transcript only grows. */
export class Transcriber {
  private transcript = ''
  /** When the last typed word was spoken. */
  private lastWord = 0
  /** Fixed to the preferred language. Closed while another stream is typed. */
  private home: Listener | null
  /** The stream that took over before this pause. The same language may go on. */
  private rival: Listener | null = null
  /** The new stream, until it is clear which one understands the speech. */
  private fresh: Listener | null
  private readonly recent: RecentAudio
  private readonly preferred: DictationLanguage
  private readonly expected: DictationLanguage | 'auto'
  private readonly sampleRate: number
  private readonly openStream: (language: DictationLanguage | 'auto') => SpeechStream

  constructor({ language, detect }: SpokenLanguage, sampleRate: number, openStream: (language: DictationLanguage | 'auto') => SpeechStream) {
    this.preferred = language
    this.expected = detect ? 'auto' : language
    this.sampleRate = sampleRate
    this.openStream = openStream
    this.recent = new RecentAudio(sampleRate)
    this.home = this.listen(language)
    this.fresh = this.listen(this.expected)
  }

  hear(samples: Float32Array): string {
    this.accept(samples)
    if (!this.fresh) this.type((this.rival ?? this.home)!)
    if (!this.fresh && this.recent.end - this.lastWord > PAUSE_SECONDS) this.compareAgain()
    if (this.fresh) this.choose()
    return this.transcript
  }

  finish(): string {
    const end = this.recent.end
    this.accept(silence(TAIL_SECONDS, this.sampleRate))
    if (!this.fresh) this.type((this.rival ?? this.home)!)
    // The last words may be in another language than the ones before them.
    if (!this.fresh && end - this.lastWord > 2 * WORD_SECONDS) this.compareAgain()
    if (this.fresh) this.choose(true)
    return this.transcript
  }

  private accept(samples: Float32Array) {
    this.recent.add(samples)
    for (const listener of [this.home, this.rival, this.fresh]) listener?.stream.hear(samples)
  }

  private listen(language: DictationLanguage | 'auto', from = 0): Listener {
    const stream = this.openStream(language)
    if (!from) return { stream, startedAt: 0, used: 0 }
    const { samples, startedAt } = this.recent.since(from)
    stream.hear(silence(ONSET_SECONDS, this.sampleRate))
    stream.hear(samples)
    return { stream, startedAt: startedAt - ONSET_SECONDS, used: 0 }
  }

  private compareAgain(after = this.lastWord) {
    this.fresh = this.listen(this.expected, after + WORD_SECONDS)
    this.home ??= this.listen(this.preferred, after + WORD_SECONDS)
  }

  private unused(listener: Listener | null): RecognizedWords {
    if (!listener) return { tokens: [], times: [], scores: [] }
    const { tokens, times, scores } = listener.stream.words(), { used, startedAt } = listener
    return { tokens: tokens.slice(used), times: times.slice(used).map(time => time + startedAt), scores: scores.slice(used) }
  }

  /** Decide which stream says what follows the pause, once one of them has heard enough. */
  private choose(ended = false) {
    const heard = [this.home, this.rival, this.fresh].map(listener => ({ listener, ...this.unused(listener) }))
    const last = Math.max(0, ...heard.map(({ times }) => times.at(-1) ?? 0))
    if (!last) {
      // A stream that opened in the middle of speech may be deaf, and after a long pause the other
      // language is no more likely than any.
      if (this.recent.end - this.fresh!.startedAt > RENEW_SECONDS) {
        this.fresh = this.listen(this.expected, this.recent.end - PAUSE_SECONDS)
        this.rival = null
      }
      return
    }
    const [home, rival, fresh] = heard
    const evidence = heard.map(({ scores }) => scores.reduce((sum, score) => sum + Math.exp(score), 0))
    const best = Math.max(...evidence)
    let winner = home
    if (rival.tokens.length || !this.agree(home.tokens, fresh.tokens)) {
      if (best < ENOUGH_EVIDENCE && !ended && this.recent.end - last <= PAUSE_SECONDS) return
      winner = heard[evidence.findIndex(value => value > 0 && value >= best * FAIR_SHARE)]
      if (winner === fresh && best < fresh.tokens.length / 2) {
        // Noise is taken for a stray syllable that even the model does not believe.
        for (const { listener, tokens } of heard) if (listener) listener.used += tokens.length
        this.compareAgain(last)
        return
      }
    }
    // The preferred stream goes on after its own pause; any other change starts a new word.
    if (winner !== rival && (winner !== home || this.rival)) this.transcript += ' '
    this.rival = winner === home ? null : winner.listener
    if (this.rival) this.home = null
    this.fresh = null
    this.type(winner.listener!)
  }

  /** The preferred language is certain, so its words can be typed without collecting evidence. */
  private agree(home: string[], fresh: string[]) {
    if (this.expected !== 'auto') return home.length > 0
    const letters = OWN_LETTERS[this.preferred.slice(0, 2)], word = fresh.find(token => /\p{L}/u.test(token))
    if (letters) return home.length > 0 && !!word && letters.test(word)
    return home.length > 1 && home.slice(0, 2).join('').toLowerCase() === fresh.slice(0, 2).join('').toLowerCase()
  }

  private type(listener: Listener) {
    const { tokens, times } = this.unused(listener)
    if (!tokens.length) return
    this.transcript += tokens.join('')
    this.lastWord = times.at(-1)!
    listener.used += tokens.length
  }
}
