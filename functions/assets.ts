// 素材：背景图 / 装饰图上传与列表（按访客归属隔离，R1-01；URL 相对路径落库，R1-02）
//   GET  /api/assets?kind=background
//   POST /api/assets   multipart 图片（字段：file，可选 kind / name）
import {
  genId, now, extOf, normalizeText,
  visitorRequiredResp, toStoredUrl, fromStoredUrl,
} from './_shared/util'
import { resolveIdentity, SESSION_INVALID, sessionInvalidResp } from './_shared/identity'

export default async function assets(ctx: AdepContext) {
  const db = ctx.cloud.db.table('assets')
  const identity = await resolveIdentity(ctx)
  if (identity === SESSION_INVALID) return sessionInvalidResp()
  const owner = identity.owner

  if (ctx.method === 'GET') {
    if (!owner) return { ok: true, assets: [] }
    const kind = typeof ctx.query.kind === 'string' ? ctx.query.kind : ''
    let q = db.where('visitor_id', owner).orderBy('created_at', 'desc').limit(50)
    if (kind) q = q.where('kind', kind)
    const rows = await q.get()
    return {
      ok: true,
      assets: rows.map((r) => ({ id: r.id, kind: r.kind, name: r.name, url: fromStoredUrl(r.url), createdAt: r.created_at })),
    }
  }

  if (ctx.method === 'POST') {
    const file = ctx.files[0]
    if (!file) return { __adepHttp: { status: 400, body: { ok: false, error: 'FILE_REQUIRED' } } }
    if (!owner) return visitorRequiredResp()

    const id = genId()
    const ext = extOf(file.name)
    const path = `assets/${id}.${ext}`
    await ctx.cloud.storage.upload(path, file.data, {
      visibility: 'public',
      contentType: file.type || 'image/*',
    })
    const url = toStoredUrl((await ctx.cloud.storage.getUrl(path)).url) as string

    const body = (ctx.body ?? {}) as { kind?: string; name?: string }
    const kind = body.kind === 'decoration' ? 'decoration' : 'background'
    const name = normalizeText(body.name || file.name)

    await db.insert({
      id,
      visitor_id: owner,
      kind,
      name,
      url,
      created_at: now(),
    })
    return { ok: true, asset: { id, kind, name, url, createdAt: now() } }
  }

  return { __adepHttp: { status: 405, body: { ok: false, error: 'METHOD_NOT_ALLOWED' } } }
}