import assert from 'node:assert/strict'
import test from 'node:test'
import { rewritePageLinks } from '../shared/document-pages.ts'

test('moving a document rebases Markdown destinations and editor media while preserving source syntax', () => {
  const body = [
    '[![screen](../assets/shot.png "Screen")](<../assets/guide one.pdf> "Guide")',
    '[video][clip]',
    '',
    '[clip]:',
    '  <../assets/clip.mp4?download#start> "Clip"',
    '',
    '<img width="320" src=\'../assets/shot.png\' alt="src=sample" />',
    '',
    '<video controls src="../assets/clip.mp4#t=2"></video>',
    '',
    '<audio controls src="../assets/sample.ogg"></audio>',
    '',
    '| Screen |',
    '| --- |',
    '| ![screen](../assets/shot.png) |',
  ].join('\r\n')
  const expected = body.replaceAll('../assets/', '../../assets/').replace('guide one.pdf', 'guide%20one.pdf')
  assert.equal(rewritePageLinks(body, 'docs/setup.md', 'docs/guides/setup.md', []), expected)
  // Documents operations can provide paths relative to Documents while the asset is under the workspace root.
  assert.equal(rewritePageLinks('![x](../../assets/a.png)', 'setup.md', 'setup/_setup.md', []), '![x](../../../assets/a.png)')
})

test('renaming an attachment rewrites only matching paths in links, definitions and HTML attributes', () => {
  const moves = [{ from: 'assets/shot (1).png', to: 'assets/화면 #1.png' }]
  const old = '../assets/shot%20(1).png', next = '../assets/%ED%99%94%EB%A9%B4%20%231.png'
  const positive = [
    '[fallback](' + old + '?thumb#preview)',
    '![screen](' + old + ')',
    '',
    '[ref]: ' + old + ' "title"',
    '',
    '<img title="sample" data-src="example" src="' + old + '" width="200">',
  ].join('\n')
  const unchanged = [
    '![other](../other/shot%20(1).png)', '[old upload](/api/asset?path=' + old + ')',
    '[web](https://example.com/' + old + ')', '[absolute](/assets/shot%20(1).png)',
    '[local](file:///root/assets/shot%20(1).png)',
  ].join('\n')
  const moved = rewritePageLinks(positive + '\n\n' + unchanged, 'docs/setup.md', 'docs/setup.md', moves, { relativeOnly: true })
  assert.equal(moved, positive.replaceAll(old, next) + '\n\n' + unchanged)
})

test('preserves unchanged relative links in a moved folder and skips code, comments and frontmatter', () => {
  const old = '../assets/image.png'
  const protectedText = [
    '---', 'example: "![screen](' + old + ')"', '---',
    '![screen](./nested/photo.png)', '[self](#start)', '[options](?mode=1)',
    '',
    '> ````sh', '> ![example](' + old + ')', '> `````',
    '',
    '    ![example](' + old + ')',
    '',
    '`![sample](' + old + ')`',
    '',
    '<!-- <img src="' + old + '"> -->',
    '',
    '<pre><code><img src="' + old + '"></code></pre>',
    '',
    '~~~', '![unclosed fence](' + old + ')',
  ].join('\n')
  assert.equal(rewritePageLinks(protectedText, 'docs/page.md', 'guides/new/page.md',
    [{ from: 'docs', to: 'guides/new', directory: true }]), protectedText)
})

test('moving a linked directory preserves query strings, fragments, titles, and nested parentheses', () => {
  const old = './assets/part((1)).png?size=240#preview'
  assert.equal(rewritePageLinks('![photo](' + old + ' "picture")', 'README.md', 'README.md',
    [{ from: 'assets', to: 'media', directory: true }]), '![photo](./media/part%28%281%29%29.png?size=240#preview "picture")')
})

test('a renamed file containing a colon remains a relative Markdown destination', () => {
  const moved = rewritePageLinks('![photo](photo.png)', 'page.md', 'page.md',
    [{ from: 'photo.png', to: 'draft:photo.png' }], { relativeOnly: true })
  assert.equal(moved, '![photo](draft%3Aphoto.png)')
})

test('HTML character references identify the same attachment in Markdown destinations', () => {
  const body = '![plot](figures/A&amp;B.png) and ![other](figures/C&amp;D.png)'
  const moved = rewritePageLinks(body, 'page.md', 'page.md', [{ from: 'figures/A&B.png', to: 'figures/result.png' }])
  assert.equal(moved, '![plot](figures/result.png) and ![other](figures/C&amp;D.png)')
})

test('renaming an extensionless attachment keeps its new extension in the link', () => {
  const moved = rewritePageLinks('[license](LICENSE)', 'README.md', 'README.md',
    [{ from: 'LICENSE', to: 'LICENSE.md' }], { relativeOnly: true })
  assert.equal(moved, '[license](LICENSE.md)')
})
