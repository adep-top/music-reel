// P2-73 纸墙碰撞点 ↔ 真实拍点一一对应（v3.109）
// 背景：toDropBeats 曾为每一拍虚构「半拍 / 十六分」候选点，并给半拍一个拍号推出来的起音强度；
// selectHits 在慢歌默认 half 密度下照单全收 → 音乐只响一下，小球在正拍和半拍各碰一次，
// 其中半拍那一下在音频里没有对应的音（真机反馈「响一次、弹两次」）。
// 本门禁锁死：网格只能有真实拍点，碰撞点必须逐个落在拍点上，且旧 half/quarter 配置退化成每拍一碰。
import { buildDropData, DENSITY_OPTIONS } from '../../web/src/render/mdPlan.js'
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

console.log(`  ${ok}/${ok + failed} 项通过`)
if (failed) {
  console.error(`\n✗ 验收失败：${failed} 项未通过`)
  process.exit(1)
}
console.log('\n✓ 验收通过')
