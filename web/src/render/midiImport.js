// E-11 MIDI 文件导入适配层：把 Standard MIDI File（SMF format 0/1）解析成
// 与 `normalizeScore` 兼容的多轨事件表（trackId / tMs / endMs / strength / eventId）。
// 纯函数、无随机、无墙钟；事件时刻不因导入被插值、抽稀或静默合并，
// 同轨同刻按 normalizeScore 既有规则合并，跨轨同刻保留。
// 首版只允许两轨（EnsemblePanel 侧的白名单约束），三四轨压力与真机帧率验收后再开放。

export const MIDI_IMPORT_VERSION = 1

// 轨道角色映射：MIDI track 名 → 合奏既有 trackId（lead / backing / harmony / drums）
export const MIDI_TRACK_ROLES = [
  { trackId: 'lead', names: ['melody', 'melodies', 'melody line', '主旋律', '人声', 'right hand', 'right-hand', 'rh', 'piano right', 'lead'] },
  { trackId: 'backing', names: ['bass', 'bassline', 'left hand', 'left-hand', 'lh', 'piano left', '伴奏', 'chords', 'chord', 'accompaniment', 'comping'] },
  { trackId: 'harmony', names: ['harmony', 'pad', 'strings', '伴奏和声'] },
  { trackId: 'drums', names: ['drums', 'drum', 'drumset', 'drum set', 'percussion', 'percs', '鼓', '鼓组', 'kick'] },
]
const ROLE_BY_NAME = new Map()
for (const role of MIDI_TRACK_ROLES) for (const n of role.names) ROLE_BY_NAME.set(n, role.trackId)

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

/** 读取 MIDI 头并返回 { format, nTracks, division }；输入非法抛中文错误。 */
export function parseMidiHeader(bytes) {
  const view = bytes instanceof DataView
    ? bytes
    : bytes instanceof ArrayBuffer
      ? new DataView(bytes)
      : new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.byteLength < 14) throw Error('MIDI 文件过短或已损坏')
  const tag = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))
  if (tag !== 'MThd') throw Error('不是有效的 MIDI 文件（缺少 MThd 头）')
  const len = view.getUint32(4, false)
  if (len < 6) throw Error('MIDI 头长度非法')
  const format = view.getUint16(8, false)
  const nTracks = view.getUint16(10, false)
  const division = view.getInt16(12, false)
  if (format > 2) throw Error('暂不支持 MIDI 格式 ' + format)
  if (nTracks < 1) throw Error('MIDI 文件没有轨道')
  if (division <= 0) throw Error('MIDI 节拍分辨率非法')
  return { format, nTracks, division, view, bytes }
}

/** 变长数量（Variable-Length Quantity）。 */
function readVarLen(view, offset) {
  let value = 0
  for (let i = 0; i < 4; i++) {
    if (offset >= view.byteLength) throw Error('MIDI 数据被截断')
    const b = view.getUint8(offset++)
    value = (value << 7) | (b & 0x7f)
    if (!(b & 0x80)) break
  }
  return { value, offset }
}

