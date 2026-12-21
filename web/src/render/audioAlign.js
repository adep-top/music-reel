// 人声对齐：不加模型，用「中置声道 + 1–4 kHz 能量」把逐字时间吸到元音起音上，
// 并给一个全局相位偏移（-300…+300 ms）用来校准节拍/歌词与音频的相对位置。
//
// 思路（与 GordenSun/marble-drop-mv 的 scripts/lyrics.py 同一套，只是搬进浏览器、去掉 numpy）：
//   1. 混成中置分量：人声几乎在正中间（左右声道一致），伴奏/吉他/混响多半左右不同 —— 用 mid/side 能量比把偏声像的内容压掉；
//   2. 只取 1–4 kHz（元音与辅音的能量集中区），逐帧算 16 个子带的能量，做对数压缩；
//   3. superflux 起音检测（和前两帧沿频率取最大再比，颤音不会被当成起音），自适应阈值 + 50ms 不应期；
//   4. 每个字在 ±80ms 窗口里找最近的强起音（同句内保持先后顺序，一个起音只给一个字）。
//
// 全部是纯函数（不碰 window / AudioContext），可以直接在 node 里跑单测。

const FFT_N = 512
const FFT_HOP = 256
const BANDS = 16
const F_LOW = 1000
const F_HIGH = 4000

/** 迭代基 2 FFT（就地，输入实部/虚部数组），返回功率谱。 */
function makeFft(n) {
  const bits = Math.round(Math.log2(n))
  const rev = new Uint32Array(n)
  for (let i = 0; i < n; i++) {
    let r = 0
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b)
    rev[i] = r
  }
  const cos = new Float64Array(n >> 1)
  const sin = new Float64Array(n >> 1)
  for (let i = 0; i < n >> 1; i++) {
    cos[i] = Math.cos((-2 * Math.PI * i) / n)
    sin[i] = Math.sin((-2 * Math.PI * i) / n)
  }
  return function fftPower(re, im, out) {
    for (let i = 0; i < n; i++) {
      const j = rev[i]
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t
        t = im[i]; im[i] = im[j]; im[j] = t
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1
      const step = n / len
      for (let i = 0; i < n; i += len) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * step], wi = sin[k * step]
          const a = i + k, b = a + half
          const xr = re[b] * wr - im[b] * wi
          const xi = re[b] * wi + im[b] * wr
          re[b] = re[a] - xr; im[b] = im[a] - xi
          re[a] += xr; im[a] += xi
        }
      }
    }
    for (let i = 0; i <= n >> 1; i++) out[i] = re[i] * re[i] + im[i] * im[i]
    return out
  }
}
const fftPower = makeFft(FFT_N)

/** 对数分布的频带边界（bin 下标），16 个子带覆盖 fLow–fHigh。 */
export function bandEdges(sampleRate, fLow = F_LOW, fHigh = F_HIGH, bands = BANDS) {
  const binHz = sampleRate / FFT_N
  const out = []
  for (let i = 0; i <= bands; i++) {
    const f = fLow * Math.pow(fHigh / fLow, i / bands)
    out.push(Math.max(1, Math.min(FFT_N >> 1, Math.round(f / binHz))))
  }
  for (let i = 1; i < out.length; i++) if (out[i] <= out[i - 1]) out[i] = out[i - 1] + 1
  return out
}

function decimate(data, factor) {
  if (factor <= 1) return data
  const n = Math.floor(data.length / factor)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    const base = i * factor
    for (let k = 0; k < factor; k++) s += data[base + k]
    out[i] = s / factor
  }
  return out
}

function percentile(arr, p) {
  if (!arr.length) return 0
  const a = Float32Array.from(arr)
  a.sort()
  const i = Math.min(a.length - 1, Math.max(0, Math.round((a.length - 1) * p)))
  return a[i]
}

/**
 * 分析一首歌的人声能量包络与起音。
 * @param {AudioBuffer} buf
 * @param {{maxFrames?:number, onProgress?:(p:number)=>void}} [opts]
 * @returns {{frameRate:number, hop:number, sampleRate:number, duration:number,
 *            onsets:Array<{t:number,v:number}>, db:Float32Array, flux:Float32Array,
 *            bandMatrix:Float32Array, bands:number}}
 */
