// E-02 乐器机关与撞击演出：8 种机关 / 命中后才触发 / 声部映射 / 8 套画风与缓存隔离。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import {
  INSTRUMENTS, INSTRUMENT_ROLES, INSTRUMENT_MODES, INSTRUMENT_VERSION, INSTRUMENT_KEYS,
  normalizeInstrument, normalizeInstrumentKey, instrumentPlan, instrumentMapForStyle,
  instrumentInfo, instrumentSignature, instrumentMapLabel,
} from '../../web/src/render/instrumentPlan.js'
import {
  createInstrument, instrumentRole, instrumentForHit, instrumentSummary,
} from '../../public/marble-drop/js/instruments.js'
import { buildDropData, DROP_STYLES } from '../../web/src/render/mdPlan.js'
import { selectHits } from '../../public/marble-drop/js/level.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = rel => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

const DEMO_LYRICS = [
  { startMs: 400, text: '月光落在旧窗台' },
  { startMs: 6000, text: '风把思念轻轻吹来' },
  { startMs: 13200, text: '夜色慢慢白' },
  { startMs: 17600, text: '雨滴敲醒沉睡的街' },
  { startMs: 22800, text: '月光还是那么温柔' },
]
const DEMO_RHYTHM = {
  version: 2,
  beats: [410, 1210, 2010, 2810, 3620, 4300, 4500, 5210, 6010, 6810, 7610, 8410, 9210, 10010, 10810, 11620, 12410, 13210, 14010, 14810, 15610, 16410, 17210, 17610, 17850, 18090, 18330, 18580, 18800, 19050, 19290, 19530, 19770, 20010, 20260, 20490, 20730, 20970, 21210, 21450, 21690, 21930, 22170, 22810, 23610, 24410, 25210, 26010, 26820, 27610, 28410, 29210],
  fast: Array.from({ length: 52 }, (_, i) => (i >= 23 && i <= 41 ? 1 : 0)),
  strength: Array.from({ length: 52 }, (_, i) => (i % 7 === 0 ? 0.9 : 0.62)),
  beatPeriod: 790,
}

function treeSnapshot(root) {
  const out = []
  root.updateMatrixWorld(true)
  root.traverse((obj) => {
    if (!obj.isMesh && !obj.isGroup) return
    const mat = obj.material
    out.push({
      type: obj.type,
      geometry: obj.geometry?.type || '',
      pos: obj.position.toArray().map(v => +v.toFixed(5)),
      rot: [obj.rotation.x, obj.rotation.y, obj.rotation.z].map(v => +v.toFixed(5)),
      scale: obj.scale.toArray().map(v => +v.toFixed(5)),
      visible: obj.visible,
      mat: mat ? [mat.type, +(mat.opacity ?? 1).toFixed(5), +(mat.emissiveIntensity ?? 0).toFixed(5)] : null,
    })
  })
  return JSON.stringify(out)
}

function geometrySignature(root) {
  const kinds = []
  root.traverse((obj) => {
    if (obj.isMesh) kinds.push(obj.geometry?.type || '')
  })
  return kinds.sort().join(',')
}

