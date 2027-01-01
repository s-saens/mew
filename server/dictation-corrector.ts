import { tidyTranscript, type DictationLanguage } from '../shared/dictation.ts'

// A second, more accurate model hears each finished passage again (ADR 0307). These rules decide
// whether its result may replace the text that was typed while speaking.

/** The correction model hears 35 seconds at once and ignores the rest. */
const LONGEST_SECONDS = 35
/** sherpa-onnx stops this model after so many tokens per second of audio. Korean at a normal pace needs more. */
const TOKENS_PER_SECOND = 6

/** The model knows these languages and writes each in its own words, whichever of them it is told. */
const LANGUAGES = new Set(['ar', 'de', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pt', 'vi', 'zh'])
/** Scripts of spoken languages it does not know. It would write their sounds as nonsense. */
const UNKNOWN_SCRIPT = /[\p{Script=Cyrillic}\p{Script=Devanagari}]/u

/** The language to tell the correction model, or null when it cannot help. */
export function correctionLanguage(language: DictationLanguage): string | null {
  const code = language.slice(0, 2)
  return LANGUAGES.has(code) ? code : null
}

export function worthCorrecting(typed: string, seconds: number): boolean {
  return !!typed && seconds <= LONGEST_SECONDS && !UNKNOWN_SCRIPT.test(typed)
}

/** How long to make a passage by adding silence, which doubles the tokens that its words may take. */
export const paddedSeconds = (seconds: number) => Math.min(LONGEST_SECONDS, seconds * 2 + 1)

/** The replacement for the typed text, or null to leave it. `seconds` is the padded length. */
export function correctedText(typed: string, heard: { text: string; tokens: string[] }, seconds: number): string | null {
  // At the limit the end is missing, or the model repeats itself. Either would spoil the typed text.
  if (heard.tokens.length >= Math.floor(seconds * TOKENS_PER_SECOND)) return null
  const text = tidyTranscript(heard.text, true)
  return text && text !== typed ? text : null
}
