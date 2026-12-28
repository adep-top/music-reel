// 曲目节奏分析 + 「按字落片」路径排布（marbleFrost 霜玻风铃专用）。
//
// 思路：小球不再按「歌词整句」飞大抛物线，而是跟着音乐走：
// - 先从音频里提取击键/重音时刻（onsets）与局部节奏疏密，得到节拍表 beats + 快/慢标记 fast；
// - 每个歌词字一个拨片；字的时刻吸附到节拍上：慢段一字一拍（小球轻弹一下、停一停），
//   快段一字一拍连击（小球滚下左右交替的台阶窄路）；
// - 路径完全确定性（同样输入 → 同样节点），预览 / 重播 / 导出逐帧一致。
import { prand } from './marbleLayout.js'

// R8：节拍算法版本（随 analyzeRhythm 输出一起入库为 songs.rhythm_json；版本不匹配时编辑器丢弃缓存并重算）。
// 任何会改变 analyzeRhythm 输出（beats / fast / beatPeriod / strength）的算法改动都必须递增该版本号。
// v2（v3.111）：输出逐拍起音强度 strength，供纸墙只从真实音节里抽稀碰撞点（不再按中位拍插值造假点）。
export const RHYTHM_VERSION = 2

// ---------- P1-4 多频段节拍分析 ----------
// RBJ biquad 系数：'lp' 低通 / 'hp' 高通 / 'bp' 带通（Q 默认 Butterworth 0.707）
function biquadCoeffs(type, f0, sr, Q = 0.707) {
  const w0 = 2 * Math.PI * f0 / sr, c = Math.cos(w0), alpha = Math.sin(w0) / (2 * Q)
  let b0, b1, b2, a0, a1, a2
  if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha }
  else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha }
  else { b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]
}
function filterSignal(src, coef) {
  const [b0, b1, b2, a1, a2] = coef
  const out = new Float32Array(src.length)
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < src.length; i++) {
    const x = src[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
    x2 = x1; x1 = x; y2 = y1; y1 = y; out[i] = y
  }
  return out
}
/** 逐帧对数能量包络（dB），30ms 窗 / 10ms 帧移。 */
function bandEnvelope(sig, hop, win, frames) {
  const env = new Float32Array(frames)
  for (let f = 0; f < frames; f++) {
    const o = f * hop
    let s = 0
    for (let i = 0; i < win; i++) { const v = sig[o + i]; s += v * v }
    env[f] = 10 * Math.log10(s / win + 1e-9)
  }
  return env
}
/** 正向差分 onset 强度：当前帧相对前 look 帧最低点的 dB 跃升（<0 记 0）。 */
function onsetJump(env, look) {
  const n = env.length
  const out = new Float32Array(n)
  for (let f = 0; f < n; f++) {
    let mn = 1e9
    for (let j = Math.max(0, f - look); j < f; j++) if (env[j] < mn) mn = env[j]
    out[f] = f ? Math.max(0, env[f] - mn) : 0
  }
  return out
}

/**
 * 从单声道 PCM 提取节拍（onset）与快慢标记。
 * P1-4：保留原全频带包络拾取（legacy，保证 demo/钢琴/综合编曲的既有节拍表与排布基线不漂移），
 * 再用低/中/高三频段 onset 融合做「稀疏区补漏」：
 * - 低频 35–180Hz（底鼓/鼓点），中频 500–2200Hz（钢琴中音区/人声基频），高频 2.2–8kHz（齿音/起音瞬态）；
 * - 各轨算「相对前 look 帧最低点的 dB 跃升」onset 强度，加权融合 score = 0.75·low + 0.55·mid + 0.45·high；
 * - 只在全频带相邻两拍间隔 > 650ms 的稀疏区，补入 score ≥ 3.0dB 的局部峰（±2 帧），且与既有拍/已补拍保持 ≥130ms；
 * - 最后按局部 IOI（相邻击键间隔）中位数判断快慢：< 420ms 记为快段（1），否则慢段（0），并做 3 点中值平滑。
 * 纯 JS、确定性、无依赖；无明显节拍的平稳氛围曲返回空 beats（由调用方走歌词均分兜底）。
 * @param {Float32Array|Float64Array} mono 单声道采样
 * @param {number} sampleRate 采样率
 * @returns {{beats:number[], fast:number[], beatPeriod:number, strength:number[]}} strength 与 beats 等长（0..1，90% 分位归一）
 */
export function analyzeRhythm(mono, sampleRate) {
  const sr = sampleRate || 22050
  const hop = Math.max(1, Math.round(sr * 0.01)) // 10ms 帧移
  const win = Math.max(hop * 2, Math.round(sr * 0.03)) // 30ms 能量窗
  const frames = Math.floor((mono.length - win) / hop) + 1
  if (frames < 40) return { beats: [], fast: [], beatPeriod: 650, strength: [] }
  const s = mono instanceof Float32Array ? mono : Float32Array.from(mono)

  // 1) 全频带包络 + 原有拾取（相对前 140ms 最低点跃升 ≥1.3dB、±1 帧局部峰、最小间隔 120ms）
  const eAll = bandEnvelope(s, hop, win, frames)
  const beats = []
  const db = []   // 与 beats 一一对齐的起音强度（dB 跃升）：下游按「听起来最明显的音」抽稀，别拿拍号推强度
  let lastMs = -1e9
  const LOOK = 14
  const MIN_JUMP_DB = 1.3
  for (let f = 4; f < frames - 4; f++) {
    let mn = 1e9
    for (let j = Math.max(0, f - LOOK); j < f; j++) if (eAll[j] < mn) mn = eAll[j]
    const jump = eAll[f] - mn
    const t = f * 10
    if (jump >= MIN_JUMP_DB && eAll[f] >= eAll[f - 1] && eAll[f] >= eAll[f + 1] && t - lastMs > 120) {
      beats.push(t)
      db.push(jump)
      lastMs = t
    }
  }

  // 2) 三频段 onset 融合，在稀疏区补漏（全频带被稳态低频铺底掩盖时，中/高频起音仍能被拾到）
  const low = filterSignal(filterSignal(s, biquadCoeffs('lp', 180, sr)), biquadCoeffs('hp', 35, sr))
  const jLow = onsetJump(bandEnvelope(low, hop, win, frames), 12)
  const mid = filterSignal(filterSignal(s, biquadCoeffs('bp', 500, sr, 0.8)), biquadCoeffs('lp', 2200, sr))
  const jMid = onsetJump(bandEnvelope(mid, hop, win, frames), 12)
  const high = filterSignal(filterSignal(s, biquadCoeffs('hp', 2200, sr)), biquadCoeffs('lp', 8000, sr))
  const jHigh = onsetJump(bandEnvelope(high, hop, win, frames), 8)
  const score = new Float32Array(frames)
  for (let f = 0; f < frames; f++) score[f] = 0.75 * jLow[f] + 0.55 * jMid[f] + 0.45 * jHigh[f]
  const cands = []
  for (let f = 4; f < frames - 4; f++) {
    const v = score[f]
    if (v < 3.0) continue
    let peak = true
    for (let k = -2; k <= 2 && peak; k++) if (k && score[f + k] > v) peak = false
    if (peak) cands.push({ t: f * 10, s: v })
  }
  cands.sort((a, b) => b.s - a.s)
  const added = []
  for (const c of cands) {
    let prev = -1e9, next = 1e9
    for (const t of beats) { if (t <= c.t) prev = Math.max(prev, t); else next = Math.min(next, t) }
    if (next - prev < 650) continue // 只在既有拍稀疏处补漏，不搅动密集段
    // 距任意既有拍 <130ms 的候选不补（同一击键的多频段残响），补拍彼此也保持 ≥130ms
    if (beats.some((t) => Math.abs(t - c.t) <= 130)) continue
    if (added.some((a) => Math.abs(a.t - c.t) <= 130)) continue
    added.push(c)
  }
  for (const a of added) { beats.push(a.t); db.push(Math.min(12, a.s)) }

  // 成对排序：以前直接 sort(beats) 会把强度数组与拍点错位（补漏点插在中间），
  // 这里用索引一起排，保证 db[i] 永远属于 beats[i]
  const order = beats.map((_, i) => i).sort((a, b) => beats[a] - beats[b] || a - b)
  const B = order.map((i) => beats[i])
  const DB = order.map((i) => db[i])

  // 3) 局部 IOI（前后间隔均值）→ 快慢标记（< 420ms 为快段），再做 3 点中值平滑去掉孤立抖动
  const m = B.length
  const fast = new Array(m).fill(0)
  if (m >= 3) {
    for (let i = 0; i < m; i++) {
      const a = i > 0 ? B[i] - B[i - 1] : 0
      const b = i < m - 1 ? B[i + 1] - B[i] : 0
      const ioi = a && b ? (a + b) / 2 : (a || b || 650)
      fast[i] = ioi < 420 ? 1 : 0
    }
    const sm = fast.slice()
    for (let i = 1; i < m - 1; i++) sm[i] = fast[i - 1] + fast[i] + fast[i + 1] >= 2 ? 1 : 0
    for (let i = 0; i < m; i++) fast[i] = sm[i]
  }
  // 全局节拍周期：相邻 IOI 中位数（夹在 160–1300ms）
  const iois = []
  for (let i = 1; i < m; i++) iois.push(B[i] - B[i - 1])
  iois.sort((a, b) => a - b)
  const beatPeriod = iois.length ? Math.min(Math.max(iois[Math.floor(iois.length / 2)], 160), 1300) : 650

  // 强度按 90% 分位归一（同一首曲子内部可比）：p90≈0 的平稳曲一律 0.5，不伪造强弱
  const sortedDb = [...DB].sort((a, b) => a - b)
  const p90 = sortedDb.length ? sortedDb[Math.min(sortedDb.length - 1, Math.floor(sortedDb.length * 0.9))] : 0
  const strength = DB.map((v) => (p90 > 0.5 ? Math.min(1, +(v / p90).toFixed(2)) : 0.5))
  return { beats: B, fast, beatPeriod, strength }
}

