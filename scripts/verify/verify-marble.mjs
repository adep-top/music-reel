// 按字落片（marbleFrost）验收主脚本：纯布局 + 物理模拟，不依赖浏览器，可进 CI。
// 用法：bun run verify:marble    （失败时退出码 1）
//
// 口径（与 docs/requirements-marbleFrost.md §6 一致）：
//   布局层（硬性）：一字一片零丢字；100% 命中；片间净空 ≥10px
//   物理层（容差）：任意 240Hz 子步最大穿透 ≤2px（贴面停靠可连续多帧）；超过 2px 的帧数必须为 0
//   时序层：默认档 p100 ≤40ms、p95 ≤33ms；扩展档 p100 ≤80ms、p95 ≤50ms
import {
  runCase, layoutGate, physicsGate, timingGateDefault, timingGateExtended, compactSparse150,
  DEMO_BALL_SIZE, DEMO_GRAVITY, DEMO_LINES, DEMO_PHYSICS, DEMO_RHYTHM, DEMO_TOTAL_MS, countChars, PEN_MAX_PX,
} from './lib.mjs'
import { buildRunNodes, clearRunMemo, RAIL_GEOM } from '../../web/src/render/marbleRun.js'
import { validateMarbleInput } from '../../web/src/render/marbleLimits.js'
import { MarbleSimulation, frostRecoilOffset, FROST_RECOIL } from '../../web/src/render/marblePhysics.js'
import { FROST_FX, spawnSparkBurst, sparkPoint } from '../../web/src/render/marbleFx.js'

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

