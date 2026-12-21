// 人声起音表缓存（v3.25）：浏览器把人声分析结果（起音表 + 量化波形缩略）随歌曲入库，
// 打开作品直接命中，不必每次重算整曲 FFT、也不必先下载整段音频；与 R8 节拍缓存同一条路。
// 算法版本不一致或校验不通过一律视为无效（静默忽略，回退现场分析）。
//
// 数据结构 onsets_json（JSON 文本，≤96KB）：
//   { version: number, onsets: [{ t: seconds, v: 0..2 }], peaks?: { cols, min[], max[], rms[] } }
//   · version  算法版本（与 web/src/render/audioAlign.js 的 ONSET_VERSION 一致；改算法必须递增）
//   · onsets   起音时刻（秒，0…1800，递增，条数 ≤ ONSET_MAX_COUNT）
//   · peaks    波形缩略（int8 量化，-127…127，三列等长；非法则整块丢掉、只保起音表）

export const ONSET_VERSION = 1
export const ONSET_MAX_BYTES = 128 * 1024
export const ONSET_MAX_COUNT = 12000
export const ONSET_MAX_SEC = 1800
export const PEAK_MAX_COLS = 4000

export interface OnsetPoint { t: number; v: number }
export interface PeakEnvelope { cols: number; min: number[]; max: number[]; rms: number[] }
export interface OnsetPayload {
  version: number
  onsets: OnsetPoint[]
  peaks?: PeakEnvelope
}

function sanitizePeaks(raw: unknown): PeakEnvelope | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const cols = o.cols
  if (typeof cols !== 'number' || !Number.isInteger(cols) || cols < 1 || cols > PEAK_MAX_COLS) return null
  const arrOk = (a: unknown): a is number[] =>
    Array.isArray(a) && a.length === cols && a.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= -127 && x <= 127)
  if (!arrOk(o.min) || !arrOk(o.max) || !arrOk(o.rms)) return null
  return { cols, min: o.min as number[], max: o.max as number[], rms: o.rms as number[] }
}

/**
 * 校验并归一化起音表缓存。接受对象或 JSON 字符串；任何非法（版本不匹配 / 非递增 / 超出时长 / 超大）返回 null。
 * 波形缩略单独校验：坏掉只丢缩略，不影响起音表命中。
 */
export function sanitizeOnsets(raw: unknown): OnsetPayload | null {
  if (raw === null || raw === undefined || raw === '') return null
  let obj: unknown = raw
  if (typeof raw === 'string') {
    if (raw.length > ONSET_MAX_BYTES * 2) return null
    try { obj = JSON.parse(raw) } catch { return null }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  const o = obj as Record<string, unknown>
  if (typeof o.version !== 'number' || o.version !== ONSET_VERSION) return null
  const list = o.onsets
  if (!Array.isArray(list) || list.length < 1 || list.length > ONSET_MAX_COUNT) return null
  const onsets: OnsetPoint[] = []
  let prev = -1
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const p = item as Record<string, unknown>
    const t = p.t
    const v = p.v
    if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t > ONSET_MAX_SEC) return null
    if (t < prev) return null
    prev = t
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 2) return null
    onsets.push({ t, v })
  }
  const out: OnsetPayload = { version: ONSET_VERSION, onsets }
  const peaks = sanitizePeaks(o.peaks)
  if (peaks) out.peaks = peaks
  try {
    if (JSON.stringify(out).length > ONSET_MAX_BYTES) return null
  } catch {
    return null
  }
  return out
}

/** 解析数据库 onsets_json（旧数据无该列 / null / 版本不匹配 / 非法均返回 null）。 */
export function parseOnsetsJson(raw: unknown): OnsetPayload | null {
  if (typeof raw !== 'string' || !raw) return null
  return sanitizeOnsets(raw)
}

/** 校验后序列化为入库文本；非法返回 null（调用方静默忽略，不影响上传/播放）。 */
export function serializeOnsets(raw: unknown): string | null {
  const r = sanitizeOnsets(raw)
  return r ? JSON.stringify(r) : null
}
