import express from 'express'
import { authOf, requireAuthenticated, requireAnyFeature, requireFeature, resolveAuth } from './reqAuth.ts'
import {
  readFullscreenGuideHidden,
  writeFullscreenGuideHidden,
  readAccountAntigravityInstructions,
  readAccountDesktopLayout,
  readAccountLayoutPresets,
  readAccountTheme,
  writeAccountAntigravityInstructions,
  writeAccountDesktopLayout,
  writeAccountLayoutPresets,
  writeAccountTheme,
  readAgentSessionClaims,
  readAgentTabs,
  readAllAgentTabs,
  readEditorTabs,
  readRootProjects,
  readWorkspaceUi,
  writeEditorTabs,
  writeRootProjects,
  writeWorkspaceUi,
} from './userUiState.ts'
import { AntigravityInstructionsError } from '../shared/antigravity-instructions.ts'
import { DesktopLayoutError, LayoutPresetsError } from '../shared/layout-presets.ts'
import { readRootProjectIcons } from './projectIcons.ts'
import { broadcastAccount } from './presence.ts'
import { saveAgentTabs } from './agent-tab-state.ts'
import { AgentTabPreviewError, readAgentTabPreview } from './agent-tab-preview.ts'
import { readAgentTabCards } from './agent-tab-cards.ts'
import { readAgentTabQueue } from './agent-tab-queue.ts'
import { workspaceContext } from './paths.ts'

