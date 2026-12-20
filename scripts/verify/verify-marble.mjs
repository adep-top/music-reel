// 按字落片（marbleFrost）验收主脚本：纯布局 + 物理模拟，不依赖浏览器，可进 CI。
// 用法：bun run verify:marble    （失败时退出码 1）
//
// 口径（与 docs/requirements-marbleFrost.md §6 一致）：
//   布局层（硬性）：一字一片零丢字；100% 命中；片间净空 ≥10px
//   物理层（容差）：任意 240Hz 子步最大穿透 ≤2px（贴面停靠可连续多帧）；超过 2px 的帧数必须为 0
//   时序层：默认档 p100 ≤40ms、p95 ≤33ms；扩展档 p100 ≤80ms、p95 ≤50ms
import {
  runCase, layoutGate, physicsGate, timingGateDefault, timingGateExtended,
  DEMO_BALL_SIZE, DEMO_GRAVITY, DEMO_LINES, DEMO_PHYSICS, DEMO_RHYTHM, DEMO_TOTAL_MS, countChars, PEN_MAX_PX,
} from './lib.mjs'
import { buildRunNodes, clearRunMemo } from '../../web/src/render/marbleRun.js'

const BASELINE_STYLES = ['stairR', 'row', 'scatter', 'fast', 'stairL']
let failed = 0

function fmt(r) {
  const p = r.penetration
  return `字 ${r.nodes}/${r.chars} 命中 ${r.hits} | 净空 ${r.minGap}px | 时序 max ${r.hitTiming.max}ms p95 ${r.hitTiming.p95}ms mean ${r.hitTiming.mean}ms | 穿透 max ${p.max}px（>${PEN_MAX_PX}px 帧 ${p.overTolFrames}，贴面帧 ${p.penFrames}，最长连续 ${p.maxConsecutiveFrames}）`
}

// ---------- 1. 默认档（样板 id_demo_frost）硬门槛 ----------
{
  const r = runCase('默认档 demo（球 160 / 重力 680 / 真实节拍 / 30s 36 字）')
  const fails = [...layoutGate(r), ...physicsGate(r), ...timingGateDefault(r)]
  const stylesOk = JSON.stringify(r.lineStyles) === JSON.stringify(BASELINE_STYLES)
  if (!stylesOk) fails.push(`五句样式 ${JSON.stringify(r.lineStyles)} ≠ 基线 ${JSON.stringify(BASELINE_STYLES)}`)
  console.log(`\n[默认档] ${r.name}`)
  console.log('  ' + fmt(r))
  console.log(`  五句样式: ${r.lineStyles.join(' → ')}`)
  if (fails.length) { failed++; console.log('  ✗ FAIL: ' + fails.join('；')) } else console.log('  ✓ PASS')
}

// ---------- 2. P0/P1-1 已验证档位（回归保留） ----------
const verified = [
  ['球 150 / 重力 680', { ballSize: 150 }],
  ['球 155 / 重力 680', { ballSize: 155 }],
  ['球 160 / 重力 690', { phy: { gravity: 690 } }],
  ['球 160 / 重力 700', { phy: { gravity: 700 } }],
  ['球 160 / 重力 710', { phy: { gravity: 710 } }],
  ['球 160 / 重力 720', { phy: { gravity: 720 } }],
  ['球 155 / 重力 710', { ballSize: 155, phy: { gravity: 710 } }],
]
console.log('\n[P0 已验证档位] 默认档全部门槛')
for (const [name, opts] of verified) {
  const r = runCase(name, opts)
  const fails = [...layoutGate(r), ...physicsGate(r), ...timingGateDefault(r)]
  console.log(`  ${fails.length ? '✗' : '✓'} ${name}: ${fmt(r)}`)
  if (fails.length) { failed++; console.log('    FAIL: ' + fails.join('；')) }
}

