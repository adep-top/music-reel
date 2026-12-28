// P2-73 纸墙碰撞点 ↔ 真实拍点一一对应（v3.109）
// 背景：toDropBeats 曾为每一拍虚构「半拍 / 十六分」候选点，并给半拍一个拍号推出来的起音强度；
// selectHits 在慢歌默认 half 密度下照单全收 → 音乐只响一下，小球在正拍和半拍各碰一次，
// 其中半拍那一下在音频里没有对应的音（真机反馈「响一次、弹两次」）。
// 本门禁锁死：网格只能有真实拍点，碰撞点必须逐个落在拍点上，且旧 half/quarter 配置退化成每拍一碰。
import { buildDropData, DENSITY_OPTIONS, DROP_BEAT_MIN_GAP } from '../../web/src/render/mdPlan.js'
import { selectHits } from '../../public/marble-drop/js/level.js'

let failed = 0
let ok = 0
const chk = (name, cond, detail = '') => {
  if (cond) { ok++; console.log(`  ✓ ${name}${detail ? `  ${detail}` : ''}`) }
  else { failed++; console.log(`  ✗ ${name}${detail ? `  ${detail}` : ''}`) }
}

const DEMO_LYRICS = [
  { startMs: 400, text: '月光落在旧窗台' },
  { startMs: 6000, text: '风把思念轻轻吹来' },
  { startMs: 13200, text: '夜色慢慢白' },
  { startMs: 17600, text: '雨滴敲醒沉睡的街' },
  { startMs: 22800, text: '月光还是那么温柔' },
]
const DEMO_RHYTHM = {
  version: 1,
  beats: [410, 1210, 2010, 2810, 3620, 4300, 4500, 5210, 6010, 6810, 7610, 8410, 9210, 10010, 10810, 11620, 12410, 13210, 14010, 14810, 15610, 16410, 17210, 17610, 17850, 18090, 18330, 18580, 18800, 19050, 19290, 19530, 19770, 20010, 20260, 20490, 20730, 20970, 21210, 21450, 21690, 21930, 22170, 22810, 23610, 24410, 25210, 26010, 26820, 27610, 28410, 29210],
  fast: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  beatPeriod: 790,
}
const nearBeat = (hits, beats) => hits.map((h) => Math.min(...beats.map((b) => Math.abs(b - h.t))))

function runCase(name, { beats, lines, durationMs, density = null }) {
  const rhythm = { version: 1, beats, fast: beats.map(() => 0), beatPeriod: 700 }
  const built = buildDropData({ title: 't', durationMs, lines, rhythm, seed: 1 })
  if (density) for (const s of built.plan.sections) s.density = density
  const hits = selectHits(built.plan, built.beats, built.lyrics)
  const d = nearBeat(hits, built.beats.beats)
  const maxD = d.length ? Math.max(...d) : 0
  const everyBeat = built.beats.beats.every((b) => hits.some((h) => Math.abs(h.t - b) <= 0.025))
  chk(`${name}：每个碰撞点都落在真实拍点上（≤25ms）`, maxD <= 0.025, `hits=${hits.length} max=${(maxD * 1000).toFixed(0)}ms`)
  chk(`${name}：每个拍点都有一次碰撞（没有空响的音）`, everyBeat, `beats=${built.beats.beats.length} hits=${hits.length}`)
  chk(`${name}：网格不含虚构半拍/十六分点`, built.beats.grid.every((p) => p.level === 0), `grid=${built.beats.grid.length}`)
  return { hits, built, maxD }
}

console.log('纸墙碰撞点 ↔ 真实拍点（v3.109）')
runCase('示例曲（慢段+快段）', { beats: DEMO_RHYTHM.beats, lines: DEMO_LYRICS, durationMs: 30000 })
runCase('慢歌 60BPM', { beats: Array.from({ length: 16 }, (_, i) => 500 + i * 1000), lines: [{ startMs: 500, text: '一二三四五六七八' }], durationMs: 16000 })
runCase('快歌 250ms 连击', { beats: Array.from({ length: 24 }, (_, i) => 300 + i * 250), lines: [{ startMs: 300, text: '快歌一句十二个字' }], durationMs: 6500 })

// 旧配置：half/quarter 必须退化成每拍一碰，不能复活空碰
for (const legacy of ['half', 'quarter']) {
  const b = Array.from({ length: 12 }, (_, i) => 400 + i * 900)
  const r = runCase(`旧配置 density=${legacy}`, { beats: b, lines: [{ startMs: 400, text: '旧配置也每拍一碰' }], durationMs: 12000, density: legacy })
  const beatOnly = buildDropData({ title: 't', durationMs: 12000, lines: [{ startMs: 400, text: '旧配置也每拍一碰' }], rhythm: { version: 1, beats: b, fast: b.map(() => 0), beatPeriod: 900 }, seed: 1 })
  for (const s of beatOnly.plan.sections) s.density = 'beat'
  const ref = selectHits(beatOnly.plan, beatOnly.beats, beatOnly.lyrics)
  chk(`旧配置 ${legacy} 与「每拍一碰」逐点一致`, JSON.stringify(r.hits.map((h) => h.t)) === JSON.stringify(ref.map((h) => h.t)), `n=${r.hits.length}`)
}

