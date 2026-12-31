// E-29 每周主题挑战：管理员发布当前主题，访客投稿主动公开作品参与。
//   GET  /api/challenges                     当前主题 + 近期主题（无需登录）
//   GET  /api/challenges/:id/submissions      某主题的公开投稿列表（无需登录；只回公开可见作品摘要，不泄露归属）
//   POST /api/challenges/submit/:id          当前访客投稿（仅归属访客；作品必须有主动公开分享；不自动公开草稿）
//   POST /api/challenges                     管理员发布主题（x-ops-secret）
//   DELETE /api/challenges/:id               管理员结束主题（x-ops-secret；结束即不再接受新投稿，历史保留）
// 口径：
// - 主题结束（end_at 已过或已手动结束）不再接受新投稿；投稿行只记录 code + 访客归属，不携带音频歌词。
// - 投稿列表按 share code 聚合，只回公开可见作品摘要（code / 标题 / 封面 / 时长），绝不回显 owner / visitor id / 昵称。
// - 管理员写接口仅认 x-ops-secret（与 points-ops 同口径），常量时间比较；未配置 503。
import { now, genId, jsonParseSafe, normalizeText, pathSegments } from './_shared/util'
import { resolveIdentity, SESSION_INVALID, sessionInvalidResp } from './_shared/identity'
import { resolveOpsSecret, opsSecretMatches } from './_shared/ops'

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
}
const TITLE_MAX = 60
const DESC_MAX = 500
const SCENE_MAX = 40
const MAX_SUBMIT_PER_VISITOR = 3

function jsonResp(status: number, body: Record<string, unknown>) {
  return { __adepHttp: { status, headers: { ...JSON_HEADERS }, body } }
}

function headerOf(ctx: AdepContext, name: string): string {
  const raw = ctx.headers?.[name]
  const v = Array.isArray(raw) ? raw[0] : raw
  return typeof v === 'string' ? v.trim() : ''
}

function nonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0
}

function cleanText(raw: unknown, max: number): string {
  return typeof raw === 'string' ? raw.trim().slice(0, max) : ''
}

/** 主题是否仍在投稿窗口内（未结束）。 */
function themeOpen(row: { end_at: number; ended_at: number | null }): boolean {
  return !row.ended_at && row.end_at > now()
}

