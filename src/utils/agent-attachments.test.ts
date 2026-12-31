import test from 'node:test'
import assert from 'node:assert/strict'
import {
  attachmentKind,
  COMPOSER_ATTACHMENT_TOKEN,
  composerAttachmentOccurrence,
  conversationAttachments,
  documentReference,
  documentReferenceTokens,
  findComposerAttachmentRange,
  projectReference,
  projectReferenceTokens,
  questionCopyText,
  replaceComposerAttachmentToken,
  uploadedAttachmentTokens,
  withoutAttachmentTokens,
} from './agent-attachments.ts'

test('attachment icons use MIME and fall back to extensions for untyped uploads', () => {
  assert.equal(attachmentKind('image/jpeg', 'upload.bin'), 'image')
  assert.equal(attachmentKind('video/mp4', 'clip'), 'video')
  assert.equal(attachmentKind('audio/mpeg', 'voice'), 'audio')
  assert.equal(attachmentKind('', 'PHOTO.JPG'), 'image')
  assert.equal(attachmentKind('application/octet-stream', 'clip.webm'), 'video')
  assert.equal(attachmentKind('', 'voice.mp3'), 'audio')
  assert.equal(attachmentKind('text/plain', 'example.png'), 'file')
  assert.equal(attachmentKind('', 'README'), 'file')
})

test('restored upload references retain scope and deduplicate metadata', () => {
  const photo = { project: '.workspace', path: '.mew/temp/assets/photo copy.jpg', mimeType: 'image/jpeg' }
  const files = conversationAttachments(
    '사진 확인\n[[.workspace:.mew/temp/assets/photo copy.jpg]]\n[[docs:.mew/files/clip.mp4]]\n[[docs:guide.md]]',
    [photo], [{ path: photo.path, mimeType: photo.mimeType }], '.workspace',
  )
  assert.deepEqual(files, [photo, { project: 'docs', path: '.mew/files/clip.mp4', mimeType: '' }])
  assert.deepEqual(conversationAttachments('ordinary [[docs:guide.md]] mention', [], [], '.workspace'), [])
})

test('uploaded attachment tokens retain document offsets and distinguish upload references from ordinary mentions', () => {
  const photo = '[[.workspace:.mew/temp/assets/사진 copy.jpg]]'
  const legacy = '[[docs:.mew/files/clip.mp4]]'
  const text = `앞 ${photo} 중간 ${legacy} 뒤 ${photo}\n[[docs:guide.md]] [[mew-upload:69d56432-f275-4489-821f-8ae04804211f]]`
  const tokens = uploadedAttachmentTokens(text)
  assert.deepEqual(tokens.map(({ token, project, path }) => ({ token, project, path })), [
    { token: photo, project: '.workspace', path: '.mew/temp/assets/사진 copy.jpg' },
    { token: legacy, project: 'docs', path: '.mew/files/clip.mp4' },
    { token: photo, project: '.workspace', path: '.mew/temp/assets/사진 copy.jpg' },
  ])
  assert.equal(tokens[0].from, 2)
  assert.equal(tokens[1].from, text.indexOf(legacy))
  assert.equal(tokens[2].from, text.lastIndexOf(photo))
  for (const { from, to, token } of tokens) assert.equal(text.slice(from, to), token)
  assert.deepEqual(uploadedAttachmentTokens('[[docs:.mew/assets/broken\nname.jpg]] [[docs:.mew/assets/]]'), [])
})

test('removing attachment tokens preserves surrounding whitespace and ordinary file mentions', () => {
  const text = '  앞[[.workspace:.mew/assets/photo.jpg]]  뒤\n[[docs:.mew/files/old.pdf]]\n[[mew-upload:69d56432-f275-4489-821f-8ae04804211f]] [[docs:guide.md]]  '
  assert.equal(withoutAttachmentTokens(text), '  앞  뒤\n\n [[docs:guide.md]]  ')
  assert.equal(withoutAttachmentTokens('텍스트만\n  입력 '), '텍스트만\n  입력 ')
  assert.equal(withoutAttachmentTokens('[[.workspace:.mew/assets/photo.jpg]][[.workspace:.mew/assets/photo.jpg]]'), '')
})

