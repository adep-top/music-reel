// E-30 模板市场：精选模板只含公开视觉参数、应用生成新草稿不覆盖、我的模板来自本机收藏。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SCHEME_PRESETS } from '../../web/src/render/schemePresets.js'
import { readPresets, presetView } from '../../web/src/render/dropPresets.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 精选模板只含可公开视觉参数 ==')
{
  ok(SCHEME_PRESETS.length >= 3, `精选模板 ≥3 套（${SCHEME_PRESETS.length}）`)
  const allowed = ['style', 'material', 'camera', 'instrument', 'split', 'balls', 'disabledBands', 'ensemble']
  for (const preset of SCHEME_PRESETS) {
    const keys = Object.keys(preset.drop || {})
    ok(keys.every((k) => allowed.includes(k)), `模板「${preset.name}」只含视觉/编排白名单字段（${keys.join(',')}）`)
    ok(!keys.includes('lyrics') && !keys.includes('sections') && !keys.includes('onsets'), `模板「${preset.name}」不含歌词/分段/起音`)
  }
}

console.log('\n== 2. 我的模板来自本机收藏且只含白名单 ==')
{
  const snap = { style: 'cosmic', material: 'crystal', camera: 'cinema', instrument: { mode: 'auto', map: {} }, split: 'bands', balls: 2, disabledBands: [1], ensemble: { enabled: true, relay: false, input: 'mix', maxTracks: 2, edits: {}, gains: {}, sound: true }, lyrics: '私有歌词', sections: [{ startMs: 0 }] }
  const view = presetView(snap)
  ok(view.lyrics === undefined && view.sections === undefined, '本机模板视图剥离歌词与分段')
  ok(view.style === 'cosmic' && view.split === 'bands' && view.balls === 2, '本机模板保留视觉/编排字段')
  ok(view.ensemble.sound === true, '本机模板保留合奏开关')
  const stored = readPresets({ getItem: () => null, setItem: () => {} })
  ok(Array.isArray(stored) && stored.length === 0, '无本机存储时返回空数组')
}

console.log('\n== 3. 应用模板生成新草稿、不覆盖 ==')
{
  const page = read('../../web/src/pages/TemplateMarket.vue')
  ok(page.includes('SCHEME_PRESETS'), '模板市场读取精选模板')
  ok(page.includes('readPresets'), '模板市场读取本机收藏')
  ok(page.includes('api.videos.create'), '应用模板走 videos.create 新建草稿')
  ok(page.includes('router.push'), '应用后跳编排台')
  ok(page.includes('songId: null'), '应用模板不带歌曲（生成空草稿，不覆盖任何作品）')
  ok(!page.includes('api.videos.update'), '模板市场不调用作品更新接口（不覆盖作品）')
  const router = read('../../web/src/router.js')
  ok(router.includes("path: '/templates'"), '路由提供 /templates')
  ok(router.includes("import('./pages/TemplateMarket.vue')"), 'TemplateMarket 懒加载')
}

console.log('\n== 4. 门禁 ==')
{
  const pkg = JSON.parse(read('../../package.json'))
  ok(typeof pkg.scripts['verify:template-market'] === 'string', 'package.json 提供 verify:template-market')
  ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-template-market.mjs'), '验证串入 verify:all')
}

if (fails) { console.error(`\n✗ verify:template-market 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:template-market 全部通过')
