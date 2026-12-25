// R5 直传上传凭证（平台 ST-125：ctx.cloud.storage.getUploadUrl(prefix, ttl, { visibility: 'public' })）。
// 流程：云函数签发 uploadId + PUT 直传 URL（uploads 表记「访客 / 用途 / 目标路径」）→ 浏览器 XHR PUT 直传存储
// → 云函数凭 uploadId 登记（校验归属 + 凭证未被用过 + 对象确实已落存储）→ 写公开直链到业务记录。
// 不开直传能力的环境（本地旧运行时没有 x-visibility=public / 没有 getUploadUrl）返回 DIRECT_UPLOAD_UNAVAILABLE，
// 前端自动回退旧的单次 multipart / 3MB 分片上传，保证本地与旧运行环境可用。
import { now, toStoredUrl } from './util'

export type UploadKind = 'song' | 'video-result' | 'video-cover'

export interface UploadRow {
  id: string
  visitor_id: string
  kind: UploadKind
  video_id: string | null
  path: string
  ext: string
  mime: string
  created_at: number
  used_at: number | null
}

/** 直传 URL 有效期（秒）：15 分钟内完成 PUT 并登记即可（平台 ST-124 缺省 TTL 同一档）。 */
export const DIRECT_UPLOAD_TTL_SECONDS = 900
export const UPLOAD_ID_RE = /^[a-z0-9]{8,40}$/

export interface HttpErrorResp {
  __adepHttp: { status: number; body: { ok: false; error: string; message?: string } }
}

export function httpError(status: number, error: string, message?: string): HttpErrorResp {
  return { __adepHttp: { status, body: message ? { ok: false, error, message } : { ok: false, error } } }
}

