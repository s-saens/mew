self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('message', event => {
  if (event.origin !== self.location.origin || event.data?.type !== 'mew-notification-client' || event.data.protocol !== 1) return
  if (event.source?.type !== 'window' || typeof event.source.id !== 'string' || !event.source.id || !Array.isArray(event.ports) || event.ports.length !== 1) return
  const source = event.source, port = event.ports[0]
  if (typeof port?.postMessage !== 'function' || typeof port.close !== 'function') return
  event.waitUntil((async () => {
    try {
      if (new URL(source.url).origin !== self.location.origin) return
      const client = await self.clients.get(source.id)
      if (client?.type !== 'window' || client.id !== source.id || new URL(client.url).origin !== self.location.origin) return
      port.postMessage({ type: 'mew-notification-client', protocol: 1, clientId: client.id })
    } catch { /* A window can disappear during the handshake. */ }
    finally { port.close() }
  })())
})

self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let payload = null
    try { payload = event.data ? event.data.json() : null } catch { /* Fall back to generic notification. */ }
    const title = typeof payload?.title === 'string' && payload.title.trim() ? payload.title.trim().slice(0, 200) : 'mew'
    const body = typeof payload?.body === 'string' && payload.body.trim() ? payload.body.trim().slice(0, 500) : undefined
    const id = typeof payload?.id === 'string' && payload.id ? payload.id.slice(0, 200) : `mew-push-${Date.now()}`
    const tag = typeof payload?.tag === 'string' && payload.tag.trim() ? payload.tag.trim().slice(0, 200) : id
    const url = typeof payload?.url === 'string' && payload.url.startsWith('/') && !payload.url.startsWith('//') ? payload.url.slice(0, 1024) : '/'
    const badgeCount = payload?.badgeCount
    if (typeof badgeCount === 'number' && Number.isInteger(badgeCount) && badgeCount >= 0 && typeof self.navigator?.setAppBadge === 'function') {
      try {
        if (badgeCount > 0) await self.navigator.setAppBadge(badgeCount)
        else if (typeof self.navigator?.clearAppBadge === 'function') await self.navigator.clearAppBadge()
      } catch { /* App Badging is optional and browser-dependent. */ }
    }
    await self.registration.showNotification(title, {
      ...(body ? { body } : {}),
      tag,
      icon: '/app-icon-192.png',
      badge: '/notification-badge-96.png',
      data: { protocol: 'mew-push-v1', id, url },
    })
  })())
})

self.addEventListener('pushsubscriptionchange', event => {
  event.waitUntil((async () => {
    try {
      const key = event.oldSubscription?.options?.applicationServerKey
      if (key && self.registration?.pushManager?.subscribe) {
        await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      }
      if (typeof self.clients?.matchAll === 'function') {
        const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
        for (const client of list) {
          try {
            if (client?.type === 'window' && new URL(client.url).origin === self.location.origin && typeof client.postMessage === 'function') {
              client.postMessage({ type: 'mew-push-subscription-changed' })
            }
          } catch { /* Ignore closed or foreign windows. */ }
        }
      }
    } catch { /* Browser will re-sync on next app open. */ }
  })())
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const data = event.notification.data
  if (data?.protocol === 'mew-push-v1' && typeof data.id === 'string' && data.id) {
    const url = typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//') ? data.url : '/'
    event.waitUntil((async () => {
      try {
        const list = typeof self.clients.matchAll === 'function'
          ? await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
          : []
        const sameOrigin = list.filter(client => {
          try { return client?.type === 'window' && new URL(client.url).origin === self.location.origin } catch { return false }
        })
        const target = sameOrigin.find(client => client.focused) ?? sameOrigin.find(client => client.visibilityState === 'visible') ?? sameOrigin[0]
        if (target) {
          if (typeof target.focus === 'function') await target.focus()
          if (typeof target.postMessage === 'function') target.postMessage({ type: 'mew-push-click', id: data.id })
          return
        }
        if (typeof self.clients.openWindow === 'function') {
          await self.clients.openWindow(new URL(url, self.location.origin).href)
        }
      } catch { /* Opening or focusing a window may be blocked by OS policy. */ }
    })())
    return
  }
  if (data?.protocol !== 'mew-notification-v1' || typeof data.id !== 'string' || !data.id || typeof data.clientId !== 'string' || !data.clientId) return
  if (event.notification.tag !== data.id) return
  event.waitUntil((async () => {
    try {
      const client = await self.clients.get(data.clientId)
      if (client?.type !== 'window' || client.id !== data.clientId || new URL(client.url).origin !== self.location.origin) return
      await client.focus()
      client.postMessage({ type: 'mew-notification-click', id: data.id })
    } catch { /* No other tab is opened when the owning window has gone away. */ }
  })())
})
