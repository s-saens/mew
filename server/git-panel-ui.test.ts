import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import type { Locator } from 'playwright-core'
import { connectTestBrowser } from './test-browser.ts'
import { installLiveFixture } from './live-ui-fixture.ts'

const root = path.resolve(import.meta.dirname, '..'), require = createRequire(`${root}/package.json`)

test('Git opens only the current project, migrates saved tabs, docks and preserves drafts', { timeout: 90_000 }, async () => {
  const files = ['src/components/git-diff-editor.tsx', 'src/components/git-diff-view.tsx', 'src/components/git-changes-menu.tsx', 'src/components/EditorPane.tsx', 'src/components/TabBar.tsx', 'src/components/git-panel.tsx', 'src/components/GitWorkbench.tsx', 'src/components/git-workbench-tabs.tsx', 'src/components/scope-toggle-styles.ts', 'src/components/git-commit-composer.tsx', 'src/components/git-branch-picker.tsx', 'packages/ui/src/select-field.tsx', 'packages/ui/src/ConfirmDialog.tsx', 'packages/ui/src/dialog-frame.tsx', 'src/components/github-account.tsx', 'src/components/DockWorkspace.tsx']
  const content = (await Promise.all(files.map((file) => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const source = `
import React,{useCallback,useEffect,useRef,useState} from '${require.resolve('react')}';
import {createRoot} from '${require.resolve('react-dom/client')}';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {DockWorkspace,DockPanel} from '${root}/src/components/DockWorkspace.tsx';
import {useTabs} from '${root}/src/hooks/useTabs.ts';
import {gitDiffTabPath} from '${root}/src/utils/git-diff-tabs.ts';
import {EditorPane} from '${root}/src/components/EditorPane.tsx';
import {GitPanel} from '${root}/src/components/git-panel.tsx';
import {gitWorkbenchScreenKey} from '${root}/src/utils/git-workbench-navigation.ts';
import {useWorkspacePanelDismissals} from '${root}/src/hooks/use-panel-dismissals.ts';
import {WORKSPACE_PANEL_IDS} from '${root}/src/utils/mobile-panel-stack.ts';
import {dispatchFocusedShortcut} from '${root}/packages/shortcuts/src/focusedShortcutScope.ts';
const originalFetch=window.fetch.bind(window);
window.fetch=(input,init)=>{
  if(window.remoteStream&&String(input).startsWith('/api/git/remote?')) {
    return Promise.resolve(new Response(new ReadableStream({start(controller){
      window.gitStreamPush=text=>controller.enqueue(new TextEncoder().encode(text));
      window.gitStreamClose=()=>controller.close();
    }}),{headers:{'Content-Type':'application/x-ndjson'}}));
  }
  return originalFetch(input,init);
};
window.notices=[];
function Fixture(){
  const editor=useTabs('.workspace',()=>{},()=>{},'git-fixture');
  const noop=()=>{};
  const [dock,setDock]=useState(JSON.parse(localStorage.getItem('fixture:dock')||'null'));
  const [git,setGit]=useState(JSON.parse(localStorage.getItem('fixture:git')||'null'));
  const [workspacePath,setWorkspacePath]=useState('/fixture');window.setGitWorkspace=setWorkspacePath;
  const [open,setOpen]=useState(true),[foreground,setForeground]=useState('git');
  const [screen,setScreen]=useState({kind:'graph'}),[desktop,setDesktop]=useState(innerWidth>=768);
  useEffect(()=>{const query=matchMedia('(min-width: 768px)'),update=()=>setDesktop(query.matches);query.addEventListener('change',update);return()=>query.removeEventListener('change',update)},[]);
  const [next,setNext]=useState(0),[previous,setPrevious]=useState(0),[close,setClose]=useState(0);
  const ref=useRef(null);
  const saveDock=useCallback(value=>{setDock(value);localStorage.setItem('fixture:dock',JSON.stringify(value))},[]);
  const saveGit=useCallback(value=>{setGit(value);localStorage.setItem('fixture:git',JSON.stringify(value))},[]);
  const dismiss=()=>{setOpen(false);setForeground(null)};
  const back=useWorkspacePanelDismissals(Object.fromEntries(WORKSPACE_PANEL_IDS.map(id=>[id,{open:id==='git'&&open,close:dismiss}])),foreground,{
    enabled:!desktop,scope:'fixture',screens:{git:{key:gitWorkbenchScreenKey(screen),restore:()=>setScreen(screen)}},
    show:panel=>{setForeground(panel==='editor'?null:panel);if(panel==='git')setOpen(true)}
  });
  const backToGitList=()=>back({panel:'git',screen:{key:'graph',restore:()=>setScreen({kind:'graph'})}});
  useEffect(()=>{const key=event=>{if(event.ctrlKey&&event.key==='w'&&dispatchFocusedShortcut('closeTab',event)==='handled')event.preventDefault()};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)},[]);
  window.fixture={dock,git,screen,setOpen,setForeground,setNext,setPrevious,setClose,editor};
  return <div className="flex h-dvh flex-col bg-surface-deep text-ink">
    <header className="flex h-10 shrink-0 items-center gap-4 px-3"><button onClick={()=>{setOpen(true);setForeground('git')}}>Git 열기</button><button onClick={()=>setForeground(null)}>편집기 보기</button></header>
    <DockWorkspace apiRef={ref} value={dock} onChange={saveDock} onEditorDrop={()=>''} foreground={foreground}>
      <DockPanel id="editor:main" kind="editor">{editor.activePath ? <EditorPane pane={editor.panes[0]} role="owner" authEmail={null} project=".workspace" tree={[]} presence={{}} focused canCollaborate={false} isGuest={false} showSidebarButton={false} tocOpen={false} dropZone={null}
        registerHandle={noop} registerElement={noop} registerTabBar={noop} onFocus={noop} onActivate={editor.setActivePath} onPin={editor.pinTab} onCloseTab={editor.closeTab} onReorder={editor.reorderTabs} onSetViewMode={editor.setTabViewMode} onChangeContent={editor.updateTabContent}
        onOpenLink={noop} onOpenHistory={noop} onSetTocOpen={noop} onOpenSidebar={noop} onTabDragMove={noop} onTabDrop={noop}
        onOpenDiffFile={(project,path)=>{window.openedFile={project,path};editor.setActivePath(null);setForeground(null)}} /> : <><div className="h-9 shrink-0 border-b border-edge px-3 text-xs">README.md</div><textarea aria-label="편집기" className="h-full w-full bg-surface-deep p-3" defaultValue="문서 편집 중"/></>}</DockPanel>
      <GitPanel visible={open} initialState={git} workspacePath={workspacePath} onChange={saveGit} onRevealFile={(project,path)=>{window.revealedFile={project,path}}} onOpenWorktree={async path=>{window.openedWorktree=path}} navigation={{view:screen,onChange:setScreen,back:backToGitList}} onOpenDiff={target=>{window.openedDiff=target;editor.openFile(gitDiffTabPath(target),{preview:false,forceNewTab:true});setForeground(null)}} onNotice={message=>window.notices.push(message)} onClose={dismiss} onPanelFocus={()=>setForeground('git')} nextTabSignal={next} previousTabSignal={previous} closeTabSignal={close}/>
    </DockWorkspace>
  </div>
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:git.tsx', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{ name: 'fixture', resolveId(id) { if (id === 'virtual:git.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' }, async load(id) { if (id === 'virtual:git.tsx') return source; if (id === 'virtual:style') return ''; if (id.endsWith('?raw')) return 'export default ' + JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8')) } }] })
  const chunk = bundle.output.find((item) => item.type === 'chunk')
  assert.ok(chunk && chunk.type === 'chunk')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(6000)
    const errors: string[] = [], writes: string[] = [], reads: string[] = []
    let repositoryExists = true
    let externalCommit = false
    let graphBranchMode = false
    let repositoryBranch = 'main'
    let remoteFailure = false
    let workingFiles = Array.from({ length: 60 }, (_, index) => ({ path: index === 0 ? 'file.ts' : `src/components/long-directory-name/changed-file-${index}.tsx`, status: index % 2 ? '??' : 'M', currentIp: index < 2 }))
    let diffLine = 'new'
    let workingFailure = false
    let finishWorking = () => {}
    let delayWorking = false
    let liveReads = 0
    const stamp = Date.now()
    let displayedWorkspace = '/fixture'
    await installLiveFixture(page, async resource => {
      liveReads++
      if (delayWorking) await new Promise<void>(resolve => { finishWorking = resolve })
      if (workingFailure) throw new Error('상태 조회에 실패했습니다')
      if (resource.kind === 'git-diff') return { diff: workingFiles.some(file => file.path === resource.file) ? `diff --git a/file.ts b/file.ts\n--- a/file.ts\n+++ b/file.ts\n@@ -1 +1 @@\n-old\n+${diffLine}\n` : '', deleted: false }
      return {
        info: { repository: repositoryExists, workspace: displayedWorkspace, remotes: ['origin'], originUrl: 'https://github.com/owner/repo', branch: repositoryBranch, ahead: 0, behind: 0 },
        commits: Array.from({ length: 80 }, (_, index) => ({ hash: `abc12345${index}`, parents: index < 79 ? [`abc12345${index === 0 ? 2 : index + 1}`] : [], subject: index === 0 && externalCommit ? '외부 터미널에서 만든 새 커밋' : index === 0 ? '패널 작업: 긴 커밋 제목도 메타데이터를 밀어내지 않고 한 줄로 표시합니다' : `패널 작업 ${index}`, author: 'Tester with a long name', date: new Date(stamp - index * 3_600_000 - 10_000).toISOString(), refs: index === 0 ? ['main', 'tag: v1'] : [], branches: graphBranchMode ? index === 0 ? [{ name: 'main', ref: 'refs/heads/main', kind: 'local' }, { name: 'origin/remote-topic', ref: 'refs/remotes/origin/remote-topic', kind: 'remote' }] : index === 1 ? [{ name: 'feature/searchable', ref: 'refs/heads/feature/searchable', kind: 'local' }] : [] : [] })),
        workingTree: { files: workingFiles },
      }
    })
    const branchRequests: { action: string; ref: string; name?: string; workspace: string; path: string }[] = []
    let branchFailure = false
    let pauseBranch = false
    let branchStarted: (() => void) | null = null
    let finishBranch = () => {}
    let worktreeTarget: string | undefined
    const branchRefs = [
      { name: 'main', ref: 'refs/heads/main', kind: 'local' },
      { name: 'master', ref: 'refs/heads/master', kind: 'local' },
      { name: 'aaa/delete', ref: 'refs/heads/aaa/delete', kind: 'local' },
      { name: 'feature/searchable', ref: 'refs/heads/feature/searchable', kind: 'local' },
      { name: 'origin/remote-topic', ref: 'refs/remotes/origin/remote-topic', kind: 'remote' },
      { name: 'v1', ref: 'refs/tags/v1', kind: 'tag' },
    ]
    const branchInfo = () => ({ repository: repositoryExists, workspace: displayedWorkspace, remotes: ['origin'], originUrl: 'https://github.com/owner/repo', branch: repositoryBranch, ahead: 0, behind: 0 })
    const remoteRequests: unknown[] = []
    const discardRequests: { files: string[]; workspace: string; path: string }[] = []
    let discardFailure = false
    let finishRemote = () => {}
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('http://localhost:48974/**', async (route) => {
      const url = new URL(route.request().url()), p = url.pathname
      if (route.request().method() !== 'GET') writes.push(p)
      if (p.startsWith('/api/')) {
        if (p === '/api/git/discard') {
          assert.equal(url.searchParams.get('project'), '.workspace')
          const body = route.request().postDataJSON(); discardRequests.push(body)
          if (discardFailure) return route.fulfill({ status: 409, json: { error: 'Discard failed' } })
          workingFiles = workingFiles.filter(file => !body.files.includes(file.path))
          return route.fulfill({ json: { ok: true } })
        }
        if (p === '/api/git/branches') {
          if (route.request().method() === 'GET') { reads.push(url.pathname + url.search); return route.fulfill({ json: { branches: branchRefs } }) }
          const body = route.request().postDataJSON(); branchRequests.push(body)
          if (pauseBranch) {
            pauseBranch = false
            const pending = new Promise<void>(resolve => { finishBranch = resolve })
            branchStarted?.()
            branchStarted = null
            await pending
          }
          if (branchFailure) return route.fulfill({ status: 409, json: { error: 'Local changes would be overwritten' } })
          if (body.action === 'delete') {
            const index = branchRefs.findIndex(ref => ref.ref === body.ref)
            if (index >= 0) branchRefs.splice(index, 1)
            return route.fulfill({ json: branchInfo() })
          }
          if (worktreeTarget) return route.fulfill({ json: { ...branchInfo(), worktreePath: worktreeTarget } })
          repositoryBranch = body.action === 'create' ? body.name : body.ref.replace('refs/heads/', '').replace('refs/remotes/origin/', '')
          if (!branchRefs.some(ref => ref.ref === `refs/heads/${repositoryBranch}`)) branchRefs.push({ name: repositoryBranch, ref: `refs/heads/${repositoryBranch}`, kind: 'local' })
          return route.fulfill({ json: branchInfo() })
        }
        if (p === '/api/git/remote') {
          assert.equal(url.searchParams.get('project'), '.workspace')
          remoteRequests.push(route.request().postDataJSON())
          await new Promise<void>(resolve => { finishRemote = resolve })
          return route.fulfill(remoteFailure ? { status: 409, json: { error: 'Push rejected' } } : { json: { ok: true } })
        }
        reads.push(url.pathname + url.search)
        if (p === '/api/git/working-tree') {
          if (delayWorking) await new Promise<void>(resolve => { finishWorking = resolve })
          if (workingFailure) return route.fulfill({ status: 503, json: { error: 'Temporary Git read failure' } })
        }
        const payload = p === '/api/git-connections/github' ? { available: true, login: null, environmentToken: false, busy: false, job: null }
          : p === '/api/git/repositories' ? { repositories: url.searchParams.get('project') === 'docs' ? [{ path: '' }] : [{ path: '' }, { path: 'tools/a-very-long-repository-name-for-layout-checking' }] }
          : p === '/api/git/repository' ? { repository: repositoryExists, workspace: displayedWorkspace, remotes: ['origin'], originUrl: 'https://github.com/owner/repo', branch: repositoryBranch, ahead: 0, behind: 0 }
            : p === '/api/git/log' ? { commits: Array.from({ length: 80 }, (_, index) => ({ hash: `abc12345${index}`, parents: index < 79 ? [`abc12345${index === 0 ? 2 : index + 1}`] : [], subject: index === 0 && externalCommit ? '외부 터미널에서 만든 새 커밋' : index === 0 ? '패널 작업: 긴 커밋 제목도 메타데이터를 밀어내지 않고 한 줄로 표시합니다' : `패널 작업 ${index}`, author: 'Tester with a long name', date: new Date(Date.now() - index * 3_600_000 - 10_000).toISOString(), refs: index === 0 ? ['main', 'tag: v1'] : [] })) }
              : p === '/api/git/commit' ? { hash: 'abc123450', subject: 'fixture commit', body: '', author: 'Tester', email: 'test@example.com', date: new Date().toISOString(), files: workingFiles }
              : p.endsWith('/diff') ? { diff: `diff --git a/file.ts b/file.ts\n--- a/file.ts\n+++ b/file.ts\n@@ -1 +1 @@\n-old\n+${diffLine}\n` }
                : { files: workingFiles }
        return route.fulfill({ json: payload })
      }
      return route.fulfill(p === '/app.js' ? { contentType: 'text/javascript', body: chunk.code } : { contentType: 'text/html', body: `<!doctype html><html class="dark" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>` })
    })
    await page.addInitScript(() => {
      localStorage.setItem('mew:locale', 'ko')
      if (!localStorage.getItem('fixture:git')) localStorage.setItem('fixture:git', JSON.stringify({ tabs: [
        { project: 'docs', path: '' }, { project: '.workspace', path: 'tools/child' },
      ], activeId: 'stale-child' }))
    })
    await page.goto('http://localhost:48974/')
    let activePanelId = 'git'
    const panel = (id = activePanelId) => page.locator(`[data-dock-panel="${id}"]`)
    const bounds = async (locator: Locator) => { await locator.waitFor(); const box = await locator.boundingBox(); assert.ok(box); return box }
    const pick = async (name: string) => page.getByRole('button', { name, exact: true }).click()
    const screenshot = async (name: string) => {
      const dir = process.env.MEW_GIT_PANEL_SCREENSHOTS
      if (dir) { await fs.mkdir(dir, { recursive: true }); await page.screenshot({ path: path.join(dir, `${name}.png`) }) }
    }
    const historyTab = page.getByRole('tab', { name: '커밋기록', exact: true })
    const changesTab = page.getByRole('tab', { name: '변경사항', exact: true })
    const historyRegion = page.getByRole('region', { name: '커밋기록', exact: true })
    const changesRegion = page.getByRole('region', { name: '변경사항', exact: true })
    const composer = page.getByRole('form', { name: '커밋 작성' })
    const title = composer.getByLabel('커밋 제목', { exact: true })
    const description = composer.getByLabel('커밋 설명', { exact: true })
    const sendButton = composer.getByRole('button', { name: '전송', exact: true })
    const aiButton = composer.getByRole('button', { name: 'AI 자동 커밋', exact: true })
    const assertComposerActions = async () => {
      const card = composer.locator('[data-git-commit-input]')
      const [field, desc, send, ai, box, form] = await Promise.all([bounds(title), bounds(description), bounds(sendButton), bounds(aiButton), bounds(card), bounds(composer)])
      assert.ok(field.width > 0 && desc.width > 0 && field.y + field.height <= desc.y + 2, 'title sits above description inside the card')
      assert.ok(desc.y + desc.height <= send.y + 1, 'action bar sits below the description')
      assert.ok(ai.x + ai.width <= send.x && send.x + send.width <= box.x + box.width && box.x + box.width <= form.x + form.width, 'AI commit and Send appear in order inside the rounded composer card')
      assert.equal(ai.y, send.y, 'AI commit and Send align in the bottom action row')
      for (const action of [send, ai]) {
        assert.equal(action.width, 32)
        assert.equal(action.height, 32)
      }
    }
    const showHistory = async () => { await historyTab.click(); await historyRegion.waitFor() }
    const showChanges = async () => { await changesTab.click(); await changesRegion.waitFor() }
    await showHistory()
    assert.equal(await historyTab.getAttribute('aria-selected'), 'true')
    assert.equal(await changesTab.getAttribute('aria-selected'), 'false')
    assert.equal(await changesRegion.isVisible(), false)
    assert.equal(await composer.isVisible(), false, 'opening Commit history leaves the full view for past commits')
    await page.route('**/api/git/pulls?*', route => route.fulfill({ json: { repository: 'owner/repo', defaultBranch: 'main', mergeMethods: ['merge'], more: false, pulls: [] } }))
    const selectedTab = (name: string) => page.locator('[role="tab"][aria-selected="true"]').filter({ hasText: name }).waitFor()
    for (const [signal, name] of [['setNext', '변경사항'], ['setNext', 'PR'], ['setNext', '커밋기록'], ['setPrevious', 'PR'], ['setPrevious', '변경사항'], ['setPrevious', '커밋기록']]) {
      await page.evaluate(`window.fixture.${signal}(v=>v+1)`)
      await selectedTab(name)
    }
    assert.equal(await page.getByRole('heading', { name: '저장소 선택' }).count(), 0)
    assert.equal(await page.getByRole('button', { name: '새 Git 탭' }).count(), 0)
    assert.equal(await page.getByRole('button', { name: '저장소 목록' }).count(), 0)
    await page.getByRole('button', { name: 'GitHub 로그인', exact: true }).waitFor()
    const header = () => panel().locator('[data-dock-tab-bar]')
    assert.equal(await header().count(), 1)
    assert.equal(await header().getByRole('tab').count(), 0)
    assert.equal((await bounds(header())).height, 36)
    assert.equal(await header().getByText('Git', { exact: true }).count(), 0)
    const branchSlot = header().locator('[data-git-branch]')
    await branchSlot.getByRole('button', { name: '브랜치 선택', exact: true }).waitFor()
    assert.ok((await bounds(branchSlot)).x < (await bounds(header().locator('[data-git-controls]'))).x, 'branch picker occupies the left title position')
    await header().getByRole('button', { name: 'Git 닫기', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Git 닫기', exact: true }).count(), 1)
    assert.equal(await header().locator('[draggable="true"]').count(), 1)
    assert.equal(await page.getByRole('dialog').count(), 0)
    const origin = header().getByRole('link', { name: 'origin', exact: true })
    assert.equal(await origin.getAttribute('href'), 'https://github.com/owner/repo')
    assert.equal(await origin.getAttribute('target'), '_blank')
    assert.equal(await origin.getAttribute('rel'), 'noopener noreferrer')
    const pull = header().getByRole('button', { name: 'Pull', exact: true })
    const push = header().getByRole('button', { name: 'Push', exact: true })
    assert.equal((await bounds(pull)).width, 24)
    assert.equal((await bounds(push)).height, 24)
    assert.ok((await bounds(pull)).x < (await bounds(push)).x, 'pull precedes push in the title bar')
    const changes = page.locator('[data-git-scroll="changes"]')
    const history = page.locator('[data-git-scroll="history"]')
    const graphRows = history.locator('[data-git-commit]')
    assert.equal(await graphRows.first().locator('span').first().evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).fontSize), '13px')
    const firstGraph = graphRows.nth(0).locator('..').locator('svg').first()
    const branchGraph = graphRows.nth(1).locator('..').locator('svg').first()
    assert.equal(await firstGraph.locator('path').count(), 1, 'a branch tip has no phantom incoming line')
    assert.equal(await branchGraph.locator('circle').getAttribute('cx'), '18', 'new tips do not displace existing lanes')
    assert.deepEqual(await branchGraph.locator('path').evaluateAll(paths => paths.map(path => path.getAttribute('d'))), [
      'M 8 0 C 8 14, 8 14, 8 28',
      'M 18 14 C 18 14, 8 14, 8 28',
    ], 'pass-through and merging edges are drawn once with continuous boundaries')
    const historyHeader = historyRegion.locator(':scope > div').first()
    const historySearch = historyHeader.getByRole('searchbox', { name: '커밋 기록 검색', exact: true })
    const viewTabs = historyTab.locator('..')
    const assertFillsRow = async (control: Locator, row: Locator, name: string) => {
      await bounds(control)
      // Measure both boxes in one frame; the panel can still be resizing after a viewport change.
      const { controlBox, rowBox, leftPadding, rightPadding } = await control.evaluate((el, rowEl) => {
        const style = el.ownerDocument.defaultView!.getComputedStyle(rowEl!)
        return { controlBox: el.getBoundingClientRect().toJSON() as { x: number; width: number }, rowBox: rowEl!.getBoundingClientRect().toJSON() as { x: number; width: number }, leftPadding: parseFloat(style.paddingLeft), rightPadding: parseFloat(style.paddingRight) }
      }, await row.elementHandle())
      assert.ok(Math.abs(controlBox.x - rowBox.x - leftPadding) < 1, `${name} starts at the left padding`)
      assert.ok(Math.abs(rowBox.x + rowBox.width - controlBox.x - controlBox.width - rightPadding) < 1, `${name} fills the row to the right padding`)
    }
    await historySearch.fill('패널 작업 ?')
    assert.equal(await history.locator('[data-git-commit]').count(), 9)
    assert.equal(await history.locator('svg path').count(), 0, 'filtered history does not draw misleading connections')
    await historySearch.fill('ABC123451?')
    assert.equal(await history.locator('[data-git-commit]').count(), 10)
    await historySearch.fill('TESTER')
    assert.equal(await history.locator('[data-git-commit]').count(), 80)
    await historySearch.fill('tag: v?')
    assert.equal(await history.locator('[data-git-commit]').count(), 1)
    await history.locator('[data-git-commit]').first().click()
    const commitFile = page.locator('[data-git-file-button]:visible').first()
    await commitFile.waitFor()
    assert.deepEqual(await commitFile.evaluate(el => {
      const style = el.ownerDocument.defaultView!.getComputedStyle(el)
      return [style.paddingBlock, style.paddingInline, style.fontSize]
    }), ['6px', '8px', '12px'])
    await page.getByRole('button', { name: '뒤로 가기', exact: true }).click()
    await showHistory()
    assert.equal(await historySearch.inputValue(), 'tag: v?')
    await historySearch.fill('no-matching-commit')
    await history.getByRole('status').getByText('검색 결과가 없습니다', { exact: true }).waitFor()
    await historySearch.press('Escape')
    assert.equal(await historySearch.inputValue(), '')
    assert.equal(await panel().isVisible(), true)
    assert.ok(await history.locator('svg path').count() > 0)
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await assertFillsRow(viewTabs, viewTabs.locator('..'), 'Git tabs')
      const tabWidths = await viewTabs.getByRole('tab').evaluateAll(tabs => tabs.map(tab => tab.getBoundingClientRect().width))
      assert.equal(tabWidths.length, 3)
      assert.equal((await bounds(viewTabs)).height, 32)
      assert.equal((await bounds(historyTab)).height, 28)
      assert.ok(Math.max(...tabWidths) - Math.min(...tabWidths) < 1, 'all three tabs have equal widths')
      await assertFillsRow(historySearch.locator('..'), historyHeader, 'commit search')
      await historySearch.fill('*작업*')
      const searchBox = await bounds(historySearch)
      const historyHeaderBox = await bounds(historyHeader)
      assert.ok(searchBox.width > 0 && searchBox.x + searchBox.width <= historyHeaderBox.x + historyHeaderBox.width)
      await screenshot(`history-search-${width}-dark`)
      await page.locator('html').evaluate(el => el.classList.remove('dark'))
      await screenshot(`history-search-${width}-light`)
      await page.locator('html').evaluate(el => el.classList.add('dark'))
      await historyHeader.getByRole('button', { name: '검색 지우기', exact: true }).click()
      assert.equal(await historySearch.inputValue(), '')
      assert.equal(await historySearch.evaluate(el => el === el.ownerDocument.activeElement), true)
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    assert.equal(await page.getByText('프로젝트 루트', { exact: true }).count(), 0)
    const panelBox = await bounds(panel())
    assert.ok((await bounds(historyTab)).y >= (await bounds(header())).y + 36, 'view tabs start below the shared panel header')
    assert.ok((await bounds(historyRegion)).y >= (await bounds(historyTab)).y + (await bounds(historyTab)).height)
    const historyListBox = await bounds(history)
    assert.ok(Math.abs(historyListBox.y + historyListBox.height - panelBox.y - panelBox.height) < 2, 'history fills the space below its toolbar')
    await historyTab.press('ArrowRight')
    await changesRegion.waitFor()
    assert.equal(await changesTab.getAttribute('aria-selected'), 'true')
    assert.equal(await changesTab.evaluate(el => el === el.ownerDocument.activeElement), true)
    assert.equal(await historyRegion.isVisible(), false)
    await changesRegion.getByRole('form', { name: '커밋 작성' }).waitFor()
    assert.equal(await sendButton.isDisabled(), true, 'empty title cannot be sent')
    assert.equal(await sendButton.textContent(), '', 'send uses an icon without text')
    assert.equal(await composer.getByRole('button', { name: '닫기', exact: true }).count(), 0)
    assert.equal(await aiButton.getAttribute('type'), 'button', 'opening AI commit cannot submit the manual form')
    assert.equal(await aiButton.isEnabled(), true, 'AI commit is available with an empty manual title')
    await assertComposerActions()
    const composerBox = await bounds(composer)
    const fileListBox = await bounds(changes)
    assert.ok(Math.abs(fileListBox.y + fileListBox.height - composerBox.y - composerBox.height) < 2, 'the changed files continue behind the floating composer')
    assert.deepEqual(await composer.evaluate(el => { const style = el.ownerDocument.defaultView!.getComputedStyle(el); return [style.backgroundColor, style.borderTopWidth] }), ['rgba(0, 0, 0, 0)', '0px'], 'the composer has no bar of its own')
    assert.ok(Math.abs(composerBox.y + composerBox.height - panelBox.y - panelBox.height) < 2, 'composer stays at the panel bottom')
    const lastFileRow = changes.locator('[data-git-selection-row]').last()
    await lastFileRow.evaluate(el => el.scrollIntoView({ block: 'end' }))
    const lastFile = await bounds(lastFileRow)
    assert.ok(lastFile.y + lastFile.height <= composerBox.y + 1, 'the last file scrolls fully into view above the composer')
    assert.deepEqual(await bounds(composer), composerBox, 'scrolling changes leaves the composer fixed')
    await changes.evaluate(el => { el.scrollTop = 0 })
    assert.equal(await page.getByRole('button', { name: '커밋', exact: true }).count(), 0)
    const changesHeader = changesRegion.locator(':scope > div').first()
    assert.equal(await changesHeader.getByRole('button', { name: '새로고침', exact: true }).count(), 0)
    const discardButton = changesRegion.getByRole('button', { name: '선택한 변경사항 취소', exact: true })
    const changeSearch = changesRegion.getByRole('searchbox', { name: '변경 파일 검색', exact: true })
    const searchField = changeSearch.locator('..')
    const selectVisible = changesRegion.getByRole('checkbox', { name: '변경 파일 전체 선택', exact: true })
    const selectedCount = () => changesRegion.getByRole('status', { name: /개 선택/ }).textContent()
    const assertChangesToolbar = async (width: number) => {
      const [search, discard] = await Promise.all([bounds(changeSearch), bounds(discardButton)])
      assert.ok(search.width >= 24, 'search remains usable with the clear button visible')
      assert.ok(search.x + search.width <= discard.x && discard.x + discard.width <= width, 'Discard fits beside the file search')
      assert.ok(Math.abs((discard.y + discard.height / 2) - (search.y + search.height / 2)) <= 2, 'Discard aligns with the search field')
      assert.ok(discard.width >= 28 && discard.height >= 28, 'Discard leaves a usable hit target')
    }
    const assertExpandedSearch = async () => {
      assert.equal(await discardButton.count(), 0, 'Discard is hidden when no files are checked')
      const [search, toolbar, paddingRight] = await Promise.all([
        bounds(searchField),
        bounds(changesHeader),
        changesHeader.evaluate(el => parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).paddingRight)),
      ])
      assert.ok(Math.abs(toolbar.x + toolbar.width - paddingRight - search.x - search.width) < 1, 'search fills the space up to the toolbar padding')
      return search.width
    }
    const assertIconStyle = async (button: Locator, colorToken: string) => {
      const style = await button.evaluate((node, token) => {
        const document = node.ownerDocument
        const view = document.defaultView!
        const expected = document.createElement('span')
        expected.style.color = `var(${token})`
        node.append(expected)
        const expectedColor = view.getComputedStyle(expected).color
        expected.remove()
        const style = view.getComputedStyle(node)
        const svg = node.querySelector('svg')
        return {
          borderWidth: style.borderTopWidth,
          backgroundColor: style.backgroundColor,
          iconColor: svg && view.getComputedStyle(svg).color,
          expectedColor,
          iconWidth: svg?.getAttribute('width'),
          iconHeight: svg?.getAttribute('height'),
        }
      }, colorToken)
      assert.equal(style.borderWidth, '0px', 'secondary actions have no border')
      assert.equal(style.backgroundColor, 'rgba(0, 0, 0, 0)', 'secondary actions use a transparent background at rest')
      assert.equal(style.iconColor, style.expectedColor)
      assert.equal(style.iconWidth, '14')
      assert.equal(style.iconHeight, '14')
    }
    await assertChangesToolbar(1440)
    await assertIconStyle(discardButton, '--color-danger')
    await assertIconStyle(aiButton, '--color-ink-secondary')
    await changeSearch.fill('FILE.TS')
    assert.equal(await changes.getByRole('checkbox').count(), 1, 'plain search matches path fragments without case sensitivity')
    assert.equal(await selectedCount(), '2', 'filtering keeps hidden selections')
    await changeSearch.fill('changed-file-?.tsx')
    assert.equal(await changes.getByRole('checkbox').count(), 9, 'question mark matches one character')
    await changeSearch.fill('*.tsx')
    assert.equal(await changes.getByRole('checkbox').count(), 59, 'star matches nested paths')
    await selectVisible.check()
    assert.equal(await selectedCount(), '60')
    await selectVisible.uncheck()
    assert.equal(await selectedCount(), '1', 'deselecting results preserves the hidden file selection')
    assert.equal(await discardButton.isEnabled(), true, 'checked files hidden by the filter keep Discard available')
    await changes.getByRole('checkbox').first().check()
    await changes.locator('[data-git-file-button]').filter({ hasText: 'changed-file-1.tsx' }).dblclick()
    await page.locator('[data-git-diff-editor]').waitFor()
    assert.equal(await panel().locator('[data-git-diff-editor]').count(), 0)
    await page.evaluate('window.fixture.editor.setActivePath(null)')
    assert.equal(await changeSearch.inputValue(), '*.tsx', 'diff navigation keeps the filter')
    await changeSearch.fill('')
    const fileButtons = changes.locator('[data-git-file-button]')
    const highlights = changes.locator('[data-git-highlighted]')
    const checkedBefore = await changes.getByRole('checkbox', { checked: true }).count()
    await fileButtons.nth(0).click()
    assert.equal(await highlights.count(), 1)
    assert.equal(await fileButtons.nth(0).getAttribute('aria-pressed'), 'true')
    assert.equal(await page.locator('[data-git-diff-editor]').count(), 0, 'single click only highlights')
    await fileButtons.nth(2).click({ modifiers: ['Control'] })
    await fileButtons.nth(4).click({ modifiers: ['Meta'] })
    assert.equal(await highlights.count(), 3, 'Ctrl and Cmd add ordinary selection')
    await fileButtons.nth(2).click({ modifiers: ['Control'] })
    assert.equal(await highlights.count(), 2, 'Ctrl toggles ordinary selection off')
    await fileButtons.nth(5).click({ modifiers: ['Shift'] })
    assert.equal(await highlights.count(), 4, 'Shift uses the previous anchor and replaces the range')
    await fileButtons.nth(7).click({ modifiers: ['Control', 'Shift'] })
    assert.equal(await highlights.count(), 6, 'Ctrl+Shift adds the visible range')
    assert.equal(await changes.getByRole('checkbox', { checked: true }).count(), checkedBefore, 'ordinary selection never changes commit targets')
    await fileButtons.nth(4).click({ button: 'right' })
    const changesMenu = page.getByRole('menu', { name: '변경 파일 작업' })
    await changesMenu.waitFor()
    await screenshot('desktop-ordinary-selection-menu')
    const revealedPath = await fileButtons.nth(4).locator('span[title]').last().getAttribute('title')
    await changesMenu.getByRole('menuitem', { name: '탐색기에서 보기', exact: true }).click()
    assert.deepEqual(await changes.evaluate(el => (el.ownerDocument.defaultView as any).revealedFile), { project: '.workspace', path: revealedPath })
    await fileButtons.nth(4).click({ button: 'right' })
    assert.equal(await highlights.count(), 6, 'right click preserves the selected group')
    await changesMenu.getByRole('menuitem', { name: '커밋 대상에 포함', exact: true }).click()
    assert.equal(await changes.getByRole('checkbox', { checked: true }).count(), checkedBefore + 6)
    await fileButtons.nth(4).click({ button: 'right' })
    await changesMenu.getByRole('menuitem', { name: '커밋 대상에서 제외', exact: true }).click()
    assert.equal(await changes.getByRole('checkbox', { checked: true }).count(), checkedBefore)
    await fileButtons.nth(8).click({ button: 'right' })
    assert.equal(await highlights.count(), 1, 'right click on another file selects only that file')
    await page.keyboard.press('Escape')
    await changesMenu.waitFor({ state: 'hidden' })
    await fileButtons.nth(3).focus()
    await page.keyboard.press('Shift+F10')
    await changesMenu.waitFor()
    await page.keyboard.press('End')
    assert.equal(await changesMenu.getByRole('menuitem', { name: '취소 (Discard)', exact: true }).evaluate(el => el === el.ownerDocument.activeElement), true)
    await page.keyboard.press('Escape')
    await changesMenu.waitFor({ state: 'hidden' })
    // Shift ranges are based on visible search results.
    await changeSearch.fill('changed-file-?.tsx')
    await fileButtons.nth(0).click()
    await fileButtons.nth(2).click({ modifiers: ['Shift'] })
    assert.equal(await highlights.count(), 3)
    await changeSearch.fill('*.tsx')
    await screenshot('desktop-search-dark')
    await changeSearch.fill('no-matching-file.*')
    await changes.getByText('검색 결과가 없습니다.', { exact: true }).waitFor()
    assert.equal(await selectVisible.isEnabled(), false)
    await changeSearch.press('Escape')
    assert.equal(await changeSearch.inputValue(), '')
    assert.equal(await changes.getByRole('checkbox').count(), 60, 'Escape clears the filter without closing the panel')
    assert.equal(await changeSearch.evaluate(el => el.ownerDocument.activeElement === el), true)
    await screenshot('desktop-changes-dark')
    await page.locator('html').evaluate(el => el.classList.remove('dark'))
    await screenshot('desktop-changes-light')
    await page.setViewportSize({ width: 320, height: 720 })
    await changeSearch.fill('*.tsx')
    await assertChangesToolbar(320)
    await assertIconStyle(discardButton, '--color-danger')
    await assertComposerActions()
    const [mobileHistoryTab, mobileChangesTab] = await Promise.all([bounds(historyTab), bounds(changesTab)])
    assert.ok(mobileHistoryTab.x >= 0 && mobileHistoryTab.x + mobileHistoryTab.width <= mobileChangesTab.x)
    assert.ok(mobileChangesTab.x + mobileChangesTab.width <= 320, 'both view tabs fit a narrow viewport')
    await screenshot('mobile-changes-light')
    await changesRegion.getByRole('button', { name: '검색 지우기', exact: true }).click()
    assert.equal(await changeSearch.inputValue(), '')
    assert.equal(await changes.getByRole('checkbox').count(), 60)
    await page.locator('html').evaluate(el => el.classList.add('dark'))
    await screenshot('mobile-changes-dark')
    await page.setViewportSize({ width: 1440, height: 900 })
    await changeSearch.fill('*.tsx')
    await changes.evaluate(el => { el.scrollTop = 120 })
    const countBeforeSwitch = await selectedCount()
    await title.fill('Preserved title')
    await description.fill('Preserved description')
    await changesTab.press('ArrowLeft')
    await historyRegion.waitFor()
    assert.equal(await historyTab.getAttribute('aria-selected'), 'true')
    assert.equal(await historyTab.evaluate(el => el === el.ownerDocument.activeElement), true)
    assert.equal(await changesRegion.isVisible(), false)
    assert.equal(await composer.isVisible(), false)
    await historyTab.press('ArrowRight')
    await changesRegion.waitFor()
    assert.equal(await title.inputValue(), 'Preserved title')
    assert.equal(await description.inputValue(), 'Preserved description')
    assert.equal(await changeSearch.inputValue(), '*.tsx', 'changing tabs preserves the working-tree filter')
    assert.equal(await selectedCount(), countBeforeSwitch)
    assert.equal(await changes.evaluate(el => el.scrollTop), 120)
    await changeSearch.fill('')
    await changes.evaluate(el => { el.scrollTop = 0 })
    assert.equal(await aiButton.textContent(), '')
    await aiButton.hover()
    await page.getByRole('tooltip').filter({ hasText: 'AI 자동 커밋' }).waitFor()
    await page.mouse.move(0, 0)
    await page.getByRole('tooltip').waitFor({ state: 'hidden' })
    await title.fill('')
    await description.fill('')
    await screenshot('desktop-default')
    await page.locator('html').evaluate(el => el.classList.remove('dark'))
    await screenshot('desktop-light')
    await page.locator('html').evaluate(el => el.classList.add('dark'))
    const composerHandle = composer.getByRole('separator', { name: '입력창 높이 조절' })
    const composerCard = composer.locator('[data-git-commit-input]')
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('form')).resize"), 'none', 'native corner handle is removed')
    const [composerHandleBox, composerCardBox] = await Promise.all([bounds(composerHandle), bounds(composerCard)])
    assert.equal(composerHandleBox.height, 12, 'top boundary has the agent composer touch target')
    assert.ok(composerHandleBox.width > composerCardBox.width - 40 && composerHandleBox.width <= composerCardBox.width, 'the top card boundary resizes inside the rounded corners')
    const descriptionBefore = await bounds(page.getByLabel('커밋 설명'))
    const handleCenter = async () => {
      const box = await bounds(composerHandle)
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    const startHandle = await handleCenter()
    await page.mouse.move(startHandle.x, startHandle.y)
    await page.mouse.down()
    await page.mouse.move(startHandle.x, startHandle.y - 40, { steps: 4 })
    await page.mouse.up()
    assert.ok((await bounds(page.getByLabel('커밋 설명'))).height > descriptionBefore.height + 30, 'dragging the top boundary up grows the description')
    const resizedComposer = await bounds(composer)
    assert.ok(Math.abs(resizedComposer.y + resizedComposer.height - composerBox.y - composerBox.height) < 2, 'resizing keeps the bottom anchored')
    await page.mouse.move(startHandle.x, resizedComposer.y - 30)
    assert.equal((await bounds(composer)).height, resizedComposer.height, 'release stops resizing the composer')
    const resizedHandle = await handleCenter()
    await page.mouse.move(resizedHandle.x, resizedHandle.y)
    await page.mouse.down()
    await page.mouse.move(resizedHandle.x, resizedHandle.y + 40, { steps: 4 })
    await page.mouse.up()
    assert.ok(Math.abs((await bounds(composer)).height - composerBox.height) < 2, 'dragging down shrinks the composer')
    await composerHandle.focus()
    await page.keyboard.press('ArrowUp')
    assert.ok(Math.abs((await bounds(composer)).height - composerBox.height - 12) < 2, 'keyboard up grows by 12px')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('End')
    assert.equal(await composerHandle.getAttribute('aria-valuenow'), await composerHandle.getAttribute('aria-valuemax'))
    await page.keyboard.press('Home')
    assert.equal(await composerHandle.getAttribute('aria-valuenow'), await composerHandle.getAttribute('aria-valuemin'))
    const minimumComposer = await bounds(composer)
    const minHandle = await handleCenter()
    await page.mouse.move(minHandle.x, minHandle.y)
    await page.mouse.down()
    await page.mouse.move(minHandle.x, minHandle.y - (composerBox.height - minimumComposer.height), { steps: 4 })
    await page.mouse.up()
    const firstCheck = page.getByRole('checkbox', { name: 'file.ts 커밋에 포함', exact: true })
    assert.equal(await firstCheck.isChecked(), true)
    assert.equal(await changes.getByRole('checkbox', { checked: true }).count(), 2, 'only changes from the current IP are initially selected')
    assert.equal(await page.getByRole('checkbox', { name: '변경 파일 전체 선택' }).isChecked(), false)
    await page.getByRole('checkbox', { name: '변경 파일 전체 선택' }).check()
    await page.getByRole('checkbox', { name: '변경 파일 전체 선택' }).uncheck()
    const dragChecks = changes.getByRole('checkbox')
    const firstDragBox = await bounds(dragChecks.nth(0))
    const fourthDragBox = await bounds(dragChecks.nth(3))
    const selectionTouch = await page.context().newCDPSession(page)
    await selectionTouch.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    const selectionPoint = (box: { x: number; y: number; width: number; height: number }) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
    await selectionTouch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [selectionPoint(firstDragBox)] })
    await selectionTouch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [selectionPoint(fourthDragBox)] })
    await selectionTouch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [selectionPoint(firstDragBox)] })
    await selectionTouch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(100)
    assert.equal(await changes.getByRole('checkbox', { checked: true }).count(), 4, 'touch sweep selects skipped rows and preserves selection on revisiting and release')
    // Start from a checked row and sweep upward through checked and unchecked rows.
    await dragChecks.nth(1).uncheck()
    await selectionTouch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [selectionPoint(fourthDragBox)] })
    await selectionTouch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [selectionPoint(firstDragBox)] })
    await selectionTouch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [selectionPoint(fourthDragBox)] })
    await selectionTouch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForTimeout(100)
    assert.equal(await changes.getByRole('checkbox', { checked: true }).count(), 0, 'checked start deselects the range without reselecting unchecked or revisited rows')
    const changesDragBox = await bounds(changes)
    const bottomPoint = { x: firstDragBox.x + firstDragBox.width / 2, y: changesDragBox.y + changesDragBox.height - 2 }
    const visibleRows = Math.ceil(changesDragBox.height / 28)
    await selectionTouch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [selectionPoint(firstDragBox)] })
    await selectionTouch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [bottomPoint] })
    await page.waitForTimeout(700)
    assert.ok(await changes.evaluate(el => el.scrollTop) > 150, 'holding at the bottom scrolls without more pointer moves')
    assert.ok(await changes.getByRole('checkbox', { checked: true }).count() > visibleRows, 'newly exposed rows join the selection')
    await selectionTouch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    const stoppedScroll = await changes.evaluate(el => el.scrollTop)
    await page.waitForTimeout(100)
    assert.equal(await changes.evaluate(el => el.scrollTop), stoppedScroll, 'release stops automatic scrolling')
    const topPoint = { x: bottomPoint.x, y: changesDragBox.y + 2 }
    await selectionTouch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: bottomPoint.x, y: changesDragBox.y + 60 }] })
    await selectionTouch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [topPoint] })
    await page.waitForTimeout(250)
    assert.ok(await changes.evaluate(el => el.scrollTop) < stoppedScroll, 'holding at the top scrolls upward')
    await selectionTouch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
    const cancelledScroll = await changes.evaluate(el => el.scrollTop)
    await page.waitForTimeout(100)
    assert.equal(await changes.evaluate(el => el.scrollTop), cancelledScroll, 'cancellation stops automatic scrolling')
    await changes.evaluate(el => { el.scrollTop = 0 })
    await selectionTouch.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    await selectionTouch.detach()
    await page.getByRole('checkbox', { name: '변경 파일 전체 선택' }).check()
    await page.getByRole('checkbox', { name: '변경 파일 전체 선택' }).uncheck()
    await firstCheck.check()
    assert.equal(await page.getByRole('checkbox', { name: '변경 파일 전체 선택' }).evaluate(el => (el as unknown as { indeterminate: boolean }).indeterminate), true)
    await title.fill('selected draft')
    assert.equal(await sendButton.isEnabled(), true)
    await firstCheck.uncheck()
    assert.equal(await sendButton.isDisabled(), true, 'no selected files cannot be sent')
    await selectVisible.check()
    assert.equal(await changes.getByRole('checkbox', { checked: true }).count(), 60)
    await selectVisible.uncheck()
    await firstCheck.check()
    await changes.hover()
    await page.mouse.wheel(0, 250)
    await page.waitForFunction(`document.querySelector('[data-git-scroll="changes"]').scrollTop > 0`)
    const changeScroll = await changes.evaluate(el => el.scrollTop)
    await showHistory()
    assert.equal(await history.evaluate(el => el.scrollTop), 0)
    const rowBox = await bounds(graphRows.first())
    assert.equal(rowBox.height, 28)
    assert.equal(await history.locator('time').first().textContent(), '0분 전')
    assert.equal(await history.locator('time').nth(1).textContent(), '1시간 전')
    assert.equal(await history.locator('time').nth(24).textContent(), '1일 전')
    assert.equal(await history.evaluate(el => el.scrollWidth > el.clientWidth), false, 'long titles do not force horizontal scrolling')
    await history.hover({ position: { x: 48, y: 24 } })
    await page.mouse.wheel(0, 250)
    await page.waitForFunction(`document.querySelector('[data-git-scroll="history"]').scrollTop > 0`)
    const historyScroll = await history.evaluate(el => el.scrollTop)
    externalCommit = true
    repositoryBranch = 'external-branch'
    await history.getByText('외부 터미널에서 만든 새 커밋', { exact: true }).waitFor({ state: 'attached' })
    await branchSlot.getByText('external-branch', { exact: true }).waitFor()
    assert.equal(await history.evaluate(el => el.scrollTop), historyScroll, 'external commits preserve history scroll')
    externalCommit = false
    repositoryBranch = 'main'
    await showChanges()
    assert.equal(await title.inputValue(), 'selected draft')
    assert.equal(await firstCheck.isChecked(), true, 'external commits preserve file selection')
    assert.equal(await changes.evaluate(el => el.scrollTop), changeScroll, 'lists scroll independently')
    const originalFiles = workingFiles
    workingFiles = [...workingFiles.map((file, index) => index === 0 ? { ...file, status: 'MM' } : file), { path: 'external-new.ts', status: '??', currentIp: false }]
    await page.getByText('external-new.ts', { exact: true }).waitFor({ state: 'attached' })
    assert.equal(await firstCheck.isChecked(), true, 'automatic updates retain selected files')
    assert.equal(await page.getByRole('checkbox', { name: 'external-new.ts 커밋에 포함', exact: true }).isChecked(), false, 'new files are not silently selected')
    assert.equal(await changes.evaluate(el => el.scrollTop), changeScroll, 'automatic updates preserve scroll')
    await changes.locator('[title="MM"]').waitFor()
    workingFailure = true
    await page.getByText('상태 조회에 실패했습니다', { exact: true }).waitFor()
    assert.equal(await changes.getByRole('checkbox').count(), 61, 'a failed refresh retains the list')
    workingFailure = false
    workingFiles = originalFiles.slice(1)
    await firstCheck.waitFor({ state: 'detached' })
    assert.equal(await sendButton.isDisabled(), true, 'clean files leave the selection')
    assert.equal(await title.inputValue(), 'selected draft', 'automatic working-tree updates retain the draft')
    const preservedComposerHeight = await composerHandle.getAttribute('aria-valuenow')
    await showHistory()
    assert.equal(await history.evaluate(el => el.scrollTop), historyScroll, 'switching tabs retains history scroll')
    await history.evaluate(el => { el.scrollTop = 160 })
    workingFiles = originalFiles
    await showChanges()
    await firstCheck.waitFor()
    assert.equal(await firstCheck.isChecked(), false)
    await firstCheck.check()
    await changes.locator('[data-git-selection-row]').nth(6).getByRole('button', { name: 'diff 열기', exact: false }).click()
    await page.getByText('+new', { exact: true }).waitFor()
    await screenshot('desktop-editor-diff')
    const changesBeforeDiff = await changes.evaluate(el => el.scrollTop)
    const openedDiffPath = await page.evaluate<string>('window.openedDiff.file.path')
    assert.equal(await panel().locator('[data-git-diff-editor]').count(), 0, 'diff belongs to the editor panel')
    assert.ok(await page.locator('[data-dock-panel="editor:main"]').getByRole('tab').count())
    assert.equal(await page.evaluate('window.fixture.editor.activeTab.editable'), false)
    assert.equal(reads.some(url => url.startsWith('/api/file?') || url.startsWith('/api/rules?')), false, 'diff tabs never load file or rules APIs')
    diffLine = 'edited-again'
    await page.getByText('+edited-again', { exact: true }).waitFor()
    workingFiles = originalFiles.filter(file => file.path !== openedDiffPath)
    await page.getByText('표시할 변경 내용이 없습니다.', { exact: true }).waitFor()
    workingFiles = originalFiles
    diffLine = 'new'
    await page.getByText('+new', { exact: true }).waitFor()
    const preservedDiffTab = await page.evaluate<string>('window.fixture.editor.activePath')
    await page.evaluate('window.fixture.editor.setActivePath(null)')
    delayWorking = true
    const beforeSlow = liveReads
    await page.waitForTimeout(300)
    assert.ok(liveReads > beforeSlow)
    await page.waitForTimeout(100)
    const pendingReads = reads.filter(url => url.startsWith('/api/git/working-tree?')).length
    await page.waitForTimeout(2_200)
    assert.equal(reads.filter(url => url.startsWith('/api/git/working-tree?')).length, pendingReads, 'live updates do not poll HTTP')
    await header().getByRole('button', { name: 'Git 닫기', exact: true }).waitFor()
    await pick('Git 닫기')
    await panel().waitFor({ state: 'hidden' })
    delayWorking = false
    finishWorking()
    const hiddenReads = reads.filter(url => url.startsWith('/api/git/repository?') || url.startsWith('/api/git/log?')).length
    await page.waitForTimeout(2_200)
    assert.equal(reads.filter(url => url.startsWith('/api/git/repository?') || url.startsWith('/api/git/log?')).length, hiddenReads, 'closing Git stops its subscription while the visible editor diff stays subscribed')
    await pick('Git 열기')
    await page.evaluate(`window.fixture.editor.setActivePath(${JSON.stringify(preservedDiffTab)})`)
    await page.getByText('+new', { exact: true }).waitFor()
    await page.evaluate('window.fixture.editor.setActivePath(null)')
    await changesRegion.waitFor()
    assert.equal(await changes.evaluate(el => el.scrollTop), changesBeforeDiff, 'returning from diff preserves changes scroll')
    assert.equal(await firstCheck.isChecked(), true)
    await changes.evaluate(el => { el.scrollTop = 0 })
    assert.equal(await title.inputValue(), 'selected draft', 'diff and close/reopen preserve the draft')
    assert.equal(await composerHandle.getAttribute('aria-valuenow'), preservedComposerHeight, 'diff and close/reopen preserve the composer height')
    await showHistory()
    assert.equal(await history.evaluate(el => el.scrollTop), 160, 'returning from diff preserves history scroll')
    await history.evaluate(el => { el.scrollTop = 0 })
    await page.setViewportSize({ width: 320, height: 720 })
    assert.equal(await branchSlot.getByRole('button', { name: '브랜치 선택', exact: true }).isVisible(), true)
    assert.equal(await history.evaluate(el => el.scrollWidth > el.clientWidth), false)
    assert.equal((await bounds(graphRows.first())).height, 28)
    await screenshot('mobile-history-320')
    await page.setViewportSize({ width: 1440, height: 900 })
    await showChanges()
    await title.fill('KEEP DRAFT')
    await page.getByLabel('커밋 설명').fill('KEEP DESCRIPTION')
    await page.getByLabel('편집기', { exact: true }).fill('EDITOR STILL USABLE')
    assert.equal(await panel().isVisible(), true, 'outside clicks do not dismiss Git')
    await screenshot('desktop')

    const from = await bounds(header().locator('[draggable="true"]')), to = await bounds(panel('editor:main'))
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + from.width / 2 + 9, from.y + from.height / 2 + 9)
    await page.mouse.move(to.x + to.width / 2, to.y + to.height * .95, { steps: 12 })
    await page.locator('[data-dock-preview]').waitFor()
    await page.mouse.up()
    activePanelId = await page.evaluate<string>(`window.fixture.dock.tabs['git:'+JSON.stringify(['.workspace',''])] || 'git'`)
    await panel().waitFor()
    assert.equal(await page.getByLabel('커밋 제목', { exact: true }).inputValue(), 'KEEP DRAFT', 'dock move preserves draft')
    await pick('Git 닫기')
    await panel().waitFor({ state: 'hidden' })
    await pick('Git 열기')
    assert.equal(await page.getByLabel('커밋 제목', { exact: true }).inputValue(), 'KEEP DRAFT', 'panel reopen preserves draft')
    await page.evaluate('window.fixture.setNext(v=>v+1); window.fixture.setPrevious(v=>v+1)')
    assert.equal(await header().getByRole('tab').count(), 0, 'next/previous cannot reopen an old child repository')
    await page.reload()
    await changesRegion.waitFor()
    assert.equal(await changesTab.getAttribute('aria-selected'), 'true')
    assert.equal(await header().getByRole('tab').count(), 0)
    await showChanges()
    assert.equal(await title.inputValue(), '', 'reload does not restore drafts')

    await page.setViewportSize({ width: 390, height: 844 })
    activePanelId = 'git'
    await page.getByLabel('커밋 제목', { exact: true }).fill('MOBILE DRAFT')
    assert.equal((await bounds(header())).height, 36)
    assert.equal(await header().locator('[draggable="true"]').count(), 0, 'mobile follows the shared panel grip visibility')
    const mobileHeader = await bounds(header())
    const mobileBody = await bounds(page.locator('[data-dock-body="git"]'))
    assert.equal(mobileBody.y, mobileHeader.y + mobileHeader.height, 'mobile body does not cover the header')
    await assertComposerActions()
    await screenshot('mobile')
    await page.evaluate("document.documentElement.classList.remove('dark')")
    await screenshot('mobile-light')
    await showHistory()
    assert.equal(await composer.isVisible(), false)
    await showChanges()
    assert.equal(await title.inputValue(), 'MOBILE DRAFT', 'mobile tab switching preserves the draft')
    await page.evaluate("document.documentElement.classList.add('dark')")
    assert.equal(await page.evaluate('document.documentElement.scrollWidth > innerWidth'), false)
    const touch = await page.context().newCDPSession(page)
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    const touchComposer = await bounds(composer)
    const touchHandle = await handleCenter()
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touchHandle.x, y: touchHandle.y }] })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: touchHandle.x, y: touchHandle.y - 35 }] })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    assert.ok((await bounds(composer)).height > touchComposer.height + 30, 'touch drags the top boundary upward')
    const cancelComposer = await bounds(composer)
    const cancelHandle = await handleCenter()
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cancelHandle.x, y: cancelHandle.y }] })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
    await page.mouse.move(cancelHandle.x, cancelHandle.y + 50)
    assert.equal((await bounds(composer)).height, cancelComposer.height, 'cancelled touch does not keep resizing')
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    await touch.detach()
    await changes.getByRole('button', { name: 'file.ts diff 열기', exact: true }).click()
    await page.locator('[data-git-diff-editor]').waitFor()
    await pick('Git 열기')
    await changesRegion.waitFor()
    assert.equal(await title.inputValue(), 'MOBILE DRAFT')
    for (const action of ['pull', 'push', 'push'] as const) {
      remoteFailure = remoteRequests.length === 2
      const request = page.waitForRequest('**/api/git/remote?*')
      await (action === 'pull' ? pull : push).click()
      await request
      assert.equal(await pull.isDisabled(), true)
      assert.equal(await push.isDisabled(), true)
      finishRemote()
      await page.waitForFunction("!document.querySelector('button[aria-label=\"Pull\"]').disabled")
      assert.equal(await page.getByLabel('커밋 제목', { exact: true }).inputValue(), 'MOBILE DRAFT', 'remote operations preserve drafts')
    }
    await page.getByText('Push rejected', { exact: true }).waitFor()
    assert.deepEqual(remoteRequests, ['pull', 'push', 'push'].map(action => ({ path: '', action, workspace: '/fixture' })))
    await page.keyboard.press('Escape')
    assert.equal(await panel().isVisible(), true, 'Escape keeps the working panel open')
    await pick('Git 닫기')
    await panel().waitFor({ state: 'hidden' })
    await pick('Git 열기')
    await page.getByLabel('커밋 제목', { exact: true }).focus()
    await page.keyboard.press('Control+w')
    await panel().waitFor({ state: 'hidden' })
    await pick('Git 열기')
    assert.equal(await page.getByLabel('커밋 제목', { exact: true }).inputValue(), 'MOBILE DRAFT')
    await pick('Git 닫기')
    await panel().waitFor({ state: 'hidden' })
    await pick('Git 열기')
    assert.equal(await page.getByLabel('커밋 제목', { exact: true }).inputValue(), 'MOBILE DRAFT')
    assert.ok(reads.length > 0)
    assert.ok(reads.filter(raw => new URL(raw, 'http://fixture').pathname.startsWith('/api/git')).every(raw => { const url = new URL(raw, 'http://fixture'); return url.pathname !== '/api/git/repositories' && url.searchParams.get('project') === '.workspace' && (url.pathname === '/api/git-connections/github' || url.searchParams.get('path') === '') }), JSON.stringify(reads))
    const branchButton = header().getByRole('button', { name: '브랜치 선택', exact: true })
    assert.ok((await bounds(branchButton)).x < (await bounds(pull)).x, 'branch picker precedes pull and push')
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await branchButton.click()
      const branchPopup = page.getByRole('dialog', { name: '브랜치 선택', exact: true })
      const branchSearch = branchPopup.getByRole('combobox', { name: '브랜치 검색' })
      await branchPopup.getByRole('row', { name: 'main', exact: true }).waitFor()
      const box = await bounds(branchPopup)
      assert.ok(box.x >= 0 && box.x + box.width <= width, 'branch dropdown fits the viewport')
      assert.equal(await branchPopup.getByRole('row').count(), 5, 'tags are bases, not branch checkout entries')
      assert.deepEqual(await branchPopup.getByRole('row').allTextContents(), ['main', 'master', 'aaa/delete', 'feature/searchable', 'origin/remote-topic원격'])
      for (const name of ['main', 'master', 'origin/remote-topic']) assert.equal(await branchPopup.getByRole('button', { name: `브랜치 삭제: ${name}`, exact: true }).count(), 0)
      await branchSearch.fill('aaa')
      await branchSearch.press('ArrowRight')
      const deleteButton = branchPopup.getByRole('button', { name: '브랜치 삭제: aaa/delete', exact: true })
      assert.equal(await deleteButton.evaluate(el => el === el.ownerDocument.activeElement), true)
      await deleteButton.press('Enter')
      await branchPopup.getByText('브랜치를 삭제할까요?', { exact: true }).waitFor()
      assert.equal(await branchPopup.getByRole('button', { name: '취소', exact: true }).evaluate(el => el === el.ownerDocument.activeElement), true, 'deletion confirmation initially focuses Cancel')
      await screenshot(`branch-delete-${width}`)
      await branchPopup.getByRole('button', { name: '취소', exact: true }).click()
      assert.equal(branchRequests.length, 0, 'canceling deletion does not switch or delete a branch')
      await branchSearch.fill('SEARCHABLE')
      assert.equal(await branchPopup.getByRole('row').count(), 1)
      await branchSearch.fill('no-match')
      await branchPopup.getByText('브랜치가 없습니다', { exact: true }).waitFor()
      await branchSearch.fill('')
      await screenshot(`branch-picker-${width}-dark`)
      await page.locator('html').evaluate(el => el.classList.remove('dark'))
      await screenshot(`branch-picker-${width}-light`)
      await page.locator('html').evaluate(el => el.classList.add('dark'))
      await page.keyboard.press('Escape')
      await branchPopup.waitFor({ state: 'hidden' })
      assert.equal(await panel().isVisible(), true, 'Esc dismisses only the dropdown')
    }
    await branchButton.click()
    const branchPopup = page.getByRole('dialog', { name: '브랜치 선택', exact: true })
    const branchSearch = branchPopup.getByRole('combobox', { name: '브랜치 검색' })
    await branchPopup.getByRole('row', { name: 'main', exact: true }).waitFor()
    await branchSearch.fill('searchable')
    await branchSearch.press('Enter')
    await branchPopup.waitFor({ state: 'hidden' })
    await branchButton.getByText('feature/searchable', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('커밋 제목', { exact: true }).inputValue(), 'MOBILE DRAFT', 'branch switch preserves commit draft')
    pauseBranch = true
    const createStarted = new Promise<void>(resolve => { branchStarted = resolve })
    await branchButton.click()
    await branchPopup.getByRole('button', { name: '새 브랜치', exact: true }).click()
    await branchPopup.getByLabel('새 브랜치 이름', { exact: true }).fill('feature/new')
    const baseInput = branchPopup.getByRole('combobox', { name: '기준 브랜치·태그·커밋' })
    await baseInput.fill('v1')
    await page.getByRole('option', { name: 'tag: v1', exact: true }).click()
    await branchPopup.getByRole('button', { name: '생성 후 전환', exact: true }).click()
    await createStarted
    const branchOverlay = page.locator('[data-git-branch-overlay]')
    await branchOverlay.waitFor({ state: 'visible' })
    assert.ok((await branchOverlay.textContent())?.includes('브랜치 전환 중'))
    assert.ok((await branchOverlay.textContent())?.includes('feature/new'))
    finishBranch()
    await branchPopup.waitFor({ state: 'hidden' })
    await branchOverlay.waitFor({ state: 'hidden' })
    await branchButton.getByText('feature/new', { exact: true }).waitFor()
    assert.deepEqual(branchRequests.slice(0, 2), [
      { path: '', action: 'switch', ref: 'refs/heads/feature/searchable', workspace: '/fixture' },
      { path: '', action: 'create', ref: 'refs/tags/v1', name: 'feature/new', workspace: '/fixture' },
    ])
    await branchButton.click()
    assert.equal(await branchPopup.getByRole('button', { name: '브랜치 삭제: feature/new', exact: true }).isDisabled(), true, 'the current branch cannot be deleted')
    await branchPopup.getByRole('button', { name: '브랜치 삭제: aaa/delete', exact: true }).click()
    branchFailure = true
    await branchPopup.getByRole('button', { name: '삭제', exact: true }).click()
    await branchPopup.getByRole('alert').getByText('Local changes would be overwritten').waitFor()
    assert.equal(await branchPopup.isVisible(), true, 'failed deletion keeps the confirmation and error available')
    branchFailure = false
    await branchPopup.getByRole('button', { name: '삭제', exact: true }).click()
    await branchPopup.waitFor({ state: 'hidden' })
    assert.equal(repositoryBranch, 'feature/new', 'deletion never switches branches')
    assert.equal(branchRefs.some(ref => ref.name === 'aaa/delete'), false)
    await branchButton.click()
    await branchPopup.getByRole('row', { name: 'aaa/delete', exact: true }).waitFor({ state: 'detached' })
    await page.keyboard.press('Escape')
    branchFailure = true
    await branchButton.click()
    await branchPopup.getByRole('row', { name: 'main', exact: true }).click()
    await branchPopup.getByRole('alert').getByText('Local changes would be overwritten').waitFor()
    assert.equal(await branchPopup.isVisible(), true, 'failed switch keeps recovery controls open')
    assert.equal(await branchButton.textContent(), 'feature/new')
    await page.keyboard.press('Escape')
    branchFailure = false
    assert.equal(await page.getByLabel('커밋 제목', { exact: true }).inputValue(), 'MOBILE DRAFT')
    worktreeTarget = '/fixture/.worktrees/main'
    await branchButton.click()
    await branchPopup.getByRole('row', { name: 'main', exact: true }).click()
    await branchPopup.waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate('window.openedWorktree'), worktreeTarget)
    assert.equal(repositoryBranch, 'feature/new', 'worktree navigation does not switch the source branch')
    assert.equal(await page.getByLabel('커밋 제목', { exact: true }).inputValue(), 'MOBILE DRAFT')
    worktreeTarget = undefined
    const emitRemote = (event: unknown) => page.evaluate('window.gitStreamPush(' + JSON.stringify(JSON.stringify(event) + '\n') + ')')
    await page.evaluate('window.remoteStream=true')
    await push.click()
    await push.getByText('Push 중…', { exact: true }).waitFor()
    await emitRemote({ type: 'progress', progress: { phase: 'writing', percent: 68, current: 17, total: 25 } })
    await push.getByText('전송 68%', { exact: true }).waitFor()
    assert.equal(await push.isDisabled(), true)
    assert.equal(await aiButton.isDisabled(), true, 'AI commit waits while a Git operation is busy')
    await screenshot('push-progress-mobile-dark')
    await page.locator('html').evaluate(el => el.classList.remove('dark'))
    await screenshot('push-progress-mobile-light')
    await page.locator('html').evaluate(el => el.classList.add('dark'))
    await page.setViewportSize({ width: 1440, height: 900 })
    await screenshot('push-progress-desktop-dark')
    await page.locator('html').evaluate(el => el.classList.remove('dark'))
    await screenshot('push-progress-desktop-light')
    await page.locator('html').evaluate(el => el.classList.add('dark'))
    await page.setViewportSize({ width: 320, height: 900 })
    const pushBox = await bounds(push), closeBox = await bounds(header().getByRole('button', { name: 'Git 닫기', exact: true }))
    assert.ok(pushBox.x >= 0 && closeBox.x + closeBox.width <= 320, 'progress keeps toolbar controls inside a narrow viewport')
    assert.equal(await header().getByText('Git', { exact: true }).count(), 0, 'narrow panels also omit the static title')
    const pickerBox = await bounds(branchButton)
    assert.ok(pickerBox.x + pickerBox.width <= (await bounds(pull)).x, 'branch picker and remote controls do not overlap')
    await emitRemote({ type: 'progress', progress: { phase: 'waiting' } })
    await push.getByText('확인 중…', { exact: true }).waitFor()
    assert.equal(await push.getByText('완료', { exact: true }).count(), 0, '100% transfer is not success before server confirmation')
    await emitRemote({ type: 'complete' })
    await page.evaluate('window.gitStreamClose()')
    await push.getByText('완료', { exact: true }).waitFor()
    await screenshot('push-complete-mobile')
    assert.deepEqual(await page.evaluate('window.notices'), [], 'remote completion stays next to its button instead of adding a global toast')
    await push.getByText('완료', { exact: true }).waitFor({ state: 'hidden' })
    await push.click()
    await push.getByText('Push 중…', { exact: true }).waitFor()
    await emitRemote({ type: 'error', error: 'Remote rejected' })
    await page.evaluate('window.gitStreamClose()')
    await page.getByText('Remote rejected', { exact: true }).waitFor()
    assert.equal(await push.getByText('완료', { exact: true }).count(), 0)
    await push.click()
    await push.getByText('Push 중…', { exact: true }).waitFor()
    await page.evaluate('window.gitStreamClose()')
    await page.getByText('Git 진행 상황 연결이 끊겼습니다. 저장소 상태를 확인하세요.', { exact: true }).waitFor()
    assert.equal(await push.getByText('완료', { exact: true }).count(), 0, 'truncated stream never claims success or automatically replays push')
    await page.evaluate('window.remoteStream=false')
    await page.evaluate('window.fixture.editor.tabs.forEach(tab => window.fixture.editor.closeTab(tab.path))')
    repositoryExists = false; reads.length = 0
    await page.reload()
    await page.getByText('현재 프로젝트에 Git 저장소가 없습니다.', { exact: true }).waitFor()
    assert.equal(await pull.isDisabled(), true)
    assert.equal(await push.isDisabled(), true)
    await header().getByRole('button', { name: 'Git 닫기', exact: true }).waitFor()
    await pick('Git 닫기')
    await panel().waitFor({ state: 'hidden' })
    await pick('Git 열기')
    assert.equal(await page.getByRole('region', { name: '변경사항', exact: true }).count(), 0)
    assert.ok(reads.every(raw => ['/api/git/repository', '/api/git-connections/github'].includes(new URL(raw, 'http://fixture').pathname)), 'non-Git project never falls back to child or parent repositories')
    repositoryExists = true
    await pick('새로고침')
    await changesRegion.waitFor()
    await selectVisible.check()
    await title.fill('Send selected files')
    await description.fill('Commit from the title row')
    assert.equal(await sendButton.isEnabled(), true)
    await sendButton.hover()
    await page.getByRole('tooltip').filter({ hasText: '전송' }).waitFor()
    const commitRequest = page.waitForRequest('**/api/git/commit?*')
    await sendButton.click()
    const submitted = (await commitRequest).postDataJSON()
    assert.equal(submitted.title, 'Send selected files')
    assert.equal(submitted.description, 'Commit from the title row')
    assert.deepEqual(submitted.files, workingFiles.map(file => file.path))
    await page.waitForFunction(`document.querySelector('input[aria-label="커밋 제목"]')?.value === ''`)
    assert.equal(await composer.isVisible(), true, 'successful commit keeps the composer visible')
    assert.equal(await description.inputValue(), '')
    assert.deepEqual(writes, [...Array(3).fill('/api/git/remote'), ...Array(6).fill('/api/git/branches'), '/api/git/commit'], 'writes are intercepted by the fixture')
    await page.getByRole('checkbox', { name: '변경 파일 전체 선택' }).uncheck()
    const expandedMobileSearch = await assertExpandedSearch()
    await screenshot('mobile-changes-no-selection')
    await page.getByRole('checkbox', { name: `${workingFiles[0].path} 커밋에 포함`, exact: true }).check()
    const mobileSearch = await bounds(searchField)
    assert.ok(expandedMobileSearch - mobileSearch.width >= 28, 'mobile search gives space to Discard when a file is checked')
    const selectedPath = workingFiles[0].path
    await discardButton.click()
    const confirmation = page.getByRole('dialog')
    await confirmation.getByText('선택한 파일 1개의 변경사항을 취소할까요?', { exact: true }).waitFor()
    assert.equal(await discardButton.isDisabled(), true, 'Discard cannot be submitted twice')
    assert.ok((await confirmation.innerText()).includes(selectedPath))
    assert.equal(await confirmation.getByRole('button', { name: '취소', exact: true }).evaluate(el => el === el.ownerDocument.activeElement), true)
    assert.equal(discardRequests.length, 0)
    await screenshot('discard-confirm-mobile')
    await confirmation.getByRole('button', { name: '취소', exact: true }).click()
    assert.equal(discardRequests.length, 0)
    await discardButton.click()
    await page.keyboard.press('Escape')
    assert.equal(discardRequests.length, 0)
    discardFailure = true
    await discardButton.click()
    await confirmation.getByRole('button', { name: '변경사항 취소', exact: true }).click()
    await page.getByText('Discard failed', { exact: true }).waitFor()
    assert.equal(await page.getByRole('checkbox', { name: `${selectedPath} 커밋에 포함`, exact: true }).isChecked(), true)
    discardFailure = false
    await page.setViewportSize({ width: 1440, height: 900 })
    const desktopSearch = await bounds(searchField)
    await discardButton.click()
    await screenshot('discard-confirm-desktop')
    await confirmation.getByRole('button', { name: '변경사항 취소', exact: true }).click()
    await page.getByRole('checkbox', { name: `${selectedPath} 커밋에 포함`, exact: true }).waitFor({ state: 'hidden' })
    const expandedDesktopSearch = await assertExpandedSearch()
    assert.ok(expandedDesktopSearch - desktopSearch.width >= 28, 'desktop search reclaims space after discarding the only checked file')
    assert.deepEqual(discardRequests.at(-1), { path: '', workspace: '/fixture', files: [selectedPath] })
    assert.ok(workingFiles.length > 0, 'unselected changes remain')

    // Context Discard uses ordinary selection, even with no checked commit targets.
    await selectVisible.uncheck()
    await changes.evaluate(el => { el.scrollTop = 0 })
    const ordinaryPaths = await changes.locator('[data-git-file-button]').evaluateAll(buttons => buttons.slice(0, 2).map(button => button.querySelector('span.min-w-0')?.getAttribute('title')))
    const ordinaryButtons = changes.locator('[data-git-file-button]')
    await ordinaryButtons.nth(0).click()
    await ordinaryButtons.nth(1).click({ modifiers: ['Control'] })
    await ordinaryButtons.nth(0).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '취소 (Discard)', exact: true }).click()
    await confirmation.waitFor()
    await screenshot('desktop-ordinary-discard')
    assert.equal(await changes.getByRole('checkbox', { checked: true }).count(), 0)
    const beforeOrdinaryDiscard = discardRequests.length
    await confirmation.getByRole('button', { name: '취소', exact: true }).click()
    assert.equal(discardRequests.length, beforeOrdinaryDiscard)
    await ordinaryButtons.nth(0).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '취소 (Discard)', exact: true }).click()
    await confirmation.getByRole('button', { name: '변경사항 취소', exact: true }).click()
    await page.waitForFunction('!window.fixture.editor.activePath')
    assert.deepEqual(discardRequests.at(-1)?.files, ordinaryPaths)
    await changes.locator('[data-git-highlighted]').first().waitFor({ state: 'hidden' })

    await page.setViewportSize({ width: 390, height: 844 })
    const back = async () => { await page.evaluate('history.back()'); await page.waitForTimeout(100) }
    await pick('편집기 보기')
    await page.evaluate('window.fixture.editor.setActivePath(null)')
    await pick('Git 열기')
    await changes.locator('[data-git-file-button]').first().click({ button: 'right' })
    await page.getByRole('menu', { name: '변경 파일 작업' }).waitFor()
    await screenshot('mobile-ordinary-selection-menu')
    await page.keyboard.press('Escape')
    await changes.locator('[data-git-file-button]').first().dblclick()
    await page.locator('[data-git-diff-editor]').waitFor()
    assert.equal(await page.evaluate('window.fixture.screen.kind'), 'changes', 'Git stays on current changes while editor shows diff')
    const openedPath = await page.evaluate<string>('window.openedDiff.file.path')
    await screenshot('mobile-editor-diff')
    await back()
    await changes.waitFor()
    await branchButton.click()
    await branchPopup.waitFor()
    await back()
    await branchPopup.waitFor({ state: 'hidden' })
    await changes.locator('[data-git-selection-row]').first().getByRole('button', { name: 'diff 열기', exact: false }).click()
    await page.locator('[data-git-diff-editor]').waitFor()
    await pick('파일 열기')
    await page.getByLabel('편집기', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate('window.openedFile'), { project: '.workspace', path: openedPath })
    await back()
    await changes.waitFor()
    assert.equal(await changesTab.getAttribute('aria-selected'), 'true', 'browser Back restores the tab that opened the diff')
    await showHistory()
    await history.locator('[data-git-commit]').first().click()
    await page.waitForFunction("window.fixture.screen.kind === 'commit'")
    await page.locator('[data-dock-body="git"]').locator('[data-git-file-button]:visible').first().click()
    await page.locator('[data-git-diff-editor]').waitFor()
    assert.equal(await page.evaluate('window.openedDiff.source.kind'), 'commit')
    await back()
    await page.waitForFunction("window.fixture.screen.kind === 'commit'")
    // Reopen Git with the detail still active and a different panel as the last visit.
    await pick('편집기 보기')
    await page.locator('[data-git-diff-editor]').waitFor()
    await pick('Git 열기')
    await page.getByRole('button', { name: '뒤로 가기', exact: true }).waitFor()
    await pick('뒤로 가기')
    assert.equal(await page.evaluate('window.fixture.screen.kind'), 'graph')
    await historyRegion.waitFor()
    assert.equal(await historyTab.getAttribute('aria-selected'), 'true')
    await back()
    await page.locator('[data-git-diff-editor]').waitFor()

    // A direct list-to-detail visit also leaves the previous panel reachable with browser Back.
    await pick('Git 열기')
    await history.locator('[data-git-commit]').first().click()
    await pick('뒤로 가기')
    await historyRegion.waitFor()
    await back()
    await page.locator('[data-git-diff-editor]').waitFor()
    await pick('Git 열기')
    await historyRegion.waitFor()
    graphBranchMode = true
    await page.setViewportSize({ width: 1440, height: 900 })
    await history.evaluate(el => { el.scrollTop = 0 })
    const featureGraph = history.locator('circle[data-graph-branch][aria-label="브랜치 전환: feature/searchable"]').first()
    await featureGraph.waitFor()
    const featurePath = history.locator('path[data-graph-branch][aria-label="브랜치 전환: feature/searchable"]').first()
    const curvePoint = await featurePath.evaluate(el => {
      const path = el as typeof el & { getTotalLength(): number; getPointAtLength(distance: number): { x: number; y: number }; getScreenCTM(): { a: number; b: number; c: number; d: number; e: number; f: number } }
      const point = path.getPointAtLength(path.getTotalLength() / 2), matrix = path.getScreenCTM()
      return { x: matrix.a * point.x + matrix.c * point.y + matrix.e, y: matrix.b * point.x + matrix.d * point.y + matrix.f }
    })
    await page.mouse.move(curvePoint.x, curvePoint.y)
    await page.getByRole('tooltip', { name: 'feature/searchable', exact: true }).waitFor()
    await screenshot('graph-branch-hover-desktop')
    const graphRequestsBefore = branchRequests.length
    branchFailure = true
    await featureGraph.click()
    await page.getByRole('alert').filter({ hasText: 'Local changes would be overwritten' }).waitFor()
    assert.equal(repositoryBranch, 'feature/new', 'failed graph switching preserves the branch')
    assert.equal(await page.evaluate('window.fixture.screen.kind'), 'graph', 'graph clicks never open commit detail')
    branchFailure = false
    await featureGraph.focus()
    pauseBranch = true
    const graphSwitchStarted = new Promise<void>(resolve => { branchStarted = resolve })
    await featureGraph.press('Enter')
    await graphSwitchStarted
    await branchOverlay.waitFor({ state: 'visible' })
    assert.ok((await branchOverlay.textContent())?.includes('feature/searchable'))
    finishBranch()
    await branchOverlay.waitFor({ state: 'hidden' })
    await branchButton.getByText('feature/searchable', { exact: true }).waitFor()
    assert.equal(branchRequests.length, graphRequestsBefore + 2)
    assert.equal(branchRequests.at(-1)?.ref, 'refs/heads/feature/searchable')
    await featureGraph.press('Space')
    assert.equal(branchRequests.length, graphRequestsBefore + 2, 'activating the current branch is a no-op')
    const sharedGraph = history.locator('circle[data-graph-branch][aria-label="브랜치 전환: main, origin/remote-topic"]').first()
    await sharedGraph.click()
    assert.equal(branchRequests.length, graphRequestsBefore + 2, 'overlapping branch names ask for a target before switching')
    await page.getByRole('menuitem', { name: 'origin/remote-topic', exact: true }).click()
    await branchButton.getByText('remote-topic', { exact: true }).waitFor()
    assert.equal(branchRequests.at(-1)?.ref, 'refs/remotes/origin/remote-topic')
    await page.setViewportSize({ width: 390, height: 844 })
    await history.evaluate(el => { el.scrollTop = 0 })
    await sharedGraph.click()
    await screenshot('graph-branch-menu-mobile')
    await page.evaluate('window.openedWorktree = null')
    worktreeTarget = '/fixture/.worktrees/main'
    await page.getByRole('menuitem', { name: 'main', exact: true }).click()
    await page.waitForFunction('window.openedWorktree === "/fixture/.worktrees/main"')
    assert.equal(repositoryBranch, 'remote-topic', 'graph switching uses the existing worktree navigation path')
    await showChanges()
    await title.fill('Draft retained across worktrees')
    const beforeRootSwap = await bounds(composer)
    displayedWorkspace = '/fixture/.worktrees/topic'
    repositoryBranch = 'worktree-topic'
    await page.evaluate('window.setGitWorkspace("/fixture/.worktrees/topic")')
    await branchButton.getByText('worktree-topic', { exact: true }).waitFor()
    await showChanges()
    assert.equal(await title.inputValue(), 'Draft retained across worktrees')
    const afterRootSwap = await bounds(composer)
    assert.ok(Math.abs(beforeRootSwap.height - afterRootSwap.height) < 2, 'worktree reload preserves the composer size')
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
