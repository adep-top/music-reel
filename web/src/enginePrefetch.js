// 3D 纸墙引擎「预热」：进站后空闲时，悄悄把引擎自己的静态资源抓进 HTTP 缓存。
//
// 为什么要它：引擎跑在同源 iframe 里，自己有那套 importmap + 手写体，父页面不加载这些文件；
// 等用户点了「去看编排台」，iframe 才从零开始下 three + 851KB 手写体 + 模块，线上实测冷启动
// 4s 里有 3 秒以上耗在这批文件的首下。首页/音乐台停留时先抓一遍，点进去时基本只剩建台时间。
//
// 约束：
// - 只在空闲时跑（requestIdleCallback），不跟首屏抢带宽；省流模式（saveData）/ 2G 直接跳过。
// - 只抓「跟具体歌曲无关」的那批：模块 + three + 字体 + 两个清单。贴纸/立牌按 plan 的主题变，预热不了。
// - 失败一律忽略：这只是加速，抓不到也只是回到原来的时间线。
// - /marble-drop/* 由 public/_headers 给了 10 分钟缓存（+ Service Worker 兜底），所以预热是真的能命中。

const ASSETS = [
  '/marble-drop/host.html',
  '/marble-drop/vendor/three.module.min.js',
  '/marble-drop/vendor/addons/environments/RoomEnvironment.js',
  '/marble-drop/js/level.js',
  '/marble-drop/js/scene.js',
  '/marble-drop/js/props.js',
  '/marble-drop/js/director_fx.js',
  '/marble-drop/fonts/ZCOOLKuaiLe-Regular.woff2',
  '/marble-drop/icons/index.json',
  '/marble-drop/props/index.json',
]

let started = false

export function prefetchDropEngine() {
  if (started || typeof window === 'undefined') return
  started = true
  // 已经在纸墙页里了就不预热（它自己会去下这些文件）
  if (/^#\/(drop|editor)\//.test(window.location.hash)) return
  const conn = navigator.connection
  if (conn && (conn.saveData || /^(slow-)?2g$/.test(conn.effectiveType || ''))) return
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1200))
  idle(() => {
    for (const url of ASSETS) {
      // fetch 而不是 <link rel=prefetch>：能明确拿到同一个 HTTP 缓存，且不插 DOM
      fetch(url, { credentials: 'same-origin', cache: 'default' }).catch(() => {})
    }
  }, { timeout: 4000 })
}
