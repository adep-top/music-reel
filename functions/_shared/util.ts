// 项目级共享源码：多函数复用的工具（_shared 不归属任何函数，随整组上传）。

/** 生成短随机 id（不含 crypto 随机串以外的依赖）。 */
export function genId(): string {
  const bytes = new Uint8Array(10)
  crypto.getRandomValues(bytes)
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `id_${hex}`
}

/** 当前毫秒时间戳。 */
export function now(): number {
  return Date.now()
}

/** 安全解析 JSON 字符串，失败回落 fallback。 */
export function jsonParseSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** LRC 时间戳 [mm:ss.xx] / [mm:ss] → 毫秒。 */
function lrcStampToMs(stamp: string): number | null {
  const m = stamp.match(/(\d+):(\d+)(?:\.(\d+))?/)
  if (!m) return null
  const min = Number(m[1])
  const sec = Number(m[2])
  const frac = m[3] ? Number(`0.${m[3]}`) : 0
  return Math.round((min * 60 + sec + frac) * 1000)
}

export interface LyricLine {
  startMs: number
  text: string
}

/**
 * 解析歌词：
 * - 含 [mm:ss.xx] 时间戳 → LRC，按时间排序；
 * - 否则按纯文本逐行拆分，按 durationMs（未知则默认每句 4.5s）均分。
 */
export function parseLyrics(raw: string, durationMs?: number): LyricLine[] {
  const text = (raw ?? '').trim()
  if (!text) return []

  const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  const hasStamp = lines.some((l) => /\[\d+:\d+/.test(l))

  if (hasStamp) {
    const out: LyricLine[] = []
    for (const line of lines) {
      const stamps = [...line.matchAll(/\[(\d+:\d+(?:\.\d+)?)\]/g)]
      const textPart = line.replace(/\[[^\]]*\]/g, '').trim()
      if (!textPart) continue
      for (const s of stamps) {
        const startMs = lrcStampToMs(s[1])
        if (startMs !== null) out.push({ startMs, text: textPart })
      }
    }
    out.sort((a, b) => a.startMs - b.startMs)
    return out
  }

  const total = durationMs && durationMs > 0 ? durationMs : lines.length * 4500
  const step = Math.round(total / lines.length)
  return lines.map((t, i) => ({ startMs: i * step, text: t }))
}

/**
 * 解析触发路径，去掉 `/api` 前缀与函数名段，返回剩余段。
 * 例：ctx.path = `/api/videos/abc/result`，fn = `videos` → `['abc', 'result']`
 */
export function pathSegments(ctx: AdepContext, fn: string): string[] {
  const clean = ctx.path.replace(/^\/+/, '')
  let segs = clean.split('/').filter(Boolean)
  if (segs[0] === 'api') segs = segs.slice(1)
  if (segs[0] === fn) segs = segs.slice(1)
  return segs
}

/** 从文件名取扩展名（小写，无点）。 */
export function extOf(name: string): string {
  const idx = name.lastIndexOf('.')
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : 'bin'
}

/** 标准化一行：去掉首尾空格、压缩多余空白。 */
export function normalizeText(s: string): string {
  return (s ?? '').replace(/\s+/g, ' ').trim()
}

export interface ExternalFetchInit {
  method?: string
  headers?: Record<string, string>
  body?: string
  signal?: AbortSignal
}

export interface ExternalFetchResponse {
  ok: boolean
  status: number
  headers?: { get(name: string): string | null }
  json(): Promise<unknown>
  arrayBuffer(): Promise<ArrayBuffer>
}

/**
 * 云函数出网请求：优先走平台受控 fetch（白名单 / 审计）；平台未放行该主机或未注入白名单时，
 * 回退运行时原生 fetch。
 * 用户自带的 AI 音乐服务主机五花八门，无法预先写进 FUNCTIONS_FETCH_ALLOWLIST，所以统一在这里兜底。
 */
export async function externalFetch(
  ctx: AdepContext,
  url: string,
  init?: ExternalFetchInit,
): Promise<ExternalFetchResponse> {
  try {
    const resp = await ctx.cloud.fetch(url, init as never)
    return resp as unknown as ExternalFetchResponse
  } catch (e) {
    const gf = (globalThis as unknown as { fetch?: typeof fetch }).fetch
    if (typeof gf !== 'function') throw e
    const resp = await gf(url, init as RequestInit)
    return {
      ok: resp.ok,
      status: resp.status,
      headers: resp.headers ? { get: (n: string) => resp.headers.get(n) } : undefined,
      json: () => resp.json(),
      arrayBuffer: () => resp.arrayBuffer(),
    }
  }
}

/** 给 Promise 套一个超时（外部服务无响应时不拖死云函数，默认 9s）。 */
export function withTimeout<T>(p: Promise<T>, ms = 9000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('TIMEOUT')), ms)
    p.then(
      (v) => { clearTimeout(t); resolve(v) },
      (e) => { clearTimeout(t); reject(e) },
    )
  })
}

// ---------- 匿名访客归属（R1-01） ----------
// 访客 id 由浏览器生成并持久化（localStorage），每次请求随 x-visitor-id 头带上；
// 云函数按它隔离歌曲 / 作品 / 素材：列表只返回自己的，跨访客读写删一律按 404 处理。
export const VISITOR_HEADER = 'x-visitor-id'
const VISITOR_ID_RE = /^[A-Za-z0-9_-]{8,64}$/

export function visitorIdOf(ctx: AdepContext): string {
  const raw = ctx.headers?.[VISITOR_HEADER]
  const id = Array.isArray(raw) ? raw[0] : raw
  return typeof id === 'string' && VISITOR_ID_RE.test(id) ? id : ''
}

export function visitorRequiredResp() {
  return { __adepHttp: { status: 400, body: { ok: false, error: 'VISITOR_REQUIRED', message: '缺少访客标识（x-visitor-id），请刷新页面后重试' } } }
}

export function notFoundResp() {
  return { __adepHttp: { status: 404, body: { ok: false, error: 'NOT_FOUND' } } }
}

// ---------- 存储 URL 归一化（R1-02） ----------
// 平台存储 getUrl() 返回绝对地址：
//   · 线上：https://adep.top/api/v1/projects/<uuid>/files/... —— 公网平台域名，与前端域名不同源，稳定可用，原样保留；
//   · 本地：http://127.0.0.1:<port>/api/v1/projects/local/files/... —— 端口随 dev server / adep serve 变化，
//     落库只存与 origin 无关的相对路径（/api/...），由当前页面同源解析（dev 由 vite 中间件、serve 由自身提供）。
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

/** 落库前：本机回环地址的项目存储绝对地址 → 相对路径；平台存储域名 / 外部地址 / 已是相对路径则原样保留。 */
export function toStoredUrl(url: string | null | undefined): string | null {
  if (!url) return url ?? null
  if (url.startsWith('/')) return url
  try {
    const u = new URL(url)
    if (LOOPBACK_HOSTS.has(u.hostname) && u.pathname.startsWith('/api/')) return u.pathname + u.search
  } catch { /* 非合法绝对地址：原样返回 */ }
  return url
}

/** 返回给前端前：统一走一遍归一化（兼容历史数据里带旧端口的绝对地址）。 */
export function fromStoredUrl(url: unknown): string | null {
  if (url === null || url === undefined || url === '') return (url as null | undefined) ?? null
  return typeof url === 'string' ? toStoredUrl(url) : String(url)
}
