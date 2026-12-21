import assert from 'node:assert/strict'
import test from 'node:test'
import { browserLanguages, preferredLocale } from './i18n-locales.ts'

test('preferredLocale matches supported language codes and honors the supplied fallback', () => {
  assert.equal(preferredLocale(['ko-KR', 'en-US']), 'ko')
  assert.equal(preferredLocale(['KO']), 'ko')
  assert.equal(preferredLocale(['ja-JP', 'en-US']), 'ja')
  assert.equal(preferredLocale(['zh-TW']), 'zh-CN')
  assert.equal(preferredLocale(['zh-Hans-CN']), 'zh-CN')
  assert.equal(preferredLocale(['fr-FR', 'en-GB']), 'en')
  assert.equal(preferredLocale(['fr-FR', 'de-DE']), 'ko')
  assert.equal(preferredLocale(['fr-FR', 'de-DE'], 'en'), 'en')
  assert.equal(preferredLocale([], 'en'), 'en')
})

test('browserLanguages reads navigator.languages and falls back to navigator.language', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  try {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { languages: ['ja-JP', 'en-US'], language: 'en-US' },
    })
    assert.deepEqual(browserLanguages(), ['ja-JP', 'en-US'])

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { languages: [], language: 'zh-CN' },
    })
    assert.deepEqual(browserLanguages(), ['zh-CN'])

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { languages: undefined, language: '' },
    })
    assert.deepEqual(browserLanguages(), [])
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original)
    else Reflect.deleteProperty(globalThis, 'navigator')
  }
})