export function analyzeVocal(buf, opts = {}) {
  const { onProgress } = opts
  const sr0 = buf.sampleRate
  const factor = Math.max(1, Math.round(sr0 / 22050))
  const sr = sr0 / factor
  const ch0 = buf.getChannelData(0)
  const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0
  const L = decimate(ch0, factor)
  const R = ch1 === ch0 ? L : decimate(ch1, factor)
  const n = L.length
  const frames = Math.max(0, 1 + Math.floor((n - FFT_N) / FFT_HOP))
  const edges = bandEdges(sr)
  const win = new Float32Array(FFT_N)
  for (let i = 0; i < FFT_N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_N - 1))

  const reM = new Float64Array(FFT_N), imM = new Float64Array(FFT_N)
  const reS = new Float64Array(FFT_N), imS = new Float64Array(FFT_N)
  const pwM = new Float64Array((FFT_N >> 1) + 1)
  const pwS = new Float64Array((FFT_N >> 1) + 1)
  const bandMatrix = new Float32Array(frames * BANDS)
  const db = new Float32Array(frames)
  const rms = new Float32Array(frames)

  let peak = 0
  for (let i = 0; i < n; i += 7) {
    const v = Math.abs((L[i] + R[i]) * 0.5)
    if (v > peak) peak = v
  }
  const ref = Math.max(peak * 0.02, 1e-9)

  for (let f = 0; f < frames; f++) {
    const off = f * FFT_HOP
    let e = 0
    for (let i = 0; i < FFT_N; i++) {
      const m = (L[off + i] + R[off + i]) * 0.5
      const s = (L[off + i] - R[off + i]) * 0.5
      reM[i] = m * win[i]; imM[i] = 0
      reS[i] = s * win[i]; imS[i] = 0
      e += m * m
    }
    rms[f] = Math.sqrt(e / FFT_N)
    fftPower(reM, imM, pwM)
    fftPower(reS, imS, pwS)
    for (let b = 0; b < BANDS; b++) {
      let em = 0, es = 0
      for (let k = edges[b]; k < edges[b + 1]; k++) { em += pwM[k]; es += pwS[k] }
      // 声像权重：完全居中 → 1；越靠左右两侧越接近 0（伴奏/吉他/riff 多数不在正中）
      const w = Math.min(1, Math.max(0, 1 - es / (em + 1e-12)))
      bandMatrix[f * BANDS + b] = Math.log1p((300 * em * w) / ref)
    }
    if (onProgress && (f & 255) === 0) onProgress(f / frames)
  }

  const flux = new Float32Array(frames)
  for (let f = 2; f < frames; f++) {
    let s = 0
    for (let b = 0; b < BANDS; b++) {
      const a = bandMatrix[f * BANDS + b]
      const p1 = bandMatrix[(f - 1) * BANDS + b]
      const p2 = bandMatrix[(f - 2) * BANDS + b]
      const d = a - Math.max(p1, p2)
      if (d > 0) s += d
    }
    flux[f] = s
  }
  const rmsP = percentile(rms, 0.99) + 1e-9
  for (let f = 0; f < frames; f++) db[f] = 20 * Math.log10(rms[f] / rmsP + 1e-6)

  const frameRate = sr / FFT_HOP
  const onsets = pickOnsets(flux, db, frameRate)
  return { frameRate, hop: FFT_HOP, sampleRate: sr, duration: buf.duration, onsets, db, flux, bandMatrix, bands: BANDS }
}

