// E-07 音乐驱动环境：模式白名单 / 幅度上下限 / 低频不整屏抖动 / 只读叠加 / 门禁串入。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  MUSIC_AMBIENT_VERSION, MUSIC_AMBIENT_MODES, normalizeMusicAmbientMode, musicAmbientModeInfo,
  musicAmbientBoost, musicAmbientLight, musicAmbientTwinkle, musicAmbientSignature,
} from '../../web/src/render/musicAmbient.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 版本与模式 ==')
ok(MUSIC_AMBIENT_VERSION === 1, '音乐环境版本号')
ok(MUSIC_AMBIENT_MODES.length === 3, '自动 / 柔和 / 关闭三档')
ok(normalizeMusicAmbientMode('soft') === 'soft', '柔和模式合法')
ok(normalizeMusicAmbientMode('乱写') === 'auto', '未知模式回落自动')

console.log('\n== 2. 幅度有上下限 ==')
ok(musicAmbientBoost({ mode: 'off', energy: 1, band: 1 }) === 0, '关闭环境变化为 0')
ok(musicAmbientBoost({ mode: 'auto', energy: 1, band: 1 }) <= 0.22, '自动不超上限')
ok(musicAmbientBoost({ mode: 'soft', energy: 1, band: 1 }) <= 0.1, '柔和不超更小上限')
ok(musicAmbientBoost({ mode: 'auto', energy: -1, band: 2 }) >= 0, '非法输入回落 0')
ok(musicAmbientLight({ mode: 'auto', boost: 1 }) >= 0.9 && musicAmbientLight({ mode: 'auto', boost: 1 }) <= 1.12, '环境光在上下限内')
ok(musicAmbientLight({ mode: 'off' }) === 1, '关闭环境光恒为 1')
ok(musicAmbientTwinkle({ mode: 'auto', boost: 1 }) >= 0.55 && musicAmbientTwinkle({ mode: 'auto', boost: 1 }) <= 1.35, '星点在上下限内')
ok(musicAmbientTwinkle({ mode: 'off' }) === 1, '关闭星点恒为 1')

console.log('\n== 3. 低频不整屏抖动 ==')
const lowEnergy = musicAmbientBoost({ mode: 'auto', energy: 0.5, band: 0 })
const highEnergy = musicAmbientBoost({ mode: 'auto', energy: 0.5, band: 1 })
ok(lowEnergy < highEnergy, '低频贡献小于全频贡献，不整屏持续抖动')
ok(highEnergy - lowEnergy <= 0.22, '频段差异不超过总上限')

console.log('\n== 4. 缓存隔离 ==')
ok(musicAmbientSignature('auto') !== musicAmbientSignature('off'), '不同模式签名不同')

console.log('\n== 5. Drop 集成与门禁 ==')
const drop = read('../../web/src/pages/Drop.vue')
ok(drop.includes('normalizeMusicAmbientMode') || drop.includes('musicAmbient'), '纸墙引用音乐驱动环境')
const modePanel = read('../../web/src/components/drop/ModePanel.vue')
ok(modePanel.includes('data-testid="music-ambient-card"') || drop.includes('testid="music-ambient"'), '音乐环境卡可定位（已抽入 ModePanel 组件）')
const module = read('../../web/src/render/musicAmbient.js')
ok(!/Math\.random|Date\.now|performance\.now/.test(module), '音乐环境模块无随机 / 墙钟')

console.log('\n== 6. 门禁 ==')
const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:music-ambient'] === 'string', 'package.json 提供 verify:music-ambient')
ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-music-ambient.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:music-ambient 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:music-ambient 全部通过')
