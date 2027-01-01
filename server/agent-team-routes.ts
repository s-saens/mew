import express from 'express'
import { authOf, requireRole } from './reqAuth.ts'
import { workspacePaths } from './paths.ts'
import { AgentCwdError, resolveAgentCwd } from './agentCwd.ts'
import { AgentTeamError } from './agent-teams.ts'
import { AgentTeamEngine, agentTeamEngine } from './agent-team-runner.ts'
import { isAgentExecutionOptions } from '../shared/agent-execution-options.ts'

function sendTeamError(res: express.Response, error: unknown, fallback: (res: express.Response, err: unknown) => void) {
  if (error instanceof AgentTeamError) {
    res.status(error.status).json({ error: error.message })
    return
  }
  if (error instanceof AgentCwdError) {
    res.status(400).json({ error: error.message })
    return
  }
  fallback(res, error)
}

export function createAgentTeamsRouter(
  handleError: (res: express.Response, error: unknown) => void,
  engine: AgentTeamEngine = agentTeamEngine,
): express.Router {
  const router = express.Router()

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    next()
  })

  router.get('/', (req, res) => {
    try {
      const account = authOf(req).email ?? ''
      res.json({ teams: engine.listTeams(account) })
    } catch (err) {
      sendTeamError(res, err, handleError)
    }
  })

  router.post('/', requireRole('owner'), (req, res) => {
    try {
      const account = authOf(req).email ?? ''
      res.status(201).json({ team: engine.createTeam(account, req.body) })
    } catch (err) {
      sendTeamError(res, err, handleError)
    }
  })

  router.put('/:id', requireRole('owner'), (req, res) => {
    try {
      const account = authOf(req).email ?? ''
      res.json({ team: engine.updateTeam(account, String(req.params.id), req.body) })
    } catch (err) {
      sendTeamError(res, err, handleError)
    }
  })

  router.delete('/:id', requireRole('owner'), (req, res) => {
    try {
      const account = authOf(req).email ?? ''
      engine.deleteTeam(account, String(req.params.id))
      res.json({ ok: true })
    } catch (err) {
      sendTeamError(res, err, handleError)
    }
  })

  router.get('/runs', (req, res) => {
    try {
      const account = authOf(req).email ?? ''
      const workspace = typeof req.query.workspace === 'string' && req.query.workspace.trim()
        ? req.query.workspace.trim()
        : undefined
      const tabId = typeof req.query.tabId === 'string' && req.query.tabId.trim()
        ? req.query.tabId.trim()
        : undefined
      res.json({ runs: engine.listRuns(account, workspace, tabId) })
    } catch (err) {
      sendTeamError(res, err, handleError)
    }
  })

  router.get('/runs/:runId', (req, res) => {
    try {
      const account = authOf(req).email ?? ''
      const run = engine.getRun(account, String(req.params.runId))
      if (!run) { res.status(404).json({ error: '팀 실행 기록을 찾을 수 없습니다' }); return }
      res.json({ run })
    } catch (err) {
      sendTeamError(res, err, handleError)
    }
  })

  router.post('/:id/run', requireRole('owner'), async (req, res) => {
    try {
      const account = authOf(req).email ?? ''
      const rawWorkspace = typeof req.body?.workspacePath === 'string' ? req.body.workspacePath : ''
      const workspacePath = resolveAgentCwd(rawWorkspace, workspacePaths.root)
      const run = await engine.startRun(account, String(req.params.id), {
        workspacePath,
        task: req.body?.task,
        isolateWorktree: typeof req.body?.isolateWorktree === 'boolean' ? req.body.isolateWorktree : undefined,
        tabId: typeof req.body?.tabId === 'string' ? req.body.tabId : undefined,
        execution: isAgentExecutionOptions(req.body?.execution) ? req.body.execution : undefined,
      })
      res.status(201).json({ run })
    } catch (err) {
      sendTeamError(res, err, handleError)
    }
  })

  router.post('/runs/:runId/resume', requireRole('owner'), async (req, res) => {
    try {
      const account = authOf(req).email ?? ''
      const note = typeof req.body?.note === 'string' ? req.body.note : undefined
      const run = await engine.resumeRun(account, String(req.params.runId), note)
      res.json({ run })
    } catch (err) {
      sendTeamError(res, err, handleError)
    }
  })

  router.post('/runs/:runId/cancel', requireRole('owner'), (req, res) => {
    try {
      const account = authOf(req).email ?? ''
      const run = engine.cancelRun(account, String(req.params.runId))
      res.json({ run })
    } catch (err) {
      sendTeamError(res, err, handleError)
    }
  })

  router.delete('/runs/:runId', requireRole('owner'), (req, res) => {
    try {
      const account = authOf(req).email ?? ''
      engine.deleteRun(account, String(req.params.runId))
      res.json({ ok: true })
    } catch (err) {
      sendTeamError(res, err, handleError)
    }
  })

  router.delete('/sessions/:tabId/runs', requireRole('owner'), (req, res) => {
    try {
      const account = authOf(req).email ?? ''
      const cleared = engine.clearTabRuns(account, String(req.params.tabId))
      res.json({ ok: true, cleared })
    } catch (err) {
      sendTeamError(res, err, handleError)
    }
  })

  return router
}
