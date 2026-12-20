// 曲目节奏分析 + 「按字落片」路径排布（marbleFrost 霜玻风铃专用）。
//
// 思路：小球不再按「歌词整句」飞大抛物线，而是跟着音乐走：
// - 先从音频里提取击键/重音时刻（onsets）与局部节奏疏密，得到节拍表 beats + 快/慢标记 fast；
// - 每个歌词字一个拨片；字的时刻吸附到节拍上：慢段一字一拍（小球轻弹一下、停一停），
//   快段一字一拍连击（小球滚下左右交替的台阶窄路）；
// - 路径完全确定性（同样输入 → 同样节点），预览 / 重播 / 导出逐帧一致。
import { prand } from './marbleLayout.js'

/**
 * 从单声道 PCM 提取节拍（onset）与快慢标记。
 * 纯 JS、无依赖：10ms 帧移的 log 能量包络 → 正向差分 onset 强度 → 局部均值阈值峰值拾取；
 * 再按局部 IOI（相邻击键间隔）中位数判断快慢：< 420ms 记为快段（1），否则慢段（0），并做中值平滑。
 * @param {Float32Array|Float64Array} mono 单声道采样
 * @param {number} sampleRate 采样率
 * @returns {{beats:number[], fast:number[], beatPeriod:number}}
 */
export function analyzeRhythm(mono, sampleRate) {
  const sr = sampleRate || 22050
  const hop = Math.max(1, Math.round(sr * 0.01)) // 10ms 帧移
  const win = Math.max(hop * 2, Math.round(sr * 0.03)) // 30ms 能量窗
  const frames = Math.floor((mono.length - win) / hop) + 1
  if (frames < 40) return { beats: [], fast: [], beatPeriod: 650 }
  // 对数能量包络（dB）
  const env = new Float32Array(frames)
  for (let f = 0; f < frames; f++) {
    const o = f * hop
    let s = 0
    for (let i = 0; i < win; i++) {
      const v = mono[o + i]
      s += v * v
    }
    env[f] = 10 * Math.log10(s / win + 1e-9)
  }
  // 击键拾取：相对前 140ms 最低点的能量跃升 ≥ 1.3dB，且为 ±1 帧局部峰值，最小间隔 120ms
  const LOOK = 14
  const MIN_JUMP_DB = 1.3
  const MIN_GAP_MS = 120
  const beats = []
  let lastMs = -1e9
  for (let f = 4; f < frames - 4; f++) {
    let mn = 1e9
    const lo = Math.max(0, f - LOOK)
    for (let j = lo; j < f; j++) if (env[j] < mn) mn = env[j]
    const jump = env[f] - mn
    const t = f * 10
    if (jump >= MIN_JUMP_DB && env[f] >= env[f - 1] && env[f] >= env[f + 1] && t - lastMs > MIN_GAP_MS) {
      beats.push(t)
      lastMs = t
    }
  }
  // 局部 IOI（前后间隔均值）→ 快慢标记（< 420ms 为快段），再做 3 点中值平滑去掉孤立抖动
  const m = beats.length
  const fast = new Array(m).fill(0)
  if (m >= 3) {
    for (let i = 0; i < m; i++) {
      const a = i > 0 ? beats[i] - beats[i - 1] : 0
      const b = i < m - 1 ? beats[i + 1] - beats[i] : 0
      const ioi = a && b ? (a + b) / 2 : (a || b || 650)
      fast[i] = ioi < 420 ? 1 : 0
    }
    const sm = fast.slice()
    for (let i = 1; i < m - 1; i++) sm[i] = fast[i - 1] + fast[i] + fast[i + 1] >= 2 ? 1 : 0
    for (let i = 0; i < m; i++) fast[i] = sm[i]
  }
  // 全局节拍周期：相邻 IOI 中位数（夹在 160–1300ms）
  const iois = []
  for (let i = 1; i < m; i++) iois.push(beats[i] - beats[i - 1])
  iois.sort((a, b) => a - b)
  const beatPeriod = iois.length ? Math.min(Math.max(iois[Math.floor(iois.length / 2)], 160), 1300) : 650
  return { beats, fast, beatPeriod }
}

/**
 * 由歌词 + 节拍表生成「一字一片」的弹珠路径节点。
 * @param {Array<{startMs:number,text:string}>} lines
 * @param {number} totalMs 曲目总时长
 * @param {{beats?:number[], fast?:number[], beatPeriod?:number}} [rhythm] analyzeRhythm 的结果（缺省时按歌词均分）
 * @param {{gravity?:number}} [opts]
 */
