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
import {AgentTeamPickerPopup, AgentTeamRunPopup} from '${root}/src/components/agent-team-panel.tsx';
import {createSessionStore} from '${root}/src/utils/agent-session-items.ts';
setUiLocale('ko');
const store = createSessionStore();
const queues = createSessionStore();
function Fixture() {
  const [teams, setTeams] = React.useState([]);
  const [runs, setRuns] = React.useState([]);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [openRunId, setOpenRunId] = React.useState(null);
  const [addedAgent, setAddedAgent] = React.useState(0);
  const tabs = [{ id: 'tab-1', runtime: 'claude', label: 'Claude', title: 'Existing Session' }];
  const infos = { 'tab-1': { busy: false, awaitingApproval: false, sessionId: 's1', backgroundTasks: 0 } };
  const openRun = runs.find(r => r.runId === openRunId) || null;
  React.useEffect(() => {
    fetch('/api/agent-teams').then(r => r.json()).then(d => setTeams(d.teams || []));
    fetch('/api/agent-teams/runs').then(r => r.json()).then(d => setRuns(d.runs || []));
  }, []);
  return <div className="relative flex h-screen w-screen flex-col bg-surface-deep text-ink">
    <div data-agent-added-count={addedAgent} className="sr-only">{addedAgent}</div>
    <AgentSessionGrid
      tabs={tabs}
      workspacePath="/ws/demo"
      queues={queues}
      infos={infos}
      store={store}
      savedItems={() => null}
      openId={null}
      composingId={null}
      adding={false}
      addingTeam={pickerOpen}
      teamRuns={runs}
      openTeamRunId={openRunId}
      onOpen={() => {}}
      onCompose={() => {}}
      onClose={() => {}}
      onRename={() => {}}
      onReorder={() => {}}
      onAdd={() => setAddedAgent(c => c + 1)}
      onAddTeam={() => { setOpenRunId(null); setPickerOpen(true); }}
      onOpenTeamRun={id => { setPickerOpen(false); setOpenRunId(id); }}
      onDeleteTeamRun={id => {
        fetch('/api/agent-teams/runs/' + id, { method: 'DELETE' }).then(() => {
          setRuns(prev => prev.filter(r => r.runId !== id));
          setOpenRunId(cur => cur === id ? null : cur);
        });
      }}
    />
    {pickerOpen && <AgentTeamPickerPopup
      workspacePath="/ws/demo"
      teams={teams}
      onTeamsChanged={setTeams}
      onStarted={run => {
        setRuns(prev => [run, ...prev]);
        setPickerOpen(false);
        setOpenRunId(run.runId);
      }}
      onClose={() => setPickerOpen(false)}
    />}
    {openRun && <AgentTeamRunPopup
      run={openRun}
      onUpdated={next => setRuns(prev => prev.map(item => item.runId === next.runId ? next : item))}
      onClose={() => setOpenRunId(null)}
    />}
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
  const css = compiler.build([...new Set([source, ...content].join('\n').match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  return `<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>${chunk.code}</script></body></html>`
}

test('grid splits + cell into Agent and Agent Team, creates coordinator/pipeline teams, runs, and approves steps', { timeout: 60_000 }, async t => {
  const html = await buildFixtureHtml()
  const browser = await connectTestBrowser()
  t.after(() => browser.close())

  for (const width of [1100, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, locale: 'ko-KR' })
    page.setDefaultTimeout(5000)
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
      if (url.pathname === '/api/agent-teams' && req.method() === 'GET') {
        return route.fulfill({ json: { teams } })
      }
      if (url.pathname === '/api/agent-teams' && req.method() === 'POST') {
        const body = req.postDataJSON()
        const team: AgentTeamConfig = { id: `team-${++seq}`, createdAt: Date.now(), updatedAt: Date.now(), ...body }
        teams = [team, ...teams]
        return route.fulfill({ status: 201, json: { team } })
      }
      if (url.pathname === '/api/agent-teams/runs' && req.method() === 'GET') {
        return route.fulfill({ json: { runs } })
      }
      if (url.pathname.match(/^\/api\/agent-teams\/[^/]+\/run$/) && req.method() === 'POST') {
        const teamId = url.pathname.split('/')[3]
        const team = teams.find(item => item.id === teamId)!
        const body = req.postDataJSON()
        const run: AgentTeamRun = {
          runId: `run-${++seq}`,
          teamId: team.id,
          teamName: team.name,
          mode: team.mode,
          account: 'owner@example.com',
          workspacePath: body.workspacePath,
          cwd: `${body.workspacePath}/.worktrees/_pool/slot-1`,
          slotId: 'slot-1',
          task: body.task,
          state: team.mode === 'pipeline' ? 'waiting_approval' : 'running',
          currentStepIndex: 0,
          steps: team.mode === 'pipeline'
            ? team.members.map((m, i) => ({
              id: `step-${i + 1}`, memberId: m.id, memberName: m.name, kind: 'stage',
              runtime: m.runtime, modelId: m.modelId, permission: m.permission, task: body.task,
              state: i === 0 ? 'succeeded' : 'pending',
              summary: i === 0 ? 'Plan complete' : undefined,
            }))
            : [{
              id: 'lead-1', memberId: team.lead!.id, memberName: team.lead!.name, kind: 'lead',
              runtime: team.lead!.runtime, modelId: team.lead!.modelId, permission: team.lead!.permission,
              task: body.task, state: 'running', outputTail: 'Coordinating workers...',
            }],
          startedAt: Date.now(),
          updatedAt: Date.now(),
        }
        runs = [run, ...runs]
        return route.fulfill({ status: 201, json: { run } })
      }
      if (url.pathname.match(/^\/api\/agent-teams\/runs\/[^/]+\/resume$/) && req.method() === 'POST') {
        const runId = url.pathname.split('/')[4]
        runs = runs.map(run => run.runId !== runId ? run : {
          ...run,
          state: 'succeeded',
          steps: run.steps.map(step => ({ ...step, state: 'succeeded', summary: step.summary ?? 'Done' })),
          finalSummary: 'All stages succeeded',
        })
        return route.fulfill({ json: { run: runs.find(r => r.runId === runId) } })
      }
      if (url.pathname.match(/^\/api\/agent-teams\/runs\/[^/]+$/) && req.method() === 'DELETE') {
        const runId = url.pathname.split('/')[4]
        runs = runs.filter(run => run.runId !== runId)
        return route.fulfill({ json: { ok: true } })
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
      assert.equal(await addAgent.getAttribute('aria-label'), '새 세션')
      assert.equal(await addTeam.getAttribute('aria-label'), '에이전트 팀')

      // Clicking Agent half triggers existing single-session flow.
      await addAgent.click()
      assert.equal(await page.locator('[data-agent-added-count]').getAttribute('data-agent-added-count'), '1')

      // Clicking Agent Team half opens picker popup.
      await addTeam.click()
      const picker = page.locator('[data-agent-team-picker]')
      await picker.waitFor()
      assert.equal(await picker.locator('select').count(), 0, 'must not render native <select>')
      assert.equal(await picker.evaluate(el => el.scrollWidth <= el.clientWidth), true, `no horizontal overflow at ${width}px`)

      // Create a custom coordinator team to verify both modes in the form.
      await picker.locator('[data-team-create-button]').click()
      await picker.getByLabel('팀 이름').fill('Custom Squad')
      await picker.locator('[data-team-mode-option="coordinator"]').click()
      await picker.locator('[data-team-member-editor="lead"]').waitFor()
      assert.equal(await picker.locator('select').count(), 0, 'team editor uses SelectField, not native <select>')
      await picker.locator('[data-team-save-button]').click()
      await picker.getByText('Custom Squad', { exact: true }).waitFor()

      // Also add the built-in sequential pipeline template and launch it.
      await picker.locator('[data-team-template="pipeline"]').click()
      await picker.getByText('계획 → 구현 → 리뷰', { exact: true }).first().waitFor()
      await picker.getByLabel('작업 목표').fill('Implement OAuth login')
      await picker.locator('[data-team-launch-button]').click()

      // Team Run Popup opens in waiting_approval state; approving resumes to succeeded.
      const runPopup = page.locator('[data-agent-team-run-popup]')
      await runPopup.waitFor()
      await runPopup.locator('[data-team-approval-bar]').waitFor()
      await runPopup.getByLabel('승인 메모').fill('Proceed carefully')
      await runPopup.locator('[data-team-approve-button]').click()
      await runPopup.getByRole('status').filter({ hasText: '완료' }).waitFor()
      assert.equal(await runPopup.evaluate(el => el.scrollWidth <= el.clientWidth), true)

      // Closing popup reveals the Team Run Card in the grid.
      await runPopup.getByRole('button', { name: '닫기', exact: true }).click()
      await runPopup.waitFor({ state: 'detached' })
      const teamCard = page.locator('[data-agent-team-card]')
      await teamCard.waitFor()
      assert.equal(await teamCard.getAttribute('data-team-state'), 'succeeded')
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
})
