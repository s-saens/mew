import { randomInt } from 'node:crypto'
import { reservedPublicPageSegment } from '../shared/app-route.ts'

// No 0/O, 1/l/I: codes are read and typed by people.
const CODE_ALPHABET = '23456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ'
export const PUBLIC_CODE = /^[2-9a-km-zA-HJ-NP-Z]{8}$/
const NAME = /^[a-z0-9\p{Script=Hangul}][a-z0-9\p{Script=Hangul}-]{1,63}$/u

/** Random 8-character public address that does not collide with `taken`. */
export function newPublicCode(taken: ReadonlySet<string>): string {
  while (true) {
    let code = ''
    for (let index = 0; index < 8; index++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
    if (!taken.has(code) && !reservedPublicPageSegment(code)) return code
  }
}

/** Why a custom address name is unusable, or null when it is valid. Uniqueness is checked by the caller. */
export function publicNameProblem(name: string): 'invalid' | 'reserved' | null {
  if (!NAME.test(name) || name.endsWith('-') || name.includes('--')) return 'invalid'
  return reservedPublicPageSegment(name) ? 'reserved' : null
}
