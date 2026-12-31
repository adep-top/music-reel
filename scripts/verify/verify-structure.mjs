// E-10 音乐结构识别：能量包络 / 真实起音候选 / 人工修正白名单 / 不改拍点 / 门禁串入。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  STRUCTURE_VERSION, STRUCTURE_LABELS, detectStructure, normalizeStructureSegment,
} from '../../web/src/render/structureDetect.js'

let fails = 0
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

console.log('\n== 1. 版本与标签 ==')
ok(STRUCTURE_VERSION === 1, '结构识别版本号')
ok(Object.keys(STRUCTURE_LABELS).length >= 6, '覆盖前奏 / 主歌 / 过渡 / 副歌 / 间奏 / 尾奏')

console.log('\n== 2. 真实证据不足不虚构 ==')
ok(detectStructure({ durationSec: 30, onsets: [] }) === null, '无真实起音不检测')
ok(detectStructure({ durationSec: 30, onsets: [{ t: 1, v: .8 }] }) === null, '单一起音证据不足')
ok(detectStructure({ durationSec: 0, onsets: [{ t: 1, v: .8 }] }) === null, '非法时长不检测')

console.log('\n== 3. 能量峰识别副歌 ==')
const onsets = Array.from({ length: 180 }, (_, i) => ({ t: i * 0.5, v: 0.8 }))
const peaks = {
  cols: 240,
  min: new Array(240).fill(-20),
  max: new Array(240).fill(20),
  rms: new Array(240).fill(0),
}
for (let i = 96; i < 168; i++) { peaks.min[i] = -60; peaks.max[i] = 60 }
const result = detectStructure({ durationSec: 120, onsets, peaks })
ok(!!result?.detected, '有能量峰且起音充足时检测到结构')
ok(result.segments.some((s) => s.label === '副歌'), '识别到副歌候选')
ok(result.segments.every((s) => s.startSec >= 0 && s.endSec <= 120), '段落落在曲长内')
ok(result.confidence > 0 && result.confidence <= 1, '置信度可读')

console.log('\n== 4. 人工修正白名单 ==')
const seg = result.segments[0]
ok(normalizeStructureSegment({ startSec: 0, endSec: 10, label: '副歌' }, 120)?.label === 'chorus', '中文标签归一为内部标签')
ok(normalizeStructureSegment({ startSec: 0, endSec: 10, label: '主歌' }, 120)?.label === 'verse', '主歌标签合法')
ok(normalizeStructureSegment({ startSec: -1, endSec: 10, label: '主歌' }, 120) === null, '负起点拒绝')
ok(normalizeStructureSegment({ startSec: 10, endSec: 5, label: '主歌' }, 120) === null, '终点早于起点拒绝')
ok(normalizeStructureSegment({ startSec: 0, endSec: 10, label: '乱写' }, 120)?.label === 'verse', '未知标签回落主歌')

console.log('\n== 5. Drop 集成与拍点隔离 ==')
const drop = read('../../web/src/pages/Drop.vue')
ok(drop.includes('detectStructure('), '纸墙调用结构检测')
ok(drop.includes('structureInfo'), '结构候选状态存在')
const structureCard = read('../../web/src/components/drop/StructureCard.vue')
ok(structureCard.includes('data-testid="structure-card"'), '结构卡可定位（已抽入 StructureCard 组件）')
const sectionPanel = read('../../web/src/components/drop/SectionPanel.vue')
ok(sectionPanel.includes('data-testid="structure-label"'), '分段列表显示结构标签（已抽入 SectionPanel 组件）')
ok(drop.includes('setStructureLabel('), '支持人工修正结构标签')
ok(drop.includes('structure: (cfg.structure || []).map'), '结构修正随作品保存')
ok(drop.includes('cfg.structure = d.structure.map'), '加载作品恢复结构修正')
ok(!/structure.*\.\s*(seed|hits|beats|ball)/.test(drop.slice(drop.indexOf('applyStructureDetection'), drop.indexOf('applyStructureDetection') + 500)), '结构检测不改拍点字段')
const module = read('../../web/src/render/structureDetect.js')
ok(!/Math\.random|Date\.now|performance\.now/.test(module), '结构模块无随机 / 墙钟')

console.log('\n== 6. 门禁 ==')
const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:structure'] === 'string', 'package.json 提供 verify:structure')
ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-structure.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:structure 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:structure 全部通过')
