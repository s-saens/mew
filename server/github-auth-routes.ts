import express from 'express'
import { authOf, requireAuthenticated, requireAnyFeature } from './reqAuth.ts'
import { GitConnectionError } from './git-connections.ts'
import { GitHubAuth } from './github-auth.ts'

const auth = new GitHubAuth()

export function createGitHubAuthRouter(store = auth) {
  const router = express.Router()
  router.use(requireAuthenticated, requireAnyFeature('git', 'filesWrite'))
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })
  router.get('/', async (req, res, next) => {
    try { res.json(await store.status(authOf(req).email!)) } catch (error) { next(error) }
  })
  router.post('/', (req, res, next) => {
    try { res.status(202).json({ job: store.start(authOf(req).email!) }) } catch (error) { next(error) }
  })
  router.delete('/', (req, res, next) => {
    try { store.disconnect(authOf(req).email!); res.json({ ok: true }) } catch (error) { next(error) }
  })
  router.post('/:id/stop', (req, res, next) => {
    try { store.stop(authOf(req).email!, String(req.params.id)); res.json({ ok: true }) } catch (error) { next(error) }
  })
  router.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error instanceof GitConnectionError ? error.status : 500).json({ error: error instanceof GitConnectionError ? error.message : 'GitHub 연결을 확인하지 못했습니다. 다시 시도하세요.' })
  })
  return router
}