// ---------- 6. P1-3 上传歌曲验收矩阵（与 validateMarbleInput 同一份支持域口径） ----------
// 每类要么「通过布局 + 物理 + 时序（扩展档）」，要么被 validateMarbleInput 明确归类为不支持并给出原因；
// 不允许出现「校验放行但丢字 / 静默破片」，也不允许「不支持却没有解释」。
console.log('\n[P1-3 上传歌曲验收矩阵] 通过 = 扩展档全部门槛；不支持 = validateMarbleInput 明确拦截并给原因')
{
  const phrase = '弹珠落片霜玻风铃月光落在旧窗台夜色慢慢白'
  const makeLines = (starts, counts) => starts.map((s, i) => ({
    startMs: s,
    text: Array.from({ length: counts[i] }, (_, k) => phrase[k % phrase.length]).join(''),
  }))
  const makeRhythm = (totalMs, stepMs, fastAll, jitterMs = 0, seed = 1) => {
    const beats = [], fast = []
    let st = seed
    const rnd = () => { st = (st * 1103515245 + 12345) & 0x7fffffff; return st / 0x7fffffff }
    for (let t = 0; t < totalMs; t += stepMs) {
      beats.push(Math.max(0, Math.round(t + (jitterMs ? (rnd() - 0.5) * 2 * jitterMs : 0))))
      fast.push(fastAll ? 1 : 0)
    }
    return { beats, fast, beatPeriod: stepMs }
  }
  const DENSE_STARTS = [2000, 24000, 46000, 68000, 90000, 112000, 134000, 156000]
  const DENSE_COUNTS = [20, 20, 20, 20, 20, 20, 20, 10]
  const sparse150 = {
    durationMs: 180000,
    lines: makeLines(DENSE_STARTS, DENSE_COUNTS),
    rhythm: makeRhythm(180000, 600, false),
  }
  const checkPass = (name, input) => {
    const v = validateMarbleInput(input)
    if (!v.ok) {
      failed++
      console.log(`  ✗ ${name}: 校验误拦截 → ${v.errors.map((e) => e.message).join('；')}`)
      return
    }
    const r = runCase(name, { ln: input.lines, rh: input.rhythm, totalMs: input.durationMs })
    const fails = [...layoutGate(r), ...physicsGate(r), ...timingGateExtended(r)]
    console.log(`  ${fails.length ? '✗' : '✓'} ${name}: ${fmt(r)}`)
    if (fails.length) { failed++; console.log('    FAIL: ' + fails.join('；')) }
  }
  const checkBlocked = (name, input, expectCode, alsoRun = false) => {
    const v = validateMarbleInput(input)
    const codes = v.errors.map((e) => e.code)
    const hit = !v.ok && (!expectCode || codes.includes(expectCode))
    if (!hit) {
      failed++
      console.log(`  ✗ ${name}: 应被 ${expectCode} 拦截，实际 ok=${v.ok} codes=${codes.join(',') || '-'}`)
      return
    }
    let extra = ''
    if (alsoRun) {
      const r = runCase(name, { ln: input.lines, rh: input.rhythm, totalMs: input.durationMs })
      // 实测确认：不支持段确实排不下（丢字 → 容量守卫拦截），而不是校验误杀
      const reallyFails = r.dropped > 0 || [...layoutGate(r), ...physicsGate(r), ...timingGateExtended(r)].length > 0
      extra = `｜实测 ${r.nodes}/${r.chars} 字${r.dropped > 0 ? '（丢字，守卫拦截）' : ''}`
      if (!reallyFails) {
        failed++
        console.log(`  ✗ ${name}: 校验判不支持但实测全门槛通过（保守范围与实测不一致）`)
        return
      }
    }
    console.log(`  ✓ ${name}: 不支持（${codes.filter((c) => c === expectCode).length} 条 ${expectCode}）— ${v.errors[0].message}${extra}`)
  }

  // 默认档 demo 必须落在支持域内
  {
    const v = validateMarbleInput({ durationMs: DEMO_TOTAL_MS, lines: DEMO_LINES, rhythm: DEMO_RHYTHM })
    const gaps = v.stats.lines.map((l) => `L${l.li + 1}:${l.chars}字/${l.style}/${l.gapMs}ms`).join(' ')
    console.log(`  ${v.ok ? '✓' : '✗'} 默认档 demo 校验${v.ok ? '通过' : '误拦截：' + v.errors.map((e) => e.message).join('；')}（${gaps}）`)
    if (!v.ok) failed++
  }

  // 1) 慢歌代表 + 150 字满额（180s / 150 字 / 0.6s 慢拍，8 句 20×7+10）
  checkPass('慢歌 / 150 字满额（180s / 150 字 / 0.6s 慢拍）', sparse150)
  // 2) 快歌代表（180s / 150 字 / 0.4s 快拍，单句 20 字）→ 明确不支持
  checkBlocked('快歌（180s / 150 字 / 0.4s 快拍）', {
    durationMs: 180000, lines: sparse150.lines, rhythm: makeRhythm(180000, 400, true),
  }, 'E_FAST_LONG_DENSE')
  // 3) 纯钢琴（弱节拍）：30s / 36 字 / 1.2s 稀疏慢拍
  checkPass('纯钢琴（弱节拍 1.2s / 30s / 36 字）', {
    durationMs: DEMO_TOTAL_MS, lines: DEMO_LINES, rhythm: makeRhythm(DEMO_TOTAL_MS, 1200, false),
  })
  // 4) 人声清唱：30s / 36 字 / 0.8s ± 80ms 不规则慢拍（无鼓点）
  checkPass('人声清唱（0.8s±80ms 不规则慢拍 / 30s / 36 字）', {
    durationMs: DEMO_TOTAL_MS, lines: DEMO_LINES, rhythm: makeRhythm(DEMO_TOTAL_MS, 800, false, 80, 1),
  })
  // 5) 无歌词：允许（只显示背景与粒子），不算丢字
  {
    const v = validateMarbleInput({ durationMs: 30000, lines: [], rhythm: null })
    const ok = v.ok && v.stats.totalChars === 0
    console.log(`  ${ok ? '✓' : '✗'} 无歌词（30s / 0 字）: 校验${v.ok ? '通过' : '拦截'}，按 0 字放行（只显示背景与粒子）`)
    if (!ok) failed++
  }
  // 6) 单句 20 字（30s / 1 句 20 字 / 0.8s 慢拍）
  checkPass('单句 20 字（30s / 1 句 20 字 / 0.8s 慢拍）', {
    durationMs: 30000, lines: [{ startMs: 400, text: '春夏秋冬风花雪月山川湖海日月星辰云雨雷电' }], rhythm: makeRhythm(30000, 800, false),
  })
  // 7) 相邻 0.5–0.6s 慢段密集段（20 字只占 12s、句间无空档）→ 明确不支持（按行内实际字距）
  {
    const lines = [{ startMs: 400, text: '春夏秋冬风花雪月山川湖海日月星辰云雨雷电' }, { startMs: 12400, text: '再来一句慢点的歌词吧' }]
    checkBlocked('慢段密集段（20 字占 12s，约 0.6s/字）', {
      durationMs: 30000, lines, rhythm: makeRhythm(30000, 600, false),
    }, 'E_SLOW_LONG_DENSE', true)
  }
  // 8) 0.8s 快段（5 句 × 20 字 @0.8s）→ 支持上限
  {
    const gap = 800
    const lines = [0, 1, 2, 3, 4].map((i) => ({ startMs: 400 + i * 20 * gap, text: '春夏秋冬风花雪月山川湖海日月星辰云雨雷电' }))
    const beats = [], fast = []
    for (let k = 0; k < 100; k++) { beats.push(400 + k * gap); fast.push(1) }
    checkPass('0.8s 快段（5 句 × 20 字 @0.8s）', {
      durationMs: 400 + 100 * gap + 800, lines, rhythm: { beats, fast, beatPeriod: gap },
    })
  }
  // 9) 静态上限：曲长超 180s / 总字数 >150 / 单句 >20 字
  {
    const tooLong = validateMarbleInput({ durationMs: 200000, lines: DEMO_LINES, rhythm: DEMO_RHYTHM })
    const tooManyChars = validateMarbleInput({ durationMs: 180000, lines: makeLines(DENSE_STARTS, [20, 20, 20, 20, 20, 20, 20, 21]), rhythm: null })
    const tooLongLine = validateMarbleInput({ durationMs: 60000, lines: [{ startMs: 400, text: '春夏秋冬风花雪月山川湖海日月星辰云雨雷电风' }], rhythm: null })
    const ok = tooLong.errors.some((e) => e.code === 'E_DURATION_OUT')
      && tooManyChars.errors.some((e) => e.code === 'E_TOTAL_CHARS') && tooManyChars.errors.some((e) => e.code === 'E_LINE_CHARS')
      && tooLongLine.errors.some((e) => e.code === 'E_LINE_CHARS')
    console.log(`  ${ok ? '✓' : '✗'} 静态上限: 200s→${tooLong.errors.map((e) => e.code).join(',')} / 151 字→${tooManyChars.errors.map((e) => e.code).join(',')} / 单句 21 字→${tooLongLine.errors.map((e) => e.code).join(',')}`)
    if (!ok) failed++
  }
}

