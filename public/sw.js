// 3D 纸墙引擎的静态资源缓存（/marble-drop/：宿主页 + three + 手写体 + 贴纸 + 道具）。
// 为什么要它：站点静态资源没有下发 cache-control / etag，浏览器每次进编排台都要重下 1.5MB 字体 + 16 张贴纸，
// 线上冷启动实测 16s（第二次进还是 20s，等于完全没有缓存）。这里只在**自己的命中范围**里做 cache-first：
// 不碰 /api、不碰 /assets 里的应用包，所以换版本不会卡住页面。
// 引擎文件变了要递增 CACHE_VERSION，否则老访客会一直用旧引擎。
const CACHE_VERSION = 'md-v1'
const SCOPE = /^\/marble-drop\//

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter((k) => k !== CACHE_VERSION && k.startsWith('md-')).map((k) => caches.delete(k)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || !SCOPE.test(url.pathname)) return
  e.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION)
    const hit = await cache.match(req)
    if (hit) return hit
    const res = await fetch(req)
    if (res.ok && res.status === 200) cache.put(req, res.clone())
    return res
  })())
})
