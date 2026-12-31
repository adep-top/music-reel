// E-07 音乐驱动环境：背景环境随音乐强度、频段与结构变化。
// 只在既有氛围粒子 / 环境光 / 墙色上做有界叠加，不新增重型几何；变化幅度有上下限，避免抢主体。
// 低频不做整屏持续抖动；支持自动 / 柔和 / 关闭；导出与预览一致、确定性快照不漂移。
export const MUSIC_AMBIENT_VERSION = 1

export const MUSIC_AMBIENT_MODES = [
  { key: 'auto', name: '自动', desc: '随音乐强度、频段与结构轻微变化。' },
  { key: 'soft', name: '柔和', desc: '更小的变化幅度，不抢主体。' },
  { key: 'off', name: '关闭', desc: '环境不随音乐变化。' },
].map(item => Object.freeze(item))
const MODE_MAP = new Map(MUSIC_AMBIENT_MODES.map(item => [item.key, item]))

// 上下限：环境变化不得超过这些幅度，避免抢主体或整屏抖动。
export const MUSIC_AMBIENT_LIMITS = {
  minBoost: 0.0,
  maxBoost: 0.22,
  softMaxBoost: 0.1,
  minLight: 0.9,
  maxLight: 1.12,
  minTwinkle: 0.55,
  maxTwinkle: 1.35,
}

export function normalizeMusicAmbientMode(mode) {
  const value = String(mode ?? '').trim()
  return MODE_MAP.has(value) ? value : 'auto'
}

export function musicAmbientModeInfo(mode) {
  return MODE_MAP.get(normalizeMusicAmbientMode(mode))
}

/** 由音乐包络 / 频段强度算环境变化幅度；输入非法回落 0，不虚构。 */
export function musicAmbientBoost({ mode = 'auto', energy = 0, band = 0, structure = null } = {}) {
  const m = normalizeMusicAmbientMode(mode)
  if (m === 'off') return 0
  const e = Number.isFinite(energy) ? Math.max(0, Math.min(1, energy)) : 0
  const b = Number.isFinite(band) ? Math.max(0, Math.min(1, band)) : 0
  const limit = m === 'soft' ? MUSIC_AMBIENT_LIMITS.softMaxBoost : MUSIC_AMBIENT_LIMITS.maxBoost
  const raw = e * 0.6 + b * 0.4
  return Math.max(MUSIC_AMBIENT_LIMITS.minBoost, Math.min(limit, raw * limit))
}

/** 环境光强度上下限内叠加；关闭时恒为 1。 */
export function musicAmbientLight({ mode = 'auto', boost = 0 } = {}) {
  if (normalizeMusicAmbientMode(mode) === 'off') return 1
  const b = Number.isFinite(boost) ? Math.max(0, Math.min(1, boost)) : 0
  return Math.max(MUSIC_AMBIENT_LIMITS.minLight, Math.min(MUSIC_AMBIENT_LIMITS.maxLight, 1 + b * 0.12))
}

/** 星点闪烁上下限内叠加；关闭时恒为 1。 */
export function musicAmbientTwinkle({ mode = 'auto', boost = 0 } = {}) {
  if (normalizeMusicAmbientMode(mode) === 'off') return 1
  const b = Number.isFinite(boost) ? Math.max(0, Math.min(1, boost)) : 0
  return Math.max(MUSIC_AMBIENT_LIMITS.minTwinkle, Math.min(MUSIC_AMBIENT_LIMITS.maxTwinkle, 1 + b * 0.35))
}

export function musicAmbientSignature(mode) {
  return `|musicAmbient:${normalizeMusicAmbientMode(mode)}`
}
