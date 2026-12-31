// E-15 一首歌三种方案：纯配置方案 / 拍点不受影响 / 报告记录已选方案。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { applyScheme, normalizeScheme, schemePreset, SCHEME_PRESETS } from '../../web/src/render/schemePresets.js'
import { buildExportReport } from '../../web/src/render/exportReport.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 三套候选方案 ==')
{
  ok(SCHEME_PRESETS.length === 3, `提供 3 个方案（${SCHEME_PRESETS.length}）`)
  ok(SCHEME_PRESETS.map(p => p.key).join(',') === 'calm,ensemble,neon', '候选为治愈 / 合奏 / 炫酷')
  ok(new Set(SCHEME_PRESETS.map(p => `${p.drop.style}:${p.drop.split}:${p.drop.balls}`)).size === 3, '三套画风与分球策略互不相同')
  ok(normalizeScheme('') === 'ensemble' && normalizeScheme('unknown') === 'ensemble' && normalizeScheme('calm') === 'calm', '非法方案安全回落')
}

console.log('\n== 2. 方案只改公开视觉 / 编排字段 ==')
{
  const source = {
    stage: 'drop', renderLyrics: true,
    drop: {
      offsetMs: 123, lineShifts: [1, 2], snap: false,
      lyrics: [{ startMs: 1, text: '歌词' }],
      lyricsOrig: [{ startMs: 2, text: '原文' }],
      sections: [{ startSec: 0, title: '副歌' }],
      ensemble: { enabled: true, relay: true, input: 'score', edits: { events: [1] }, score: [1] },
    },
  }
  const output = applyScheme(source, 'neon')
  ok(output.scheme === 'neon' && output.drop.style === 'cosmic', '已选方案与画风写入 drop')
  ok(output.drop.split === 'count' && output.drop.balls === 2, '炫酷版固定双球按数量')
  ok(output.drop.offsetMs === 123 && output.drop.snap === false, '相位与吸附校准不被方案覆盖')
  ok(JSON.stringify(output.drop.lyrics) === JSON.stringify(source.drop.lyrics), '歌词不改变')
  ok(JSON.stringify(output.drop.lyricsOrig) === JSON.stringify(source.drop.lyricsOrig), '原始歌词不改变')
  ok(JSON.stringify(output.drop.sections) === JSON.stringify(source.drop.sections), '分段不改变')
  ok(output.drop.ensemble.enabled === false && output.drop.ensemble.input === 'mix' && !Object.keys(output.drop.ensemble.edits).length, '方案层不携带手工合奏校对 / score')
  for (const preset of SCHEME_PRESETS) {
    const config = applyScheme({}, preset.key)
    ok(config.scheme === preset.key && config.drop.style === preset.drop.style, `方案 ${preset.key} 应用一致`)
  }
}

console.log('\n== 3. Composer / 报告集成 ==')
{
  const composer = read('../../web/src/pages/Composer.vue')
  ok(composer.includes('data-testid="scheme-panel"') && composer.includes('`scheme-${item.key}`'), '音乐台展示三方案')
  ok(composer.includes('applyScheme(') && composer.includes('selectedScheme'), '创建配置使用已选方案')
  ok(composer.includes('不会创建多个预览舞台'), '明示单舞台性能约束')
  const drop = read('../../web/src/pages/Drop.vue')
  ok(drop.includes('selectedSchemeName') && drop.includes('composition:'), '纸墙展示已选方案并写入报告输入')
  const report = buildExportReport({
    video: { id: 'id_scheme', title: '方案报告' },
    exportInfo: { frames: 900, durationMs: 30000 },
    composition: { scheme: 'calm', style: 'moon', split: 'count', balls: 1 },
  })
  ok(report.json.composition.scheme === 'calm' && report.json.composition.style === 'moon', 'JSON 报告记录方案')
  ok(report.markdown.includes('创作方案：治愈版') && report.markdown.includes('画风 moon'), 'Markdown 报告可读展示方案')
}

console.log('\n== 4. 门禁串入 ==')
{
  const pkg = JSON.parse(read('../../package.json'))
  ok(typeof pkg.scripts['verify:scheme'] === 'string', 'package.json 提供 verify:scheme')
  const all = read('../../scripts/verify/verify-all.mjs')
  ok(all.includes('scripts/verify/verify-scheme.mjs'), 'verify:scheme 串入 verify:all')
}

if (fails) { console.error(`\n✗ verify:scheme 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:scheme 全部通过')