// ====================== 布局几何辅助（布局期防穿模校验） ======================
// 拨片局部坐标轴：u=(cos t, sin t) 沿宽边，v=(-sin t, cos t) 沿高边
function supportAlong(node, ux, uy) {
  const c = Math.cos(node.tilt), s = Math.sin(node.tilt)
  return Math.abs(ux * c + uy * s) * node.geom.cw / 2 + Math.abs(-ux * s + uy * c) * node.geom.ch / 2
}
function projectNode(node, ax, ay) {
  const c = Math.cos(node.tilt), s = Math.sin(node.tilt)
  const e = Math.abs(ax * c + ay * s) * node.geom.cw / 2 + Math.abs(-ax * s + ay * c) * node.geom.ch / 2
  const ctr = ax * node.wx + ay * node.wy
  return [ctr - e, ctr + e]
}
// 两个旋转矩形的分离间距（>0 表示分开后的最小净空，<0 表示重叠）
function obbGap(a, b) {
  const axes = [
    [Math.cos(a.tilt), Math.sin(a.tilt)], [-Math.sin(a.tilt), Math.cos(a.tilt)],
    [Math.cos(b.tilt), Math.sin(b.tilt)], [-Math.sin(b.tilt), Math.cos(b.tilt)],
  ]
  let gap = -Infinity
  for (const [ax, ay] of axes) {
    const [a0, a1] = projectNode(a, ax, ay)
    const [b0, b1] = projectNode(b, ax, ay)
    gap = Math.max(gap, Math.max(b0 - a1, a0 - b1))
  }
  return gap
}
// 点（球心）到旋转矩形的最短距离（在矩形内为 0）
function obbCS(node) {
  if (node._c === undefined) { node._c = Math.cos(node.tilt); node._s = Math.sin(node.tilt); node._br = Math.hypot(node.geom.cw / 2, node.geom.ch / 2) }
  return node
}
function distPointOBB(px, py, node) {
  obbCS(node)
  const dx = px - node.wx, dy = py - node.wy
  const c = node._c, s = node._s
  const lx = dx * c + dy * s
  const ly = -dx * s + dy * c
  const ex = Math.max(Math.abs(lx) - node.geom.cw / 2, 0)
  const ey = Math.max(Math.abs(ly) - node.geom.ch / 2, 0)
  return Math.hypot(ex, ey)
}
// 线段到旋转矩形的最短距离（穿过/落入为 0）
function distSegOBB(ax, ay, bx, by, node) {
  obbCS(node)
  const c = node._c, s = node._s
  const toL = (x, y) => { const dx = x - node.wx, dy = y - node.wy; return [dx * c + dy * s, -dx * s + dy * c] }
  const [x1, y1] = toL(ax, ay)
  const [x2, y2] = toL(bx, by)
  const hx = node.geom.cw / 2, hy = node.geom.ch / 2
  // Liang–Barsky 判断线段是否穿入矩形
  let t0 = 0, t1 = 1
  const dx = x2 - x1, dy = y2 - y1
  const clip = (p, q) => {
    if (Math.abs(p) < 1e-9) return q >= 0
    const r = q / p
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r } else { if (r < t0) return false; if (r < t1) t1 = r }
    return true
  }
  const hit = clip(-dx, x1 + hx) && clip(dx, hx - x1) && clip(-dy, y1 + hy) && clip(dy, hy - y1) && t0 <= t1
  if (hit) return 0
  // 不相交：最近距离必在「端点到矩形」或「矩形四角到线段」上
  const dPtBox = (px, py) => Math.hypot(Math.max(Math.abs(px) - hx, 0), Math.max(Math.abs(py) - hy, 0))
  const dPtSeg = (px, py) => {
    const vx = x2 - x1, vy = y2 - y1
    const L2 = vx * vx + vy * vy || 1
    const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / L2))
    return Math.hypot(px - (x1 + vx * t), py - (y1 + vy * t))
  }
  let best = Math.min(dPtBox(x1, y1), dPtBox(x2, y2))
  for (const [cx, cy] of [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]]) best = Math.min(best, dPtSeg(cx, cy))
  return best
}

/**
 * 飞行弧线到旋转矩形的最短距离：球从 A 弹到 B 的真实弹道不是弦线，而是向上拱起的抛物线，
 * 拱高 h = g·T²/8（T 为该段飞行时长）。慢段 T≈0.8s、g≈544 时拱高可达 43px，
 * 只看弦线会漏掉「弧顶撞到上方拨片」的穿模，所以必须沿弧线采样校验。
 */
function arcClear(A, B, h, node, samples = 28, stopAt = -Infinity) {
  let best = Infinity
  for (let i = 0; i <= samples; i++) {
    const u = i / samples
    const x = A.x + (B.x - A.x) * u
    const y = A.y + (B.y - A.y) * u - 4 * h * u * (1 - u)
    const d = distPointOBB(x, y, node)
    if (d < best) { best = d; if (best < stopAt) return best }
  }
  return best
}

/**
 * 第十一轮：所有钢琴拨片统一成同样大小的长方形（66×28，长边拉长、仍然窄于球径 99px），
 * 长边＝正面，背面长边正中粘黑色钢筋插入墙面；球固定撞在「正面长边正中」（沿长边法线外推一个球半径）。
 * P1-2：拨片几何随球径比例缩放——cw = 66 × R / R₀，ch = 28 × cw / 66（R₀ 为样板档球 160 的半径 49.6）。
 * 比例恒定 ⇒ 球径始终 ≈ 1.5 × 片长（片长恒小于球径），「球包住长边两角、撞点恒在正中」的前提对 80–260 全档成立。
 */
