// 默认路径 chunk 预热（v3.35）：路由改成按需分包后，首屏只下公共壳；
// 点进纸墙编排台时才去下 `pages/Drop.vue` 那一包（含 mdPlan / audioAlign / 导出器 / 引擎桥）。
//
// 为什么要预热：分包省的是「只看首页/作品库」的人的带宽，但默认路径（纸墙）是绝大多数点击的去处；
// 空闲时先把这一包抓下来，等于首屏瘦身不牺牲点击后的速度——和 enginePrefetch 一个思路。
// 只预热默认路径这一包：旧版编排台（Editor，含 three）体积大且入口已停用，点到了再现下完全够。
//
// 约束：省流/2G 跳过；已在纸墙页里跳过（它自己会加载）；失败静默。

import { warmupBlocked, whenIdle } from './idle.js'

let started = false

export function prefetchDefaultRoute() {
  if (started || typeof window === 'undefined') return
  started = true
  if (/^#\/(drop|editor)/.test(window.location.hash)) return
  if (warmupBlocked()) return
  whenIdle(() => {
    // import() 直接命中同一个 chunk 文件；浏览器 HTTP 缓存 + Service Worker 之后
    // 真正点进去时就是一次缓存读取，模块本身已被评估过、不会二次执行副作用。
    import('./pages/Drop.vue').catch(() => {})
  })
}
