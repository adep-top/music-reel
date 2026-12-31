// E-25 同曲风格对比：只给内置方案做真实舞台截图，不重建舞台、不改拍点。
export const COMPARE_STYLE_LIMIT = 3

export function compareableStyles(styles = []) {
  return styles.filter(style => style && typeof style === 'object' && style.key)
    .slice(0, COMPARE_STYLE_LIMIT)
}

export function pickCompareTime(hitTimes = [], { t0 = 0, t1 = 1 } = {}) {
  const min = Number(t0)
  const max = Number(t1)
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return { t: min, acc: 0, fallback: true }
  const hits = hitTimes
    .map(hit => ({ t: Number(hit?.t), acc: Number(hit?.acc) }))
    .filter(hit => Number.isFinite(hit.t) && hit.t >= min && hit.t <= max)
  if (!hits.length) return { t: min + (max - min) * 0.25, acc: 0, fallback: true }
  let best = hits[0]
  for (const hit of hits) {
    if (hit.acc > best.acc) best = hit
  }
  if (best.t <= min + 0.25) {
    const later = hits.find(hit => hit.t >= min + 0.25)
    if (later) best = later
  }
  return { ...best, fallback: false }
}

export function styleCompareView(stage = {}, styles = []) {
  const t0 = Number(stage.T0)
  const t1 = Number(stage.T1)
  const hits = Array.isArray(stage.hitTimes) ? stage.hitTimes : []
  return compareableStyles(styles).map(style => ({
    key: String(style.key),
    name: String(style.name || style.key),
    desc: String(style.desc || ''),
    ...pickCompareTime(hits, { t0, t1 }),
    hits: hits.length,
    balls: Number.isInteger(stage.ballCount) ? stage.ballCount : null,
  }))
}
