self.addEventListener('push', event => {
  let notice
  try {
    notice = event.data?.json()
  } catch {
    // Show a generic notice for an unreadable payload.
  }
  event.waitUntil(self.registration.showNotification(notice?.title || 'Backpiece', {
    body: notice?.body || 'Open Backpiece to check your notifications.',
    tag: notice?.id, renotify: false,
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil((async () => {
    // Never follow a URL supplied by a push payload.
    const target = new URL('/#notifications', self.location.origin)
    const pages = await self.clients.matchAll({ type: 'window' })
    const app = pages.find(page => new URL(page.url).pathname === '/')
    if (!app) return self.clients.openWindow(target.href)
    await app.focus()
    return app.navigate(target.href)
  })())
})
