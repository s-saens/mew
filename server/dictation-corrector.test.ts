import assert from 'node:assert/strict'
import test from 'node:test'
import { correctedText, correctionLanguage, paddedSeconds, worthCorrecting } from './dictation-corrector.ts'

test('a correction replaces typed text only when it is usable', () => {
  const heard = (text: string, tokens = 3) => ({ text, tokens: Array<string>(tokens).fill('') })
  assert.equal(correctedText('cohere-nano', '인상문서 Hát témára', heard('음, 음성 인식이 잘 되고 있어.', 11), 9), '음성 인식이 잘 되고 있어.')
  assert.equal(correctedText('cohere-nano', '네', heard(' 네 '), 3), null, 'nothing to change')
  assert.equal(correctedText('qwen3-asr', '오후 세시 삼십분', heard('오후 세시 삼십분'), 3), '오후 3시 30분', 'digits are a change of their own')
  assert.equal(correctedText('cohere-nano', '커밋해 줘', heard(''), 5), null, 'heard nothing')
  assert.equal(correctedText('cohere-nano', '훅이 두 번 실행되는 문제를 고쳐 줘', heard('훅이 두 번 실행', 24), 4), null, 'the model was stopped before the end')
})

test('silence leaves room for the words of fast speech within what the model hears', () => {
  assert.equal(paddedSeconds('cohere-nano', 4), 9)
  assert.equal(paddedSeconds('cohere-nano', 30), 35)
})

test('languages and passages that the model cannot hear are left alone', () => {
  assert.equal(correctionLanguage('cohere-nano', 'ko-KR'), 'ko')
  assert.equal(correctionLanguage('cohere-nano', 'ru-RU'), null)
  assert.equal(worthCorrecting('cohere-nano', '이 함수를', 3), true)
  assert.equal(worthCorrecting('cohere-nano', 'Добрый день', 3), false)
  assert.equal(worthCorrecting('cohere-nano', '이 함수를', 40), false)
  assert.equal(worthCorrecting('cohere-nano', '', 3), false)
})

test('Qwen hears more languages, but a short word it takes for Chinese is dropped', () => {
  assert.equal(correctionLanguage('qwen3-asr', 'ru-RU'), 'ru')
  assert.equal(correctionLanguage('qwen3-asr', 'uk-UA'), null)
  assert.equal(correctionLanguage('off', 'ko-KR'), null)
  assert.equal(worthCorrecting('qwen3-asr', 'Добрый день', 3), true)
  assert.equal(paddedSeconds('qwen3-asr', 4), 4)
  assert.equal(correctedText('qwen3-asr', '네.', { text: '係。', tokens: ['係', '。'] }, 1), null)
  assert.equal(correctedText('qwen3-asr', 'きょうは', { text: '今日は', tokens: ['今日', 'は'] }, 1), '今日は')
})
