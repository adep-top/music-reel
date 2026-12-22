// T11 / P2-43：375ms（≈160BPM）连续长句「能不能进承诺域」离线可行性研究。
// 只度量、不落地：复用 verify/lib.mjs 同一份 runCase 口径（240Hz 子步、命中时序、净空、穿透），
// 不改 web/src/*、不改 MARBLE_LIMITS 门限、不升 CACHE_VERSION。
//
// 三条路线各自在 375ms 档 4×11（与 T10 同源夹具）上量化：
//   R1 落点密度自适应：扫弹珠半径(ballSize) × 重力，看能否在不叠字前提下塞下 11 字；
//   R2 分级轨道：同句字分两排（奇偶子行）落片，看每排落点间隔能否拉回支持域；
//   R3 拍子两两合并：节拍两拍合一 ≈750ms（每对拍容 2 字），看是否自然落入短句域、对齐仍以真实拍点为锚。
//
// 用法：bun scripts/research/fast-song-domain.mjs [--out=output/bench/fast-song-domain.json]
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildRunNodes, RAIL_GEOM } from '../../web/src/render/marbleRun.js'
import { MarbleSimulation, normalizePhysOptions } from '../../web/src/render/marblePhysics.js'
import { DEMO_PHYSICS, DEMO_GRAVITY, DEMO_BALL_SIZE, DEMO_TOTAL_MS, countChars } from '../verify/fixtures/demo.mjs'
import { validateMarbleInput } from '../../web/src/render/marbleLimits.js'
import { STEP_HZ, PEN_MAX_PX, gapOBB } from '../verify/lib.mjs'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))

// 连续多句快歌夹具：lines 句、charsPerLine 字，节拍步长 gapMs，全 fast（与 fast-song-measure 同构）。
function fastFixture(gapMs, lines, charsPerLine, startMs = 400) {
  const phrase = '弹珠落片霜玻风铃月光落旧窗台夜色白'
  const ln = []
  for (let i = 0; i < lines; i++) {
    const text = Array.from({ length: charsPerLine }, (_, k) => phrase[(i * charsPerLine + k) % phrase.length]).join('')
    ln.push({ startMs: startMs + i * charsPerLine * gapMs, text })
  }
  const totalMs = startMs + lines * charsPerLine * gapMs + 800
  const beats = [], fast = []
  for (let t = startMs; t < totalMs; t += gapMs) { beats.push(Math.round(t)); fast.push(1) }
  return { lines: ln, rhythm: { beats, fast, beatPeriod: gapMs }, totalMs }
}

// 分级轨道夹具：每句奇偶字拆成 A/B 两子行，各自句内间隔 = 2×gapMs（每排只落自己那半）。
function twoRowFixture(gapMs, lines, charsPerLine, startMs = 400) {
  const base = fastFixture(gapMs, lines, charsPerLine, startMs)
  const even = [], odd = []
  base.lines.forEach((l, li) => {
    const chars = Array.from(l.text)
    chars.forEach((ch, k) => {
      const t = l.startMs + k * gapMs
      ;(k % 2 === 0 ? even : odd).push({ t, ch, li, k })
    })
  })
  // 把子行还原成 lines 结构（引擎按行吸附节拍）
  const toLines = (cs) => {
    const byLi = new Map()
    cs.forEach((c) => { if (!byLi.has(c.li)) byLi.set(c.li, []); byLi.get(c.li).push(c) })
    return [...byLi.entries()].map(([li, arr]) => ({ startMs: arr[0].t, text: arr.map((c) => c.ch).join('') }))
  }
  const ln = [...toLines(even), ...toLines(odd)]
  const totalMs = base.totalMs
  const beats = [], fast = []
  for (let t = startMs; t < totalMs; t += gapMs) { beats.push(Math.round(t)); fast.push(1) }
  return { lines: ln, rhythm: { beats, fast, beatPeriod: gapMs }, totalMs }
}