export const CARD_CW = 66
export const CARD_CH = 28
export const CARD_REF_R = 49.6 // 样板档 ballSize=160 时的弹珠半径 ((160/2)*0.62)
export function cardGeomFor(R) {
  const cw = Math.max(16, Math.round((CARD_CW * R) / CARD_REF_R))
  const ch = Math.max(8, Math.round((cw * CARD_CH) / CARD_CW))
  return { isLand: true, scale: +(R / CARD_REF_R).toFixed(4), cw, ch }
}
function makeGeom(R) {
  return cardGeomFor(R)
}

/**
 * 球在拨片上的接触球心：正面长边（局部上长边）中点沿法线外推一个球半径。
 * 片窄于球，球心落在长边正中、球体从两侧包过去，接触点永远在长边正中且不会压进片角。
 */
function topBall(nd, R, pad = 1) {
  const g = nd.geom
  const c = Math.cos(nd.tilt), s = Math.sin(nd.tilt)
  const d = g.ch / 2 + R + pad
  return { x: nd.wx + s * d, y: nd.wy - c * d }
}

/**
 * 新候选拨片能否放下（防穿模硬约束）。球在每片拨片的最高棱（上角）接触、垂直上方一个球半径；
 * 弹道在两点间是向上弹起的小抛物线（弧线全程高于弦线），因此校验：
 * 1) 与所有已放拨片至少留 10px 净空；
 * 2) 两端接触球心不与任何其它拨片重叠；
 * 3) 落点不能比起点低超过 maxDy（否则抛物线初速向下，会从出发角切进本片）；
 * 4) 起点 → 落点 的弦线不穿过任何拨片（含首尾两片），也不挡上一段飞行线。
 */
export function validPlacement(node, prev, prevPrev, accepted, R, maxDy, dbg, gEff = 544) {
  const bad = (why) => { dbg && dbg.push(why); return false }
  obbCS(node)
  for (let i = 0; i < accepted.length; i++) {
    const j = obbCS(accepted[i])
    // 圆包盒快筛：两片外接圆都不相交（留 10px）时不可能 gap<10
    if (Math.hypot(node.wx - j.wx, node.wy - j.wy) - node._br - j._br >= 10) continue
    const gp = obbGap(node, j); if (gp < 10) return bad('gap' + i + '=' + gp.toFixed(1))
  }
  // 与物理弹射的起止接触点完全对齐：起点 = 物理停靠面 (pad 0.5)，落点 = 弹射目标 (pad -2，嵌入 2px 保证触发接触)
  const B = topBall(node, R, -2)
  node._contact = B
  if (!prev) return true
  const A = topBall(prev, R, 0.5)
  if (Math.hypot(B.x - A.x, B.y - A.y) < R * 1.5) return bad('short')
  // 3) 落点落差限制：慢段基本是轻弹小弧；快段（拍子很短）允许更陡的弹落，但也不超过上限
  if (B.y - A.y > maxDy + 3) return bad('dy=' + (B.y - A.y).toFixed(1) + '>' + maxDy.toFixed(1))
  if (distPointOBB(A.x, A.y, node) < R + 6) return bad('Anode')
  if (distPointOBB(B.x, B.y, prev) < R + 6) return bad('Bprev')
  // 真实弹道（向上拱起的抛物线）全程不能擦到任何其它拨片：拱高按飞行时长算（长停顿最多按 0.9s 算）
  const Tseg = Math.min(0.9, Math.max(0.05, (node.tMs - prev.tMs) / 1000))
  const hSeg = (gEff * Tseg * Tseg) / 8
  // 包围盒快筛：A→B 的弦与上拱弹道都落在该盒内，盒外留 R+16 余量的卡片一律跳过（结论与逐片校验完全一致）
  const mxA = Math.min(A.x, B.x), mxB = Math.max(A.x, B.x), myA = Math.min(A.y, B.y) - hSeg, myB = Math.max(A.y, B.y)
  const safe = R + 16
  for (let i = 0; i < accepted.length; i++) {
    const j = obbCS(accepted[i])
    if (j === prev) continue
    const r = j._br + safe
    if (j.wx + r < mxA || j.wx - r > mxB || j.wy + r < myA || j.wy - r > myB) continue
    if (distPointOBB(A.x, A.y, j) < R + 6) return bad('Aj' + i)
    if (distPointOBB(B.x, B.y, j) < R + 6) return bad('Bj' + i)
    const dseg = distSegOBB(A.x, A.y, B.x, B.y, j)
    if (dseg < R + 5) return bad('seg' + i + '=' + dseg.toFixed(1))
    // 头尾两片也按真实弹道校验：长阶梯的落差大、弦线很陡，但球是起跳向上的小弧，
    // 只要弧线全程离出发片 / 落点片 ≥ R-1.5 就不会压进卡角（弦线校验会误杀合法的阶梯步）
    const da = arcClear(A, B, hSeg, j, 28, R + 5)
    if (da < R + 5) return bad('arc' + i + '=' + da.toFixed(1))
  }
  const daPrev = arcClear(A, B, hSeg, prev, 28, R + 0.4)
  if (daPrev < R + 0.4) return bad('arcprev=' + daPrev.toFixed(1))
  const daNode = arcClear(A, B, hSeg, node, 28, R - 2.6)
  if (daNode < R - 2.6) return bad('arcnode=' + daNode.toFixed(1))
  // 本片也不能挡在上一段真实弹道（prevPrev 落点 → prev 落点）上
  if (prevPrev) {
    const A0 = topBall(prevPrev, R)
    const T0 = Math.min(0.9, Math.max(0.05, (prev.tMs - prevPrev.tMs) / 1000))
    const h0 = (gEff * T0 * T0) / 8
    if (distSegOBB(A0.x, A0.y, A.x, A.y, node) < R + 8) return bad('segup')
    const du = arcClear(A0, A, h0, node, 28, R + 8)
    if (du < R + 8) return bad('arcup=' + du.toFixed(1))
  }
  return true
}

/**
 * 由歌词 + 节拍表生成「一字一片」的弹珠路径节点（拨片全部固定、角度和排布样式多变）。
 * 每字一片、片片必被撞到；慢段按句轮换四种排布（横排阵 / 斜向阶梯 / 自由散落 / 碗形弧线），
 * 快段排成高速之字弹射线；球在每片最高棱上轻弹，弧线始终向上、绝不穿片。
 * @param {Array<{startMs:number,text:string}>} lines
 * @param {number} totalMs 曲目总时长
 * @param {{beats?:number[], fast?:number[], beatPeriod?:number}} [rhythm] analyzeRhythm 的结果（缺省时按歌词均分）
 * @param {{ballRadius?:number, gravity?:number}} [opts] ballRadius 用于防穿模间距校验，gravity 参与算低重力弹道
 */
const numBudget = (v, d) => (typeof v === 'number' && v > 0 ? v : d)

/**
 * 逐字时刻规划（从 computeRunNodes 抽出，布局与输入校验共用同一套口径）：
 * 每句把字吸附到曲目节拍（慢段一字一拍、快段一字一拍连击），再全局单调（任意两片至少 150ms）并按首字时刻排序。
 * @returns {Array<{li:number, cs:Array<{t:number,ch:string,li:number,k:number}>, fast:boolean}>}
 */