chk('密度选项不再提供 half/quarter', !DENSITY_OPTIONS.some((o) => o.key === 'half' || o.key === 'quarter'), DENSITY_OPTIONS.map((o) => o.key).join(','))

// v3.111：器乐曲（长音空档 + 十六分快跑）——以前按中位拍插值补空档，补出来的点音频里没有起音，
// 钢琴曲实测 18.7% 的碰撞落在离任何真实音节 >150ms 的位置（真机反馈「球撞的点没声音」）。
// v3.112：密集音节也不再抽稀——真机反馈「有的音响起时球在空中」，钢琴十六分跑动整段被合并掉了。
// 现在口径：每个真实起音都有一个碰撞点（长空档留空是唯一允许的「没撞」）。
{
  // 90..3030 稀疏；3800→4550 有 750ms 长音空档；6790..7570 是 130ms 的十六分快跑
  const beats = [90, 520, 780, 1570, 2020, 2320, 2770, 3030, 3800, 4550, 6050, 6790, 6920, 7050, 7180, 7310, 7440, 7570, 8300]
  const raw = beats.map((b) => b / 1000)
  const rhythm = { version: 2, beats, fast: beats.map(() => 0), beatPeriod: 330, strength: beats.map(() => 0.5) }
  const built = buildDropData({ title: 't', durationMs: 9000, lines: [], rhythm, seed: 1 })
  const hits = selectHits(built.plan, built.beats, built.lyrics)
  const maxD = Math.max(...hits.map((h) => Math.min(...raw.map((b) => Math.abs(b - h.t)))))
  chk('器乐曲：每个碰撞点都落在音频真实起音上（≤25ms，零插值）', maxD <= 0.025, `hits=${hits.length} max=${(maxD * 1000).toFixed(0)}ms`)
  const inGap = hits.filter((h) => h.t > 3.83 && h.t < 4.52)
  chk('器乐曲：长音空档（3.8→4.55s）里没有凭空补出来的碰撞点', inGap.length === 0, `空档内 hits=${inGap.length}`)
  const denseBeats = raw.filter((b) => b > 6.7 && b < 7.7)
  const denseCovered = denseBeats.filter((b) => hits.some((h) => Math.abs(h.t - b) <= 0.025))
  chk('器乐曲：130ms 十六分快跑每个真实起音都有碰撞（v3.112 不再抽稀）', denseBeats.length >= 7 && denseCovered.length === denseBeats.length, `密集段 ${denseCovered.length}/${denseBeats.length}`)
  chk('器乐曲：稀疏段每个真实起音仍有碰撞（不是把整曲都抽掉）', [0.09, 0.52, 1.57, 3.8, 4.55].every((t) => hits.some((h) => Math.abs(h.t - t) <= 0.025)), `hits=${hits.map((h) => h.t).join(',')}`)
  // v3.112：plan.minGap 必须与 DROP_BEAT_MIN_GAP 同值下发，且不许回到 0.19/0.2 的抽稀档
  chk('器乐曲：plan.minGap 与 DROP_BEAT_MIN_GAP 同值且不再抽稀（≤0.12）', built.plan.minGap === DROP_BEAT_MIN_GAP && DROP_BEAT_MIN_GAP <= 0.12 + 1e-9, `minGap=${built.plan.minGap} 常量=${DROP_BEAT_MIN_GAP}`)
}

// 从原始毫秒表核对两道边界。119ms 等强时留窗口首点，恰好 120ms 必须全留。
for (const step of [119, 120, 121, 130]) {
  const times = Array.from({ length: 10 }, (_, i) => 300 + step * i)
  const expected = times.filter((_, i) => step >= 120 || i % 2 === 0)
  const { plan, beats } = buildDropData({ durationMs: 3000, rhythm: { beats: times } })
  const same = (ts) => ts.length === expected.length && ts.every((t, i) => Math.round(t * 1000) === expected[i])
  chk(`${step}ms 拍点表与网格`, same(beats.beats) && same(beats.grid.map(p => p.t)))
  chk(`${step}ms 引擎边界`, same(selectHits(plan, { ...beats, grid: times.map((ms, beat) => ({ t: ms / 1000, level: 0, beat, s: 0.5 })) }).map(e => e.t)))
}

console.log(`  ${ok}/${ok + failed} 项通过`)
if (failed) {
  console.error(`\n✗ 验收失败：${failed} 项未通过`)
  process.exit(1)
}
console.log('\n✓ 验收通过')
