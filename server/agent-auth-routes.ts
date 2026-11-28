import { removedRuntimeMessage, runtimeRemovals } from './runtimeRemovalState.ts'
import express from 'express'
import type { TmuxManager } from '@mew/tmux-term/server'
import { authOf, requireFeature } from './reqAuth.ts'
import { workspaceContext, workspacePaths } from './paths.ts'
import { isRuntime, isRuntimeLoginMethod, runtimeLoginSpec } from './agentRuntimes.ts'
import { terminalAuthFromHost } from './agentHost.ts'
import { resolveAgentCwd } from './agentCwd.ts'
import { commandSessionName } from './cmdButtons.ts'
import { closeLoginDesktopJob, createLoginDesktopAuthSession } from './login-desktop.ts'
import {
  authFailureMessageFromOutput,
  authorizationCodePromptReady,
  browserLoginDetailsFromOutput,
  clearAgentAuthTerminalStatus,
  prepareAgentAuthTerminal,
  readAgentAuthTerminalStatus,
} from './agentAuthTerminal.ts'

const activeOperations = new Map<string, Promise<unknown>>()
const tabId = /^[A-Za-z0-9_-]{1,64}$/
const emptyDetails = { verificationUrl: null, verificationCode: null }
type AgentAuthManager = Pick<TmuxManager, 'list' | 'kill' | 'startCommand' | 'runCommand' | 'capture' | 'sendInput'>

function serialize<T>(session: string, operation: () => Promise<T>): Promise<T> {
  const current = (activeOperations.get(session) ?? Promise.resolve()).catch(() => {}).then(operation)
  activeOperations.set(session, current)
  return current.finally(() => {
    if (activeOperations.get(session) === current) activeOperations.delete(session)
  })
}

