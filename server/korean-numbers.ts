// Writes spoken Korean numbers as digits in corrected dictation, because Qwen3-ASR spells almost all of
// them out and Cohere some. Many number words are also ordinary words ("이" this, "이점" advantage,
// "십분" fully), so a number changes only next to a unit that settles its meaning.

const DIGITS = '영일이삼사오육칠팔구'
const digit = (character: string) => character === '공' ? 0 : DIGITS.indexOf(character)

const BELOW_TEN_THOUSAND = '(?:[이삼사오육칠팔구일]?천)?(?:[이삼사오육칠팔구일]?백)?(?:[이삼사오육칠팔구일]?십)?[일이삼사오육칠팔구]?'
/** Spaces belong only after 만, 억, and 조. "이 삼십 줄" means "these thirty lines". */
const NUMBER = `(?:${BELOW_TEN_THOUSAND}조 ?)?(?:${BELOW_TEN_THOUSAND}억 ?)?(?:${BELOW_TEN_THOUSAND}만 ?)?${BELOW_TEN_THOUSAND}`
/** "백오프로" is "with backoff". */
const START = '(?<![\\p{Script=Hangul}\\d])(?!백오프)'
/** The first syllable of a particle or ending. Any other one makes the unit part of a longer word. */
const END = '(?=$|[^\\p{Script=Hangul}]|[은는이가을를의에로으와과도만까부쯤정마씩짜째나입인였예보당처밖하후전간])'

const SYMBOLS: Record<string, string> = { 퍼센트: '%', 프로: '%', 피티: 'pt' }
/** Never confused with the words around them, so one syllable before them is enough of a number. */
const CLEAR_UNITS = '퍼센트|프로|피 ?티|포인트|픽셀|밀리초|(?:킬로|메가|기가|테라)바이트|기가|메가|킬로미터|센티미터|밀리미터'
const UNITS = `${CLEAR_UNITS}|토큰|페이지|개월|개|시간|분(?!의)|초|년|명|원|달러|줄(?!이)|번|회|건|층|살|배|단계|글자`
const HOURS = ['한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열', '열한', '열두']

const unit = (word: string) => SYMBOLS[word.replace(' ', '')] ?? word

/** "삼만 오천" becomes "3만 5000": short enough to read, and without a comma that a port or year must not have. */
function digits(number: string): string {
  return number.replace(/([^만억조 ]*)([만억조]?)/g, (_, words: string, scale: string) => {
    if (!words) return scale && `1${scale}`
    let total = 0, current = 0
    for (const character of words) {
      const power = { 천: 1000, 백: 100, 십: 10 }[character]
      if (power) { total += (current || 1) * power; current = 0 } else current = digit(character)
    }
    return `${total + current}${scale}`
  })
}
const spelled = (syllables: string) => [...syllables].map(digit).join('')
const decimal = (number: string) => {
  const [whole, ...rest] = number.split('점')
  return [/^[영공]$/.test(whole) ? '0' : digits(whole), ...rest.map(spelled)].join('.')
}

const pattern = (source: string) => new RegExp(source, 'gu')
const FRACTION = '점[영공일이삼사오육칠팔구]+'
const WHOLE = `(?:[영공]|${NUMBER})`
const VERSION = pattern(`${START}(${WHOLE}(?:${FRACTION}){2,})${END}`)
const DECIMAL = pattern(`${START}(${WHOLE}${FRACTION}) ?(${UNITS})${END}`)
const DATE = pattern(`${START}(십[일이]?|[일이삼사오육칠팔구유시]) ?월 ?((?:[이삼]?십)?[일이삼사오육칠팔구]?) ?일${END}`)
const MONTH = pattern(`${START}(십[일이]?|[일삼사오육칠팔구유시])월${END}`)
/** "한시" alone is also part of "한시가 급하다". Qwen3-ASR sometimes writes "오후 삼 시" for "오후 세 시". */
const TIME = pattern(`${START}((?<=오[전후] )(?:한|십[일이]?|[일이삼사오육칠팔구]) ?|한 |(?:열[한두]?|두|세|네|다섯|여섯|일곱|여덟|아홉) ?)시(?: ?(${BELOW_TEN_THOUSAND}) ?분)?(?=$|[^\\p{Script=Hangul}]|[에쯤까부정이입로는가를반])`)
/** The day itself ends in a digit, so "일" cannot be one more: "십오일", unlike "십일". */
const DAY = pattern(`${START}([이삼]?십[일이삼사오육칠팔구]) ?일${END}`)
const AMOUNT = pattern(`${START}(${NUMBER})( ?)(${UNITS})${END}`)
const CLEAR = new RegExp(`^(?:${CLEAR_UNITS})$`, 'u')

const month = (word: string) => word === '유' ? '6' : word === '시' ? '10' : digits(word)

export function writeKoreanNumbers(text: string): string {
  return text
    .replace(VERSION, (_, number: string) => decimal(number))
    .replace(DECIMAL, (_, number: string, name: string) => decimal(number) + unit(name))
    .replace(DATE, (match, name: string, day: string) => day ? `${month(name)}월 ${digits(day)}일` : match)
    .replace(MONTH, (_, name: string) => `${month(name)}월`)
    .replace(TIME, (_, hour: string, minutes?: string) => `${HOURS.indexOf(hour.trim()) + 1 || digits(hour.trim())}시${minutes ? ` ${digits(minutes)}분` : ''}`)
    .replace(DAY, (_, day: string) => `${digits(day)}일`)
    .replace(AMOUNT, (match, number: string, space: string, name: string) => {
      const clear = CLEAR.test(name) && number !== '이'
      return number.trim().length < 2 && !clear || !number.trim() ? match : digits(number) + (/[만억조]$/.test(number) ? space : '') + unit(name)
    })
    // Cohere writes "포트 3,800번".
    .replace(/(\d),(\d{3})(?= ?번)/g, '$1$2')
}
