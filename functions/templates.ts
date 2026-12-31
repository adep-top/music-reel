// E-30 模板市场 · 社区模板：用户发布 / 版本 / 下架 / 举报。
//   GET    /api/templates              已发布社区模板列表（公开；不泄露归属）
//   GET    /api/templates/mine         我发布的模板（含已下架；仅归属）
//   POST   /api/templates              发布模板（仅归属访客 / 账号）
//   PUT    /api/templates/:id          更新模板（改配置即版本 +1；仅归属）
//   DELETE /api/templates/:id          下架（作者本人；软删除 status=removed）
//   POST   /api/templates/:id/report   举报（任意访客；同人同模板去重）
// 口径：
// - 模板只保存视觉 / 编排白名单字段，服务端再次清洗，绝不落歌词 / 分段 / 起音 / 音频 / 归属。
// - 列表不回显 owner / visitor id；mine 只返回本人；跨归属读写一律 404，不泄露存在性。
import { now, genId, jsonParseSafe, pathSegments } from './_shared/util'
import { resolveIdentity, SESSION_INVALID, sessionInvalidResp } from './_shared/identity'

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
}
const TITLE_MAX = 60
const DESC_MAX = 200
const REASON_MAX = 200
const MAX_TEMPLATES_PER_OWNER = 20
const LIST_LIMIT = 60
const MINE_LIMIT = 100

function jsonResp(status: number, body: Record<string, unknown>) {
  return { __adepHttp: { status, headers: { ...JSON_HEADERS }, body } }
}

function cleanText(raw: unknown, max: number): string {
  return typeof raw === 'string' ? raw.trim().slice(0, max) : ''
}

function cleanStr(raw: unknown, max: number, fallback = ''): string {
  const s = typeof raw === 'string' ? raw.trim() : ''
  return s ? s.slice(0, max) : fallback
}

/** 视觉 / 编排白名单：服务端二次清洗，过滤歌词 / 分段 / 起音 / 音频 / 归属等私有字段。 */
export function sanitizeTemplateConfig(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const src = raw as Record<string, unknown>
  const inst = src.instrument && typeof src.instrument === 'object' && !Array.isArray(src.instrument)
    ? (src.instrument as Record<string, unknown>)
    : {}
  const instMap: Record<string, string> = {}
  if (inst.map && typeof inst.map === 'object' && !Array.isArray(inst.map)) {
    for (const [k, v] of Object.entries(inst.map as Record<string, unknown>)) {
      if (typeof v === 'string' && k.length <= 32 && v.length <= 32) instMap[k] = v.slice(0, 32)
    }
  }
  const ens = src.ensemble && typeof src.ensemble === 'object' && !Array.isArray(src.ensemble)
    ? (src.ensemble as Record<string, unknown>)
    : {}
  const maxTracks = Number(ens.maxTracks)
  const ballsRaw = src.balls
  const balls = ballsRaw === null || ballsRaw === undefined ? null
    : (Number.isInteger(Number(ballsRaw)) && Number(ballsRaw) >= 1 && Number(ballsRaw) <= 6 ? Number(ballsRaw) : null)
  const disabledBands = Array.isArray(src.disabledBands)
    ? [...new Set(src.disabledBands.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 8))]
    : []
  return {
    style: cleanStr(src.style, 32, 'auto'),
    material: cleanStr(src.material, 32, 'auto'),
    camera: cleanStr(src.camera, 32, 'auto'),
    instrument: {
      mode: cleanStr(inst.mode, 32, 'auto'),
      map: instMap,
    },
    split: cleanStr(src.split, 16, 'auto'),
    balls,
    disabledBands,
    ensemble: {
      enabled: ens.enabled === true,
      relay: ens.relay === true,
      input: ens.input === 'relay' ? 'relay' : 'mix',
      maxTracks: maxTracks === 3 || maxTracks === 4 ? maxTracks : 2,
      sound: ens.sound === true,
    },
  }
}

function publicView(row: Record<string, any>, owner: string) {
  const config = jsonParseSafe<Record<string, unknown>>(String(row.config_json || ''), sanitizeTemplateConfig({}) || {})
  return {
    id: String(row.id),
    title: String(row.title || ''),
    description: String(row.description || ''),
    version: Number(row.version) || 1,
    config,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    publishedAt: Number(row.published_at) || 0,
    mine: owner ? String(row.owner) === owner : false,
  }
}

function mineView(row: Record<string, any>) {
  return {
    ...publicView(row, String(row.owner)),
    status: String(row.status || 'published'),
    mine: true,
  }
}

