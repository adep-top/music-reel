// 视频项目：CRUD + 配置保存 + 成片登记（按访客归属隔离，R1-01）
//   GET    /api/videos              列表（只返回当前访客的作品；?id= 取详情，跨访客 404）
//   POST   /api/videos              新建
//   PUT    /api/videos/:id          保存配置 / 更新状态（仅归属访客）
//   DELETE /api/videos/:id          删除（仅归属访客）
//   POST   /api/videos/:id/result   登记成片地址与封面（仅归属访客）
import {
  genId, now, jsonParseSafe, normalizeText, pathSegments,
  visitorIdOf, visitorRequiredResp, notFoundResp, toStoredUrl, fromStoredUrl,
} from './_shared/util'

export interface VideoConfig {
  template: 'mist' | 'wind' | 'marble' | 'marbleGlass' | 'marbleFrost' | 'clean' | 'neon' | 'film' | 'stage'
  palette: 'pink' | 'mint' | 'sunset' | 'night'
  background: { kind: 'gradient' | 'image'; color?: string; imageUrl?: string; mist: number }
  particles: { enabled: boolean; kind: 'leaf' | 'bubble' | 'glow'; count: number; speed: number }
  card: { radius: number; alpha: number; blur: number; rotate: number; layout: 'stagger' | 'center'; swing: number }
  text: { size: number; color: string; stroke: boolean; scatter: boolean }
  ball: { enabled: boolean; size: number }
  lyricMode: 'cards' | 'plain' | 'none'
}

// 新作品默认使用当前主推模板「弹珠落片 · 霜玻风铃」（推荐档位 球 160 / 重力 680）：
// 容量守卫与输入校验从进入编排台第一刻就生效；不适用时可随时在右侧「风格」切换到其它模板。
const DEFAULT_CONFIG: VideoConfig = {
  template: 'marbleFrost',
  palette: 'pink',
  background: { kind: 'gradient', color: '#2b2740', mist: 0.55 },
  particles: { enabled: true, kind: 'leaf', count: 18, speed: 1 },
  card: { radius: 22, alpha: 0.28, blur: 14, rotate: 6, layout: 'stagger', swing: 5 },
  text: { size: 44, color: '#ffffff', stroke: true, scatter: true },
  ball: { enabled: true, size: 160 },
  lyricMode: 'cards',
}

function rowToVideo(r: Record<string, unknown>) {
  return {
    id: r.id,
    title: r.title,
    songId: r.song_id,
    config: { ...DEFAULT_CONFIG, ...jsonParseSafe<Partial<VideoConfig>>(r.config_json, {}) },
    status: r.status,
    resultUrl: fromStoredUrl(r.result_url),
    coverUrl: fromStoredUrl(r.cover_url),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }
}

