// 节拍预分析缓存（R8）：客户端上传前用本地文件算出节拍表（与编辑器同一 analyzeRhythm 算法），随歌曲入库；
// 编辑器打开歌曲时直接复用缓存，零整段音频下载。算法版本不一致或校验不通过一律视为无效（静默忽略，回退旧链路）。
//
// 数据结构 rhythm_json（JSON 文本，≤32KB）：
//   { version: number, beats: number[], fast: number[], beatPeriod: number, strength?: number[] }
//   · version     算法版本（与 web/src/render/marbleRun.js 的 RHYTHM_VERSION 一致）
//   · beats       击键/重音时刻（毫秒，有限数字、非负、递增、≤30 分钟、条数 ≤ RHYTHM_MAX_BEATS）
//   · fast        与 beats 等长的 0/1 快慢段标记
//   · beatPeriod  全局节拍周期（毫秒，160–1300，非法回落 650）
//   · strength    与 beats 等长的起音强度（0..1，90% 分位归一）：纸墙按它从真实音节里抽稀碰撞点

export const RHYTHM_VERSION = 2
export const RHYTHM_MAX_BYTES = 32 * 1024
export const RHYTHM_MAX_BEATS = 10000
export const RHYTHM_MAX_MS = 30 * 60 * 1000

export interface RhythmPayload {
  version: number
  beats: number[]
  fast: number[]
  beatPeriod: number
  strength: number[]
}

/**
 * 校验并归一化节拍表。接受对象或 JSON 字符串；任何非法（版本不匹配 / beats 非有限数字数组 / 超大 / 非递增…）返回 null。
 * 不做四舍五入（analyzeRhythm 输出 10ms 整数毫秒），保证客户端预分析、入库缓存与编辑器重算三者 beats 完全一致。
 */
export function sanitizeRhythm(raw: unknown): RhythmPayload | null {
  if (raw === null || raw === undefined || raw === '') return null
  let obj: unknown = raw
  if (typeof raw === 'string') {
    if (raw.length > RHYTHM_MAX_BYTES * 2) return null
    try { obj = JSON.parse(raw) } catch { return null }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  const o = obj as Record<string, unknown>
  if (typeof o.version !== 'number' || o.version !== RHYTHM_VERSION) return null
  const beatsRaw = o.beats
  if (!Array.isArray(beatsRaw) || beatsRaw.length < 1 || beatsRaw.length > RHYTHM_MAX_BEATS) return null
  const beats: number[] = []
  let prev = -Infinity
  for (const b of beatsRaw) {
    if (typeof b !== 'number' || !Number.isFinite(b)) return null
    if (b < 0 || b > RHYTHM_MAX_MS) return null
    if (b < prev) return null
    prev = b
    beats.push(b)
  }
  let fast: number[]
  if (o.fast === undefined || o.fast === null) {
    fast = new Array(beats.length).fill(0)
  } else {
    if (!Array.isArray(o.fast) || o.fast.length !== beats.length) return null
    fast = []
    for (const f of o.fast) {
      if (f === 1 || f === true) fast.push(1)
      else if (f === 0 || f === false) fast.push(0)
      else return null
    }
  }
  const bp = o.beatPeriod
  const beatPeriod = typeof bp === 'number' && Number.isFinite(bp) && bp >= 80 && bp <= 5000 ? bp : 650
  const strength: number[] = []
  const stRaw = o.strength
  if (Array.isArray(stRaw) && stRaw.length === beats.length) {
    for (const v of stRaw) {
      if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 1) strength.push(0.5)
      else strength.push(v)
    }
  } else {
    for (let i = 0; i < beats.length; i++) strength.push(0.5)
  }
  const out: RhythmPayload = { version: RHYTHM_VERSION, beats, fast, beatPeriod, strength }
  try {
    if (JSON.stringify(out).length > RHYTHM_MAX_BYTES) return null
  } catch {
    return null
  }
  return out
}

/** 解析数据库 rhythm_json（旧数据无该列 / null / 版本不匹配 / 非法均返回 null）。 */
export function parseRhythmJson(raw: unknown): RhythmPayload | null {
  if (typeof raw !== 'string' || !raw) return null
  return sanitizeRhythm(raw)
}

/** 校验后序列化为入库文本；非法返回 null（调用方静默忽略，不阻断上传）。 */
export function serializeRhythm(raw: unknown): string | null {
  const r = sanitizeRhythm(raw)
  return r ? JSON.stringify(r) : null
}