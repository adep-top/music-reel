// 多球分球 · 声部分球（M2）
// 纯前端模块：无 DOM、可在 node 里直接 import。
// 输入：单声道 PCM（Float32Array）+ 调用方（analyzeRhythm）已确定的全局真值起音秒表。
// 本模块只做「起音 → 声部带」的归属，不自己找起音，因此不存在漏音。
// 算法口径见 docs/design-multi-balls.md §4 / §6；结果必须确定性（同一输入两次输出逐字节一致）。
//
// 任何算法口径变更必须递增 BANDS_VERSION。

import { simpleHash } from './layoutCache.js'

export const BANDS_VERSION = 2

export const BAND_DEFS = [
  { id: 0, name: '低音', lo: 30,   hi: 150,  color: '#2f5d9f', radius: 1.15, role: '低音' },
  { id: 1, name: '和声', lo: 150,  hi: 600,  color: '#2fb3a4', radius: 1.0,  role: '和声' },
  { id: 2, name: '旋律', lo: 600,  hi: 2500, color: '#e0a44a', radius: 0.9,  role: '旋律' },
  { id: 3, name: '泛音', lo: 2500, hi: 9000, color: '#d356a8', radius: 0.8,  role: '泛音' },
]

const N = 2048          // STFT 帧长
const HOP = 512         // STFT 帧移
const EPS = 1e-12
const REL_FLOOR = 1e-6  // 每带以自身峰值 -60dB 作地板，避免 Hann 旁瓣放大成虚假跃升

const _hann = (() => {
  const w = new Float32Array(N)
  for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1))
  return w
})()

// 原地复 FFT（radix-2，N 必须是 2 的幂）
export function fftInPlace(re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr
      const ti = im[i]; im[i] = im[j]; im[j] = ti
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang), wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cwr = 1, cwi = 0
      for (let k = 0; k < len / 2; k++) {
        const u1 = re[i + k], u2 = im[i + k]
        const v1 = re[i + k + len / 2] * cwr - im[i + k + len / 2] * cwi
        const v2 = re[i + k + len / 2] * cwi + im[i + k + len / 2] * cwr
        re[i + k] = u1 + v1
        im[i + k] = u2 + v2
        re[i + k + len / 2] = u1 - v1
        im[i + k + len / 2] = u2 - v2
        const nr = cwr * wr - cwi * wi
        const ni = cwr * wi + cwi * wr
        cwr = nr; cwi = ni
      }
    }
  }
}

function finite(x, d = 0) { return Number.isFinite(x) ? x : d }