/** Account UI persistence uses the request identity and the API's existing error policy. */
export function createUserUiRouter(handleError: (res: express.Response, error: unknown) => void): express.Router {
  const router = express.Router()
  router.use((req, res, next) => {
    const scope = workspaceContext.getStore()
    if (scope?.explicit && ['/agent-tabs', '/agent-tabs/history', '/agent-tabs/cards', '/agent-tabs/queue', '/editor-tabs', '/workspace'].includes(req.path)) {
      const expected = scope.projectPath ?? scope.root
      const requested = req.method === 'GET' ? req.query.workspace : req.body?.workspacePath
      if (requested !== expected) { res.status(409).json({ error: '요청의 프로젝트 범위가 일치하지 않습니다.' }); return }
    }
    next()
  })

  router.get('/fullscreen-guide', requireAuthenticated, (req, res) => {
    try { res.json({ hidden: readFullscreenGuideHidden(authOf(req).email!) }) }
    catch (err) { handleError(res, err) }
  })

  router.put('/fullscreen-guide', requireAuthenticated, (req, res) => {
    const hidden = req.body?.hidden
    if (typeof hidden !== 'boolean') { res.status(400).json({ error: 'Expected a boolean hidden value' }); return }
    try {
      writeFullscreenGuideHidden(authOf(req).email!, hidden)
      res.json({ hidden })
    } catch (err) { handleError(res, err) }
  })

  router.get('/theme', requireAuthenticated, (req, res) => {
    try { res.json({ state: readAccountTheme(authOf(req).email!) }) }
    catch (err) { handleError(res, err) }
  })

  router.put('/theme', requireAuthenticated, (req, res) => {
    try {
      const email = authOf(req).email!
      const state = writeAccountTheme(email, req.body?.state, req.body?.initialize === true)
      broadcastAccount(email, { type: 'theme' })
      res.json({ state })
    } catch (err) { handleError(res, err) }
  })

  router.get('/antigravity-instructions', requireFeature('agent'), (req, res) => {
    try { res.json({ state: readAccountAntigravityInstructions(authOf(req).email!) }) }
    catch (err) { handleError(res, err) }
  })

  router.put('/antigravity-instructions', requireFeature('agent'), (req, res) => {
    try {
      const email = authOf(req).email!
      const state = writeAccountAntigravityInstructions(email, req.body?.state, req.body?.initialize === true)
      broadcastAccount(email, { type: 'antigravity-instructions' })
      res.json({ state })
    } catch (err) {
      if (err instanceof AntigravityInstructionsError) { res.status(err.status).json({ error: err.message }); return }
      handleError(res, err)
    }
  })

  router.get('/layout-presets', requireAuthenticated, (req, res) => {
    try { res.json({ state: readAccountLayoutPresets(authOf(req).email!) }) }
    catch (err) { handleError(res, err) }
  })

  router.put('/layout-presets', requireAuthenticated, (req, res) => {
    try {
      const email = authOf(req).email!
      const state = writeAccountLayoutPresets(email, req.body?.state, req.body?.initialize === true)
      broadcastAccount(email, { type: 'layout-presets' })
      res.json({ state })
    } catch (err) {
      if (err instanceof LayoutPresetsError) { res.status(err.status).json({ error: err.message }); return }
      handleError(res, err)
    }
  })

  router.get('/desktop-layout', requireAuthenticated, (req, res) => {
    try { res.json({ state: readAccountDesktopLayout(authOf(req).email!) }) }
    catch (err) { handleError(res, err) }
  })

  router.put('/desktop-layout', requireAuthenticated, (req, res) => {
    try {
      const email = authOf(req).email!
      const state = writeAccountDesktopLayout(email, req.body?.state, req.body?.initialize === true)
      broadcastAccount(email, { type: 'desktop-layout' })
      res.json({ state })
    } catch (err) {
      if (err instanceof DesktopLayoutError) { res.status(err.status).json({ error: err.message }); return }
      handleError(res, err)
    }
  })

  router.get('/root-projects', requireAuthenticated, (req, res) => {
    const state = readRootProjects(authOf(req).email!)
    res.json({ state: state ? { ...state, icons: readRootProjectIcons(state.paths, state.icons) } : null })
  })

  router.put('/root-projects', requireAuthenticated, (req, res) => {
    try {
      res.json({ state: writeRootProjects(authOf(req).email!, { ...req.body, icons: {} }) })
    } catch (err) {
      handleError(res, err)
    }
  })

  router.get('/agent-tabs/workspaces', requireAnyFeature('agent', 'terminal'), (req, res) => {
    try {
      res.json({ workspaces: readAllAgentTabs(authOf(req).email!) })
    } catch (err) {
      handleError(res, err)
    }
  })

  router.get('/agent-tabs', requireAnyFeature('agent', 'terminal'), (req, res) => {
    try {
      const workspacePath = String(req.query.workspace ?? '')
      const email = authOf(req).email!
      res.json({ state: readAgentTabs(email, workspacePath), claims: readAgentSessionClaims(email) })
    } catch (err) {
      handleError(res, err)
    }
  })

  router.get('/agent-tabs/history', requireFeature('agent'), async (req, res) => {
    try {
      const preview = await readAgentTabPreview(() => resolveAuth(req), req.query.workspace, req.query.tab)
      res.json({ preview })
    } catch (err) {
      if (err instanceof AgentTabPreviewError) { res.status(err.status).json({ error: err.message }); return }
      handleError(res, err)
    }
  })

  router.get('/agent-tabs/cards', requireFeature('agent'), async (req, res) => {
    try {
      const cards = await readAgentTabCards(() => resolveAuth(req), req.query.workspace, req.query.tabs)
      res.set('Cache-Control', 'no-store').json({ cards })
    } catch (err) {
      if (err instanceof AgentTabPreviewError) { res.status(err.status).json({ error: err.message }); return }
      handleError(res, err)
    }
  })

  router.get('/agent-tabs/queue', requireFeature('agent'), async (req, res) => {
    try {
      res.json({ queue: await readAgentTabQueue(() => resolveAuth(req), req.query.workspace, req.query.tab) })
    } catch (err) {
      if (err instanceof AgentTabPreviewError) { res.status(err.status).json({ error: err.message }); return }
      handleError(res, err)
    }
  })

  router.put('/agent-tabs', requireAnyFeature('agent', 'terminal'), async (req, res) => {
    try {
      const email = authOf(req).email!
      const workspacePath = typeof req.body?.workspacePath === 'string' ? req.body.workspacePath : ''
      const state = await saveAgentTabs(email, workspacePath, req.body)
      broadcastAccount(email, { type: 'agent-tabs', workspacePath })
      res.json({ state })
    } catch (err) {
      handleError(res, err)
    }
  })

  router.get('/editor-tabs', requireAuthenticated, (req, res) => {
    try {
      res.json(readEditorTabs(authOf(req).email!, String(req.query.workspace ?? '')))
    } catch (err) {
      handleError(res, err)
    }
  })

  router.put('/editor-tabs', requireAuthenticated, (req, res) => {
    try {
      const email = authOf(req).email!
      const workspacePath = typeof req.body?.workspacePath === 'string' ? req.body.workspacePath : ''
      const project = typeof req.body?.project === 'string' ? req.body.project : ''
      const snapshot = writeEditorTabs(email, workspacePath, project, req.body?.state, req.body?.initialize === true)
      broadcastAccount(email, { type: 'editor-tabs', workspacePath })
      res.json(snapshot)
    } catch (err) {
      handleError(res, err)
    }
  })

  router.get('/workspace', requireAuthenticated, (req, res) => {
    try {
      res.json({ state: readWorkspaceUi(authOf(req).email!, String(req.query.workspace ?? '')) })
    } catch (err) {
      handleError(res, err)
    }
  })

  router.put('/workspace', requireAuthenticated, (req, res) => {
    try {
      const workspacePath = typeof req.body?.workspacePath === 'string' ? req.body.workspacePath : ''
      res.json({ state: writeWorkspaceUi(authOf(req).email!, workspacePath, req.body?.state) })
    } catch (err) {
      handleError(res, err)
    }
  })

  return router
}
