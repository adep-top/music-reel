// E-24 个人模板收藏：白名单 / 本机存取 / 重命名删除 / 应用不越界 / 集成静态口径。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  applyPreset, deletePreset, normalizePreset, PRESET_STORE_LIMIT,
  readPresets, renamePreset, savePreset,
} from '../../web/src/render/dropPresets.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

function storage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, value),
    removeItem: key => map.delete(key),
  }
}

const full = () => ({
  offsetMs: 120,
  lyrics: [{ startMs: 1000, text: '不要复制歌词' }],
  sections: [{ startSec: 0, wall: '#111', prop: ['note'], density: 'auto' }],
  style: 'moon',
  material: 'glass',
  camera: 'macro',
  instrument: { mode: 'manual', map: { lead: 'crystal', backing: 'gear', harmony: 'chime', drums: 'drum' } },
  split: 'count',
  balls: 2,
  disabledBands: [0],
  ensemble: {
    enabled: true, relay: true, input: 'score', maxTracks: 3,
    edits: { 1: { ball: 'B' } }, gains: { A: 2 }, sound: true,
  },
})

console.log('\n== 1. 模板白名单 ==')
{
  const view = normalizePreset({ id: 'p1', label: '星空', at: 1, snapshot: full() })
  ok(view.snapshot.style === 'moon' && view.snapshot.split === 'count', '画风与分球进入模板')
  ok(view.snapshot.material === 'glass' && view.snapshot.camera === 'macro', '材质与运镜进入模板')
  ok(view.snapshot.instrument.mode === 'manual' && view.snapshot.instrument.map.lead === 'crystal', '乐器机关映射进入模板')
  ok(view.snapshot.balls === 2 && view.snapshot.disabledBands.join(',') === '0', '球数与禁用声部进入模板')
  ok(view.snapshot.ensemble.enabled === true && view.snapshot.ensemble.relay === true, '合奏开关与双球进入模板')
  ok(view.snapshot.ensemble.maxTracks === 3 && view.snapshot.ensemble.input === 'mix', '轨道数保留、score 归属不复制')
  ok(Object.keys(view.snapshot.ensemble.edits || {}).length === 0, '手工合奏改派不进入模板')
  ok(Object.keys(view.snapshot.ensemble.gains || {}).length === 0, '合奏增益不进入模板')
  ok(!('offsetMs' in view.snapshot) && !('lyrics' in view.snapshot) && !('sections' in view.snapshot), '相位 / 歌词 / 分段不进入模板')
  ok(normalizePreset({ id: '', label: 'x', at: 1, snapshot: full() }) === null, '非法 id 安全剔除')
  ok(normalizePreset({ id: 'p2', label: 'x', at: 'bad', snapshot: full() }) === null, '非法时间安全剔除')
  ok(normalizePreset({ id: 'p3', label: 'x', at: 1, snapshot: {} }) === null, '缺快照安全剔除')
}

console.log('\n== 2. 本机存取与重命名删除 ==')
{
  const store = storage()
  const saved = savePreset(full(), '星空模板', store)
  ok(saved && readPresets(store).length === 1, '保存模板')
  ok(readPresets(store)[0].label === '星空模板', '模板标签可读')
  ok(renamePreset(saved.id, '夜航模板', store) === true, '重命名模板')
  ok(readPresets(store)[0].label === '夜航模板', '重命名后可读')
  ok(deletePreset(saved.id, store) === true, '删除模板')
  ok(readPresets(store).length === 0, '删除后列表更新')
  const rich = storage()
  for (let i = 0; i < 12; i++) savePreset(full(), `模板 ${i + 1}`, rich)
  ok(readPresets(rich).length === PRESET_STORE_LIMIT, `模板数量上限（${readPresets(rich).length}）`)
  ok(readPresets(storage({ 'mr-drop-presets': '{bad' })).length === 0, '损坏数据安全回落')
}

console.log('\n== 3. 应用模板不越界 ==')
{
  const cfg = {
    style: 'auto', material: 'auto', camera: 'stable',
    instrument: { mode: 'auto', map: {} },
    split: 'auto', balls: null, disabledBands: [],
    ensemble: { enabled: false, relay: false, input: 'mix', maxTracks: 2, edits: {}, gains: {}, sound: false },
    offsetMs: 80, lyrics: [{ startMs: 1, text: '保留' }],
    sections: [{ startSec: 0, wall: '#222', prop: ['note'], density: 'auto' }],
  }
  ok(applyPreset(cfg, full()) === true, '应用模板成功')
  ok(cfg.style === 'moon' && cfg.split === 'count' && cfg.balls === 2, '画风 / 分球 / 球数被模板覆盖')
  ok(cfg.material === 'glass' && cfg.camera === 'macro', '材质 / 运镜被模板覆盖')
  ok(cfg.instrument.mode === 'manual' && cfg.instrument.map.lead === 'crystal', '机关映射被模板覆盖')
  ok(cfg.offsetMs === 80 && cfg.lyrics.length === 1 && cfg.sections.length === 1, '相位 / 歌词 / 分段保持不变')
  ok(Object.keys(cfg.ensemble.edits || {}).length === 0 && Object.keys(cfg.ensemble.gains || {}).length === 0, '应用后不注入手工改派 / 增益')
  ok(applyPreset(null, full()) === false, '非法配置安全拒绝')
  ok(applyPreset(cfg, null) === false, '非法模板安全拒绝')
}

console.log('\n== 4. Drop.vue 集成口径 ==')
{
  const drop = read('../../web/src/pages/Drop.vue')
  ok(drop.includes("from '../render/dropPresets.js'"), 'Drop 使用模板模块')
  const versionPanel = read('../../web/src/components/drop/VersionPanel.vue')
  ok(versionPanel.includes('data-testid="preset-card"') && versionPanel.includes('data-testid="preset-list"'), '模板面板存在（已抽入 VersionPanel 组件）')
  ok(versionPanel.includes('data-testid="save-preset"'), '保存入口存在（已抽入 VersionPanel 组件）')
  ok(versionPanel.includes('data-testid="apply-preset"'), '应用入口存在（已抽入 VersionPanel 组件）')
  ok(versionPanel.includes('data-testid="rename-preset"') && versionPanel.includes('data-testid="delete-preset"'), '重命名与删除入口存在（已抽入 VersionPanel 组件）')
  ok(drop.includes('scheduleRebuild(0)'), '应用模板触发重建')
  ok(versionPanel.includes('模板只保存画风、材质、运镜、乐器机关、分球方式和合奏策略'), '模板范围有可读说明（已抽入 VersionPanel 组件）')
  const all = read('../../scripts/verify/verify-all.mjs')
  ok(all.includes('scripts/verify/verify-preset.mjs'), '验证串入 verify:all')
}

if (fails) { console.error(`\n✗ verify:preset 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:preset 全部通过')
