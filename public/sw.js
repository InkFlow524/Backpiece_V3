// Cache only public, immutable assets. Never cache client photos or account data.
importScripts('/notification-worker.js')
const cacheName = 'backpiece-static-3'
self.addEventListener('install', (e) =>
  e.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName)
      await cache.addAll(['/offline.html', '/brand/wordmark.svg'])
      await self.skipWaiting()
    })(),
  ),
)
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith('backpiece-static-') && key !== cacheName) await caches.delete(key)
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return
  if (e.request.mode === 'navigate' && url.pathname === '/') {
    e.respondWith(fetch(e.request).catch(() => caches.match('/offline.html')))
    return
  }
  if (
    url.search ||
    (url.pathname !== '/brand/wordmark.svg' &&
      !/^\/(art|flash|_next\/static\/media)\/[^/]+\.(webp|woff2)$/.test(url.pathname))
  )
    return
  e.respondWith(
    caches.open(cacheName).then(async (cache) => {
      const hit = await cache.match(e.request)
      if (hit) return hit
      const response = await fetch(e.request)
      if (response.ok) await cache.put(e.request, response.clone())
      return response
    }),
  )
})