// 复刻 runCase 口径，额外记录排片耗时（buildRunNodes 墙钟）。
function measure(fixture, { ballSize = DEMO_BALL_SIZE, gravity = DEMO_GRAVITY } = {}) {
  const R = (ballSize / 2) * 0.62
  const t0 = Date.now()
  const nodes = buildRunNodes(fixture.lines, fixture.totalMs, fixture.rhythm, { ballRadius: R, gravity })
  const placeMs = Date.now() - t0

  const phys = normalizePhysOptions({ ...DEMO_PHYSICS, gravity })
  const sim = new MarbleSimulation({ nodes, ballRadius: R, swing: 4, runStyle: true, ...phys })
  const chars = countChars(fixture.lines)

  let minGap = Infinity
  for (let i = 0; i < nodes.length; i++) {
    for (let j = 0; j < i; j++) minGap = Math.min(minGap, gapOBB(nodes[i], nodes[j]))
  }
  if (!nodes.length) minGap = 0

  const dtMs = 1000 / STEP_HZ
  let maxPen = 0, overTolFrames = 0
  for (let ms = 0; ms <= fixture.totalMs + 1e-6; ms += dtMs) {
    sim.advanceTo(ms)
    const st = sim.state()
    let depth = 0
    for (const nd of nodes) {
      const dx = st.bx - nd.wx, dy = st.by - nd.wy
      const c = Math.cos(nd.tilt), s = Math.sin(nd.tilt)
      const lx = dx * c + dy * s, ly = -dx * s + dy * c
      const d = Math.hypot(Math.max(Math.abs(lx) - nd.geom.cw / 2, 0), Math.max(Math.abs(ly) - nd.geom.ch / 2, 0))
      depth = Math.max(depth, R - d)
    }
    if (depth > 0) {
      maxPen = Math.max(maxPen, depth)
      if (depth > PEN_MAX_PX) overTolFrames++
    }
  }

  const hits = sim.hits
  const errs = nodes.map((n, i) => (hits[i] ? +(hits[i].tMs - n.tMs).toFixed(1) : null))
  const absE = errs.filter((e) => e != null).map(Math.abs).sort((a, b) => a - b)
  const pct = (p) => absE.length ? absE[Math.min(absE.length - 1, Math.floor(absE.length * p))] : null

  const v = validateMarbleInput({ durationMs: fixture.totalMs, lines: fixture.lines, rhythm: fixture.rhythm })
  return {
    chars, nodes: nodes.length, dropped: chars - nodes.length, hits: hits.length,
    hitRate: chars ? +(hits.length / chars).toFixed(4) : null,
    timing: { p95: absE.length ? +pct(0.95).toFixed(1) : null, max: absE.length ? +absE[absE.length - 1].toFixed(1) : null, mean: absE.length ? +(absE.reduce((a, b) => a + b, 0) / absE.length).toFixed(1) : null },
    minGapPx: nodes.length ? +minGap.toFixed(2) : 0,
    penetration: { max: +maxPen.toFixed(2), overTolFrames },
    placeMs,
    validator: v.ok ? { ok: true } : { ok: false, codes: v.errors.map((e) => e.code), messages: v.errors.map((e) => e.message) },
  }
}

// 物理边界推导（硬数字，不依赖排片结果）。
function physicsBoundary() {
  const g = DEMO_GRAVITY
  const gEff = g * 0.8
  const T = 0.375 // 375ms
  const fall = 0.5 * g * T * T
  const fallEff = 0.5 * gEff * T * T
  const maxDy = 0.40 * gEff * T * T
  return {
    beatPeriodMs: 375, bpm: Math.round(60000 / 375),
    gravityPxS2: g, gEffPxS2: +gEff.toFixed(1),
    freeFallPxIn375ms: +fall.toFixed(1),
    freeFallEffPxIn375ms: +fallEff.toFixed(1),
    maxDyCapPx: +maxDy.toFixed(1),
    railMinGapMs: RAIL_GEOM.MIN_GAP_MS,
    railUsable: 375 >= RAIL_GEOM.MIN_GAP_MS,
    card: { cw: 66, ch: 28, R: 49.6 },
    note: '375ms < 轨道最小间隔 560ms → 无固定轨道可用，只能片间直弹；纵向落差上限 maxDy≈30.6px（gEff 口径），'
      + '自由落体 375ms 约 38.2px（gEff）/47.8px（g），落点比起点低不得超过 maxDy+3。',
  }
}

const cases = []

// R0 现状基线：375ms 4×11 默认参数
const base375 = fastFixture(375, 4, 11)
cases.push({ route: 'R0 现状基线', fixture: base375, opts: {} })

// R1 落点密度自适应：扫 ballSize × gravity
for (const ballSize of [160, 120, 96]) {
  for (const gravity of [DEMO_GRAVITY, 480, 340]) {
    cases.push({ route: `R1 密度自适应 ballSize=${ballSize} gravity=${gravity}`, fixture: base375, opts: { ballSize, gravity } })
  }
}

// R2 分级轨道：两排
const twoRow = twoRowFixture(375, 4, 11)
cases.push({ route: 'R2 分级轨道（奇偶两排）', fixture: twoRow, opts: {} })

// R3 拍子两两合并：750ms 节拍（两拍合一），4×11
const merged750 = fastFixture(750, 4, 11)
cases.push({ route: 'R3 拍子合并 750ms 4×11', fixture: merged750, opts: {} })
// 对照：750ms 短句 6 字（支持域内参照）
cases.push({ route: '对照 750ms 短句 6 字', fixture: fastFixture(750, 4, 6), opts: {} })

const results = cases.map((c) => ({ route: c.route, ...measure(c.fixture, c.opts) }))
const boundary = physicsBoundary()

const table = results.map((r) => ({
  路线: r.route,
  守卫: r.validator.ok ? '通过' : r.validator.codes.join(','),
  排片: `${r.nodes}/${r.chars}`,
  命中率: r.hitRate,
  P95ms: r.timing.p95, maxMs: r.timing.max,
  净空px: r.minGapPx,
  穿透max: r.penetration.max, 超容差帧: r.penetration.overTolFrames,
  排片ms: r.placeMs,
}))
console.table(table)
console.log('\n物理边界：', JSON.stringify(boundary, null, 2))

const outIdx = process.argv.findIndex((a) => a.startsWith('--out='))
if (outIdx >= 0) {
  const out = resolve(ROOT, process.argv[outIdx].slice(6))
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), boundary, results, table }, null, 2))
  console.log('\n已写:', out)
}
