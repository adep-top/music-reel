// E-14 智能精彩片段：确定性候选推荐 / 边界不切音 / 短曲档位。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { pickHighlightClips, scoreHighlightWindow, shiftRhythmForClip } from '../../web/src/render/highlightClips.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}

function rhythm(beats, strengths = []) {
  return {
    version: 2,
    beats,
    strength: beats.map((_, index) => (Number.isFinite(strengths[index]) ? strengths[index] : 0.5)),
  }
}

console.log('\n== 1. 三档候选 / 边界完整 / 拍点真实 ==')
{
  const beats = []
  const strengths = []
  for (let ms = 600; ms < 90000; ms += 600) {
    beats.push(ms)
    strengths.push(ms >= 60000 && ms < 75000 ? 1 : 0.45)
  }
  const clips = pickHighlightClips({ rhythm: rhythm(beats, strengths), durationMs: 90000 })
  ok(clips.length === 3, `生成 3 个候选（${clips.length}）`)
  ok(clips.map(c => c.key).join(',') === 'highlight15,chorus30,essence60', '候选覆盖 15/30/60 秒')
  const clip15 = clips.find(c => c.key === 'highlight15')
  ok(clip15 && clip15.endMs - clip15.startMs === 15000, `15 秒候选等长（${clip15 ? clip15.endMs - clip15.startMs : 'missing'}ms）`)
  ok(clip15 && clip15.startMs >= 59000 && clip15.startMs <= 61000, `15 秒候选命中高能量区（${clip15?.startMs}ms）`)
  ok(clip15 && clip15.hits > 0 && clip15.hits === 25, `15 秒候选保留完整真实拍点（${clip15?.hits}）`)
  ok(clips.every(c => c.endMs <= 90000 && c.startMs >= 0), '候选不越出歌曲')
}

console.log('\n== 2. 边界评分避免切进发声音节 ==')
{
  const beats = [1000, 1100, 1200, 4000, 5000, 6000, 9000, 10000, 11000, 14000]
  const denseWindow = scoreHighlightWindow(rhythm(beats).beats.map((t, index) => ({ t, strength: 0.5 })), 1100, 6100)
  const quietWindow = scoreHighlightWindow(rhythm(beats).beats.map((t, index) => ({ t, strength: 0.5 })), 1500, 6500)
  ok(quietWindow.edge > denseWindow.edge, `休止边界评分更高（${quietWindow.edge} > ${denseWindow.edge}）`)
  ok(scoreHighlightWindow([{ t: 1000, strength: .5 }], 2000, 3000) === null, '窗口无真实起音 → null')
}

console.log('\n== 3. 短曲 / 非法输入 ==')
{
  const short = pickHighlightClips({ rhythm: rhythm([500, 1100, 1700, 2300, 2900, 3500]), durationMs: 20000 })
  ok(short.length === 1 && short[0].key === 'highlight15' && short[0].endMs <= 20000, `20 秒歌曲只给 15 秒档（${short.length}）`)
  ok(pickHighlightClips({ rhythm: rhythm([]), durationMs: 90000 }).length === 0, '无真实起音 → 不虚构候选')
  ok(pickHighlightClips({ rhythm: rhythm([100, 200]), durationMs: 0 }).length === 0, '非法时长 → 无候选')
}

console.log('\n== 4. Composer 集成口径 ==')
{
  const composer = read('../../web/src/pages/Composer.vue')
  ok(composer.includes('pickHighlightClips') && composer.includes('clipAudioToWavFile'), 'Composer 使用候选推荐与客户端裁剪')
  ok(composer.includes('data-testid="highlight-panel"') && composer.includes('data-testid="highlight-create"'), '候选面板与确认入口存在')
  ok(composer.includes('先试听再确认') && composer.includes('不会自动导出'), '交互保持预览 / 确认 / 草稿')
  ok(composer.includes('api.videos.create') && composer.includes('router.push({ path: `/drop/${res.video.id}` })'), '创建草稿后只进入纸墙')
  const all = read('../../scripts/verify/verify-all.mjs')
  ok(all.includes('scripts/verify/verify-highlight.mjs'), '验证已串入 verify:all')
}

console.log('\n== 5. 片段节拍缓存与草稿溯源 ==')
{
  const composer = read('../../web/src/pages/Composer.vue')
  const source = shiftRhythmForClip(rhythm([1000, 1100, 1200, 4000, 5000, 6000]), 1000, 6100)
  ok(source && JSON.stringify(source.beats) === JSON.stringify([0, 100, 200, 3000, 4000, 5000]), `片段节拍按裁剪起点平移（${source?.beats.join(',')}）`)
  ok(source && source.strength.length === source.beats.length, '平移后的节拍保留强度数组')
  ok(shiftRhythmForClip(rhythm([100, 200]), 1000, 3000) === null, '窗口外没有真实起音 → 不伪造节拍')
  ok(composer.includes('shiftRhythmForClip(preRhythm.value, item.startMs, item.endMs)'), '片段上传携带裁剪后的真实节拍表')
  ok(composer.includes('rhythm: clipRhythm'), '上传 meta 使用同一节拍对象')
  ok(composer.includes('highlight: {'), '草稿配置记录片段溯源')
  ok(composer.includes('startMs: Math.round(Number(item.startMs) || 0)'), '溯源保存片段起点')
  ok(composer.includes('endMs: Math.round(Number(item.endMs) || 0)'), '溯源保存片段终点')
  ok(composer.includes('hits: Math.max(0, Math.round(Number(item.hits) || 0))'), '溯源保存推荐命中数')
}

function read(rel) {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
}

if (fails) { console.error(`\n✗ verify:highlight 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:highlight 全部通过')
