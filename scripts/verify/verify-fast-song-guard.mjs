// P2-41「快歌长句被拦时的可读提示 + 一键缓解」回归（v3.60）。
// 不动物理子步 / 时序门槛 / 容量守卫门限；只断言守卫层契约：
//   1) 超域必出可读提示（主文案含具体数字 + 动作入口），技术码只进折叠诊断详情；
//   2) 自动拆句守字序、不丢字、不改文字，拆后重跑校验通过；
//   3) 校验层与容量守卫口径一致：同一输入同一结论（校验拒 ↔ 排布丢字；校验过 ↔ 一字一片）。
// 用法：bun run verify:fast-song-guard
import { validateMarbleInput, autoRepairLines, guardVerdict, countLineChars, MARBLE_LIMITS, GUARD_ACTION, bpmFromPeriod } from '../../web/src/render/marbleLimits.js'
import { runCase, countChars, DEMO_LINES, DEMO_RHYTHM, DEMO_TOTAL_MS } from './lib.mjs'

const phrase = '弹珠落片霜玻风铃月光落旧窗台夜色白温柔'
const KNOWN_CODES = new Set(['E_DURATION_UNKNOWN', 'E_DURATION_OUT', 'E_TOTAL_CHARS', 'E_LINE_CHARS', 'E_FAST_LONG_DENSE', 'E_FAST_SHORT_DENSE', 'E_SLOW_DENSE', 'E_SLOW_LONG_DENSE'])

let fail = 0
function ok(cond, msg) {
  if (cond) console.log(`  ✓ ${msg}`)
  else { fail++; console.error(`  ✗ ${msg}`) }
}

// 连续多句快歌夹具：lines 各 charsPerLine 字，节拍步长 gapMs，全 fast；歌曲总时长 durMs（≥30s）。
function fastFixture(gapMs, lines, charsPerLine, startMs = 400, durMs = 45000) {
  const ln = []
  for (let i = 0; i < lines; i++) {
    const text = Array.from({ length: charsPerLine }, (_, k) => phrase[(i * charsPerLine + k) % phrase.length]).join('')
    ln.push({ startMs: startMs + i * charsPerLine * gapMs, text })
  }
  const beats = [], fast = []
  for (let t = startMs; t < durMs - 200; t += gapMs) { beats.push(Math.round(t)); fast.push(1) }
  return { lines: ln, rhythm: { beats, fast, beatPeriod: gapMs }, totalMs: durMs }
}

// 可修复夹具：慢起、长句（11 字）按 700ms 拍落在有间隔的 verses 上；校验判长句偏密，可拆成 6/5 短句。
function repairableFixture() {
  const starts = [400, 9000, 18000]
  const gap = 700
  const ln = starts.map((s, i) => ({ startMs: s, text: Array.from({ length: 11 }, (_, k) => phrase[(i * 11 + k) % phrase.length]).join('') }))
  const beats = [], fast = []
  for (let t = 400; t < 45000 - 200; t += gap) { beats.push(Math.round(t)); fast.push(1) }
  return { lines: ln, rhythm: { beats, fast, beatPeriod: gap }, totalMs: 45000 }
}

function charMultiset(lines) {
  const m = new Map()
  for (const l of lines) for (const ch of Array.from(String(l.text || '').replace(/\s/g, ''))) m.set(ch, (m.get(ch) || 0) + 1)
  return m
}

console.log('\n[1] 超域必出可读提示（含数字 + 动作入口），技术码不进主文案')
for (const [label, gap] of [['375ms（≈160BPM）', 375], ['250ms（≈240BPM）', 250]]) {
  const f = fastFixture(gap, 4, 11)
  const v = validateMarbleInput({ durationMs: f.totalMs, lines: f.lines, rhythm: f.rhythm })
  const verdict = guardVerdict(v)
  console.log(`\n  · ${label} 校验 ok=${v.ok}，动作=${verdict.action}`)
  ok(!v.ok, '超域被校验拦截')
  ok(verdict.headline && verdict.reason && verdict.suggestion, '主文案（归因 + 建议）非空')
  ok(/\d/.test(verdict.reason), '归因含具体数字（字间隔 / 句长 / 字数）')
  ok(Object.values(GUARD_ACTION).includes(verdict.action), `动作入口合法（${verdict.action}）`)
  ok(KNOWN_CODES.has(verdict.detail?.code), `诊断码归类已知（${verdict.detail?.code}）`)
  const code = verdict.detail?.code || ''
  ok(!verdict.headline.includes(code) && !verdict.reason.includes(code) && !verdict.suggestion.includes(code), '技术码不出现在主文案（仅进折叠详情）')
  ok(verdict.action === GUARD_ACTION.PURE, `密度极限档动作指向纯音乐（${verdict.action}）`)
  console.log(`    归因：${verdict.reason}`)
  console.log(`    建议：${verdict.suggestion}`)
}