console.log('\n== 1. 机关与声部映射 ==')
ok(INSTRUMENTS.length === 8 && INSTRUMENT_KEYS.length === 8, `提供 8 种机关（${INSTRUMENTS.length}）`)
ok(INSTRUMENTS.map(i => i.key).join(',') === 'piano,xylophone,chime,drum,gear,crystal,flower,bulb', '机关候选完整')
ok(INSTRUMENT_ROLES.map(r => r.key).join(',') === 'lead,backing,harmony,drums', '覆盖主旋律 / 伴奏 / 和声 / 鼓点')
ok(INSTRUMENT_MODES.map(m => m.key).join(',') === 'auto,manual,off', '支持画风自动 / 自定义 / 关闭')
ok(normalizeInstrument('bad').mode === 'off' && normalizeInstrumentKey('nope') === '', '非法输入安全回落（默认关闭机关，保留 v1 原道具外观）')
ok(normalizeInstrument(null).mode === 'off' && normalizeInstrument(undefined).mode === 'off', '未配置默认关闭机关')
ok(normalizeInstrument('off').mode === 'off' && normalizeInstrument('auto').mode === 'auto' && normalizeInstrument('manual').mode === 'manual', '历史字符串档位兼容（关闭机关切换生效）')
ok(normalizeInstrument({ mode: 'off' }).mode === 'off' && instrumentPlan({ mode: 'off' }).enabled === false, '对象关闭档不启用机关')
ok(instrumentPlan({ mode: 'auto' }, 'cosmic').map.lead === 'crystal', '画风自动按画风选机关（星轨 → 水晶）')
ok(instrumentPlan({ mode: 'manual', map: { lead: 'bulb', backing: 'gear', drums: 'drum' } }).map.lead === 'bulb', '自定义映射优先')
ok(instrumentPlan({ mode: 'off' }).enabled === false, '关闭档不启用机关')
ok(instrumentInfo('piano').name === '钢琴键' && instrumentMapLabel({ mode: 'off' }) === '关闭机关', '机关名称可读')
ok(instrumentSignature({ mode: 'manual', map: { lead: 'piano' } }) !== instrumentSignature({ mode: 'manual', map: { lead: 'crystal' } }), '映射变化进入缓存签名')
ok(instrumentPlan({ mode: 'auto' }).version === INSTRUMENT_VERSION, '机关计划带版本号')

for (const style of DROP_STYLES) {
  const map = instrumentMapForStyle(style.key)
  const keys = new Set(INSTRUMENT_ROLES.map(r => map[r.key]))
  ok(keys.size === 4 && [...keys].every(k => INSTRUMENT_KEYS.includes(k)), `${style.name}：四声部机关互不相同`)
}

console.log('\n== 2. 命中前静止 / 命中后触发 ==')
for (const key of INSTRUMENT_KEYS) {
  const fixture = createInstrument(key, { r1: 0.37, r2: 0.61 }, new THREE.Color('#8fd4ff'), { kind: 'flat', rad: 0.55, scale: 0.5 })
  ok(!!fixture && fixture.group.children.length > 0, `${key}：机关模型创建成功`)
  if (!fixture) continue
  const rest = treeSnapshot(fixture.group)
  fixture.update(-0.01, 0)
  const beforeHit = treeSnapshot(fixture.group)
  ok(rest === beforeHit, `${key}：命中前保持静止`)
  fixture.update(0.08, 0.08)
  const hitA = treeSnapshot(fixture.group)
  ok(hitA !== rest, `${key}：真实命中后出现机关演出`)
  fixture.update(-1, 0)
  fixture.update(0.08, 0.08)
  const hitB = treeSnapshot(fixture.group)
  ok(hitA === hitB, `${key}：动画是时间纯函数，可逐帧重放`)
}
{
  const sigs = INSTRUMENT_KEYS.map(key => geometrySignature(
    createInstrument(key, { r1: 0.3, r2: 0.6 }, new THREE.Color('#8fd4ff'), { scale: 0.5 })?.group,
  ))
  ok(new Set(sigs).size === INSTRUMENT_KEYS.length, '8 种机关几何形态互不相同')
}

