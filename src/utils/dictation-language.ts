import { scopedBrowserStorage } from '@mew/ui/browser-storage-scope'
import { getUiLocale, type UiLocale } from '@mew/ui/i18n-core'
import { isDictationLanguage, type DictationLanguage, type SpokenLanguage } from '../../shared/dictation.ts'

const STORAGE_KEY = 'mew:dictation-language'
const DISPLAY_LANGUAGE: Record<UiLocale, DictationLanguage> = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', 'zh-CN': 'zh-CN' }

/** `auto` detects the language. Kept per browser, like the screen language itself. */
export type DictationLanguageChoice = DictationLanguage | 'auto'

export function dictationLanguageChoice(): DictationLanguageChoice {
  const saved = scopedBrowserStorage().getItem(STORAGE_KEY)
  return isDictationLanguage(saved) ? saved : 'auto'
}

export function saveDictationLanguageChoice(choice: DictationLanguageChoice) {
  scopedBrowserStorage().setItem(STORAGE_KEY, choice)
}

export function spokenLanguage(): SpokenLanguage {
  const choice = dictationLanguageChoice()
  return choice === 'auto' ? { language: DISPLAY_LANGUAGE[getUiLocale()], detect: true } : { language: choice }
}