/** 24 位随机 hex uploadId。 */
export function genUploadId(): string {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** 当前运行环境不支持直传（返回 200 + ok:false，避免浏览器控制台出现 HTTP 4xx/5xx 噪声，前端据此静默回退）。 */
export function directUploadUnavailable() {
  return { ok: false as const, code: 'DIRECT_UPLOAD_UNAVAILABLE', message: '当前运行环境暂不支持直传，将使用兼容上传' }
}

/** 签名 URL 是否带 public 可见性（ST-125 的 x-visibility=public）；本地旧运行时缺这个参数 → 视为不支持直传。 */
export function supportsPublicUpload(url: string): boolean {
  try {
    return new URL(url, 'http://local.invalid').searchParams.get('x-visibility') === 'public'
  } catch {
    return false
  }
}

/**
 * 把 getUploadUrl(prefix) 返回的目录 URL 改写为目标对象的 PUT 直传地址：
 * 路径末段（前缀目录名）整段替换为 encodeURIComponent(targetPath)，查询串（x-expires / x-signature / x-prefix / x-visibility）原样保留。
 */
export function putUrlForPath(signedUrl: string, targetPath: string): string {
  const isAbs = /^[a-z][a-z0-9+.-]*:\/\//i.test(signedUrl)
  const u = new URL(signedUrl, 'http://local.invalid')
  const idx = u.pathname.lastIndexOf('/')
  u.pathname = u.pathname.slice(0, idx + 1) + encodeURIComponent(targetPath)
  return isAbs ? u.toString() : u.pathname + u.search
}

const AUDIO_EXTS = new Set(['m4a', 'mp3', 'wav', 'ogg', 'aac', 'flac', 'webm', 'opus', 'mp4'])
const AUDIO_MIME: Record<string, string> = {
  m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', aac: 'audio/aac',
  flac: 'audio/flac', webm: 'audio/webm', opus: 'audio/ogg', mp4: 'audio/mp4',
}

/** 音频扩展名白名单归一：非法 / 缺失一律回落 m4a（防路径注入）。 */
export function safeAudioExt(raw: unknown): string {
  const e = String(raw || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6)
  return AUDIO_EXTS.has(e) ? e : 'm4a'
}

export function audioMimeOf(ext: string, rawMime?: unknown): string {
  const m = typeof rawMime === 'string' ? rawMime.trim() : ''
  if (m && /^(audio|video)\/[a-z0-9.+-]+$/i.test(m)) return m
  return AUDIO_MIME[ext] || 'audio/mpeg'
}

function storageOf(ctx: AdepContext) {
  return ctx.cloud.storage as unknown as {
    getUploadUrl?: (prefix: string, ttlSeconds?: number, options?: { visibility?: 'public' | 'private' }) => Promise<{ url: string; expiresAt?: string }>
  }
}

export interface IssueUploadInput {
  ctx: AdepContext
  uploadId: string
  /** 数据归属：会话账号 ref 或游客 id（兼容旧键 visitor）。 */
  owner?: string
  visitor?: string
  kind: UploadKind
  videoId?: string | null
  path: string
  ext: string
  mime: string
  prefix: string
}

export type IssueUploadResult =
  | { ok: true; uploadId: string; uploadUrl: string; path: string; expiresAt: string }
  | { ok: false; code: string; message: string }

/** 签发一个直传 URL 并在 uploads 表记凭证（归属 / 用途 / 目标路径）。 */
export async function issueDirectUpload(input: IssueUploadInput): Promise<IssueUploadResult> {
  const storage = storageOf(input.ctx)
  if (typeof storage?.getUploadUrl !== 'function') return directUploadUnavailable()
  let signed: { url?: string } | null = null
  try {
    signed = await storage.getUploadUrl(input.prefix, DIRECT_UPLOAD_TTL_SECONDS, { visibility: 'public' })
  } catch {
    return directUploadUnavailable()
  }
  const signedUrl = String(signed?.url || '')
  if (!signedUrl || !supportsPublicUpload(signedUrl)) return directUploadUnavailable()
  const uploadUrl = putUrlForPath(signedUrl, input.path)
  const db = input.ctx.cloud.db.table('uploads')
  const owner = String(input.owner ?? input.visitor ?? '')
  await db.insert({
    id: input.uploadId,
    visitor_id: owner,
    kind: input.kind,
    video_id: input.videoId ?? null,
    path: input.path,
    ext: input.ext,
    mime: input.mime,
    created_at: now(),
    used_at: null,
  })
  return {
    ok: true,
    uploadId: input.uploadId,
    uploadUrl,
    path: input.path,
    expiresAt: new Date(Date.now() + DIRECT_UPLOAD_TTL_SECONDS * 1000).toISOString(),
  }
}

/** 存储里是否确实存在该对象（list 精确匹配对象路径；只查元数据不读内容）。 */
async function objectExists(ctx: AdepContext, path: string): Promise<boolean> {
  const storage = ctx.cloud.storage as unknown as {
    list?: (prefix?: string) => Promise<Array<{ path?: string; key?: string; size?: number }>>
  }
  if (typeof storage?.list !== 'function') return false
  let files: Array<{ path?: string; key?: string; size?: number }> = []
  try {
    files = (await storage.list(path)) || []
  } catch {
    return false
  }
  return files.some((f) => {
    const name = String(f?.path || f?.key || '')
    return name === path || name.endsWith('/' + path)
  })
}

export interface ClaimInput {
  ctx: AdepContext
  uploadId: string
  /** 数据归属：会话账号 ref 或游客 id（兼容旧键 visitor）。 */
  owner?: string
  visitor?: string
  kind: UploadKind
  videoId?: string | null
  path?: string
}

export type ClaimResult =
  | { ok: true; row: UploadRow; url: string; already?: boolean; artifact?: Record<string, unknown> }
  | { ok: false; resp: HttpErrorResp }

/**
 * R7-01：凭证已消费（used_at 已置）时，确认该凭证的产物是否已经在库：
 *   · 歌曲：songs 中同一访客且 audio_url 含 `up_<uploadId>` 的记录；
 *   · 成片：videos 该行 result_url 指向本凭证 path（storagePathOfUrl 归一比较）；
 *   · 封面：videos 该行 cover_url 指向本凭证 path。
 * 找到返回业务记录行（幂等成功），找不到返回 null（允许按原逻辑重新登记）。
 */
async function findClaimArtifact(ctx: AdepContext, row: UploadRow, kind: UploadKind, videoId?: string | null): Promise<Record<string, unknown> | null> {
  try {
    const db = ctx.cloud.db
    if (kind === 'song') {
      const rows = (await db.table('songs').where('visitor_id', row.visitor_id).orderBy('created_at', 'desc').limit(200).get()) as unknown as Array<Record<string, unknown>>
      const tag = `up_${row.id}`
      return (rows || []).find((r) => r && String(r.audio_url || '').includes(tag)) || null
    }
    if ((kind === 'video-result' || kind === 'video-cover') && videoId) {
      const v = (await db.table('videos').where('id', videoId).first()) as Record<string, unknown> | null
      if (!v || v.visitor_id !== row.visitor_id) return null
      const field = kind === 'video-result' ? v.result_url : v.cover_url
      return storagePathOfUrl(field) === row.path ? v : null
    }
    return null
  } catch {
    return null
  }
}

/**
 * 核验直传凭证：存在、归属当前访客、用途/作品匹配、可选 path 一致、对象已落存储。
 * R7-01 幂等：若凭证已消费（used_at 已置）但 visitor/kind/videoId/path 均匹配，且该凭证产物已在库 →
 *   返回 { ok:true, already:true, artifact, url }（登记接口据此直接返回已建记录，不重复插入 / 不覆盖 / 不写 parts）；
 *   若产物不存在（上次 mark 后崩溃等）→ 允许按原逻辑重新登记。
 * 不同访客访问该 uploadId 仍 403，不泄露归属。
 */
export async function claimDirectUpload(input: ClaimInput): Promise<ClaimResult> {
  if (!UPLOAD_ID_RE.test(input.uploadId)) return { ok: false, resp: httpError(400, 'BAD_UPLOAD_ID', '上传凭证格式不正确') }
  const db = input.ctx.cloud.db.table('uploads')
  const row = (await db.where('id', input.uploadId).first()) as UploadRow | null
  if (!row) return { ok: false, resp: httpError(400, 'UPLOAD_INVALID', '上传凭证无效或已过期，请重新上传') }
  const owner = String(input.owner ?? input.visitor ?? '')
  if (!owner || row.visitor_id !== owner) {
    return { ok: false, resp: httpError(403, 'UPLOAD_FORBIDDEN', '上传凭证不属于当前访客，已拒绝登记') }
  }
  if (row.kind !== input.kind || String(row.video_id || '') !== String(input.videoId || '')) {
    return { ok: false, resp: httpError(403, 'UPLOAD_FORBIDDEN', '上传凭证与目标不匹配，已拒绝登记') }
  }
  if (input.path && input.path !== row.path) {
    return { ok: false, resp: httpError(400, 'UPLOAD_PATH_MISMATCH', '上传路径与签发凭证不一致，请重新上传') }
  }
  if (row.used_at) {
    const artifact = await findClaimArtifact(input.ctx, row, input.kind, input.videoId)
    if (artifact) {
      let url = ''
      try { url = toStoredUrl((await input.ctx.cloud.storage.getUrl(row.path)).url) as string } catch { /* 回退用记录里的地址 */ }
      if (!url) {
        const stored = input.kind === 'song' ? artifact.audio_url : (input.kind === 'video-cover' ? artifact.cover_url : artifact.result_url)
        url = typeof stored === 'string' ? stored : ''
      }
      return { ok: true, row, url, already: true, artifact }
    }
    // 凭证已用但产物不存在（上次 mark 后写入崩溃）：允许重新登记，由调用方再次 markUploadUsed + 写入
  }
  if (!(await objectExists(input.ctx, row.path))) {
    return { ok: false, resp: httpError(400, 'UPLOAD_OBJECT_MISSING', '未在存储中找到已上传的文件，请重新上传') }
  }
  const url = toStoredUrl((await input.ctx.cloud.storage.getUrl(row.path)).url) as string
  return { ok: true, row, url }
}

/** 消费直传凭证（标记 used_at，一个凭证只能登记一次）。 */
export async function markUploadUsed(ctx: AdepContext, row: UploadRow, owner: string): Promise<void> {
  const db = ctx.cloud.db.table('uploads')
  await db.where('id', row.id).where('visitor_id', owner).update({ used_at: now() })
}
// ---------- R6-02：删除作品 / 歌曲时回收存储对象与 uploads 凭证行 ----------

/**
 * 从落库 URL 解析项目存储对象路径（如 `videos/id_x.webm`、`songs/up_x.m4a`、`videos/id_x.res.part0`）。
 * 站内静态资源（`/assets/audio/...`）与外部 CDN 返回 null——绝不可删站内静态；`site/` 前端发布目录同样拒绝。
 */
export function storagePathOfUrl(url: unknown): string | null {
  if (typeof url !== 'string' || !url) return null
  const m = url.match(/\/files\/([^?#]+)/)
  if (!m) return null
  let p = ''
  try { p = decodeURIComponent(m[1]) } catch { return null }
  if (!p || p.startsWith('/') || p.includes('..') || p.startsWith('site/')) return null
  return /^(songs|videos|assets)\//.test(p) ? p : null
}

/** best-effort 删除一批存储对象：对象不存在 / 单对象失败只 warn 不抛；返回成功调用 remove 的数量。 */
export async function removeStoragePaths(
  ctx: AdepContext,
  paths: Array<string | null | undefined>,
  onFail?: (path: string, err: unknown) => void,
): Promise<number> {
  const storage = ctx.cloud.storage as unknown as { remove?: (path: string) => Promise<void> }
  const safe = (p: unknown): p is string =>
    typeof p === 'string' && /^(songs|videos|assets)\//.test(p) && !p.includes('..') && !p.startsWith('site/') && !p.startsWith('/')
  const uniq = [...new Set(paths.filter(safe))]
  let removed = 0
  for (const p of uniq) {
    try {
      if (typeof storage?.remove === 'function') {
        await storage.remove(p)
        removed++
      }
    } catch (e) {
      // P2-68：单对象失败仍不阻断（best-effort），但把失败通过 onFail 上抛给调用方记录 warnings，
      // 不再只留一句中文日志让用户以为「已彻底清除」。
      console.warn(`[uploads] 删除存储对象失败（已忽略，不阻断响应）：${p}：${(e as Error)?.message || e}`)
      if (onFail) onFail(p, e)
    }
  }
  return removed
}

/** 查询与作品 / 对象路径关联的 uploads 凭证行（best-effort，异常返回空数组）。 */
export async function findUploads(ctx: AdepContext, where: { videoId?: string; paths?: string[] }): Promise<UploadRow[]> {
  try {
    const db = ctx.cloud.db.table('uploads')
    const rows: UploadRow[] = []
    if (where.videoId) {
      const r = await db.where('video_id', where.videoId).limit(200).get()
      rows.push(...(r as unknown as UploadRow[]))
    }
    if (where.paths && where.paths.length) {
      const r = await db.where('path', 'in', where.paths).limit(200).get()
      rows.push(...(r as unknown as UploadRow[]))
    }
    const seen = new Set<string>()
    return rows.filter((r) => {
      if (!r?.id || seen.has(r.id)) return false
      seen.add(r.id)
      return true
    })
  } catch {
    return []
  }
}

/** 删除 uploads 凭证行（best-effort，逐行删，异常忽略）；返回删除行数。 */
export async function deleteUploadRows(ctx: AdepContext, rows: UploadRow[]): Promise<number> {
  let n = 0
  try {
    const db = ctx.cloud.db.table('uploads')
    for (const r of rows) {
      try {
        await db.where('id', r.id).delete()
        n++
      } catch { /* 忽略单行失败 */ }
    }
  } catch { /* 忽略 */ }
  return n
}

// ---------- R6-03：uploads 惰性清扫（签发前顺带执行；不新增定时任务） ----------

export const UPLOAD_UNUSED_TTL_MS = 24 * 3600 * 1000 // 未消费凭证 24h 后回收（对象可能只 PUT 了一半）
export const UPLOAD_USED_KEEP_MS = 7 * 24 * 3600 * 1000 // 已消费行保留 7 天（成片/歌曲本体仍引用对象）
export const UPLOAD_SWEEP_LIMIT = 20 // 每次最多处理 20 行

export interface SweepUploadsResult {
  removedUnused: number
  removedUsed: number
}

/**
 * 惰性清扫 uploads 表：
 *  ① created_at < now-24h 且 used_at IS NULL → 先 best-effort storage.remove(path)（对象可能从未 PUT 成功）再删行；
 *  ② used_at < now-7d 的已消费行 → 只删行，不删对象（成片 / 歌曲记录仍引用）；
 * 每次最多处理 20 行（两类合计）；任何异常吞掉，绝不阻塞签发。
 */
export async function sweepUploads(ctx: AdepContext): Promise<SweepUploadsResult> {
  const out: SweepUploadsResult = { removedUnused: 0, removedUsed: 0 }
  try {
    const db = ctx.cloud.db.table('uploads')
    const t = now()
    const unusedCut = t - UPLOAD_UNUSED_TTL_MS
    const usedCut = t - UPLOAD_USED_KEEP_MS

    // ① 过期未消费：删对象（best-effort）+ 删行
    try {
      // 多取一些再过滤 used_at（DB 条件里没有 IS NULL 语义），只处理前 UPLOAD_SWEEP_LIMIT 条未消费过期行
      const raw = (await db.where('created_at', '<', unusedCut).orderBy('created_at', 'asc').limit(UPLOAD_SWEEP_LIMIT * 3).get()) as unknown as UploadRow[]
      const stale = (raw || []).filter((r) => r && !r.used_at && Number(r.created_at) < unusedCut).slice(0, UPLOAD_SWEEP_LIMIT)
      for (const row of stale) {
        try {
          await removeStoragePaths(ctx, [row.path])
          await db.where('id', row.id).delete()
          out.removedUnused++
        } catch { /* 单行失败忽略 */ }
      }
    } catch { /* 查询失败忽略 */ }

    // ② 已消费超过 7 天：只删行（不删对象）
    const remain = UPLOAD_SWEEP_LIMIT - out.removedUnused
    if (remain > 0) {
      try {
        const raw = (await db.where('used_at', '<', usedCut).orderBy('used_at', 'asc').limit(remain).get()) as unknown as UploadRow[]
        const old = (raw || []).filter((r) => r && r.used_at && Number(r.used_at) < usedCut)
        for (const row of old) {
          try {
            await db.where('id', row.id).delete()
            out.removedUsed++
          } catch { /* 忽略 */ }
        }
      } catch { /* 忽略 */ }
    }
  } catch { /* uploads 表不存在 / DB 异常：吞掉不阻塞签发 */ }
  return out
}
