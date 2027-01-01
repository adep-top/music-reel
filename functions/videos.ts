// 视频项目：CRUD + 配置保存 + 成片登记（按访客归属隔离，R1-01）
//   GET    /api/videos              列表（只返回当前访客的作品；?id= 取详情，跨访客 404）
//   POST   /api/videos              新建
//   PUT    /api/videos/:id          保存配置 / 更新状态（仅归属访客）
//   DELETE /api/videos/:id          删除（仅归属访客）
//   POST   /api/videos/:id/result   登记成片地址与封面（仅归属访客；R5 带 uploadId/coverUploadId = 直传登记，校验凭证归属与对象存在）
//   POST   /api/videos/:id/upload-url  签发成片 / 封面直传 URL（R5，仅归属访客）
//   POST   /api/videos/batch-delete  批量删除（仅归属访客；逐条复用单删级联清理与 warnings 口径）
import {
  genId, now, jsonParseSafe, normalizeText, pathSegments,
  visitorRequiredResp, notFoundResp, toStoredUrl, fromStoredUrl,
} from './_shared/util'
import { resolveIdentity, SESSION_INVALID, sessionInvalidResp } from './_shared/identity'
import {
  genUploadId, issueDirectUpload, claimDirectUpload, markUploadUsed, UPLOAD_ID_RE, type UploadRow,
  sweepUploads, storagePathOfUrl, removeStoragePaths, findUploads, deleteUploadRows,
} from './_shared/uploads'

