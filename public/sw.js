// Offline support: same-origin files, network first (so updates arrive at once),
// falling back to the cached copy when there is no connection.
const CACHE = 'harp-v2'
const FILES = ['/', '/manifest.json', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png']

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()))
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== location.origin) return // fonts etc. go straight to the network
  if (/^\/(api|auth)\//.test(url.pathname)) return // accounts and sync are never cached
  const key = req.mode === 'navigate' ? '/' : req
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)) }
        return res
      })
      .catch(() => caches.match(key).then((hit) => hit || caches.match('/')))
  )
})