export function createAgentAuthRouter(manager: AgentAuthManager, loadSpec = terminalAuthFromHost) {
  const router = express.Router()
  const route = '/:id/auth/:method'

  function withJob(operation: (req: express.Request, res: express.Response, job: ReturnType<typeof identifyJob>) => Promise<void>) {
    return async (req: express.Request, res: express.Response) => {
      res.setHeader('Cache-Control', 'private, no-store')
      const id = String(req.params.id)
      const methodId = String(req.params.method)
      const tab = req.method === 'GET' ? req.query.tab : req.body?.tab
      const account = authOf(req).email
      if (!account || !isRuntime(id) || typeof tab !== 'string' || !tabId.test(tab) || !methodId || methodId.length > 100) {
        res.status(400).json({ error: '로그인 요청이 올바르지 않습니다' })
        return
      }
      try {
        const job = identifyJob(id, methodId, tab, account)
        await serialize(job.session, () => operation(req, res, job))
      } catch {
        // Multiplexer failures can include command arguments or submitted input.
        res.status(400).json({ error: '로그인 작업을 처리하지 못했습니다. 다시 시도하세요.' })
      }
    }
  }

  function identifyJob(id: string, methodId: string, tab: string, account: string) {
    const workspace = workspacePaths.root
    const scopedTab = JSON.stringify([account, workspace, workspaceContext.getStore()?.projectPath ?? null, tab])
    const session = commandSessionName('agent-auth', JSON.stringify([id, scopedTab, methodId]))
    const registered = isRuntimeLoginMethod(id, methodId) ? runtimeLoginSpec(id, methodId) : null
    return { id, methodId, tab, account, workspace, scopedTab, session, registered }
  }

  async function runningJob(job: ReturnType<typeof identifyJob>) {
    const running = (await manager.list()).some(item => item.name === job.session)
    const status = readAgentAuthTerminalStatus(job.id, job.scopedTab, job.methodId, running, job.registered?.completionFile)
    return { running, status }
  }

  function detailsFrom(job: ReturnType<typeof identifyJob>, output: string) {
    const hosts = job.registered?.verificationHosts
    return job.registered?.surface === 'browser' && hosts ? browserLoginDetailsFromOutput(output, hosts) : emptyDetails
  }

  router.post(route + '/run', requireFeature('agent'), withJob(async (req, res, job) => {
    if (Object.hasOwn(runtimeRemovals(), job.id)) {
      res.status(409).json({ error: removedRuntimeMessage })
      return
    }
    const cwd = resolveAgentCwd(req.body?.cwd ?? '', job.workspace)
    const spec = await loadSpec(job.id, job.tab, cwd, job.methodId)
    let { running, status } = await runningJob(job)
    if (!running || status.state !== 'running') {
      if (running) await manager.kill(job.session)
      await closeLoginDesktopJob(job.account, job.session)
      const command = prepareAgentAuthTerminal(job.id, job.scopedTab, job.methodId, spec, job.registered?.surface === 'browser')
      if (job.registered?.surface === 'browser') await manager.startCommand(job.session, command, job.workspace)
      else await manager.runCommand(job.session, command, job.workspace)
      running = true
      status = readAgentAuthTerminalStatus(job.id, job.scopedTab, job.methodId, running, spec.completionFile)
    }
    res.json({ ok: true, session: job.session, label: spec.label, running, ...status })
  }))

  router.delete(route + '/run', requireFeature('agent'), withJob(async (_req, res, job) => {
    const { running } = await runningJob(job)
    if (running) await manager.kill(job.session)
    clearAgentAuthTerminalStatus(job.id, job.scopedTab, job.methodId)
    await closeLoginDesktopJob(job.account, job.session)
    res.json({ ok: true })
  }))

  router.get(route + '/status', requireFeature('agent'), withJob(async (_req, res, job) => {
    const { running, status } = await runningJob(job)
    const finished = status.state !== 'running'
    if (finished && job.registered?.serverBrowser) await closeLoginDesktopJob(job.account, job.session)
    // Manual codes can be echoed by the CLI. A job that accepts them supplies no output-derived failure text.
    const showError = status.state === 'failed' && job.registered?.surface === 'browser' && !job.registered.browserInput
    const output = running && (showError || (!finished && job.registered?.surface === 'browser'))
      ? await manager.capture(job.session, 120)
      : ''
    res.json({
      ...status,
      ...(finished ? emptyDetails : detailsFrom(job, output)),
      browserTarget: job.registered?.browserTarget,
      acceptsCode: job.registered?.browserInput === 'authorization-code' ? !finished && authorizationCodePromptReady(output) : undefined,
      errorMessage: showError ? authFailureMessageFromOutput(output) : null,
    })
  }))

  router.post(route + '/browser', requireFeature('agent'), requireFeature('nativeBrowser'), withJob(async (_req, res, job) => {
    if (job.registered?.surface !== 'browser' || !job.registered.serverBrowser) {
      res.status(400).json({ error: '이 로그인 방법은 로그인 화면을 사용하지 않습니다' })
      return
    }
    const { status } = await runningJob(job)
    if (status.state !== 'running') {
      res.status(409).json({ error: '진행 중인 로그인 작업이 없습니다' })
      return
    }
    const { verificationUrl } = detailsFrom(job, await manager.capture(job.session, 120))
    if (!verificationUrl) {
      res.status(409).json({ error: '로그인 링크가 아직 준비되지 않았습니다' })
      return
    }
    res.json({
      url: verificationUrl,
      streamUrl: await createLoginDesktopAuthSession(job.account, job.session, verificationUrl),
    })
  }))

  router.post(route + '/input', requireFeature('agent'), withJob(async (req, res, job) => {
    if (job.registered?.surface !== 'browser' || job.registered.browserInput !== 'authorization-code') {
      res.status(400).json({ error: '이 로그인 방법은 브라우저 입력을 받지 않습니다' })
      return
    }
    const input = typeof req.body?.input === 'string' ? req.body.input.trim() : ''
    if (!input || input.length > 4096 || [...input].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
      res.status(400).json({ error: '올바른 인증 코드를 입력하세요' })
      return
    }
    const { status } = await runningJob(job)
    if (status.state !== 'running') {
      res.status(409).json({ error: '진행 중인 로그인 작업이 없습니다' })
      return
    }
    if (!authorizationCodePromptReady(await manager.capture(job.session, 120))) {
      res.status(409).json({ error: '인증 코드를 입력할 준비가 되지 않았습니다' })
      return
    }
    // The pane has a fixed command as its initial process and never returns to an interactive shell.
    await manager.sendInput(job.session, input)
    res.json({ ok: true })
  }))

  return router
}
