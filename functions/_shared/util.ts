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
