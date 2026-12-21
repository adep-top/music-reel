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
  visitor: string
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
  await db.insert({
    id: input.uploadId,
    visitor_id: input.visitor,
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
  visitor: string
  kind: UploadKind
  videoId?: string | null
  path?: string
}

export type ClaimResult =
  | { ok: true; row: UploadRow; url: string }
  | { ok: false; resp: HttpErrorResp }

/**
 * 核验直传凭证（只校验、不消费）：存在、归属当前访客、用途/作品匹配、可选 path 一致、未用过、对象已落存储。
 * 校验通过返回凭证行 + 公开直链（toStoredUrl 归一）；确认整单可提交后再调 markUploadUsed 标记已用。
 */
export async function claimDirectUpload(input: ClaimInput): Promise<ClaimResult> {
  if (!UPLOAD_ID_RE.test(input.uploadId)) return { ok: false, resp: httpError(400, 'BAD_UPLOAD_ID', '上传凭证格式不正确') }
  const db = input.ctx.cloud.db.table('uploads')
  const row = (await db.where('id', input.uploadId).first()) as UploadRow | null
  if (!row) return { ok: false, resp: httpError(400, 'UPLOAD_INVALID', '上传凭证无效或已过期，请重新上传') }
  if (!input.visitor || row.visitor_id !== input.visitor) {
    return { ok: false, resp: httpError(403, 'UPLOAD_FORBIDDEN', '上传凭证不属于当前访客，已拒绝登记') }
  }
  if (row.kind !== input.kind || String(row.video_id || '') !== String(input.videoId || '')) {
    return { ok: false, resp: httpError(403, 'UPLOAD_FORBIDDEN', '上传凭证与目标不匹配，已拒绝登记') }
  }
  if (input.path && input.path !== row.path) {
    return { ok: false, resp: httpError(400, 'UPLOAD_PATH_MISMATCH', '上传路径与签发凭证不一致，请重新上传') }
  }
  if (row.used_at) return { ok: false, resp: httpError(409, 'UPLOAD_USED', '该上传凭证已使用，请勿重复登记') }
  if (!(await objectExists(input.ctx, row.path))) {
    return { ok: false, resp: httpError(400, 'UPLOAD_OBJECT_MISSING', '未在存储中找到已上传的文件，请重新上传') }
  }
  const url = toStoredUrl((await input.ctx.cloud.storage.getUrl(row.path)).url) as string
  return { ok: true, row, url }
}

/** 消费直传凭证（标记 used_at，一个凭证只能登记一次）。 */
export async function markUploadUsed(ctx: AdepContext, row: UploadRow, visitor: string): Promise<void> {
  const db = ctx.cloud.db.table('uploads')
  await db.where('id', row.id).where('visitor_id', visitor).update({ used_at: now() })
}