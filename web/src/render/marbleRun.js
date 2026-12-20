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

/**
 * 第十一轮：所有钢琴拨片统一成同样大小的长方形（66×28，长边拉长、仍然窄于球径 99px），
 * 长边＝正面，背面长边正中粘黑色钢筋插入墙面；球固定撞在「正面长边正中」（沿长边法线外推一个球半径）。
 */
export const CARD_CW = 66
export const CARD_CH = 28
function makeGeom(kind, seed) {
  return { isLand: true, scale: 1, cw: CARD_CW, ch: CARD_CH }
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
  for (let i = 0; i < accepted.length; i++) { const gp = obbGap(node, accepted[i]); if (gp < 10) return bad('gap' + i + '=' + gp.toFixed(1)) }
  const B = topBall(node, R)
  node._contact = B
  if (!prev) return true
  const A = topBall(prev, R)
  if (Math.hypot(B.x - A.x, B.y - A.y) < R * 1.5) return bad('short')
  // 3) 落点落差限制：慢段基本是轻弹小弧；快段（拍子很短）允许更陡的弹落，但也不超过上限
  if (B.y - A.y > maxDy + 3) return bad('dy=' + (B.y - A.y).toFixed(1) + '>' + maxDy.toFixed(1))
  if (distPointOBB(A.x, A.y, node) < R + 6) return bad('Anode')
  if (distPointOBB(B.x, B.y, prev) < R + 6) return bad('Bprev')
  for (let i = 0; i < accepted.length; i++) {
    const j = accepted[i]
    if (j !== prev) {
      if (distPointOBB(A.x, A.y, j) < R + 6) return bad('Aj' + i)
      if (distPointOBB(B.x, B.y, j) < R + 6) return bad('Bj' + i)
      if (distSegOBB(A.x, A.y, B.x, B.y, j) < R + 8) return bad('seg' + i + '=' + distSegOBB(A.x, A.y, B.x, B.y, j).toFixed(1))
    }
  }
  // 真实弹道（向上拱起的抛物线）全程不能擦到任何其它拨片：拱高按飞行时长算（长停顿最多按 0.9s 算）
  const Tseg = Math.min(0.9, Math.max(0.05, (node.tMs - prev.tMs) / 1000))
  const hSeg = (gEff * Tseg * Tseg) / 8
  // 头尾两片也按真实弹道校验：长阶梯的落差大、弦线很陡，但球是起跳向上的小弧，
  // 只要弧线全程离出发片 / 落点片 ≥ R-1.5 就不会压进卡角（弦线校验会误杀合法的阶梯步）
  const daPrev = arcClear(A, B, hSeg, prev)
  if (daPrev < R - 0.6) return bad('arcprev=' + daPrev.toFixed(1))
  const daNode = arcClear(A, B, hSeg, node)
  if (daNode < R - 0.6) return bad('arcnode=' + daNode.toFixed(1))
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
  // 每个字与上一个字的间隔（秒）→ 该段「向上弹起」允许的接触点向下落差上限
  {
    let prevT = null
    for (const g of lineGroups) for (const c of g.cs) {
      c.dtPrev = prevT == null ? 0.8 : Math.min(3, Math.max(0.12, (c.t - prevT) / 1000))
      prevT = c.t
    }
  }
  const maxDyOf = (c) => { const dt = Math.min(c.dtPrev, 0.9); return Math.max(0.5, 0.40 * gEff * dt * dt) }
  const rScale = 1 + Math.max(0, R - 50) / 180
  const capOf = (c) => Math.min(185, maxDyOf(c) * 0.94 * rScale)

  // ---------- 2) 逐句选排布样式并摆放拨片（固定角度，防穿模） ----------
  // 整首歌的路径是一条连续的「四锚点弹珠回路」：左外(150) → 右外(950) → 左内(290) → 右内(790) → 回到左外…
  // 每片卡片都是六步不重复的独立槽位（同列下一次出现已在 4 步之后、低了约 550px，绝不会叠片）；
  // 每一步都是「大跨度斜跳」，斜跳线段只会越过 2~4 步之前的卡片（比落点高 300px 以上），不会碰到任何拨片。
  // 卡片的高角永远朝向来向：球落到来向的高角、顺着下斜的卡面滑出（或在角上折返），永远在拨片外侧。
  // 逐句只换样式（卡片形状 / 倾角 / 节奏），路径本身无缝衔接——所以句与句之间也不会穿片。
  //   stairR  长阶梯（右下）：整句沿对角线一路往右下方走，像下楼梯一样逐级轻弹
  //   row     横排琴键：从左到右一长排错落卡片，横向一路弹过去
  //   scatter 四锚点回环：竖/横/方/长卡随机混排，左右大幅度之字弹跳
  //   stairL  长阶梯（左下）：整句沿对角线一路往左下方走
  //   fast    快板高速键：窄琴键卡，一字一拍连续快速弹落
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
  const DX_OFFS = [0, 20, -20, 44, -44, 72, -72, 104, -104, 140, -140, 180, -180, 225, -225, 275, -275, 330, -330, 395, -395, 470, -470, 560, -560, 660, -660, 780, -780]
  const DY_FRAC = [1.0, 0.86, 0.7, 0.55, 0.4, 0.28, 0.16, 0.06]

  const makeNode = (c, base) => ({
    tMs: c.t, text: c.ch,
    wx: Math.round(Math.min(1000, Math.max(80, base.wx)) * 10) / 10,
    wy: Math.round(base.wy * 10) / 10,
    tilt: Math.round(base.tilt * 1000) / 1000,
    weight: 0.7, layer: 'mid', mode: c.mode, line: c.li, charIndex: c.k,
    geom: makeGeom('card', 0), hitAtMs: null, _contact: null,
  })

  /**
   * 放一片：以样式给出的理想落点（idealX / dyIdeal / 出射倾角 outDir）为中心，
   * 按「倾角 → 横向偏差 → 落差档位」由近到远枚举，返回第一块通过防穿模校验（validPlacement）的位置。
   * 永不返回未校验的位置：找不到就返回 null，由整句试排回滚换下一种样式。
   */
  const placeChar = (c, ideal, amp, outDir, md, hardStep, tag) => {
    const pv = prev, ppv = prevPrev
    const dyLevels = DY_FRAC.map((f) => f * md).sort((a, b) => Math.abs(a - ideal.dy) - Math.abs(b - ideal.dy))
    const tilts = [outDir * amp, outDir * amp * 0.62, 0, -outDir * amp * 0.6]
    let firstWhy = ''
    for (const dy of dyLevels) {
      for (const tl of tilts) {
        for (const dxo of DX_OFFS) {
          const wx = ideal.x + dxo
          if (wx < 80 || wx > 1000) continue
          const node = makeNode(c, { wx: wx + (prand(c.li * 37 + c.k * 17 + 5) - 0.5) * 10, wy: pv.wy + dy, tilt: tl })
          const dbg = []
          if (validPlacement(node, pv, ppv, nodes, R, md, dbg, gEff)) {
            if (hardStep && Math.abs(dxo) > hardStep) {
              dbgSink.push({ text: c.ch, li: c.li, k: c.k, hard: true, why: tag + ' dx=' + dxo + '>' + hardStep.toFixed(0) + ' | ' + firstWhy })
              return null
            }
            if (dxo !== 0) dbgSink.push({ text: c.ch, li: c.li, k: c.k, fallback: true, why: tag + ' dx=' + dxo + ' dy=' + dy.toFixed(0) + ' tilt=' + tl.toFixed(2) + ' | ' + firstWhy })
            node._out = Math.sign(tl) || outDir
            return node
          }
          if (!firstWhy) firstWhy = dbg.join(';')
        }
      }
    }
    dbgSink.push({ text: c.ch, li: c.li, k: c.k, fail: true, why: tag + ' ' + (firstWhy || 'none') })
    return null
  }

  const placeLine = (pat, cs, group) => {
    const n = cs.length
    const startPrev = prev
    // 样式家族的“横向行进方向”：上一句是散落（收尾朝内）就顺着它，否则折返（上一句长阶梯/横排收在远端，朝外）
    // 句首“探步”：顺着上一片拨片的出射朝向（tilt 符号）再往前探 ~104px、同时深落一级，
    // 把球带到下一层自由区；整句再从这一侧横跨到对侧（哪边场地大往哪边走）
    const xStart = startPrev ? Math.min(985, Math.max(90, startPrev.wx + (startPrev._out || 1) * 104)) : (pat === 'stairL' || pat === 'row' ? 965 : 88)
    const travelDir = startPrev ? (xStart > 540 ? -1 : 1) : (pat === 'stairL' ? -1 : 1)
    const row = pat === 'row'
    const xEnd = travelDir > 0 ? (row ? 880 : 820) : (row ? 180 : 240)
    let stepX = 112
    if (pat === 'stairR' || pat === 'stairL' || pat === 'row') {
      const room = (xEnd - xStart) * travelDir
      const lo = row ? 90 : 94
      stepX = Math.min(row ? 112 : 124, Math.max(lo, n > 1 ? room / (n - 1) : 100))
    } else if (pat === 'fast') {
      const room = ((travelDir > 0 ? 820 : 240) - xStart) * travelDir
      stepX = Math.min(112, Math.max(82, room / Math.max(n - 1, 1)))
    }
    for (let k = 0; k < n; k++) {
      const c = cs[k]
      const md = maxDyOf(c)
      const r3 = prand(c.li * 31 + c.k * 13 + 4)
      const r2 = prand(c.li * 23 + c.k * 11 + 2)
      const pv = prev
      if (!pv) {
        const node = makeNode(c, { wx: xStart, wy: 300, tilt: travelDir * 0.16 })
        node._out = travelDir
        nodes.push(node); prevPrev = null; prev = node
        continue
      }
      let idealX, dyIdeal, outDir, hard = 0, amp = 0.24, tag = pat
      if (pat === 'stairR' || pat === 'stairL') {
        amp = 0.15 + 0.08 * r3
        idealX = k === 0 ? xStart : pv.wx + travelDir * (stepX + (r2 - 0.5) * 6)
        if (k >= 1) hard = 0.45 * stepX + 14
        dyIdeal = k === 0 ? 0.86 * md : Math.min(104, Math.max(56, 0.62 * md))
        outDir = travelDir
      } else if (pat === 'row') {
        amp = 0.14 + 0.1 * r3
        idealX = k === 0 ? xStart : pv.wx + travelDir * stepX * (0.97 + 0.06 * r2)
        if (k >= 1) hard = 0.45 * stepX + 12
        dyIdeal = k === 0 ? 0.86 * md : k === 1 ? 56 + 10 * r3 : 32 + 14 * r3
        outDir = travelDir
      } else if (pat === 'fast') {
        amp = 0.22 + 0.08 * r3
        idealX = k === 0 ? xStart : pv.wx + travelDir * stepX
        dyIdeal = k === 0 ? 0.86 * md : 0.86 * md
        outDir = travelDir
      } else {
        // scatter（含 free）：k=0 先探步；之后左右两侧边缘来回折返
        amp = 0.3 + 0.09 * r3
        idealX = k === 0 ? xStart : (pv.wx > 540 ? 150 : 950)
        const inDir = Math.sign(idealX - pv.wx) || 1
        outDir = (k === 0 ? travelDir : -inDir)
        dyIdeal = 0.88 * md
      }
      if (pat === 'free') { hard = 0; tag = 'free' }
      const node = placeChar(c, { x: idealX, dy: dyIdeal }, amp, outDir, md, hard, tag)
      if (!node) return false
      nodes.push(node)
      prevPrev = prev
      prev = node
    }
    return true
  }

  lineGroups.forEach((group, gi) => {
    const cs = group.cs
    const base = plan[gi]
    const queue = patternQueue(base)
    let placed = false
    for (const pat of queue) {
      const mark = nodes.length, sp = prev, spp = prevPrev
      dbgSink = []
      const ok = placeLine(pat, cs, group) && nodes.length === mark + cs.length
      const hardBad = (pat === 'stairR' || pat === 'stairL' || pat === 'row') && dbgSink.some((d) => d.hard)
      if (ok && !hardBad) {
        if (opts.debug) opts.debug.push(...dbgSink)
        for (let q = mark; q < nodes.length; q++) nodes[q]._style = pat
        placed = true
        break
      }
      if (opts.trialLog) {
        opts.trialLog.push({ li: gi, text: '', pat, fail: true, why: 'TRIAL ' + pat + ' => ' + nodes.slice(mark).map((n) => n.text + '(' + n.wx.toFixed(0) + ',' + n.wy.toFixed(0) + ',' + n.tilt.toFixed(2) + ')').join(' ') + ' || last: ' + dbgSink.filter((d) => d.fail || d.hard).map((d) => d.text + ' ' + d.why).join(' / ') })
        opts.trialLog.push(...dbgSink.map((d) => ({ ...d, pat, li: gi })))
      }
      nodes.length = mark; prev = sp; prevPrev = spp
    }
    if (!placed) {
      const mark = nodes.length
      dbgSink = []
      const ok = placeLine('free', cs, group)
      if (opts.debug) opts.debug.push(...dbgSink)
      if (ok) for (let q = mark; q < nodes.length; q++) nodes[q]._style = 'free'
      else {
        // 极端情况兜底：去掉行约束，逐片在整屏范围内找第一个合法位置
        nodes.length = mark
        let guard = 0
        while (nodes.length < mark + cs.length && guard < cs.length) {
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
    }
  })
  return nodes
}
