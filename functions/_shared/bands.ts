// 多球分球 · 声部归属缓存（songs.bands_json，与 rhythm_json/onsets_json 同口径）
// 只存紧凑归属结果（assign + 每带统计），不存音频、不存逐带起音明细；前端据此重建 ballPlan。
// 算法口径变更必须同步递增本版本与 web/src/render/analyzeBands.js 的 BANDS_VERSION。

export const BANDS_VERSION = 2

const MAX_ASSIGN = 20000
const MAX_JSON = 96 * 1024

export interface BandsBandInfo {
  id: number
  name: string
  lo: number
  hi: number
  color: string
  radius: number
  share: number
  meanDelta: number
  meanZ: number
}

export interface BandsInfo {
  version: number
  beatKey: string
  active: number[]
  melodyBand: number | null
  assign: number[]
  flipRate: number
  flipRateRaw: number
  degraded: boolean
  bands: BandsBandInfo[]
}

function fin(x: unknown, d = 0): number {
  return typeof x === 'number' && Number.isFinite(x) ? x : d
}

export function sanitizeBands(raw: unknown): BandsInfo | null {
  try {
    const o = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown> | null
    if (!o || typeof o !== 'object' || o.version !== BANDS_VERSION) return null
    if (typeof o.beatKey !== 'string' || !/^[0-9a-z]{1,7}$/.test(o.beatKey) || o.degraded === true) return null
    if (!Array.isArray(o.assign) || o.assign.length === 0 || o.assign.length > MAX_ASSIGN) return null
    const assign: number[] = []
    for (const v of o.assign) {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 3) return null
      assign.push(v)
    }
    if (!Array.isArray(o.active) || o.active.length === 0 || o.active.length > 4) return null
    const active: number[] = []
    for (const v of o.active) {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 3 || active.includes(v)) return null
      active.push(v)
    }
    const mb = o.melodyBand
    if (mb !== null && (typeof mb !== 'number' || !Number.isInteger(mb) || mb < 0 || mb > 3)) return null
    if (!Array.isArray(o.bands) || o.bands.length === 0 || o.bands.length > 4) return null
    const bands: BandsBandInfo[] = o.bands.map((x: any) => ({
      id: Number.isInteger(x?.id) ? x.id : -1,
      name: typeof x?.name === 'string' ? x.name.slice(0, 24) : '',
      lo: fin(x?.lo), hi: fin(x?.hi),
      color: typeof x?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(x.color) ? x.color : '#2f7df6',
      radius: Math.max(0.6, Math.min(1.4, fin(x?.radius, 1))),
      share: Math.max(0, fin(x?.share)),
      meanDelta: fin(x?.meanDelta),
      meanZ: fin(x?.meanZ),
    }))
    if (active.some(b => bands[b]?.id !== b) || assign.some(b => !active.includes(b))) return null
    if (mb !== null && !active.includes(mb)) return null
    return {
      version: BANDS_VERSION,
      beatKey: o.beatKey,
      active,
      melodyBand: mb as number | null,
      assign,
      flipRate: Math.max(0, fin(o.flipRate)),
      flipRateRaw: Math.max(0, fin(o.flipRateRaw)),
      degraded: false,
      bands,
    }
  } catch {
    return null
  }
}

export function parseBandsJson(raw: unknown): BandsInfo | null {
  if (raw === null || raw === undefined || raw === '') return null
  return sanitizeBands(raw)
}

export function serializeBands(raw: unknown): string | null {
  const clean = sanitizeBands(raw)
  if (!clean) return null
  const s = JSON.stringify(clean)
  return s.length <= MAX_JSON ? s : null
}