export function planRunTiming(lines, totalMs = 30000, rhythm = null) {
  const rawBeats = Array.isArray(rhythm?.beats) ? rhythm.beats : []
  // 快段节拍合并：密集击键（<380ms 一拍）两两合并成 ~0.45–0.5s 一拍，慢段节拍原样保留
  const beats = []
  const fastFlags = []
  for (let i = 0; i < rawBeats.length; i++) {
    const isFast = !!rhythm?.fast?.[i]
    const prevT = beats.length ? beats[beats.length - 1] : -1e9
    if (isFast && rawBeats[i] - prevT < 380) continue
    beats.push(rawBeats[i]); fastFlags.push(isFast)
  }
  const sorted = (lines || []).map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') })).sort((a, b) => a.startMs - b.startMs)
  const lineGroups = []
  sorted.forEach((l, li) => {
    const chars = Array.from(l.text.replace(/\s/g, ''))
    if (!chars.length) return
    const start = l.startMs
    const nextStart = li < sorted.length - 1 ? sorted[li + 1].startMs : totalMs
    let span = Math.max(nextStart - start, 400)
    span = Math.min(span, Math.max(800, chars.length * 1400))
    const inBeats = []
    for (let b = 0; b < beats.length; b++) {
      if (beats[b] >= start - 80 && beats[b] < start + span - 15) inBeats.push({ t: beats[b], fast: fastFlags[b] })
    }
    let p = 0.8
    let fastLocal = false
    if (inBeats.length >= 2) {
      const arr = []
      for (let k = 1; k < inBeats.length; k++) arr.push(inBeats[k].t - inBeats[k - 1].t)
      arr.sort((a, b) => a - b)
      p = arr[Math.floor(arr.length / 2)] / 1000
      const fastCnt = inBeats.reduce((a, b) => a + (b.fast ? 1 : 0), 0)
      fastLocal = p < 0.45 || fastCnt > inBeats.length * 0.5
    } else if (beats.length >= 2) {
      p = (rhythm?.beatPeriod || 650) / 1000
      fastLocal = p < 0.45
    }
    p = Math.min(Math.max(p, 0.16), 1.3)
    // 合并后快段一拍 ≈0.45–0.5s（不再用 0.2s 的连击间隔）
    let spacing = fastLocal ? Math.max(p, 0.4) : p
    const even = (span - 60) / 1000 / Math.max(chars.length - 1, 1)
    spacing = Math.min(spacing, Math.max(even, 0.16))
    spacing = Math.max(spacing, 0.16)
    if (!fastLocal && span / 1000 - spacing * chars.length > 2.4) spacing = even
    const times = []
    for (let k = 0; k < chars.length; k++) {
      let t = start + k * spacing * 1000
      if (beats.length) {
        let bestT = 0, bd = 1e9
        for (let b = 0; b < beats.length; b++) { const d = Math.abs(beats[b] - t); if (d < bd) { bd = d; bestT = beats[b] } }
        if (bd <= Math.min(spacing * 1000 * 0.34, 160)) t = bestT
      }
      t = Math.max(start, Math.min(t, start + span - 40))
      if (k > 0) t = Math.max(t, times[k - 1] + 160)
      times.push(Math.round(t))
    }
    const cs = chars.map((ch, k) => ({ t: times[k], ch, li, k }))
    const dts = []
    for (let k = 1; k < cs.length; k++) dts.push(cs[k].t - cs[k - 1].t)
    dts.sort((a, b) => a - b)
    const medDt = dts.length ? dts[Math.floor(dts.length / 2)] / 1000 : 0.8
    const fast = fastLocal || medDt < 0.46
    lineGroups.push({ li, cs, fast })
  })
  // 全局单调：任意两片之间至少 150ms，避免重叠
  const allRaw = []
  lineGroups.forEach((g) => g.cs.forEach((c) => allRaw.push(c)))
  allRaw.sort((a, b) => a.t - b.t || a.li - b.li || a.k - b.k)
  for (let i = 1; i < allRaw.length; i++) if (allRaw[i].t < allRaw[i - 1].t + 150) allRaw[i].t = allRaw[i - 1].t + 150
  lineGroups.sort((a, b) => a.cs[0].t - b.cs[0].t)
  return lineGroups
}