// ---------- 7. P1-4 拨片弹簧击退回弹（解析模型 + 物理状态输出；F 形金属架见 WebGL/2D 渲染层） ----------
{
  console.log('\n[P1-4 拨片弹簧击退回弹]')
  let ok = 0, total = 0
  const chk = (name, cond, detail = '') => {
    total++
    if (cond) { ok++; console.log(`  ✓ ${name}${detail ? '：' + detail : ''}`) } else { failed++; console.log(`  ✗ ${name}${detail ? '：' + detail : ''}`) }
  }
  // 1) 解析响应：0 时刻为 0，峰值≈PEAK，随后反向过冲（<0），1400ms 后归零，确定性可复现
  let peak = 0, peakT = 0, minV = 0, det = true
  for (let t = 0; t <= FROST_RECOIL.SETTLE_MS; t += 1) {
    const v = frostRecoilOffset(t, 1)
    if (v > peak) { peak = v; peakT = t }
    if (v < minV) minV = v
    if (t > 0 && v !== frostRecoilOffset(t, 1)) det = false
  }
  chk('击退峰值 = PEAK（样板 7.5px）', Math.abs(peak - FROST_RECOIL.PEAK) < 0.03, `${peak.toFixed(2)}px @ ${peakT}ms`)
  chk('峰值落在命中后 40–100ms', peakT >= 40 && peakT <= 100, `${peakT}ms`)
  chk('弹簧回弹有反向过冲（欠阻尼）', minV < -1.2, `最小 ${minV.toFixed(2)}px`)
  chk('t=0 / 超过 SETTLE_MS 归零', frostRecoilOffset(0, 1) === 0 && frostRecoilOffset(FROST_RECOIL.SETTLE_MS, 1) === 0 && frostRecoilOffset(-5, 1) === 0)
  chk('确定性（同输入逐毫秒一致）', det)
  chk('位移随片高比例缩放并封顶', Math.abs(frostRecoilOffset(peakT, 0.5) - peak * 0.5) < 0.03 && Math.abs(frostRecoilOffset(peakT, 5) - FROST_RECOIL.PEAK_MAX) < 0.03,
    `pk0.5=${frostRecoilOffset(peakT, 0.5).toFixed(2)}px，pk5=${frostRecoilOffset(peakT, 5).toFixed(2)}px（上限 ${FROST_RECOIL.PEAK_MAX}px < 布局净空 10px）`)
  chk('最大击退位移 < 布局最小净空 10px', FROST_RECOIL.PEAK_MAX < 10 && frostRecoilOffset(peakT, 5) < 10)

  // 2) 物理状态：state() 保持静态 OBB（x/y 不偏移，穿透/时序口径不变），recoil 单独给出；命中 70ms 达峰、1500ms 复位
  clearRunMemo()
  const nodes = buildRunNodes(DEMO_LINES, DEMO_TOTAL_MS, DEMO_RHYTHM, { ballRadius: (DEMO_BALL_SIZE / 2) * 0.62, gravity: DEMO_GRAVITY })
  const sim = new MarbleSimulation({ nodes, ballRadius: (DEMO_BALL_SIZE / 2) * 0.62, runStyle: true, ...DEMO_PHYSICS })
  const t0 = nodes[0].tMs
  sim.advanceTo(t0)
  sim.advanceTo(t0 + 70)
  const stPeak = sim.state()
  const p0 = stPeak.paddles[0]
  chk('命中 +70ms 首片沿背面法线击退', p0.recoil > 6.5 && p0.recoil <= FROST_RECOIL.PEAK_MAX, `recoil ${p0.recoil.toFixed(2)}px`)
  chk('物理姿态不偏移（静态 OBB 验收口径不变）', p0.x === nodes[0].wx && p0.y === nodes[0].wy && p0.angle === nodes[0].tilt)
  chk('state.recoil 与解析模型一致', Math.abs(p0.recoil - frostRecoilOffset(sim.simMs - nodes[0].hitAtMs, 1)) < 1e-9, `simMs-hitAt=${(sim.simMs - nodes[0].hitAtMs).toFixed(2)}ms` )
  sim.advanceTo(t0 + FROST_RECOIL.SETTLE_MS + 100)
  chk('SETTLE 后回弹复位为 0', sim.state().paddles[0].recoil === 0)
  chk('所有拨片击退位移始终 ≤ 上限', sim.state().paddles.every((p) => Math.abs(p.recoil || 0) <= FROST_RECOIL.PEAK_MAX + 1e-9))

  // 3) 球停在拨片上（长句间停顿 runWait）时渲染偏移随片一起动，避免视觉穿插
  {
    const sp = compactSparse150()
    clearRunMemo()
    const n2 = buildRunNodes(sp.lines, sp.totalMs, sp.rhythm, { ballRadius: (DEMO_BALL_SIZE / 2) * 0.62, gravity: DEMO_GRAVITY })
    const sim2 = new MarbleSimulation({ nodes: n2, ballRadius: (DEMO_BALL_SIZE / 2) * 0.62, runStyle: true, ...DEMO_PHYSICS })
    const s0 = n2[0].tMs
    sim2.advanceTo(s0)
    sim2.advanceTo(s0 + 70)
    const st2 = sim2.state()
    const br = st2.ballRecoil || { dx: 0, dy: 0 }
    const exp = st2.paddles[0].recoil
    const along = br.dx * (-Math.sin(n2[0].tilt)) + br.dy * Math.cos(n2[0].tilt)
    chk('球停在拨片上时 ballRecoil 跟随击退位移', sim2.runWait && Math.abs(along - exp) < 1e-6 && Math.abs(exp) > 5,
      `ballRecoil=(${br.dx.toFixed(2)}, ${br.dy.toFixed(2)}) 对应 recoil ${exp.toFixed(2)}px`)
  }
  console.log(`  ${ok}/${total} 项通过`)
}

