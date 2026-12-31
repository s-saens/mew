export const DICTATION_WS_PATH = '/api/dictation/ws'

export type DictationErrorCode = 'unsupported' | 'download' | 'busy' | 'failed'

/** The client sends `start`, then mono 16-bit little-endian PCM frames, then `stop`. */
export type DictationRequest = { type: 'start'; sampleRate: number } | { type: 'stop' }

/** `text` carries only newly recognized characters, so the client can type them at the caret. */
export type DictationMessage =
  | { type: 'download'; percent: number }
  | { type: 'installed' }
  | { type: 'text'; text: string }
  | { type: 'done' }
  | { type: 'error'; code: DictationErrorCode }

// Only sounds with no meaning of their own. "그", "저", and "like" are also ordinary words.
const FILLER = /(^|\s)(?:음+|으음+|어+|엄|u+[mh]+|h+m+)[,.…]*(?=\s|$)/giu

/** A last word that may still grow into a hesitation sound, such as "u" before "um". */
const UNDECIDED = /(^|\s)[uh으]$/iu

/**
 * Drop hesitation sounds and repeated spaces. While a transcript grows, every result starts with
 * the previous one, which lets the server send only the added characters. Pass `final` at the end.
 */
export function tidyTranscript(text: string, final = false): string {
  // A character split across tokens decodes to U+FFFD until its last byte arrives.
  const settled = text.replace(/\uFFFD+$/, '')
  return (final ? settled : settled.replace(UNDECIDED, '$1')).replace(FILLER, '$1').replace(/\s+/g, ' ').trim()
}
