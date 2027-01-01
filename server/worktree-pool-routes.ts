import express from 'express'
import { canUse } from './access-policy.ts'
import { authOf, requireAnyFeature, requireFeature } from './reqAuth.ts'
import { workspacePaths, WORKSPACE_PROJECT } from './paths.ts'
import { invalidateGit } from './git.ts'
import { gitConnections, gitIdentityEnv } from './git-connections.ts'
import { landingPolicy, mayVerify } from './worktree-landing-store.ts'
import { broadcastWorktreePool } from './presence.ts'
import { landFinishedSlots } from './worktree-auto-land.ts'
import { markLikelyConflicts } from './worktree-overlap.ts'
import { syncActiveWorktreeSlotWatchers } from './worktree-pool-watcher.ts'
import {
  acquireWorktreeSlot,
  buildSharedExplorationBrief,
  classifySlotFailure,
  inspectWorktreePool,
  integrateWorktreeSlot,
  pruneIdleWorktreeSlots,
  publishWorktreeSlotBranch,
  readWorktreeSlotDiff, readPoolState, resolvePrimaryCheckout, WorktreePoolError,
  releaseWorktreeSlot,
  warmWorktreePool,
} from './git-worktree-pool.ts'

function visiblePool(summary: Awaited<ReturnType<typeof inspectWorktreePool>>, req: express.Request) {
  const auth = authOf(req)
  const account = auth.email
  const autoIsolate = summary.supported && canUse(auth, 'git') && canUse(auth, 'filesWrite')
  const slots = summary.slots.filter(slot => !slot.ownerAccount || slot.ownerAccount === account)
  if (slots.length === summary.slots.length) return { ...summary, autoIsolate }
  const ids = new Set(slots.map(slot => slot.slotId))
  return {
    ...summary, autoIsolate,
    slots: slots.map(slot => ({ ...slot, overlappingSlots: slot.overlappingSlots.filter(other => ids.has(other.slotId)) })),
    overlaps: summary.overlaps.filter(overlap => overlap.slots.every(id => ids.has(id))),
  }
}

async function requireSlotOwner(req: express.Request, slotId?: string) {
  const target = await resolvePrimaryCheckout(workspacePaths.root)
  if (!target) return
  const account = authOf(req).email
  const protectedPool = landingPolicy(target.primaryRoot)
  if (protectedPool && (!account || !mayVerify(account))) throw new WorktreePoolError('Missing owner access', 403)
  if (slotId) {
    const slot = readPoolState(target.primaryRoot).slots[slotId]
    if (slot?.ownerAccount && slot.ownerAccount !== account) throw new WorktreePoolError('Protected worktree', 403)
  }
}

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

  router.get('/', requireAnyFeature('agent', 'git'), async (req, res) => {
    try {
      const summary = await inspectWorktreePool(workspacePaths.root)
      if (summary.supported) {
        const activePaths = summary.slots.filter(slot => slot.state === 'in_use').map(slot => slot.path)
        syncActiveWorktreeSlotWatchers(summary.primaryRoot, activePaths, () => {
          broadcastWorktreePool(summary.primaryRoot)
        })
      }
      res.json(await markLikelyConflicts(visiblePool(summary, req)))
    } catch (err) {
      handleError(res, err)
    }
  })

  /** Land what is finished right now, then report what is left. Asked before a session closes. */
  router.post('/land', requireFeature('agent'), requireFeature('git'), requireFeature('filesWrite'), async (req, res) => {
    try {
      await requireSlotOwner(req)
      const summary = await inspectWorktreePool(workspacePaths.root)
      if (summary.verifiedLanding) {
        void landFinishedSlots(summary.primaryRoot).catch(error => console.error('[mew:landing]', error))
        res.json(visiblePool(summary, req))
        return
      }
      await landFinishedSlots(workspacePaths.root)
      res.json(visiblePool(await inspectWorktreePool(workspacePaths.root), req))
    } catch (err) {
      handleError(res, err)
    }
  })

  router.post('/warm', requireFeature('agent'), requireFeature('git'), async (req, res) => {
    try {
      await requireSlotOwner(req)
      const count = typeof req.body?.count === 'number' && Number.isFinite(req.body.count) ? Math.floor(req.body.count) : 1
      const result = await warmWorktreePool(workspacePaths.root, {
        count,
        ensureGitignore: req.body?.ensureGitignore === true,
      })
      void syncWatchersAndNotify(workspacePaths.root, true).catch(() => {})
      res.json({ ...result, slots: result.slots.filter(slot => !slot.ownerAccount || slot.ownerAccount === authOf(req).email) })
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
      handleError(res, classifySlotFailure(err))
    }
  })

  router.get('/diff', requireAnyFeature('agent', 'git'), async (req, res) => {
    try {
      const slotId = typeof req.query.slotId === 'string' ? req.query.slotId : ''
      await requireSlotOwner(req, slotId)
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
      await requireSlotOwner(req, slotId)
      const verifyCommand = typeof req.body?.verifyCommand === 'string' ? req.body.verifyCommand : undefined
      const message = typeof req.body?.message === 'string' ? req.body.message : undefined
      const files = Array.isArray(req.body?.files)
        ? req.body.files.filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0)
        : undefined
      const result = await integrateWorktreeSlot(workspacePaths.root, {
        slotId,
        lease: typeof req.body?.lease === 'string' ? req.body.lease : undefined,
        squash: req.body?.squash === true,
        message,
        stageUncommitted: req.body?.stageUncommitted !== false,
        ...(files ? { files } : {}),
        verifyCommand,
        release: req.body?.release !== false,
      }, {
        account: authOf(req).email ?? undefined,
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
      await requireSlotOwner(req, slotId)
      const name = typeof req.body?.name === 'string' ? req.body.name : ''
      const message = typeof req.body?.message === 'string' ? req.body.message : undefined
      const files = Array.isArray(req.body?.files)
        ? req.body.files.filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0)
        : undefined
      const result = await publishWorktreeSlotBranch(workspacePaths.root, slotId, name, {
        account: authOf(req).email ?? undefined,
        lease: typeof req.body?.lease === 'string' ? req.body.lease : undefined,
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
      await requireSlotOwner(req, slotId)
      const result = await releaseWorktreeSlot(workspacePaths.root, slotId, {
        account: authOf(req).email ?? '',
        expectedLease: typeof req.body?.lease === 'string' ? req.body.lease : undefined,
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
      await requireSlotOwner(req)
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
      await requireSlotOwner(req, slotId)
      res.json(await buildSharedExplorationBrief(workspacePaths.root, { goal, files, slotId, excludeSlotIds }))
    } catch (err) {
      handleError(res, err)
    }
  })

  return router
}