console.log('\n== 3. 声部归属与映射计数 ==')
{
  const ens = {
    ensemble: true,
    balls: [
      { id: 0, trackId: 'lead' }, { id: 1, trackId: 'backing' },
      { id: 2, trackId: 'harmony' }, { id: 3, trackId: 'drums' },
    ],
    hits: [{ ball: 0 }, { ball: 1 }, { ball: 0 }],
  }
  ok(instrumentRole({ ball: 0 }, ens) === 'lead' && instrumentRole({ ball: 1 }, ens) === 'backing', '动态合奏按轨道角色归属')
  ok(instrumentRole({ ball: 3 }, ens) === 'drums', '鼓点轨映射到鼓点角色')
  const cfg = instrumentPlan({ mode: 'auto' }, 'auto')
  const picked = [0, 1, 3].map(ball => instrumentForHit(cfg, { ball }, ens))
  ok(picked[0] === 'piano' && picked[1] === 'xylophone' && picked[2] === 'drum', '主旋律 / 伴奏 / 鼓点机关可区分')
  ok(new Set(picked).size === 3, '动态合奏声部机关视觉不同')
  const allDistinct = [0, 1, 2, 3].map(ball => instrumentForHit(cfg, { ball }, ens))
  ok(new Set(allDistinct).size === 4, '动态合奏四轨映射输出四种不同机关')
  const bands = { split: 'bands', ballCount: 2, balls: [{ id: 0, band: 2, melody: true }, { id: 1, band: 0, melody: false }], hits: [{ ball: 0 }, { ball: 1 }] }
  ok(instrumentRole({ ball: 0 }, bands) === 'lead' && instrumentRole({ ball: 1 }, bands) === 'drums', '按声部分球沿用主旋律 / 鼓点角色')
  const bandTwo = { split: 'bands', ballCount: 2, balls: [{ id: 0, band: 1 }, { id: 1, band: 2 }], hits: [{ ball: 0 }, { ball: 1 }] }
  const bandRoles = [0, 1].map(ball => instrumentRole({ ball }, bandTwo))
  ok(instrumentRole({ ball: 0 }, bandTwo) === 'backing' && instrumentRole({ ball: 1 }, bandTwo) === 'harmony', '按声部分球非主旋律角色不塌缩为主旋律')
  ok(new Set(bandRoles).size === 2, '按声部分球两球声部角色不同')
  const count = { split: 'count', ballCount: 2, balls: [{ id: 0, band: 0 }, { id: 1, band: 1 }], hits: [{ ball: 0 }, { ball: 1 }] }
  ok(instrumentRole({ ball: 0 }, count) === 'lead' && instrumentRole({ ball: 1 }, count) === 'backing', '按数量双球角色不混淆')
  const single = { split: 'count', ballCount: 1, balls: [{ id: 0, band: 0 }], hits: [{ ball: 0 }] }
  ok(instrumentRole({ ball: 0 }, single) === 'lead', '单球默认主旋律角色')
  const summary = instrumentSummary(cfg, ens)
  ok(summary.enabled && summary.distinct === 2 && summary.roles.lead === 2 && summary.roles.backing === 1, '机关摘要统计命中归属')
}

console.log('\n== 4. 8 套画风与拍点守恒 ==')
for (const style of DROP_STYLES) {
  const built = buildDropData({
    title: '机关验收', durationMs: 30000, lines: DEMO_LYRICS, rhythm: DEMO_RHYTHM, seed: 1,
    style: style.key, instrument: { mode: 'auto' },
  })
  const hits = selectHits(built.plan, built.beats, built.lyrics)
  const maxOff = Math.max(...hits.map(h => Math.min(...built.beats.beats.map(b => Math.abs(b - h.t)))))
  ok(hits.length === 52 && maxOff <= 0.025, `${style.name}：机关层不改真实拍点（${hits.length} 撞）`)
  ok(built.plan.instrument?.enabled && built.plan.instrument.version === INSTRUMENT_VERSION, `${style.name}：机关计划随建台下发`)
  ok(Object.keys(built.plan.instrument.map).length === 4, `${style.name}：四声部映射完整`)
}
{
  const one = buildDropData({ lines: DEMO_LYRICS, rhythm: DEMO_RHYTHM, durationMs: 30000, split: 'count', balls: 1 })
  const two = buildDropData({ lines: DEMO_LYRICS, rhythm: DEMO_RHYTHM, durationMs: 30000, split: 'count', balls: 2 })
  ok(selectHits(one.plan, one.beats, one.lyrics).length === selectHits(two.plan, two.beats, two.lyrics).length, '单球 / 双球碰撞数量一致')
  ok(one.plan.instrument.map.lead === 'piano' && two.plan.instrument.map.backing === 'xylophone', '单双球共享声部机关映射')
}

