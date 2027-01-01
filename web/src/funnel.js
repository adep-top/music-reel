// 转化漏斗埋点（v3.206）：记录 示例→播放→换一套→导出开始/成功→分享 的主流程关键事件。
// 本地先落 ring-buffer（localStorage，上限 FUNNEL_MAX 条），满 FUNNEL_FLUSH_AT 条或页面隐藏/卸载时
// 尽力批量上送 POST /api/funnel；所有失败静默（fire-and-forget），绝不阻断产品主流程——
// 漏斗数据只用于后续主流程优化决策，不为它引入任何依赖或阻塞。
import { getVisitorId } from './api.js'

export const FUNNEL_KEY = 'music-reel-funnel'
export const FUNNEL_MAX = 300
export const FUNNEL_FLUSH_AT = 20

// 事件白名单（与 functions/funnel.ts 的 ALLOWED 同源）。demo_open 只对内置示例作品记录。
export const FUNNEL_EVENTS = ['demo_open', 'play', 'rebuild', 'export_start', 'export_done', 'share_open']

let buffered = []
try {
  const parsed = JSON.parse(localStorage.getItem(FUNNEL_KEY) || '[]')
  if (Array.isArray(parsed)) {
    buffered = parsed.filter((e) => e && Number.isFinite(e?.t)).slice(-FUNNEL_MAX)
  }
} catch { buffered = [] }

function persist() {
  try { localStorage.setItem(FUNNEL_KEY, JSON.stringify(buffered.slice(-FUNNEL_MAX))) } catch { /* 隐私模式忽略 */ }
}

function flushNow() {
  if (!buffered.length) return
  const batch = buffered.slice()
  buffered.length = 0
  persist()
  try {
    fetch('/api/funnel', {
      method: 'POST',
      keepalive: true,
      headers: { 'content-type': 'application/json', 'x-visitor-id': getVisitorId() },
      body: JSON.stringify({ events: batch }),
    }).catch(() => undefined)
  } catch { /* 卸载路径静默 */ }
}

/** 记录漏斗事件。ev 必须在白名单内；videoId 可空（空则不记作品维度）。 */
export function trackFunnel(ev, videoId = '') {
  if (!FUNNEL_EVENTS.includes(ev)) return
  buffered.push({ t: Date.now(), ev, vid: String(videoId || '').slice(0, 64) })
  persist()
  if (buffered.length >= FUNNEL_FLUSH_AT) flushNow()
}

if (typeof window !== 'undefined') {
  window.__funnel = {
    events: () => buffered.slice(),
    flush: flushNow,
    flushAt: FUNNEL_FLUSH_AT,
    max: FUNNEL_MAX,
  }
  window.addEventListener('pagehide', flushNow)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushNow()
  })
}
