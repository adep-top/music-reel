// E-21 移动端自适应预览画质：档位决策 / 白名单 / 掉帧提示 / 引擎预览开销 / 导出隔离 / 门禁串入。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  PREVIEW_QUALITY_TIERS, PREVIEW_QUALITY_VERSION, detectPreviewQuality,
  normalizePreviewQuality, measurePreviewFps, previewQualityPlan,
} from '../../web/src/render/previewQuality.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 档位与决策 ==')
ok(PREVIEW_QUALITY_VERSION === 1, '预览画质版本号')
ok(JSON.stringify(PREVIEW_QUALITY_TIERS) === JSON.stringify(['full', 'balanced', 'smooth']), '三档：完整 / 均衡 / 流畅')
const mobileHighDpr = detectPreviewQuality({ mobile: true, width: 390, height: 844, dpr: 3, memoryGb: 4, hardwareConcurrency: 6 }).tier
ok(mobileHighDpr !== 'full', '移动端小屏高 DPR 至少降到均衡或流畅')
ok(detectPreviewQuality({ mobile: true, width: 390, height: 844, dpr: 2, memoryGb: 8, hardwareConcurrency: 6 }).tier === 'balanced', '移动端小屏普通 DPR → 均衡')
ok(detectPreviewQuality({ mobile: true, memoryGb: 3, hardwareConcurrency: 4 }).tier === 'smooth', '低内存 / 弱 CPU → 流畅')
ok(detectPreviewQuality({ mobile: false, width: 1440, height: 900, dpr: 2, memoryGb: 8, hardwareConcurrency: 8 }).tier === 'full', '桌面高配 → 完整')
ok(detectPreviewQuality({ mobile: true, width: 1440, height: 900, dpr: 2, memoryGb: 8, hardwareConcurrency: 8 }).tier === 'full', '大屏高配移动端不误降级')
ok(typeof detectPreviewQuality({}).reason === 'string' && detectPreviewQuality({}).reason.length > 0, '档位带可读原因')

console.log('\n== 2. 白名单与非法回落 ==')
ok(normalizePreviewQuality('balanced', 'full') === 'balanced', '合法档位原样保留')
ok(normalizePreviewQuality('ultra', 'smooth') === 'smooth', '非法档位回落当前档')
ok(normalizePreviewQuality(undefined, 'balanced') === 'balanced', '缺省回落当前档')
ok(previewQualityPlan('balanced').pixelRatio === 1 && previewQualityPlan('balanced').shadowSize === 1024, '均衡档降低像素比与阴影')
ok(previewQualityPlan('smooth').particleScale < previewQualityPlan('balanced').particleScale, '流畅档进一步降低粒子')
ok(previewQualityPlan('full').reflection === true && previewQualityPlan('smooth').reflection === false, '流畅档关闭反射开销')

console.log('\n== 3. 掉帧提示 ==')
const short = measurePreviewFps([16, 16, 16])
ok(short.fps === null && short.suggest === false, '样本不足不误判')
const healthy = Array.from({ length: 60 }, () => 16.7)
ok(measurePreviewFps(healthy).dropped === false, '满帧不提示')
const slow = Array.from({ length: 60 }, () => 33.3)
const slowMeasured = measurePreviewFps(slow)
ok(slowMeasured.dropped === true && slowMeasured.suggest === true, '持续半帧率建议切流畅')
ok(slowMeasured.fps > 0 && Number.isFinite(slowMeasured.fps), '实测 fps 可读')

console.log('\n== 4. 引擎只改预览开销 ==')
const scene = read('../../public/marble-drop/js/scene.js')
ok(scene.includes('setQuality('), 'Stage 提供 setQuality 预览档位映射')
ok(scene.includes('particleScale'), '氛围粒子数量随预览档缩放')
ok(scene.includes('this.quality'), '预览档独立于关卡数据')
const host = read('../../public/marble-drop/host.html')
ok(host.includes('quality = null') && host.includes('stage.setQuality'), '宿主页把预览档传给舞台')
ok(host.includes('this.quality?.pixelRatio'), 'resize 按预览档设置像素比')

console.log('\n== 5. 导出与拍点隔离 ==')
const drop = read('../../web/src/pages/Drop.vue')
ok(drop.includes('quality: previewQualityPlan(previewQuality.value)'), '建台按预览档创建舞台')
const playback = read('../../web/src/components/drop/PlaybackControls.vue')
ok(playback.includes('data-testid="preview-quality"'), '预览档 UI 可定位（已抽入 PlaybackControls 组件）')
ok(drop.includes('previewQualityManual'), '用户可覆盖自动档')
ok(drop.includes('previewQualitySuggest'), '持续掉帧提示切流畅')
ok(drop.includes('measurePreviewFps(previewFrameSamples)'), '掉帧只由真实播放帧间隔计算')
ok(!/exportQuality\s*=\s*previewQuality/.test(drop), '预览档不写入导出画质')
ok(drop.includes('previewQuality: {'), '预览档进导出报告（记录，不改导出）')
const report = read('../../web/src/render/exportReport.js')
ok(report.includes('previewQuality:'), '报告记录预览档')
ok(report.includes('fps: previewQuality.fps'), '报告记录预览实测 fps')

console.log('\n== 6. 缓存与门禁 ==')
const sw = read('../../public/sw.js')
ok(/CACHE_VERSION = 'md-v3[567]'/.test(sw), '引擎预览档变更递增 SW 缓存版本')
const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:preview-quality'] === 'string', 'package.json 提供 verify:preview-quality')
ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-preview-quality.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:preview-quality 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:preview-quality 全部通过')
