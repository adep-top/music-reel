// E-06 弹珠个性化：拖尾 / 标签白名单 / 颜色覆盖 / 只改外观 / 缓存隔离 / 门禁串入。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  BALL_IDENTITY_VERSION, BALL_TRAILS, BALL_LABELS, normalizeBallTrail, normalizeBallLabel,
  ballIdentityPlan, trailStrength, ballIdentitySignature,
} from '../../web/src/render/ballIdentity.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 版本与档位 ==')
ok(BALL_IDENTITY_VERSION === 1, '弹珠个性化版本号')
ok(BALL_TRAILS.length >= 3, '拖尾至少三档')
ok(BALL_LABELS.length === 2, '标签两档')
ok(normalizeBallTrail('bright') === 'bright', '明亮拖尾合法')
ok(normalizeBallTrail('乱写') === 'auto', '未知拖尾回落 auto')
ok(normalizeBallLabel('name') === 'name', '显示名称合法')
ok(normalizeBallLabel('乱写') === 'none', '未知标签回落 none')

console.log('\n== 2. 拖尾强度 ==')
ok(trailStrength('none') === 0, '无拖尾为 0')
ok(trailStrength('soft') === 0.5, '柔和拖尾固定 0.5')
ok(trailStrength('bright') === 1, '明亮拖尾固定 1')
ok(trailStrength('auto', { ballCount: 1 }) === 0.35, '单球 auto 柔和')
ok(trailStrength('auto', { ballCount: 2, isLead: false }) === 0.7, '多球非主球 auto 更亮')
ok(trailStrength('auto', { ballCount: 2, isLead: true }) === 0.55, '多球主球 auto 中等')

console.log('\n== 3. 颜色覆盖白名单 ==')
const plan = ballIdentityPlan({ trail: 'bright', label: 'name', colors: { 0: '#123456', 1: '#abcdef', 99: '#000', 2: '' } })
ok(plan.version === 1, '球身份计划带版本号')
ok(plan.colors['0'] === '#123456', '合法颜色保留')
ok(plan.colors['99'] === undefined, '越界球号拒绝')
ok(plan.colors['2'] === undefined, '空颜色拒绝')
ok(plan.trail === 'bright' && plan.label === 'name', '拖尾与标签归一')

console.log('\n== 4. 缓存隔离 ==')
ok(ballIdentitySignature({ trail: 'auto' }) !== ballIdentitySignature({ trail: 'bright' }), '不同拖尾签名不同')
ok(ballIdentitySignature({ colors: { 0: '#fff' } }) !== ballIdentitySignature({ colors: { 1: '#fff' } }), '不同颜色覆盖签名不同')

console.log('\n== 5. Drop 集成与门禁 ==')
const drop = read('../../web/src/pages/Drop.vue')
ok(drop.includes('normalizeBallTrail') || drop.includes('ballIdentity'), '纸墙引用弹珠个性化')
const ballPanel = read('../../web/src/components/drop/BallIdentityPanel.vue')
ok(ballPanel.includes('data-testid="ball-identity-card"'), '弹珠个性化卡可定位（已抽入 BallIdentityPanel 组件）')
const module = read('../../web/src/render/ballIdentity.js')
ok(!/Math\.random|Date\.now|performance\.now/.test(module), '弹珠模块无随机 / 墙钟')

console.log('\n== 6. 门禁 ==')
const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:ball-identity'] === 'string', 'package.json 提供 verify:ball-identity')
ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-ball-identity.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:ball-identity 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:ball-identity 全部通过')

console.log('\n== 7. 引擎只改外观不改物理 ==')
const scene = read('../../public/marble-drop/js/scene.js')
ok(scene.includes('ballIdentity') && scene.includes('trailOf'), '引擎读取弹珠个性化')
ok(scene.includes('ballTextures(colorHex'), '拖尾只改球体纹理')
ok(!scene.includes('hits.push') && !scene.includes('selectHits'), '引擎不改命中与物理半径')
const level = read('../../public/marble-drop/js/level.js')
ok(level.includes('ballIdentity: plan.ballIdentity'), '关卡透传球身份计划')