/** 收集一条轨道的所有 note-on / note-off 与轨道名（meta text）。 */
function collectTrackNotes(view, start, end, division) {
  let offset = start
  let tick = 0
  let runningStatus = 0
  const notes = []
  const open = new Map()
  let trackName = ''
  let tempoUs = null
  while (offset < end) {
    const { value: delta, offset: next } = readVarLen(view, offset)
    offset = next
    tick += delta
    if (offset >= view.byteLength) break
    let status = view.getUint8(offset)
    if (status & 0x80) { runningStatus = status; offset++ } else status = runningStatus
    if (!status) break
    const type = status & 0xf0
    if (type === 0x90 || type === 0x80) {
      if (offset + 1 >= view.byteLength) break
      const note = view.getUint8(offset)
      const vel = view.getUint8(offset + 1)
      offset += 2
      if (type === 0x90 && vel > 0) {
        open.set(note, { startTick: tick, velocity: vel })
      } else {
        const rec = open.get(note)
        if (rec) {
          open.delete(note)
          notes.push({ note, startTick: rec.startTick, endTick: Math.max(tick, rec.startTick + 1), velocity: rec.velocity })
        }
      }
    } else if (type === 0xb0 || type === 0xe0 || type === 0xa0 || type === 0xc0 || type === 0xd0) {
      const n = type === 0xb0 || type === 0xa0 || type === 0xe0 ? 2 : 1
      offset += n
    } else if (status === 0xff) {
      if (offset >= view.byteLength) break
      const metaType = view.getUint8(offset)
      offset++
      const { value: metaLen, offset: afterLen } = readVarLen(view, offset)
      offset = afterLen
      const metaEnd = offset + metaLen
      if (metaEnd > view.byteLength) break
      if (metaType === 0x03 && !trackName) {
        trackName = new TextDecoder().decode(new Uint8Array(view.buffer, view.byteOffset + offset, metaLen))
      } else if (metaType === 0x51 && metaLen === 3 && tempoUs === null) {
        tempoUs = ((view.getUint8(offset) << 16) | (view.getUint8(offset + 1) << 8) | view.getUint8(offset + 2)) * 1000
      }
      offset = metaEnd
    } else {
      offset++
    }
  }
  for (const [note, rec] of open) notes.push({ note, startTick: rec.startTick, endTick: Math.max(tick, rec.startTick + 1), velocity: rec.velocity })
  return { notes: notes.sort((a, b) => a.startTick - b.startTick || a.note - b.note), trackName, tempoUs }
}

/** 轨道名 → 合奏 trackId；未命中按轨道序号在 lead/backing 间交替。 */
export function roleForTrack({ trackIndex, trackName } = {}) {
  const name = String(trackName || '').trim().toLowerCase()
  if (ROLE_BY_NAME.has(name)) return ROLE_BY_NAME.get(name)
  return trackIndex % 2 === 0 ? 'lead' : 'backing'
}

/** 解析 MIDI 字节 → 事件表（供 normalizeScore）。 */
export function parseMidiToEvents(bytes, opts = {}) {
  const { format, nTracks, division, view } = parseMidiHeader(bytes)
  const tracks = []
  let offset = 14
  for (let t = 0; t < nTracks; t++) {
    if (offset + 8 > view.byteLength) throw Error('MIDI 轨道数据被截断')
    const tag = String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3))
    if (tag !== 'MTrk') throw Error('第 ' + (t + 1) + ' 条轨道缺少 MTrk 标记')
    const len = view.getUint32(offset + 4, false)
    offset += 8
    const end = Math.min(view.byteLength, offset + len)
    const collected = collectTrackNotes(view, offset, end, division)
    tracks.push({ notes: collected.notes, trackName: collected.trackName, trackId: roleForTrack({ trackIndex: t, trackName: collected.trackName }), tempoUs: collected.tempoUs })
    offset = end
  }

  // tempo：优先 track 0 的 tempo meta；找不到用 500000us（120bpm）。tickPerSec 与
  // durationMs 都可由调用方给定（离线 / 浏览器解码一致），不引入墙钟。
  const tempoUs = tracks.reduce((acc, tr) => (tr.tempoUs && tr.tempoUs > 0 ? tr.tempoUs : acc), 500000)
  const tickPerSec = clamp(Number(opts.tickPerSec) > 0 ? Number(opts.tickPerSec) : division / (tempoUs / 1e6), 0.001, 1e6)
  const durationMs = Number.isFinite(opts.durationMs) ? Math.max(1, opts.durationMs) : 0

  const events = []
  for (const tr of tracks) {
    for (const n of tr.notes) {
      const tMs = Math.round((n.startTick / tickPerSec) * 1000)
      const endMs = Math.round((n.endTick / tickPerSec) * 1000)
      if (durationMs && (tMs < 0 || tMs > durationMs || endMs <= tMs || endMs > durationMs + 1)) continue
      events.push({ trackId: tr.trackId, tMs, endMs: Math.max(tMs + 1, endMs), strength: clamp(n.velocity / 127, 0.05, 1), eventId: `m${tr.notes.indexOf(n)}-${tMs}`, source: 'midi', note: n.note, velocity: n.velocity })
    }
  }
  return { events, tracks: tracks.map(t => ({ trackId: t.trackId, trackName: t.trackName, notes: t.notes.length })), meta: { format, division, tickPerSec } }
}
