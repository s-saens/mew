import assert from 'node:assert/strict'
import test from 'node:test'
import MarkdownIt from 'markdown-it'
import { commandFromAgentCode, isAgentWorkspaceHref, renderMarkdown } from './agentMarkdown.ts'

test('agent images and file previews each have a localized enlarge button', () => {
  const html = renderMarkdown('![cat](cat.png) [dog](dog.gif) ![clip](clip.mp4)', 'en')
  assert.equal(html.match(/data-agent-enlarge/g)?.length, 2)
  assert.equal(html.split('[&>img]:rounded-md').length - 1, 2)
  assert.equal(html.match(/aria-label="Enlarge image"/g)?.length, 2)
  assert.match(html, /href="dog\.gif"[^>]*>dog<\/a><span/)
})

test('agent media resolves per workspace without changing normal links or leaking cached URLs', () => {
  const source = '![cat](.mew/temp/assets/yuzu.gif) [voice](<my file.mp3>) ![movie](./clip.WEBM#t=3) [doc](notes.md)'
  for (const workspacePath of ['/one', '/two']) {
    const html = renderMarkdown(source, 'en', 'hidden', { workspacePath, resourceUrl: url => workspacePath + url })
    assert.ok(html.includes(`src="${workspacePath}/api/raw?path=.mew%2Ftemp%2Fassets%2Fyuzu.gif&amp;project=.workspace"`))
    assert.ok(html.includes(`src="${workspacePath}/api/raw?path=my%20file.mp3&amp;project=.workspace"`))
    assert.match(html, /<\/a><audio controls/)
    assert.match(html, /<video controls [^>]*playsinline [^>]*clip.WEBM&amp;project=.workspace#t=3/)
    assert.match(html, /href="notes.md"/)
    assert.doesNotMatch(html, /autoplay/)
  }
})

test('agent media handles Windows drive paths inside and outside the workspace', () => {
  const html = renderMarkdown('![cat](C:\\work\\cat.gif) ![dog](file:///D:/dog.gif)', 'en', 'hidden', { workspacePath: 'C:\\work' })
  assert.match(html, /src="\/api\/raw\?path=cat.gif/)
  assert.match(html, /src="\/api\/fs\/raw\?path=D%3A%2Fdog.gif"/)
})

test('agent media preserves escaped URLs and labels, linked thumbnails and code', () => {
  const render = (source: string) => renderMarkdown(source, 'en', 'hidden', { workspacePath: '/work' })
  assert.match(render('![a](file:///work/cat.png)'), /src="\/api\/raw\?path=cat.png/)
  assert.match(render('[a](/outside/cat.gif)'), /src="\/api\/fs\/raw\?path=%2Foutside%2Fcat.gif"/)
  assert.match(render('![a](https://example.org/v.mp4?a=1&b=2)'), /src="https:\/\/example.org\/v.mp4\?a=1&amp;b=2"/)
  assert.match(render('![a](/api/raw?path=clip.mp4&project=docs)'), /<video controls/)
  assert.match(render('!["<bad>](a.wav)'), /aria-label="&quot;&lt;bad&gt;"/)
  assert.equal(render('[![a](small.png)](big.png)').match(/<img/g)?.length, 1)
  assert.doesNotMatch(render('`![x](a.mp3)` <video src="x.mp4"> https://example.org/a.gif'), /<(audio|video|img)\b/)
})

test('워크스페이스 경로와 외부 링크를 가른다', () => {
  assert.equal(isAgentWorkspaceHref('/home/me/work/app.ts:12'), true)
  assert.equal(isAgentWorkspaceHref('app/src/main.ts#L4'), true)
  assert.equal(isAgentWorkspaceHref('file:///home/me/work/app.ts:12'), true)
  assert.equal(isAgentWorkspaceHref('C:/work/app.ts:12'), true)
  assert.equal(isAgentWorkspaceHref('https://example.com'), false)
  assert.equal(isAgentWorkspaceHref('ftp://example.com/file'), false)
  assert.equal(isAgentWorkspaceHref('#section'), false)
})

test('agent Markdown renders local file URLs and rejects remote file hosts', () => {
  assert.match(renderMarkdown('[read](file:///tmp/report.md:12)'), /href="file:\/\/\/tmp\/report\.md:12"/)
  assert.doesNotMatch(renderMarkdown('[read](file://remote.example/tmp/report.md)'), /<a /)
})

test('에이전트 마크다운은 링크를 클릭 가능한 앵커로 그린다', () => {
  const html = renderMarkdown('[파일](/home/me/work/app.ts:12) [웹](https://example.com) [앵커](#sec)')
  assert.match(html, /href="\/home\/me\/work\/app\.ts:12"/)
  assert.match(html, /target="_blank"/)
  assert.match(html, /data-agent-document-link=""[^>]*class="mew-agent-document-tag"/)
  assert.doesNotMatch(html, /href="https:\/\/example\.com"[^>]*mew-agent-document-tag/)
  assert.doesNotMatch(html, /href="#sec"[^>]*mew-agent-document-tag/)
})

test('streaming cache churn retains hot answers and skips oversized cache entries', t => {
  const render = t.mock.method(MarkdownIt.prototype, 'render')
  const hot = '자주 여는 **답변**'
  for (let i = 0; i < 220; i++) {
    renderMarkdown(hot)
    renderMarkdown(`스트리밍 청크 ${i}`)
  }
  assert.equal(render.mock.calls.filter(call => call.arguments[0] === hot).length, 1)
  const large = 'large-answer '.repeat(50_000)
  assert.equal(renderMarkdown(large), renderMarkdown(large))
  assert.equal(render.mock.calls.filter(call => call.arguments[0] === large).length, 2)
})

test('cached agent Markdown still escapes raw HTML and unsafe links', () => {
  const text = '<script>alert(1)</script>\n\n[unsafe](javascript:alert(1))'
  const html = renderMarkdown(text)
  assert.doesNotMatch(html, /<script|href="javascript:/)
  assert.match(html, /&lt;script&gt;/)
  assert.equal(renderMarkdown(text), html)
})

test('memoized Markdown keeps translated code controls and each table copy source', () => {
  const text = '```js\nconst value = 1\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n| C | D |\n| - | - |\n| 3 | 4 |'
  const korean = renderMarkdown(text, 'ko')
  const english = renderMarkdown(text, 'en')
  assert.match(korean, /aria-label="코드 복사"/)
  assert.doesNotMatch(english, /aria-label="코드 복사"/)
  assert.match(korean, /data-mew-copy="const value = 1/)
  assert.match(korean, /data-mew-copy="\| A \| B \|\n\| - \| - \|\n\| 1 \| 2 \|"/)
  assert.match(korean, /data-mew-copy="\| C \| D \|\n\| - \| - \|\n\| 3 \| 4 \|"/)
  assert.equal(renderMarkdown(text, 'ko'), korean)
})

test('command blocks distinguish shell instructions, prompts, output and source code', () => {
  assert.equal(commandFromAgentCode('npm run dev\n', 'bash'), 'npm run dev')
  assert.equal(commandFromAgentCode('npm install\nnpm run dev\n', ''), 'npm install\nnpm run dev')
  assert.equal(commandFromAgentCode('npm run dev', 'text'), 'npm run dev')
  assert.equal(commandFromAgentCode('$ npm install\n$ npm run dev\n', 'console'), 'npm install\nnpm run dev')
  assert.equal(commandFromAgentCode('# start\n$ npm run dev', 'sh'), '# start\nnpm run dev')
  assert.equal(commandFromAgentCode('$ npm run dev\nserver ready', 'bash'), null)
  assert.equal(commandFromAgentCode('npm run dev', 'python'), null)
  assert.equal(commandFromAgentCode('const x = 1', ''), null)
  assert.equal(commandFromAgentCode('server ready', 'console'), null)
  assert.equal(commandFromAgentCode('# only a comment', 'sh'), null)
  assert.equal(commandFromAgentCode('  \n', 'bash'), null)
  assert.equal(commandFromAgentCode('echo "<script>&"\necho done', 'BASH'), 'echo "<script>&"\necho done')
})

test('run controls are opt-in, translated, escaped and cached by availability', () => {
  const source = '```bash\necho "<script>&"\n```'
  const plain = renderMarkdown(source, 'en')
  const enabled = renderMarkdown(source, 'en', 'enabled')
  const disabled = renderMarkdown(source, 'en', 'disabled')
  assert.doesNotMatch(plain, /data-mew-run|data-mew-terminal/)
  assert.match(enabled, /data-mew-terminal="echo &quot;&lt;script&gt;&amp;&quot;"[\s\S]*data-mew-run=/)
  assert.match(renderMarkdown(source, 'ko', 'disabled'), /aria-label="새 터미널에 입력" disabled/)
  assert.match(enabled, /data-mew-run="echo &quot;&lt;script&gt;&amp;&quot;"/)
  assert.match(enabled, /aria-label="Run command"/)
  assert.match(enabled, /data-mew-copy="echo &quot;&lt;script&gt;&amp;&quot;\n"/)
  assert.match(disabled, /aria-label="Run command" disabled/)
  assert.doesNotMatch(enabled, / disabled/)
  assert.match(renderMarkdown(source, 'ko', 'enabled'), /aria-label="명령 실행"/)
  assert.equal(renderMarkdown(source, 'en', 'enabled'), enabled)
  assert.doesNotMatch(renderMarkdown('```python\nprint(1)\n```', 'en', 'enabled'), /data-mew-run/)
  assert.match(renderMarkdown('    npm run dev', 'en', 'enabled'), /data-mew-run="npm run dev"/)
})
