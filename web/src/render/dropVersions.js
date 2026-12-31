// E-17 作品版本管理：撤销/重做、另存副本、导出状态三态。
// 口径：
// - 纯函数，无浏览器依赖，可离线回归；
// - 只比较「编排配置」，不触碰拍点 / 碰撞数量 / 物理；
// - 指纹只用于判断「当前编排是否已经导出过」，不承担安全用途。

import { simpleHash } from './layoutCache.js'
import { normalizeInstrument } from './instrumentPlan.js'

export const VERSION_HISTORY_LIMIT = 40
export const EXPORTED_SNAPSHOT_PREFIX = 'mr-drop-exported:'
export const VERSION_STORE_PREFIX = 'mr-drop-versions:'
export const VERSION_STORE_LIMIT = 10

/** 稳定序列化：对象键排序，保证同一份配置每次算出同一个指纹。 */
export function stableStringify(value) {
  if (value === null || value === undefined) return 'null'
  if (typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  // 值为 undefined 的键与「键不存在」等价：JSON 落库会丢掉 undefined 键，
  // 刷新后读回来是 undefined，若不归一会让同一份编排算出两个指纹（误报「有未导出的修改」）。
  const keys = Object.keys(value).filter(k => value[k] !== undefined).sort()
  return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`
}

/** 编排配置指纹：用于判断「当前编排」与「已导出的编排」是否一致。 */
export function configFingerprint(snapshot) {
  return simpleHash(stableStringify(fingerprintView(snapshot)))
}

/**
 * 指纹视图：只保留影响成片的编排字段，并把易变形状归一化
 * （歌词只取时间与文本、分段只取锚点与外观、合奏只取参与方与音色），
 * 保证「导出时的编排」与「刷新后读回来的编排」算出同一个指纹。
 */
export function fingerprintView(snapshot) {
  const src = snapshot && typeof snapshot === 'object' ? snapshot : {}
  const out = {}
  if (src.offsetMs !== undefined) out.offsetMs = Number(src.offsetMs) || 0
  if (src.lineShifts !== undefined) out.lineShifts = (src.lineShifts || []).map(v => Number(v) || 0)
  if (src.snap !== undefined) out.snap = src.snap === true
  if (src.lyrics !== undefined) {
    out.lyrics = (src.lyrics || []).map(l => ({ startMs: Number(l?.startMs) || 0, text: String(l?.text ?? '') }))
  }
  if (src.lyricsOrig !== undefined) {
    out.lyricsOrig = (src.lyricsOrig || []).map(l => ({ startMs: Number(l?.startMs) || 0, text: String(l?.text ?? '') }))
  }
  if (src.sections !== undefined) {
    out.sections = (src.sections || []).map(s => ({
      startSec: Number(s?.startSec) || 0,
      wall: String(s?.wall ?? ''),
      prop: Array.isArray(s?.prop) ? s.prop.map(String) : (s?.prop ? [String(s.prop)] : []),
      density: String(s?.density ?? ''),
    }))
  }
  if (src.loop !== undefined) out.loop = src.loop === true
  if (src.lyricsOff !== undefined) out.lyricsOff = src.lyricsOff === true
  if (src.style !== undefined) out.style = String(src.style ?? '')
  if (src.material !== undefined) out.material = String(src.material ?? '')
  if (src.camera !== undefined) out.camera = String(src.camera ?? '')
  if (src.instrument !== undefined) out.instrument = normalizeInstrument(src.instrument)
  if (src.autoStyle !== undefined) out.autoStyle = String(src.autoStyle ?? '')
  if (src.split !== undefined) out.split = String(src.split ?? '')
  if (src.balls !== undefined) out.balls = src.balls === null ? null : (Number(src.balls) || null)
  if (src.disabledBands !== undefined) out.disabledBands = (src.disabledBands || []).map(Number).sort((a, b) => a - b)
  if (src.ensemble !== undefined) {
    const e = src.ensemble || {}
    out.ensemble = {
      enabled: e.enabled === true,
      relay: e.relay === true,
      input: String(e.input ?? 'mix'),
      maxTracks: Number(e.maxTracks) || 2,
      sound: e.sound === true,
      edits: e.edits || {},
      gains: e.gains || {},
    }
  }
  return out
}

function clone(value) {
  if (value === null || value === undefined) return value
  return JSON.parse(JSON.stringify(value))
}

/**
 * 撤销 / 重做历史。只保存「改动前」的编排快照，重做时把当前状态压回历史。
 * @param {{limit?: number}} options
 */
export function createVersionHistory({ limit = VERSION_HISTORY_LIMIT } = {}) {
  const cap = Math.max(1, Number(limit) || VERSION_HISTORY_LIMIT)
  let past = []
  let future = []
  return {
    get canUndo() { return past.length > 0 },
    get canRedo() { return future.length > 0 },
    get undoCount() { return past.length },
    get redoCount() { return future.length },
    reset() { past = []; future = [] },
    /** 记录一次「改动前」的编排快照；与上一条相同则不重复入栈。 */
    push(before) {
      if (before === null || before === undefined) return
      const snap = clone(before)
      const last = past[past.length - 1]
      if (last && stableStringify(last) === stableStringify(snap)) return
      past.push(snap)
      if (past.length > cap) past.shift()
      future = []
    },
    /** @returns {object|null} 撤销后应恢复的编排快照 */
    undo(current) {
      if (!past.length) return null
      const prev = past.pop()
      future.push(clone(current ?? null))
      return prev
    },
    /** @returns {object|null} 重做后应恢复的编排快照 */
    redo(current) {
      if (!future.length) return null
      const next = future.pop()
      past.push(clone(current ?? null))
      return next
    },
  }
}

/**
 * 导出状态三态：
 * - draft：尚未导出（服务端没有成片）；
 * - exported：已导出，且当前编排与成片一致；
 * - modified：已导出，但当前编排与成片不一致（有未导出的修改）。
 * @param {{status?: string, exportedFingerprint?: string, currentFingerprint?: string}} input
 */
export function exportStatus({ status, exportedFingerprint, currentFingerprint } = {}) {
  if (status !== 'exported') {
    return { key: 'draft', label: '草稿', hint: '尚未导出：成片还没有生成，分享链接也还没有内容。' }
  }
  if (!exportedFingerprint) {
    return { key: 'exported', label: '已导出', hint: '成片已保存（这次导出没有记录编排指纹，无法比对后续改动）。' }
  }
  if (exportedFingerprint !== currentFingerprint) {
    return { key: 'modified', label: '有未导出的修改', hint: '导出后又改过编排：当前预览不是分享链接里的那版成片，需要重新导出。' }
  }
  return { key: 'exported', label: '已导出', hint: '当前编排与已导出的成片一致。' }
}

/** 本机保存「上一次导出时的编排」，用于一键恢复导出配置。 */
export function readExportedSnapshot(videoId, storage = (typeof localStorage === 'undefined' ? null : localStorage)) {
  if (!videoId || !storage?.getItem) return null
  try {
    const raw = JSON.parse(storage.getItem(EXPORTED_SNAPSHOT_PREFIX + videoId) || 'null')
    if (!raw || typeof raw !== 'object') return null
    const fingerprint = String(raw.fingerprint || '')
    const snapshot = raw.snapshot && typeof raw.snapshot === 'object' ? raw.snapshot : null
    if (!fingerprint || !snapshot) return null
    return { fingerprint, snapshot, at: Number(raw.at) || 0 }
  } catch {
    return null
  }
}

export function writeExportedSnapshot(videoId, snapshot, storage = (typeof localStorage === 'undefined' ? null : localStorage)) {
  if (!videoId || !snapshot || !storage?.setItem) return false
  try {
    storage.setItem(EXPORTED_SNAPSHOT_PREFIX + videoId, JSON.stringify({
      fingerprint: configFingerprint(snapshot),
      snapshot: clone(snapshot),
      at: Date.now(),
    }))
    return true
  } catch {
    return false
  }
}

export function clearExportedSnapshot(videoId, storage = (typeof localStorage === 'undefined' ? null : localStorage)) {
  if (!videoId || !storage?.removeItem) return false
  try {
    storage.removeItem(EXPORTED_SNAPSHOT_PREFIX + videoId)
    return true
  } catch {
    return false
  }
}

/** 本机保存的版本列表（最多 10 条，只留编排快照，不含归属信息）。 */
export function readVersionStore(videoId, storage = (typeof localStorage === 'undefined' ? null : localStorage)) {
  if (!videoId || !storage?.getItem) return []
  try {
    const raw = JSON.parse(storage.getItem(VERSION_STORE_PREFIX + videoId) || '[]')
    if (!Array.isArray(raw)) return []
    return raw
      .filter(item => item && typeof item === 'object' && item.snapshot && typeof item.snapshot === 'object')
      .map(item => ({
        id: String(item.id || ''),
        label: String(item.label || '未命名版本'),
        at: Number(item.at) || 0,
        fingerprint: String(item.fingerprint || ''),
        snapshot: item.snapshot,
      }))
      .slice(0, VERSION_STORE_LIMIT)
  } catch {
    return []
  }
}

export function saveVersionToStore(videoId, snapshot, label = '手动保存', storage = (typeof localStorage === 'undefined' ? null : localStorage)) {
  if (!videoId || !snapshot || !storage?.setItem) return null
  const entry = {
    // 同一毫秒内连续保存也要拿到不同 id，否则删除一条会误删多条。
    id: `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    label: String(label || '手动保存'),
    at: Date.now(),
    fingerprint: configFingerprint(snapshot),
    snapshot: clone(snapshot),
  }
  const list = [entry, ...readVersionStore(videoId, storage)].slice(0, VERSION_STORE_LIMIT)
  try {
    storage.setItem(VERSION_STORE_PREFIX + videoId, JSON.stringify(list))
    return entry
  } catch {
    return null
  }
}

