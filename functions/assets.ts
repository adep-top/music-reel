// 素材：背景图 / 装饰图上传与列表
//   GET  /api/assets?kind=background
//   POST /api/assets   multipart 图片（字段：file，可选 kind / name）
import { genId, now, extOf, normalizeText } from './_shared/util'

export default async function assets(ctx: AdepContext) {
  const db = ctx.cloud.db.table('assets')

  if (ctx.method === 'GET') {
    const kind = typeof ctx.query.kind === 'string' ? ctx.query.kind : ''
    let q = db.select().orderBy('created_at', 'desc').limit(50)
    if (kind) q = q.where('kind', kind)
    const rows = await q.get()
    return {
      ok: true,
      assets: rows.map((r) => ({ id: r.id, kind: r.kind, name: r.name, url: r.url, createdAt: r.created_at })),
    }
  }

  if (ctx.method === 'POST') {
    const file = ctx.files[0]
    if (!file) return { __adepHttp: { status: 400, body: { ok: false, error: 'FILE_REQUIRED' } } }

    const id = genId()
    const ext = extOf(file.name)
    const path = `assets/${id}.${ext}`
    await ctx.cloud.storage.upload(path, file.data, {
      visibility: 'public',
      contentType: file.type || 'image/*',
    })
    const { url } = await ctx.cloud.storage.getUrl(path)

    const body = (ctx.body ?? {}) as { kind?: string; name?: string }
    const kind = body.kind === 'decoration' ? 'decoration' : 'background'
    const name = normalizeText(body.name || file.name)

    await db.insert({
      id,
      kind,
      name,
      url,
      created_at: now(),
    })
    return { ok: true, asset: { id, kind, name, url, createdAt: now() } }
  }

  return { __adepHttp: { status: 405, body: { ok: false, error: 'METHOD_NOT_ALLOWED' } } }
}