export default async function videos(ctx: AdepContext) {
  const segs = pathSegments(ctx, 'videos')
  // 约定：/api/videos[:/action] 或 /api/videos/:id[/action]
  let id = ''
  let action = ''
  if (segs[0] === 'result' || segs[0] === 'upload-result') {
    action = segs[0]
  } else {
    id = segs[0] || ''
    action = segs[1] || ''
  }
  const db = ctx.cloud.db.table('videos')
  const visitor = visitorIdOf(ctx)

  // 取当前访客自己的作品；不存在或属于别人都返回 null（对外统一 404，不泄露存在性）
  async function ownedRow(vid: string) {
    if (!visitor || !vid) return null
    const row = await db.where('id', vid).first()
    if (!row || row.visitor_id !== visitor) return null
    return row
  }

  // ---------- 列表 / 详情 ----------
  if (ctx.method === 'GET') {
    const queryId = typeof ctx.query.id === 'string' ? ctx.query.id : ''
    const target = id || queryId
    if (target) {
      const row = await ownedRow(target)
      if (!row) return notFoundResp()
      return { ok: true, video: rowToVideo(row) }
    }
    if (!visitor) return { ok: true, videos: [] }
    const rows = await db.where('visitor_id', visitor).orderBy('created_at', 'desc').limit(50).get()
    return { ok: true, videos: rows.map(rowToVideo) }
  }

  // ---------- 新建 ----------
  if (ctx.method === 'POST' && !id && !action) {
    if (!visitor) return visitorRequiredResp()
    const body = (ctx.body ?? {}) as {
      title?: string
      songId?: string
      config?: Partial<VideoConfig>
    }
    const vid = genId()
    const title = normalizeText(body.title || '未命名 MV')
    const config = { ...DEFAULT_CONFIG, ...(body.config ?? {}) }
    const ts = now()
    await db.insert({
      id: vid,
      visitor_id: visitor,
      title,
      song_id: body.songId ?? null,
      config_json: JSON.stringify(config),
      status: 'draft',
      result_url: null,
      cover_url: null,
      created_at: ts,
      updated_at: ts,
    })
    const row = await db.where('id', vid).first()
    return { ok: true, video: rowToVideo(row!) }
  }

  // ---------- 成片登记（外部 URL） ----------
  if (ctx.method === 'POST' && action === 'result') {
    if (!id) return { __adepHttp: { status: 400, body: { ok: false, error: 'ID_REQUIRED' } } }
    const existing = await ownedRow(id)
    if (!existing) return notFoundResp()
    const body = (ctx.body ?? {}) as { resultUrl?: string; coverUrl?: string }
    await db.where('id', id).where('visitor_id', visitor).update({
      status: 'exported',
      result_url: toStoredUrl(body.resultUrl ?? null),
      cover_url: toStoredUrl(body.coverUrl ?? null),
      updated_at: now(),
    })
    const row = await db.where('id', id).first()
    return { ok: true, video: rowToVideo(row!) }
  }

  // ---------- 成片上传（multipart webm + 可选封面 jpeg） ----------
  if (ctx.method === 'POST' && action === 'upload-result') {
    if (!id) return { __adepHttp: { status: 400, body: { ok: false, error: 'ID_REQUIRED' } } }
    const existing = await ownedRow(id)
    if (!existing) return notFoundResp()
    const videoFile = ctx.files.find((f) => /video|webm|mp4/.test(f.type) || /\.(webm|mp4|mov)$/i.test(f.name))
    let resultUrl: string | null = null
    let coverUrl: string | null = null

    if (videoFile) {
      // T6：按上传类型/MIME 决定扩展名（webm 或 mp4），成片链接与下载文件名保持一致
      const isMp4 = /mp4/.test(videoFile.type || '') || /\.mp4$/i.test(videoFile.name || '')
      const vpath = `videos/${id}.${isMp4 ? 'mp4' : 'webm'}`
      await ctx.cloud.storage.upload(vpath, videoFile.data, {
        visibility: 'public',
        contentType: videoFile.type || (isMp4 ? 'video/mp4' : 'video/webm'),
      })
      // R1-02：只落库与 origin 无关的相对路径，换端口 / 换域名不裂图
      resultUrl = toStoredUrl((await ctx.cloud.storage.getUrl(vpath)).url)
    }
    const coverFile = ctx.files.find((f) => /image/.test(f.type))
    if (coverFile) {
      const cpath = `videos/${id}-cover.jpg`
      await ctx.cloud.storage.upload(cpath, coverFile.data, {
        visibility: 'public',
        contentType: coverFile.type || 'image/jpeg',
      })
      coverUrl = toStoredUrl((await ctx.cloud.storage.getUrl(cpath)).url)
    }

    await db.where('id', id).where('visitor_id', visitor).update({
      status: 'exported',
      result_url: resultUrl,
      cover_url: coverUrl,
      updated_at: now(),
    })
    const row = await db.where('id', id).first()
    return { ok: true, video: rowToVideo(row!) }
  }

  // ---------- 保存配置 ----------
  if (ctx.method === 'PUT') {
    if (!id) return { __adepHttp: { status: 400, body: { ok: false, error: 'ID_REQUIRED' } } }
    const existing = await ownedRow(id)
    if (!existing) return notFoundResp()
    const body = (ctx.body ?? {}) as {
      title?: string
      config?: Partial<VideoConfig>
      status?: 'draft' | 'exported'
      resultUrl?: string | null
      coverUrl?: string | null
    }
    const patch: Record<string, unknown> = { updated_at: now() }
    if (body.title !== undefined) patch.title = normalizeText(body.title)
    if (body.config !== undefined) {
      const merged = { ...DEFAULT_CONFIG, ...jsonParseSafe<Partial<VideoConfig>>(existing?.config_json, {}), ...body.config }
      patch.config_json = JSON.stringify(merged)
    }
    if (body.status !== undefined) patch.status = body.status
    if (body.resultUrl !== undefined) patch.result_url = toStoredUrl(body.resultUrl)
    if (body.coverUrl !== undefined) patch.cover_url = toStoredUrl(body.coverUrl)
    await db.where('id', id).where('visitor_id', visitor).update(patch)
    const row = await db.where('id', id).first()
    if (!row) return notFoundResp()
    return { ok: true, video: rowToVideo(row) }
  }

  // ---------- 删除 ----------
  if (ctx.method === 'DELETE') {
    if (!id) return { __adepHttp: { status: 400, body: { ok: false, error: 'ID_REQUIRED' } } }
    const existing = await ownedRow(id)
    if (!existing) return notFoundResp()
    await db.where('id', id).where('visitor_id', visitor).delete()
    return { ok: true }
  }

  return { __adepHttp: { status: 405, body: { ok: false, error: 'METHOD_NOT_ALLOWED' } } }
}