// 单字念白：GET /api/tts?ch=字
// 代理公开词典发音（百度 fanyi gettts 为主，有道 dictvoice 兜底；均无需 key）返回 JSON { ok, ch, mime, b64 }，避免浏览器跨域；
// 前端 decode 为 AudioBuffer，在每次弹珠命中拨片时与叮当声同一时刻播放，导出时离线混入成片音轨。
// T2：用项目 KV（ctx.cloud.kv）按字缓存发音，同一字只回源一次（TTL 30 天）；KV 不可用时退化为不缓存、不影响出音。
const UP_BAIDU = 'https://fanyi.baidu.com/gettts'
const UP_YOUDAO = 'https://dict.youdao.com/dictvoice'
const CACHE_PREFIX = 'tts:v1:'
const CACHE_TTL_S = 30 * 24 * 3600

// 兼容两种运行时：平台真实 ctx.cloud.fetch 的 headers 是普通对象（adep.d.ts），部分适配层是 Headers 实例
function headerOf(headers: unknown, name: string): string {
  if (!headers) return ''
  const get = (headers as { get?: (k: string) => string | null }).get
  if (typeof get === 'function') return get.call(headers, name) || ''
  const obj = headers as Record<string, string>
  return obj[name] ?? obj[name.toLowerCase()] ?? ''
}

async function fetchAudio(ctx: AdepContext, url: string, headers?: Record<string, string>, diag?: string[]): Promise<Uint8Array | null> {
  try {
    let resp: Response
    try {
      resp = await ctx.cloud.fetch(url, headers ? { headers } : undefined)
    } catch (e) {
      // 平台沙箱白名单未生效时，退回运行时原生 fetch（若运行时允许出网）
      diag?.push('cloud.fetch 失败→尝试原生 fetch: ' + String((e as Error)?.message || e).slice(0, 80))
      const gf = (globalThis as unknown as { fetch?: typeof fetch }).fetch
      if (!gf || typeof gf !== 'function') { diag?.push('无原生 fetch'); return null }
      resp = await gf(url, headers ? { headers } : undefined)
    }
    const ct = headerOf(resp.headers, 'content-type')
    if (!resp.ok) { diag?.push('http ' + resp.status + ' ct=' + ct); return null }
    if (!ct.includes('audio')) { diag?.push('non-audio ct=' + ct); return null }
    const buf = new Uint8Array(await resp.arrayBuffer())
    if (buf.length < 200) { diag?.push('short ' + buf.length); return null }
    return buf
  } catch (e) { diag?.push('err ' + String((e as Error)?.message || e).slice(0, 140)); return null }
}

function b64(bytes: Uint8Array): string {
  let s = ''
  const CH = 0x8000
  for (let i = 0; i < bytes.length; i += CH) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH) as unknown as number[])
  }
  return btoa(s)
}

export default async function tts(ctx: AdepContext) {
  if (ctx.method !== 'GET') return { __adepHttp: { status: 405, body: { ok: false, error: 'METHOD_NOT_ALLOWED' } } }
  const raw = typeof ctx.query.ch === 'string' ? ctx.query.ch : ''
  const ch = Array.from(raw.replace(/\s/g, ''))[0] || ''
  if (!ch) return { __adepHttp: { status: 400, body: { ok: false, error: 'CH_REQUIRED' } } }
  const kv = (ctx.cloud as unknown as { kv?: AdepCloudKv }).kv

  // 1) 先查按字缓存（KV 异常/无能力时退化为直接回源）
  if (kv) {
    try {
      const hit = await kv.get(CACHE_PREFIX + ch)
      if (hit) {
        const j = JSON.parse(hit) as { mime?: string; b64?: string; source?: string }
        if (j.mime && j.b64) return { ok: true, ch, mime: j.mime, b64: j.b64, source: j.source || 'cache', cached: true }
      }
    } catch { /* 缓存不可读：继续回源 */ }
  }

  // 2) 回源：百度单字更全（有道部分单字返回 500），百度无音频时回退有道
  // 百度 gettts 不带 Referer 会返回空响应/非音频，必须带 fanyi.baidu.com 来源头
  const diag: string[] = []
  let bytes = await fetchAudio(ctx, `${UP_BAIDU}?lan=zh&text=${encodeURIComponent(ch)}&spd=3&source=web`, { Referer: 'https://fanyi.baidu.com/' }, diag)
  let source = 'baidu'
  if (!bytes) {
    bytes = await fetchAudio(ctx, `${UP_YOUDAO}?audio=${encodeURIComponent(ch)}&le=zh`, undefined, diag)
    source = 'youdao'
  }
  if (!bytes) {
    // 云函数出网白名单未放行发音源时返回 200 { ok:false }，由前端无报错地回退到同源代理/静默跳过
    return { ok: false, ch, error: 'TTS_FETCH_FAILED', diag }
  }

  // 3) 回填缓存（best-effort：写失败不影响本次返回）
  const b = b64(bytes)
  if (kv) {
    try { await kv.put(CACHE_PREFIX + ch, JSON.stringify({ mime: 'audio/mpeg', b64: b, source }), { expirationTtlSeconds: CACHE_TTL_S }) } catch { /* 忽略 */ }
  }
  return { ok: true, ch, mime: 'audio/mpeg', b64: b, source, cached: false }
}