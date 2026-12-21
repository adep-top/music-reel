// 音频/媒体分片代理：GET /api/audio?path=songs%2Fid_xxx.m4a&offset=0&len=2097152
// 线上项目存储的直链在平台存储域名（https://adep.top/api/v1/projects/<uuid>/files/...），与站点不同源且不带 CORS 头，
// 浏览器 fetch 不到字节（节拍分析 / 离线混音导出 / 分片成片拼装都需要原始数据）；播放走 <audio> 不受影响。
// R3-02：不再 storage.get 整个对象（>6MB 对象会撞平台 8MB RPC 帧上限 / 128MB OOM，5MB 歌曲取 5 片会重复整读 5 次）；
//        改为服务端带 Range 头向公开直链取 [offset, offset+len) 分片（实测 206 + content-range 带 total），
//        以 JSON + base64 返回（单片默认 128KB，远低于网关响应帧上限且单次 <1s）。
//        直链为相对地址（本地 adep serve）或 Range 取数失败时，回退 storage.get 读小对象切片（本地对象都 ≤ 3MB）。
// 前端 web/src/mediaSource.js 负责按分片拼回完整 ArrayBuffer / Blob；本地同源（/api/... 或 /assets/...）不走本代理。
// R3-01：实测平台对大响应体耗时超线性增长（128KB ≈0.2–0.7s，1MB ≈8–10s 且易撞 10s 函数超时），
//        故默认分片降到 128KB，前端 web/src/mediaSource.js 并发 8 路请求；上限 256KB（给调试/兼容留余量）。
const CHUNK_DEFAULT = 128 * 1024
const CHUNK_MAX = 256 * 1024
const MIME: Record<string, string> = {
  m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac',
  webm: 'video/webm', mp4: 'video/mp4', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
}

function b64(bytes: Uint8Array): string {
  let s = ''
  const CH = 0x8000
  for (let i = 0; i < bytes.length; i += CH) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH) as unknown as number[])
  }
  return btoa(s)
}

function extOfPath(p: string): string {
  const m = p.match(/\.([A-Za-z0-9]+)$/)
  return m ? m[1].toLowerCase() : ''
}

// 平台 cloud.fetch 的 headers 可能是 Headers 实例，也可能是普通对象（同 tts.ts）
function headerOf(headers: unknown, name: string): string {
  if (!headers) return ''
  const get = (headers as { get?: (k: string) => string | null }).get
  if (typeof get === 'function') return get.call(headers, name) || ''
  const obj = headers as Record<string, string>
  return obj[name] ?? obj[name.toLowerCase()] ?? ''
}

interface Fetched {
  ok: boolean
  status: number
  headers: unknown
  arrayBuffer(): Promise<ArrayBuffer>
}

async function fetchWithRange(ctx: AdepContext, url: string, range: string): Promise<Fetched> {
  const init = { headers: { range } }
  // 优先用运行时原生 fetch（容器直连）；平台 cloud.fetch 作为回退
  const gf = (globalThis as unknown as { fetch?: typeof fetch }).fetch
  if (typeof gf === 'function') {
    try {
      return (await gf(url, init)) as unknown as Fetched
    } catch { /* 回退 cloud.fetch */ }
  }
  return (await ctx.cloud.fetch(url, init as never)) as unknown as Fetched
}

/** 从公开直链按 Range 取一片；返回 null 表示直链不可用或取数失败（由调用方回退 storage.get）。 */
async function rangeSlice(ctx: AdepContext, url: string, offset: number, len: number): Promise<{ bytes: Uint8Array; total: number } | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
   try {
    const resp = await fetchWithRange(ctx, url, `bytes=${offset}-${offset + len - 1}`)
    if (resp.status !== 206 && resp.status !== 200) return null
    const buf = new Uint8Array(await resp.arrayBuffer())
    if (resp.status === 200) {
      // 直链忽略了 Range：拿到整对象，本地切片；长度即 total
      const total = buf.length
      return { bytes: buf.subarray(offset, Math.min(total, offset + len)), total }
    }
    const cr = headerOf(resp.headers, 'content-range') || headerOf(resp.headers, 'Content-Range')
    const m = cr.match(/\/(\d+)\s*$/)
    const total = m ? Number(m[1]) : offset + buf.length
    return { bytes: buf, total }
   } catch {
    if (attempt === 0) { await new Promise((r) => setTimeout(r, 150)); continue }
    return null
   }
  }
  return null
}

export default async function audio(ctx: AdepContext) {
  const http = (status: number, body: unknown) => ({ __adepHttp: { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=300' }, body } })
  if (ctx.method !== 'GET') return http(405, { ok: false, error: 'METHOD_NOT_ALLOWED' })
  const raw = typeof ctx.query.path === 'string' ? ctx.query.path : ''
  let path = ''
  try { path = decodeURIComponent(raw) } catch { path = raw }
  // 只允许项目自己的公开媒体对象：songs/ videos/ assets/ 下的单层文件名（含 .partN 分片对象）
  if (!/^(songs|videos|assets)\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(path)) return http(400, { ok: false, error: 'BAD_PATH' })
  const offset = Math.max(0, Math.floor(Number(ctx.query.offset ?? 0) || 0))
  const len = Math.min(CHUNK_MAX, Math.max(1, Math.floor(Number(ctx.query.len ?? CHUNK_DEFAULT) || CHUNK_DEFAULT)))
  const mime = MIME[extOfPath(path)] || 'application/octet-stream'

  // 1) 线上：直接对公开直链做 Range 取数（不把整个对象读进函数内存）
  try {
    const got = (await ctx.cloud.storage.getUrl(path)) as { url?: string }
    const pub = String(got?.url || '')
    if (/^https?:\/\//i.test(pub)) {
      const t0 = Date.now()
      const sliced = await rangeSlice(ctx, pub, offset, len)
      if (sliced) {
        const { bytes, total } = sliced
        const t1 = Date.now()
        const body = offset >= total ? '' : b64(bytes)
        const t2 = Date.now()
        return http(200, { ok: true, path, mime, total, offset, len: offset >= total ? 0 : bytes.length, b64: body, via: 'range', ms: { fetch: t1 - t0, b64: t2 - t1 } })
      }
    }
  } catch { /* 直链拿不到 → 回退 storage.get */ }

  // 2) 回退：本地 serve / Range 不可用 —— storage.get 读小对象再切片
  try {
    const all = await ctx.cloud.storage.get(path)
    const total = all.length
    if (offset >= total) return http(200, { ok: true, path, mime, total, offset, len: 0, b64: '', via: 'storage' })
    const part = all.subarray(offset, Math.min(total, offset + len))
    return http(200, { ok: true, path, mime, total, offset, len: part.length, b64: b64(part), via: 'storage' })
  } catch (e) {
    const msg = String((e as Error)?.message || e)
    if (/not.?found/i.test(msg)) return http(404, { ok: false, error: 'NOT_FOUND' })
    return http(500, { ok: false, error: 'READ_FAILED' })
  }
}
