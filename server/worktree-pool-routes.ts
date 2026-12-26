import express from 'express'
import { authOf, requireAnyFeature, requireFeature } from './reqAuth.ts'
import { workspacePaths, WORKSPACE_PROJECT } from './paths.ts'
import { invalidateGit } from './git.ts'
import { gitConnections, gitIdentityEnv } from './git-connections.ts'
import { broadcastWorktreePool } from './presence.ts'
import { landFinishedSlots } from './worktree-auto-land.ts'
import { syncActiveWorktreeSlotWatchers } from './worktree-pool-watcher.ts'
import {
  acquireWorktreeSlot,
  buildSharedExplorationBrief,
  inspectWorktreePool,
  integrateWorktreeSlot,
  pruneIdleWorktreeSlots,
  publishWorktreeSlotBranch,
  readWorktreeSlotDiff,
  releaseWorktreeSlot,
  warmWorktreePool,
} from './git-worktree-pool.ts'

async function syncWatchersAndNotify(directory: string, notify: boolean): Promise<void> {
  const summary = await inspectWorktreePool(directory)
  if (!summary.supported) return
  const activePaths = summary.slots.filter(slot => slot.state === 'in_use').map(slot => slot.path)
  syncActiveWorktreeSlotWatchers(summary.primaryRoot, activePaths, () => {
    broadcastWorktreePool(summary.primaryRoot)
  })
  if (notify) broadcastWorktreePool(summary.primaryRoot)
}

function linkedIdentityEnv(email: string | null | undefined): NodeJS.ProcessEnv | undefined {
  if (!email) return undefined
  const connection = gitConnections.get(email)
  return connection ? gitIdentityEnv(connection.identity) : undefined
}

function projectOf(req: express.Request): string {
  return typeof req.query.project === 'string' && req.query.project ? req.query.project : WORKSPACE_PROJECT
}

