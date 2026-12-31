import assert from 'node:assert/strict'
import test from 'node:test'
import type { SpokenLanguage } from '../shared/dictation.ts'
import { Transcriber } from './dictation-transcriber.ts'

/** What a stream of each language makes of one spoken word: its token and how sure the model is. */
type Word = { detectedAs: string; heard: Record<string, [token: string, probability: number]> }

const RATE = 10

/**
 * Speech where every sample names the word spoken at that moment, and streams that behave like the
 * model: automatic detection keeps the language of the first word it hears.
 */
function record(speech: Record<number, Word>, spoken: SpokenLanguage = { language: 'ko-KR', detect: true }) {
  const words = Object.values(speech), at = Object.keys(speech).map(second => Math.round(Number(second) * RATE))
  const opened: string[] = []
  const transcriber = new Transcriber(spoken, RATE, requested => {
    opened.push(requested)
    let language = requested === 'auto' ? '' : requested.slice(0, 2), position = 0
    const result = { tokens: [] as string[], times: [] as number[], scores: [] as number[] }
    return {
      words: () => result,
      hear: samples => samples.forEach(sample => {
        const time = position++ / RATE
        if (!sample) return
        const word = words[sample - 1]
        const [token, probability] = word.heard[language ||= word.detectedAs] ?? []
        if (!token || !probability) return
        result.tokens.push(token); result.times.push(time); result.scores.push(Math.log(probability))
      }),
    }
  })
  let clock = 0, text = ''
  return {
    opened,
    /** Record until this second and return everything typed so far. */
    until(second: number) {
      for (; clock < Math.round(second * RATE); clock++) {
        const next = transcriber.hear(Float32Array.of(at.indexOf(clock) + 1))
        assert.ok(next.startsWith(text), `${text} -> ${next}`)
        text = next
      }
      return text.replace(/\s+/g, ' ').trim()
    },
    stop() {
      const next = transcriber.finish()
      assert.ok(next.startsWith(text), `${text} -> ${next}`)
      return next.replace(/\s+/g, ' ').trim()
    },
  }
}
const korean = (token: string): Word => ({ detectedAs: 'ko', heard: { ko: [token, 0.9], en: [' uh', 0.1] } })
const english = (token: string): Word => ({ detectedAs: 'en', heard: { en: [token, 0.95] } })

test('the preferred language is typed at once and through pauses, with English words inside it', () => {
  const recording = record({ 1: korean(' 이'), 1.4: { detectedAs: 'en', heard: { ko: [' React', 0.6] } }, 1.8: korean('를'), 5: korean(' 고쳐') })
  assert.equal(recording.until(1.1), '이')
  assert.equal(recording.until(1.5), '이 React')
  assert.equal(recording.until(5.1), '이 React를 고쳐')
  assert.equal(recording.stop(), '이 React를 고쳐')
  assert.deepEqual(recording.opened, ['ko-KR', 'auto', 'auto'], 'one stream types everything; detection runs again after the pause')
})

test('another language waits for enough evidence and then appears whole', () => {
  const recording = record({ 1: english(' Please'), 1.3: english(' fix'), 1.6: english(' this'), 1.9: english(' long'), 2.2: english(' function') })
  assert.equal(recording.until(2), '')
  assert.equal(recording.until(2.3), 'Please fix this long function')
})

test('a language change after a pause is followed in both directions without losing words', () => {
  const recording = record({
    1: korean(' 안녕'), 1.3: korean('하세요'),
    // Closer than the pause that opens a new stream, so these words are replayed to it.
    1.8: english(' Now'), 2.1: english(' speak'), 2.4: english(' plain'), 2.7: english(' English'), 3: english(' here'),
    5: korean(' 다시'), 5.3: korean(' 한국'), 5.6: korean('어로'), 5.9: korean(' 말'), 6.2: korean('해요'),
  })
  assert.equal(recording.until(4), '안녕하세요 Now speak plain English here')
  assert.equal(recording.until(7), '안녕하세요 Now speak plain English here 다시 한국어로 말해요')
})

