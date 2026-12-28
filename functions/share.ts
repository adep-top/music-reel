// P2-59 作品分享闭环：只读分享页 + 作者侧开启 / 关闭 / 封面。
//
//   公开只读页（无登录）：
//     GET  /api/share/<code>            完整 HTML（服务端渲染，无 JS 也能看；active 200 / revoked 410 / 作品删除或码不存在 404）
//
//   作者侧接口（归属校验与 videos.ts 同口径：identity.owner，不信 body；跨访客一律 404，不泄露存在性）：
//     POST /api/share/open              body { videoId } → 开启 / 幂等返回同一 code
//     POST /api/share/close             body { code }   → 关闭（status=revoked，旧链接进 410 页）
//     GET  /api/share/by-video/:videoId 读取当前作品分享状态
//     POST /api/share/<code>/cover      multipart jpeg → 上传分享封面（落 shares/<code>.jpg，公共对象）
//
// 口径：
// - code 为 crypto 随机 8 位，去掉易混字符 0/O/1/l/I，不含 owner 任何标识；video_id 唯一。
// - 标题 / meta（时长、句数、字数、节拍）来自快照；媒体（成片 / 封面）P2-60 起实时取当前作品导出，不读旧 media_json 快照。
// - 页面 HTML 与响应体绝不出现 owner / visitor id / 昵称 / 邮箱 / account_ref。
// - 分享页响应 `Cache-Control: no-store`：关闭后立刻生效，不被缓存住旧内容。
import {
  now, jsonParseSafe, normalizeText, pathSegments,
  visitorRequiredResp, notFoundResp, toStoredUrl, fromStoredUrl,
} from './_shared/util'
import { resolveIdentity, SESSION_INVALID, sessionInvalidResp } from './_shared/identity'

// 去掉易混字符 0 / O / 1 / l / I
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_RE = /^[A-Za-z0-9]{4,16}$/

function genShareCode(): string {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join('')
}

interface ShareMedia {
  resultUrl: string | null
  mime: string
  parts: { mime: string; urls: string[] } | null
}

/** 分片清单解析（与 videos.ts 同口径）；非法 / 空返回 null。 */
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

function parsePartsRow(row: Record<string, unknown>): ShareMedia {
  const parts = parseParts(row.result_parts_json)
  return {
    resultUrl: fromStoredUrl(row.result_url),
    mime: parts?.mime || '',
    parts,
  }
}

/**
 * 当前作品行的媒体口径（P2-60：分享页媒体实时取当前导出，不读旧快照）。
 * - parts 长度 > 1：分片成片，partUrls 全量逐片（part0 不得当完整成片下载）；
 * - parts 长度 == 1：按单文件处理（可播）；
 * - 无 parts：单文件成片，取 result_url。
 */
function currentMedia(videoRow: Record<string, unknown>): { singleUrl: string | null; partUrls: string[] | null; mime: string } {
  const parts = parseParts(videoRow.result_parts_json)
  if (parts && parts.urls.length > 1) {
    return { singleUrl: null, partUrls: parts.urls, mime: parts.mime }
  }
  if (parts && parts.urls.length === 1) {
    return { singleUrl: parts.urls[0], partUrls: null, mime: parts.mime }
  }
  return { singleUrl: fromStoredUrl(videoRow.result_url), partUrls: null, mime: parts?.mime || '' }
}

/** 自定义分享封面：存储路径以 shares/ 开头（POST /api/share/:code/cover 写入的 shares/<code>.jpg）。
 *  存储 URL 可能是 `files/shares%2F<code>.jpg`（`%2F` 编码），先 decodeURIComponent 再判（解码失败保留原串）。 */
function isShareCover(stored: unknown): boolean {
  if (!stored || typeof stored !== 'string') return false
  let raw = stored.trim()
  try { raw = decodeURIComponent(raw) } catch { /* 解码失败保留原串 */ }
  return /(?:^|\/files\/)shares\//.test(raw)
}

/** 缓存击穿查询串：媒体对象 1h fresh，同路径重导会把 v1 钉住；版本取作品行 `updated_at`，URL 随之变化即必然 miss。
 *  已带查询串用 `&` 拼接；缺 `updated_at` 不带串（不引入 NaN/undefined）。 */
