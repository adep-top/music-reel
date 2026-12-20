// 按字落片（marbleFrost）纯模拟验收库：不依赖浏览器 / WebGL / AudioContext。
// 复用前端同一份布局与物理代码（web/src/render/marbleRun.js、marblePhysics.js）。
import { buildRunNodes } from '../../web/src/render/marbleRun.js'
import { MarbleSimulation, normalizePhysOptions } from '../../web/src/render/marblePhysics.js'
import { DEMO_RHYTHM, DEMO_LINES, DEMO_TOTAL_MS, DEMO_BALL_SIZE, DEMO_GRAVITY, DEMO_PHYSICS, countChars } from './fixtures/demo.mjs'

export { DEMO_RHYTHM, DEMO_LINES, DEMO_TOTAL_MS, DEMO_BALL_SIZE, DEMO_GRAVITY, DEMO_PHYSICS, countChars }

export const STEP_HZ = 240
/** 物理层容差：单帧最大穿透（px）；超过即判不合格 */
export const PEN_MAX_PX = 2

function distPointOBB(px, py, n) {
  const dx = px - n.wx, dy = py - n.wy
  const c = Math.cos(n.tilt), s = Math.sin(n.tilt)
  const lx = dx * c + dy * s, ly = -dx * s + dy * c
  return Math.hypot(Math.max(Math.abs(lx) - n.geom.cw / 2, 0), Math.max(Math.abs(ly) - n.geom.ch / 2, 0))
}

/** 两个旋转矩形的分离净空（>0 分开；<0 重叠） */
export function gapOBB(a, b) {
  const axes = [
    [Math.cos(a.tilt), Math.sin(a.tilt)], [-Math.sin(a.tilt), Math.cos(a.tilt)],
    [Math.cos(b.tilt), Math.sin(b.tilt)], [-Math.sin(b.tilt), Math.cos(b.tilt)],
  ]
  let gap = -Infinity
  for (const [ax, ay] of axes) {
    const pr = (n) => {
      const c = Math.cos(n.tilt), s = Math.sin(n.tilt)
      const e = Math.abs(ax * c + ay * s) * n.geom.cw / 2 + Math.abs(-ax * s + ay * c) * n.geom.ch / 2
      const ctr = ax * n.wx + ay * n.wy
      return [ctr - e, ctr + e]
    }
    const [a0, a1] = pr(a), [b0, b1] = pr(b)
    gap = Math.max(gap, Math.max(b0 - a1, a0 - b1))
  }
  return gap
}

