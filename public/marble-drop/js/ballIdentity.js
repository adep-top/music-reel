// 引擎侧裁剪版：只保留拖尾强度与颜色档映射，避免把整个 Vue 侧模块塞进 iframe。
const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0))
export function trailStrength(trail, { ballCount = 1, isLead = false } = {}) {
  const t = String(trail || 'auto').trim()
  if (t === 'none') return 0
  if (t === 'soft') return 0.5
  if (t === 'bright') return 1
  return ballCount > 1 ? (isLead ? 0.55 : 0.7) : 0.35
}
export function trailStrengthForColor(color) {
  const value = String(color || '').trim().toLowerCase()
  if (!value) return 0.35
  if (value === 'none' || value === 'off' || value === 'no-trail') return 0
  if (value === 'soft' || value === '柔和') return 0.5
  if (value === 'bright' || value === '明亮' || value === 'strong') return 1
  return 0.35
}
