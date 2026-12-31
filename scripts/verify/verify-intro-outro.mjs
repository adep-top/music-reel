// E-08 创意片头片尾：档位白名单 / 只叠加视觉不改命中 / 缓存隔离 / 报告记录 / 门禁串入。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  INTRO_OUTRO_VERSION, INTRO_OUTRO_MODES, normalizeIntroOutroMode, introOutroModeInfo,
  introOutroPlan, introOutroSignature,
} from '../../web/src/render/introOutro.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 版本与档位 ==')
ok(INTRO_OUTRO_VERSION === 1, '片头片尾版本号')
ok(INTRO_OUTRO_MODES.length === 3, '关闭 / 柔和 / 开启三档')
ok(normalizeIntroOutroMode('on') === 'on', '开启合法')
ok(normalizeIntroOutroMode('乱写') === 'off', '未知档位回落关闭')

console.log('\n== 2. 计划只叠加视觉、不吞最后命中 ==')
const plan = introOutroPlan({ mode: 'on', hits: [{ t: 1 }, { t: 2 }], lastHitT: 2, durationSec: 30 })
ok(plan.version === 1, '计划带版本号')
ok(plan.enabled === true, '有真实命中时启用')
ok(plan.intro.musicBox === true, '片头音乐盒演出')
ok(plan.outro.converge === true, '片尾收藏杯汇聚')
const off = introOutroPlan({ mode: 'off', hits: [{ t: 1 }] })
ok(off.enabled === false && off.intro.dur === 0, '关闭档不启用')
const noHits = introOutroPlan({ mode: 'on', hits: [] })
ok(noHits.enabled === false, '无真实命中不启用')

console.log('\n== 3. 缓存隔离 ==')
ok(introOutroSignature('on') !== introOutroSignature('off'), '不同档位签名不同')

console.log('\n== 4. Drop / mdPlan / 引擎集成 ==')
const drop = read('../../web/src/pages/Drop.vue')
ok(drop.includes('normalizeIntroOutroMode') || drop.includes('introOutro'), '纸墙引用片头片尾')
const modePanel = read('../../web/src/components/drop/ModePanel.vue')
ok(drop.includes('testid="intro-outro"') || modePanel.includes('intro-outro'), '片头片尾卡可定位（已抽入 ModePanel 组件）')
const mdPlan = read('../../web/src/render/mdPlan.js')
ok(mdPlan.includes('introOutro') && mdPlan.includes('normalizeIntroOutroMode'), 'mdPlan 透传 introOutro')
const level = read('../../public/marble-drop/js/level.js')
ok(level.includes('introOutro'), '关卡透传 introOutro')
const scene = read('../../public/marble-drop/js/scene.js')
ok(scene.includes('makeIntroMusicBox') && scene.includes('makeOutroConverge'), '引擎叠加片头片尾演出')
const report = read('../../web/src/render/exportReport.js')
ok(report.includes('introOutro'), '报告记录片头片尾')

console.log('\n== 5. 门禁 ==')
const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:intro-outro'] === 'string', 'package.json 提供 verify:intro-outro')
ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-intro-outro.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:intro-outro 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:intro-outro 全部通过')
