// E-01 智能电影运镜：档位 / 自动决策 / 真实拍点锚点 / 只影响镜头 / 缓存隔离。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { CAMERA_DIRECTOR_VERSION, CAMERA_MODES, normalizeCameraMode, cameraMode, cameraPlan } from '../../web/src/render/directorPlan.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

const grid = [
  { t: 0, s: .9 }, { t: .5, s: .8 }, { t: 1, s: .8 }, { t: 1.5, s: .8 }, { t: 2, s: .8 }, { t: 2.5, s: .6 },
]

console.log('\n== 1. 运镜档位 ==')
ok(CAMERA_MODES.length === 6, `提供 6 个档位（${CAMERA_MODES.length}）`)
ok(CAMERA_MODES.map(m => m.key).join(',') === 'stable,cinematic,macro,ensemble,overview,auto', '候选完整')
ok(normalizeCameraMode('bad') === 'stable' && normalizeCameraMode('macro') === 'macro', '非法档位安全回落')
ok(cameraMode('macro').name === '微距特写', '档位定义可读')

console.log('\n== 2. 自动决策 ==')
{
  const auto = cameraPlan('auto', { grid })
  ok(auto.version === CAMERA_DIRECTOR_VERSION, '导演计划带版本号')
  ok(auto.mode === 'macro', `强拍密集时选微距特写（${auto.mode}）`)
  const sparseGrid = grid.map(p => ({ t: p.t * 2, s: p.s }))
  const sparse = cameraPlan('auto', { grid: sparseGrid })
  ok(sparse.mode === 'cinematic', `稀疏拍点选电影运镜（${sparse.mode}）`)
  ok(cameraPlan('auto', { grid: [] }).mode === 'cinematic', '无拍点安全回落')
}

console.log('\n== 3. 真实拍点锚点 ==')
{
  const macro = cameraPlan('macro', { grid })
  ok(macro.anchors.length === 5, `只用真实拍点生成锚点（${macro.anchors.length}）`)
  ok(macro.anchors.every(a => grid.some(p => Math.abs(p.t - a.t) < 1e-9)), '锚点时间不改拍点')
  ok(macro.anchors.every(a => Number.isFinite(a.pitch) && Number.isFinite(a.punch)), '锚点参数完整')
  const ensemble = cameraPlan('ensemble', { grid })
  ok(ensemble.anchors.length >= 1 && ensemble.mode === 'ensemble', '合奏全景按中强拍规划')
  ok(CAMERA_DIRECTOR_VERSION === 2, `俯仰防压扁版本 v2（${CAMERA_DIRECTOR_VERSION}）`)
  ok([macro, ensemble].every(p => p.anchors.every(a => Math.abs(a.pitch) <= 0.05)),
    '拍点俯仰幅度 ≤0.05 rad，避免墙面贴纸被透视压矮后弹回')
}

console.log('\n== 4. 只影响镜头 ==')
{
  const level = read('../../public/marble-drop/js/level.js')
  const scene = read('../../public/marble-drop/js/scene.js')
  ok(level.includes('lv.director = director || plan.director || null;'), '导演计划进入关卡')
  ok(scene.includes('const directorPitch = dirAnchor ? dirAnchor.pitch * dirFade : 0;'), '拍点锚点只修正镜头俯仰')
  ok(scene.includes('const directorPunch = dirAnchor ? dirAnchor.punch * dirFade : 0;'), '拍点锚点只加强撞击推镜')
  ok(/const pitch = clamp\([\s\S]*?0\.28,\s*0\.62\)/.test(scene), '镜头总俯仰封顶 0.28~0.62 rad，墙面间距不被压扁')
  ok(!level.includes('hitTimeOverride') && !level.includes('posOverride'), '不改碰撞时刻与弹道')
}

console.log('\n== 5. 前端与缓存隔离 ==')
{
  const md = read('../../web/src/render/mdPlan.js')
  const drop = read('../../web/src/pages/Drop.vue')
  const cache = read('../../web/src/render/layoutCache.js')
  ok(md.includes('buildCameraDirector'), '建台计划生成导演镜头')
  ok(md.includes('plan.director ='), '镜头计划随 plan 下发')
  ok(drop.includes("from '../render/directorPlan.js'") && drop.includes('CAMERA_MODES'), '纸墙读取运镜档位')
  ok(drop.includes('const currentCameraMode = computed(() => normalizeCameraMode(cfg.camera))'), '当前运镜可读')
  ok(drop.includes('camera:${currentCameraMode.value}') && drop.includes('instrument:${normalizeInstrument(cfg.instrument)}'), '运镜进布局缓存键')
  ok(cache.includes('simpleHash'), '缓存键沿用单一哈希')
}

console.log('\n== 6. 版本与门禁 ==')
{
  const level = read('../../public/marble-drop/js/level.js')
  const sw = read('../../public/sw.js')
  ok(level.includes('export const LEVEL_VERSION = 12'), `引擎版本递增（${/LEVEL_VERSION = (\d+)/.exec(level)?.[1]}）`)
  ok(sw.includes("const CACHE_VERSION = 'md-v39'"), 'SW 缓存版本递增')
  const pkg = JSON.parse(read('../../package.json'))
  ok(typeof pkg.scripts['verify:camera'] === 'string', 'package.json 提供 verify:camera')
  ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-camera.mjs'), '验证串入 verify:all')
}

if (fails) { console.error(`\n✗ verify:camera 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:camera 全部通过')