function medianOf(arr) {
  if (!arr.length) return 0
  const s = Array.from(arr).sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

function stdOf(arr, mean) {
  if (arr.length < 2) return 0
  let v = 0
  for (const x of arr) v += (x - mean) * (x - mean)
  return Math.sqrt(v / arr.length)
}

/**
 * @param {Float32Array|number[]|null} mono 单声道 PCM
 * @param {number} sr 采样率
 * @param {{onsets?:number[]|Array<{t:number,v?:number}>, smooth?:number, bands?:number, shareThr?:number, winSec?:number}} opts
 * @returns {{version:number, bands:Array, active:number[], melodyBand:number|null, assign:number[], flipRate:number, flipRateRaw:number, degraded:boolean, ms:number}}
 */
export function analyzeBands(mono, sr, opts = {}) {
  const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()

  const smooth = Number.isFinite(opts.smooth) && opts.smooth >= 1 ? Math.floor(opts.smooth) : 7
  const shareThr = Number.isFinite(opts.shareThr) && opts.shareThr > 0 ? opts.shareThr : 0.04
  const winSec = Number.isFinite(opts.winSec) && opts.winSec > 0 ? opts.winSec : 2

  // 归一化起音表：[sec,...] 或 [{t, v?},...]
  const rawOnsets = Array.isArray(opts.onsets) ? opts.onsets : []
  const onsets = []
  for (const o of rawOnsets) {
    if (typeof o === 'number') {
      if (Number.isFinite(o)) onsets.push({ t: o, v: 0.5 })
    } else if (o && Number.isFinite(o.t)) {
      onsets.push({ t: o.t, v: Number.isFinite(o.v) ? o.v : 0.5 })
    }
  }

  const degraded = () => {
    const ms = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0
    return {
      version: BANDS_VERSION,
      bands: [{ id: 0, name: '低音', lo: 30, hi: 150, color: '#2f5d9f', radius: 1.15, role: '低音', share: 1, meanDelta: 0, meanZ: 0, onsets: [] }],
      active: [0],
      melodyBand: null,
      assign: onsets.map(() => 0),
      flipRate: 0,
      flipRateRaw: 0,
      degraded: true,
      ms: finite(ms, 0),
    }
  }

  if (!mono || mono.length < N || !Number.isFinite(sr) || sr <= 0 || onsets.length === 0) return degraded()

  const n = mono.length
  const srEff = finite(sr, 44100)
  const frameCount = Math.max(0, Math.floor((n - N) / HOP) + 1)
  if (frameCount < 2) return degraded()

  // ① STFT：逐帧功率谱；② 四带能量包络（dB，帧中心时间 = (f*HOP + N/2)/sr）
  const binHz = srEff / N
  const bandDefs = BAND_DEFS.slice(0, Number.isFinite(opts.bands) && opts.bands >= 1 ? Math.min(4, Math.floor(opts.bands)) : 4)
  const bandBins = bandDefs.map((d) => [Math.max(1, Math.round(d.lo / binHz)), Math.min(N / 2 - 1, Math.round(d.hi / binHz))])
  const bandPow = bandDefs.map(() => new Float64Array(frameCount))   // 线性功率（占比用）
  const bandDb = bandDefs.map(() => new Float64Array(frameCount))    // dB 包络（跃升用）

  const re = new Float64Array(N)
  const im = new Float64Array(N)
  for (let f = 0; f < frameCount; f++) {
    const off = f * HOP
    for (let i = 0; i < N; i++) {
      const s = off + i < n ? mono[off + i] : 0
      re[i] = finite(s, 0) * _hann[i]
      im[i] = 0
    }
    fftInPlace(re, im)
    for (let b = 0; b < bandDefs.length; b++) {
      const [lo, hi] = bandBins[b]
      let e = 0
      for (let k = lo; k <= hi; k++) e += re[k] * re[k] + im[k] * im[k]
      bandPow[b][f] = e
    }
  }
  for (let b = 0; b < bandDefs.length; b++) {
    let mx = 0
    const p = bandPow[b]
    for (let f = 0; f < frameCount; f++) if (p[f] > mx) mx = p[f]
    const floor = Math.max(mx * REL_FLOOR, EPS)
    for (let f = 0; f < frameCount; f++) bandDb[b][f] = 10 * Math.log10(Math.max(p[f], floor))
  }

  const frameAt = (t) => Math.round((t * srEff - N / 2) / HOP)
  const dbAt = (b, f) => bandDb[b][Math.max(0, Math.min(frameCount - 1, f))]
  const powAt = (b, f) => bandPow[b][Math.max(0, Math.min(frameCount - 1, f))]

  // ③ 每个起音的带跃升 Δ_b = 起音窗最大 − 前 300ms 中位（窗 [-2,+5] 帧 ≈ [-46ms,+116ms]，基线 [t-0.30,t-0.08]）
  const delta = bandDefs.map(() => new Float64Array(onsets.length))
  const winActive = new Array(onsets.length)

  for (let i = 0; i < onsets.length; i++) {
    const t = onsets[i].t
    const f0 = frameAt(t)
    const fBaseLo = frameAt(t - 0.30)
    const fBaseHi = frameAt(t - 0.08)
    for (let b = 0; b < bandDefs.length; b++) {
      let onMax = -Infinity
      for (let f = f0 - 2; f <= f0 + 5; f++) onMax = Math.max(onMax, dbAt(b, f))
      const baseVals = []
      for (let f = fBaseLo; f <= fBaseHi; f++) baseVals.push(dbAt(b, f))
      delta[b][i] = finite(onMax - medianOf(baseVals), 0)
    }

    // ⑤ 2s 窗口内各带线性功率占比：取占比 >4% 的前 2 个活跃声部（至少 1 个）
    const w0 = Math.floor(t / winSec) * winSec
    const fWinLo = frameAt(w0), fWinHi = frameAt(w0 + winSec)
    const shares = bandDefs.map((_, b) => {
      let s = 0
      for (let f = fWinLo; f <= fWinHi; f++) s += powAt(b, f)
      return s
    })
    const tot = shares.reduce((a, x) => a + x, 0)
    const order = bandDefs.map((_, b) => b).sort((a, b) => shares[b] - shares[a])
    const act = order.slice(0, 2).filter((b) => tot > EPS && shares[b] / tot > shareThr)
    winActive[i] = act.length ? act : [order[0]]
  }

  // ④ 去偏置：每带自身 Δ 的中位/标准差做 z 分数（避免高频瞬态噪声天然抢音）
  const med = bandDefs.map((_, b) => medianOf(Array.from(delta[b])))
  const mean = bandDefs.map((_, b) => delta[b].length ? delta[b].reduce((a, x) => a + x, 0) / delta[b].length : 0)
  const std = bandDefs.map((_, b) => stdOf(Array.from(delta[b]), mean[b]))
  const z = bandDefs.map(() => new Float64Array(onsets.length))
  for (let b = 0; b < bandDefs.length; b++) {
    for (let i = 0; i < onsets.length; i++) {
      z[b][i] = std[b] > 1e-6 ? finite((delta[b][i] - med[b]) / std[b], 0) : 0
    }
  }

  // ⑥ 归属：只在当前 2s 窗口的活跃声部内取 zΔ 最大者（一音一球，必填满）
  const rawAssign = onsets.map((_, i) => {
    let best = winActive[i][0], bestZ = -Infinity
    for (const b of winActive[i]) {
      if (z[b][i] > bestZ) { bestZ = z[b][i]; best = b }
    }
    return best
  })

  // ⑦ 平滑：滑动众数（7 个音 ≈ 2.4s），平票时用置信度 zΔ 加权与当前归属保底；
  //    连续 3 个起音都属某带且 z≥1 时强制切换，避免少数声部被众数吸走。
  const assign = rawAssign.slice()
  const half = Math.floor(smooth / 2)
  for (let i = 0; i < onsets.length; i++) {
    const lo = Math.max(0, i - half)
    const hi = Math.min(onsets.length - 1, i + half)
    const votes = new Map(), weights = new Map()
    for (let j = lo; j <= hi; j++) {
      const b = rawAssign[j]
      votes.set(b, (votes.get(b) || 0) + 1)
      weights.set(b, (weights.get(b) || 0) + Math.max(z[b][j], 0.01))
    }
    let winner = rawAssign[i]
    let bestV = votes.get(winner) || 0, bestW = weights.get(winner) || 0
    for (const [b, v] of votes) {
      const w = weights.get(b) || 0
      if (v > bestV || (v === bestV && w > bestW + 1e-9)) { winner = b; bestV = v; bestW = w }
    }
    assign[i] = winner
  }
  for (let i = 2; i < onsets.length; i++) {
    const b = rawAssign[i]
    if (rawAssign[i - 1] === b && rawAssign[i - 2] === b && z[b][i] >= 1) assign[i] = b
  }

  // 总体活跃声部 = 各 2s 窗口活跃声部的并集（球数 = active.length）；某带 0 音时不创建该球
  const activeSet = new Set()
  for (const a of winActive) for (const b of a) activeSet.add(b)
  const active = Array.from(activeSet).sort((a, b) => a - b)

  // ⑧ 旋律球：活跃声部内「归属给它的起音」平均 zΔ 最高者（避免非主带起音稀释）；
  //    没有任何归属起音时退回全局平均 zΔ。
  const meanZ = bandDefs.map(() => 0)
  const meanDelta = bandDefs.map(() => 0)
  const assignedCnt = bandDefs.map(() => 0)
  for (let i = 0; i < onsets.length; i++) {
    const b = assign[i]
    meanZ[b] += z[b][i]
    meanDelta[b] += delta[b][i]
    assignedCnt[b]++
  }
  for (let b = 0; b < bandDefs.length; b++) {
    if (assignedCnt[b] > 0) {
      meanZ[b] /= assignedCnt[b]
      meanDelta[b] /= assignedCnt[b]
    }
  }
  let melodyBand = null, bestMz = -Infinity
  for (const b of active) {
    if (assignedCnt[b] > 0 && meanZ[b] > bestMz) { bestMz = meanZ[b]; melodyBand = b }
  }
  if (melodyBand === null) {
    for (const b of active) {
      const avg = z[b].reduce((a, x) => a + x, 0) / z[b].length
      if (avg > bestMz) { bestMz = avg; melodyBand = b }
    }
  }

  // 换手率观测
  const flip = (seq) => {
    if (seq.length < 2) return 0
    let d = 0
    for (let i = 1; i < seq.length; i++) if (seq[i] !== seq[i - 1]) d++
    return d / (seq.length - 1)
  }
  const flipRateRaw = finite(flip(rawAssign), 0)
  const flipRate = finite(flip(assign), 0)

  const totalPow = bandDefs.reduce((acc, _, b) => acc + bandPow[b].reduce((a, x) => a + x, 0), 0)
  const share = bandDefs.map((_, b) => (totalPow > EPS ? bandPow[b].reduce((a, x) => a + x, 0) / totalPow : 0))
  const bands = bandDefs.map((d, b) => ({
    id: d.id,
    name: d.name,
    lo: d.lo,
    hi: d.hi,
    color: d.color,
    radius: d.radius,
    role: d.role,
    share: finite(share[b], 0),
    meanDelta: finite(meanDelta[b], 0),
    meanZ: finite(meanZ[b], 0),
    onsets: onsets.map((o, i) => ({
      t: finite(o.t, 0),
      z: finite(z[b][i], 0),
      strength: finite(o.v, 0.5),
    })),
  }))

  const ms = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0
  return {
    version: BANDS_VERSION,
    bands,
    active,
    melodyBand: melodyBand === null ? null : melodyBand,
    assign,
    rawAssign,
    flipRate: finite(flipRate, 0),
    flipRateRaw: finite(flipRateRaw, 0),
    degraded: false,
    ms: finite(ms, 0),
  }
}

// assign 按原始下标解释，等长但时间不同也必须重算。
export function bandBeatKey(beatsMs) {
  return simpleHash(JSON.stringify(beatsMs))
}

export function matchesBandCache(info, beatsMs) {
  if (!info || info.version !== BANDS_VERSION || !beatsMs?.length || info.degraded ||
      !Array.isArray(info.assign) || info.assign.length !== beatsMs.length ||
      info.beatKey !== bandBeatKey(beatsMs) || !Array.isArray(info.bands) ||
      !Array.isArray(info.active) || !info.active.length) return false
  const active = new Set(info.active)
  return active.size === info.active.length &&
    info.active.every(b => Number.isInteger(b) && b >= 0 && b < BAND_DEFS.length && info.bands[b]?.id === b) &&
    (info.melodyBand === null || active.has(info.melodyBand)) &&
    info.assign.every(b => active.has(b))
}

/** 紧凑归属结果（与 functions/_shared/bands.ts 同构，供 songs.bands_json 缓存） */
export function compactBandsResult(res, beatsMs) {
  if (!res || res.version !== BANDS_VERSION || !Array.isArray(res.assign) || !beatsMs?.length || res.assign.length !== beatsMs.length) return null
  return {
    beatKey: bandBeatKey(beatsMs),
    version: BANDS_VERSION,
    active: (res.active || []).slice(),
    melodyBand: res.melodyBand ?? null,
    assign: res.assign.slice(),
    flipRate: finite(res.flipRate, 0),
    flipRateRaw: finite(res.flipRateRaw, 0),
    degraded: !!res.degraded,
    bands: (res.bands || []).map((b) => ({
      id: b.id, name: b.name, lo: b.lo, hi: b.hi, color: b.color, radius: b.radius,
      share: finite(b.share, 0), meanDelta: finite(b.meanDelta, 0), meanZ: finite(b.meanZ, 0),
    })),
  }
}

export default analyzeBands
