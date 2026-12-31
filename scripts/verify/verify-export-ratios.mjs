// E-18 多比例智能导出：比例白名单 / 画幅映射 / 配置持久化 / 导出重建 / 拍点隔离 / 门禁串入。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { EXPORT_RATIOS, DEFAULT_EXPORT_RATIO, normalizeExportRatio, exportRatioInfo, exportRatioSignature } from '../../web/src/render/exportRatios.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 比例白名单与画幅 ==')
ok(DEFAULT_EXPORT_RATIO === '9:16', '9:16 仍为默认')
ok(Object.keys(EXPORT_RATIOS).length >= 5, '至少支持 9:16 / 1:1 / 16:9 / 4:5 / 3:4')
ok(exportRatioInfo('16:9').w === 1920 && exportRatioInfo('16:9').h === 1080, '16:9 画幅为 1920×1080')
ok(exportRatioInfo('1:1').w === exportRatioInfo('1:1').h, '1:1 方形画幅')
ok(exportRatioInfo('nope').key === '9:16', '非法比例回落默认')
ok(normalizeExportRatio(undefined) === '9:16', '缺省回落默认')
ok(exportRatioSignature('3:4') === '1080x1440:3:4', '比例签名可比较')

console.log('\n== 2. 配置与持久化 ==')
const drop = read('../../web/src/pages/Drop.vue')
ok(drop.includes("ratio: '9:16'"), '默认比例写入 cfg')
ok(drop.includes('cfg.ratio = normalizeExportRatio(d.ratio)'), '加载作品时恢复比例')
ok(drop.includes('ratio: normalizeExportRatio(cfg.ratio)'), '保存作品时写入比例')
ok(drop.includes('data-testid="export-ratio"'), '比例控件可定位')
ok(drop.includes('v-model="exportRatio"'), '比例可切换')
ok(drop.includes('exportRatioInfoValue'), '导出条显示比例画幅')

console.log('\n== 3. 导出按比例重建舞台 ==')
ok(drop.includes('const ratio = exportRatioInfoValue.value'), '导出读取所选比例')
ok(drop.includes('await buildStage({ w: ratio.w, h: ratio.h'), '导出按比例重建舞台')
ok(drop.includes('exportCanvas.width = ratio.w') && drop.includes('exportCanvas.height = ratio.h'), '导出画布按比例')
ok(drop.includes('width: exportRatioInfoValue.value.w, height: exportRatioInfoValue.value.h, fps: 30'), '报告记录真实导出画幅')
ok(drop.includes('stage.drawTo(g, candidate.t, exportSize.value.w, exportSize.value.h)'), '封面按导出比例')
ok(drop.includes('stage.drawTo(g, chosen.t, exportSize.value.w, exportSize.value.h)'), '智能封面按导出比例')

console.log('\n== 4. 拍点与编排隔离 ==')
ok(!/ratio.*\.\s*(seed|hits|beats|ball)/.test(drop.slice(drop.indexOf('const ratio = exportRatioInfoValue.value'), drop.indexOf('const ratio = exportRatioInfoValue.value') + 900)), '比例只进入导出画幅，不改写拍点字段')
ok(drop.includes('exportRatioInfo(exportRatio.value)'), '纯函数生成比例信息（不碰关卡）')
const ratios = read('../../web/src/render/exportRatios.js')
ok(!/Math\.random|Date\.now|performance\.now/.test(ratios), '比例模块无随机 / 墙钟')

console.log('\n== 5. 门禁 ==')
const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:export-ratios'] === 'string', 'package.json 提供 verify:export-ratios')
ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-export-ratios.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:export-ratios 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:export-ratios 全部通过')
