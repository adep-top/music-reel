// E-24 个人模板收藏：只保存视觉 / 分球 / 合奏编排参数，不复制歌曲、歌词、相位或手工校准。
import { normalizeCameraMode } from './directorPlan.js'
import { normalizeMaterial } from './marbleMaterials.js'
import { normalizeInstrument } from './instrumentPlan.js'

export const PRESET_STORE_PREFIX = 'mr-drop-presets:'
export const PRESET_STORE_LIMIT = 10

/** 模板字段白名单：应用模板只覆盖这些字段，其余编排保持当前作品不变。 */
export function presetView(snapshot = {}) {
  const src = snapshot && typeof snapshot === 'object' ? snapshot : {}
  const ensemble = src.ensemble && typeof src.ensemble === 'object' ? src.ensemble : {}
  return {
    style: String(src.style ?? 'auto'),
    material: String(src.material ?? 'auto'),
    camera: normalizeCameraMode(src.camera),
    instrument: normalizeInstrument(src.instrument),
    split: String(src.split ?? 'auto'),
    balls: src.balls === null ? null : (Number(src.balls) || null),
    disabledBands: (src.disabledBands || []).filter(Number.isInteger).map(Number),
    ensemble: {
      enabled: ensemble.enabled === true,
      relay: ensemble.relay === true,
      input: 'mix',
      maxTracks: ensemble.maxTracks === 3 || ensemble.maxTracks === 4 ? ensemble.maxTracks : 2,
      edits: {},
      gains: {},
      sound: ensemble.sound === true,
    },
  }
}

function clone(value) {
  if (value === null || value === undefined) return value
  return JSON.parse(JSON.stringify(value))
}

export function normalizePreset(raw) {
  if (!raw || typeof raw !== 'object' || !raw.snapshot || typeof raw.snapshot !== 'object') return null
  const id = String(raw.id || '').slice(0, 64)
  const label = String(raw.label || '未命名模板').slice(0, 40)
  const at = Number(raw.at)
  const snapshot = presetView(raw.snapshot)
  if (!id || !Number.isFinite(at)) return null
  if (raw.snapshot !== null && typeof raw.snapshot === 'object' && !Object.keys(raw.snapshot).length) return null
  return { id, label, at, snapshot }
}

export function readPresets(storage = (typeof localStorage === 'undefined' ? null : localStorage)) {
  if (!storage?.getItem) return []
  try {
    const raw = JSON.parse(storage.getItem(PRESET_STORE_PREFIX) || '[]')
    if (!Array.isArray(raw)) return []
    return raw.map(normalizePreset).filter(Boolean).slice(0, PRESET_STORE_LIMIT)
  } catch {
    return []
  }
}

export function savePreset(snapshot, label, storage = (typeof localStorage === 'undefined' ? null : localStorage)) {
  if (!storage?.setItem || !snapshot) return null
  const entry = {
    id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    label: String(label || '未命名模板').slice(0, 40),
    at: Date.now(),
    snapshot: presetView(snapshot),
  }
  const list = [entry, ...readPresets(storage)].slice(0, PRESET_STORE_LIMIT)
  try {
    storage.setItem(PRESET_STORE_PREFIX, JSON.stringify(list))
    return entry
  } catch {
    return null
  }
}

export function renamePreset(id, label, storage = (typeof localStorage === 'undefined' ? null : localStorage)) {
  const list = readPresets(storage)
  const item = list.find(p => p.id === id)
  if (!item) return false
  item.label = String(label || '未命名模板').slice(0, 40)
  try {
    storage.setItem(PRESET_STORE_PREFIX, JSON.stringify(list))
    return true
  } catch {
    return false
  }
}

export function deletePreset(id, storage = (typeof localStorage === 'undefined' ? null : localStorage)) {
  const list = readPresets(storage).filter(p => p.id !== id)
  try {
    storage.setItem(PRESET_STORE_PREFIX, JSON.stringify(list))
    return true
  } catch {
    return false
  }
}

/** 应用到 reactive 配置；歌词、相位、分段、吸附与素材校准不进模板。 */
export function applyPreset(cfg, snapshot = {}) {
  if (!cfg || !snapshot || typeof snapshot !== 'object') return false
  const view = presetView(snapshot)
  cfg.style = view.style
  cfg.material = normalizeMaterial(view.material)
  cfg.camera = normalizeCameraMode(view.camera)
  cfg.instrument = normalizeInstrument(view.instrument)
  cfg.split = view.split
  cfg.balls = view.balls
  cfg.disabledBands = view.disabledBands
  Object.assign(cfg.ensemble, view.ensemble)
  return true
}
