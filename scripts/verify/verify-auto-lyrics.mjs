// 无歌词自动歌词（web/src/autoLyrics.js）单测：不依赖浏览器 / 外部音频文件。
// 覆盖：快歌 / 慢歌 / 无节拍 / 30–180s 边界 / 混合节拍；确定性；生成结果必须通过
// validateMarbleInput 且 buildRunNodes 完整排片（节点数 == 字数，一字一片、不丢字）。
// v3.120 / P2-9：多套氛围词风格（≥3 套）——每套独立词池、归一化回落、切套换字不换句数、
// 默认套输出与历史完全一致。
import { buildAutoLyrics, AUTO_LYRIC_POOLS, AUTO_LYRIC_STYLES, normalizeAutoStyle, DEFAULT_AUTO_STYLE } from '../../web/src/autoLyrics.js'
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

// 1) 默认套词库本身：每个键 = 句长
{
  let poolOk = true
  for (const [len, list] of Object.entries(AUTO_LYRIC_POOLS)) {
    if (!Array.isArray(list) || !list.length) poolOk = false
    for (const t of list) if (Array.from(t).length !== Number(len)) poolOk = false
  }
  ok(poolOk, '默认套词库按句长分池且每句字数与键一致')
  ok(AUTO_LYRIC_POOLS[5].every((t) => /^[\u4e00-\u9fa5]+$/.test(t)), '默认套词库均为中文短句（无标点/空白，适配逐字拨片旁字）')
}

// 1b) 多套氛围词风格（P2-9）：≥3 套、描述齐全、词池按句长合法、纯中文
{
  ok(AUTO_LYRIC_STYLES.length >= 3, `内置 ≥3 套氛围词风格（实测 ${AUTO_LYRIC_STYLES.length} 套）`)
  const keys = new Set()
  for (const s of AUTO_LYRIC_STYLES) {
    ok(typeof s.key === 'string' && s.key && !keys.has(s.key), `风格 key 唯一合法：${s.key}`)
    keys.add(s.key)
    ok(typeof s.name === 'string' && s.name.trim().length > 0, `「${s.key}」有展示名`)
    ok(typeof s.desc === 'string' && s.desc.trim().length > 0, `「${s.key}」有说明文案`)
    for (const len of [5, 4, 3, 2, 1]) {
      const list = s.pools[len]
      ok(Array.isArray(list) && list.length > 0, `「${s.key}」${len} 字池非空`)
      if (Array.isArray(list)) {
        ok(list.every((t) => Array.from(t).length === len), `「${s.key}」${len} 字池每句字数 == ${len}`)
        ok(list.every((t) => /^[\u4e00-\u9fa5]+$/.test(t)), `「${s.key}」${len} 字池均为纯中文`)
      }
    }
  }
  ok(keys.has(DEFAULT_AUTO_STYLE), `默认套 key 为 ${DEFAULT_AUTO_STYLE} 且在清单内`)
  // 归一化：合法 key 原样返回；空值/非法回落默认
  for (const s of AUTO_LYRIC_STYLES) ok(normalizeAutoStyle(s.key) === s.key, `normalizeAutoStyle('${s.key}') 保持原 key`)
  ok(normalizeAutoStyle() === DEFAULT_AUTO_STYLE, '缺省 style 回落默认套')
  ok(normalizeAutoStyle(undefined) === DEFAULT_AUTO_STYLE, 'undefined 回落默认套')
  ok(normalizeAutoStyle('__nope__') === DEFAULT_AUTO_STYLE, '未知 style 回落默认套')
}

// 2) 代表场景矩阵（默认套，历史口径全量）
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
  ok(res.style === DEFAULT_AUTO_STYLE, `${name}：返回 style 标记为默认套`)
}

// 2b) 每套风格在代表场景下都合法、可全排下、确定性一致
const styleCases = [
  ['快歌 90s', 89862, synth(89862, 330, true)],
  ['慢歌 30s', 30000, DEMO_RHYTHM],
  ['无节拍 60s', 60000, null],
  ['慢歌 180s', 180000, synth(180000, 1000, false)],
]
for (const s of AUTO_LYRIC_STYLES) {
  for (const [name, dur, rhythm] of styleCases) {
    clearRunMemo()
    const res = buildAutoLyrics({ durationMs: dur, rhythm, style: s.key, ballRadius: 49.6, gravity: 680 })
    const v = validateMarbleInput({ durationMs: dur, lines: res.lines, rhythm })
    const nodes = buildRunNodes(res.lines, dur, rhythm, { ballRadius: 49.6, gravity: 680 })
    const chars = res.lines.reduce((a, l) => a + countLineChars(l.text), 0)
    ok(res.ok && v.ok && chars > 0 && chars <= MARBLE_LIMITS.maxChars && nodes.length === chars,
      `${s.name} · ${name}：${res.lines.length} 句 / ${chars} 字，校验通过、排布完整（${nodes.length}/${chars}）`)
    ok(res.lines.every((l, i) => i === 0 || l.startMs > res.lines[i - 1].startMs),
      `${s.name} · ${name}：时间戳严格递增`)
    const again = buildAutoLyrics({ durationMs: dur, rhythm, style: s.key, ballRadius: 49.6, gravity: 680 })
    ok(JSON.stringify(again.lines) === JSON.stringify(res.lines) && again.style === s.key,
      `${s.name} · ${name}：确定性（同输入同风格结果一致）`)
  }
}

// 2c) 默认套身份不变：不传 style / 显式 default / 非法 key 三者结果逐字一致（旧作品与旧门禁不回归）
{
  const dur = 89862, rhythm = synth(89862, 330, true)
  const none = buildAutoLyrics({ durationMs: dur, rhythm })
  const def = buildAutoLyrics({ durationMs: dur, rhythm, style: 'default' })
  const bogus = buildAutoLyrics({ durationMs: dur, rhythm, style: 'nope' })
  ok(JSON.stringify(none.lines) === JSON.stringify(def.lines), '不传 style 与 style=default 逐字一致')
  ok(JSON.stringify(none.lines) === JSON.stringify(bogus.lines), '非法 style 回落默认套、逐字一致')
}

// 2d) 切套换文字：不同风格的句文本集合不同；句数/字数由节拍与曲长决定，与词风无关（保持相等）
{
  const dur = 89862, rhythm = synth(89862, 330, true)
  const byStyle = AUTO_LYRIC_STYLES.map((s) => buildAutoLyrics({ durationMs: dur, rhythm, style: s.key }))
  const textSets = byStyle.map((r) => r.lines.map((l) => l.text).join('|'))
  ok(new Set(textSets).size === byStyle.length, '各风格句文本互不相同（切套真的换了词）')
  const counts = byStyle.map((r) => `${r.lines.length}/${r.chars}`)
  ok(new Set(counts).size === 1, `切套句数/字数不变（${counts[0]}），仅文字不同`)
  // 非默认套不得混入默认套词
  const defText = textSets[0]
  for (let i = 1; i < byStyle.length; i++) {
    ok(byStyle[i].lines.some((l) => !defText.split('|').includes(l.text)), `${AUTO_LYRIC_STYLES[i].name} 含本套独有句`)
  }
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