test('document references preserve scope, exact paths, repetition and text offsets without becoming uploads', () => {
  const document = '[[.workspace:.mew/tasks/태스크 에이전트 #1%.md]]'
  const guide = '[[docs:guide.md]]'
  const text = `앞 ${document} 중간 [[.workspace:.mew/temp/assets/photo.png]]\n${guide} 뒤 ${document}`
  const tokens = documentReferenceTokens(text)
  assert.deepEqual(tokens.map(({ token, project, path }) => ({ token, project, path })), [
    { token: document, project: '.workspace', path: '.mew/tasks/태스크 에이전트 #1%.md' },
    { token: guide, project: 'docs', path: 'guide.md' },
    { token: document, project: '.workspace', path: '.mew/tasks/태스크 에이전트 #1%.md' },
  ])
  assert.equal(tokens[0].from, text.indexOf(document))
  assert.equal(tokens[2].from, text.lastIndexOf(document))
  for (const { from, to, token } of tokens) assert.equal(text.slice(from, to), token)
  assert.deepEqual(conversationAttachments(document, [], [], '.workspace'), [])
  assert.equal(withoutAttachmentTokens(document), document, 'copy and transport retain ordinary reference tokens')
})

test('document tags exclude uploads, pending identifiers and incomplete or multiline references', () => {
  const device = '[[mew-attachment:123e4567-e89b-42d3-a456-426614174000/photo.png]]'
  const text = `[[mew-upload:pending]] ${device} [[docs:.mew/assets/photo.png]] [[docs:.mew/files/old.pdf]] [[docs:.mew/temp/assets/new.pdf]] [[docs:]] [[docs:broken\nname.md]] [[docs:broken\rname.md]] [[docs:unfinished`
  assert.deepEqual(documentReferenceTokens(text), [])
  assert.deepEqual(uploadedAttachmentTokens(device), [{
    from: 0,
    to: device.length,
    token: device,
    project: 'mew-attachment',
    path: '123e4567-e89b-42d3-a456-426614174000/photo.png',
  }])
  assert.deepEqual([...device.matchAll(COMPOSER_ATTACHMENT_TOKEN)].map(match => match[0]), [device])
  assert.equal(withoutAttachmentTokens(`앞 ${device} 뒤`), '앞  뒤')
  assert.deepEqual(documentReferenceTokens('[[docs:README]] [[docs:folder/name/]]').map(token => token.path), ['README', 'folder/name/'])
})

test('titled references preserve legacy paths containing pipes and do not reinterpret uploaded filenames', () => {
  const old = '[[docs:notes/a|b\\name.md]]'
  const upload = '[[.workspace:.mew/temp/assets/[a|b\\name.png]]'
  const titled = documentReference('project:with spaces', 'folder/[a]|b\\name.md', 'Title [one] | two\nthree')
  const text = `${old} ${upload} ${titled} ${titled}`
  const references = documentReferenceTokens(text)
  assert.deepEqual(references.map(({ project, path, title }) => ({ project, path, title })), [
    { project: 'docs', path: 'notes/a|b\\name.md', title: undefined },
    { project: 'project:with spaces', path: 'folder/[a]|b\\name.md', title: 'Title [one] | two\nthree' },
    { project: 'project:with spaces', path: 'folder/[a]|b\\name.md', title: 'Title [one] | two\nthree' },
  ])
  for (const ref of references) assert.equal(text.slice(ref.from, ref.to), ref.token)
  assert.deepEqual(uploadedAttachmentTokens(text).map(ref => ref.path), ['.mew/temp/assets/[a|b\\name.png'])
  assert.equal(withoutAttachmentTokens(text), `${old}  ${titled} ${titled}`)
  assert.deepEqual(documentReferenceTokens('[[mew-document:docs:path.md]] [[mew-document:docs:|Title]] [[mew-document:%GG:path.md|Title]]'), [])
})