function cacheBust(url: string | null, version: unknown): string | null {
  if (!url) return null
  const v = Number(version)
  if (!Number.isFinite(v) || v <= 0) return url
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}v=${v}`
}

function headerOf(headers: unknown, name: string): string {
  if (!headers) return ''
  const get = (headers as { get?: (k: string) => string | null }).get
  if (typeof get === 'function') return String(get.call(headers, name) || '')
  const obj = headers as Record<string, string>
  return obj[name] ?? obj[name.toLowerCase()] ?? ''
}

/** 站点公开 origin：env APP_PUBLIC_URL 优先 → 请求 Host / x-forwarded-host → 生产兜底。 */
function originOf(ctx: AdepContext): string {
  const env = ctx.env?.APP_PUBLIC_URL
  if (typeof env === 'string' && env.trim()) return env.trim().replace(/\/+$/, '')
  const host = headerOf(ctx.headers, 'x-forwarded-host') || headerOf(ctx.headers, 'host')
  if (host) {
    const proto = headerOf(ctx.headers, 'x-forwarded-proto') || 'https'
    return `${/^https?:\/\//.test(host) ? '' : proto + '://'}${host}`
  }
  return 'https://music-reel.adep.top'
}

function absUrl(origin: string, url: unknown): string | null {
  if (!url || typeof url !== 'string') return null
  try { return new URL(url, origin).href } catch { return null }
}

/**
 * 把落库的存储 URL 规范化为公共直链（硬约束：禁止自拼「项目域 + 路径」）。
 * - 已是 http(s) 绝对地址：原样通过，不二次编码（`%2F` 形态保持）；
 * - 相对 `/api/.../files/<p>` 或裸存储路径 `videos/…`：抽出存储路径，经 `ctx.cloud.storage.getUrl(path)` 解析成平台公共直链；
 * - getUrl 不可用 / 失败时才回落 origin 拼接（兜底，理论上不到达）。
 */
