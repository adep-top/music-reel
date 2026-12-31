// 静态资源缓存（/marble-drop/ 引擎 + /assets/ 打包产物）。
// 为什么要它：站点静态资源没有下发 cache-control / etag，浏览器每次进编排台都要重下 1.5MB 字体 + 16 张贴纸，
// 线上冷启动实测 16s；连应用自己的 index-xxxx.js（365KB）二次进站也要再下 1 秒。
// 只在这两个前缀里做 cache-first：
//   - /marble-drop/ 引擎文件不带指纹，改了要手动递增 CACHE_VERSION（否则老访客一直用旧引擎）；
//   - /assets/ 是 vite 带 hash 的产物，文件名变了自然是新 URL，不会读到旧的；
//   - index.html 不在范围内，所以换版本时新 HTML 会指向新 hash 的资源，不会卡住页面。
// 不碰 /api、不碰 /uploads：业务数据必须实时。
const CACHE_VERSION = 'md-v36'   // E-05/E-06/E-07/E-08 机关连锁 / 弹珠个性化 / 音乐驱动环境 / 创意片头片尾（引擎只改外观层）
const SCOPE = /^\/(marble-drop|assets)\//
const MAX_ENTRIES = 120      // 每次发版会换一批 hash 文件，做个上限，超出删最早的（Cache.keys 保持插入顺序）

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter((k) => k !== CACHE_VERSION && k.startsWith('md-')).map((k) => caches.delete(k)))
    await self.clients.claim()
  })())
})

async function trim(cache) {
  const keys = await cache.keys()
  if (keys.length <= MAX_ENTRIES) return
  await Promise.all(keys.slice(0, keys.length - MAX_ENTRIES).map((k) => cache.delete(k)))
}

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || !SCOPE.test(url.pathname)) return
  e.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION)
    const hit = await cache.match(req)
    if (hit) return hit
    // 新缓存第一次取无指纹的引擎脚本时，先向服务器确认 HTTP 缓存仍有效。
    const engineCode = /^\/marble-drop\/.*\.(js|html)$/.test(url.pathname)
    const res = await fetch(req, engineCode ? { cache: 'no-cache' } : undefined)
    if (res.ok && res.status === 200) {
      cache.put(req, res.clone()).then(() => trim(cache)).catch(() => {})
    }
    return res
  })())
})
