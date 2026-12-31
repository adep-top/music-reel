// E-06 弹珠个性化：每颗球独立外观、颜色、拖尾与可选名称标签。
// 默认按声部配色，手动配置优先；标签只进预览与可选成片层，不遮挡歌词。
// 只改球体外观与拖尾，不改拍点、弹道、碰撞或物理。
export const BALL_IDENTITY_VERSION = 1

export const BALL_TRAILS = [
  { key: 'auto', name: '画风默认', desc: '按当前画风与声部自动。' },
  { key: 'none', name: '无拖尾', desc: '干净球体，无拖尾光。' },
  { key: 'soft', name: '柔和拖尾', desc: '轻微拖尾，长静默与换手后仍可辨。' },
  { key: 'bright', name: '明亮拖尾', desc: '撞后余辉更亮，突出球体身份。' },
].map(item => Object.freeze(item))
const TRAIL_MAP = new Map(BALL_TRAILS.map(item => [item.key, item]))

export const BALL_LABELS = [
  { key: 'none', name: '不显示', desc: '不显示名称标签。' },
  { key: 'name', name: '显示名称', desc: '在球体附近显示名称标签（预览与可选成片层）。' },
].map(item => Object.freeze(item))
const LABEL_MAP = new Map(BALL_LABELS.map(item => [item.key, item]))

export function normalizeBallTrail(key) {
  const value = String(key ?? '').trim()
  return TRAIL_MAP.has(value) ? value : 'auto'
}

export function normalizeBallLabel(key) {
  const value = String(key ?? '').trim()
  return LABEL_MAP.has(value) ? value : 'none'
}

/** 球身份计划：只记录拖尾 / 标签档位与每球颜色覆盖，不进关卡计算。 */
export function ballIdentityPlan({ trail = 'auto', label = 'none', colors = {} } = {}) {
  const colorEntries = {}
  for (const [id, color] of Object.entries(colors || {})) {
    const n = Number(id)
    if (!Number.isInteger(n) || n < 0 || n > 5 || typeof color !== 'string' || !color.trim()) continue
    colorEntries[String(n)] = color.trim().slice(0, 32)
  }
  return {
    version: BALL_IDENTITY_VERSION,
    trail: normalizeBallTrail(trail),
    label: normalizeBallLabel(label),
    colors: colorEntries,
  }
}

/** 有效拖尾：auto 由球数 / 声部决定，显式档位优先。返回 0 / 0.5 / 1 强度。 */
export function trailStrength(trail, { ballCount = 1, isLead = false } = {}) {
  const t = normalizeBallTrail(trail)
  if (t === 'none') return 0
  if (t === 'soft') return 0.5
  if (t === 'bright') return 1
  return ballCount > 1 ? (isLead ? 0.55 : 0.7) : 0.35
}

export function ballIdentitySignature(plan) {
  const p = plan && typeof plan === 'object' ? plan : {}
  return `|ballIdentity:${normalizeBallTrail(p.trail)}|${normalizeBallLabel(p.label)}|${Object.keys(p.colors || {}).sort().map((k) => `${k}=${p.colors[k]}`).join(',')}`
}

/** 颜色覆盖即拖尾档：给定颜色串返回拖尾强度（用于把颜色覆盖映射为拖尾效果）。 */
export function trailStrengthForColor(color) {
  const value = String(color || '').trim().toLowerCase()
  if (!value) return 0.35
  if (value === 'none' || value === 'off' || value === 'no-trail') return 0
  if (value === 'soft' || value === '柔和') return 0.5
  if (value === 'bright' || value === '明亮' || value === 'strong') return 1
  return 0.35
}