console.log('\n== 5. 只改外观 / 保存与 UI ==')
{
  const instruments = read('../../public/marble-drop/js/instruments.js')
  const props = read('../../public/marble-drop/js/props.js')
  const scene = read('../../public/marble-drop/js/scene.js')
  const level = read('../../public/marble-drop/js/level.js')
  const host = read('../../public/marble-drop/host.html')
  const md = read('../../web/src/render/mdPlan.js')
  const drop = read('../../web/src/pages/Drop.vue')
  const versions = read('../../web/src/render/dropVersions.js')
  const presets = read('../../web/src/render/dropPresets.js')
  const report = read('../../web/src/render/exportReport.js')
  const sw = read('../../public/sw.js')
  ok((instruments.match(/const on = age >= 0/g) || []).length === 8, '8 种机关均以命中年龄 ≥0 作为触发门槛')
  ok(!/Math\.random|Date\.now|performance\.now|setTimeout|setInterval/.test(instruments), '机关动画无随机 / 墙钟 / 定时推进')
  ok(!level.includes("from './instruments.js'") && level.includes('instrument: plan.instrument || null'), '关卡物理不读取机关动画')
  ok(md.includes('plan.instrument = instrumentPlan(instrument, styleKey)'), '建台计划下发机关映射')
  ok(props.includes("from './instruments.js'") && props.includes('instrument.update(-1, 0)') && props.includes('instrument.update(age, t)'), '道具只在命中年龄到来时推进机关动画')
  ok(scene.includes('instrumentForHit(meta.instrument, h, lv)') && scene.includes('...propOpts, instrument, instrumentColor'), '引擎按命中声部选择机关并保留球色')
  ok(host.includes('instrument: instrumentSummary(level.meta?.instrument, level)'), '宿主页暴露机关摘要用于观测')
  const instrumentPanel = read('../../web/src/components/drop/InstrumentPanel.vue')
  ok(instrumentPanel.includes('data-testid="instrument-card"') && instrumentPanel.includes('data-testid="`instrument-role-${r.key}`"'), '纸墙提供机关映射 UI（已抽入 InstrumentPanel 组件）')
  ok(drop.includes('setInstrumentMode(') && drop.includes('setInstrumentRole('), '用户可以切换机关模式与声部映射')
  ok(drop.includes('instrument: normalizeInstrument(cfg.instrument)') && drop.includes('|instrument:${normalizeInstrument(cfg.instrument)}'), '机关映射进入作品快照与布局缓存隔离')
  ok(versions.includes('out.instrument = normalizeInstrument(src.instrument)') && versions.includes("assign('instrument', snap.instrument)"), '机关映射进入版本指纹与撤销恢复')
  ok(presets.includes('instrument: normalizeInstrument(src.instrument)') && presets.includes('cfg.instrument = normalizeInstrument(view.instrument)'), '个人模板保存并应用机关映射')
  ok(report.includes('乐器机关：${instrumentMapLabel(compositionInstrument)}') && report.includes('instrument,'), '导出报告记录机关映射')
  ok(sw.includes("const CACHE_VERSION = 'md-v39'"), 'SW 缓存版本递增（md-v39）')
}

console.log('\n== 6. 门禁与注册 ==')
{
  const pkg = JSON.parse(read('../../package.json'))
  ok(typeof pkg.scripts['verify:instrument'] === 'string', 'package.json 提供 verify:instrument')
  ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-instrument.mjs'), '验证串入 verify:all')
  ok(read('../../scripts/verify/verify-camera.mjs').includes("md-v39"), '运镜门禁同步当前缓存版本')
}

if (fails) { console.error(`\n✗ verify:instrument 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:instrument 全部通过')
