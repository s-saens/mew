import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'
import type { GitAiCommitJob } from '../shared/git-ai-commit.ts'

const root = path.resolve(import.meta.dirname, '..')

test('AI Commit uses composer-style selectors, runs /commit directly, shows live progress, and preserves the manual composer on desktop/mobile', { timeout: 60_000 }, async () => {
  const source = `
import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {GitWorkbench} from '${root}/src/components/GitWorkbench.tsx';
localStorage.setItem('mew:locale','ko');
Object.defineProperty(crypto,'randomUUID',{value:undefined});
createRoot(document.getElementById('root')).render(<I18nProvider><div style={{height:'100dvh'}}><GitWorkbench project='.workspace' repositoryPath='' onNotice={()=>{}}/></div></I18nProvider>);`
  const bundle = await build({
    input: 'virtual:git-ai.tsx',
    write: false,
    platform: 'browser',
    onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) },
    output: { format: 'iife', codeSplitting: false },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'fixture',
      resolveId(id) { if (id === 'virtual:git-ai.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' },
      async load(id) {
        if (id === 'virtual:git-ai.tsx') return source
        if (id === 'virtual:style') return ''
        if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const files = [
    'src/components/GitWorkbench.tsx',
    'src/components/git-workbench-tabs.tsx',
    'src/components/git-commit-composer.tsx',
    'src/components/git-ai-commit-dialog.tsx',
    'src/components/agent-composer-choice.tsx',
    'src/components/agent-header-select.tsx',
    'src/components/agent-work-details.tsx',
    'src/components/panel-close-button.tsx',
    'packages/ui/src/dialog-frame.tsx',
  ]
  const content = (await Promise.all(files.map(file => fs.readFile(path.join(root, file), 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, locale: 'ko-KR' })
      page.setDefaultTimeout(6500)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      let job: GitAiCommitJob | null = null
      const history: GitAiCommitJob[] = []
      let starts = 0
      let commits = 0
      let failNextCodexModels = false
      let chosen = { runtime: '', modelId: '' }

      await page.route('http://localhost:48976/**', async route => {
        const request = route.request(), url = new URL(request.url()), p = url.pathname
        if (p === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (!p.startsWith('/api/')) return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${width === 390 ? '' : 'dark'}" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>` })
        if (p === '/api/workspace') return route.fulfill({ json: { path: '/workspace', docs: 'docs', docsPath: '/workspace/docs', projects: [] } })
        if (p === '/api/agent-task-bindings') return route.fulfill({ json: { bindings: {} } })
        if (p === '/api/agent-runtimes') {
          return route.fulfill({ json: { runtimes: [
            { id: 'claude', installed: true },
            { id: 'codex', installed: true },
          ] } })
        }
        if (p.endsWith('/models')) {
          if (p.includes('/codex/') && failNextCodexModels) {
            failNextCodexModels = false
            return route.fulfill({ status: 502, json: { error: 'Model lookup failed' } })
          }
          return route.fulfill({ json: { models: p.includes('/codex/') ? [
            { modelId: 'alpha[high]', name: 'Alpha Reasoning' },
            { modelId: 'beta[medium]', name: 'Beta General' },
          ] : [{ modelId: 'claude-test', name: 'Claude Test' }] } })
        }
        if (p.startsWith('/api/git/ai-commit')) {
          assert.equal(url.searchParams.get('project'), '.workspace')
          assert.equal(url.searchParams.get('workspace'), '/workspace')
          if (p.endsWith('/stop')) {
            job = { ...job!, state: 'cancelled', finishedAt: Date.now(), error: '커밋 작업을 취소했습니다' }
            return route.fulfill({ json: { ok: true } })
          }
          if (request.method() === 'POST') {
            starts++
            const body = request.postDataJSON()
            assert.deepEqual(body.files, ['file.ts', 'new.ts'])
            chosen = body.choice
            assert.match(body.id, /^[a-f0-9-]{36}$/)
            job = {
              mode: 'commit',
              runtime: chosen.runtime,
              phase: '커밋 실행',
              files: body.files,
              id: body.id,
              agentName: [chosen.runtime === 'claude' ? 'Claude Agent' : 'Codex', chosen.modelId].filter(Boolean).join(' · '),
              state: 'running',
              output: '',
              events: [],
              startedAt: Date.now(),
              truncated: false,
            }
            history.unshift(job)
          }
          return route.fulfill({ json: { job, history: history.map(item => item.id === job?.id ? job : item) } })
        }
        if (p === '/api/git/commit' && request.method() === 'POST') {
          const { title, description, files } = request.postDataJSON()
          assert.equal(title, '사용자가 확정한 제목')
          assert.equal(description, '사용자가 작성한 메시지')
          assert.deepEqual(files, ['file.ts', 'new.ts'])
          commits++
          return route.fulfill({ json: { hash: 'abc12345' } })
        }
        return route.fulfill({ json: p.endsWith('/repository') ? { repository: true, branch: 'main' } : p.endsWith('/log') ? { commits: [] } : { files: [{ path: 'file.ts', status: 'M' }, { path: 'new.ts', status: 'A' }, { path: 'excluded.ts', status: 'M' }] } })
      })

      const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
      const changesTab = page.getByRole('tab', { name: '변경사항', exact: true })
      const composer = page.getByRole('form', { name: '커밋 작성' })
      const title = composer.getByLabel('커밋 제목', { exact: true })
      const description = composer.getByLabel('커밋 설명', { exact: true })
      const verifyDraft = async () => {
        assert.equal(await title.inputValue(), '기존 초안')
        assert.equal(await description.inputValue(), '작성 중인 메시지')
      }

      await page.goto('http://localhost:48976/')
      await changesTab.waitFor()
      assert.equal(await changesTab.getAttribute('aria-selected'), 'true')
      await title.fill('기존 초안')
      await description.fill('작성 중인 메시지')
      await page.getByRole('checkbox', { name: 'file.ts 커밋에 포함' }).check()
      await page.getByRole('checkbox', { name: 'new.ts 커밋에 포함' }).check()
      await page.getByRole('checkbox', { name: 'excluded.ts 커밋에 포함' }).uncheck()

      await click('AI 자동 커밋')
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      assert.equal(await dialog.locator('select, datalist').count(), 0)
      await dialog.getByText('file.ts', { exact: true }).waitFor()
      await dialog.getByText('new.ts', { exact: true }).waitFor()

      const runtime = dialog.getByRole('combobox', { name: 'AI 커밋 에이전트', exact: true })
      await runtime.click()
      await page.getByRole('option', { name: 'Claude Agent', exact: true }).click()
      await click('커밋 실행')
      await dialog.waitFor({ state: 'hidden' })

      const overlay = page.locator('[data-git-ai-overlay]')
      await overlay.waitFor()
      await overlay.getByText('AI가 커밋하는 중', { exact: true }).waitFor()
      assert.equal(await changesTab.isDisabled(), true)
      assert.equal(await page.getByRole('tab', { name: '커밋기록', exact: true }).isDisabled(), true)
      if (process.env.MEW_GIT_AI_SCREENSHOTS) {
        await fs.mkdir(process.env.MEW_GIT_AI_SCREENSHOTS, { recursive: true })
        await page.screenshot({ path: path.join(process.env.MEW_GIT_AI_SCREENSHOTS, `overlay-${width}.png`) })
      }

      job = {
        ...job!,
        events: [
          { type: 'update', update: { sessionUpdate: 'plan', entries: [{ content: 'Inspect staged diff', status: 'completed' }, { content: 'Create logical commits', status: 'in_progress' }] } },
          { type: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Grouping file.ts and new.ts by feature.' } } },
          { type: 'update', update: { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'git diff -- file.ts', status: 'completed', kind: 'execute', display: { summary: 'Inspect git diff', command: 'git diff -- file.ts', exitCode: 0 } } },
        ],
      }
      await overlay.getByRole('button', { name: '진행 보기', exact: true }).click()
      await dialog.getByText('Claude Agent · 커밋 실행 중…', { exact: true }).waitFor()
      await dialog.locator('[data-agent-work-details]').waitFor()
      await dialog.getByText('Inspect git diff', { exact: false }).waitFor()
      await dialog.getByText('Create logical commits', { exact: false }).waitFor()

      await dialog.getByRole('button', { name: '닫기', exact: true }).click()
      await verifyDraft()
      assert.equal(starts, 1)
      assert.equal(commits, 0)
      await overlay.waitFor()

      await overlay.getByRole('button', { name: '진행 보기', exact: true }).click()
      await dialog.getByText('Claude Agent · 커밋 실행 중…', { exact: true }).waitFor()
      job = {
        ...job!,
        state: 'completed',
        finishedAt: Date.now(),
        events: [
          ...job!.events!,
          { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '두 파일을 `feat: 두 번째 작업`으로 커밋했습니다.' } } },
          { type: 'turn_end', stopReason: 'end_turn' },
        ],
        result: {
          commits: [{ hash: 'def123456789', title: 'feat: 두 번째 작업', description: '상세 설명', files: ['new.ts'] }],
          skipped: [],
        },
      }
      history[0] = job
      await dialog.getByText('Claude Agent · 자동 커밋 완료', { exact: true }).waitFor()
      await dialog.getByRole('paragraph').filter({ hasText: /^feat: 두 번째 작업$/ }).waitFor()
      await dialog.getByText('def1234', { exact: true }).waitFor()
      await dialog.locator('[data-git-ai-answer]').getByText('커밋했습니다', { exact: false }).waitFor()

      if (process.env.MEW_GIT_AI_SCREENSHOTS) {
        await fs.mkdir(process.env.MEW_GIT_AI_SCREENSHOTS, { recursive: true })
        await page.screenshot({ path: path.join(process.env.MEW_GIT_AI_SCREENSHOTS, `commits-${width}.png`) })
      }

      // Unselecting all files keeps completed result readable and disables rerun
      await dialog.getByRole('button', { name: '닫기', exact: true }).click()
      await overlay.waitFor({ state: 'hidden' })
      assert.equal(await changesTab.isDisabled(), false)
      await page.getByRole('checkbox', { name: 'file.ts 커밋에 포함' }).uncheck()
      await page.getByRole('checkbox', { name: 'new.ts 커밋에 포함' }).uncheck()
      await click('AI 자동 커밋')
      await dialog.getByRole('paragraph').filter({ hasText: /^feat: 두 번째 작업$/ }).waitFor()
      assert.equal(await dialog.getByRole('button', { name: '커밋 실행', exact: true }).isDisabled(), true)
      await dialog.getByRole('button', { name: '닫기', exact: true }).click()

      // Test composer-style runtime/model search, error retry, Escape behavior, and effort
      await page.getByRole('checkbox', { name: 'file.ts 커밋에 포함' }).check()
      await page.getByRole('checkbox', { name: 'new.ts 커밋에 포함' }).check()
      failNextCodexModels = true
      await click('AI 자동 커밋')
      await runtime.click()
      await page.getByRole('option', { name: 'Codex', exact: true }).click()
      await runtime.click()
      await page.keyboard.press('Escape')
      assert.equal(await dialog.isVisible(), true, 'Escape closes only the runtime dropdown')

      await dialog.getByRole('alert').filter({ hasText: '모델 목록을 불러오지 못했습니다' }).waitFor()
      await dialog.getByRole('button', { name: '다시 시도', exact: true }).click()
      await dialog.getByText('모델 목록을 불러오지 못했습니다', { exact: true }).waitFor({ state: 'hidden' })

      const model = dialog.getByRole('combobox', { name: 'AI 커밋 모델', exact: true })
      await model.click()
      const search = page.getByRole('combobox', { name: '검색', exact: true })
      await search.fill('reasoning')
      await page.getByRole('option', { name: 'Alpha Reasoning', exact: true }).waitFor()
      assert.equal(await page.getByRole('option', { name: 'Beta General', exact: true }).count(), 0)
      await page.getByRole('option', { name: 'Alpha Reasoning', exact: true }).click()
      assert.equal(await dialog.getByRole('combobox', { name: 'AI 커밋 사고', exact: true }).isVisible(), true)

      await click('커밋 실행')
      await dialog.waitFor({ state: 'hidden' })
      await overlay.waitFor()
      assert.deepEqual(chosen, { runtime: 'codex', modelId: 'alpha[high]' })

      await overlay.getByRole('button', { name: '진행 보기', exact: true }).click()
      await dialog.getByText('Codex · alpha[high] · 커밋 실행 중…', { exact: true }).waitFor()
      await click('작업 중단')
      await dialog.getByText('Codex · alpha[high] · 작업 중단됨', { exact: true }).waitFor()

      // Collapsible previous work history list
      const historyToggle = dialog.getByRole('button', { name: /이전 작업 히스토리/ })
      await historyToggle.waitFor()
      assert.equal(await historyToggle.getAttribute('aria-expanded'), 'false')
      await historyToggle.click()
      assert.equal(await historyToggle.getAttribute('aria-expanded'), 'true')
      const prevRow = dialog.getByRole('button', { name: /feat: 두 번째 작업/ })
      await prevRow.waitFor()
      assert.equal(await prevRow.getAttribute('aria-expanded'), 'false')
      await prevRow.click()
      assert.equal(await prevRow.getAttribute('aria-expanded'), 'true')
      await dialog.getByText('def1234', { exact: true }).waitFor()
      await prevRow.click()
      assert.equal(await prevRow.getAttribute('aria-expanded'), 'false')
      await historyToggle.click()
      assert.equal(await historyToggle.getAttribute('aria-expanded'), 'false')

      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await overlay.waitFor({ state: 'hidden' })
      await verifyDraft()

      const overflow = await page.evaluate(() => {
        const doc = globalThis as unknown as { document: { documentElement: { scrollWidth: number; clientWidth: number } } }
        return doc.document.documentElement.scrollWidth > doc.document.documentElement.clientWidth
      })
      assert.equal(overflow, false)
      assert.deepEqual(errors, [])

      await title.fill('사용자가 확정한 제목')
      await description.fill('사용자가 작성한 메시지')
      const send = composer.getByRole('button', { name: '전송', exact: true })
      if (width === 390) await title.press('Enter')
      else await send.click()
      await page.waitForFunction(`document.querySelector('input[aria-label="커밋 제목"]')?.value === ''`)
      assert.equal(commits, 1)
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
