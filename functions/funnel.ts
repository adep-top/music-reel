// v3.206 转化漏斗埋点：POST /api/funnel 批量登记主流程事件（示例→播放→换一套→导出→分享）。
// 尽力而为：事件白名单 / 形状校验失败 400；落库异常静默返回 { ok:false }（不 500 阻断前端）。
// 数据仅供后续主流程优化决策使用；visitor / owner 一律取自身份层，绝不信任请求体。
import { now } from './_shared/util'
import { resolveIdentity, SESSION_INVALID, sessionInvalidResp } from './_shared/identity'

const BATCH_MAX = 50
const EVENT_MAX = 32
const VIDEO_ID_MAX = 64

// 事件白名单（与 web/src/funnel.js 的 FUNNEL_EVENTS 同源；新增事件两端同步）。
const ALLOWED = new Set(['demo_open', 'play', 'rebuild', 'export_start', 'export_done', 'share_open'])

export default async function funnel(ctx: AdepContext) {
  if (ctx.method !== 'POST') {
    return { __adepHttp: { status: 405, body: { ok: false, error: 'METHOD_NOT_ALLOWED' } } }
  }
  const identity = await resolveIdentity(ctx)
  if (identity === SESSION_INVALID) return sessionInvalidResp()

  const body = (ctx.body ?? {}) as Record<string, unknown>
  const rawEvents = Array.isArray(body.events) ? body.events : null
  if (!rawEvents || rawEvents.length === 0 || rawEvents.length > BATCH_MAX) {
    return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_EVENTS' } } }
  }

  const rows = []
  for (const e of rawEvents) {
    if (!e || typeof e !== 'object') {
      return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_EVENT' } } }
    }
    const ev = String(e.ev || '')
    const vid = String(e.vid || '')
    const t = Number(e.t)
    if (!ALLOWED.has(ev) || ev.length > EVENT_MAX) {
      return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_EVENT_NAME' } } }
    }
    if (vid.length > VIDEO_ID_MAX) {
      return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_VIDEO_ID' } } }
    }
    const ts = Number.isFinite(t) && t > 0 ? Math.round(t) : now()
    rows.push({
      visitor_id: identity.visitor || identity.owner || '',
      owner_ref: identity.loggedIn ? identity.owner : null,
      video_id: vid || null,
      event: ev,
      created_at: ts,
    })
  }

  try {
    const db = ctx.cloud.db.table('funnel_events')
    for (const row of rows) {
      try {
        await db.insert(row)
      } catch { /* 单条失败不阻断整批 */ }
    }
    return { ok: true, saved: rows.length }
  } catch (err) {
    // 尽力而为：埋点不可用不得影响主流程（前端会对失败静默）。
    console.error('[funnel] 写入失败', err)
    return { ok: false, saved: 0 }
  }
}