export function createWorktreePoolRouter(handleError: (res: express.Response, error: unknown) => void): express.Router {
  const router = express.Router()

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    next()
  })

  router.get('/', requireAnyFeature('agent', 'git'), async (_req, res) => {
    try {
      const summary = await inspectWorktreePool(workspacePaths.root)
      if (summary.supported) {
        const activePaths = summary.slots.filter(slot => slot.state === 'in_use').map(slot => slot.path)
        syncActiveWorktreeSlotWatchers(summary.primaryRoot, activePaths, () => {
          broadcastWorktreePool(summary.primaryRoot)
        })
      }
      res.json(summary)
    } catch (err) {
      handleError(res, err)
    }
  })

  /** Land what is finished right now, then report what is left. Asked before a session closes. */
  router.post('/land', requireFeature('agent'), requireFeature('git'), requireFeature('filesWrite'), async (_req, res) => {
    try {
      await landFinishedSlots(workspacePaths.root)
      res.json(await inspectWorktreePool(workspacePaths.root))
    } catch (err) {
      handleError(res, err)
    }
  })

  router.post('/warm', requireFeature('agent'), requireFeature('git'), async (req, res) => {
    try {
      const count = typeof req.body?.count === 'number' && Number.isFinite(req.body.count) ? Math.floor(req.body.count) : 1
      const result = await warmWorktreePool(workspacePaths.root, {
        count,
        ensureGitignore: req.body?.ensureGitignore === true,
      })
      void syncWatchersAndNotify(workspacePaths.root, true).catch(() => {})
      res.json(result)
    } catch (err) {
      handleError(res, err)
    }
  })

  router.post('/acquire', requireFeature('agent'), async (req, res) => {
    try {
      const mode = req.body?.mode === 'isolated' ? 'isolated' : 'lazy'
      const tabId = typeof req.body?.tabId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(req.body.tabId) ? req.body.tabId : undefined
      const baseRef = typeof req.body?.baseRef === 'string' && req.body.baseRef.trim() ? req.body.baseRef.trim() : undefined
      const result = await acquireWorktreeSlot(workspacePaths.root, {
        mode,
        tabId,
        mainBusy: req.body?.mainBusy === true,
        ensureGitignore: req.body?.ensureGitignore === true,
        baseRef,
      }, { account: authOf(req).email ?? undefined })
      if (result.isolated) void syncWatchersAndNotify(workspacePaths.root, true).catch(() => {})
      res.json(result)
    } catch (err) {
      handleError(res, err)
    }
  })

  router.get('/diff', requireAnyFeature('agent', 'git'), async (req, res) => {
    try {
      const slotId = typeof req.query.slotId === 'string' ? req.query.slotId : ''
      res.json(await readWorktreeSlotDiff(workspacePaths.root, slotId))
    } catch (err) {
      handleError(res, err)
    }
  })

  router.post('/integrate', requireFeature('agent'), requireFeature('git'), requireFeature('filesWrite'), async (req, res) => {
    if (req.body?.workspace && req.body.workspace !== workspacePaths.root) {
      res.status(409).json({ error: '프로젝트가 변경되었습니다. 워크트리 상태를 다시 확인하세요.' })
      return
    }
    try {
      const slotId = typeof req.body?.slotId === 'string' ? req.body.slotId : ''
      const verifyCommand = typeof req.body?.verifyCommand === 'string' ? req.body.verifyCommand : undefined
      const message = typeof req.body?.message === 'string' ? req.body.message : undefined
      const files = Array.isArray(req.body?.files)
        ? req.body.files.filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0)
        : undefined
      const result = await integrateWorktreeSlot(workspacePaths.root, {
        slotId,
        squash: req.body?.squash === true,
        message,
        stageUncommitted: req.body?.stageUncommitted !== false,
        ...(files ? { files } : {}),
        verifyCommand,
        release: req.body?.release !== false,
      }, {
        gitEnv: linkedIdentityEnv(authOf(req).email),
        onIntegrated: () => invalidateGit(projectOf(req)),
      })
      void syncWatchersAndNotify(workspacePaths.root, true).catch(() => {})
      res.json(result)
    } catch (err) {
      handleError(res, err)
    }
  })

  router.post('/branch', requireFeature('agent'), requireFeature('git'), async (req, res) => {
    if (req.body?.workspace && req.body.workspace !== workspacePaths.root) {
      res.status(409).json({ error: '프로젝트가 변경되었습니다. 워크트리 상태를 다시 확인하세요.' })
      return
    }
    try {
      const slotId = typeof req.body?.slotId === 'string' ? req.body.slotId : ''
      const name = typeof req.body?.name === 'string' ? req.body.name : ''
      const message = typeof req.body?.message === 'string' ? req.body.message : undefined
      const files = Array.isArray(req.body?.files)
        ? req.body.files.filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0)
        : undefined
      const result = await publishWorktreeSlotBranch(workspacePaths.root, slotId, name, {
        stageUncommitted: req.body?.stageUncommitted !== false,
        ...(files ? { files } : {}),
        message,
        gitEnv: linkedIdentityEnv(authOf(req).email),
      })
      invalidateGit(projectOf(req))
      void syncWatchersAndNotify(workspacePaths.root, true).catch(() => {})
      res.json(result)
    } catch (err) {
      handleError(res, err)
    }
  })

  router.post('/release', requireFeature('agent'), async (req, res) => {
    try {
      const slotId = typeof req.body?.slotId === 'string' ? req.body.slotId : ''
      const result = await releaseWorktreeSlot(workspacePaths.root, slotId, {
        force: req.body?.force === true,
        remove: req.body?.remove === true,
      })
      void syncWatchersAndNotify(workspacePaths.root, true).catch(() => {})
      res.json(result)
    } catch (err) {
      handleError(res, err)
    }
  })

  router.post('/prune', requireFeature('agent'), async (req, res) => {
    try {
      const keepWarm = typeof req.body?.keepWarm === 'number' && Number.isFinite(req.body.keepWarm) ? req.body.keepWarm : undefined
      const maxIdleMs = typeof req.body?.maxIdleMs === 'number' && Number.isFinite(req.body.maxIdleMs) ? req.body.maxIdleMs : undefined
      const result = await pruneIdleWorktreeSlots(workspacePaths.root, { keepWarm, maxIdleMs })
      if (result.pruned.length > 0) void syncWatchersAndNotify(workspacePaths.root, true).catch(() => {})
      res.json(result)
    } catch (err) {
      handleError(res, err)
    }
  })

  router.post('/brief', requireFeature('agent'), async (req, res) => {
    try {
      const goal = typeof req.body?.goal === 'string' ? req.body.goal : ''
      const files = Array.isArray(req.body?.files) ? req.body.files.filter((item: unknown): item is string => typeof item === 'string') : []
      const slotId = typeof req.body?.slotId === 'string' ? req.body.slotId : undefined
      const excludeSlotIds = Array.isArray(req.body?.excludeSlotIds)
        ? req.body.excludeSlotIds.filter((item: unknown): item is string => typeof item === 'string')
        : undefined
      res.json(await buildSharedExplorationBrief(workspacePaths.root, { goal, files, slotId, excludeSlotIds }))
    } catch (err) {
      handleError(res, err)
    }
  })

  return router
}
