import test from 'node:test'
import assert from 'node:assert/strict'
import { historyDisplayText, historyDisplayTitle, isCutName, messageName, messageParts, messageWords } from './agent-history-display.ts'

const labels = { image: '(사진)', video: '(비디오)', audio: '(음성)', file: '(파일)', document: '(문서)' }

test('History names Git AI Commit jobs without renaming ordinary commands or snippets', () => {
  const request = '/commit\nThe user authorized creating actual Git commits for ONLY the selected files below in the current repository.'
  const header = '<mew-selected-skills version="1" names="%5B%22commit%22%5D" length="4"> hint'
  const wrapper = header + ' </mew-selected-skills> User request: '
  for (const title of [request, request.replace('\n', ' '), header, wrapper + request]) {
    assert.equal(historyDisplayTitle(title, labels), 'AI Commit')
  }
  for (const title of ['/commit', '/commit my changes', wrapper + 'review', header.replace('commit', 'other')]) {
    assert.equal(historyDisplayTitle(title, labels), title)
  }
  assert.equal(historyDisplayText(request, labels), request)
})

test('history display replaces uploaded attachments and document references while preserving surrounding text', () => {
  const input = '앞 [[mew-attachment:123e4567-e89b-42d3-a456-426614174000/shot.png]] [[.workspace:.mew/temp/assets/사진 copy.PNG]] [[docs:.mew/assets/clip.MP4]] [[docs:.mew/files/sound.mp3]] [[docs:.mew/files/report.pdf]] 뒤 [[docs:guide.md]]'
  assert.equal(historyDisplayText(input, labels), '앞 (사진) (사진) (비디오) (음성) (파일) 뒤 (문서)')
  assert.equal(historyDisplayText('제목 [[mew-attachment:123e4567-e89b-42d3', labels), '제목 (파일)')
  assert.equal(historyDisplayText('[[docs:.mew/temp/assets/a.jpg]][[docs:.mew/temp/assets/a.jpg]]', labels), '(사진)(사진)')
  assert.equal(historyDisplayText('제목 [[docs:.mew/temp/assets/long', labels), '제목 (파일)')
  assert.equal(historyDisplayText('[[mew-document:docs:path\\|name.md|제목]] 와 [[docs:guide.md]]', labels), '(문서) 와 (문서)')
  assert.equal(historyDisplayText('제목 [[mew-document:docs:long', labels), '제목 (문서)')
  assert.equal(historyDisplayText('[[mew-project:%2Frepo%2Fapp|app]] 보기', labels), '(문서) 보기')
  assert.equal(historyDisplayText('[[mew-project:%2Frepo%2Fapp|app]] 보기', { ...labels, project: '(프로젝트)' }), '(프로젝트) 보기')
  assert.equal(historyDisplayText('제목 [[mew-project:%2Frepo', labels), '제목 (문서)')
  assert.equal(historyDisplayText('일반 텍스트 [[docs:unfinished', labels), '일반 텍스트 [[docs:unfinished')
})

test('history attachment labels are localized', async () => {
  const { translateUi } = await import('../../packages/ui/src/i18n-core.ts')
  for (const [locale, expected] of [
    ['en', '(Image) (Video) (Audio) (File) (Document)'],
    ['ja', '(画像) (動画) (音声) (ファイル) (文書)'],
    ['zh-CN', '(图片) (视频) (音频) (文件) (文档)'],
  ] as const) {
    const translated = { image: translateUi(locale, '(사진)'), video: translateUi(locale, '(비디오)'), audio: translateUi(locale, '(음성)'), file: translateUi(locale, '(파일)'), document: translateUi(locale, '(문서)') }
    assert.equal(historyDisplayText('[[p:.mew/assets/a.jpg]] [[p:.mew/assets/b.mp4]] [[p:.mew/assets/c.wav]] [[p:.mew/files/d.pdf]] [[docs:guide.md]]', translated), expected)
  }
})

test('a session name keeps references whole and skips lines that hold only files', () => {
  const image = '[[.workspace:.mew/temp/assets/Screenshot_20261224_221409_Brave.webp]]'
  assert.equal(messageName(`${image}그래서 사진첨부한 질문`), `${image}그래서 사진첨부한 질문`)
  assert.equal(messageName(`${image}\n\n사진 봐줘\n자세한 설명`), `${image} 사진 봐줘`)
  assert.equal(messageName(`${'가'.repeat(30)} ${image}`), `${'가'.repeat(24)}…`)
  assert.equal(messageName('첫 줄\n둘째 줄'), '첫 줄')
  assert.equal(messageName('[[mew-document:docs:guide.md|안내서]] 요약'), '[[mew-document:docs:guide.md|안내서]] 요약')
  assert.ok(messageName(`${image.repeat(9)} 사진 여러 장`).length <= 200, 'the ledger accepts the name')
  assert.equal(messageName(''), '')
})

test('names read as words and recognize references cut by older versions', () => {
  assert.equal(messageWords('[[p:.mew/assets/a.jpg]]사진 [[mew-document:docs:guide.md|안내서]] [[docs:sub/other.md]]'), '사진 안내서 other.md')
  assert.equal(messageWords('[[mew-project:%2Frepo%2Fapp|app]] 확인'), 'app 확인')
  assert.equal(messageWords('[[p:.mew/assets/a.jpg]]'), '')
  for (const cut of ['[[.workspace:.mew/temp/a…', '보기 [[mew-doc…', '제목 [[docs:.mew/temp/assets/long', '제목 [[mew-attachment:123e4567']) assert.equal(isCutName(cut), true)
  for (const whole of ['[[.workspace:.mew/temp/assets/a.jpg]]그래서…', '배열 [[1, 2]]…', '일반 텍스트…']) assert.equal(isCutName(whole), false)
})

test('messageParts parses markdown workspace document links as document tags while ignoring web links and images', () => {
  const input = '[runtime-account-section.tsx](file:///home/saens/dev/mew/src/components/runtime-account-section.tsx#L12-L67)와 [`agentAccount.ts`](server/agentAccount.ts#L69) 및 [웹](https://example.com) ![사진](file:///a.png)'
  assert.deepEqual(messageParts(input), [
    { kind: 'document', token: '[runtime-account-section.tsx](file:///home/saens/dev/mew/src/components/runtime-account-section.tsx#L12-L67)', name: 'runtime-account-section.tsx' },
    '와 ',
    { kind: 'document', token: '[`agentAccount.ts`](server/agentAccount.ts#L69)', name: 'agentAccount.ts' },
    ' 및 [웹](https://example.com) ![사진](file:///a.png)',
  ])
  assert.deepEqual(messageParts('보기 [cut.ts](file:///home/saens/very/long'), [
    '보기 ',
    { kind: 'document', token: '[cut.ts](file:///home/saens/very/long', name: 'cut.ts' },
  ])
})
