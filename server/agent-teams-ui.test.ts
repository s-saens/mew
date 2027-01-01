import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'
import type { AgentTeamConfig, AgentTeamRun } from '../shared/agent-teams.ts'

const root = path.resolve(import.meta.dirname, '..')

async function buildFixtureHtml() {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {setUiLocale} from '@mew/ui/i18n-core';
import {AgentSessionGrid} from '${root}/src/components/agent-session-grid.tsx';
import {AgentTeamPickerPopup, teamRunHeadline} from '${root}/src/components/agent-team-panel.tsx';
import {AgentTeamSessionView} from '${root}/src/components/agent-team-session-view.tsx';
import {AgentGuidanceButton} from '${root}/src/components/agent-guidance-settings.tsx';
import {AgentTeamGlyph} from '${root}/src/components/agent-team-icons.tsx';
import {createSessionStore} from '${root}/src/utils/agent-session-items.ts';
setUiLocale('ko');
const store = createSessionStore();
const queues = createSessionStore();

function Fixture() {
  const [teams, setTeams] = React.useState([]);
  const [runs, setRuns] = React.useState([]);
  const [tabs, setTabs] = React.useState([
    { id: 'tab-1', runtime: 'claude', label: 'Claude', title: 'Existing Session', cwd: '/ws/demo' },
  ]);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [surface, setSurface] = React.useState(null);
  const [addedAgent, setAddedAgent] = React.useState(0);

  React.useEffect(() => {
    fetch('/api/agent-teams').then(r => r.json()).then(d => setTeams(d.teams || []));
    fetch('/api/agent-teams/runs').then(r => r.json()).then(d => setRuns(d.runs || []));
  }, []);

  const teamsById = Object.fromEntries(teams.map(t => [t.id, t]));
  const runsByTab = {};
  for (const run of runs) {
    if (!run.tabId) continue;
    (runsByTab[run.tabId] ||= []).push(run);
  }
  const infos = {
    'tab-1': { busy: false, awaitingApproval: false, sessionId: 's1', backgroundTasks: 0 },
  };
  for (const tab of tabs) {
    if (!tab.teamId) continue;
    const list = (runsByTab[tab.id] || []).slice().sort((a, b) => a.startedAt - b.startedAt);
    const latest = list.at(-1);
    if (!latest) continue;
    const busy = list.some(r => r.state === 'running');
    const awaitingApproval = list.some(r => r.state === 'waiting_approval');
    infos[tab.id] = {
      sessionId: tab.id,
      busy,
      awaitingApproval,
      backgroundTasks: 0,
      card: {
        sessionId: tab.id,
        busy,
        awaitingApproval,
        backgroundTasks: 0,
        question: latest.task,
        answer: latest.state === 'running' ? teamRunHeadline(latest) : (latest.finalSummary || latest.error || ''),
        outcome: latest.state === 'succeeded' ? 'done' : latest.state === 'failed' ? 'failed' : null,
      },
    };
  }

  const openTab = surface ? tabs.find(t => t.id === surface.id) : null;

  return <div className="relative flex h-screen w-screen flex-col bg-surface-deep text-ink">
    <div data-agent-added-count={addedAgent} className="sr-only">{addedAgent}</div>
    <div className="flex h-9 shrink-0 items-center justify-end border-b border-edge bg-surface-deep px-2">
      <AgentGuidanceButton workspacePath="/ws/demo" onOpenFile={() => {}} />
    </div>
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <AgentSessionGrid
        tabs={tabs}
        workspacePath="/ws/demo"
        queues={queues}
        infos={infos}
        store={store}
        savedItems={() => null}
        openId={surface?.id ?? null}
        composingId={surface?.mode === 'composer' ? surface.id : null}
        adding={false}
        addingTeam={pickerOpen}
        teamsById={teamsById}
        teamRuns={runs}
        onOpen={id => { setPickerOpen(false); setSurface({ id, mode: 'chat' }); }}
        onCompose={id => setSurface(prev => prev?.id === id && prev?.mode === 'composer' ? null : { id, mode: 'composer' })}
        onDismissComposer={() => setSurface(null)}
        onClose={id => { setTabs(prev => prev.filter(t => t.id !== id)); setSurface(prev => prev?.id === id ? null : prev); }}
        onRename={(id, title) => setTabs(prev => prev.map(t => t.id === id ? { ...t, label: title, renamed: true } : t))}
        onReorder={() => {}}
        onAdd={() => setAddedAgent(c => c + 1)}
        onAddTeam={() => { setSurface(null); setPickerOpen(true); }}
      />

      {surface?.mode === 'chat' && openTab && <>
        <div data-agent-popup-backdrop className="mew-popup-backdrop absolute inset-0" onClick={() => setSurface(null)} />
        <div data-agent-popup-tabs role="tablist" className="absolute inset-x-2 top-2 z-10 flex items-center gap-1.5">
          {tabs.map((tab, idx) => (
            <button key={tab.id} type="button" role="tab" data-agent-popup-tab={tab.id} aria-selected={tab.id === openTab.id}
              onClick={() => setSurface({ id: tab.id, mode: 'chat' })}
              className="flex h-7 items-center gap-1.5 rounded-full border border-edge bg-surface px-2 text-xs text-ink">
              {tab.teamId && <AgentTeamGlyph icon={teamsById[tab.teamId]?.icon ?? tab.teamIcon} size={13} />}
              <span>{idx + 1}</span>
              {tab.id === openTab.id && <span>{tab.title || tab.label}</span>}
            </button>
          ))}
        </div>
      </>}

      {openTab?.teamId && (
        <div data-agent-session-host={surface.mode} className={surface.mode === 'chat' ? 'absolute inset-x-2 bottom-2 top-12 z-[1]' : 'pointer-events-none absolute inset-0 z-[1]'}>
          <AgentTeamSessionView
            tabId={openTab.id}
            teamId={openTab.teamId}
            team={teamsById[openTab.teamId] ?? null}
            teams={teams}
            runs={runsByTab[openTab.id] || []}
            workspacePath="/ws/demo"
            cwd="/ws/demo"
            project="demo"
            tree={[]}
            focusedFilePath={null}
            view={surface.mode}
            popup={surface.mode === 'chat'}
            active
            visible
            worktreeSupported
            onDismiss={() => setSurface(null)}
            onRunStarted={run => setRuns(prev => [run, ...prev.filter(r => r.runId !== run.runId)])}
            onRunUpdated={next => setRuns(prev => prev.map(r => r.runId === next.runId ? next : r))}
            onRunsCleared={tid => setRuns(prev => prev.filter(r => r.tabId !== tid))}
            onSwitchTeam={nextTeam => setTabs(prev => prev.map(t => t.id === openTab.id ? { ...t, teamId: nextTeam.id, teamIcon: nextTeam.icon, label: nextTeam.name } : t))}
            onOpenFile={() => {}}
          />
        </div>
      )}

      {pickerOpen && <>
        <div data-agent-popup-backdrop className="mew-popup-backdrop absolute inset-0" onClick={() => setPickerOpen(false)} />
        <AgentTeamPickerPopup
          teams={teams}
          onTeamsChanged={setTeams}
          onSelectTeam={team => {
            const tab = { id: 'team-tab-' + (tabs.length + 1), label: team.name, cwd: '/ws/demo', teamId: team.id, teamIcon: team.icon };
            setTabs(prev => [...prev, tab]);
            setPickerOpen(false);
            setSurface({ id: tab.id, mode: 'chat' });
          }}
          onClose={() => setPickerOpen(false)}
        />
      </>}
    </div>
  </div>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`

  const bundle = await build({
    input: 'virtual:agent-teams.tsx',
    write: false,
    platform: 'browser',
    onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) },
    output: { format: 'iife', codeSplitting: false },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'fixture',
      async resolveId(id, importer) {
        if (id === 'virtual:agent-teams.tsx') return id
        if (id.endsWith('.css')) return 'virtual:style'
        if (id.endsWith('?raw')) {
          const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true })
          if (resolved) return `${resolved.id}?raw`
        }
      },
      async load(id) {
        if (id === 'virtual:agent-teams.tsx') return source
        if (id === 'virtual:style') return ''
        if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const componentFiles = chunk.moduleIds.filter(id => id.endsWith('.tsx') &&
    (id.startsWith(path.join(root, 'src/')) || id.startsWith(path.join(root, 'packages/'))))
  const content = await Promise.all(componentFiles.map(file => fs.readFile(file, 'utf8')))
  const compiler = await compile(await fs.readFile(path.join(root, 'src/index.css'), 'utf8'), { base: path.join(root, 'src'), onDependency() {} })
  const overlayCss = await fs.readFile(path.join(root, 'src/components/overlay-layers.css'), 'utf8')
  const css = compiler.build([...new Set([source, ...content].join('\n').match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))]) + '\n' + overlayCss
  return `<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>${chunk.code}</script></body></html>`
}

test('Agent Team picker opens unified chat session cells, visual builder edits icon/role/topology, multi-turn team chat renders live teamwork, and Agent Settings manages teams', { timeout: 90_000 }, async t => {
  const html = await buildFixtureHtml()
  const browser = await connectTestBrowser()
  t.after(() => browser.close())

  for (const width of [1100, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, locale: 'ko-KR' })
    page.setDefaultTimeout(6000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))

    let teams: AgentTeamConfig[] = []
    let runs: AgentTeamRun[] = []
    let seq = 0

    await page.route('http://mew.test/**', async route => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.pathname.startsWith('/api/agent-runtimes/') && url.pathname.endsWith('/models')) {
        return route.fulfill({ json: { models: [{ modelId: 'sonnet', name: 'Claude Sonnet' }], efforts: [] } })
      }
      if (url.pathname === '/api/fs/agent-guidance') {
        return route.fulfill({
          json: {
            path: '/data/agent-guidance.md',
            content: '# Guidance',
            instructions: '',
            revision: 'r1',
            capacityRetry: { delaySeconds: 30, maxRetries: 20 },
            settings: {
              commit: 'inherit', commitLanguage: 'en', language: 'inherit', detail: 'concise',
              subagents: 'inherit', debugger: 'enabled', testing: 'required', codeQuality: 'required',
              documentation: 'required', decisionRecords: 'required', workRecords: 'required',
              documentWriting: 'required', documentStructure: 'required', documentDescriptions: 'required',
              documentLinks: 'required', documentChecks: 'required',
            },
          },
        })
      }
      if (url.pathname === '/api/agent-teams' && req.method() === 'GET') {
        return route.fulfill({ json: { teams } })
      }
      if (url.pathname === '/api/agent-teams' && req.method() === 'POST') {
        const body = req.postDataJSON()
        const team: AgentTeamConfig = { id: `team-${++seq}`, createdAt: Date.now(), updatedAt: Date.now(), ...body }
        teams = [team, ...teams]
        return route.fulfill({ status: 201, json: { team } })
      }
      if (url.pathname.match(/^\/api\/agent-teams\/[^/]+$/) && req.method() === 'DELETE') {
        const teamId = url.pathname.split('/')[3]
        teams = teams.filter(item => item.id !== teamId)
        return route.fulfill({ json: { ok: true } })
      }
      if (url.pathname === '/api/agent-teams/runs' && req.method() === 'GET') {
        return route.fulfill({ json: { runs } })
      }
      if (url.pathname.match(/^\/api\/agent-teams\/[^/]+\/run$/) && req.method() === 'POST') {
        const teamId = url.pathname.split('/')[3]
        const team = teams.find(item => item.id === teamId)!
        const body = req.postDataJSON()
        const priorForTab = runs.filter(r => r.tabId && r.tabId === body.tabId)
        const turnIndex = priorForTab.length + 1
        const isFirstPipeline = team.mode === 'pipeline' && turnIndex === 1
        const run: AgentTeamRun = {
          runId: `run-${++seq}`,
          tabId: body.tabId,
          turnIndex,
          teamId: team.id,
          teamName: team.name,
          teamIcon: team.icon,
          mode: team.mode,
          account: 'owner@example.com',
          workspacePath: body.workspacePath,
          cwd: `${body.workspacePath}/.worktrees/_pool/slot-1`,
          slotId: 'slot-1',
          task: body.task,
          state: isFirstPipeline ? 'waiting_approval' : 'succeeded',
          currentStepIndex: 0,
          steps: team.mode === 'pipeline'
            ? team.members.map((m, i) => ({
              id: `step-${seq}-${i + 1}`, memberId: m.id, memberName: m.name, kind: 'stage',
              runtime: m.runtime, modelId: m.modelId, permission: m.permission, task: body.task,
              state: isFirstPipeline ? (i === 0 ? 'succeeded' : 'pending') : 'succeeded',
              summary: i === 0 ? 'Plan complete' : 'Implemented and reviewed',
              startedAt: Date.now() - 2000,
              finishedAt: isFirstPipeline && i > 0 ? undefined : Date.now(),
            }))
            : [
              {
                id: `lead-${seq}`, memberId: team.lead!.id, memberName: team.lead!.name, kind: 'lead',
                runtime: team.lead!.runtime, modelId: team.lead!.modelId, permission: team.lead!.permission,
                task: body.task, state: 'succeeded', summary: 'Lead synthesized results',
                toolCount: 2,
                tools: [
                  { id: `lt-${seq}-1`, title: 'mcp__mew-team__team_list_members', kind: 'other', status: 'completed' },
                  {
                    id: `lt-${seq}-2`,
                    title: 'mcp__mew-team__team_dispatch',
                    kind: 'other',
                    status: 'completed',
                    display: { summary: team.members[0].name, query: 'Inspect files' },
                  },
                ],
                startedAt: Date.now() - 3000, finishedAt: Date.now(),
              },
              {
                id: `dispatch-${seq}-1`, memberId: team.members[0].id, memberName: team.members[0].name, kind: 'dispatch',
                runtime: team.members[0].runtime, modelId: team.members[0].modelId, permission: team.members[0].permission,
                task: 'Inspect files', state: 'succeeded', summary: 'Found target modules', changedFiles: ['src/auth.ts'],
                toolCount: 2,
                tools: [
                  {
                    id: `wt-${seq}-1`,
                    title: 'Edit',
                    kind: 'edit',
                    status: 'completed',
                    display: { path: `${body.workspacePath}/src/auth.ts`, diff: { added: 18, removed: 4 } },
                  },
                  {
                    id: `wt-${seq}-2`,
                    title: 'rm -rf tmp',
                    kind: 'execute',
                    status: 'failed',
                    denied: true,
                    display: { command: 'rm -rf tmp' },
                  },
                ],
                startedAt: Date.now() - 2500, finishedAt: Date.now() - 1000,
              },
            ],
          finalSummary: isFirstPipeline ? undefined : `Turn ${turnIndex}: **Done**`,
          startedAt: Date.now() - 3000,
          updatedAt: Date.now(),
          finishedAt: isFirstPipeline ? undefined : Date.now(),
        }
        runs = [run, ...runs]
        return route.fulfill({ status: 201, json: { run } })
      }
      if (url.pathname.match(/^\/api\/agent-teams\/runs\/[^/]+\/resume$/) && req.method() === 'POST') {
        const runId = url.pathname.split('/')[4]
        runs = runs.map(run => run.runId !== runId ? run : {
          ...run,
          state: 'succeeded',
          steps: run.steps.map(step => ({ ...step, state: 'succeeded', summary: step.summary ?? 'Done', finishedAt: Date.now() })),
          finalSummary: 'All stages **succeeded**',
          finishedAt: Date.now(),
        })
        return route.fulfill({ json: { run: runs.find(r => r.runId === runId) } })
      }
      if (url.pathname.match(/^\/api\/agent-teams\/sessions\/[^/]+\/runs$/) && req.method() === 'DELETE') {
        const tabId = url.pathname.split('/')[4]
        runs = runs.filter(r => r.tabId !== tabId)
        return route.fulfill({ json: { ok: true, cleared: 1 } })
      }
      return route.fulfill({ contentType: 'text/html', body: html })
    })

    try {
      await page.goto('http://mew.test/')
      // Both halves live inside the single trailing grid cell.
      const lastCell = page.locator('[data-agent-session-grid] ul > li:last-child')
      const addAgent = lastCell.locator('[data-agent-session-add]')
      const addTeam = lastCell.locator('[data-agent-team-add]')
      await addAgent.waitFor()
      await addTeam.waitFor()

      await addAgent.click()
      assert.equal(await page.locator('[data-agent-added-count]').getAttribute('data-agent-added-count'), '1')

      // 1. Open panel-internal Team Picker popup.
      await addTeam.click()
      const picker = page.locator('[data-agent-team-picker]')
      await picker.waitFor()
      assert.equal(await picker.locator('select').count(), 0, 'must not render native <select>')
      assert.equal(await picker.evaluate(el => el.scrollWidth <= el.clientWidth), true, `no horizontal overflow at ${width}px`)

      // 2. Create a custom Coordinator team with icon, name, role, and added worker.
      await picker.locator('[data-team-create-button]').click()
      const editor = picker.locator('[data-agent-team-editor]')
      await editor.waitFor()
      await editor.locator('[data-team-icon-trigger]').click()
      await editor.locator('[data-team-icon-option="rocket"]').click()
      await editor.getByLabel('팀 이름').fill('Launch Squad')
      await editor.getByLabel('팀 역할').fill('Ship features quickly with parallel research and builds.')
      await editor.locator('[data-team-mode-option="coordinator"]').click()
      await editor.locator('[data-team-topology="coordinator"]').waitFor()
      await editor.locator('[data-team-node="lead"]').waitFor()
      await editor.locator('[data-team-add-member]').click()
      assert.equal(await editor.locator('select').count(), 0, 'team editor uses SelectField, not native <select>')
      assert.equal(await editor.evaluate(el => el.scrollWidth <= el.clientWidth), true, `no editor overflow at ${width}px`)
      await editor.locator('[data-team-save-button]').click()
      await picker.getByText('Launch Squad', { exact: true }).waitFor()

      // 3. Also create a Sequential Pipeline team via template fill.
      await picker.locator('[data-team-create-button]').click()
      await picker.locator('[data-team-template-fill="pipeline"]').click()
      await picker.locator('[data-team-topology="pipeline"]').waitFor()
      await picker.locator('[data-team-save-button]').click()
      const pipelineOption = picker.locator('[data-agent-team-option]').filter({ hasText: '계획 → 구현 → 리뷰' }).first()
      await pipelineOption.waitFor()

      // 4. Click the pipeline team -> creates a Team Session cell & opens unified Conversation Popup with tabs!
      await pipelineOption.click()
      await picker.waitFor({ state: 'detached' })

      const teamChat = page.locator('[data-agent-team-session]')
      await teamChat.waitFor()
      await page.locator('[data-agent-popup-tabs]').waitFor()
      assert.equal(await page.locator('[data-agent-popup-tab]').count(), 2, 'existing Claude tab + new Team tab appear in the same tab strip')
      await teamChat.locator('[data-team-empty-card]').waitFor()

      // 5. Send Turn 1 in the Team Chat composer -> shows pipeline nodes & inline approval bar.
      const composerInput = teamChat.locator('[data-agent-composer-editor] [contenteditable="true"]')
      await composerInput.click()
      await page.keyboard.type('Implement OAuth login')
      await teamChat.locator('[data-agent-send]').click()

      await teamChat.locator('[data-team-flow="pipeline"]').waitFor()
      const approvalBar = teamChat.locator('[data-team-approval-bar]')
      await approvalBar.waitFor()
      await approvalBar.getByLabel('승인 메모').fill('Proceed carefully')
      await approvalBar.locator('[data-team-approve-button]').click()
      await teamChat.locator('[data-team-final-answer]').filter({ hasText: 'All stages succeeded' }).waitFor()
      assert.equal(await teamChat.evaluate(el => el.scrollWidth <= el.clientWidth), true)

      // 6. Send Turn 2 (follow-up message in the same conversation!).
      await composerInput.click()
      await page.keyboard.type('Now add Google icon')
      await teamChat.locator('[data-agent-send]').click()
      await teamChat.locator('[data-team-turn]').nth(1).waitFor()
      await teamChat.locator('[data-team-final-answer]').nth(1).filter({ hasText: 'Turn 2: Done' }).waitFor()

      // 7. Switch the session's team to Coordinator via the composer team badge & run a 3rd turn showing Head + Worker tree and per-member tool inspector.
      await teamChat.locator('[data-team-composer-badge]').click()
      await page.getByRole('menuitemcheckbox', { name: 'Launch Squad' }).click()
      await composerInput.click()
      await page.keyboard.type('Audit auth endpoints')
      await teamChat.locator('[data-agent-send]').click()
      const coordFlow = teamChat.locator('[data-team-flow="coordinator"]')
      await coordFlow.waitFor()
      // Click Lead -> expands collaboration body, shows standby worker roster, and opens structured tool log.
      await coordFlow.locator('[data-team-step^="lead-"]').click()
      await coordFlow.locator('[data-team-tool-list^="lead-"]').waitFor()
      await coordFlow.getByText('팀원 목록 확인').waitFor()
      await coordFlow.locator('[data-team-standby-roster]').waitFor()
      // Click dispatched Worker -> shows per-tool diff, file chip, and denied permission badge.
      await coordFlow.locator('[data-team-step^="dispatch-"]').click()
      const workerTools = coordFlow.locator('[data-team-tool-list^="dispatch-"]')
      await workerTools.waitFor()
      await workerTools.getByText('src/auth.ts').waitFor()
      await workerTools.getByText('+18').waitFor()
      await workerTools.getByText('권한 거부').waitFor()
      assert.equal(await teamChat.evaluate(el => el.scrollWidth <= el.clientWidth), true, `no inspector overflow at ${width}px`)

      // 8. Dismiss popup -> Team Session sits as a native numbered card in the grid!
      await page.locator('[data-agent-popup-backdrop]').click({ position: { x: 4, y: 4 } })
      await teamChat.waitFor({ state: 'detached' })
      const teamSessionCard = page.locator('[data-agent-session-card][data-agent-session-team-card]')
      await teamSessionCard.waitFor()
      assert.equal(await teamSessionCard.locator('[data-agent-session-number]').textContent(), '2')

      // 9. Clicking the card's message icon activates floating Composer Mode for the Team Session.
      await teamSessionCard.locator('[data-agent-session-compose]').click()
      await page.locator('[data-agent-session-host="composer"] [data-agent-team-session]').waitFor()
      assert.equal(await teamSessionCard.getAttribute('data-highlighted'), 'true')

      // 10. Open Agent Settings -> Agent Teams tab manages saved teams.
      await page.getByRole('button', { name: '에이전트 기본 지침', exact: true }).click()
      const settingsDialog = page.getByRole('dialog', { name: '에이전트 기본 지침' })
      await settingsDialog.waitFor()
      await settingsDialog.getByRole('button', { name: '에이전트 팀', exact: true }).click()
      await settingsDialog.locator('[data-team-settings-row]').filter({ hasText: 'Launch Squad' }).waitFor()
      assert.equal(await settingsDialog.locator('select').count(), 0)

      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
})
