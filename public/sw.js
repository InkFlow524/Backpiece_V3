// Cache only public, immutable assets. Never cache client photos or account data.
const cacheName='backpiece-static-1'
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()))
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()))
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url)
  if(e.request.method!=='GET'||url.origin!==self.location.origin||!/^\/(art|flash|_next\/static\/media)\/.+\.(webp|woff2)$/.test(url.pathname))return
  e.respondWith(caches.open(cacheName).then(async cache=>{
    const hit=await cache.match(e.request)
    if(hit)return hit
    const response=await fetch(e.request)
    if(response.ok)await cache.put(e.request,response.clone())
    return response
  }))
})
