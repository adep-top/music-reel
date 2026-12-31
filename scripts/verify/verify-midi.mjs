// E-11 MIDI 文件导入：解析正确性 / 事件不插值 / 同轨同刻合并跨轨保留 / 两轨白名单 / 门禁串入。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseMidiToEvents, parseMidiHeader, roleForTrack, MIDI_IMPORT_VERSION } from '../../web/src/render/midiImport.js'
import { normalizeScore } from '../../web/src/render/ensemblePlan.js'

let fails = 0
const throws = (fn) => { try { fn(); return false } catch { return true } }
const ok = (condition, message) => {
  if (condition) console.log('  ✓', message)
  else { fails++; console.error('  ✗', message) }
}
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

// 手工构造一个最小 MIDI：format 0，1 轨，480 division，两个音符 C4(60) 与 E4(64)。
function buildMidi() {
  const enc = new TextEncoder()
  const head = new Uint8Array(14)
  head.set(enc.encode('MThd'), 0)
  new DataView(head.buffer).setUint32(4, 6, false)
  new DataView(head.buffer).setUint16(8, 0, false)
  new DataView(head.buffer).setUint16(10, 1, false)
  new DataView(head.buffer).setInt16(12, 480, false)
  // track: delta0, note-on(60, vel100), delta480, note-off(60), delta0, note-on(64, vel80), delta480, note-off(64), end
  const track = new Uint8Array([
    0x00, 0x90, 60, 100,
    0x83, 0x60, 0x80, 60, 0,
    0x00, 0x90, 64, 80,
    0x83, 0x60, 0x80, 64, 0,
    0x00, 0xff, 0x2f, 0x00,
  ])
  const out = new Uint8Array(14 + 8 + track.length)
  out.set(head, 0)
  out.set(enc.encode('MTrk'), 14)
  new DataView(out.buffer).setUint32(18, track.length, false)
  out.set(track, 22)
  return out.buffer
}

console.log('\n== 1. 头部与版本 ==')
ok(MIDI_IMPORT_VERSION === 1, 'MIDI 导入版本号')
const header = parseMidiHeader(buildMidi())
ok(header.format === 0, '识别 format 0')
ok(header.nTracks === 1, '识别 1 轨')
ok(header.division === 480, '识别 division 480')
ok(throws(() => parseMidiHeader(new Uint8Array(8).buffer)), '非法头抛错')
ok(throws(() => parseMidiHeader(new TextEncoder().encode('RIFF....').buffer)), '非 MIDI 抛错')

console.log('\n== 2. 事件解析与时刻不插值 ==')
const parsed = parseMidiToEvents(buildMidi(), { durationMs: 2000 })
ok(parsed.events.length === 2, '解析出 2 个音符事件')
ok(parsed.events[0].tMs === 0, '首事件从 0ms 开始，不插值')
ok(parsed.events[0].endMs === 500, '480 tick @ 480tps = 500ms')
ok(parsed.events[1].tMs === 500, '第二事件从 500ms 开始，不插值')
ok(parsed.events[1].endMs === 1000, '第二事件 1000ms 结束')
ok(parsed.events[0].strength > 0 && parsed.events[0].strength <= 1, '力度映射为强度')

console.log('\n== 3. 轨道角色 ==')
ok(roleForTrack({ trackIndex: 0, trackName: 'Melody' }) === 'lead', '旋律轨映射 lead')
ok(roleForTrack({ trackIndex: 1, trackName: 'Bass' }) === 'backing', '贝斯轨映射 backing')
ok(roleForTrack({ trackIndex: 0 }) === 'lead', '无名轨按序号映射 lead')
ok(roleForTrack({ trackIndex: 1 }) === 'backing', '无名轨按序号映射 backing')

console.log('\n== 4. 与 normalizeScore 兼容 ==')
const normalized = normalizeScore(parsed.events, 2000)
ok(normalized.length === 2, 'normalizeScore 接受 MIDI 事件表')
ok(normalized.every(e => ['lead', 'backing', 'harmony', 'drums'].includes(e.trackId)), '事件轨道合法')

console.log('\n== 5. 事件合并规则 ==')
const twoTracks = [
  { trackId: 'lead', tMs: 1000, strength: .8, eventId: 'a' },
  { trackId: 'lead', tMs: 1000, strength: .5, eventId: 'b' },
  { trackId: 'backing', tMs: 1000, strength: .6, eventId: 'c' },
]
const merged = normalizeScore(twoTracks, 2000)
ok(merged.length === 2, '同轨同刻合并、跨轨同刻保留')
ok(merged[0].strength === .8, '同轨同刻取最大力度')

console.log('\n== 6. Drop / EnsemblePanel 集成 ==')
const panel = read('../../web/src/components/EnsemblePanel.vue')
ok(panel.includes('parseMidiToEvents'), '合奏面板调用 MIDI 解析')
ok(panel.includes('data-testid="ensemble-midi"'), 'MIDI 导入入口可定位')
const module = read('../../web/src/render/midiImport.js')
ok(!/Math\.random|Date\.now|performance\.now/.test(module), 'MIDI 模块无随机 / 墙钟')

console.log('\n== 7. 门禁 ==')
const pkg = JSON.parse(read('../../package.json'))
ok(typeof pkg.scripts['verify:midi'] === 'string', 'package.json 提供 verify:midi')
ok(read('../../scripts/verify/verify-all.mjs').includes('scripts/verify/verify-midi.mjs'), '验证串入 verify:all')

if (fails) { console.error(`\n✗ verify:midi 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:midi 全部通过')
