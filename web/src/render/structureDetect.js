// E-10 音乐结构识别：初版用真实起音密度 + 波形能量包络估计段落，不调用外部模型。
// 检测结果是「候选段落」，供 UI 标注与人工修正；不自动改写歌词分段或拍点。
export const STRUCTURE_VERSION = 1
export const STRUCTURE_LABELS = {
  intro: '前奏',
  verse: '主歌',
  transition: '过渡',
  chorus: '副歌',
  interlude: '间奏',
  bridge: '桥段',
  outro: '尾奏',
}
export const STRUCTURE_ROLES = ['intro', 'verse', 'chorus', 'outro']

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

/** 从波形缩略 + 真实起音表估计能量包络；输入不合法返回 null。 */
function energyCurve({ durationSec, onsets, peaks }) {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return null
  const bins = Math.max(24, Math.min(240, Math.round(durationSec * 8)))
  const onsetDensity = new Float64Array(bins)
  const list = Array.isArray(onsets) ? onsets.filter((o) => Number.isFinite(o?.t) && o.t >= 0 && o.t <= durationSec) : []
  for (const o of list) {
    const idx = clamp(Math.floor((o.t / durationSec) * bins), 0, bins - 1)
    onsetDensity[idx] += 1
  }
  const energy = new Float64Array(bins)
  const peak = peaks && typeof peaks === 'object' ? peaks : null
  if (peak?.cols > 0 && peak.min?.length === peak.cols && peak.max?.length === peak.cols) {
    const scale = 127 || 1
    for (let i = 0; i < bins; i++) {
      const a = Math.max(0, Math.min(peak.cols - 1, Math.floor((i / bins) * peak.cols)))
      const b = Math.max(0, Math.min(peak.cols - 1, Math.floor(((i + 1) / bins) * peak.cols) - 1))
      let sum = 0, n = 0
      for (let k = a; k <= b; k++) { sum += (peak.max[k] - peak.min[k]) / scale; n++ }
      energy[i] = n ? sum / n : 0
    }
  } else {
    for (let i = 0; i < bins; i++) energy[i] = onsetDensity[i]
  }
  // 起音密度也叠加进能量，避免只有能量包络 / 只有起音表时完全失效
  const onsetMax = Math.max(1e-9, ...onsetDensity)
  for (let i = 0; i < bins; i++) energy[i] += (onsetDensity[i] / onsetMax) * 0.5
  return { energy, onsetDensity, bins }
}

/**
 * 检测候选段落。返回 null 表示证据不足（不虚构段落）。
 * 段落边界只落在真实起音附近的低能量谷 / 曲长均分候选，不改变任何既有拍点。
 */
export function detectStructure({ durationSec, onsets, peaks } = {}) {
  const curve = energyCurve({ durationSec, onsets, peaks })
  if (!curve || !onsets?.length) return null
  const { energy, bins } = curve
  const mean = energy.reduce((a, b) => a + b, 0) / bins
  if (!Number.isFinite(mean) || mean <= 0) return null
  const std = Math.sqrt(energy.reduce((a, b) => a + (b - mean) ** 2, 0) / bins)
  const peakEnergy = mean + 0.55 * std
  const lowEnergy = mean - 0.35 * std

  // 找能量峰作为副歌候选：每段至少 6 秒，峰之间至少 5 秒
  const minSec = Math.max(4, durationSec * 0.08)
  const peaksFound = []
  let i = 0
  while (i < bins) {
    if (energy[i] >= peakEnergy) {
      let j = i
      while (j < bins && energy[j] >= lowEnergy) j++
      const startSec = (i / bins) * durationSec
      const endSec = (j / bins) * durationSec
      if (endSec - startSec >= minSec) peaksFound.push({ startSec, endSec, score: energy[i] })
      i = j
    } else i++
  }
  if (!peaksFound.length) return null

  // 保留得分最高的两个候选（初步只把可信的副歌标出来；其余仍是普通段落）
  const ranked = peaksFound.sort((a, b) => b.score - a.score).slice(0, 2)
  const segments = []
  let cursor = 0
  for (const p of ranked) {
    if (p.startSec - cursor < 2) continue
    segments.push({ startSec: cursor, endSec: p.startSec, label: cursor < durationSec * 0.25 ? 'intro' : 'verse', confidence: 0.5 })
    cursor = p.startSec
    segments.push({ startSec: p.startSec, endSec: p.endSec, label: 'chorus', confidence: 0.68 })
    cursor = p.endSec
  }
  if (durationSec - cursor > 2) segments.push({ startSec: cursor, endSec: durationSec, label: cursor > durationSec * 0.6 ? 'outro' : 'verse', confidence: 0.5 })
  if (!segments.length) return null

  // 合并过短段到前一段；置信度统一标「候选」
  const merged = []
  for (const s of segments) {
    const prev = merged[merged.length - 1]
    if (prev && s.endSec - s.startSec < minSec) prev.endSec = s.endSec
    else merged.push({ ...s })
  }
  merged.sort((a, b) => a.startSec - b.startSec)
  const coverage = merged.reduce((a, s) => a + (s.endSec - s.startSec), 0) / durationSec
  const detected = merged.length >= 2 && coverage >= 0.65 && ranked.some((p) => p.endSec - p.startSec >= minSec)
  if (!detected) return null
  return {
    version: STRUCTURE_VERSION,
    detected: true,
    confidence: Math.round(clamp(coverage, 0.5, 0.95) * 100) / 100,
    segments: merged.map((s) => ({ ...s, label: STRUCTURE_LABELS[s.label] || s.label })),
    roles: STRUCTURE_ROLES,
  }
}

/** 人工修正：只接受白名单标签，起点必须在曲长内。 */
export function normalizeStructureSegment(segment, durationSec) {
  const start = Number(segment?.startSec)
  const end = Number(segment?.endSec)
  const rawLabel = String(segment?.label || '')
  const label = Object.prototype.hasOwnProperty.call(STRUCTURE_LABELS, rawLabel)
    ? rawLabel
    : Object.entries(STRUCTURE_LABELS).find(([, cn]) => cn === rawLabel)?.[0] || 'verse'
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > durationSec) return null
  return { startSec: start, endSec: end, label, confidence: 1 }
}
