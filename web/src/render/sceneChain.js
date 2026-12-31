// E-05 机关连锁反应：高潮段里相邻机关互相带动，让「一次撞击 → 一串演出」更明显。
// 只由真实命中触发，不补点、不延迟命中；演出期间歌词与球路仍可读。
// 演出复杂度按段落密度自适应：密集段默认降低连锁层数，避免视觉拥挤。
export const CHAIN_VERSION = 1

export const CHAIN_MODES = [
  { key: 'auto', name: '自动', desc: '高潮段按命中密度自适应，密集段自动降低连锁层数。' },
  { key: 'soft', name: '柔和', desc: '轻微带动相邻机关，不抢主体。' },
  { key: 'off', name: '关闭', desc: '保留单机关演出，不做连锁。' },
].map(item => Object.freeze(item))
const MODE_MAP = new Map(CHAIN_MODES.map(item => [item.key, item]))

// 连锁上限：同一时刻最多带动的相邻机关数；越长越热闹，但越容易拥挤。
export const CHAIN_MAX_LINKS = 2
const DENSE_HIT_MS = 260 // 密集段判定：窗口内平均命中间隔小于该值即视为密集

export function normalizeChainMode(mode) {
  const value = String(mode ?? '').trim()
  return MODE_MAP.has(value) ? value : 'auto'
}

export function chainModeInfo(mode) {
  return MODE_MAP.get(normalizeChainMode(mode))
}

/** 按段落命中密度决定这一次命中的连锁层数；密集段自动降到 0 或 1。 */
export function chainLinksFor({ mode = 'auto', hitsPerSec = 0, dense = false } = {}) {
  const m = normalizeChainMode(mode)
  if (m === 'off') return 0
  if (m === 'soft') return 1
  const density = Number.isFinite(hitsPerSec) ? hitsPerSec : 0
  if (dense || density >= 1 / DENSE_HIT_MS) return 0
  if (density >= 1 / 900) return 1
  return CHAIN_MAX_LINKS
}

/** 连锁演出计划：只记录「这一次命中带动哪些相邻机关」，不改命中时刻。 */
export function chainPlan({ mode = 'auto', hits = [], sections = [] } = {}) {
  const m = normalizeChainMode(mode)
  const segHits = new Map()
  for (const h of hits || []) {
    const t = Number(h?.t)
    if (!Number.isFinite(t)) continue
    let k = 0
    while (k < (sections || []).length && (sections[k].t ?? sections[k].startSec) <= t) k++
    segHits.set(k, (segHits.get(k) || 0) + 1)
  }
  const out = []
  for (const [k, count] of segHits) {
    const span = sections?.[k] ? ((sections[k + 1]?.t ?? sections[k].t ?? 0) - sections[k].t) : 1
    out.push({
      sectionIndex: k,
      hits: count,
      hitsPerSec: span > 0 ? count / span : 0,
      dense: (span > 0 ? count / span : 0) >= 1 / DENSE_HIT_MS,
      links: chainLinksFor({ mode: m, hitsPerSec: span > 0 ? count / span : 0, dense: false }),
    })
  }
  return { version: CHAIN_VERSION, mode: m, links: out }
}

export function chainSignature(mode) {
  return `|chain:${normalizeChainMode(mode)}`
}
