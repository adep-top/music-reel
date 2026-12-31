// E-04 场景世界系统：首批两场景 / 只改视觉层 / 缓存隔离 / 门禁串入。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  SCENE_VERSION, SCENE_WORLDS, normalizeScene, sceneInfo, sceneSignature, applyScene,
} from '../../web/src/render/sceneWorlds.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 版本与首批场景 ==')
ok(SCENE_VERSION === 1, '场景版本号')
const keys = SCENE_WORLDS.map((s) => s.key)
ok(keys.includes('cloud') && keys.includes('cyber'), '首批含云端音乐盒与赛博都市')
ok(keys.includes('none'), '保留无场景档')

console.log('\n== 2. 归一化与未知回落 ==')
ok(normalizeScene('cloud') === 'cloud', '云端场景合法')
ok(normalizeScene('cyber') === 'cyber', '赛博场景合法')
ok(normalizeScene('乱写') === 'none', '未知场景回落无场景')
ok(sceneInfo('cyber').name === '赛博都市', '场景信息可读')

console.log('\n== 3. 只改视觉层 ==')
const sections = [{ t: 0, name: 'a', prop: 'note', wall: '#eee', light: 1, fx: 'star', fxAmt: .8, stickers: ['music'] }]
const applied = applyScene(sections, 'cyber')
ok(applied !== sections, '场景应用返回新数组')
ok(applied[0].wall === '#1c1230', '赛博场景覆盖墙色')
ok(applied[0].light === 1.1, '赛博场景覆盖光线')
ok(applied[0].t === 0, '场景不改段落时间锚点')
ok(applyScene(sections, 'none') === sections, '无场景不改动')
ok(applyScene(sections, '乱写') === sections, '未知场景不改动')

console.log('\n== 4. 缓存隔离 ==')
ok(sceneSignature('cloud') !== sceneSignature('cyber'), '不同场景签名不同')
ok(sceneSignature('none') !== sceneSignature('cloud'), '无场景与云端签名不同')

console.log('\n== 5. mdPlan / Drop 集成 ==')
const plan = read('../../web/src/render/mdPlan.js')
ok(plan.includes('applyScene') || plan.includes('sceneWorlds'), 'mdPlan 引用场景系统')
const drop = read('../../web/src/pages/Drop.vue')
ok(drop.includes('normalizeScene') || drop.includes('sceneWorlds'), '纸墙引用场景系统')
const scenePanel = read('../../web/src/components/drop/SceneWorldPanel.vue')
ok(scenePanel.includes('data-testid="scene-card"'), '场景卡可定位（已抽入 SceneWorldPanel 组件）')
const module = read('../../web/src/render/sceneWorlds.js')
ok(!/Math\.random|Date\.now|performance\.now/.test(module), '场景模块无随机 / 墙钟')

console.log('\n== 6. 门禁 ==')
const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:scenes'] === 'string', 'package.json 提供 verify:scenes')
ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-scenes.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:scenes 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:scenes 全部通过')
