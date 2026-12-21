// GitHub Star 计数代理：GET /api/repo → { ok, stars }
// 浏览器不直连 api.github.com（匿名 60 次/小时/IP，访客共享出口 IP 很容易 403 → 控制台报错、徽标消失）。
// 由云函数统一拉取：KV 缓存 6 小时，上游失败时回退到上次缓存（最长 30 天），都拿不到就返回 stars: null，不抛错。
const REPO_API = 'https://api.github.com/repos/adep-top/music-reel'
const KV_FRESH = 'repo:stars:v1'
const KV_STALE = 'repo:stars:stale:v1'
const TTL_FRESH_S = 6 * 3600
const TTL_STALE_S = 30 * 24 * 3600

function headerOf(headers: unknown, name: string): string {
  if (!headers) return ''
  const get = (headers as { get?: (k: string) => string | null }).get
  if (typeof get === 'function') return get.call(headers, name) || ''
  const obj = headers as Record<string, string>
  return obj[name] ?? obj[name.toLowerCase()] ?? ''
}

async function fetchJson(ctx: AdepContext, url: string): Promise<unknown | null> {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'music-reel' }
  try {
    let resp: Response
    try {
      resp = await ctx.cloud.fetch(url, { headers })
    } catch {
      const gf = (globalThis as unknown as { fetch?: typeof fetch }).fetch
      if (!gf) return null
      resp = await gf(url, { headers })
    }
    if (!resp.ok) return null
    const text = await resp.text()
    return JSON.parse(text)
  } catch {
    return null
  }
}

export default async function repo(ctx: AdepContext) {
  const json = (status: number, body: unknown) => ({ __adepHttp: { status, headers: { 'content-type': 'application/json; charset=utf-8' }, body } })
  if (ctx.method !== 'GET') return json(405, { ok: false, error: 'METHOD_NOT_ALLOWED' })
  const kv = (ctx.cloud as unknown as { kv?: AdepCloudKv }).kv
  if (kv) {
    try {
      const hit = await kv.get(KV_FRESH)
      if (hit) return json(200, { ok: true, stars: Number(hit), cached: true })
    } catch { /* KV 异常不影响出数 */ }
  }
  const data = await fetchJson(ctx, REPO_API) as { stargazers_count?: unknown } | null
  let stars: number | null = null
  if (data && typeof data.stargazers_count === 'number') {
    stars = data.stargazers_count
    if (kv) {
      try {
        await kv.put(KV_FRESH, String(stars), { expirationTtlSeconds: TTL_FRESH_S })
        await kv.put(KV_STALE, String(stars), { expirationTtlSeconds: TTL_STALE_S })
      } catch { /* 忽略 */ }
    }
    return json(200, { ok: true, stars })
  }
  if (kv) {
    try {
      const stale = await kv.get(KV_STALE)
      if (stale) return json(200, { ok: true, stars: Number(stale), cached: true })
    } catch { /* 忽略 */ }
  }
  return json(200, { ok: true, stars: null })
}