test('project references encode/decode safely and are excluded from document tokens', () => {
  const token = projectReference('/workspace/my project', 'My [App] | One')
  const text = `참조 ${token} 그리고 ${token}`
  const references = projectReferenceTokens(text)
  assert.deepEqual(references.map(({ path, name }) => ({ path, name })), [
    { path: '/workspace/my project', name: 'My [App] | One' },
    { path: '/workspace/my project', name: 'My [App] | One' },
  ])
  for (const ref of references) assert.equal(text.slice(ref.from, ref.to), ref.token)
  assert.deepEqual(documentReferenceTokens(text), [])
  assert.deepEqual(uploadedAttachmentTokens(text), [])
  assert.deepEqual(projectReferenceTokens('[[mew-project:/a]] [[mew-project:|Name]] [[mew-project:%GG|Name]] [[mew-project:/a|   ]]'), [])
})

test('composer attachment helpers match temp/assets tokens and replace specific occurrences in place', () => {
  const pending = '[[mew-upload:uuid-1]]'
  const temp = '[[.workspace:.mew/temp/assets/original.png]]'
  const edited = '[[.workspace:.mew/temp/assets/edited.png]]'
  const other = '[[.workspace:.mew/assets/other.png]]'
  const canonicalize = (token: string) => token === pending ? temp : token

  const text = `앞 ${pending} 중간 ${other} 뒤 ${temp} 끝`
  assert.deepEqual([...text.matchAll(COMPOSER_ATTACHMENT_TOKEN)].map(match => match[0]), [pending, other, temp])

  assert.equal(composerAttachmentOccurrence(text, text.indexOf(pending), temp, canonicalize), 0)
  assert.equal(composerAttachmentOccurrence(text, text.indexOf(temp), temp, canonicalize), 1)
  assert.equal(composerAttachmentOccurrence(text, text.indexOf(other), other, canonicalize), 0)

  assert.deepEqual(findComposerAttachmentRange(text, temp, 0, canonicalize), {
    from: text.indexOf(pending),
    to: text.indexOf(pending) + pending.length,
  })
  assert.deepEqual(findComposerAttachmentRange(text, temp, 1, canonicalize), {
    from: text.indexOf(temp),
    to: text.indexOf(temp) + temp.length,
  })
  assert.deepEqual(findComposerAttachmentRange(text, temp, 5, canonicalize), {
    from: text.indexOf(pending),
    to: text.indexOf(pending) + pending.length,
  }, 'falls back to first matching occurrence if index shifted')
  assert.equal(findComposerAttachmentRange(text, '[[.workspace:.mew/temp/assets/missing.png]]', 0, canonicalize), null)

  assert.equal(
    replaceComposerAttachmentToken(text, temp, edited, 0, canonicalize),
    `앞 ${edited} 중간 ${other} 뒤 ${temp} 끝`,
  )
  assert.equal(
    replaceComposerAttachmentToken(text, temp, edited, 1, canonicalize),
    `앞 ${pending} 중간 ${other} 뒤 ${edited} 끝`,
  )
  assert.equal(replaceComposerAttachmentToken(text, '[[.workspace:.mew/temp/assets/missing.png]]', edited, 0, canonicalize), null)
})

test('questionCopyText preserves inline photo/video tokens, appends unreferenced metadata, and avoids duplicating titled refs', () => {
  const photo = { project: '.workspace', path: '.mew/temp/assets/photo.webp', mimeType: 'image/webp' }
  const video = { project: '.workspace', path: '.mew/temp/assets/clip.mp4', mimeType: 'video/mp4' }
  assert.equal(
    questionCopyText(`앞 [[${photo.project}:${photo.path}]] 중간 [[${video.project}:${video.path}]] 뒤`, [photo, video]),
    `앞 [[${photo.project}:${photo.path}]] 중간 [[${video.project}:${video.path}]] 뒤`,
  )
  assert.equal(
    questionCopyText('메타데이터만 있는 질문', [photo, video]),
    `메타데이터만 있는 질문\n[[${photo.project}:${photo.path}]]\n[[${video.project}:${video.path}]]`,
  )
  assert.equal(questionCopyText('', [video]), `[[${video.project}:${video.path}]]`)
  const titled = documentReference(photo.project, photo.path, 'Photo title')
  assert.equal(questionCopyText(titled, [photo]), titled)
})
