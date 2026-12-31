// E-03 弹珠材质系统：档位 / auto 继承 / 只改外观 / 集成与缓存隔离。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { MARBLE_MATERIALS, normalizeMaterial, materialMode, effectiveMaterial, materialPlan } from '../../web/src/render/marbleMaterials.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = rel => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 材质档位 ==')
ok(MARBLE_MATERIALS.length === 7, `提供 6 种材质 + auto 继承（${MARBLE_MATERIALS.length}）`)
ok(MARBLE_MATERIALS.map(m => m.key).join(',') === 'auto,crystal,liquid,obsidian,glass,energy,porcelain', '候选完整')
ok(normalizeMaterial('bad') === 'auto' && normalizeMaterial('glass') === 'glass', '非法档位安全回落')
ok(materialMode('obsidian').name === '黑曜石', '档位定义可读')

console.log('\n== 2. auto 继承与非法输入 ==')
{
  const ocean = effectiveMaterial('auto', 'liquid')
  const legacy = effectiveMaterial('auto', undefined)
  ok(ocean?.key === 'liquid', `深海漫游继承液态金属（${ocean?.key}）`)
  ok(legacy?.key === 'crystal', `无画风定义回退水晶（${legacy?.key}）`)
  ok(effectiveMaterial('energy', 'bad').key === 'energy', '非法画风不影响显式材质')
  const plan = materialPlan('glass', 'liquid')
  ok(plan.version === 1 && plan.key === 'glass', '材质计划带版本号')
  ok(Number.isFinite(plan.surface.roughness) && Number.isFinite(plan.surface.pulse), '材质参数完整')
}

console.log('\n== 3. 只影响外观 ==')
{
  const scene = read('../../public/marble-drop/js/scene.js')
  const level = read('../../public/marble-drop/js/level.js')
  ok(scene.includes('transmission: materialDef?.surface?.transmission ?? 0'), '材质参数只进入球体材质')
  ok(scene.includes('emissiveIntensity = (materialDef?.surface?.emissiveIntensity ?? .55)'), '命中光效用材质参数')
  ok(!level.includes('materialDef'), '关卡排布不读材质参数')
  ok(!scene.includes('posOverride') && !scene.includes('hitTimeOverride'), '不改弹道与碰撞时刻')
}

console.log('\n== 4. 计划与 UI 集成 ==')
{
  const md = read('../../web/src/render/mdPlan.js')
  const drop = read('../../web/src/pages/Drop.vue')
  const versions = read('../../web/src/render/dropVersions.js')
  const presets = read('../../web/src/render/dropPresets.js')
  const schemes = read('../../web/src/render/schemePresets.js')
  ok(md.includes('materialPlan') && md.includes("ball: { color: styleDef?.ball || BALLS[sd % BALLS.length], material: materialPlan("), '材质随建台计划下发')
  ok(drop.includes("from '../render/marbleMaterials.js'") && drop.includes('MARBLE_MATERIALS'), '纸墙读取材质档位')
  const materialPanel = read('../../web/src/components/drop/MaterialPanel.vue')
  ok(materialPanel.includes('data-testid="material-card"') && materialPanel.includes('data-testid="material-current"'), '材质面板可定位（已抽入 MaterialPanel 组件）')
  ok(drop.includes('@change="setMaterial"'), '用户可切换材质（动作分发回 Drop）')
  ok(drop.includes("material: currentMaterialMode.value"), '材质进入编排快照')
  ok(drop.includes('material:${currentMaterialMode.value}'), '材质进入布局缓存隔离')
  ok(versions.includes("out.material = String(src.material ?? '')"), '版本指纹包含材质')
  ok(presets.includes("material: String(src.material ?? 'auto')"), '个人模板包含材质')
  ok(schemes.includes("material: preset.drop.material"), '三方案保留材质')
  ok(schemes.includes("material: 'energy'"), '炫酷方案预配能量材质')
}

console.log('\n== 5. 门禁与版本 ==')
{
  const pkg = JSON.parse(read('../../package.json'))
  const all = read('../../scripts/verify/verify-all.mjs')
  ok(typeof pkg.scripts['verify:material'] === 'string', 'package.json 提供 verify:material')
  ok(all.includes('scripts/verify/verify-material.mjs'), '验证串入 verify:all')
  const sw = read('../../public/sw.js')
  ok(/const CACHE_VERSION = 'md-v\d+'/.test(sw), 'SW 缓存版本存在且可递增')
}

if (fails) { console.error(`\n✗ verify:material 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:material 全部通过')