/** 起音峰值挑选：superflux 归一化后与 ±0.5s 的均值比较（自适应阈值），带 50ms 不应期。 */
export function pickOnsets(flux, db, frameRate, { sens = 1 } = {}) {
  const n = flux.length
  if (!n) return []
  const norm = percentile(flux, 0.995) + 1e-9
  const f = new Float32Array(n)
  for (let i = 0; i < n; i++) f[i] = flux[i] / norm
  const guard = Math.max(1, Math.round(0.05 * frameRate))
  const span = Math.max(1, Math.round(0.5 * frameRate))
  const out = []
  let lastT = -1
  for (let i = guard; i < n - guard; i++) {
    const v = f[i]
    if (v < 0.02 * sens) continue
    let isMax = true
    for (let k = i - guard; k <= i + guard; k++) { if (f[k] > v) { isMax = false; break } }
    if (!isMax) continue
    let sum = 0, cnt = 0
    for (let k = Math.max(0, i - span); k < Math.min(n, i + span); k++) { sum += f[k]; cnt++ }
    const avg = sum / Math.max(1, cnt)
    const loud = db[Math.min(n - 1, i + Math.round(0.02 * frameRate))] > -38
    if (!loud) continue
    if (v < avg * 1.25 * sens + 0.05) continue
    const t = i / frameRate
    if (t - lastT < 0.05) {
      if (out.length && v > out[out.length - 1].v) { out[out.length - 1] = { t, v } }
      continue
    }
    out.push({ t, v: Math.min(2, v) })
    lastT = t
  }
  return out
}

/**
 * 全局相位：把「字的时刻」整体平移多少，落在强起音上的分最高（±maxMs，stepMs 步进）。
 * 打分用「离最近起音的加权重合度」（高斯核 20ms）：平移越多、离起音越远，分越低。
 */
export function estimateGlobalOffset(lines, onsets, { maxMs = 300, stepMs = 2, pull = 0.0002 } = {}) {
  const times = []
  for (const ln of lines || []) for (const u of ln.units || []) times.push(Number(u.t) || 0)
  const list = (onsets || []).filter((o) => Number.isFinite(o.t)).sort((a, b) => a.t - b.t)
  if (!times.length || !list.length) return { offsetMs: 0, score: 0, samples: 0 }
  const ts = list.map((o) => o.t)
  const vs = list.map((o) => Math.min(1, Number(o.v) || 0.5))
  const SIGMA = 0.02

  const hitAt = (t) => {
    // 二分找最近的起音，再往两侧各看一个，取加权最大值
    let lo = 0, hi = ts.length - 1, best = 0
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (ts[mid] < t) lo = mid + 1
      else hi = mid - 1
    }
    for (let i = Math.max(0, lo - 1); i <= Math.min(ts.length - 1, lo + 1); i++) {
      const w = 1 - Math.abs(ts[i] - t) / SIGMA
      if (w > 0) best = Math.max(best, vs[i] * w)
    }
    return best
  }

  let best = { offsetMs: 0, score: -Infinity }
  for (let d = -maxMs; d <= maxMs; d += stepMs) {
    const off = d / 1000
    let sc = 0
    for (const t of times) sc += hitAt(t + off)
    sc = sc / times.length - pull * Math.abs(d)
    if (sc > best.score) best = { offsetMs: d, score: sc }
  }
  return { offsetMs: best.offsetMs, score: +best.score.toFixed(4), samples: times.length }
}

/**
 * 逐字吸附：每个字在 ±maxShiftMs 内找最强的起音（同句内顺序不能乱、一个起音只给一个字）。
 * 返回新的 lines（深拷贝 units）与统计。找不到起音的字保持原时间。
 */
