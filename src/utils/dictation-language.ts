import { scopedBrowserStorage } from '@mew/ui/browser-storage-scope'
import { getUiLocale, type UiLocale } from '@mew/ui/i18n-core'
import { isDictationLanguage, type DictationLanguage } from '../../shared/dictation.ts'

const STORAGE_KEY = 'mew:dictation-language'
const DISPLAY_LANGUAGE: Record<UiLocale, DictationLanguage> = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', 'zh-CN': 'zh-CN' }

/** `display` follows the screen language. Kept per browser, like the screen language itself. */
export type DictationLanguageChoice = DictationLanguage | 'display'

export function dictationLanguageChoice(): DictationLanguageChoice {
  const saved = scopedBrowserStorage().getItem(STORAGE_KEY)
  return isDictationLanguage(saved) ? saved : 'display'
}

export function saveDictationLanguageChoice(choice: DictationLanguageChoice) {
  scopedBrowserStorage().setItem(STORAGE_KEY, choice)
}

export function dictationLanguage(): DictationLanguage {
  const choice = dictationLanguageChoice()
  return choice === 'display' ? DISPLAY_LANGUAGE[getUiLocale()] : choice
}