// ---------- 8. P1-7 金属轨道支架 + 烟雾尾迹 + 拨片碰撞火花 ----------
{
  console.log('\n[P1-7 轨道支架 / 烟雾尾迹 / 火花粒子]')
  let ok = 0, total = 0
  const chk = (name, cond, detail = '') => {
    total++
    if (cond) { ok++; console.log(`  ✓ ${name}${detail ? '：' + detail : ''}`) } else { failed++; console.log(`  ✗ ${name}${detail ? '：' + detail : ''}`) }
  }
  clearRunMemo()
  const R = (DEMO_BALL_SIZE / 2) * 0.62
  const nodes = buildRunNodes(DEMO_LINES, DEMO_TOTAL_MS, DEMO_RHYTHM, { ballRadius: R, gravity: DEMO_GRAVITY })
  const railNodes = nodes.filter((n) => n.rail)
  chk('demo 生成固定轨道支架（不改变拨片/字数）', railNodes.length >= 1 && nodes.length === countChars(DEMO_LINES), `${railNodes.length} 个轨道，节点 ${nodes.map((n, i) => (n.rail ? i : -1)).filter((i) => i >= 0).join('/')}`)
  chk('轨道几何遵守 RAIL_GEOM 尺寸与最小净空', railNodes.every((n) => {
    const rg = n.rail.geom
    return rg.cw >= 24 && rg.ch >= 6 && rg.cw === Math.max(24, Math.round(RAIL_GEOM.CW * R / RAIL_GEOM.REF_R)) && rg.ch === Math.max(6, Math.round(RAIL_GEOM.CH * R / RAIL_GEOM.REF_R))
  }), `cw×ch = ${railNodes[0]?.rail.geom.cw}×${railNodes[0]?.rail.geom.ch}，MIN_CLEAR ${RAIL_GEOM.MIN_CLEAR}px`)
  // 轨道与所有拨片中心（按半径+半片高近似）保持净空：至少不压在拨片中心上、且位于画面内
  const railClearOk = railNodes.every((n) => {
    const rl = n.rail
    return rl.wx > 20 && rl.wx < 1060 && rl.wy > 100 && rl.wy < 3200
      && nodes.every((m, j) => j === rl.nodeIndex || Math.hypot(rl.wx - m.wx, rl.wy - m.wy) > (m.geom?.ch || 28) * 0.5 + rl.geom.ch * 0.5 + RAIL_GEOM.MIN_CLEAR - 2)
  })
  chk('轨道在墙面画幅内且不压住拨片', railClearOk)
  chk('轨道固定在墙面（无 recoil 字段、tilt 允许顶棚式 ±π）', railNodes.every((n) => n.rail.recoil === undefined && Math.abs(n.rail.tilt) <= Math.PI + 1e-6))

  // 物理：所有轨道都被球撞到，球撞轨道后折向下一片拨片，拨片仍 36/36 命中并按节拍
  const sim = new MarbleSimulation({ nodes, ballRadius: R, swing: 4, runStyle: true, ...DEMO_PHYSICS })
  sim.advanceTo(DEMO_TOTAL_MS + 300)
  const railHits = sim.railHits || []
  chk('每个轨道在一次模拟中都被命中', railHits.length === railNodes.length && railNodes.every((n) => railHits.some((h) => h.index === n.rail.nodeIndex)),
    `${railHits.length}/${railNodes.length}：${railHits.map((h) => `${h.index}@${Math.round(h.tMs)}ms`).join(' ')}`)
  const hitTimingOk = nodes.every((n, i) => sim.hits[i] && Math.abs(sim.hits[i].tMs - n.tMs) <= 40)
  chk('加入轨道后全部拨片仍命中且时序 ≤40ms', sim.hits.length === nodes.length && hitTimingOk,
    `命中 ${sim.hits.length}/${nodes.length}，max ${Math.max(...nodes.map((n, i) => Math.abs((sim.hits[i]?.tMs ?? 9e9) - n.tMs))).toFixed(1)}ms`)
  const orderOk = railHits.every((h) => {
    const prevHit = sim.hits[h.index - 1]
    const nodeHit = sim.hits[h.index]
    return !prevHit || !nodeHit || (h.tMs > prevHit.tMs && h.tMs < nodeHit.tMs)
  })
  chk('轨道命中时刻位于上一片与目标片之间（先撞轨道再落到拨片）', orderOk)
  const fixedOk = sim.rails.every((r, i) => {
    const p = r.body.getPosition()
    const rl = railNodes.find((n) => n.rail.nodeIndex === r.nodeIndex).rail
    return Math.abs(p.x - rl.wx) < 1e-6 && Math.abs(p.y - rl.wy) < 1e-6 && Math.abs(r.body.getAngle() - rl.tilt) < 1e-9
  })
  chk('轨道物理体受击后零位移（不退、不回弹）', fixedOk && sim.rails.length === railNodes.length)

  // 烟雾尾迹采样：确定性记录、时间单调、覆盖飞行段
  const trail = sim.trail || []
  let mono = trail.length > 2
  for (let i = 1; i < trail.length; i++) if (trail[i].t < trail[i - 1].t - 1e-6) mono = false
  chk('烟雾尾迹采样非空、时间单调、覆盖球飞行', trail.length > 80 && mono && trail.some((p) => p.t > DEMO_TOTAL_MS * 0.5),
    `${trail.length} 点，t ${Math.round(trail[0]?.t)}–${Math.round(trail[trail.length - 1]?.t)}ms`)
  chk('尾迹寿命常量 < 1.2s 且采样有界', FROST_FX.SMOKE_LIFE > 500 && FROST_FX.SMOKE_LIFE < 1200 && trail.length <= FROST_FX.TRAIL_KEEP)

  // 火花：确定性、从背面（局部 +y）迸发、四散、随重力下落、落地前淡出
  const h0 = sim.hits[5]
  const pose0 = sim.state().paddles[5]
  const geom0 = sim.geoms[5]
  const b1 = spawnSparkBurst(h0, pose0, geom0, R)
  const b2 = spawnSparkBurst(h0, pose0, geom0, R)
  chk('火花爆发确定性（同命中同参数逐粒子一致）', JSON.stringify(b1) === JSON.stringify(b2) && b1.length === FROST_FX.SPARK_COUNT)
  const nx = -Math.sin(pose0.angle), ny = Math.cos(pose0.angle), tx = Math.cos(pose0.angle), ty = Math.sin(pose0.angle)
  const originOk = b1.every((p) => ((p.x0 - pose0.x) * nx + (p.y0 - pose0.y) * ny) >= (geom0.ch || 28) / 2 + 0.4)
  const backDot = b1.map((p) => p.vx * nx + p.vy * ny)
  const backVelOk = backDot.every((v) => v > 0) && backDot.reduce((a, v) => a + v, 0) / backDot.length > 90
  chk('火花从拨片背面迸发并朝背面外喷', originOk && backVelOk)
  const spreadOk = b1.some((p) => p.vx > 0) && b1.some((p) => p.vx < 0) && b1.every((p) => p.life > 400 && p.life <= FROST_FX.SPARK_LIFE_MAX)
  chk('火花四散（左右方向都有）且寿命在 (0, 1.45s]', spreadOk, `life ${Math.min(...b1.map((p) => p.life)).toFixed(0)}–${Math.max(...b1.map((p) => p.life)).toFixed(0)}ms`)
  // 重力下落：同一粒子末段 y 低于初段（取竖屏平放姿态，背面法线朝下，vy 向下 + 重力）
  const pG = b1[0]
  const a1 = sparkPoint(pG, 0.15, FROST_FX.SPARK_GRAVITY)
  const a2 = sparkPoint(pG, 0.45, FROST_FX.SPARK_GRAVITY)
  const vy1 = (a2.y - a1.y) / 0.3, vy0 = pG.vy + FROST_FX.SPARK_GRAVITY * 0.15
  chk('火花随重力加速下落', !a1.dead && !a2.dead && vy1 > vy0 + 50, `vy(0.15s)=${vy0.toFixed(0)} → 平均 ${vy1.toFixed(0)}px/s`)
  const aEnd = sparkPoint(pG, pG.life / 1000 - 0.001, FROST_FX.SPARK_GRAVITY)
  const aDead = sparkPoint(pG, pG.life / 1000 + 0.001, FROST_FX.SPARK_GRAVITY)
  chk('火花在寿命结束前淡出、不会落到地面后继续存在', aEnd.alpha < 0.12 && aDead.dead && aDead.alpha === 0, `末段 alpha ${aEnd.alpha.toFixed(3)} → 0`)
  const purple = b1.filter((p) => p.hue > 260 && p.hue < 310).length
  chk('主色为紫粉（少量青蓝点缀）', purple >= b1.length * 0.7, `紫粉 ${purple}/${b1.length}`)
  console.log(`  ${ok}/${total} 项通过`)
}