export function removeVersionFromStore(videoId, id, storage = (typeof localStorage === 'undefined' ? null : localStorage)) {
  if (!videoId || !id || !storage?.setItem) return false
  const list = readVersionStore(videoId, storage).filter(item => item.id !== id)
  try {
    storage.setItem(VERSION_STORE_PREFIX + videoId, JSON.stringify(list))
    return true
  } catch {
    return false
  }
}

/**
 * 把一份编排快照写回配置对象（纯函数，便于离线回归）。
 * 只覆盖快照里出现的字段；歌词来源 / 歌词适配说明在 refs 上时按引用传入一起恢复。
 * @param {object} cfg 目标配置对象（reactive 亦可）
 * @param {object} snap 编排快照
 * @param {{lyricsSource?: {value: string}, lyricsFit?: {value: object|null}}} refs 可选外部引用
 */
export function applyVersionSnapshot(cfg, snap, refs = {}) {
  if (!cfg || !snap || typeof snap !== 'object') return false
  const assign = (key, value) => {
    if (value === undefined) return
    cfg[key] = clone(value)
  }
  assign('offsetMs', snap.offsetMs)
  assign('lineShifts', snap.lineShifts)
  assign('snap', snap.snap)
  assign('lyrics', snap.lyrics)
  assign('lyricsOrig', snap.lyricsOrig)
  assign('sections', snap.sections)
  assign('safe', snap.safe)
  assign('loop', snap.loop)
  assign('ambient', snap.ambient)
  assign('ignorePrecheck', snap.ignorePrecheck)
  assign('lyricsOff', snap.lyricsOff)
  assign('style', snap.style)
  assign('autoStyle', snap.autoStyle)
  assign('camera', snap.camera)
  assign('material', snap.material)
  assign('instrument', snap.instrument)
  assign('split', snap.split)
  assign('balls', snap.balls)
  assign('disabledBands', snap.disabledBands)
  assign('ensemble', snap.ensemble)
  if (refs.lyricsSource && snap.lyricsSource !== undefined) refs.lyricsSource.value = snap.lyricsSource
  if (refs.lyricsFit && snap.lyricsFit !== undefined) refs.lyricsFit.value = clone(snap.lyricsFit)
  return true
}