async function resolvePublicUrl(ctx: AdepContext, stored: unknown, origin: string): Promise<string | null> {
  if (!stored || typeof stored !== 'string') return null
  const raw = stored.trim()
  if (!raw) return null
  if (/^https?:\/\//i.test(raw)) return raw
  const storage = ctx.cloud?.storage as { getUrl?: (p: string) => Promise<{ url: string }> } | undefined
  try {
    if (typeof storage?.getUrl === 'function') {
      const m = raw.match(/\/files\/([^?#]+)/)
      let path = raw
      if (m) {
        try { path = decodeURIComponent(m[1]) } catch { path = m[1] }
      }
      if (path && !path.startsWith('/') && !path.includes('..')) {
        const r = await storage.getUrl(path)
        const u = r?.url
        if (u && /^https?:\/\//i.test(u)) return u
      }
    }
  } catch (e) {
    console.warn(`[share] storage.getUrl 解析失败，回落 origin 拼接：${(e as Error)?.message}`)
  }
  return absUrl(origin, raw)
}

function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\x22/g, '&quot;').replace(/\x27/g, '&#39;')
}

function fmtDuration(ms: unknown): string {
  const n = Number(ms)
  if (!Number.isFinite(n) || n <= 0) return ''
  const totalSec = Math.round(n / 1000)
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return m > 0 ? `${m} 分 ${s} 秒` : `${s} 秒`
}

function jsonResp(status: number, body: Record<string, unknown>) {
  return { __adepHttp: { status, headers: { 'content-type': 'application/json; charset=utf-8' }, body } }
}

function htmlResp(status: number, html: string) {
  return {
    __adepHttp: {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-robots-tag': 'noindex',
      },
      body: html,
    },
  }
}

const BRAND = '弹珠落片 MV'
const DEFAULT_OG_IMAGE = '/assets/bg/frost-glass.jpg'

interface Meta {
  durationMs: number | null
  /** 时长回落自歌曲快照（成片时长未记录）时为 true，页面文案标「约」。 */
  durationApprox: boolean
  lines: number
  chars: number
  beats: number
}

function snapshotMeta(videoRow: Record<string, unknown>, songRow: Record<string, unknown> | null): Meta {
  const lyrics = jsonParseSafe<{ lines?: { text?: string }[] }>(songRow?.lyrics_json, { lines: [] })
  const lines = Array.isArray(lyrics.lines) ? lyrics.lines : []
  const chars = lines.reduce((n, l) => n + String(l?.text ?? '').replace(/\s+/g, '').length, 0)
  const rhythm = jsonParseSafe<{ beats?: unknown[] }>(songRow?.rhythm_json, {})
  const beats = Array.isArray(rhythm.beats) ? rhythm.beats.length : 0
  // P2-65：成片时长优先取导出时落进 config_json 的 exportDurationMs；取不到才回落歌曲 duration_ms 并标「约」。
  const cfg = jsonParseSafe<{ exportDurationMs?: unknown }>(videoRow?.config_json, {})
  const exportMs = Number(cfg.exportDurationMs)
  const songMs = Number(songRow?.duration_ms)
  const hasExport = Number.isFinite(exportMs) && exportMs > 0
  const hasSong = Number.isFinite(songMs) && songMs > 0
  return {
    durationMs: hasExport ? exportMs : (hasSong ? songMs : null),
    durationApprox: !hasExport && hasSong,
    lines: lines.length,
    chars,
    beats,
  }
}

/**
 * 组装分享页 HTML。data 为快照行（标题 / meta 走快照）；origin 用于 OG 绝对地址；
 * coverUrl 为已规范化封面直链；singleUrl 为单文件成片直链（分片为 null）；
 * partUrls 为分片逐片直链（单文件为 null）；cacheKey 为作品行 updated_at（媒体缓存击穿串）。
 */
function renderSharePage(
  share: Record<string, unknown>,
  origin: string,
  coverUrl: string | null,
  singleUrl: string | null,
  partUrls: string[] | null,
  cacheKey: unknown,
): string {
  const title = esc(share.title_snapshot)
  const meta = jsonParseSafe<Meta>(share.meta_json, { durationMs: null, durationApprox: false, lines: 0, chars: 0, beats: 0 })

  const descParts: string[] = []
  const dur = fmtDuration(meta.durationMs)
  if (dur) descParts.push(meta.durationApprox ? `约 ${dur}` : dur)
  if (meta.lines > 0) descParts.push(`${meta.lines} 句`)
  if (meta.chars > 0) descParts.push(`${meta.chars} 字`)
  const description = descParts.length ? descParts.join(' · ') : '一支竖屏音乐 MV'
  const descEsc = esc(description)

  // OG 图：分享封面 → 当前作品封面 → 快照封面 → 站点内置默认图；分片成片的片文件不允许当 OG 图
  const cover = cacheBust(coverUrl, cacheKey)
  const ogImage = cover || absUrl(origin, DEFAULT_OG_IMAGE) || ''
  const ogVideo = cacheBust(singleUrl, cacheKey)
  const bustedParts = partUrls ? partUrls.map((u) => cacheBust(u, cacheKey)) : null

  const ogTitle = esc(`${String(share.title_snapshot || '未命名 MV')} · ${BRAND}`)
  const shareUrl = `${origin}/api/share/${esc(share.code)}`

  const chips = descParts.map((p) => `<span class="chip">${esc(p)}</span>`).join('')

  let mediaBlock = ''
  if (ogVideo) {
    const poster = cover ? ` poster="${cover}"` : ''
    mediaBlock = `
      <video class="player" controls playsinline preload="metadata"${poster}
        src="${ogVideo}"></video>
      <a class="btn dl" href="${ogVideo}" download>下载成片</a>`
  } else if (bustedParts && bustedParts.length) {
    // 分片成片：逐片下载全量列出，禁止把 part0 当完整成片；浏览器内不做 MSE 拼播
    const items = bustedParts.map((u, i) =>
      `<li><a class="btn dl" href="${esc(u)}" download>下载分片 ${i + 1}/${bustedParts.length}</a></li>`).join('')
    mediaBlock = `
      <p class="note">这支 MV 由多段分片组成，浏览器内不直接播放，请依次下载全部分片。</p>
      <ol class="parts">${items}</ol>`
  } else {
    mediaBlock = `<p class="note">暂时没有可播放的成片。</p>`
  }

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${ogTitle}</title>
<link rel="canonical" href="${shareUrl}">
<meta property="og:type" content="video.other">
<meta property="og:title" content="${ogTitle}">
<meta property="og:description" content="${descEsc}">
<meta property="og:url" content="${shareUrl}">
${ogImage ? `<meta property="og:image" content="${ogImage}">` : ''}
${ogVideo ? `<meta property="og:video" content="${ogVideo}">
<meta property="og:video:type" content="video/mp4">
<meta property="og:video:width" content="390">
<meta property="og:video:height" content="844">` : ''}
<meta name="twitter:card" content="summary_large_image">
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { min-height: 100vh; min-height: 100dvh; background: linear-gradient(160deg, #2b2740, #171424 70%); color: #f5f3ff;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    display: flex; justify-content: center;
    padding: max(20px, env(safe-area-inset-top)) max(14px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(14px, env(safe-area-inset-left));
    -webkit-text-size-adjust: 100%; -webkit-tap-highlight-color: transparent; }
  .wrap { width: 100%; max-width: 420px; }
  .brand { font-size: 13px; opacity: .65; letter-spacing: .08em; margin-bottom: 14px; }
  h1 { font-size: 20px; line-height: 1.4; margin-bottom: 10px; word-break: break-word; }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
  .chip { font-size: 12.5px; opacity: .8; border: 1px solid rgba(255,255,255,.18); border-radius: 999px; padding: 4px 10px; }
  .player { width: 100%; border-radius: 16px; background: #000; aspect-ratio: 390 / 844; max-height: 62vh; max-height: 62dvh; object-fit: contain; }
  .note { font-size: 13px; opacity: .8; margin: 12px 0; line-height: 1.6; }
  .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 0; border-radius: 12px;
    padding: 12px 18px; min-height: 46px; font-size: 15px; text-decoration: none; color: #fff; background: #6c5ce7;
    touch-action: manipulation; }
  .btn:active { transform: scale(.98); filter: brightness(.94); }
  .btn.dl { margin-top: 14px; }
  .parts { list-style: none; display: flex; flex-direction: column; gap: 10px; margin-top: 12px; }
  .parts .btn { margin-top: 0; }
  .foot { margin-top: 22px; font-size: 12px; opacity: .55; text-align: center; }
  .foot a { color: inherit; display: inline-flex; align-items: center; min-height: 44px; padding: 0 2px; }
</style>
<meta name="theme-color" content="#171424">
</head>
<body>
  <div class="wrap">
    <div class="brand">${esc(BRAND)}</div>
    <h1>${title}</h1>
    <div class="chips">${chips}</div>
    ${mediaBlock}
    <div class="foot">回到 <a href="${origin}/">首页</a> · 本站作品由创作者生成并公开分享</div>
  </div>
</body>
</html>`
}

function renderStatusPage(status: 410 | 404, origin: string): string {
  const gone = status === 410
  const head = gone ? '作者已停止分享' : '作品不存在或已删除'
  const note = gone
    ? '这条链接对应的分享已被作者关闭，旧链接不再展示内容。'
    : '这条链接对应的作品可能已被删除，或分享码有误。'
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(head)} · ${BRAND}</title>
<meta name="robots" content="noindex">
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { min-height: 100vh; min-height: 100dvh; background: linear-gradient(160deg, #2b2740, #171424 70%); color: #f5f3ff;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    display: flex; justify-content: center; align-items: center;
    padding: max(20px, env(safe-area-inset-top)) max(14px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(14px, env(safe-area-inset-left));
    -webkit-text-size-adjust: 100%; -webkit-tap-highlight-color: transparent; }
  .wrap { width: 100%; max-width: 420px; text-align: center; }
  .head { font-size: 20px; margin-bottom: 10px; }
  .note { font-size: 14px; opacity: .8; line-height: 1.6; margin-bottom: 22px; }
  .btn { display: inline-flex; align-items: center; justify-content: center; border: 0; border-radius: 12px;
    padding: 12px 18px; min-height: 46px; font-size: 15px; text-decoration: none; color: #fff; background: #6c5ce7;
    touch-action: manipulation; }
  .btn:active { transform: scale(.98); filter: brightness(.94); }
</style>
<meta name="theme-color" content="#171424">
</head>
<body>
  <div class="wrap">
    <div class="head">${esc(head)}</div>
    <p class="note">${esc(note)}</p>
    <a class="btn" href="${origin}/">回到首页</a>
  </div>
</body>
</html>`
}

export default async function share(ctx: AdepContext) {
  const segs = pathSegments(ctx, 'share')
  const db = ctx.cloud.db.table('video_shares')
  const videos = ctx.cloud.db.table('videos')
  const songs = ctx.cloud.db.table('songs')

  // ---------- 公开只读页：GET /api/share/<code> ----------
  if (ctx.method === 'GET' && CODE_RE.test(segs[0] || '') && !segs[1]) {
    const row = await db.where('code', segs[0]).first()
    if (!row) return htmlResp(404, renderStatusPage(404, originOf(ctx)))
    if (row.status === 'revoked') return htmlResp(410, renderStatusPage(410, originOf(ctx)))
    // 作品行已删 → 404（快照里的成片不再保证有效）
    const video = await videos.where('id', row.video_id).first()
    if (!video) return htmlResp(404, renderStatusPage(404, originOf(ctx)))
    const origin = originOf(ctx)
    // P2-60：媒体实时取当前作品导出，不读旧 media_json 快照；标题 / meta 仍走快照。
    const media = currentMedia(video)
    // 封面优先级：自定义分享封面（shares/ 开头）→ 当前作品 cover_url → 快照 cover_url → 内置默认图
    const coverCandidates = [
      isShareCover(row.cover_url) ? row.cover_url : null,
      video.cover_url,
      row.cover_url,
    ]
    let coverUrl: string | null = null
    for (const c of coverCandidates) {
      coverUrl = await resolvePublicUrl(ctx, c, origin)
      if (coverUrl) break
    }
    const singleUrl = await resolvePublicUrl(ctx, media.singleUrl, origin)
    const partUrls = media.partUrls
      ? (await Promise.all(media.partUrls.map((p) => resolvePublicUrl(ctx, p, origin)))).filter((u): u is string => !!u)
      : null
    // 媒体缓存击穿串取作品行 updated_at：重导后 updated_at 变 → 媒体 URL 变 → 浏览器/CDN 必然 miss
    return htmlResp(200, renderSharePage(row, origin, coverUrl, singleUrl, partUrls, video.updated_at))
  }

  // ---------- 以下为作者侧接口，必须有归属 ----------
  const identity = await resolveIdentity(ctx)
  if (identity === SESSION_INVALID) return sessionInvalidResp()
  const owner = identity.owner
  if (!owner) return visitorRequiredResp()

  async function ownedVideo(vid: string) {
    if (!vid) return null
    const row = await videos.where('id', vid).first()
    if (!row || row.visitor_id !== owner) return null
    return row
  }

  // GET /api/share/by-video/:videoId —— 作者读自己作品的分享状态
  if (ctx.method === 'GET' && segs[0] === 'by-video' && segs[1]) {
    const video = await ownedVideo(segs[1])
    if (!video) return notFoundResp()
    const row = await db.where('video_id', segs[1]).first()
    if (!row || row.status !== 'active') return jsonResp(200, { ok: true, shared: false })
    return jsonResp(200, {
      ok: true, shared: true, code: row.code,
      url: `${originOf(ctx)}/api/share/${row.code}`,
    })
  }

  // POST /api/share/open —— 开启分享（幂等：已存在 active 行返回同一 code）
  if (ctx.method === 'POST' && segs[0] === 'open') {
    const body = (ctx.body ?? {}) as { videoId?: string }
    const video = await ownedVideo(String(body.videoId || ''))
    if (!video) return notFoundResp()
    if (!video.result_url) return jsonResp(400, { ok: false, error: 'SHARE_NOT_EXPORTED', message: '请先导出成片后再开启分享' })

    let row = await db.where('video_id', video.id).first()
    const song = video.song_id ? await songs.where('id', video.song_id).first() : null
    const media = parsePartsRow(video)
    // 已设置的自定义分享封面（shares/ 开头）在刷新快照时保留，不被当前作品封面覆盖。
    const keepCustomCover = row && isShareCover(row.cover_url) ? row.cover_url : null
    if (row && row.status === 'active') {
      // 复用旧 code；顺手刷新标题 / 封面 / 媒体快照
      await db.where('code', row.code).update({
        title_snapshot: normalizeText(video.title || '未命名 MV'),
        cover_url: keepCustomCover ?? toStoredUrl(video.cover_url),
        meta_json: JSON.stringify(snapshotMeta(video, song)),
        media_json: JSON.stringify(media),
      })
      row = await db.where('code', row.code).first()
      return jsonResp(200, { ok: true, code: row!.code, url: `${originOf(ctx)}/api/share/${row!.code}`, reused: true })
    }

    if (row) {
      // 曾关闭过：复用同一行复活（video_id 唯一索引，不重复插行）
      await db.where('code', row.code).update({
        status: 'active', revoked_at: null,
        title_snapshot: normalizeText(video.title || '未命名 MV'),
        cover_url: keepCustomCover ?? toStoredUrl(video.cover_url),
        meta_json: JSON.stringify(snapshotMeta(video, song)),
        media_json: JSON.stringify(media),
      })
      row = await db.where('code', row.code).first()
      return jsonResp(200, { ok: true, code: row!.code, url: `${originOf(ctx)}/api/share/${row!.code}`, reused: true })
    }

    const code = genShareCode()
    const ts = now()
    await db.insert({
      code,
      video_id: video.id,
      owner,
      status: 'active',
      title_snapshot: normalizeText(video.title || '未命名 MV'),
      cover_url: toStoredUrl(video.cover_url),
      meta_json: JSON.stringify(snapshotMeta(video, song)),
      media_json: JSON.stringify(media),
      created_at: ts,
      revoked_at: null,
    })
    row = await db.where('code', code).first()
    return jsonResp(200, { ok: true, code, url: `${originOf(ctx)}/api/share/${code}`, reused: false })
  }

  // POST /api/share/close —— 关闭分享（仅归属者）
  if (ctx.method === 'POST' && segs[0] === 'close') {
    const body = (ctx.body ?? {}) as { code?: string }
    const code = String(body.code || '')
    if (!CODE_RE.test(code)) return jsonResp(400, { ok: false, error: 'BAD_CODE' })
    const row = await db.where('code', code).first()
    if (!row || row.owner !== owner) return notFoundResp()
    if (row.status !== 'revoked') {
      await db.where('code', code).update({ status: 'revoked', revoked_at: now() })
    }
    return jsonResp(200, { ok: true })
  }

  // POST /api/share/<code>/cover —— 上传分享封面（multipart jpeg，仅归属者）
  if (ctx.method === 'POST' && CODE_RE.test(segs[0] || '') && segs[1] === 'cover') {
    const code = segs[0]
    const row = await db.where('code', code).first()
    if (!row || row.owner !== owner) return notFoundResp()
    const file = ctx.files?.find((f) => /^image\//.test(f.type || '')) || ctx.files?.[0]
    if (!file) return jsonResp(400, { ok: false, error: 'COVER_REQUIRED', message: '请选择一张封面图片' })
    const isJpg = /jpeg|jpg/.test(file.type || '') || /\.jpe?g$/i.test(file.name || '')
    const cpath = `shares/${code}.jpg`
    await ctx.cloud.storage.upload(cpath, file.data, {
      visibility: 'public',
      contentType: isJpg ? 'image/jpeg' : (file.type || 'image/jpeg'),
    })
    const coverUrl = toStoredUrl((await ctx.cloud.storage.getUrl(cpath)).url)
    await db.where('code', code).update({ cover_url: coverUrl })
    return jsonResp(200, { ok: true, coverUrl })
  }

  return { __adepHttp: { status: 405, body: { ok: false, error: 'METHOD_NOT_ALLOWED' } } }
}