export function buildRunNodes(lines, totalMs = 30000, rhythm = null, opts = {}) {
  const G = Math.min(Math.max(opts.gravity || 680, 200), 2000)
  const beats = Array.isArray(rhythm?.beats) ? rhythm.beats : []
  const sorted = (lines || []).map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') })).sort((a, b) => a.startMs - b.startMs)
  const raw = []
  sorted.forEach((l, li) => {
    const chars = Array.from(l.text.replace(/\s/g, ''))
    if (!chars.length) return
    const start = l.startMs
    const nextStart = li < sorted.length - 1 ? sorted[li + 1].startMs : totalMs
    let span = Math.max(nextStart - start, 400)
    span = Math.min(span, Math.max(800, chars.length * 1400))
    // 句内节拍
    const inBeats = []
    for (let b = 0; b < beats.length; b++) {
      if (beats[b] >= start - 80 && beats[b] < start + span - 15) inBeats.push({ t: beats[b], fast: !!rhythm?.fast?.[b] })
    }
    // 局部节拍周期 p（秒）+ 是否快段
    let p = 0.65
    let fastLocal = false
    if (inBeats.length >= 2) {
      const arr = []
      for (let k = 1; k < inBeats.length; k++) arr.push(inBeats[k].t - inBeats[k - 1].t)
      arr.sort((a, b) => a - b)
      p = arr[Math.floor(arr.length / 2)] / 1000
      // 快段判定：节拍密 或 句内多数节拍被标记为快
      const fastCnt = inBeats.reduce((a, b) => a + (b.fast ? 1 : 0), 0)
      fastLocal = p < 0.45 || fastCnt > inBeats.length * 0.5
    } else if (beats.length >= 2) {
      p = (rhythm?.beatPeriod || 650) / 1000
      fastLocal = p < 0.45
    }
    p = Math.min(Math.max(p, 0.16), 1.3)
    // 字间隔：慢段一字一拍；快段按快节拍连击；放不下就压缩到均分
    let spacing = fastLocal ? Math.max(p, 0.2) : p
    const even = span / 1000 / chars.length
    spacing = Math.min(spacing, Math.max(even, 0.16))
    spacing = Math.max(spacing, 0.16)
    // 慢段一字一拍后剩余空档过长 → 均匀铺开，避免小球长时间干等
    if (!fastLocal && span / 1000 - spacing * chars.length > 2.4) spacing = even
    const times = []
    for (let k = 0; k < chars.length; k++) {
      let t = start + k * spacing * 1000
      // 吸附到最近节拍，让碰撞尽量落在击键上
      if (beats.length) {
        let bestT = 0
        let bd = 1e9
        for (let b = 0; b < beats.length; b++) {
          const d = Math.abs(beats[b] - t)
          if (d < bd) { bd = d; bestT = beats[b] }
        }
        if (bd <= Math.min(spacing * 1000 * 0.34, 160)) t = bestT
      }
      t = Math.max(start, Math.min(t, start + span - 40))
      if (k > 0) t = Math.max(t, times[k - 1] + 160)
      times.push(Math.round(t))
    }
    chars.forEach((ch, k) => raw.push({ t: times[k], ch, li, k }))
  })
  raw.sort((a, b) => a.t - b.t || a.li - b.li || a.k - b.k)
  // 全局单调：任意两片之间至少 150ms，避免重叠
  for (let i = 1; i < raw.length; i++) if (raw[i].t < raw[i - 1].t + 150) raw[i].t = raw[i - 1].t + 150

  // ---- 路径排布：慢段轻缓蜿蜒，快段左右交替的台阶窄路 ----
  const FAST_DT = 0.46 // 相邻间隔小于此值 → 快段（台阶）
  const nodes = []
  let x = 540
  let y = 340
  let axis = 540 // 快段台阶的摆动中轴
  let fastSide = 1
  let fastRun = 0
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    const dt = i === 0 ? 0.9 : (c.t - raw[i - 1].t) / 1000
    const fast = i > 0 && dt < FAST_DT
    let tilt = 0
    if (i === 0) {
      x = 540 + (prand(c.li * 3 + 1) - 0.5) * 60
      y = 340
    } else if (fast) {
      if (fastRun === 0) axis = x // 进入快段：以当前横向位置为台阶中轴
      fastRun++
      fastSide = fastRun % 2 === 0 ? 1 : -1
      const step = (88 + 24 * prand(i * 7 + 3)) * fastSide
      x = Math.min(920, Math.max(160, axis + step))
      axis += (540 - axis) * 0.04 // 中轴缓慢回到画面中心，台阶不会越偏越远
      y += 118 + 26 * prand(i * 11 + 1) // 台阶高度：直接滚落，不向上弹
      tilt = fastSide * 0.22 // 坡面朝向下一级台阶
    } else {
      fastRun = 0
      // 慢段：小幅蜿蜒，往画面中线收拢
      const pull = (540 - x) * 0.14
      const step = pull + (prand(i * 5 + c.li * 2 + 1) - 0.5) * 300
      x = Math.min(830, Math.max(250, x + step))
      // 缓坡：按「这一拍的时间 + 重力」反解台阶间距，让小球正好每拍轻弹一次、弹起高度只有 18–32px
      // 拨片中心到球心的接触偏移约 76px（半个拨片厚 + 球半径），间距要扣掉它
      const h = 18 + 14 * prand(i * 13 + 2)
      const T = dt + 0.14
      const dySlow = 0.5 * G * T * T - Math.sqrt(2 * G * h) * T - 76
      y += Math.min(400, Math.max(118, dySlow))
      tilt = (prand(i * 3 + 2) - 0.5) * 0.12
    }
    nodes.push({
      tMs: c.t,
      text: c.ch,
      wx: Math.round(x * 10) / 10,
      wy: Math.round(y * 10) / 10,
      tilt: Math.round(tilt * 1000) / 1000,
      weight: 0.7,
      layer: 'mid',
      mode: fast ? 'fast' : 'slow',
      line: c.li,
      charIndex: c.k,
      geom: { isLand: true, scale: 1, cw: 102, ch: 54 },
      hitAtMs: null,
    })
  }
  return nodes
}