export interface VideoConfig {
  scheme?: string
  template: 'mist' | 'wind' | 'marble' | 'marbleGlass' | 'marbleFrost' | 'clean' | 'neon' | 'film' | 'stage'
  palette: 'pink' | 'mint' | 'sunset' | 'night'
  background: { kind: 'gradient' | 'image'; color?: string; imageUrl?: string; mist: number }
  particles: { enabled: boolean; kind: 'leaf' | 'bubble' | 'glow'; count: number; speed: number }
  card: { radius: number; alpha: number; blur: number; rotate: number; layout: 'stagger' | 'center'; swing: number }
  text: { size: number; color: string; stroke: boolean; scatter: boolean }
  ball: { enabled: boolean; size: number }
  lyricMode: 'cards' | 'plain' | 'none'
  drop?: Record<string, unknown>
  /** E-32 配置版本：结构演进时递增；旧作品缺省时按 1 兼容，新写入时落库。 */
  configVersion?: number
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

// E-32 配置版本迁移：当前结构版本。破坏性结构调整时递增，并补一个迁移函数。
// v2（v3.208）：乐器机关默认改回关闭（保留 v1 原道具外观）；旧作品若存的是默认自动档（auto），读取时迁移为 off。
export const CONFIG_VERSION = 2

/** 读取侧兼容：合并默认值、确保 configVersion 存在；只在内存里补全，不落库。 */
export function migrateConfig(raw: unknown): { config: VideoConfig; version: number } {
  const base = jsonParseSafe<Partial<VideoConfig>>(typeof raw === 'string' ? raw : raw ?? {}, {})
  const config: VideoConfig = { ...DEFAULT_CONFIG, ...base }
  const storedVersion = Number.isInteger(config.configVersion) && (config.configVersion as number) > 0 ? (config.configVersion as number) : 1
  const drop = config.drop && typeof config.drop === 'object' ? config.drop as Record<string, unknown> : null
  if (storedVersion < 2 && drop) {
    const inst = drop.instrument
    if (inst && typeof inst === 'object' && !Array.isArray(inst) && (inst as Record<string, unknown>).mode === 'auto') {
      config.drop = { ...drop, instrument: { ...(inst as Record<string, unknown>), mode: 'off' } }
    }
  }
  const version = storedVersion
  config.configVersion = version
  return { config, version }
}

/** 成片分片清单 { mime, urls } → 归一化 url；非法 / 空返回 null（R3-01）。 */
function parseParts(raw: unknown): { mime: string; urls: string[] } | null {
  if (raw === null || raw === undefined || raw === '') return null
  try {
    const o = typeof raw === 'string' ? JSON.parse(raw) : raw
    const urls = Array.isArray(o) ? o : (Array.isArray(o?.urls) ? o.urls : [])
    const clean = urls.map((u: unknown) => fromStoredUrl(u)).filter((u: unknown): u is string => typeof u === 'string' && !!u)
    if (!clean.length) return null
    return { mime: typeof o?.mime === 'string' ? o.mime : '', urls: clean }
  } catch {
    return null
  }
}

function rowToVideo(r: Record<string, unknown>) {
  return {
    id: r.id,
    title: r.title,
    songId: r.song_id,
    ...migrateConfig(r.config_json),
    status: r.status,
    resultUrl: fromStoredUrl(r.result_url),
    // R3-01：大文件成片分片清单（>3MB 导出时由 upload-result-chunk + upload-result-complete 写入）；旧单文件记录为 null
    resultParts: parseParts(r.result_parts_json),
    coverUrl: fromStoredUrl(r.cover_url),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }
}

type CascadeScope = 'layout' | 'share' | 'storage'
type CascadeWarning = { scope: CascadeScope; code: string }

/**
 * 删除单条作品行 + 级联清理（单删与批量删除共用同一份实现，口径不得分叉）。
 * 作品行删除成功即视为删除成功；布局/分享/存储清理失败不阻断，按 scope 去重收集 warnings，
 * 日志用结构化字段 {videoId, scope, code, message} 供按 videoId 检索。
 */
async function deleteVideoCascade(
  ctx: AdepContext,
  db: AdepCloudDbTable,
  existing: Record<string, unknown>,
  owner: string,
): Promise<CascadeWarning[]> {
  const id = String(existing.id)
  await db.where('id', id).where('visitor_id', owner).delete()
  const warnings: CascadeWarning[] = []
  const recordWarn = (scope: CascadeScope, code: string, e: unknown) => {
    // 同一 scope 只记一条：多路径/多次失败不该刷屏，前端只需要知道「哪类没清干净」
    if (warnings.some((w) => w.scope === scope)) return
    warnings.push({ scope, code })
    console.warn('[videos] cascade cleanup failed', { videoId: id, scope, code, message: (e as Error)?.message || String(e) })
  }
  // P2-57：级联清理该作品的布局结论缓存；只删本人 owner 的行，不碰别的访客 / 账号的结论。
  try {
    await ctx.cloud.db.table('drop_layouts').where('video_id', id).where('owner', owner).delete()
  } catch (e) {
    recordWarn('layout', 'LAYOUT_CLEAN_FAILED', e)
  }
  // P2-59：级联清理该作品的分享行（仅本人 owner）；分享封面对象 best-effort 回收。
  try {
    const shareRows = await ctx.cloud.db.table('video_shares').where('video_id', id).where('owner', owner).get()
    for (const s of shareRows || []) {
      try {
        await ctx.cloud.storage.remove?.(`shares/${String(s.code)}.jpg`)
      } catch { /* 单对象失败忽略 */ }
    }
    await ctx.cloud.db.table('video_shares').where('video_id', id).where('owner', owner).delete()
  } catch (e) {
    recordWarn('share', 'SHARE_CLEAN_FAILED', e)
  }
  // R6-02：删行后 best-effort 清理存储对象（单文件成片 / 封面 / 全部分片 / 该作品关联 uploads 行）；站内 /assets/... 不可删；失败不阻断响应
  try {
    const paths: Array<string | null> = [
      storagePathOfUrl(existing?.result_url),
      storagePathOfUrl(existing?.cover_url),
      `videos/${id}.webm`,
      `videos/${id}.mp4`,
      `videos/${id}-cover.jpg`,
    ]
    const parts = parseParts(existing?.result_parts_json)
    if (parts) for (const u of parts.urls) paths.push(storagePathOfUrl(u))
    // 列出该作品前缀下的残留分片（videos/<id>.res.partN 等）；只认严格属于本作品的前缀，避免误删相邻 id
    try {
      const listed = await ctx.cloud.storage.list(`videos/${id}`)
      const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(`^videos/${esc}(\\.|-cover\\.)`)
      for (const f of listed || []) {
        const p = String((f as { path?: string; key?: string }).path || (f as { key?: string }).key || '')
        if (re.test(p)) paths.push(p)
      }
    } catch { /* list 不可用 / 失败忽略 */ }
    const known = [...new Set(paths.filter((x): x is string => !!x))]
    const uploads = await findUploads(ctx, { videoId: id, paths: known })
    for (const u of uploads) {
      const up = (u as { path?: string }).path
      if (typeof up === 'string' && (up.startsWith(`videos/${id}.`) || up.startsWith(`videos/${id}-cover.`))) paths.push(up)
    }
    // P2-68：单对象删除失败在 removeStoragePaths 内部被吞（best-effort），这里通过 onFail 收回告警，
    // 否则「存储清理失败」永远不上报，前端会以为清干净了。
    await removeStoragePaths(ctx, paths, (path, err) => recordWarn('storage', 'STORAGE_CLEAN_FAILED', err))
    await deleteUploadRows(ctx, uploads)
  } catch (e) {
    recordWarn('storage', 'STORAGE_CLEAN_FAILED', e)
  }
  return warnings
}

export default async function videos(ctx: AdepContext) {
  const segs = pathSegments(ctx, 'videos')
  // 约定：/api/videos[:/action] 或 /api/videos/:id[/action]
  let id = ''
  let action = ''
  if (segs[0] === 'result' || segs[0] === 'upload-result' || segs[0] === 'batch-delete') {
    action = segs[0]
  } else {
    id = segs[0] || ''
    action = segs[1] || ''
  }
  const db = ctx.cloud.db.table('videos')
  const identity = await resolveIdentity(ctx)
  if (identity === SESSION_INVALID) return sessionInvalidResp()
  const owner = identity.owner

  // 取当前访客自己的作品；不存在或属于别人都返回 null（对外统一 404，不泄露存在性）
  async function ownedRow(vid: string) {
    if (!owner || !vid) return null
    const row = await db.where('id', vid).first()
    if (!row || row.visitor_id !== owner) return null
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
    if (!owner) return { ok: true, videos: [], total: 0, hasMore: false, nextCursor: '' }
    // P2-68：服务端真实总数（不受 limit 影响）+ updated_at DESC / id DESC 游标分页（禁 offset：编辑会重排，offset 翻页会重复/漏项）。
    // 链式 DB API 无 orWhere，复合游标比较走参数化直通 db.query（绑值、不拼串）；游标编码 `<updatedAt>:<id>`。
    const limitRaw = Number(ctx.query.limit)
    const limit = Number.isFinite(limitRaw) && limitRaw >= 1 ? Math.min(Math.floor(limitRaw), 100) : 50
    const total = await db.where('visitor_id', owner).count()
    const cursorRaw = typeof ctx.query.cursor === 'string' ? ctx.query.cursor : ''
    let rows: Record<string, unknown>[] = []
    const baseSelect = 'SELECT * FROM videos WHERE visitor_id = ?'
    if (cursorRaw) {
      const sep = cursorRaw.indexOf(':')
      const cTs = Number(cursorRaw.slice(0, sep))
      const cId = cursorRaw.slice(sep + 1)
      if (sep > 0 && Number.isFinite(cTs) && cId) {
        rows = await ctx.cloud.db.query(
          `${baseSelect} AND (updated_at < ? OR (updated_at = ? AND id < ?)) ORDER BY updated_at DESC, id DESC LIMIT ?`,
          [owner, cTs, cTs, cId, limit],
        )
      } else {
        // 游标非法 → 回第一页（不把脏游标当过滤条件）
        rows = await ctx.cloud.db.query(
          `${baseSelect} ORDER BY updated_at DESC, id DESC LIMIT ?`,
          [owner, limit],
        )
      }
    } else {
      rows = await ctx.cloud.db.query(
        `${baseSelect} ORDER BY updated_at DESC, id DESC LIMIT ?`,
        [owner, limit],
      )
    }
    const list = Array.isArray(rows) ? rows : []
    const last = list[list.length - 1]
    const nextCursor = list.length === limit && last ? `${last.updated_at}:${last.id}` : ''
    return { ok: true, videos: list.map(rowToVideo), total, hasMore: !!nextCursor, nextCursor }
  }

  // ---------- 新建 ----------
  if (ctx.method === 'POST' && !id && !action) {
    if (!owner) return visitorRequiredResp()
    const body = (ctx.body ?? {}) as {
      title?: string
      songId?: string
      config?: Partial<VideoConfig>
    }
    const vid = genId()
    const title = normalizeText(body.title || '未命名 MV')
    const config = { ...DEFAULT_CONFIG, ...(body.config ?? {}), configVersion: CONFIG_VERSION }
    const ts = now()
    await db.insert({
      id: vid,
      visitor_id: owner,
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

  // ---------- 直传签发（R5）：POST /api/videos/:id/upload-url → 成片 videos/<id>.<ext> + 封面 videos/<id>-cover.jpg ----------
  // 只给归属访客签发（ownedRow 校验，别人的作品一律 404）；PUT 直传后走 POST /api/videos/:id/result 凭 uploadId 登记。
  if (ctx.method === 'POST' && action === 'upload-url') {
    if (!id) return { __adepHttp: { status: 400, body: { ok: false, error: 'ID_REQUIRED' } } }
    const existing = await ownedRow(id)
    if (!existing) return notFoundResp()
    await sweepUploads(ctx) // R6-03：惰性清扫过期凭证（异常吞掉，不阻塞签发）
    const body = (ctx.body ?? {}) as { ext?: string; withCover?: boolean }
    const ext = /mp4/i.test(String(body.ext || '')) ? 'mp4' : 'webm'
    const mime = ext === 'mp4' ? 'video/mp4' : 'video/webm'
    const videoUploadId = genUploadId()
    const issued = await issueDirectUpload({
      ctx, uploadId: videoUploadId, owner, kind: 'video-result', videoId: id,
      path: `videos/${id}.${ext}`, ext, mime, prefix: 'videos/',
    })
    if (!issued.ok) return issued
    let cover: { uploadId: string; uploadUrl: string; path: string; expiresAt: string } | null = null
    if (body.withCover !== false) {
      const coverUploadId = genUploadId()
      const c = await issueDirectUpload({
        ctx, uploadId: coverUploadId, owner, kind: 'video-cover', videoId: id,
        path: `videos/${id}-cover.jpg`, ext: 'jpg', mime: 'image/jpeg', prefix: 'videos/',
      })
      if (c.ok) cover = { uploadId: c.uploadId, uploadUrl: c.uploadUrl, path: c.path, expiresAt: c.expiresAt }
    }
    return { ok: true, uploadId: issued.uploadId, uploadUrl: issued.uploadUrl, path: issued.path, expiresAt: issued.expiresAt, mime, cover }
  }

  // ---------- 成片登记（外部 URL / R5 直传登记） ----------
  if (ctx.method === 'POST' && action === 'result') {
    if (!id) return { __adepHttp: { status: 400, body: { ok: false, error: 'ID_REQUIRED' } } }
    const existing = await ownedRow(id)
    if (!existing) return notFoundResp()
    const body = (ctx.body ?? {}) as {
      resultUrl?: string; coverUrl?: string
      uploadId?: string; coverUploadId?: string
      path?: string; coverPath?: string
    }
    const uploadId = typeof body.uploadId === 'string' ? body.uploadId : ''
    const coverUploadId = typeof body.coverUploadId === 'string' ? body.coverUploadId : ''
    if (uploadId || coverUploadId) {
      // R5 直传登记：凭证必须属于当前访客 + 当前作品 + 对象确实已 PUT 到存储；直链由平台 getUrl 生成，不信任客户端 URL。
      // 两项凭证都校验通过后才一起消费（避免封面校验失败却把成片凭证白白标记已用）。
      let resultUrl: string | null = toStoredUrl(body.resultUrl ?? null)
      let coverUrl: string | null = toStoredUrl(body.coverUrl ?? null)
      const patch: Record<string, AdepSqlValue> = { status: 'exported', updated_at: now() }
      const claims: Array<{ row: UploadRow }> = []
      if (uploadId) {
        if (!UPLOAD_ID_RE.test(uploadId)) return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_UPLOAD_ID', message: '上传凭证格式不正确' } } }
        const claim = await claimDirectUpload({
          ctx, uploadId, owner, kind: 'video-result', videoId: id,
          path: body.path ? String(body.path) : undefined,
        })
        if (!claim.ok) return claim.resp
        // R7-01 幂等：凭证已消费且该行 result_url 已指向本凭证 path → 直接返回已建记录（already:true），不覆盖 / 不写 parts / 不重复消费
        if (claim.already && claim.artifact) {
          return { ok: true, video: rowToVideo(claim.artifact), via: 'direct', already: true }
        }
        claims.push({ row: claim.row })
        resultUrl = claim.url
        patch.result_parts_json = null // 新直传单文件成片：清掉历史分片清单，作品库按单文件直链流式播放
      }
      if (coverUploadId) {
        if (!UPLOAD_ID_RE.test(coverUploadId)) return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_UPLOAD_ID', message: '上传凭证格式不正确' } } }
        const c = await claimDirectUpload({
          ctx, uploadId: coverUploadId, owner, kind: 'video-cover', videoId: id,
          path: body.coverPath ? String(body.coverPath) : undefined,
        })
        if (!c.ok) return c.resp
        if (c.already && c.artifact) {
          coverUrl = c.url
        } else {
          claims.push({ row: c.row })
          coverUrl = c.url
        }
      }
      patch.result_url = resultUrl
      patch.cover_url = coverUrl
      await db.where('id', id).where('visitor_id', owner).update(patch)
      for (const c of claims) await markUploadUsed(ctx, c.row, owner)
      const row = await db.where('id', id).first()
      return { ok: true, video: rowToVideo(row!), via: 'direct' }
    }
    await db.where('id', id).where('visitor_id', owner).update({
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

    await db.where('id', id).where('visitor_id', owner).update({
      status: 'exported',
      result_url: resultUrl,
      result_parts_json: null, // R5：单文件成片覆盖旧的成片时清掉历史分片清单，避免作品库仍按分片组装
      cover_url: coverUrl,
      updated_at: now(),
    })
    const row = await db.where('id', id).first()
    return { ok: true, video: rowToVideo(row!) }
  }

  // ---------- 成片分片上传（R3-01）：线上单次请求 >~6MB 触发 RPC 帧上限 / OOM，默认 30s 成片 ~14MB 必须分片 ----------
  // 每片 POST /api/videos/:id/upload-result-chunk（multipart: chunk, uploadId, index, total）→ videos/<id>.res.part<index>
  // 全部传完 POST /api/videos/:id/upload-result-complete（multipart: uploadId, total, mime + 可选封面 cover）
  if (ctx.method === 'POST' && action === 'upload-result-chunk') {
    const existing = await ownedRow(id)
    if (!existing) return notFoundResp()
    const body = (ctx.body ?? {}) as { uploadId?: string; index?: number | string; total?: number | string }
    const uploadId = String(body.uploadId || '')
    const index = Number(body.index)
    const total = Number(body.total)
    if (!/^[a-z0-9]{8,40}$/.test(uploadId)) return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_UPLOAD_ID' } } }
    if (!Number.isInteger(index) || index < 0 || index >= 600) return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_INDEX' } } }
    if (!Number.isInteger(total) || total < 1 || total > 600 || index >= total) return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_TOTAL' } } }
    const chunk = ctx.files[0]
    if (!chunk) return { __adepHttp: { status: 400, body: { ok: false, error: 'CHUNK_REQUIRED' } } }
    if (chunk.data.length > 4 * 1024 * 1024) return { __adepHttp: { status: 413, body: { ok: false, error: 'CHUNK_TOO_LARGE' } } }
    const vpath = `videos/${id}.res.part${index}`
    await ctx.cloud.storage.upload(vpath, chunk.data, { visibility: 'public', contentType: 'application/octet-stream' })
    return { ok: true, uploadId, index, size: chunk.data.length, total }
  }

  if (ctx.method === 'POST' && action === 'upload-result-complete') {
    const existing = await ownedRow(id)
    if (!existing) return notFoundResp()
    const body = (ctx.body ?? {}) as { uploadId?: string; total?: number | string; mime?: string }
    const uploadId = String(body.uploadId || '')
    const total = Number(body.total)
    if (!/^[a-z0-9]{8,40}$/.test(uploadId) || !Number.isInteger(total) || total < 1 || total > 600) {
      return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_UPLOAD_META' } } }
    }
    const prefix = `videos/${id}.res.part`
    const files = await ctx.cloud.storage.list(prefix)
    const byIndex = new Map<number, string>()
    for (const f of files) {
      const name = (f as { path?: string; key?: string }).path || (f as { key?: string }).key || ''
      const m = String(name).match(/\.part(\d+)$/)
      if (m) byIndex.set(Number(m[1]), String(name))
    }
    const urls: string[] = []
    for (let i = 0; i < total; i++) {
      const p = byIndex.get(i)
      if (!p) return { __adepHttp: { status: 400, body: { ok: false, error: 'CHUNK_MISSING', message: `缺少第 ${i + 1}/${total} 片，请重新上传` } } }
      urls.push(toStoredUrl((await ctx.cloud.storage.getUrl(p)).url) as string)
    }
    const mime = String(body.mime || 'video/webm')
    let coverUrl: string | null = existing.cover_url ? String(existing.cover_url) : null
    const coverFile = ctx.files.find((f) => /image/.test(f.type))
    if (coverFile) {
      const cpath = `videos/${id}-cover.jpg`
      await ctx.cloud.storage.upload(cpath, coverFile.data, { visibility: 'public', contentType: coverFile.type || 'image/jpeg' })
      coverUrl = toStoredUrl((await ctx.cloud.storage.getUrl(cpath)).url)
    }
    await db.where('id', id).where('visitor_id', owner).update({
      status: 'exported',
      result_url: urls[0],
      result_parts_json: JSON.stringify({ mime, urls }),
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
      const merged = { ...DEFAULT_CONFIG, ...jsonParseSafe<Partial<VideoConfig>>(existing?.config_json, {}), ...body.config, configVersion: CONFIG_VERSION }
      patch.config_json = JSON.stringify(merged)
    }
    if (body.status !== undefined) patch.status = body.status
    if (body.resultUrl !== undefined) patch.result_url = toStoredUrl(body.resultUrl)
    if (body.coverUrl !== undefined) patch.cover_url = toStoredUrl(body.coverUrl)
    await db.where('id', id).where('visitor_id', owner).update(patch)
    const row = await db.where('id', id).first()
    if (!row) return notFoundResp()
    return { ok: true, video: rowToVideo(row) }
  }

  // ---------- 批量删除（P2-83）：POST /api/videos/batch-delete { ids } ----------
  // 单请求只处理有限条数（前端按 10 条分批串行发），逐条走 ownedRow 归属校验与 deleteVideoCascade，
  // 某条失败（不属于本人 / 删除异常）只记入 failed，不中断其余作品；warnings 带 id 供前端定位。
  if (ctx.method === 'POST' && !id && action === 'batch-delete') {
    const MAX_BATCH_DELETE = 20
    const VIDEO_ID_RE = /^[A-Za-z0-9_-]{8,64}$/
    const body = (ctx.body ?? {}) as { ids?: unknown }
    const rawIds = Array.isArray(body.ids) ? body.ids : null
    if (!rawIds) {
      return { __adepHttp: { status: 400, body: { ok: false, error: 'BAD_IDS', message: '请选择要删除的作品' } } }
    }
    if (rawIds.length > MAX_BATCH_DELETE) {
      return { __adepHttp: { status: 400, body: { ok: false, error: 'TOO_MANY_IDS', message: `单次最多删除 ${MAX_BATCH_DELETE} 个作品` } } }
    }
    if (!owner) return visitorRequiredResp()
    const deleted: string[] = []
    const failed: Array<{ id: string; code: string; message: string }> = []
    const warnings: Array<{ id: string; scope: CascadeScope; code: string }> = []
    const seen = new Set<string>()
    for (const raw of rawIds) {
      const vid = typeof raw === 'string' ? raw.trim() : ''
      if (!VIDEO_ID_RE.test(vid)) {
        failed.push({ id: String(raw ?? '').slice(0, 64), code: 'INVALID_ID', message: '作品 ID 格式不正确' })
        continue
      }
      if (seen.has(vid)) continue // 重复 id 幂等去重，不重复计数
      seen.add(vid)
      const row = await ownedRow(vid)
      if (!row) {
        failed.push({ id: vid, code: 'NOT_FOUND', message: '作品不存在或不属于当前访客' })
        continue
      }
      try {
        const ws = await deleteVideoCascade(ctx, db, row, owner)
        deleted.push(vid)
        for (const w of ws) warnings.push({ id: vid, ...w })
      } catch (e) {
        failed.push({ id: vid, code: 'DELETE_FAILED', message: '删除作品失败，请重试' })
        console.warn('[videos] batch delete failed', { videoId: vid, message: (e as Error)?.message || String(e) })
      }
    }
    return { ok: true, deleted, failed, warnings }
  }

  // ---------- 删除 ----------
  if (ctx.method === 'DELETE') {
    if (!id) return { __adepHttp: { status: 400, body: { ok: false, error: 'ID_REQUIRED' } } }
    const existing = await ownedRow(id)
    if (!existing) return notFoundResp()
    // P2-68：级联清理失败不再静默吞——作品行删除成功照旧返回 ok:true（用户视角作品确实没了），
    // 但响应体带 warnings: [{scope, code}] 供前端如实告知；批量删除共用 deleteVideoCascade 同一口径。
    const warnings = await deleteVideoCascade(ctx, db, existing, owner)
    return { ok: true, warnings }
  }

  return { __adepHttp: { status: 405, body: { ok: false, error: 'METHOD_NOT_ALLOWED' } } }
}
