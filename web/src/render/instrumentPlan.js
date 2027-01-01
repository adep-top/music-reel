// E-02 乐器机关映射：只决定碰撞道具的演出外观，不改拍点、弹道、碰撞数量或物理。

export const INSTRUMENT_VERSION = 1

export const INSTRUMENTS = [
  { key: 'piano', name: '钢琴键', desc: '琴键下压、回弹并带余振。' },
  { key: 'xylophone', name: '木琴片', desc: '木片受击震动并闪出木纹高光。' },
  { key: 'chime', name: '风铃', desc: '金属管受击后自然摆动。' },
  { key: 'drum', name: '鼓面', desc: '鼓膜形变并扩散波纹。' },
  { key: 'gear', name: '齿轮', desc: '齿轮组旋转并带动相邻结构。' },
  { key: 'crystal', name: '水晶', desc: '内部折射发光并扩散能量环。' },
  { key: 'flower', name: '花朵', desc: '花瓣展开并轻轻飘落。' },
  { key: 'bulb', name: '灯泡', desc: '瞬间点亮后逐渐衰减熄灭。' },
].map(item => Object.freeze(item))
export const INSTRUMENT_KEYS = INSTRUMENTS.map(item => item.key)

export const INSTRUMENT_ROLES = [
  { key: 'lead', name: '主旋律', desc: '旋律球 / 主唱声部' },
  { key: 'backing', name: '伴奏', desc: '伴奏球 / 和声声部' },
  { key: 'harmony', name: '和声', desc: '高频与点缀声部' },
  { key: 'drums', name: '鼓点', desc: '低频与节奏声部' },
].map(item => Object.freeze(item))

export const INSTRUMENT_DEFAULT_MAP = Object.freeze({
  lead: 'piano',
  backing: 'xylophone',
  harmony: 'chime',
  drums: 'drum',
})

export const INSTRUMENT_STYLE_MAPS = Object.freeze({
  auto: INSTRUMENT_DEFAULT_MAP,
  cosmic: { lead: 'crystal', backing: 'chime', harmony: 'xylophone', drums: 'drum' },
  moon: { lead: 'piano', backing: 'chime', harmony: 'flower', drums: 'drum' },
  sweets: { lead: 'xylophone', backing: 'chime', harmony: 'bulb', drums: 'drum' },
  candy: { lead: 'xylophone', backing: 'chime', harmony: 'gear', drums: 'drum' },
  spring: { lead: 'flower', backing: 'chime', harmony: 'xylophone', drums: 'drum' },
  autumn: { lead: 'piano', backing: 'xylophone', harmony: 'gear', drums: 'drum' },
  winter: { lead: 'crystal', backing: 'chime', harmony: 'bulb', drums: 'drum' },
  ocean: { lead: 'crystal', backing: 'flower', harmony: 'chime', drums: 'drum' },
})

export const INSTRUMENT_MODES = [
  { key: 'auto', name: '画风自动', desc: '按当前画风自动给各声部配机关（会替换碰撞道具外观）。' },
  { key: 'manual', name: '自定义映射', desc: '主旋律、伴奏、和声、鼓点分别指定机关（会替换碰撞道具外观）。' },
  { key: 'off', name: '关闭机关', desc: '默认；保留 v1 原有道具外观，不叠加机关演出。' },
].map(item => Object.freeze(item))

const INSTRUMENT_MAP = new Map(INSTRUMENTS.map(item => [item.key, item]))
const ROLE_MAP = new Map(INSTRUMENT_ROLES.map(item => [item.key, item]))
const MODE_MAP = new Map(INSTRUMENT_MODES.map(item => [item.key, item]))

export function normalizeInstrumentKey(key, fallback = '') {
  const value = String(key ?? '').trim()
  return INSTRUMENT_MAP.has(value) ? value : fallback
}

export function normalizeInstrumentMode(mode) {
  const value = String(mode ?? '').trim()
  return MODE_MAP.has(value) ? value : 'off'
}

export function instrumentInfo(key) {
  return INSTRUMENT_MAP.get(normalizeInstrumentKey(key, 'piano')) || INSTRUMENTS[0]
}

export function instrumentRoleInfo(key) {
  return ROLE_MAP.get(key) || INSTRUMENT_ROLES[0]
}

export function instrumentModeInfo(mode) {
  return MODE_MAP.get(normalizeInstrumentMode(mode))
}

export function normalizeInstrument(input) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  // 兼容历史字符串档位（'auto' / 'manual' / 'off'）：此前 setInstrumentMode 直接把字符串存进 cfg.instrument，
  // normalizeInstrument 只认对象会把 'off' 回落成默认档，导致「关闭机关」切换无效（v3.208 修复）。
  const mode = normalizeInstrumentMode(typeof input === 'string' ? input : src.mode)
  const rawMap = src.map && typeof src.map === 'object' && !Array.isArray(src.map) ? src.map : {}
  const map = {}
  for (const role of INSTRUMENT_ROLES) {
    map[role.key] = normalizeInstrumentKey(rawMap[role.key], INSTRUMENT_DEFAULT_MAP[role.key])
  }
  return { mode, map }
}

export function instrumentMapForStyle(style = 'auto') {
  const key = String(style ?? '').trim()
  const source = INSTRUMENT_STYLE_MAPS[key] || INSTRUMENT_DEFAULT_MAP
  return Object.fromEntries(INSTRUMENT_ROLES.map(role => [role.key, normalizeInstrumentKey(source[role.key], INSTRUMENT_DEFAULT_MAP[role.key])]))
}

export function instrumentPlan(input, style = 'auto') {
  const normalized = normalizeInstrument(input)
  const styleKey = INSTRUMENT_STYLE_MAPS[String(style ?? '').trim()] ? String(style).trim() : 'auto'
  const autoMap = instrumentMapForStyle(styleKey)
  const map = normalized.mode === 'manual' ? { ...normalized.map } : { ...autoMap }
  return {
    version: INSTRUMENT_VERSION,
    enabled: normalized.mode !== 'off',
    mode: normalized.mode,
    style: styleKey,
    map,
    autoMap,
  }
}

export function instrumentLabel(planOrMode) {
  const mode = typeof planOrMode === 'object' && planOrMode ? planOrMode.mode : planOrMode
  return instrumentModeInfo(mode).name
}

export function instrumentMapLabel(planOrConfig, style = 'auto') {
  const plan = planOrConfig?.version === INSTRUMENT_VERSION ? planOrConfig : instrumentPlan(planOrConfig, style)
  if (!plan.enabled) return instrumentModeInfo('off').name
  if (plan.mode === 'auto') return instrumentModeInfo('auto').name
  return INSTRUMENT_ROLES.map(role => `${role.name} ${instrumentInfo(plan.map[role.key]).name}`).join(' · ')
}

export function instrumentSignature(input, style = 'auto') {
  const plan = instrumentPlan(input, style)
  if (plan.mode === 'off') return 'off'
  if (plan.mode === 'auto') return `auto:${plan.style}`
  return `manual:${INSTRUMENT_ROLES.map(role => `${role.key}=${plan.map[role.key]}`).join(',')}`
}