function computeRunNodes(lines, totalMs, rhythm, opts) {
  const R = Math.min(Math.max(opts.ballRadius || 50, 18), 120)
  // P1-2：真扩重力——gEff = gravity × 0.8（300→240，1400→1120），不再夹在 430–720
  const gEff = (opts.gravity || 680) * 0.8
  const lineGroups = planRunTiming(lines, totalMs, rhythm)

  // 每个字与上一个字的间隔（秒）→ 该段「向上弹起」允许的接触点向下落差上限
  {
    let prevT = null
    for (const g of lineGroups) for (const c of g.cs) {
      c.dtPrev = prevT == null ? 0.8 : Math.min(3, Math.max(0.12, (c.t - prevT) / 1000))
      prevT = c.t
    }
  }
  const maxDyOf = (c) => { const dt = Math.min(c.dtPrev, 0.9); return Math.max(0.5, 0.40 * gEff * dt * dt) }
  // 弹射起点必须在源拨片表面「先向上离开」：若落点落差 ≥ 0.5·g·T²，初速向下、球会直接穿过脚下这片
  // （T = min(间隔, 0.9s) 与 marblePhysics._kickRun 的 HOP_T 一致）。据此给最终落差再卡一道顶。
  const dropCapOf = (c) => {
    const dt = Math.min(c.dtPrev, 0.9)
    const x = gEff * dt * dt
    return Math.max(0.5, Math.min(0.44 * x - 4, 0.48 * x - 3))
  }
  const rScale = 1 + Math.max(0, R - 50) / 180
  const capOf = (c) => Math.min(185, maxDyOf(c) * 0.94 * rScale)

  // ---------- 2) 逐句选排布样式并摆放拨片（固定角度，防穿模） ----------
  // 整首歌的路径是一条连续的「四锚点弹珠回路」：左外(150) → 右外(950) → 左内(290) → 右内(790) → 回到左外…
  // 每片卡片都是六步不重复的独立槽位（同列下一次出现已在 4 步之后、低了约 550px，绝不会叠片）；
  // 每一步都是「大跨度斜跳」，斜跳线段只会越过 2~4 步之前的卡片（比落点高 300px 以上），不会碰到任何拨片。
  // 卡片的高角永远朝向来向：球落到来向的高角、顺着下斜的卡面滑出（或在角上折返），永远在拨片外侧。
  // 逐句只换样式（卡片形状 / 倾角 / 节奏），路径本身无缝衔接——所以句与句之间也不会穿片。
  //   stairR  弧形/直梯（右下）：整句往右下方下坡，坡度沿走向渐变（先缓后陡或先陡后缓，bend≈0 就是直梯）
  //   row     波浪横排：横向一路弹过去，落深随波浪起伏（碗形/拱形弧线或接近平直）
  //   scatter 两侧折返：左右两侧随机落点来回之字弹跳，落差与倾角都放开
  //   stairL  弧形/直梯（左下）
  //   fast    快板之字：一字一拍快速弹落，方向不变、步距/落差/角度逐片抖动
  // 第十二轮「乱中有序」：每句的步距（0.68–1.32 倍随机权重铺满行程）、落差（曲线/波浪/抖动逐片算出，
  // 不再量化到固定档位）、倾角（逐片 0.34–1.26 倍并少量反向）都不同，像人工一片片插到墙上；
  // 但每句的大方向（往哪侧下坡）不变、全部经 validPlacement 校验，节奏时刻与零穿模不受影响。
  let slowSeq = 0
  const patterns = ['stairR', 'row', 'scatter', 'stairL']
  const patternQueue = (base) => {
    if (base === 'fast') return ['fast']
    const rot = Math.max(0, patterns.indexOf(base))
    const q = []
    for (let k = 0; k < patterns.length; k++) q.push(patterns[(rot + k) % patterns.length])
    return q
  }
  const plan = lineGroups.map((g) => {
    if (g.fast) return 'fast'
    const n = g.cs.length
    let p = patterns[slowSeq++ % patterns.length]
    if ((p === 'stairR' || p === 'stairL') && n > 8) p = 'scatter'
    if (p === 'row' && n > 9) p = 'scatter'
    return p
  })

  const nodes = []
  let prev = null
  let prevPrev = null
  let dbgSink = []
  // 确定性算力预算（按 validPlacement 调用次数计，不依赖墙钟；同输入恒同结果）：
  // 第一轮用「小单句预算」快速试排（常见档位几毫秒出结果）；若第一轮因算力不足而未排完，
  // 再用「大单句预算」补跑一轮，给边缘可行档位一次机会；两轮都失败才进入逐片兜底并交容量守卫拦截。
  const pass1Budget = numBudget(opts.workBudget, 60000)
  const pass2Extra = numBudget(opts.retryBudget, 60000)
  const tinyTry = numBudget(opts.tryBudget, 1500)
  const bigTry = numBudget(opts.retryTryBudget, 18000)
  const fallbackBudget = numBudget(opts.fallbackBudget, 40000)
  let work = 0
  let passCapNow = pass1Budget
  let workCap = pass1Budget
  let tryNow = tinyTry
  let aborted = false
  const DX_OFFS = [0, 20, -20, 44, -44, 72, -72, 104, -104, 140, -140, 180, -180, 225, -225, 275, -275, 330, -330, 395, -395, 470, -470, 560, -560, 660, -660, 780, -780]

  const makeNode = (c, base) => ({
    tMs: c.t, text: c.ch,
    wx: Math.round(Math.min(1000, Math.max(80, base.wx)) * 10) / 10,
    wy: Math.round(base.wy * 10) / 10,
    tilt: Math.round(base.tilt * 1000) / 1000,
    weight: 0.7, layer: 'mid', mode: c.mode, line: c.li, charIndex: c.k,
    geom: makeGeom(R), hitAtMs: null, _contact: null,
  })

  /**
   * 放一片：以样式给出的理想落点（ideal.x / 理想落差 ideal.dy / 理想倾角 ideal.tilt）为中心，
   * 按「落差 → 倾角 → 横向偏差」由近到远枚举，返回第一块通过防穿模校验（validPlacement）的位置。
   * 第十二轮：落差不再量化到固定档位——先试理想落差本身（由曲线/波浪/抖动逐片算出），
   * 再按比例回退；倾角同理先试理想倾角。片与片之间的间距、落差、角度因此各不相同。
   * 永不返回未校验的位置：找不到就返回 null，由整句试排回滚换下一种样式。
   */
  const placeChar = (c, ideal, amp, outDir, md, hardStep, tag, jit = 1) => {
    const pv = prev, ppv = prevPrev
    const dyCands = []
    const pushDy = (v) => {
      const vv = Math.max(6, Math.min(md, v))
      if (!dyCands.some((x) => Math.abs(x - vv) < 0.75)) dyCands.push(vv)
    }
    pushDy(ideal.dy)
    for (const f of [0.92, 0.8, 0.66, 0.52, 0.38, 0.26, 0.16, 0.08, 1.0]) pushDy(ideal.dy * f)
    const tilts = [ideal.tilt, ideal.tilt * 0.62, 0, -outDir * amp * 0.55]
    let firstWhy = ''
    for (const dy of dyCands) {
      for (const tl of tilts) {
        for (const dxo of DX_OFFS) {
          // 超过样式允许的横向偏差就不再往外找（DX_OFFS 按 |dxo| 递增），换下一个落差/倾角
          if (hardStep && Math.abs(dxo) > hardStep) break
          const wx = ideal.x + dxo
          if (wx < 80 || wx > 1000) continue
          // 手工插片感：每片再带 ±6px / ±8px 的确定性微抖动
          const jx = (prand(c.li * 37 + c.k * 17 + 5) - 0.5) * 12 * jit
          const jy = (prand(c.li * 41 + c.k * 19 + 3) - 0.5) * 16 * jit
          if (++work > workCap) { aborted = true; return null }
          const node = makeNode(c, { wx: wx + jx, wy: pv.wy + Math.min(dy + jy, dropCapOf(c)), tilt: tl })
          const dbg = []
          if (validPlacement(node, pv, ppv, nodes, R, md, dbg, gEff)) {
            if (dxo !== 0) dbgSink.push({ text: c.ch, li: c.li, k: c.k, fallback: true, why: tag + ' dx=' + dxo + ' dy=' + dy.toFixed(0) + ' tilt=' + tl.toFixed(2) + ' | ' + firstWhy })
            node._out = Math.sign(tl) || outDir
            return node
          }
          if (!firstWhy) firstWhy = dbg.join(';')
        }
      }
    }
    if (hardStep) dbgSink.push({ text: c.ch, li: c.li, k: c.k, hard: true, why: tag + ' hard=' + hardStep.toFixed(0) + ' | ' + (firstWhy || 'none') })
    else dbgSink.push({ text: c.ch, li: c.li, k: c.k, fail: true, why: tag + ' ' + (firstWhy || 'none') })
    return null
  }

  const placeLine = (pat, cs, group) => {
    const n = cs.length
    const startPrev = prev
    const li = cs[0]?.li ?? group.li ?? 0
    const rA = prand(li * 53 + 7), rB = prand(li * 59 + 3), rC = prand(li * 61 + 5)
    const row = pat === 'row'
    // 本句横向终点也随机浮动，不再每句都顶到同一侧边
    const xEndFor = (dir) => (dir > 0 ? (row ? 862 + 18 * rB : 802 + 20 * rB) : (row ? 218 - 18 * rB : 198 - 20 * rB))
    // 句首“探步”：优先顺着上一片的出射方向探到外侧墙角附近（离上一句尾片 148–170px），下一句再从这一侧横跨回对侧；
    // 若顺着出射方向那一侧场地不够宽，或整句排不下，再换另一侧探步 / 沿墙换起点重排（P1-2 自适应兜底）。
    const probeOpts = []
    if (startPrev) {
      const probeLen = 148 + 22 * rA
      const cand = (sg) => { const fx = Math.min(978, Math.max(104, startPrev.wx + sg * probeLen)); const td = fx > 540 ? -1 : 1; return { sg, fx, td, room: (xEndFor(td) - fx) * td } }
      const a1 = cand(startPrev._out || 1), a2 = cand(-(startPrev._out || 1))
      const pick = a1.room >= 360 ? a1 : (a2.room > a1.room ? a2 : a1)
      probeOpts.push(pick)
      const other = pick === a1 ? a2 : a1
      if (other.fx !== pick.fx) probeOpts.push(other)
    } else {
      probeOpts.push({ sg: 1, fx: pat === 'stairL' || pat === 'row' ? 945 : 88, td: pat === 'stairL' ? -1 : 1 })
    }
    // 放宽档（第二轮）：沿墙扫描其它起点 + 压缩微抖动 / 倾角 / 步距硬限，再排一次整句
    const relaxOpts = []
    if (startPrev) {
      for (const fx of [978, 900, 820, 740, 660, 580, 500, 420, 340, 260, 180, 104]) {
        const td = fx > 540 ? -1 : 1
        relaxOpts.push({ sg: fx >= startPrev.wx ? 1 : -1, fx, td })
      }
    }

    const attempt = (opt, relax) => {
      const { sg: outSign, fx: farX, td: travelDir } = opt
      const mark0 = nodes.length, sp0 = prev, spp0 = prevPrev
      const xEnd = xEndFor(travelDir)
      // 横向步距不等距：每级 0.78–1.22 倍随机权重，总和铺满本句横向行程（乱中有序：方向不变、落点不齐）
      const room = Math.max(120, (xEnd - farX) * travelDir)
      const baseStep = room / Math.max(n - 1, 1)
      const rawW = []
      let wSum = 0
      for (let k = 1; k < n; k++) { const w = 0.78 + 0.44 * prand(li * 71 + k * 29 + 13); rawW.push(w); wSum += w }
      // 每级横向步距 = 计划步距 × 随机权重；落点时逐级从「实际上一片位置」累加（偏移不会被后一片放大）
      const stepK = [0]
      for (let k = 1; k < n; k++) stepK.push((room * rawW[k - 1]) / (wSum || 1))
      // 坡度 shaping：二次弯曲 bend（正 = 先缓后陡、负 = 先陡后缓、≈0 = 直梯）
      const bend = (rB - 0.5) * 1.3
      // 横排波浪：相位/波长每句不同 → 弧线横排（碗形/拱形/S 形）或近乎平直的横排
      const wavePhase = rC * Math.PI * 2
      const waveLen = 0.62 + 0.5 * rA

      /** 放第 k 个字（k=0 为句首探步片，可用 sx 指定探步位置）；成功则压入 nodes 并推进 prev/prevPrev。 */
      const stepOne = (k, sx) => {
        const c = cs[k]
        const md = maxDyOf(c)
        const r3 = prand(c.li * 31 + c.k * 13 + 4)
        const r2 = prand(c.li * 23 + c.k * 11 + 2)
        const r5 = prand(c.li * 43 + c.k * 7 + 9)
        const pv = prev
        if (!pv) {
          const node = makeNode(c, { wx: sx != null ? sx : farX, wy: 300, tilt: travelDir * (0.08 + 0.18 * r3) })
          node._out = Math.sign(node.tilt) || travelDir
          nodes.push(node); prevPrev = null; prev = node
          return node
        }
        let idealX = k === 0 ? (sx != null ? sx : farX) : pv.wx + travelDir * stepK[k], dyIdeal, outDir = travelDir, amp, tag = pat
        // 句首片（探步片）同样限横向偏差：落点只能在探步位置附近，偏太远就换探步位置 / 回滚换样式（不再顺着乱漂）
        let hard = 0.4 * baseStep + 22
        if (pat === 'stairR' || pat === 'stairL') {
          // 弧形/直梯下坡：坡度沿走向线性渐变（bend≈0 时就是直梯），叠加逐级抖动
          amp = 0.22 + 0.12 * rC
          const dyBase = Math.min(100, Math.max(56, 0.60 * md))
          if (k === 0) dyIdeal = 0.8 * md
          else {
            const u = (k - 1) / Math.max(n - 2, 1)
            const slope = Math.max(0.32, 1 + bend * (2 * u - 1))
            dyIdeal = Math.max(22, dyBase * slope * (0.84 + 0.32 * r5))
            hard = 0.34 * baseStep + 16
          }
        } else if (pat === 'row') {
          // 波浪横排：沿横向一边走一边起伏，每一级落深都不一样
          amp = 0.18 + 0.1 * rC
          const dyBase = 30 + 20 * rB
          if (k === 0) dyIdeal = 0.8 * md
          else {
            const u = (k - 1) / Math.max(n - 2, 1)
            const wv = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * waveLen + wavePhase)
            dyIdeal = Math.max(16, dyBase * (0.32 + 1.4 * wv) * (0.84 + 0.32 * r5))
            hard = 0.34 * baseStep + 16
          }
        } else if (pat === 'fast') {
          // 快板之字：方向不变、步距/落差/角度逐片抖动
          amp = 0.24 + 0.12 * rC
          dyIdeal = k === 0 ? 0.8 * md : 0.86 * md * (0.8 + 0.3 * r5)
          if (k >= 1) hard = 0.4 * baseStep + 14
        } else {
          // scatter（含 free）：之后左右两侧边缘来回折返，落点/落差/角度都不固定
          amp = 0.26 + 0.14 * rC
          if (k >= 1) idealX = pv.wx > 540 ? 120 + 170 * r5 : 790 + 170 * r5
          const inDir = Math.sign(idealX - pv.wx) || 1
          outDir = (k === 0 ? travelDir : -inDir)
          dyIdeal = k === 0 ? 0.8 * md : 0.84 * md * (0.6 + 0.36 * r5)
          if (k >= 1) hard = 0
        }
        // 探步后的第一级（k=1）统一「深落一级」：把球带离上一句的尾片，再按各自的曲线/波浪走
        if (k === 1) dyIdeal = Math.min(md, 0.66 * md * (0.9 + 0.2 * r5))
        if (pat === 'free') { hard = 0; tag = 'free' }
        if (relax) {
          // 放宽档：句首多落一点离上句尾片更远、横向更敢偏、微抖动减半
          if (k === 0) dyIdeal = md
          hard = hard === 0 ? 0 : hard * 0.8 + 6
        }
        // 每片倾角都不一样：沿出射方向、幅值逐片 0.36–1.24 倍（句首片 0.5–0.95 倍）
        const tiltIdeal = outDir * amp * (k === 0 ? 0.5 + 0.45 * r2 : 0.36 + 0.88 * r2)
        const node = placeChar(c, { x: idealX, dy: dyIdeal, tilt: tiltIdeal }, amp, outDir, md, hard, tag, relax ? 0.35 : 1)
        if (!node) return null
        nodes.push(node)
        prevPrev = prev
        prev = node
        return node
      }

      const rollback = () => { nodes.length = mark0; prev = sp0; prevPrev = spp0 }
      if (aborted) { rollback(); return false }
      if (!startPrev) {
        for (let k = 0; k < n; k++) if (!stepOne(k)) { rollback(); return false }
        return true
      }
      // 句首片做两步前瞻：从外侧墙角向内依次试探步位置，确认下一级也放得下才接受整句
      let okStart = false
      const sxStep = relax ? 36 : 24
      const sxTries = relax ? 8 : 4
      for (let j = 0; j < sxTries && !okStart; j++) {
        const sx = Math.min(985, Math.max(92, farX - outSign * sxStep * j))
        if ((sx > 540 ? -1 : 1) !== travelDir) break
        const mark = nodes.length, sp = prev, spp = prevPrev, sinkLen = dbgSink.length
        if (stepOne(0, sx)) {
          if (n === 1) { okStart = true; break }
          if (stepOne(1)) { okStart = true; break }
        }
        nodes.length = mark; prev = sp; prevPrev = spp; dbgSink.length = sinkLen
        if (aborted) { rollback(); return false }
      }
      if (!okStart) { rollback(); return false }
      for (let k = 2; k < n; k++) if (!stepOne(k)) { rollback(); return false }
      return true
    }

    // 第一轮：理想档（首选探步 → 另一侧探步）；第二轮：放宽档（沿墙换起点 + 压缩抖动）
    for (const opt of probeOpts) { if (attempt(opt, false)) return true; if (aborted) return false }
    for (const opt of relaxOpts) { if (attempt(opt, true)) return true; if (aborted) return false }
    return false
  }

  // 逐句排布：DFS 回溯——某句排不下时先换本句样式，仍不行就回退上一句换样式（上一句尾片位置会卡死下一句起笔）。
  // 出餐顺序仍是「每句一轮样式队列（理想→放宽）+ 整句 free → 逐片兜底」，只是允许跨句回退；预算封顶防止长歌词爆炸。
  let dfsBudget = numBudget(opts.dfsBudget, 120)
  let outOfBudget = false
  const tryLine = (gi, pat) => {
    const group = lineGroups[gi], cs = group.cs
    const mark = nodes.length, sp = prev, spp = prevPrev
    dbgSink = []
    aborted = false
    workCap = Math.min(passCapNow, work + tryNow)
    const ok = placeLine(pat, cs, group) && !aborted && nodes.length === mark + cs.length
    workCap = passCapNow
    if (work >= passCapNow) outOfBudget = true
    const hardBad = (pat === 'stairR' || pat === 'stairL' || pat === 'row') && dbgSink.some((d) => d.hard)
    if (ok && !hardBad) {
      if (opts.debug) opts.debug.push(...dbgSink)
      for (let q = mark; q < nodes.length; q++) nodes[q]._style = pat
      return true
    }
    if (opts.trialLog) {
      opts.trialLog.push({ li: gi, text: '', pat, fail: true, why: 'TRIAL ' + pat + ' => ' + nodes.slice(mark).map((n) => n.text + '(' + n.wx.toFixed(0) + ',' + n.wy.toFixed(0) + ',' + n.tilt.toFixed(2) + ')').join(' ') + ' || last: ' + dbgSink.filter((d) => d.fail || d.hard).map((d) => d.text + ' ' + d.why).join(' / ') })
      opts.trialLog.push(...dbgSink.map((d) => ({ ...d, pat, li: gi })))
    }
    nodes.length = mark; prev = sp; prevPrev = spp
    return false
  }
  const dfs = (gi) => {
    if (gi >= lineGroups.length) return true
    if (dfsBudget-- <= 0 || work >= passCapNow) { if (work >= passCapNow) outOfBudget = true; return false }
    const group = lineGroups[gi], cs = group.cs
    for (const pat of patternQueue(plan[gi])) {
      const mark0 = nodes.length, sp0 = prev, spp0 = prevPrev
      if (tryLine(gi, pat)) {
        if (dfs(gi + 1)) return true
        nodes.length = mark0; prev = sp0; prevPrev = spp0
      }
    }
    // 样式全不行：整句 free 兜底（仍失败则回退上一句换样式）
    const mark0 = nodes.length, sp0 = prev, spp0 = prevPrev
    dbgSink = []
    aborted = false
    workCap = Math.min(passCapNow, work + tryNow)
    const okFree = placeLine('free', cs, group) && !aborted && nodes.length === mark0 + cs.length
    workCap = passCapNow
    if (work >= passCapNow) outOfBudget = true
    if (opts.debug) opts.debug.push(...dbgSink)
    if (okFree) {
      for (let q = mark0; q < nodes.length; q++) nodes[q]._style = 'free'
      if (dfs(gi + 1)) return true
    }
    nodes.length = mark0; prev = sp0; prevPrev = spp0
    return false
  }
  let solved = dfs(0)
  if (!solved && outOfBudget) {
    // 第二轮：第一轮是被算力上限截断（未必排不下），放宽单句预算重试
    passCapNow = work + pass2Extra
    workCap = passCapNow
    tryNow = bigTry
    outOfBudget = false
    aborted = false
    dfsBudget = numBudget(opts.dfsBudget, 120)
    nodes.length = 0; prev = null; prevPrev = null
    solved = dfs(0)
  }
  if (!solved) {
    // 全量兜底：DFS 确实排不下，回到逐句 free → 逐片整屏搜索，尽量多放并交给容量守卫拦截
    workCap = work + fallbackBudget
    aborted = false
    nodes.length = 0; prev = null; prevPrev = null
    lineGroups.forEach((group) => {
      const cs = group.cs
      const mark = nodes.length, sp = prev, spp = prevPrev
      dbgSink = []
      const ok = placeLine('free', cs, group)
      if (opts.debug) opts.debug.push(...dbgSink)
      if (ok) for (let q = mark; q < nodes.length; q++) nodes[q]._style = 'free'
      else {
        nodes.length = mark
        prev = sp; prevPrev = spp
        let guard = 0
        while (nodes.length < mark + cs.length && guard < cs.length && !aborted) {
          const c = cs[guard]
          dbgSink = []
          const pv = prev
          const md = maxDyOf(c)
          const node = pv ? placeChar(c, { x: pv.wx > 540 ? 150 : 950, dy: 0.9 * md }, 0.3, -1, md, 0, 'free') : null
          if (opts.debug) opts.debug.push(...dbgSink)
          if (!node) break
          node._out = -1; node._style = 'free'
          nodes.push(node); prevPrev = prev; prev = node
          guard++
        }
      }
    })
  }
  // P1-7：拨片布局完成后，在部分飞行段中插入固定「金属轨道支架」（不改拨片位置/样式，不参与容量计数）
  attachRunRails(nodes, R, gEff)
  return nodes
}