// ---------- 3. P1-2 扩展域代表档位（真扩重力 300–1400 + 球径比例缩放 80–260，均按默认档门槛） ----------
const expanded = [
  ['球 80 / 重力 1000', { ballSize: 80, phy: { gravity: 1000 } }],
  ['球 80 / 重力 1400', { ballSize: 80, phy: { gravity: 1400 } }],
  ['球 120 / 重力 900', { ballSize: 120, phy: { gravity: 900 } }],
  ['球 150 / 重力 720（P0 跨界组合，现已合格）', { ballSize: 150, phy: { gravity: 720 } }],
  ['球 160 / 重力 600（P1-1 必修：低重力）', { phy: { gravity: 600 } }],
  ['球 160 / 重力 900', { phy: { gravity: 900 } }],
  ['球 160 / 重力 1400', { phy: { gravity: 1400 } }],
  ['球 170 / 重力 680', { ballSize: 170 }],
  ['球 180 / 重力 1000', { ballSize: 180, phy: { gravity: 1000 } }],
  ['球 190 / 重力 860', { ballSize: 190, phy: { gravity: 860 } }],
  ['无节拍兜底（rhythm=null，P1-1 必修）', { rh: null }],
]
console.log('\n[P1-2 扩展域代表档位] 默认档全部门槛')
for (const [name, opts] of expanded) {
  const r = runCase(name, opts)
  const fails = [...layoutGate(r), ...physicsGate(r), ...timingGateDefault(r)]
  console.log(`  ${fails.length ? '✗' : '✓'} ${name}: ${fmt(r)}`)
  if (fails.length) { failed++; console.log('    FAIL: ' + fails.join('；')) }
}

// ---------- 4. P1-2 四项必修回归 ----------
console.log('\n[P1-2 必修回归] 小球 / 快段长句 / 兜底 / 守卫性能')
{
  const fastLines = (gap) => {
    const text = '春夏秋冬风花雪月山川湖海日月星辰云雨雷电'
    const lines = [0, 1, 2, 3, 4].map((i) => ({ startMs: 400 + i * 20 * gap, text }))
    const beats = [], fast = []
    for (let k = 0; k < 100; k++) { beats.push(400 + k * gap); fast.push(1) }
    return { ln: lines, rh: { beats, fast, beatPeriod: gap }, totalMs: 400 + 100 * gap + 800 }
  }
  const F = fastLines(800)
  const rFast800 = runCase('快段 20 字 × 5 句 @0.8s', { ...F })
  const fails800 = [...layoutGate(rFast800), ...physicsGate(rFast800), ...timingGateExtended(rFast800)]
  console.log(`  ${fails800.length ? '✗' : '✓'} 快段 20 字 @0.8s（支持上限）: ${fmt(rFast800)}`)
  if (fails800.length) { failed++; console.log('    FAIL: ' + fails800.join('；')) }

  const F6 = fastLines(600)
  const rFast600 = runCase('快段 20 字 × 5 句 @0.6s', { ...F6 })
  if (rFast600.dropped > 0) console.log(`  ✓ 快段 20 字 @0.6s（不支持段）: 拦截（丢字 ${rFast600.dropped} 个，无静默破片）`)
  else {
    const f6 = [...layoutGate(rFast600), ...physicsGate(rFast600), ...timingGateExtended(rFast600)]
    if (f6.length) { failed++; console.log('  ✗ 快段 20 字 @0.6s 静默破片：' + f6.join('；')) } else console.log('  ✓ 快段 20 字 @0.6s: 全门槛合格')
  }
}
{
  const mk = (starts, counts, step, fastAll) => {
    const phrase = '弹珠落片霜玻风铃月光落在旧窗台夜色慢慢白'
    const lines = starts.map((s, i) => ({ startMs: s, text: Array.from({ length: counts[i] }, (_, k) => phrase[k % phrase.length]).join('') }))
    const beats = [], fast = []
    for (let t = 0; t < 180000; t += step) { beats.push(t); fast.push(fastAll ? 1 : 0) }
    return { lines, rhythm: { beats, fast, beatPeriod: step }, totalMs: 180000 }
  }
  const cold = (opts, ln, rh, total) => {
    clearRunMemo()
    const t0 = performance.now()
    const n = buildRunNodes(ln, total, rh, opts)
    return { ms: performance.now() - t0, nodes: n }
  }
  const dense = mk([2000, 24000, 46000, 68000, 90000, 112000, 134000, 156000], [20, 20, 20, 20, 20, 20, 20, 10], 250, true)
  const sparse = mk([2000, 24000, 46000, 68000, 90000, 112000, 134000, 156000], [20, 20, 20, 20, 20, 20, 20, 10], 600, false)
  const perf = [
    ['默认档 demo 36 字', { ballRadius: 49.6, gravity: 680 }, DEMO_LINES, DEMO_RHYTHM, DEMO_TOTAL_MS, 50],
    ['sparse150 150 字 慢段', { ballRadius: 49.6, gravity: 680 }, sparse.lines, sparse.rhythm, sparse.totalMs, 300],
    ['dense150 150 字 0.25s 快段（默认参数排不下）', { ballRadius: 49.6, gravity: 680 }, dense.lines, dense.rhythm, dense.totalMs, 300],
    ['球 200 / 重力 680（排不下档位）', { ballRadius: 62, gravity: 680 }, DEMO_LINES, DEMO_RHYTHM, DEMO_TOTAL_MS, 600],
  ]
  for (const [name, opts, ln, rh, total, limit] of perf) {
    const c1 = cold(opts, ln, rh, total)
    const t0 = performance.now()
    const c2 = buildRunNodes(ln, total, rh, opts)
    const cachedMs = performance.now() - t0
    const same = JSON.stringify(c1.nodes) === JSON.stringify(c2) && c1.nodes !== c2 && (c1.nodes.length === 0 || c1.nodes[0] !== c2[0])
    const ok = c1.ms <= limit && cachedMs <= 20 && same
    console.log(`  ${ok ? '✓' : '✗'} 布局耗时 ${name}: 冷 ${c1.ms.toFixed(1)}ms（≤${limit}ms） / 命中缓存 ${cachedMs.toFixed(2)}ms（≤20ms） / 返回副本且结果一致 ${same}`)
    if (!ok) failed++
  }
}