export default async function challenges(ctx: AdepContext) {
  try {
    const segs = pathSegments(ctx, 'challenges')
    const db = ctx.cloud.db.table('theme_challenges')
    const shares = ctx.cloud.db.table('video_shares')
    const videos = ctx.cloud.db.table('videos')
    const submissions = ctx.cloud.db.table('theme_submissions')

    // ---------- 管理员写：发布主题 ----------
    if (ctx.method === 'POST' && segs.length === 0) {
      const provided = headerOf(ctx, 'x-ops-secret')
      const expected = resolveOpsSecret(ctx)
      if (!expected) return jsonResp(503, { ok: false, error: 'OPS_NOT_CONFIGURED', message: '运营后台密钥未配置' })
      if (!opsSecretMatches(ctx, provided)) return jsonResp(401, { ok: false, error: 'OPS_UNAUTHORIZED', message: '运营后台密钥无效' })

      const body = (ctx.body ?? {}) as { title?: string; description?: string; startAt?: number; endAt?: number; scene?: string; coverUrl?: string }
      const title = cleanText(body.title, TITLE_MAX)
      if (!title) return jsonResp(400, { ok: false, error: 'BAD_TITLE', message: '请填写主题标题' })
      const startAt = Number(body.startAt)
      const endAt = Number(body.endAt)
      if (!nonNegInt(startAt) || !nonNegInt(endAt) || endAt <= startAt) {
        return jsonResp(400, { ok: false, error: 'BAD_WINDOW', message: '主题起止时间无效（结束须晚于开始）' })
      }
      const id = genId()
      const ts = now()
      await db.insert({
        id,
        title,
        description: cleanText(body.description, DESC_MAX),
        start_at: startAt,
        end_at: endAt,
        scene: cleanText(body.scene, SCENE_MAX) || null,
        cover_url: cleanText(body.coverUrl, 512) || null,
        created_at: ts,
        updated_at: ts,
      })
      return jsonResp(200, { ok: true, id })
    }

    // ---------- 管理员写：提前结束主题 ----------
    if (ctx.method === 'DELETE' && segs[0]) {
      const provided = headerOf(ctx, 'x-ops-secret')
      const expected = resolveOpsSecret(ctx)
      if (!expected) return jsonResp(503, { ok: false, error: 'OPS_NOT_CONFIGURED', message: '运营后台密钥未配置' })
      if (!opsSecretMatches(ctx, provided)) return jsonResp(401, { ok: false, error: 'OPS_UNAUTHORIZED', message: '运营后台密钥无效' })

      const row = await db.where('id', segs[0]).first()
      if (!row) return jsonResp(404, { ok: false, error: 'NOT_FOUND', message: '主题不存在' })
      const ts = now()
      await db.where('id', row.id).update({ ended_at: ts, updated_at: ts })
      return jsonResp(200, { ok: true })
    }

    // ---------- 公开读：当前 + 近期主题 ----------
    if (ctx.method === 'GET' && segs.length === 0) {
      const rows = await db.orderBy('start_at', 'desc').limit(8).get()
      const items = rows.map((r) => ({
        id: r.id,
        title: r.title,
        description: r.description || '',
        startAt: r.start_at,
        endAt: r.end_at,
        open: themeOpen(r),
        scene: r.scene || '',
        coverUrl: r.cover_url || null,
      }))
      const current = items.find((t) => t.open) || null
      return jsonResp(200, { ok: true, current, recent: items })
    }

    // ---------- 公开读：某主题的公开投稿列表 ----------
    if (ctx.method === 'GET' && segs[segs.length - 1] === 'submissions' && segs[0]) {
      const theme = await db.where('id', segs[0]).first()
      if (!theme) return jsonResp(404, { ok: false, error: 'NOT_FOUND', message: '主题不存在' })
      const ownerIds = await submissions.where('theme_id', theme.id).get()
      if (!ownerIds || !ownerIds.length) return jsonResp(200, { ok: true, items: [] })
      // 按投稿访客聚合，每个访客取其最新一条投稿对应的公开作品摘要（不回显访客 id / 昵称）。
      const byOwner = new Map<string, { code: string; createdAt: number }>()
      for (const s of ownerIds) {
        const prev = byOwner.get(s.owner)
        if (!prev || s.created_at > prev.createdAt) byOwner.set(s.owner, { code: s.code, createdAt: s.created_at })
      }
      const codes = [...byOwner.values()].map((c) => c.code)
      const shareRows = await shares.where('code', 'in', codes).get()
      const shareByCode = new Map<string, { video_id: string; status: string }>()
      for (const r of shareRows || []) shareByCode.set(r.code, { video_id: r.video_id, status: r.status })
      const videoIds = [...new Set((shareRows || []).map((r) => r.video_id))]
      const videoById = new Map<string, Record<string, unknown>>()
      for (const vid of videoIds) {
        const v = await videos.where('id', vid).first()
        if (v) videoById.set(vid, v)
      }
      const items = codes
        .map((code) => {
          const share = shareByCode.get(code)
          if (!share || share.status !== 'active') return null
          const video = videoById.get(share.video_id)
          if (!video) return null
          const meta = jsonParseSafe<{ durationMs?: number }>(video.config_json, {})
          return {
            code,
            title: normalizeText(String(video.title || '未命名 MV')),
            coverUrl: video.cover_url || null,
            durationMs: meta.durationMs ?? null,
          }
        })
        .filter((x): x is NonNullable<typeof x> => !!x)
      return jsonResp(200, { ok: true, items })
    }

    // ---------- 投稿：当前访客投稿一个主动公开的作品 ----------
    if (ctx.method === 'POST' && segs[0] === 'submit' && segs[1]) {
      const identity = await resolveIdentity(ctx)
      if (identity === SESSION_INVALID) return sessionInvalidResp()
      const owner = identity.owner
      if (!owner) return jsonResp(401, { ok: false, error: 'VISITOR_REQUIRED', message: '投稿需要先登录或保持访客标识' })

      const theme = await db.where('id', segs[1]).first()
      if (!theme) return jsonResp(404, { ok: false, error: 'NOT_FOUND', message: '主题不存在' })
      if (!themeOpen(theme)) return jsonResp(400, { ok: false, error: 'THEME_CLOSED', message: '该主题已结束投稿' })

      const body = (ctx.body ?? {}) as { code?: string }
      const code = cleanText(body.code, 16)
      if (!code) return jsonResp(400, { ok: false, error: 'BAD_CODE', message: '请选择一个已公开分享的作品' })
      const share = await shares.where('code', code).first()
      if (!share || share.status !== 'active') return jsonResp(404, { ok: false, error: 'SHARE_NOT_FOUND', message: '该作品未公开分享或已关闭' })
      const video = await videos.where('id', share.video_id).first()
      if (!video || video.visitor_id !== owner) {
        return jsonResp(404, { ok: false, error: 'SHARE_NOT_FOUND', message: '该作品不属于你，无法投稿' })
      }

      const mine = await submissions.where('theme_id', theme.id).where('owner', owner).get()
      if (mine && mine.length >= MAX_SUBMIT_PER_VISITOR) {
        return jsonResp(400, { ok: false, error: 'SUBMIT_LIMIT', message: `每个主题最多投稿 ${MAX_SUBMIT_PER_VISITOR} 次` })
      }
      await submissions.insert({
        id: genId(),
        theme_id: theme.id,
        owner,
        code,
        created_at: now(),
      })
      return jsonResp(200, { ok: true })
    }

    return jsonResp(405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: '方法不支持' })
  } catch (e) {
    console.warn('[challenges] 主题挑战读写失败：', (e as Error)?.message || e)
    return jsonResp(500, { ok: false, error: 'INTERNAL', message: '主题挑战处理失败' })
  }
}