/** 金属轨道支架（霜玻风铃 P1-7）：几何随球径等比例缩放，尺寸约为 96×13（样板档）。 */
export const RAIL_GEOM = { REF_R: 49.6, CW: 50, CH: 9, MIN_GAP_MS: 560, MAX_GAP_MS: 915, MIN_CLEAR: 4 }
export function railGeomFor(R) {
  const k = Math.max(0.4, R / RAIL_GEOM.REF_R)
  return { cw: Math.max(24, Math.round(RAIL_GEOM.CW * k)), ch: Math.max(6, Math.round(RAIL_GEOM.CH * k)) }
}

/**
 * 在相邻两片拨片之间尝试放一块静态金属轨道支架（蓝白斜纹弧形金属条，固定墙上、不受击退/不回弹）：
 * 球从上一片弹到轨道正面（接触后立即折向下一片）——轨道法线取「入射单位方向 − 出射单位方向」的角平分线，
 * 所以物理折返方向与真实反射一致；轨道自身与拨片/其它轨道 ≥10px，且两段弧线全程不穿孔。
 * 只在「立即弹射、无需等待」的飞行段（560–915ms）里稀疏插入，保证不影响既有节拍与等待逻辑。
 */
function attachRunRails(nodes, R, gEff) {
  if (!nodes || nodes.length < 3) return
  const rg = railGeomFor(R)
  const rails = []
  for (let i = 1; i < nodes.length; i++) {
    const prev = nodes[i - 1], node = nodes[i]
    const gapMs = node.tMs - prev.tMs
    if (!(gapMs >= RAIL_GEOM.MIN_GAP_MS)) continue
    // 稀疏：相邻轨道至少隔 4 段，避免扎堆
    if (rails.some((r) => i - r.nodeIndex < 4)) continue
    const rail = tryPlaceRail(prev, node, i, nodes, rails, R, gEff, rg)
    if (rail) { node.rail = rail; rails.push(rail) }
  }
}