// ---------- 5. 超范围档位（编辑器未承诺的组合）：要么被容量守卫拦截（丢字>0），要么必须满足全部质量门槛 ----------
// 绝不能出现「没有丢字但穿模/时序超标」还放出去（静默破片）。
const blocked = [
  ['球 200 / 重力 680', { ballSize: 200 }],
  ['球 260 / 重力 1400', { ballSize: 260, phy: { gravity: 1400 } }],
  ['球 160 / 重力 300', { phy: { gravity: 300 } }],
  ['快段 10 字密集', { ln: [{ startMs: 400, text: '快节奏的十个字一起落下来' }, { startMs: 8000, text: '再来一句慢点的歌词吧' }], rh: { beats: Array.from({ length: 40 }, (_, k) => 400 + k * 220), fast: Array(40).fill(1), beatPeriod: 220 } }],
]
console.log('\n[超范围档位] 校验「拦截或合格」，禁止静默破片')
for (const [name, opts] of blocked) {
  const r = runCase(name, opts)
  let status
  if (r.dropped > 0) status = `拦截（丢字 ${r.dropped} 个 → 编辑器守卫阻止预览/导出）`
  else {
    const fails = [...layoutGate(r), ...physicsGate(r), ...timingGateExtended(r)]
    if (fails.length) { failed++; status = 'FAIL 静默破片：未丢字但 ' + fails.join('；') } else status = '合格'
  }
  console.log(`  ${status.startsWith('FAIL') ? '✗' : '•'} ${name}: ${status}`)
  console.log(`      ${fmt(r)}`)
}

console.log(`\n基线 fixture: ${countChars(DEMO_LINES)} 字 / ${DEMO_TOTAL_MS / 1000}s / 球 ${DEMO_BALL_SIZE} / 重力 ${DEMO_GRAVITY} / 原始节拍 ${DEMO_RHYTHM.beats.length} 拍 / 物理 ${JSON.stringify(DEMO_PHYSICS)}`)
if (failed) {
  console.error(`\n✗ 验收失败：${failed} 项未通过`)
  process.exit(1)
}
console.log('\n✓ 验收通过')