{
  // P1-8 单字念白 / 拨片旁文字：命中事件携带对应拨片文字，逐字与节点一致，供预览与离线导出排入念白
  console.log('\n[P1-8 单字念白 / 拨片旁文字]')
  let ok = 0, total = 0
  const chk = (name, cond, detail = '') => { total++; if (cond) ok++; console.log(`  ${cond ? '✓' : '✗'} ${name}${detail ? '：' + detail : ''}`); if (!cond) failed++ }
  const { firstChar } = await import('../../web/src/render/voice.js')
  clearRunMemo()
  const R8 = (DEMO_BALL_SIZE / 2) * 0.62
  const nodes8 = buildRunNodes(DEMO_LINES, DEMO_TOTAL_MS, DEMO_RHYTHM, { ballRadius: R8, gravity: DEMO_GRAVITY })
  const sim = new MarbleSimulation({ nodes: nodes8, ballRadius: R8, swing: 4, runStyle: true, ...DEMO_PHYSICS })
  sim.advanceTo(DEMO_TOTAL_MS + 300)
  const nodes = nodes8
  const textOk = sim.hits.length === nodes.length && sim.hits.every((h) => h.text && h.text === nodes[h.index].text)
  const firstOk = sim.hits.every((h) => firstChar(h.text) === Array.from(String(h.text).replace(/\s/g, ''))[0])
  const chars = new Set(sim.hits.map((h) => firstChar(h.text)))
  chk('每次命中事件携带对应拨片的歌词字', textOk, `${sim.hits.length}/${nodes.length}，如 #${sim.hits[2].index}「${sim.hits[2].text}」`)
  chk('念白取字规则：去掉空白后的首字，与旁字一致', firstOk && chars.size >= 10, `不同字 ${chars.size} 个（同字复用同一发音缓存）`)
  chk('旁字仍是拨片对应文字（文字数据未改、仅改渲染位置）', nodes.every((n, i) => n.text === DEMO_LINES.flatMap((l) => Array.from(l.text.replace(/\s/g, '')))[i]))
  console.log(`  ${ok}/${total} 项通过`)
}

