// 单字念白：GET /api/tts?ch=字
// 代理公开词典发音（百度 fanyi gettts 为主，有道 dictvoice 兜底；均无需 key）返回 JSON { ok, ch, mime, b64 }，避免浏览器跨域；
// 前端 decode 为 AudioBuffer，在每次弹珠命中拨片时与叮当声同一时刻播放，导出时离线混入成片音轨。
const UP_BAIDU = 'https://fanyi.baidu.com/gettts'
const UP_YOUDAO = 'https://dict.youdao.com/dictvoice'

async function fetchAudio(ctx: AdepContext, url: string): Promise<Uint8Array | null> {
  try {
    const resp = await ctx.cloud.fetch(url)
    if (!resp.ok) return null
    const ct = resp.headers.get('content-type') || ''
    if (!ct.includes('audio')) return null
    const buf = new Uint8Array(await resp.arrayBuffer())
    return buf.length >= 200 ? buf : null
  } catch { return null }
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
  // 百度单字更全（有道部分单字返回 500），百度无音频时回退有道
  const bytes = (await fetchAudio(ctx, `${UP_BAIDU}?lan=zh&text=${encodeURIComponent(ch)}&spd=3&source=web`))
    || (await fetchAudio(ctx, `${UP_YOUDAO}?audio=${encodeURIComponent(ch)}&le=zh`))
  if (!bytes) {
    // 云函数出网白名单未放行发音源时返回 200 { ok:false }，由前端无报错地回退到同源代理/静默跳过
    return { ok: false, ch, error: 'TTS_FETCH_FAILED' }
  }
  return { ok: true, ch, mime: 'audio/mpeg', b64: b64(bytes) }
}