function pct(sorted, p) {
  if (!sorted.length) return 0
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

/**
 * 跑一组配置：布局 → 240Hz 物理模拟 → 指标。
 * 穿透口径：每一步都用「球心到每片 OBB 的距离 − R」计算全部拨片的穿透深度（含接触瞬间），
 * 不跳过任何一帧；depth>0 记为穿透帧。
 */
export function runCase(name, {
  ballSize = DEMO_BALL_SIZE,
  phy = {},
  rh = DEMO_RHYTHM,
  ln = DEMO_LINES,
  totalMs = DEMO_TOTAL_MS,
} = {}) {
  const R = (ballSize / 2) * 0.62
  const gravity = phy.gravity ?? DEMO_GRAVITY
  const nodes = buildRunNodes(ln, totalMs, rh, { ballRadius: R, gravity })
  const phys = normalizePhysOptions({ ...DEMO_PHYSICS, ...phy })
  const sim = new MarbleSimulation({ nodes, ballRadius: R, swing: 4, runStyle: true, ...phys })
  const chars = countChars(ln)

  let minGap = Infinity
  for (let i = 0; i < nodes.length; i++) {
    for (let j = 0; j < i; j++) minGap = Math.min(minGap, gapOBB(nodes[i], nodes[j]))
  }
  if (!nodes.length) minGap = 0

  const dtMs = 1000 / STEP_HZ
  let maxPen = 0, penFrameCount = 0, overTolFrames = 0, run = 0, maxConsec = 0
  let worstInfo = null
  for (let ms = 0; ms <= totalMs + 1e-6; ms += dtMs) {
    sim.advanceTo(ms)
    const st = sim.state()
    let depth = 0, at = -1
    for (let j = 0; j < nodes.length; j++) {
      const d = R - distPointOBB(st.bx, st.by, nodes[j])
      if (d > depth) { depth = d; at = j }
    }
    if (depth > 0) {
      penFrameCount++
      run++
      if (run > maxConsec) maxConsec = run
      if (depth > PEN_MAX_PX) overTolFrames++
      if (depth > maxPen) {
        maxPen = depth
        worstInfo = { ms: +ms.toFixed(1), j: at, text: nodes[at]?.text, depth: +depth.toFixed(2) }
      }
    } else {
      run = 0
    }
  }

  const hits = sim.hits
  const errs = nodes.map((n, i) => (hits[i] ? +(hits[i].tMs - n.tMs).toFixed(1) : null))
  const absE = errs.filter((e) => e != null).map(Math.abs).sort((a, b) => a - b)
  const timingMax = absE.length ? absE[absE.length - 1] : 0
  const timingP95 = +pct(absE, 0.95).toFixed(1)
  const timingMean = absE.length ? +(absE.reduce((a, b) => a + b, 0) / absE.length).toFixed(1) : 0

  const styles = nodes.map((n) => n._style || '?')
  const lineStyles = []
  nodes.forEach((n) => { if (n.line != null && lineStyles[n.line] == null) lineStyles[n.line] = n._style })

  return {
    name, ballSize, gravity, gEff: sim.gravity, chars,
    nodes: nodes.length, hits: hits.length,
    dropped: chars - nodes.length,
    hitTiming: { max: timingMax, p95: timingP95, mean: timingMean, errs },
    minGap: nodes.length ? +minGap.toFixed(2) : 0,
    penetration: { max: +maxPen.toFixed(2), penFrames: penFrameCount, overTolFrames, maxConsecutiveFrames: maxConsec, worst: worstInfo },
    lineStyles, styles,
  }
}

/** 布局层硬性门槛：一字一片不丢字、全部命中、片间净空≥10px */
export function layoutGate(r) {
  const fails = []
  if (r.dropped > 0) fails.push(`丢字 ${r.chars - r.nodes}`)
  if (r.hits !== r.nodes) fails.push(`命中 ${r.hits}/${r.nodes}`)
  if (r.minGap < 10) fails.push(`片间净空 ${r.minGap}px < 10px`)
  return fails
}

/** 物理层容差门槛：单帧最大穿透 ≤2px；超过容差的帧数为 0 */
export function physicsGate(r) {
  const fails = []
  if (r.penetration.max > PEN_MAX_PX) fails.push(`最大穿透 ${r.penetration.max}px > ${PEN_MAX_PX}px`)
  if (r.penetration.overTolFrames > 0) fails.push(`超容差帧 ${r.penetration.overTolFrames}`)
  return fails
}

/** 默认档命中误差门槛：p100 ≤40ms，p95 ≤33ms（30fps 一帧） */
export function timingGateDefault(r) {
  const fails = []
  if (r.hitTiming.max > 40) fails.push(`最大误差 ${r.hitTiming.max}ms > 40ms`)
  if (r.hitTiming.p95 > 33) fails.push(`p95 误差 ${r.hitTiming.p95}ms > 33ms`)
  return fails
}

/** 扩展档命中误差门槛：p100 ≤80ms，p95 ≤50ms */
export function timingGateExtended(r) {
  const fails = []
  if (r.hitTiming.max > 80) fails.push(`最大误差 ${r.hitTiming.max}ms > 80ms`)
  if (r.hitTiming.p95 > 50) fails.push(`p95 误差 ${r.hitTiming.p95}ms > 50ms`)
  return fails
}
/** P1-3 长时间轴场景：180s / 150 字 / 8 句（20×7+10）/ 0.6s 慢拍，喂给 engine 级浏览器验收。 */
export function compactSparse150() {
  const phrase = '弹珠落片霜玻风铃月光落在旧窗台夜色慢慢白'
  const starts = [2000, 24000, 46000, 68000, 90000, 112000, 134000, 156000]
  const counts = [20, 20, 20, 20, 20, 20, 20, 10]
  const lines = starts.map((s, i) => ({ startMs: s, text: Array.from({ length: counts[i] }, (_, k) => phrase[k % phrase.length]).join('') }))
  const beats = [], fast = []
  for (let t = 0; t < 180000; t += 600) { beats.push(t); fast.push(0) }
  return { lines, rhythm: { beats, fast, beatPeriod: 600 }, totalMs: 180000 }
}
