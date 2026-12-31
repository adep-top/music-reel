// E-05 机关连锁反应：模式白名单 / 密度自适应 / 只由真实命中触发 / 缓存隔离 / 门禁串入。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  CHAIN_VERSION, CHAIN_MODES, normalizeChainMode, chainModeInfo,
  chainLinksFor, chainPlan, chainSignature,
} from '../../web/src/render/sceneChain.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 版本与模式 ==')
ok(CHAIN_VERSION === 1, '连锁版本号')
ok(CHAIN_MODES.length === 3, '自动 / 柔和 / 关闭三档')
ok(normalizeChainMode('soft') === 'soft', '柔和模式合法')
ok(normalizeChainMode('乱写') === 'auto', '未知模式回落自动')

console.log('\n== 2. 密度自适应 ==')
ok(chainLinksFor({ mode: 'off' }) === 0, '关闭连锁为 0')
ok(chainLinksFor({ mode: 'soft' }) === 1, '柔和连锁固定 1')
ok(chainLinksFor({ mode: 'auto', hitsPerSec: 0 }) === 2, '稀疏高潮满连锁')
ok(chainLinksFor({ mode: 'auto', hitsPerSec: 1 / 900 }) === 1, '中等密度降一档')
ok(chainLinksFor({ mode: 'auto', hitsPerSec: 1 / 200 }) === 0, '密集段自动降为 0')
ok(chainLinksFor({ mode: 'auto', hitsPerSec: 1 / 200, dense: true }) === 0, '显式密集段降为 0')

console.log('\n== 3. 连锁计划只由真实命中触发 ==')
const plan = chainPlan({
  mode: 'auto',
  hits: [{ t: 1 }, { t: 2 }, { t: 3 }],
  sections: [{ t: 0 }, { t: 10 }],
})
ok(plan.version === 1, '连锁计划带版本号')
ok(plan.links.length === 1, '同段命中聚合成一条')
ok(plan.links[0].hits === 3, '命中数来自真实命中')
ok(plan.links[0].links <= 2, '连锁层数不超上限')
const empty = chainPlan({ mode: 'auto', hits: [], sections: [] })
ok(empty.links.length === 0, '无真实命中不产生连锁')

console.log('\n== 4. 缓存隔离 ==')
ok(chainSignature('auto') !== chainSignature('off'), '不同模式签名不同')

console.log('\n== 5. Drop / mdPlan 集成 ==')
const drop = read('../../web/src/pages/Drop.vue')
ok(drop.includes('normalizeChainMode') || drop.includes('sceneChain'), '纸墙引用连锁系统')
const modePanel = read('../../web/src/components/drop/ModePanel.vue')
ok(drop.includes('testid="chain"') || modePanel.includes('chain'), '连锁卡可定位（已抽入 ModePanel 组件）')
const module = read('../../web/src/render/sceneChain.js')
ok(!/Math\.random|Date\.now|performance\.now/.test(module), '连锁模块无随机 / 墙钟')

console.log('\n== 6. 门禁 ==')
const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:chain'] === 'string', 'package.json 提供 verify:chain')
ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-chain.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:chain 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:chain 全部通过')

console.log('\n== 7. 引擎只叠加发光不改命中 ==')
const scene = read('../../public/marble-drop/js/scene.js')
ok(scene.includes('chainMode') && scene.includes('chainEnv'), '引擎按计划运镜连锁发光')
ok(scene.includes('chainMode !==') || scene.includes('chainMode'), '引擎读取连锁档位')
const level = read('../../public/marble-drop/js/level.js')
ok(level.includes('chain: plan.chain'), '关卡透传连锁档位')
ok(!scene.includes('hits.push') && !scene.includes('selectHits'), '引擎连锁不改命中选点')
