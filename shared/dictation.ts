export const DICTATION_WS_PATH = '/api/dictation/ws'

export type DictationErrorCode = 'unsupported' | 'download' | 'busy' | 'failed'

/**
 * Languages the model transcribes as shipped, by its own locale codes.
 */
export const DICTATION_LANGUAGES = [
  'ko-KR', 'en-US', 'ja-JP', 'zh-CN', 'es-US', 'fr-FR', 'de-DE', 'it-IT',
  'pt-BR', 'nl-NL', 'ru-RU', 'uk-UA', 'tr-TR', 'ar-AR', 'hi-IN', 'vi-VN',
] as const
export type DictationLanguage = typeof DICTATION_LANGUAGES[number]

export function isDictationLanguage(value: unknown): value is DictationLanguage {
  return (DICTATION_LANGUAGES as readonly unknown[]).includes(value)
}

/** With `detect`, any language is transcribed, and `language` is the one to assume when speech is unclear. */
export interface SpokenLanguage { language: DictationLanguage; detect?: boolean }

/** The client sends `start`, then mono 16-bit little-endian PCM frames, then `stop`. */
export type DictationRequest = { type: 'start'; sampleRate: number } & SpokenLanguage | { type: 'stop' }

/**
 * `text` carries only newly recognized characters, so the client can type them at the caret.
 * `revise` replaces a passage typed earlier with what a more accurate model heard, in spoken order.
 */
export type DictationMessage =
  | { type: 'download'; percent: number }
  | { type: 'installed' }
  | { type: 'text'; text: string }
  | { type: 'revise'; before: string; after: string }
  | { type: 'done' }
  | { type: 'error'; code: DictationErrorCode }

// Only sounds with no meaning of their own. "그", "저", and "like" are also ordinary words.
const FILLER = /(^|\s)(?:음+|으음+|어+|엄|u+[mh]+|h+m+)[,.…]*(?=\s|$)/giu

/** A last word that may still grow into a hesitation sound, such as "u" before "um". */
const UNDECIDED = /(^|\s)[uh으]$/iu

/** Chinese characters take no spaces between them, but the model sometimes separates every one. */
const SPACED_HAN = /(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu

/**
 * Drop hesitation sounds and needless spaces. While a transcript grows, every result starts with
 * the previous one, which lets the server send only the added characters. Pass `final` at the end.
 */
export function tidyTranscript(text: string, final = false): string {
  // A character split across tokens decodes to U+FFFD until its last byte arrives.
  const settled = text.replace(/\uFFFD+$/, '')
  return (final ? settled : settled.replace(UNDECIDED, '$1')).replace(FILLER, '$1').replace(SPACED_HAN, '').replace(/\s+/g, ' ').trim()
}