console.log('\n[2] 自动拆句：守字序、不丢字、不改文字，拆后校验通过')
const rep = repairableFixture()
const v0 = validateMarbleInput({ durationMs: rep.totalMs, lines: rep.lines, rhythm: rep.rhythm })
console.log(`  · 拆前 ok=${v0.ok}，codes=${v0.errors.map((e) => e.code).join(',')}`)
ok(!v0.ok, '拆前长句被判超域')
const repair = autoRepairLines({ durationMs: rep.totalMs, lines: rep.lines, rhythm: rep.rhythm })
console.log(`  · 拆后 ok=${repair.ok}，改动=${repair.changed}，拆出 ${repair.repairs.length} 句`)
ok(repair.changed, '确实执行了拆句')
const beforeChars = countChars(rep.lines)
const afterChars = countChars(repair.lines)
ok(afterChars === beforeChars, `字数守恒（${beforeChars} → ${afterChars}，不丢字）`)
const mb = charMultiset(rep.lines), ma = charMultiset(repair.lines)
let multisetSame = mb.size === ma.size
for (const [ch, n] of mb) if (ma.get(ch) !== n) multisetSame = false
ok(multisetSame, '字符多重集一致（不改文字内容）')
// 守字序：原句前 N 字按序出现在拆后文本流中
const beforeStream = rep.lines.map((l) => l.text).join('')
const afterStream = repair.lines.map((l) => l.text).join('')
ok(afterStream === beforeStream, '字符顺序与内容完全一致（只加断点）')
ok(repair.ok, '拆后重跑校验通过')
for (const l of repair.lines) {
  const n = countLineChars(l.text)
  ok(n <= MARBLE_LIMITS.autoSplitMaxChars, `短句 ≤${MARBLE_LIMITS.autoSplitMaxChars} 字（实测 ${n}）`)
}

console.log('\n[3] 校验层 × 容量守卫口径一致性')
const consistency = []
// 基线 demo：校验过 ↔ 一字一片
const demoRun = runCase('demo', { ln: DEMO_LINES, rh: DEMO_RHYTHM, totalMs: DEMO_TOTAL_MS })
const demoV = validateMarbleInput({ durationMs: DEMO_TOTAL_MS, lines: DEMO_LINES, rhythm: DEMO_RHYTHM })
consistency.push({ label: 'demo 基线', validatorOk: demoV.ok, nodes: demoRun.nodes, chars: demoRun.chars, dropped: demoRun.dropped })
ok(demoV.ok && demoRun.dropped === 0, `demo 校验过且一字一片（${demoRun.nodes}/${demoRun.chars}）`)
// 密度极限夹具：校验拒 ↔ 容量守卫丢字
for (const [label, gap] of [['375ms', 375], ['250ms', 250]]) {
  const f = fastFixture(gap, 4, 11)
  const v = validateMarbleInput({ durationMs: f.totalMs, lines: f.lines, rhythm: f.rhythm })
  const r = runCase(label, { ln: f.lines, rh: f.rhythm, totalMs: f.totalMs })
  consistency.push({ label, validatorOk: v.ok, nodes: r.nodes, chars: r.chars, dropped: r.dropped })
  ok(!v.ok && r.dropped === r.chars, `${label} 校验拒且排布全弃（${r.nodes}/${r.chars}，无静默破片）`)
}
// 拆后排布：一字一片、命中时序 ≤40ms（现有硬门槛，不自创口径）
const repRun = runCase('repair', { ln: repair.lines, rh: rep.rhythm, totalMs: rep.totalMs })
consistency.push({ label: '拆后可修复档', validatorOk: repair.ok, nodes: repRun.nodes, chars: repRun.chars, dropped: repRun.dropped, hits: repRun.hits, maxMs: repRun.hitTiming.max, p95Ms: repRun.hitTiming.p95, minGapPx: repRun.minGap, overTolFrames: repRun.penetration.overTolFrames })
ok(repRun.dropped === 0, `拆后一字一片（${repRun.nodes}/${repRun.chars}）`)
ok(repRun.hits === repRun.chars, `拆后片片必撞（命中 ${repRun.hits}/${repRun.chars}）`)
ok(repRun.hitTiming.max <= 40, `拆后命中时序 ≤40ms（max ${repRun.hitTiming.max}ms，P95 ${repRun.hitTiming.p95}ms）`)
ok(repRun.penetration.overTolFrames === 0, '无超容差（>2px）穿透帧')

console.log('\n[4] 度量口径')
console.log(`  BPM@375ms=${bpmFromPeriod(375)}，BPM@250ms=${bpmFromPeriod(250)}`)
console.table(consistency)

if (fail) { console.error(`\n✗ verify:fast-song-guard 失败 ${fail} 项`); process.exit(1) }
console.log('\n✓ verify:fast-song-guard 通过')
