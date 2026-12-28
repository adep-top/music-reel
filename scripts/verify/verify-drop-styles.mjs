// P2-74 纸墙画风模板：模板必须真的换皮，但不能碰拍点/碰撞（v3.110）
// 断言：每个模板锁定同一主题的贴纸与色板、球色一致；auto 保持歌词驱动；未知模板回落 auto；
//       任意模板下选点仍与示例曲 52 个真实拍点 1:1（v3.109 的承诺不能被画风破坏）。
import { buildDropData, DROP_STYLES, dropStyle, normalizeDropStyle } from '../../web/src/render/mdPlan.js'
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
const base = { title: '模板验收', durationMs: 30000, lines: DEMO_LYRICS, rhythm: DEMO_RHYTHM, seed: 1 }

console.log('纸墙画风模板（v3.110）')
chk('模板数量 ≥ 6（不含 auto）', DROP_STYLES.filter((s) => s.key !== 'auto').length >= 6, `${DROP_STYLES.length} 项`)
chk('模板 key 唯一', new Set(DROP_STYLES.map((s) => s.key)).size === DROP_STYLES.length)
chk('每个模板都有中文名与一句话说明', DROP_STYLES.every((s) => s.name && s.desc && s.desc.length >= 8))
chk('未知模板回落 auto', normalizeDropStyle('nope') === 'auto' && dropStyle('nope').key === 'auto')

for (const s of DROP_STYLES) {
  const built = buildDropData({ ...base, style: s.key })
  const hits = selectHits(built.plan, built.beats, built.lyrics)
  const secs = built.plan.sections
  const maxOff = Math.max(...hits.map((h) => Math.min(...built.beats.beats.map((b) => Math.abs(b - h.t)))))
  chk(`${s.name}：碰撞数 = 52 个真实拍点`, hits.length === 52 && maxOff <= 0.025, `hits=${hits.length} max=${(maxOff * 1000).toFixed(0)}ms`)
  if (s.key === 'auto') {
    chk('auto：plan.style=auto 且不被模板锁主题', built.plan.style === 'auto' && secs.some((x) => !x.palette), `secs=${secs.length}`)
    continue
  }
  chk(`${s.name}：所有段锁定模板主题贴纸`, secs.every((x) => x.stickers.length === 1 && x.stickers[0] === s.theme))
  chk(`${s.name}：所有段用模板色板`, secs.every((x) => JSON.stringify(x.palette) === JSON.stringify(s.palette)))
  chk(`${s.name}：墙色/光效/氛围按模板统一`, secs.every((x) => x.light === (s.light ?? x.light) && x.fx === (s.fx ?? x.fx)))
  chk(`${s.name}：球色用模板色`, built.plan.ball.color === s.ball, built.plan.ball.color)
  chk(`${s.name}：分段名标注模板名`, secs.every((x) => String(x.name).includes(s.name)))
}

console.log(`  ${ok}/${ok + failed} 项通过`)
if (failed) { console.error(`\n✗ 验收失败：${failed} 项未通过`); process.exit(1) }
console.log('\n✓ 验收通过')
