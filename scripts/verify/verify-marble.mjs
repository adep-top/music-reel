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
import { buildRunNodes, clearRunMemo } from '../../web/src/render/marbleRun.js'
import { validateMarbleInput } from '../../web/src/render/marbleLimits.js'
import { MarbleSimulation, frostRecoilOffset, FROST_RECOIL } from '../../web/src/render/marblePhysics.js'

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

console.log(`\n基线 fixture: ${countChars(DEMO_LINES)} 字 / ${DEMO_TOTAL_MS / 1000}s / 球 ${DEMO_BALL_SIZE} / 重力 ${DEMO_GRAVITY} / 原始节拍 ${DEMO_RHYTHM.beats.length} 拍 / 物理 ${JSON.stringify(DEMO_PHYSICS)}`)
if (failed) {
  console.error(`\n✗ 验收失败：${failed} 项未通过`)
  process.exit(1)
}
console.log('\n✓ 验收通过')
