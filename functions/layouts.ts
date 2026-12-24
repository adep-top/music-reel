// P2-57 布局结论服务端缓存：同一作品跨浏览器 / 跨会话复用首建锁版结论（seed / 入选版号 / 引擎版本 / 配置哈希…）。
//   GET  /api/layouts?key=<cacheKey>&videoId=<id>  按归属读：owner 必须匹配，否则视为未命中（不跨访客读）；
//                                                  videoId 归属校验不属于当前 owner → 404（与 videos.ts 同口径）
//   PUT  /api/layouts                             首建成功后回写结论；owner 取自身份，绝不信任 body
// 铁律：本表只是缓存，任何读写失败都不得阻断建台；异常统一回 { ok:false }，不抛 500 给前端当阻断。
import { now, visitorRequiredResp, notFoundResp } from './_shared/util'
import { resolveIdentity, SESSION_INVALID, sessionInvalidResp } from './_shared/identity'

const KEY_MAX = 200
const VIDEO_ID_MAX = 64
const CONFIG_HASH_MAX = 128
// seed 取值域对齐 dropPick / 前端比选：((startSeed - 1 + i) % 5) + 1 → 1..5
const SEED_MIN = 1
const SEED_MAX = 5

/** 非负整数校验（version / levelVersion 用）。 */
function nonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0
}

/** 可选指标：null/undefined → null；非负整数 → 原值；非法 → -1（哨兵，调用方据此 400）。 */
function optMetric(v: unknown): number {
  if (v === null || v === undefined) return null
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : -1
}

export default async function layouts(ctx: AdepContext) {
  try {
    const identity = await resolveIdentity(ctx)
    if (identity === SESSION_INVALID) return sessionInvalidResp()
    const owner = identity.owner
    const db = ctx.cloud.db.table('drop_layouts')
    const videos = ctx.cloud.db.table('videos')

    // 带 videoId 时先按作品归属校验（与 videos.ts 同口径：不存在或属于别人都视为 404，不泄露存在性）
    async function assertVideoOwned(vid: string): Promise<boolean> {
      if (!vid) return true
      if (!owner) return false
      const row = await videos.where('id', vid).first()
      return !!row && row.visitor_id === owner
    }

    // ---------- 读 ----------
    if (ctx.method === 'GET') {
      const key = typeof ctx.query.key === 'string' ? ctx.query.key.trim() : ''
      const videoId = typeof ctx.query.videoId === 'string' ? ctx.query.videoId.trim() : ''
      if (!key || key.length > KEY_MAX) {
        return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_KEY' } } }
      }
      if (videoId && !(await assertVideoOwned(videoId))) return notFoundResp()
      if (!owner) return { ok: true, hit: false, entry: null }
      const row = await db.where('cache_key', key).first()
      // owner 不匹配一律视为未命中（不得跨访客读出他人结论）
      if (!row || row.owner !== owner) return { ok: true, hit: false, entry: null }
      return {
        ok: true,
        hit: true,
        entry: {
          seed: row.seed,
          version: row.version,
          levelVersion: row.level_version,
          configHash: row.config_hash,
          hits: row.hits ?? null,
          violations: row.violations ?? null,
          createdAt: row.created_at,
        },
      }
    }

    // ---------- 写（首建成功后回写；命中路径不回写） ----------
    if (ctx.method === 'PUT') {
      if (!owner) return visitorRequiredResp()
      const body = (ctx.body ?? {}) as Record<string, unknown>
      const key = typeof body.key === 'string' ? body.key.trim() : ''
      const videoId = typeof body.videoId === 'string' ? body.videoId.trim() : ''
      const seed = body.seed
      const version = body.version
      const levelVersion = body.levelVersion
      const configHash = typeof body.configHash === 'string' ? body.configHash.trim() : ''
      const hits = optMetric(body.hits)
      const violations = optMetric(body.violations)
      const buildMs = optMetric(body.buildMs)

      if (!key || key.length > KEY_MAX) {
        return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_KEY' } } }
      }
      if (videoId.length > VIDEO_ID_MAX) {
        return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_VIDEO_ID' } } }
      }
      if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < SEED_MIN || seed > SEED_MAX) {
        return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_SEED' } } }
      }
      if (!nonNegInt(version) || !nonNegInt(levelVersion)) {
        return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_VERSION' } } }
      }
      if (!configHash || configHash.length > CONFIG_HASH_MAX) {
        return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_CONFIG_HASH' } } }
      }
      if (hits === -1 || violations === -1 || buildMs === -1) {
        return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_METRICS' } } }
      }
      if (videoId && !(await assertVideoOwned(videoId))) return notFoundResp()

      const ts = now()
      const existing = await db.where('cache_key', key).first()
      if (existing) {
        // P2-57 补洞：归属他人的行不许抢。fp 兜底键（fp:句数:总长:时长）不含作品 id、与 owner 无关，
        // 两个访客用同一份歌词/时长会撞同一个键；此时必须保留原 owner，不得改任何字段，更不许换主。
        if (existing.owner !== owner) {
          return { __adepHttp: { status: 409, body: { ok: false, error: 'OWNED_BY_OTHER' } } }
        }
        // 幂等更新：created_at 只首次写，updated_at 每次写；并发下重复写不报错
        await db.where('cache_key', key).update({
          owner,
          video_id: videoId || null,
          seed,
          version,
          level_version: levelVersion,
          config_hash: configHash,
          hits,
          violations,
          build_ms: buildMs,
          updated_at: ts,
        })
      } else {
        await db.insert({
          cache_key: key,
          owner,
          video_id: videoId || null,
          seed,
          version,
          level_version: levelVersion,
          config_hash: configHash,
          hits,
          violations,
          build_ms: buildMs,
          created_at: ts,
          updated_at: ts,
        })
      }
      return { ok: true }
    }

    return { __adepHttp: { status: 405, body: { ok: false, error: 'METHOD_NOT_ALLOWED' } } }
  } catch (e) {
    console.warn('[layouts] 布局缓存读写失败（已静默回落本地重建）：', (e as Error)?.message || e)
    return { ok: false }
  }
}