export default async function templates(ctx: AdepContext) {
  try {
    const segs = pathSegments(ctx, 'templates')
    const db = ctx.cloud.db.table('community_templates')
    const reports = ctx.cloud.db.table('template_reports')

    // ---------- 公开读：已发布社区模板列表 ----------
    if (ctx.method === 'GET' && segs.length === 0) {
      const identity = await resolveIdentity(ctx)
      if (identity === SESSION_INVALID) return sessionInvalidResp()
      const rows = await db.where('status', 'published').orderBy('published_at', 'desc').limit(LIST_LIMIT).get()
      const items = (rows || []).map((r: Record<string, any>) => publicView(r, identity.owner))
      return jsonResp(200, { ok: true, items })
    }

    // ---------- 我发布的模板（含已下架） ----------
    if (ctx.method === 'GET' && segs[0] === 'mine' && segs.length === 1) {
      const identity = await resolveIdentity(ctx)
      if (identity === SESSION_INVALID) return sessionInvalidResp()
      if (!identity.owner) return jsonResp(401, { ok: false, error: 'VISITOR_REQUIRED', message: '请先登录或保持访客标识' })
      const rows = await db.where('owner', identity.owner).orderBy('updated_at', 'desc').limit(MINE_LIMIT).get()
      const items = (rows || []).map((r: Record<string, any>) => mineView(r))
      return jsonResp(200, { ok: true, items })
    }

    // ---------- 发布模板 ----------
    if (ctx.method === 'POST' && segs.length === 0) {
      const identity = await resolveIdentity(ctx)
      if (identity === SESSION_INVALID) return sessionInvalidResp()
      if (!identity.owner) return jsonResp(401, { ok: false, error: 'VISITOR_REQUIRED', message: '请先登录或保持访客标识' })
      const body = (ctx.body ?? {}) as { title?: string; description?: string; config?: unknown }
      const title = cleanText(body.title, TITLE_MAX)
      if (!title) return jsonResp(400, { ok: false, error: 'BAD_TITLE', message: '请填写模板标题' })
      const config = sanitizeTemplateConfig(body.config)
      if (!config) return jsonResp(400, { ok: false, error: 'BAD_CONFIG', message: '模板配置无效' })

      const mine = await db.where('owner', identity.owner).get()
      if (mine && mine.length >= MAX_TEMPLATES_PER_OWNER) {
        return jsonResp(400, { ok: false, error: 'TEMPLATE_LIMIT', message: `最多发布 ${MAX_TEMPLATES_PER_OWNER} 个模板` })
      }
      const id = genId()
      const ts = now()
      await db.insert({
        id,
        owner: identity.owner,
        title,
        description: cleanText(body.description, DESC_MAX),
        config_json: JSON.stringify(config),
        version: 1,
        status: 'published',
        created_at: ts,
        updated_at: ts,
        published_at: ts,
      })
      return jsonResp(200, { ok: true, id, version: 1, status: 'published' })
    }

    // ---------- 更新模板（版本 +1） ----------
    if (ctx.method === 'PUT' && segs.length === 1 && segs[0] !== 'mine') {
      const identity = await resolveIdentity(ctx)
      if (identity === SESSION_INVALID) return sessionInvalidResp()
      if (!identity.owner) return jsonResp(401, { ok: false, error: 'VISITOR_REQUIRED', message: '请先登录或保持访客标识' })
      const row = await db.where('id', segs[0]).first()
      if (!row || String(row.owner) !== identity.owner) return jsonResp(404, { ok: false, error: 'NOT_FOUND', message: '模板不存在' })
      if (String(row.status) === 'removed') return jsonResp(400, { ok: false, error: 'TEMPLATE_REMOVED', message: '已下架的模板不能编辑，请重新发布' })

      const body = (ctx.body ?? {}) as { title?: string; description?: string; config?: unknown }
      const patch: Record<string, unknown> = { updated_at: now() }
      if (body.title !== undefined) {
        const title = cleanText(body.title, TITLE_MAX)
        if (!title) return jsonResp(400, { ok: false, error: 'BAD_TITLE', message: '请填写模板标题' })
        patch.title = title
      }
      if (body.description !== undefined) patch.description = cleanText(body.description, DESC_MAX)
      let version = Number(row.version) || 1
      if (body.config !== undefined) {
        const config = sanitizeTemplateConfig(body.config)
        if (!config) return jsonResp(400, { ok: false, error: 'BAD_CONFIG', message: '模板配置无效' })
        const prev = jsonParseSafe<unknown>(String(row.config_json || ''), null)
        const nextJson = JSON.stringify(config)
        if (JSON.stringify(prev) !== nextJson) {
          version += 1
          patch.version = version
          patch.config_json = nextJson
        }
      }
      await db.where('id', row.id).update(patch)
      return jsonResp(200, { ok: true, id: String(row.id), version, updatedAt: patch.updated_at })
    }

    // ---------- 下架（软删除，仅作者本人） ----------
    if (ctx.method === 'DELETE' && segs.length === 1) {
      const identity = await resolveIdentity(ctx)
      if (identity === SESSION_INVALID) return sessionInvalidResp()
      if (!identity.owner) return jsonResp(401, { ok: false, error: 'VISITOR_REQUIRED', message: '请先登录或保持访客标识' })
      const row = await db.where('id', segs[0]).first()
      if (!row || String(row.owner) !== identity.owner) return jsonResp(404, { ok: false, error: 'NOT_FOUND', message: '模板不存在' })
      const ts = now()
      await db.where('id', row.id).update({ status: 'removed', updated_at: ts })
      return jsonResp(200, { ok: true })
    }

    // ---------- 举报（同人同模板去重） ----------
    if (ctx.method === 'POST' && segs.length === 2 && segs[1] === 'report') {
      const identity = await resolveIdentity(ctx)
      if (identity === SESSION_INVALID) return sessionInvalidResp()
      if (!identity.owner) return jsonResp(401, { ok: false, error: 'VISITOR_REQUIRED', message: '请先登录或保持访客标识' })
      const row = await db.where('id', segs[0]).first()
      if (!row || String(row.status) !== 'published') return jsonResp(404, { ok: false, error: 'NOT_FOUND', message: '模板不存在或已下架' })
      const prev = await reports.where('template_id', row.id).where('reporter', identity.owner).first()
      if (prev) return jsonResp(200, { ok: true, already: true })
      const body = (ctx.body ?? {}) as { reason?: string }
      await reports.insert({
        id: genId(),
        template_id: String(row.id),
        reporter: identity.owner,
        reason: cleanText(body.reason, REASON_MAX),
        created_at: now(),
      })
      return jsonResp(200, { ok: true, already: false })
    }

    return jsonResp(405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: '方法不支持' })
  } catch (e) {
    console.warn('[templates] 社区模板读写失败：', (e as Error)?.message || e)
    return jsonResp(500, { ok: false, error: 'INTERNAL', message: '社区模板处理失败' })
  }
}