{
  // P1-4 多频段节拍分析：确定性合成夹具（钢琴慢快慢 / 人声清唱 / 鼓点+钢琴 / 纯低鼓 / 高频补漏 / 平稳氛围曲）
  console.log('\n[P1-4 多频段节拍分析]')
  let ok = 0, total = 0
  const chk = (name, cond, detail = '') => { total++; if (cond) ok++; console.log(`  ${cond ? '✓' : '✗'} ${name}${detail ? '：' + detail : ''}`); if (!cond) failed++ }
  const { analyzeRhythm, clearRunMemo: clearMemo4 } = await import('../../web/src/render/marbleRun.js')
  const { buildRhythmFixtures, RHYTHM_FIXTURE_SR } = await import('./fixtures/rhythm-fixtures.mjs')
  const fixtures = buildRhythmFixtures()
  let allSorted = true, allPeriod = true
  for (const f of fixtures) {
    const r1 = analyzeRhythm(f.sig, RHYTHM_FIXTURE_SR)
    const r2 = analyzeRhythm(f.sig, RHYTHM_FIXTURE_SR)
    const det = JSON.stringify(r1) === JSON.stringify(r2)
    const n = r1.beats.length
    const sorted = r1.beats.every((t, i) => i === 0 || t > r1.beats[i - 1])
    allSorted = allSorted && sorted
    allPeriod = allPeriod && r1.beatPeriod >= 160 && r1.beatPeriod <= 1300 && r1.fast.length === n
    const cntOk = n >= (f.expect.minBeats ?? 0) && n <= f.expect.maxBeats
    const fastCnt = r1.fast.filter(Boolean).length
    const fastOk = f.expect.fast === 'some' ? fastCnt >= 1 : f.expect.fast === 'none' ? fastCnt === 0 : true
    const fbOk = f.expect.fallbackEmpty ? n <= 2 : true
    chk(f.name, det && cntOk && fastOk && fbOk, `beats=${n}（期望 ${f.expect.minBeats ?? 0}–${f.expect.maxBeats}）fast=${fastCnt} period=${r1.beatPeriod}ms`)
  }
  chk('节拍表严格递增、fast 与 beats 等长、beatPeriod ∈ [160,1300]ms', allSorted && allPeriod)
  // 补漏夹具：全频带 legacy 单独拾取为 0 拍，靠低/中/高频融合补回 ≥4 拍
  const hiFx = fixtures.find((f) => f.name.includes('多频段补漏'))
  const rHi = analyzeRhythm(hiFx.sig, RHYTHM_FIXTURE_SR)
  chk('稳态低频铺底 + 高频起音：多频段融合补漏 ≥4 拍', rHi.beats.length >= 4 && rHi.beats.length <= 7, `beats=${rHi.beats.length}`)
  console.log(`  ${ok}/${total} 项通过`)
}

console.log(`\n基线 fixture: ${countChars(DEMO_LINES)} 字 / ${DEMO_TOTAL_MS / 1000}s / 球 ${DEMO_BALL_SIZE} / 重力 ${DEMO_GRAVITY} / 原始节拍 ${DEMO_RHYTHM.beats.length} 拍 / 物理 ${JSON.stringify(DEMO_PHYSICS)}`)
if (failed) {
  console.error(`\n✗ 验收失败：${failed} 项未通过`)
  process.exit(1)
}
console.log('\n✓ 验收通过')
