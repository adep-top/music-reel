// 空闲预热公共闸门（v3.35）：路由 chunk 预热与 3D 引擎资源预热共用同一套「什么时候允许偷偷下东西」的判据。
//
// 为什么单独抽出来：两处预热必须在同一条规则下（省流/2G 跳过、当前已在重页面跳过），
// 各写一份迟早会漂移——比如某天只改了一处的 saveData 判断，另一个预热又偷偷把流量烧掉。
// 预热一律「失败静默」：这只是加速，抓不到也只是回到没有预热的时间线。

/** 省流模式或 2G 网络：任何预热都不跑。 */
export function warmupBlocked() {
  if (typeof navigator === 'undefined') return true
  const conn = navigator.connection
  return !!(conn && (conn.saveData || /^(slow-)?2g$/.test(conn.effectiveType || '')))
}

/**
 * 空闲回调（requestIdleCallback 优先，Safari 等没有就用 setTimeout 兜底）。
 * timeout 保证再忙也会在 4s 内跑一次，不至于永远排不上。
 */
export function whenIdle(fn, { fallbackDelay = 1200, timeout = 4000 } = {}) {
  if (typeof window === 'undefined') return
  const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, fallbackDelay))
  idle(() => {
    try { fn() } catch { /* 预热永不抛 */ }
  }, { timeout })
}
