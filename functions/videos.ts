// 视频项目：CRUD + 配置保存 + 成片登记
//   GET    /api/videos              列表（?id= 取详情）
//   POST   /api/videos              新建
//   PUT    /api/videos/:id          保存配置 / 更新状态
//   DELETE /api/videos/:id          删除
//   POST   /api/videos/:id/result   登记成片地址与封面
import { genId, now, jsonParseSafe, normalizeText, pathSegments } from './_shared/util'

export interface VideoConfig {
  template: 'mist' | 'wind' | 'clean' | 'neon' | 'film' | 'stage'
  palette: 'pink' | 'mint' | 'sunset' | 'night'
  background: { kind: 'gradient' | 'image'; color?: string; imageUrl?: string; mist: number }
  particles: { enabled: boolean; kind: 'leaf' | 'bubble' | 'glow'; count: number; speed: number }
  card: { radius: number; alpha: number; blur: number; rotate: number; layout: 'stagger' | 'center'; swing: number }
  text: { size: number; color: string; stroke: boolean; scatter: boolean }
  ball: { enabled: boolean; size: number }
  lyricMode: 'cards' | 'plain' | 'none'
}

const DEFAULT_CONFIG: VideoConfig = {
  template: 'mist',
  palette: 'pink',
  background: { kind: 'gradient', color: '#2b2740', mist: 0.55 },
  particles: { enabled: true, kind: 'leaf', count: 18, speed: 1 },
  card: { radius: 22, alpha: 0.28, blur: 14, rotate: 6, layout: 'stagger', swing: 5 },
  text: { size: 44, color: '#ffffff', stroke: true, scatter: true },
  ball: { enabled: true, size: 200 },
  lyricMode: 'cards',
}

function rowToVideo(r: Record<string, unknown>) {
  return {
    id: r.id,
    title: r.title,
    songId: r.song_id,
    config: { ...DEFAULT_CONFIG, ...jsonParseSafe<Partial<VideoConfig>>(r.config_json, {}) },
    status: r.status,
    resultUrl: r.result_url,
    coverUrl: r.cover_url,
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

  // ---------- 列表 / 详情 ----------
  if (ctx.method === 'GET') {
    const queryId = typeof ctx.query.id === 'string' ? ctx.query.id : ''
    const target = id || queryId
    if (target) {
      const row = await db.where('id', target).first()
      if (!row) return { __adepHttp: { status: 404, body: { ok: false, error: 'NOT_FOUND' } } }
      return { ok: true, video: rowToVideo(row) }
    }
    const rows = await db.select().orderBy('created_at', 'desc').limit(50).get()
    return { ok: true, videos: rows.map(rowToVideo) }
  }

  // ---------- 新建 ----------
  if (ctx.method === 'POST' && !id && !action) {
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
    const body = (ctx.body ?? {}) as { resultUrl?: string; coverUrl?: string }
    await db.where('id', id).update({
      status: 'exported',
      result_url: body.resultUrl ?? null,
      cover_url: body.coverUrl ?? null,
      updated_at: now(),
    })
    const row = await db.where('id', id).first()
    return { ok: true, video: rowToVideo(row!) }
  }

  // ---------- 成片上传（multipart webm + 可选封面 jpeg） ----------
  if (ctx.method === 'POST' && action === 'upload-result') {
    if (!id) return { __adepHttp: { status: 400, body: { ok: false, error: 'ID_REQUIRED' } } }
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
      resultUrl = (await ctx.cloud.storage.getUrl(vpath)).url
    }
    const coverFile = ctx.files.find((f) => /image/.test(f.type))
    if (coverFile) {
      const cpath = `videos/${id}-cover.jpg`
      await ctx.cloud.storage.upload(cpath, coverFile.data, {
        visibility: 'public',
        contentType: coverFile.type || 'image/jpeg',
      })
      coverUrl = (await ctx.cloud.storage.getUrl(cpath)).url
    }

    await db.where('id', id).update({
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
      const existing = await db.where('id', id).first()
      const merged = { ...DEFAULT_CONFIG, ...jsonParseSafe<Partial<VideoConfig>>(existing?.config_json, {}), ...body.config }
      patch.config_json = JSON.stringify(merged)
    }
    if (body.status !== undefined) patch.status = body.status
    if (body.resultUrl !== undefined) patch.result_url = body.resultUrl
    if (body.coverUrl !== undefined) patch.cover_url = body.coverUrl
    await db.where('id', id).update(patch)
    const row = await db.where('id', id).first()
    if (!row) return { __adepHttp: { status: 404, body: { ok: false, error: 'NOT_FOUND' } } }
    return { ok: true, video: rowToVideo(row) }
  }

  // ---------- 删除 ----------
  if (ctx.method === 'DELETE') {
    if (!id) return { __adepHttp: { status: 400, body: { ok: false, error: 'ID_REQUIRED' } } }
    await db.where('id', id).delete()
    return { ok: true }
  }

  return { __adepHttp: { status: 405, body: { ok: false, error: 'METHOD_NOT_ALLOWED' } } }
}