function tryPlaceRail(prev, node, nodeIndex, nodes, rails, R, gEff, rg) {
  const gapMs = node.tMs - prev.tMs
  const A0 = topBall(prev, R, 0.5)
  const Bt = topBall(node, R, -2)
  // 长停顿段（>922ms）：球先在上一片等，到点前 0.9s 才起跳；轨道段把这段 0.9s 航程拆成两段弧线
  const waitSeg = gapMs > 922
  const Ttot = waitSeg ? 0.9 : gapMs / 1000
  const departT = waitSeg ? node.tMs - 900 : prev.tMs
  const dx = Bt.x - A0.x, dy = Bt.y - A0.y
  const dist = Math.hypot(dx, dy)
  if (dist < R * 2.2) return null
  const ux = dx / dist, uy = dy / dist
  const px = -uy, py = ux
  const fList = [0.5, 0.42, 0.58, 0.34, 0.66, 0.28, 0.72, 0.22, 0.78, 0.18, 0.82]
  const offList = [0, 0.2, -0.2, 0.35, -0.35, 0.5, -0.5, 0.7, -0.7, 0.9, -0.9, 1.15, -1.15, 1.4, -1.4]
  const hBase = Math.max(R * 0.95, 28)
  for (const f of fList) {
    const T1 = Ttot * f
    const T2 = Ttot * (1 - f)
    if (T1 < 0.16 || T2 < 0.16) continue
    const h1 = (gEff * T1 * T1) / 8
    const h2 = (gEff * T2 * T2) / 8
    const cap1 = 0.49 * gEff * T1 * T1 - 1
    const cap2 = 0.49 * gEff * T2 * T2 - 1
    if (cap1 <= 0 || cap2 <= 0) continue
    for (const off of offList) {
      const hOff = hBase * off
      const Qx = A0.x + dx * f + px * hOff
      const Qy = A0.y + dy * f + py * hOff
      // 两段都必须能向上起跳（与 dropCap 同源）：落点不能比起点低太多
      if (Qy - A0.y > cap1) continue
      if (Bt.y - Qy > cap2) continue
      // 入射/出射速度（重力弹道近似）→ 反射法线 n = 出射单位方向 − 入射单位方向（指向来球一侧）
      const vinx = (Qx - A0.x) / T1, viny = (Qy - A0.y) / T1 + 0.5 * gEff * T1
      const voutx = (Bt.x - Qx) / T2, vouty = (Bt.y - Qy) / T2 - 0.5 * gEff * T2
      const s1 = Math.hypot(vinx, viny), s2 = Math.hypot(voutx, vouty)
      if (s1 < 80 || s2 < 80) continue
      // 末段必须正面撞向目标拨片正面（不能擦着边/沿切线贴近），否则 begin-contact 会大幅提前、打乱命中时刻
      const ncx = Math.sin(node.tilt), ncy = -Math.cos(node.tilt)
      const vlx = voutx, vly = vouty + gEff * T2
      const vl = Math.hypot(vlx, vly) || 1
      if (-(vlx * ncx + vly * ncy) / vl < 0.6) continue
      let nx = voutx / s2 - vinx / s1, ny = vouty / s2 - viny / s1
      const nl = Math.hypot(nx, ny)
      if (nl < 0.25) continue // 夹角太小（近似直线），不值得放轨道
      nx /= nl; ny /= nl
      const tilt = Math.atan2(nx, -ny) // 正面（朝来球）法线 n = (sin tilt, -cos tilt)
      // 拨片质心惯例：球心落点 Q = 轨道中心 + n·(ch/2 + R − 2)
      const Px = Qx - nx * (rg.ch / 2 + R - 2)
      const Py = Qy - ny * (rg.ch / 2 + R - 2)
      if (Px < rg.cw * 0.4 || Px > 1080 - rg.cw * 0.4) continue
      const rail = {
        wx: Px, wy: Py, tilt, geom: { cw: rg.cw, ch: rg.ch }, tMs: departT + T1 * 1000, frac: f, nodeIndex, waitSeg,
      }
      // 停靠球心（命中轨道后真实弹射起点）：比落点再沿法线外推 2.5px
      const Qr = { x: Qx + nx * 2.5, y: Qy + ny * 2.5 }
      let ok = true
      for (const nd of nodes) if (obbGap(rail, nd) < RAIL_GEOM.MIN_CLEAR) { ok = false; break }
      if (!ok) continue
      for (const r0 of rails) if (obbGap(rail, r0) < RAIL_GEOM.MIN_CLEAR) { ok = false; break }
      if (!ok) continue
      if (distPointOBB(A0.x, A0.y, rail) < R + 6 || distPointOBB(Bt.x, Bt.y, rail) < R + 6) continue
      if (distPointOBB(Qx, Qy, prev) < R + 6 || distPointOBB(Qx, Qy, node) < R + 6) continue
      // leg1：A0 → Q（落到轨道正面），除出发片外所有拨片都按 R+5 严禁擦碰
      for (const nd of nodes) {
        const lim = nd === prev ? R + 0.4 : R + 5
        if (arcClear(A0, { x: Qx, y: Qy }, h1, nd, 28, lim) < lim) { ok = false; break }
      }
      if (!ok) continue
      if (arcClear(A0, { x: Qx, y: Qy }, h1, rail, 28, R - 2.6) < R - 2.6) continue
      // leg2：Qr → Bt（落到下一片），出发轨道按 R+0.4、目标片按 R−2.6、其它片 R+5
      for (const nd of nodes) {
        const lim = nd === node ? R - 2.6 : R + 5
        if (arcClear(Qr, { x: Bt.x, y: Bt.y }, h2, nd, 28, lim) < lim) { ok = false; break }
      }
      if (!ok) continue
      if (arcClear(Qr, { x: Bt.x, y: Bt.y }, h2, rail, 28, R + 0.4) < R + 0.4) continue
      // 轨道也不能挡上一段 / 下一段飞行弧线（与 segup 同口径 R+8）
      if (nodeIndex >= 2) {
        const pp = nodes[nodeIndex - 2]
        const A00 = topBall(pp, R)
        const T0 = Math.min(0.9, Math.max(0.05, (prev.tMs - pp.tMs) / 1000))
        const h0 = (gEff * T0 * T0) / 8
        if (distSegOBB(A00.x, A00.y, A0.x, A0.y, rail) < R + 8) continue
        if (arcClear(A00, A0, h0, rail, 28, R + 8) < R + 8) continue
      }
      if (nodeIndex + 1 < nodes.length) {
        const nxt = nodes[nodeIndex + 1]
        const Bn = topBall(nxt, R, -2)
        const Tn = Math.min(0.9, Math.max(0.05, (nxt.tMs - node.tMs) / 1000))
        const hn = (gEff * Tn * Tn) / 8
        if (distSegOBB(Bt.x, Bt.y, Bn.x, Bn.y, rail) < R + 8) continue
        if (arcClear(Bt, Bn, hn, rail, 28, R + 8) < R + 8) continue
      }
      rail.qx = Qx; rail.qy = Qy; rail.qr = Qr
      return rail
    }
  }
  return null
}