test('faint preferred speech detected as another language is typed as the preferred one', () => {
  const faint = (token: string, wrong: string): Word => ({ detectedAs: 'zh', heard: { ko: [token, 0.6], zh: [wrong, 0.5] } })
  const recording = record({ 1: faint(' 초', '初'), 1.3: faint('급', '级'), 1.6: faint('자', '头') })
  assert.equal(recording.until(2), '', 'doubtful words are not typed yet')
  assert.equal(recording.stop(), '초급자')
})

test('a stray sound that the model does not believe is dropped', () => {
  const recording = record({ 1: { detectedAs: 'hu', heard: { hu: [' Hát', 0.2] } }, 4: korean(' 시작') })
  assert.equal(recording.until(3), '')
  assert.equal(recording.until(5), '시작')
})

test('speech goes on when the new stream hears nothing after a pause', () => {
  const deaf = (token: string): Word => ({ detectedAs: 'none', heard: { en: [token, 0.95] } })
  const recording = record({
    1: english(' It'), 1.3: english(' was'), 1.6: english(' made'), 1.9: english(' famous'), 2.2: english(' by'),
    3.6: deaf(' a'), 3.9: deaf(' story'), 4.2: deaf(' about'), 4.5: deaf(' its'), 4.8: deaf(' towers'),
  })
  assert.equal(recording.until(6), 'It was made famous by a story about its towers')
})

test('a new stream that went deaf is replaced during a longer pause', () => {
  const recording = record({
    1: korean(' 안녕'), 2.5: { detectedAs: 'none', heard: {} },
    8: english(' Now'), 8.3: english(' speak'), 8.6: english(' plain'), 8.9: english(' English'), 9.2: english(' here'),
  })
  assert.equal(recording.until(10), '안녕 Now speak plain English here')
})

test('languages that share an alphabet are told apart by how well they are understood', () => {
  const spanish = (token: string, misheard: string): Word => ({ detectedAs: 'es', heard: { es: [token, 0.9], en: [misheard, 0.4] } })
  const recording = record({ 1: english(' Good'), 1.3: english(' morning'), 3: spanish(' Una', ' Una'), 3.3: spanish(' de', ' day'), 3.6: spanish(' las', ' last'), 3.9: spanish(' dos', ' those'), 4.2: spanish(' torres', ' tour') }, { language: 'en-US', detect: true })
  assert.equal(recording.until(1.2), '', 'one equal word may be a coincidence')
  assert.equal(recording.until(1.5), 'Good morning')
  assert.equal(recording.until(5), 'Good morning Una de las dos torres')
})

test('a fixed language never opens a detecting stream', () => {
  const recording = record({ 1: korean(' 안녕'), 3: { detectedAs: 'en', heard: { ko: [' 오케이', 0.6], en: [' okay', 0.95] } } }, { language: 'ko-KR' })
  assert.equal(recording.until(4), '안녕 오케이')
  assert.deepEqual([...new Set(recording.opened)], ['ko-KR'])
})

test('a stream that goes deaf in a pause is replaced, also with a fixed language', () => {
  // The first stream hears only the first word; whoever opens later hears the rest.
  let opened = 0
  const transcriber = new Transcriber({ language: 'en-US' }, RATE, () => {
    const first = !opened++, result = { tokens: [] as string[], times: [] as number[], scores: [] as number[] }
    let position = 0
    return {
      words: () => result,
      hear: samples => samples.forEach(sample => {
        const time = position++ / RATE
        if (sample && (!first || !result.tokens.length)) { result.tokens.push(` word${sample}`); result.times.push(time); result.scores.push(0) }
      }),
    }
  })
  let text = ''
  for (let tick = 0; tick < 60; tick++) text = transcriber.hear(Float32Array.of(tick === 10 ? 1 : tick >= 35 && tick < 55 && tick % 5 === 0 ? tick / 5 : 0))
  assert.equal(text.replace(/\s+/g, ' ').trim(), 'word1 word7 word8 word9 word10')
})

test('stopping decides about the last short words', () => {
  const recording = record({ 1: korean(' 좋아요'), 1.7: english(' thank'), 2: english(' you') })
  assert.equal(recording.until(2.4), '좋아요')
  assert.equal(recording.stop(), '좋아요 thank you')
})
