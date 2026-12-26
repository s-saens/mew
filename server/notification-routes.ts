import express from 'express'
import { authOf, requireAuthenticated, requireRole } from './reqAuth.ts'
import { NotificationError, notificationService, type NotificationService } from './notifications.ts'
import { WebPushValidationError } from './web-push.ts'
import { WebhookValidationError } from './webhook-delivery.ts'

function sendNotificationError(res: express.Response, err: unknown, fallback: (res: express.Response, err: unknown) => void) {
  if (err instanceof NotificationError || err instanceof WebPushValidationError || err instanceof WebhookValidationError) {
    res.status(err.status).json({ error: err.message })
    return
  }
  fallback(res, err)
}

export function createNotificationsRouter(
  handleError: (res: express.Response, error: unknown) => void,
  service: NotificationService = notificationService,
): express.Router {
  const router = express.Router()

  router.get('/config', requireAuthenticated, (req, res) => {
    try {
      const auth = authOf(req)
      res.json(service.getConfig(auth.email!, auth.role === 'owner'))
    } catch (err) {
      sendNotificationError(res, err, handleError)
    }
  })

  router.put('/settings', requireAuthenticated, (req, res) => {
    try {
      const settings = service.updateSettings(authOf(req).email!, req.body)
      res.json({ settings })
    } catch (err) {
      sendNotificationError(res, err, handleError)
    }
  })

  router.get('/inbox', requireAuthenticated, (req, res) => {
    try {
      res.json({ items: service.listInbox(authOf(req).email!) })
    } catch (err) {
      sendNotificationError(res, err, handleError)
    }
  })

  router.delete('/inbox', requireAuthenticated, (req, res) => {
    try {
      const cleared = service.clearInbox(authOf(req).email!)
      res.json({ ok: true, cleared })
    } catch (err) {
      sendNotificationError(res, err, handleError)
    }
  })

  router.delete('/inbox/:id', requireAuthenticated, (req, res) => {
    try {
      const removed = service.dismissInboxItem(authOf(req).email!, String(req.params.id ?? ''))
      res.json({ ok: true, removed })
    } catch (err) {
      sendNotificationError(res, err, handleError)
    }
  })

  router.post('/push/subscribe', requireAuthenticated, (req, res) => {
    try {
      const subscription = service.subscribePush(
        authOf(req).email!,
        req.body,
        typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
      )
      res.json({ subscription })
    } catch (err) {
      sendNotificationError(res, err, handleError)
    }
  })

  router.post('/push/unsubscribe', requireAuthenticated, (req, res) => {
    try {
      const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : undefined
      const id = typeof req.body?.id === 'string' ? req.body.id : undefined
      if (!endpoint && !id) { res.status(400).json({ error: '해제할 푸시 구독 정보가 필요합니다' }); return }
      const removed = service.unsubscribePush(authOf(req).email!, { id, endpoint })
      res.json({ ok: true, removed })
    } catch (err) {
      sendNotificationError(res, err, handleError)
    }
  })

  router.delete('/push/subscriptions/:id', requireAuthenticated, (req, res) => {
    try {
      const removed = service.unsubscribePush(authOf(req).email!, { id: String(req.params.id ?? '') })
      res.json({ ok: true, removed })
    } catch (err) {
      sendNotificationError(res, err, handleError)
    }
  })

  router.post('/push/test', requireAuthenticated, async (req, res) => {
    try {
      const id = typeof req.body?.id === 'string' && req.body.id ? req.body.id : undefined
      const result = await service.sendTestPush(authOf(req).email!, id)
      res.json(result)
    } catch (err) {
      sendNotificationError(res, err, handleError)
    }
  })

  router.post('/desktop/test', requireRole('owner'), async (req, res) => {
    try {
      const result = await service.sendTestHostDesktop(authOf(req).email!)
      res.json(result)
    } catch (err) {
      sendNotificationError(res, err, handleError)
    }
  })

  router.post('/webhooks', requireRole('owner'), (req, res) => {
    try {
      const webhook = service.createWebhook(authOf(req).email!, req.body)
      res.json({ webhook })
    } catch (err) {
      sendNotificationError(res, err, handleError)
    }
  })

  router.put('/webhooks/:id', requireRole('owner'), (req, res) => {
    try {
      const webhook = service.updateWebhook(authOf(req).email!, String(req.params.id ?? ''), req.body)
      res.json({ webhook })
    } catch (err) {
      sendNotificationError(res, err, handleError)
    }
  })

  router.delete('/webhooks/:id', requireRole('owner'), (req, res) => {
    try {
      const removed = service.deleteWebhook(authOf(req).email!, String(req.params.id ?? ''))
      res.json({ ok: true, removed })
    } catch (err) {
      sendNotificationError(res, err, handleError)
    }
  })

  router.post('/webhooks/:id/test', requireRole('owner'), async (req, res) => {
    try {
      const result = await service.sendTestWebhook(authOf(req).email!, String(req.params.id ?? ''))
      res.json(result)
    } catch (err) {
      sendNotificationError(res, err, handleError)
    }
  })

  return router
}