// 同输入 → 同结果：布局算法是纯函数（除调试钩子外），用小型 LRU 缓存同一配置的重复构建。
// 编辑器容量守卫与引擎共享同一进程缓存，改滑杆/改歌词后只算一次；返回节点浅拷贝，避免物理重置命中态时互相影响。
const RUN_MEMO = new Map()
const RUN_MEMO_MAX = 6
export function clearRunMemo() { RUN_MEMO.clear() }
export function buildRunNodes(lines, totalMs = 30000, rhythm = null, opts = {}) {
  if (opts.debug || opts.trialLog) return computeRunNodes(lines, totalMs, rhythm, opts)
  const key = JSON.stringify([
    totalMs, opts.ballRadius ?? null, opts.gravity ?? null,
    opts.workBudget ?? 0, opts.tryBudget ?? 0, opts.retryBudget ?? 0, opts.fallbackBudget ?? 0, opts.dfsBudget ?? 0,
    rhythm ? [rhythm.beats || null, rhythm.fast || null, rhythm.beatPeriod ?? null, rhythm.sourceUrl ?? null] : null,
    (lines || []).map((l) => [Number(l.startMs) || 0, String(l.text || '')]),
  ])
  const hit = RUN_MEMO.get(key)
  if (hit) return hit.map((n) => ({ ...n }))
  const nodes = computeRunNodes(lines, totalMs, rhythm, opts)
  RUN_MEMO.set(key, nodes.map((n) => ({ ...n })))
  while (RUN_MEMO.size > RUN_MEMO_MAX) RUN_MEMO.delete(RUN_MEMO.keys().next().value)
  return nodes
}
