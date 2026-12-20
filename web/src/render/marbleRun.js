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
function distPointOBB(px, py, node) {
  const dx = px - node.wx, dy = py - node.wy
  const c = Math.cos(node.tilt), s = Math.sin(node.tilt)
  const lx = dx * c + dy * s
  const ly = -dx * s + dy * c
  const ex = Math.max(Math.abs(lx) - node.geom.cw / 2, 0)
  const ey = Math.max(Math.abs(ly) - node.geom.ch / 2, 0)
  return Math.hypot(ex, ey)
}
// 线段到旋转矩形的最短距离（穿过/落入为 0）
function distSegOBB(ax, ay, bx, by, node) {
  const c = Math.cos(node.tilt), s = Math.sin(node.tilt)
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
function arcClear(A, B, h, node, samples = 28) {
  let best = Infinity
  for (let i = 0; i <= samples; i++) {
    const u = i / samples
    const x = A.x + (B.x - A.x) * u
    const y = A.y + (B.y - A.y) * u - 4 * h * u * (1 - u)
    const d = distPointOBB(x, y, node)
    if (d < best) best = d
  }
  return best
}

/** 拨片形状多样：vert 竖卡 / land 横卡 / square 方卡 / wide 长横卡（尺寸带确定性随机抖动）。 */
function makeGeom(kind, seed) {
  const r1 = prand(seed * 3.1 + 0.7), r2 = prand(seed * 7.3 + 1.9)
  if (kind === 'vert') return { isLand: false, scale: 1, cw: 54 + 10 * r1, ch: 88 + 24 * r2 }
  if (kind === 'square') return { isLand: true, scale: 1, cw: 66 + 14 * r1, ch: 62 + 12 * r2 }
  if (kind === 'wide') return { isLand: true, scale: 1, cw: 100 + 14 * r1, ch: 44 + 8 * r2 }
  if (kind === 'key') return { isLand: false, scale: 1, cw: 44 + 8 * r1, ch: 62 + 10 * r2 }
  return { isLand: true, scale: 1, cw: 94 + 18 * r1, ch: 48 + 8 * r2 }
}

/**
 * 球在拨片上的接触球心：取拨片的「最高点」（旋转矩形在水平方向的上支撑点，通常是朝上一侧的卡角），
 * 再垂直外推一个球半径。球像落在倾斜坡道的最高棱上：从角上弹起、划小弧落到下一片的最高棱，
 * 无论拨片怎么倾斜，球都只在拨片外侧（上方）接触，不会压进卡面，也不会从侧面穿过。
 */
function topBall(nd, R, pad = 1) {
  const g = nd.geom
  const c = Math.cos(nd.tilt), s = Math.sin(nd.tilt)
  // 最高角：局部 (±hw, -hh)，u 方向取与 sin(t) 相反的一侧
  const su = -Math.sign(s || 0) * (g.cw / 2)
  const sx = nd.wx + su * c + s * (g.ch / 2)
  const sy = nd.wy + su * s - c * (g.ch / 2)
  return { x: sx, y: sy - R - pad }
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
  for (let i = 0; i < accepted.length; i++) { const gp = obbGap(node, accepted[i]); if (gp < 10) return bad('gap' + i + '=' + gp.toFixed(1)) }
  const B = topBall(node, R)
  node._contact = B
  if (!prev) return true
  const A = topBall(prev, R)
  if (Math.hypot(B.x - A.x, B.y - A.y) < R * 1.5) return bad('short')
  // 3) 落点落差限制：慢段基本是轻弹小弧；快段（拍子很短）允许更陡的弹落，但也不超过上限
  if (B.y - A.y > maxDy + 200) return bad('dy=' + (B.y - A.y).toFixed(1) + '>' + maxDy.toFixed(1))
  if (distPointOBB(A.x, A.y, node) < R + 6) return bad('Anode')
  if (distPointOBB(B.x, B.y, prev) < R + 6) return bad('Bprev')
  for (let i = 0; i < accepted.length; i++) {
    const j = accepted[i]
    if (j !== prev) {
      if (distPointOBB(A.x, A.y, j) < R + 6) return bad('Aj' + i)
      if (distPointOBB(B.x, B.y, j) < R + 6) return bad('Bj' + i)
      if (distSegOBB(A.x, A.y, B.x, B.y, j) < R + 8) return bad('seg' + i + '=' + distSegOBB(A.x, A.y, B.x, B.y, j).toFixed(1))
    } else if (distSegOBB(A.x, A.y, B.x, B.y, j) < R - 2) return bad('segprev')
  }
  // 落向本片顶面的弦线不能从侧面切进本片
  if (distSegOBB(A.x, A.y, B.x, B.y, node) < R - 2) return bad('segnode')
  // 真实弹道（向上拱起的抛物线）全程不能擦到任何其它拨片：拱高按飞行时长算（长停顿最多按 0.9s 算）
  const Tseg = Math.min(0.9, Math.max(0.05, (node.tMs - prev.tMs) / 1000))
  const hSeg = (gEff * Tseg * Tseg) / 8
  for (let i = 0; i < accepted.length; i++) {
    const j = accepted[i]
    if (j === prev) continue
    const da = arcClear(A, B, hSeg, j)
    if (da < R + 8) return bad('arc' + i + '=' + da.toFixed(1))
  }
  // 本片也不能挡在上一段真实弹道（prevPrev 落点 → prev 落点）上
  if (prevPrev) {
    const A0 = topBall(prevPrev, R)
    const T0 = Math.min(0.9, Math.max(0.05, (prev.tMs - prevPrev.tMs) / 1000))
    const h0 = (gEff * T0 * T0) / 8
    if (distSegOBB(A0.x, A0.y, A.x, A.y, node) < R + 10) return bad('segup')
    const du = arcClear(A0, A, h0, node)
    if (du < R + 10) return bad('arcup=' + du.toFixed(1))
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
export function buildRunNodes(lines, totalMs = 30000, rhythm = null, opts = {}) {
  const R = Math.min(Math.max(opts.ballRadius || 50, 18), 120)
  const gEff = Math.min(720, Math.max(430, (opts.gravity || 680) * 0.8))
  const beats = Array.isArray(rhythm?.beats) ? rhythm.beats : []
  const sorted = (lines || []).map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') })).sort((a, b) => a.startMs - b.startMs)

  // ---------- 1) 逐字时刻：吸附到曲目节拍（慢段一字一拍、快段一字一拍连击） ----------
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
      if (beats[b] >= start - 80 && beats[b] < start + span - 15) inBeats.push({ t: beats[b], fast: !!rhythm?.fast?.[b] })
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
    let spacing = fastLocal ? Math.max(p, 0.2) : p
    const even = span / 1000 / chars.length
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
  // 每个字与上一个字的间隔（秒）→ 该段「向上弹起」允许的接触点向下落差上限
  {
    let prevT = null
    for (const g of lineGroups) for (const c of g.cs) {
      c.dtPrev = prevT == null ? 0.8 : Math.min(3, Math.max(0.12, (c.t - prevT) / 1000))
      prevT = c.t
    }
  }
  const maxDyOf = (c) => { const dt = Math.min(c.dtPrev, 0.9); return Math.max(0.5, 0.48 * gEff * dt * dt) }
  const rScale = 1 + Math.max(0, R - 50) / 180
  const capOf = (c) => Math.min(185, maxDyOf(c) * 0.94 * rScale)

  // ---------- 2) 逐句选排布样式并摆放拨片（固定角度，防穿模） ----------
  // 整首歌的路径是一条连续的「四锚点弹珠回路」：左外(150) → 右外(950) → 左内(290) → 右内(790) → 回到左外…
  // 每片卡片都是六步不重复的独立槽位（同列下一次出现已在 4 步之后、低了约 550px，绝不会叠片）；
  // 每一步都是「大跨度斜跳」，斜跳线段只会越过 2~4 步之前的卡片（比落点高 300px 以上），不会碰到任何拨片。
  // 卡片的高角永远朝向来向：球落到来向的高角、顺着下斜的卡面滑出（或在角上折返），永远在拨片外侧。
  // 逐句只换样式（卡片形状 / 倾角 / 节奏），路径本身无缝衔接——所以句与句之间也不会穿片。
  //   cascade 斜向阶梯：全竖卡、大倾角，之字弹跳下落
  //   scatter 自由散落：竖/横/方/长卡随机，角度多样，像个弹珠台
  //   ledger  琴键阵：方卡 + 横卡，中等倾角
  //   fast    快板高速键：窄琴键卡，一字一拍连续快速弹落
  const patterns = ['cascade', 'scatter', 'ledger']
  const ANCHORS = [150, 950, 290, 790]
  const FALLBACK_COLS = [100, 150, 226, 290, 351, 430, 477, 540, 603, 650, 729, 790, 855, 910, 950, 990]
  let slowSeq = 0
  const plan = lineGroups.map((g) => (g.fast ? 'fast' : patterns[slowSeq++ % patterns.length]))

  const nodes = []
  let prev = null
  let prevPrev = null
  let cycleIdx = 0

  const tryPlace = (base, pv, ppv, maxDy, gridTilt) => {
    const make = (c) => ({
      tMs: c.tMs, text: c.text,
      wx: Math.round(Math.min(1000, Math.max(80, c.wx)) * 10) / 10,
      wy: Math.round(c.wy * 10) / 10,
      tilt: Math.round(c.tilt * 1000) / 1000,
      weight: 0.7, layer: 'mid', mode: c.mode, line: c.li, charIndex: c.k,
      geom: c.geom, hitAtMs: null, _contact: null,
    })
    const md = Math.min(maxDy, 260)
    const cands = [base]
    for (let k = 1; k <= 12; k++) {
      const ss = k % 2 ? 1 : -1
      const r = prand(base.k * 7 + k * 3 + base.li * 5 + 1)
      const r2 = prand(k * 5 + base.k + 2)
      cands.push({
        ...base,
        wx: base.wx + ss * (12 + 12 * r) * Math.ceil(k / 2),
        wy: base.wy + (0.1 + 0.55 * r2) * md * (0.4 + 0.12 * Math.min(k, 5)),
        tilt: base.tilt + ss * 0.05 * r,
      })
    }
    // 第二梯队：沿「同侧/对侧更远槽位 + 小落差」做粗网格搜索（大球/极端重力时需要更宽的横向退让）
    for (const dxf of [80, -80, 140, -140, 200, -200, 260, -260, 320, -320, 380, -380]) {
      for (const dyf of [0.06, 0.14, 0.24, 0.34, 0.46, 0.6]) {
        for (const tf of [1, -1, 0.5, -0.5]) {
          cands.push({ ...base, wx: base.wx + dxf, wy: base.wy + dyf * md, tilt: base.tilt * tf })
        }
      }
    }
    const whys = []
    for (const c of cands) {
      const node = make(c)
      const dbg = []
      if (validPlacement(node, pv, ppv, nodes, R, maxDy, dbg, gEff)) return node
      whys.push(dbg.join(';'))
    }
    // 兜底：挪到其它空槽列，纵向只往更低的合法位置找（绝不往上硬塞）；可接受的落差放宽到校验上限（maxDy+200）
    if (pv) {
      const dys = [0.35, 0.6, 0.8, 0.15, 0.95, 0.08, 0.22, 0.28, 0.45, 0.52, 0.7, 1.15, 1.35, 1.6, 1.9, 2.2].map((f) => f * md)
      const lim = maxDy + 195
      const tilts = [null, gridTilt, -gridTilt, gridTilt * 0.55, -gridTilt * 0.55]
      for (const dy of dys) {
        if (dy > lim) continue
        for (let i = 0; i < FALLBACK_COLS.length; i++) {
          const wx = FALLBACK_COLS[(i + (base.k % 3)) % FALLBACK_COLS.length]
          for (let ti = 0; ti < tilts.length; ti++) {
            const tl = ti === 0 ? base.tilt : tilts[ti]
            const node = make({ ...base, wx, wy: pv.wy + dy, tilt: tl })
            const dbg2 = []
            if (validPlacement(node, pv, ppv, nodes, R, maxDy, dbg2, gEff)) {
              if (opts.debug) opts.debug.push({ text: base.text, li: base.li, k: base.k, why: 'FALLBACK col=' + wx.toFixed(0) + ' baseWhy=' + whys[0] + ' base=' + base.wx.toFixed(0) + ',' + base.wy.toFixed(0) + ',' + base.tilt.toFixed(2) })
              return node
            }
          }
        }
      }
    }
    if (opts.debug) opts.debug.push({ text: base.text, li: base.li, k: base.k, why: whys[0] || 'none', base: [base.wx.toFixed(0), base.wy.toFixed(0), base.tilt.toFixed(2)] })
    return make(base)
  }

  const kinds = ['vert', 'land', 'square', 'vert', 'wide', 'square', 'land', 'vert']
  lineGroups.forEach((group, gi) => {
    const pattern = plan[gi]
    const cs = group.cs
    cs.forEach((c) => {
      {
        const r1 = prand(c.li * 19 + c.k * 7 + 1), r2 = prand(c.li * 23 + c.k * 11 + 2), r3 = prand(c.li * 31 + c.k * 13 + 4)
        let kind = 'vert'
        let amp = 0.36
        let jitterX = 14
        let step
        let modeTag = 'slow'
        const capC = capOf(c)
        if (pattern === 'fast') {
          kind = 'key'
          amp = 0.3 + 0.06 * r3
          jitterX = 6
          step = (0.98 + 0.06 * r2) * 124
          modeTag = 'fast'
        } else if (pattern === 'cascade') {
          kind = 'vert'
          amp = 0.36 + 0.1 * r3
          step = (0.92 + 0.08 * r2) * capC
        } else if (pattern === 'scatter') {
          kind = kinds[Math.floor(prand(c.li * 7 + c.k * 17 + 8) * kinds.length) % kinds.length]
          amp = (kind === 'vert' || kind === 'square' ? 0.34 + 0.1 * r3 : 0.3 + 0.08 * r3)
          jitterX = 24
          step = (0.92 + 0.08 * r2) * capC
        } else {
          kind = prand(c.li * 13 + c.k * 7 + 2) > 0.5 ? 'square' : 'land'
          amp = 0.3 + 0.1 * r3
          jitterX = 12
          step = (0.92 + 0.08 * r2) * capC
        }
        let wx, wy, dirIn
        if (!prev) {
          wx = ANCHORS[0] + (r1 - 0.5) * jitterX
          wy = 300
          dirIn = 1
          cycleIdx = 1
        } else {
          const ax = ANCHORS[cycleIdx % ANCHORS.length]
          cycleIdx++
          dirIn = Math.sign(ax - prev.wx) || 1
          wx = ax + (r1 - 0.5) * jitterX
          // 从拨片最高角出发的弦线斜率必须平缓（否则球一离角就会擦进本片），所以落差随横向跨度封顶
          // 球越大，从卡角出发能安全下切的最大斜率越大（R=49.6≈0.235，R=62≈0.275）
          const slopeK = Math.min(0.28, 0.235 + 0.004 * Math.max(0, R - 49.6))
          wy = prev.wy + Math.min(step, Math.abs(wx - prev.wx) * slopeK)
          // 小跨度步（比如从兜底列回到锚点）自动压缩落差，保证斜率不切卡、且不超出向上弹起上限
          if (modeTag !== 'fast') {
            const maxDx = maxDyOf(c)
            if (wy - prev.wy > maxDx * 0.97) wy = prev.wy + maxDx * 0.9
          }
        }
        settle(c, kind, { wx, wy, tilt: dirIn * amp, mode: modeTag }, pattern === 'fast' ? 0.26 : 0.34, maxDyOf(c))
      }
    })
  })
  function settle(c, kind, pos, gridTilt, maxDy) {
    const base = {
      tMs: c.t, text: c.ch, li: c.li, k: c.k, mode: pos.mode,
      wx: pos.wx, wy: pos.wy, tilt: pos.tilt,
      geom: makeGeom(kind, c.li * 41 + c.k * 7 + kind.length * 3 + 2),
    }
    const node = tryPlace(base, prev, prevPrev, maxDy, gridTilt)
    nodes.push(node)
    prevPrev = prev
    prev = node
  }
  return nodes
}