export function snapUnits(lines, onsets, { maxShiftMs = 80, lowConf = LOW_CONF } = {}) {
  const maxShift = maxShiftMs / 1000
  const cands = (onsets || []).map((o) => ({ t: o.t, v: o.v })).sort((a, b) => a.t - b.t)
  let snapped = 0, total = 0, sumShift = 0, maxShiftSeen = 0
  let low = 0
  const lowUnits = []
  const out = []
  for (const ln of lines || []) {
    const units = (ln.units || []).map((u) => ({ ...u }))
    let cursor = 0
    for (const u of units) {
      total++
      const t0 = Number(u.t) || 0
      let best = -1, bestScore = -Infinity
      for (let i = cursor; i < cands.length; i++) {
        const c = cands[i]
        if (c.t < t0 - maxShift) continue
        if (c.t > t0 + maxShift) break
        const score = Math.min(1, c.v) - Math.abs(c.t - t0) / (maxShift * 3)
        if (score > bestScore) { bestScore = score; best = i }
      }
      if (best >= 0) {
        const c = cands[best]
        const d = Math.abs(c.t - t0)
        u.t = +c.t.toFixed(3)
        u.t1 = +(u.t + Math.max(0.12, (Number(u.t1) || u.t + 0.3) - t0)).toFixed(3)
        u.s = +Math.max(0, u.t - 0.05).toFixed(3)
        u.snapped = true
        // 置信度：起音越强、离原位越近越可信。低置信（弱起音 / 刚好在窗口边缘）不静默吸走，交给 UI 标出来
        const conf = Math.max(0, Math.min(1, Math.min(1, Number(c.v) || 0) * (1 - d / maxShift)))
        u.conf = Math.round(conf * 100) / 100
        if (conf < lowConf) { low++; if (lowUnits.length < 400) lowUnits.push({ t: u.t, conf: u.conf, c: u.c }) }
        snapped++
        sumShift += d
        if (d > maxShiftSeen) maxShiftSeen = d
        cursor = best + 1
      } else {
        u.snapped = false
        u.conf = 0
      }
    }
    // 句内顺序修正：同一个起音被两个相邻字抢到时，后来的字顺延 40ms（保证字不会倒着出现）
    for (let i = 1; i < units.length; i++) {
      if (units[i].t <= units[i - 1].t) {
        units[i].t = +(units[i - 1].t + 0.04).toFixed(3)
        units[i].t1 = +(units[i].t + 0.2).toFixed(3)
      }
    }
    const last = units[units.length - 1]
    out.push({ ...ln, units, t1: last ? +(Math.max(Number(ln.t1) || 0, last.t + 0.2)).toFixed(3) : ln.t1 })
  }
  return {
    lines: out,
    stats: {
      total, snapped,
      meanShiftMs: snapped ? Math.round((sumShift / snapped) * 1000) : 0,
      maxShiftMs: Math.round(maxShiftSeen * 1000),
      // 低置信度吸附（弱起音 / 贴着窗口边缘）：UI 用浅色标出来，提示「这几个字可能吸偏」
      lowConfidence: low,
      lowUnits,
    },
  }
}

/** 低置信度阈值（起音强度 × 靠近程度 < 该值就不算可靠吸附） */
export const LOW_CONF = 0.35

// ── 起音表缓存（v3.25）─────────────────────────────────────────────
// 人声分析不便宜（整曲 FFT），同一首歌每次打开都重算很浪费。把「起音表 + 波形缩略」随歌曲入库
// （songs.onsets_json，与 R8 节拍缓存同一条路），打开作品直接命中，跨设备一致、也不必先下载整段音频。
// 波形缩略按 int8 量化（-1…1 → -127…127），1400 列约 5KB，误差 < 0.01 肉眼无感。
export const ONSET_VERSION = 1
const ONSET_MAX_COUNT = 12000
const ONSET_MAX_BYTES = 96 * 1024
const PEAK_MAX_COLS = 4000

/** 起音表 + 波形缩略 → 入库载荷；非法 / 过大返回 null（调用方静默跳过缓存，不影响主流程）。 */
export function onsetsPayload(onsets, peaks = null) {
  const list = (onsets || [])
    .filter((o) => o && Number.isFinite(Number(o.t)) && Number(o.t) >= 0)
    .map((o) => ({ t: +Number(o.t).toFixed(3), v: Math.round(Math.min(2, Math.max(0, Number(o.v) || 0.5)) * 100) / 100 }))
    .sort((a, b) => a.t - b.t)
  if (!list.length || list.length > ONSET_MAX_COUNT) return null
  const out = { version: ONSET_VERSION, onsets: list }
  if (peaks?.cols > 0 && peaks.cols <= PEAK_MAX_COLS) {
    const q = (arr) => Array.from(arr, (v) => Math.max(-127, Math.min(127, Math.round((Number(v) || 0) * 127))))
    out.peaks = { cols: peaks.cols, min: q(peaks.min), max: q(peaks.max), rms: q(peaks.rms) }
  }
  try {
    if (JSON.stringify(out).length > ONSET_MAX_BYTES) {
      delete out.peaks                       // 超长曲：先丢波形缩略，只保起音表
      if (JSON.stringify(out).length > ONSET_MAX_BYTES) return null
    }
  } catch { return null }
  return out
}

