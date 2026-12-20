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

// ---------- 2. P0 已验证档位（编辑器当前开放的组合） ----------
const verified = [
  ['球 150 / 重力 680', { ballSize: 150 }],
  ['球 155 / 重力 680', { ballSize: 155 }],
  ['球 160 / 重力 690', { phy: { gravity: 690 } }],
  ['球 160 / 重力 700', { phy: { gravity: 700 } }],
  ['球 160 / 重力 710', { phy: { gravity: 710 } }],
  ['球 160 / 重力 720', { phy: { gravity: 720 } }],
  ['球 155 / 重力 710', { ballSize: 155, phy: { gravity: 710 } }],
]
console.log('\n[已验证档位] 默认档全部门槛')
for (const [name, opts] of verified) {
  const r = runCase(name, opts)
  const fails = [...layoutGate(r), ...physicsGate(r), ...timingGateDefault(r)]
  console.log(`  ${fails.length ? '✗' : '✓'} ${name}: ${fmt(r)}`)
  if (fails.length) { failed++; console.log('    FAIL: ' + fails.join('；')) }
}

// ---------- 3. 已知超范围档位（P0 不放行）：要么被容量守卫拦截（丢字>0），要么必须满足全部质量门槛 ----------
// 绝不能出现「没有丢字但穿模/时序超标」还放出去（静默破片）。
const blocked = [
  ['球 200', { ballSize: 200 }],
  ['球 120', { ballSize: 120 }],
  ['重力 600', { phy: { gravity: 600 } }],
  ['重力 900', { phy: { gravity: 900 } }],
  ['无节拍兜底', { rh: null }],
  ['快段 10 字密集', { ln: [{ startMs: 400, text: '快节奏的十个字一起落下来' }, { startMs: 8000, text: '再来一句慢点的歌词吧' }], rh: { beats: Array.from({ length: 40 }, (_, k) => 400 + k * 220), fast: Array(40).fill(1), beatPeriod: 220 } }],
  ['球 150 / 重力 720（跨界组合）', { ballSize: 150, phy: { gravity: 720 } }],
]
console.log('\n[已知超范围档位] 校验「拦截或合格」，禁止静默破片')
const records = []
for (const [name, opts] of blocked) {
  const r = runCase(name, opts)
  let status
  if (r.dropped > 0) {
    status = `拦截（丢字 ${r.dropped} 个 → 编辑器守卫阻止预览/导出）`
  } else {
    const fails = [...layoutGate(r), ...physicsGate(r), ...timingGateExtended(r)]
    if (fails.length) {
      failed++
      status = 'FAIL 静默破片：未丢字但 ' + fails.join('；')
    } else status = '合格'
  }
  console.log(`  ${status.startsWith('FAIL') ? '✗' : '•'} ${name}: ${status}`)
  console.log(`      ${fmt(r)}`)
  records.push({ name, ...r, status })
}

console.log(`\n基线 fixture: ${countChars(DEMO_LINES)} 字 / ${DEMO_TOTAL_MS / 1000}s / 球 ${DEMO_BALL_SIZE} / 重力 ${DEMO_GRAVITY} / 原始节拍 ${DEMO_RHYTHM.beats.length} 拍`)
if (failed) {
  console.error(`\n✗ 验收失败：${failed} 项未通过`)
  process.exit(1)
}
console.log('\n✓ 验收通过')