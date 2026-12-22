// T10 快歌时序度量（先量后改）：离线跑 buildRunNodes 排片 + 240Hz 物理预演 + 命中时序，
// 输出命中率、时序偏差分布（P50/P90/P95/max）、超 40ms 字数与占比、叠字净空与穿透，
// 并对每个夹具给出校验结论（支持域内 / 被容量守卫丢弃 / 被校验拦截）。
//
// 用法：bun scripts/review/fast-song-measure.mjs [--out=output/bench/fast-song-timing.json]
// 口径：与 scripts/verify/verify-marble.mjs 同一份 runCase / 物理子步；不改建台逻辑、不动物理子步。
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCase, countChars, DEMO_LINES, DEMO_RHYTHM, DEMO_TOTAL_MS } from '../verify/lib.mjs'
import { validateMarbleInput } from '../../web/src/render/marbleLimits.js'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))

function pct(sorted, p) {
  if (!sorted.length) return null
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

// 连续多句快歌夹具：lines 各 charsPerLine 字，节拍步长 gapMs，全 fast。
// 行首时刻与拍距保持一致（与 verify-marble 的 0.8s 快段同一套结构），避免畸形夹具。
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

function measure(label, fixture) {
  const r = runCase(label, { ln: fixture.lines, rh: fixture.rhythm, totalMs: fixture.totalMs })
  const absE = r.hitTiming.errs.filter((e) => e != null).map(Math.abs).sort((a, b) => a - b)
  const over40 = absE.filter((e) => e > 40)
  const chars = r.chars
  const v = validateMarbleInput({ durationMs: fixture.totalMs, lines: fixture.lines, rhythm: fixture.rhythm })

  // 逐字最坏记录（>40ms），带定位信息
  const worst = []
  r.hitTiming.errs.forEach((e, i) => {
    if (e != null && Math.abs(e) > 40) {
      worst.push({
        idx: i, text: r.styles ? undefined : undefined,
        line: null, charIndex: null, tMs: null,
        errMs: Math.abs(+e.toFixed(1)),
      })
    }
  })
  // 节点字符定位（runCase 返回的 nodes 顺序与 err 下标一致）
  const nodes = r.nodes
  worst.forEach((w) => {
    const n = nodes[w.idx]
    if (n) { w.line = n.line; w.charIndex = n.charIndex; w.tMs = n.tMs; w.text = n.text }
  })

  return {
    label,
    beatPeriodMs: fixture.rhythm?.beatPeriod ?? null,
    chars,
    nodes: r.nodes,
    dropped: r.dropped,
    hits: r.hits,
    hitRate: chars ? +(r.hits / chars).toFixed(4) : null,
    droppedRate: chars ? +(r.dropped / chars).toFixed(4) : null,
    timing: {
      p50: absE.length ? +pct(absE, 0.5).toFixed(1) : null,
      p90: absE.length ? +pct(absE, 0.9).toFixed(1) : null,
      p95: absE.length ? +r.hitTiming.p95.toFixed(1) : null,
      max: absE.length ? +absE[absE.length - 1].toFixed(1) : null,
      mean: +r.hitTiming.mean.toFixed(1),
      over40Ms: over40.length,
      over40Ratio: absE.length ? +(over40.length / absE.length).toFixed(4) : null,
    },
    minGapPx: r.minGap,
    penetration: { max: r.penetration.max, overTolFrames: r.penetration.overTolFrames, worst: r.penetration.worst },
    validator: v.ok ? { ok: true } : { ok: false, codes: v.errors.map((e) => e.code), messages: v.errors.map((e) => e.message) },
    worstOver40: worst.sort((a, b) => b.errMs - a.errMs).slice(0, 10),
  }
}

const cases = [
  ['对照 · 默认 demo 36 字慢段', { lines: DEMO_LINES, rhythm: DEMO_RHYTHM, totalMs: DEMO_TOTAL_MS }],
  ['对照 · 800ms 快段 5×20（支持上限）', fastFixture(800, 5, 20)],
  ['快段短句 8 字 @450ms（短句下限）', fastFixture(450, 4, 8)],
  ['快段短句 8 字 @500ms', fastFixture(500, 4, 8)],
  ['快段短句 8 字 @600ms', fastFixture(600, 4, 8)],
  ['快段短句 8 字 @700ms', fastFixture(700, 4, 8)],
  ['快段短句 8 字 @800ms', fastFixture(800, 4, 8)],
  ['快段长句 11 字 @800ms（边界）', fastFixture(800, 4, 11)],
  ['快段长句 11 字 @1000ms', fastFixture(1000, 4, 11)],
  ['快歌 375ms（≈160BPM）4×11 连续', fastFixture(375, 4, 11)],
  ['快歌 250ms（≈240BPM）4×11 连续', fastFixture(250, 4, 11)],
  ['快歌 220ms（≈273BPM）4×11 连续', fastFixture(220, 4, 11)],
]

const results = cases.map(([label, fx]) => measure(label, fx))

const table = results.map((r) => ({
  档: r.label,
  字: r.chars,
  排片: `${r.nodes}/${r.chars}`,
  丢字: r.dropped,
  命中: `${r.hits}/${r.nodes}`,
  命中率: r.hitRate,
  P50: r.timing.p50, P90: r.timing.p90, P95: r.timing.p95, max: r.timing.max,
  '>40ms': r.timing.over40Ms, '>40%': r.timing.over40Ratio,
  净空px: r.minGapPx,
  穿透max: r.penetration.max,
  超容差帧: r.penetration.overTolFrames,
  校验: r.validator.ok ? '通过' : r.validator.codes.join(','),
}))
console.table(table)

const outIdx = process.argv.findIndex((a) => a.startsWith('--out='))
if (outIdx >= 0) {
  const out = resolve(ROOT, process.argv[outIdx].slice(6))
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2))
  console.log('\n已写:', out)
}

// 静默破片判定：未丢字 + 校验放行，却出现时序 >40ms / 穿透超容差 / 净空 <10px → 非零退出。
// 被容量守卫丢弃或被校验拦截的快歌档不算回归。
const silentBreak = results.filter((r) => r.dropped === 0 && r.validator.ok && (
  r.timing.max > 40 || r.penetration.overTolFrames > 0 || r.minGapPx < 10
))
if (silentBreak.length) {
  console.error('\n静默破片：', silentBreak.map((r) => r.label).join('；'))
  process.exitCode = 1
}
