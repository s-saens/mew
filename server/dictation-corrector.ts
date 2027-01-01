import { tidyTranscript, type DictationCorrection, type DictationLanguage } from '../shared/dictation.ts'
import { writeKoreanNumbers } from './korean-numbers.ts'

// A second, more accurate model hears each finished passage again (ADR 0307). These rules decide
// whether its result may replace the text that was typed while speaking.

/** Cohere hears 35 seconds at once and ignores the rest. */
const LONGEST_SECONDS = 35
/** sherpa-onnx stops Cohere after so many tokens per second of audio. Korean at a normal pace needs more. */
const COHERE_TOKENS_PER_SECOND = 6
/** Far more than the words of one passage take. */
export const QWEN_TOKENS = 400

/** Each model writes any of its languages in its own words, whichever of them it is told. */
const LANGUAGES: Partial<Record<DictationCorrection, Set<string>>> = {
  'cohere-nano': new Set(['ar', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pt', 'vi', 'zh']),
  'qwen3-asr': new Set(['ar', 'de', 'en', 'es', 'fr', 'hi', 'it', 'ja', 'ko', 'nl', 'pt', 'ru', 'tr', 'vi', 'zh']),
}
/** Scripts of spoken languages that Cohere does not know. It would write their sounds as nonsense. */
const COHERE_UNKNOWN_SCRIPT = /[\p{Script=Cyrillic}\p{Script=Devanagari}]/u
const CHINESE_OR_JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

/** The language to tell the correction model, or null when it cannot help. */
export function correctionLanguage(model: DictationCorrection, language: DictationLanguage): string | null {
  const code = language.slice(0, 2)
  return LANGUAGES[model]?.has(code) ? code : null
}

export function worthCorrecting(model: DictationCorrection, typed: string, seconds: number): boolean {
  return !!typed && seconds <= LONGEST_SECONDS && !(model === 'cohere-nano' && COHERE_UNKNOWN_SCRIPT.test(typed))
}

/** How long to make a passage by adding silence, which doubles the tokens that Cohere may use for its words. */
export const paddedSeconds = (model: DictationCorrection, seconds: number) => model === 'cohere-nano' ? Math.min(LONGEST_SECONDS, seconds * 2 + 1) : seconds

/** The replacement for the typed text, or null to leave it. `seconds` is the padded length. */
export function correctedText(model: DictationCorrection, typed: string, heard: { text: string; tokens: string[] }, seconds: number): string | null {
  // At the limit the end is missing, or the model repeats itself. Either would spoil the typed text.
  if (heard.tokens.length >= (model === 'cohere-nano' ? Math.floor(seconds * COHERE_TOKENS_PER_SECOND) : QWEN_TOKENS)) return null
  const text = writeKoreanNumbers(tidyTranscript(heard.text, true))
  // Qwen hears a single short word, such as Korean "네", as Chinese.
  if (model === 'qwen3-asr' && CHINESE_OR_JAPANESE.test(text) && !CHINESE_OR_JAPANESE.test(typed)) return null
  return text && text !== typed ? text : null
}