/** 入库载荷 → { onsets, peaks }；版本不一致 / 非法一律 null（回退现场分析）。 */
export function onsetsFromPayload(raw) {
  if (!raw) return null
  let obj = raw
  if (typeof raw === 'string') {
    if (raw.length > ONSET_MAX_BYTES * 2) return null
    try { obj = JSON.parse(raw) } catch { return null }
  }
  if (!obj || typeof obj !== 'object' || obj.version !== ONSET_VERSION) return null
  const list = obj.onsets
  if (!Array.isArray(list) || !list.length || list.length > ONSET_MAX_COUNT) return null
  const onsets = []
  let prev = -1
  for (const o of list) {
    const t = Number(o?.t)
    const v = Number(o?.v)
    if (!Number.isFinite(t) || !Number.isFinite(v) || t < 0 || t > 1800 || t < prev) return null
    prev = t
    onsets.push({ t, v: Math.min(2, Math.max(0, v)) })
  }
  let peaks = null
  const pk = obj.peaks
  if (pk && Number.isInteger(pk.cols) && pk.cols > 0 && pk.cols <= PEAK_MAX_COLS) {
    const okArr = (a) => Array.isArray(a) && a.length === pk.cols && a.every((x) => Number.isFinite(x))
    if (okArr(pk.min) && okArr(pk.max) && okArr(pk.rms)) {
      const d = (arr) => Float32Array.from(arr, (x) => x / 127)
      peaks = { cols: pk.cols, min: d(pk.min), max: d(pk.max), rms: d(pk.rms) }
    }
  }
  return { onsets, peaks }
}

/** 整条时间轴平移（歌词行 + 逐字单元）。 */
export function shiftLines(lines, offsetMs) {
  const d = (Number(offsetMs) || 0) / 1000
  if (!d) return lines
  return (lines || []).map((ln) => ({
    ...ln,
    t0: +(Math.max(0, (Number(ln.t0) || 0) + d)).toFixed(3),
    t1: +(Math.max(0, (Number(ln.t1) || 0) + d)).toFixed(3),
    units: (ln.units || []).map((u) => {
      const t = Math.max(0, (Number(u.t) || 0) + d)
      const dur = Number.isFinite(Number(u.t1)) ? Math.max(0.05, Number(u.t1) - (Number(u.t) || 0)) : 0.3
      const lag = Number.isFinite(Number(u.s)) ? Math.max(0, (Number(u.t) || 0) - Number(u.s)) : 0.05
      return { ...u, t: +t.toFixed(3), t1: +(t + dur).toFixed(3), s: +Math.max(0, t - lag).toFixed(3) }
    }),
  }))
}

/**
 * 波形缩略：给校准台画峰值（每列 min/max），同时返回逐列 RMS 用来画包络。
 * @returns {{min:Float32Array,max:Float32Array,rms:Float32Array,cols:number}}
 */
export function peakEnvelope(buf, cols = 900) {
  const n = buf.length
  const ch0 = buf.getChannelData(0)
  const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null
  const per = Math.max(1, Math.floor(n / cols))
  const min = new Float32Array(cols)
  const max = new Float32Array(cols)
  const rms = new Float32Array(cols)
  for (let c = 0; c < cols; c++) {
    let lo = 0, hi = 0, acc = 0
    const start = c * per
    const end = Math.min(n, start + per)
    for (let i = start; i < end; i++) {
      const v = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i]
      if (v < lo) lo = v
      if (v > hi) hi = v
      acc += v * v
    }
    min[c] = lo; max[c] = hi
    rms[c] = Math.sqrt(acc / Math.max(1, end - start))
  }
  return { min, max, rms, cols }
}

/** 解码音频字节（浏览器）；调用方负责提供 AudioContext 构造器。 */
export async function decodeAudioBuffer(bytes, { AudioCtx } = {}) {
  const AC = AudioCtx || (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext))
  if (!AC) throw new Error('WebAudio unavailable')
  const ac = new AC()
  try {
    const arr = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    return await new Promise((resolve, reject) => {
      const p = ac.decodeAudioData(arr, resolve, reject)
      if (p && typeof p.then === 'function') p.then(resolve, reject)
    })
  } finally {
    try { ac.close?.() } catch { /* 忽略 */ }
  }
}
