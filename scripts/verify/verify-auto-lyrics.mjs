// 无歌词自动歌词（web/src/autoLyrics.js）单测：不依赖浏览器 / 外部音频文件。
// 覆盖：快歌 / 慢歌 / 无节拍 / 30–180s 边界 / 混合节拍；确定性；生成结果必须通过
// validateMarbleInput 且 buildRunNodes 完整排片（节点数 == 字数，一字一片、不丢字）。
import { buildAutoLyrics, AUTO_LYRIC_POOLS } from '../../web/src/autoLyrics.js'
import { validateMarbleInput, MARBLE_LIMITS, countLineChars } from '../../web/src/render/marbleLimits.js'
import { buildRunNodes, clearRunMemo } from '../../web/src/render/marbleRun.js'
import { DEMO_RHYTHM } from '../../web/src/demo.js'

let pass = 0, fail = 0
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg) }
  else { fail++; console.log('  ✗ ' + msg) }
}

function synth(dur, step, fast = true) {
  const beats = [], f = []
  for (let t = 300; t < dur - 300; t += step) { beats.push(Math.round(t)); f.push(fast ? 1 : 0) }
  return { version: 1, beats, fast: f, beatPeriod: step }
}

console.log('\n== 无歌词自动歌词（buildAutoLyrics） ==')

// 1) 词库本身：每个键 = 句长
{
  let poolOk = true
  for (const [len, list] of Object.entries(AUTO_LYRIC_POOLS)) {
    if (!Array.isArray(list) || !list.length) poolOk = false
    for (const t of list) if (Array.from(t).length !== Number(len)) poolOk = false
  }
  ok(poolOk, '词库按句长分池且每句字数与键一致')
  ok(AUTO_LYRIC_POOLS[5].every((t) => /^[\u4e00-\u9fa5]+$/.test(t)), '词库均为中文短句（无标点/空白，适配逐字拨片旁字）')
}

// 2) 代表场景矩阵
const cases = [
  ['快歌 90s（330ms 拍，模拟 hx.mp3 节奏特征）', 89862, synth(89862, 330, true)],
  ['快歌 60s（450ms 拍）', 60000, synth(60000, 450, true)],
  ['慢歌 30s（内置示例曲真实节拍）', 30000, DEMO_RHYTHM],
  ['慢歌 120s（800ms 拍）', 120000, synth(120000, 800, false)],
  ['慢歌 180s（1s 拍，支持域上限）', 180000, synth(180000, 1000, false)],
  ['无节拍 60s（rhythm = null）', 60000, null],
  ['快歌 180s（400ms 拍，150 字上限）', 180000, synth(180000, 400, true)],
  ['混合节拍 90s（500ms 拍，快慢交替标记）', 90000, {
    version: 1,
    beats: Array.from({ length: 180 }, (_, i) => 300 + i * 500),
    fast: Array.from({ length: 180 }, (_, i) => (i % 10 < 6 ? 1 : 0)),
    beatPeriod: 500,
  }],
]
for (const [name, dur, rhythm] of cases) {
  clearRunMemo()
  const res = buildAutoLyrics({ durationMs: dur, rhythm, ballRadius: 49.6, gravity: 680 })
  const v = validateMarbleInput({ durationMs: dur, lines: res.lines, rhythm })
  const nodes = buildRunNodes(res.lines, dur, rhythm, { ballRadius: 49.6, gravity: 680 })
  const chars = res.lines.reduce((a, l) => a + countLineChars(l.text), 0)
  const maxLen = Math.max(0, ...res.lines.map((l) => countLineChars(l.text)))
  ok(res.ok && v.ok && res.chars === chars && chars > 0 && chars <= MARBLE_LIMITS.maxChars && maxLen <= 5,
    `${name}：生成 ${res.lines.length} 句 / ${chars} 字，校验通过、单句 ≤5 字、≤${MARBLE_LIMITS.maxChars} 字`)
  ok(nodes.length === chars, `${name}：排布完整（${nodes.length}/${chars} 片，一字一片不丢字）`)
  ok(res.lines.every((l) => l.startMs >= 0 && l.startMs < dur) && res.lines.every((l, i) => i === 0 || l.startMs > res.lines[i - 1].startMs),
    `${name}：每句时间戳在曲长内且严格递增`)
  const again = buildAutoLyrics({ durationMs: dur, rhythm, ballRadius: 49.6, gravity: 680 })
  ok(JSON.stringify(again.lines) === JSON.stringify(res.lines), `${name}：确定性（同输入结果一致）`)
}

// 3) 句长递减兜底顺序：当 5 字句排不下/校验不过时能自动退到更短句长
{
  const dur = 89862, rhythm = synth(89862, 330, true)
  const res = buildAutoLyrics({ durationMs: dur, rhythm })
  ok(res.lines.length > 0 && res.ok, '快歌 90s 自动歌词 ok=true（不会落入容量守卫拦截）')
  ok(res.lines.every((l) => l.text.trim().length > 0), '所有自动句非空')
}

// 4) 超范围曲长：不抛异常，仍返回可用句子（让编辑器输入校验横幅明确说明原因）
{
  const res = buildAutoLyrics({ durationMs: 12000, rhythm: synth(12000, 500, true) })
  ok(Array.isArray(res.lines) && res.lines.length > 0 && res.ok === false, '曲长 12s 超范围：返回兜底句子且 ok=false（由输入校验拦截说明）')
}

// 5) 小球径 / 自定义字数上限
{
  const dur = 60000, rhythm = synth(60000, 450, true)
  const res = buildAutoLyrics({ durationMs: dur, rhythm, ballRadius: 24.8, gravity: 680, maxChars: 60 })
  const chars = res.lines.reduce((a, l) => a + countLineChars(l.text), 0)
  ok(res.ok && chars <= 60 && buildRunNodes(res.lines, dur, rhythm, { ballRadius: 24.8, gravity: 680 }).length === chars,
    '球 80（R=24.8）/ maxChars=60：仍能完整排下且不超字数上限')
}

console.log(`\n${fail ? '✗' : '✓'} 无歌词自动歌词：${pass} 通过 / ${fail} 失败`)
if (fail) process.exit(1)