// E-14：完整歌曲智能片段推荐与客户端裁剪。
// 候选只用真实起音 / 强度；边界偏好落在起音稀疏处，避免把正在发声的音节切成两半。
import { encodeWav16 } from '../audioRepack.js'

const TARGETS = [
  { key: 'highlight15', label: '15 秒高光', durationMs: 15_000 },
  { key: 'chorus30', label: '30 秒副歌', durationMs: 30_000 },
  { key: 'essence60', label: '60 秒精华', durationMs: 60_000 },
]

function beatRows(rhythm) {
  const beats = Array.isArray(rhythm?.beats) ? rhythm.beats.map(Number).filter(Number.isFinite) : []
  const strength = Array.isArray(rhythm?.strength) ? rhythm.strength : []
  return beats.map((t, index) => ({
    t: Math.max(0, t),
    strength: Number(strength[index]) > 0 && Number(strength[index]) <= 1 ? Number(strength[index]) : 0.5,
  }))
}

function quietEdgeScore(beats, startMs, endMs) {
  let before = null
  let after = null
  for (const b of beats) {
    if (b.t <= startMs) before = b.t
    if (b.t > endMs && after === null) after = b.t
  }
  const beforeGap = before === null ? 1000 : Math.min(1000, startMs - before)
  const afterGap = after === null ? 1000 : Math.min(1000, after - endMs)
  return Math.min(beforeGap / 1000, 1) * 0.5 + Math.min(afterGap / 1000, 1) * 0.5
}

export function scoreHighlightWindow(rows, startMs, endMs) {
  const hits = rows.filter(row => row.t >= startMs && row.t < endMs)
  if (!hits.length) return null
  const strength = hits.reduce((sum, row) => sum + row.strength, 0) / hits.length
  const density = hits.length / Math.max(1, (endMs - startMs) / 1000)
  let variation = 0.5
  if (hits.length >= 4) {
    const gaps = []
    for (let i = 1; i < hits.length; i++) gaps.push(hits[i].t - hits[i - 1].t)
    const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length
    if (mean > 0) {
      const sd = Math.sqrt(gaps.reduce((sum, gap) => sum + (gap - mean) ** 2, 0) / gaps.length)
      variation = Math.max(0, Math.min(1, 1 - sd / mean))
    }
  }
  const edge = quietEdgeScore(rows, startMs, endMs)
  return {
    strength: Math.round(strength * 1000) / 1000,
    density: Math.round(density * 1000) / 1000,
    variation: Math.round(variation * 1000) / 1000,
    edge: Math.round(edge * 1000) / 1000,
    score: Math.round((strength * 0.45 + Math.min(density / 3, 1) * 0.3 + variation * 0.15 + edge * 0.1) * 1000) / 1000,
    hits: hits.length,
  }
}

/** 原曲起音表 → 片段起音表；平移后过滤窗口外拍点，保证编辑器直接命中真实节拍。 */
export function shiftRhythmForClip(rhythm, startMs, endMs) {
  const offset = -(Number(startMs) || 0)
  const windowMs = Math.max(0, (Number(endMs) || 0) - (Number(startMs) || 0))
  const beats = Array.isArray(rhythm?.beats) ? rhythm.beats : []
  const strength = Array.isArray(rhythm?.strength) ? rhythm.strength : []
  const clippedBeats = []
  const clippedStrength = []
  for (let index = 0; index < beats.length; index++) {
    const t = Number(beats[index])
    if (!Number.isFinite(t)) continue
    const shifted = Math.round(t + offset)
    if (shifted < 0 || (windowMs > 0 && shifted > windowMs)) continue
    clippedBeats.push(shifted)
    const value = Number(strength[index])
    clippedStrength.push(Number.isFinite(value) ? value : 0.5)
  }
  if (!clippedBeats.length) return null
  return {
    version: Number(rhythm?.version) || 2,
    beats: clippedBeats,
    strength: clippedStrength,
  }
}

/** 返回最多 3 个候选，分别对应 15 / 30 / 60 秒；歌曲不够长时只返回可完整容纳的档位。 */
export function pickHighlightClips({ rhythm, durationMs, targets = TARGETS } = {}) {
  const totalMs = Number(durationMs)
  if (!Number.isFinite(totalMs) || totalMs <= 0) return []
  const rows = beatRows(rhythm)
  if (!rows.length) return []
  const candidates = []
  for (const target of targets) {
    const length = Math.max(1000, Math.round(Number(target.durationMs) || 0))
    if (totalMs < length + 500) continue
    const stepMs = Math.max(500, Math.min(2000, Math.round((totalMs - length) / 200)))
    let best = null
    for (let startMs = 0; startMs <= totalMs - length; startMs += stepMs) {
      const metrics = scoreHighlightWindow(rows, startMs, startMs + length)
      if (!metrics) continue
      if (!best || metrics.score > best.metrics.score) {
        best = { metrics, startMs, endMs: startMs + length }
      }
    }
    if (!best) continue
    const label = target.label || `${Math.round(length / 1000)} 秒片段`
    const densityText = best.metrics.density >= 2 ? '节奏变化丰富' : '呼吸感更完整'
    const strengthText = best.metrics.strength >= 0.68 ? '能量集中' : '适合突出演奏细节'
    candidates.push({
      key: target.key || `clip-${length}`,
      label,
      startMs: best.startMs,
      endMs: best.endMs,
      hits: best.metrics.hits,
      strength: best.metrics.strength,
      density: best.metrics.density,
      score: best.metrics.score,
      reason: `${densityText}，${strengthText}。`,
    })
  }
  return candidates.sort((a, b) => b.score - a.score)
}

function safeFileName(title, startMs, durationMs) {
  const base = String(title || '').replace(/[\\/:*?<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return `${base || 'highlight'}-${Math.round(startMs / 1000)}s-${Math.round(durationMs / 1000)}s.wav`
}

/** 用户确认后裁剪。客户端输出 16-bit WAV，保证片段是独立音频而不是引用原曲的时间范围。 */
export async function clipAudioToWavFile(file, startMs, endMs, { title, AudioCtx } = {}) {
  if (!file || typeof file.arrayBuffer !== 'function') throw new Error('音频文件不可读')
  const AC = AudioCtx || (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext))
  if (!AC) throw new Error('当前浏览器不支持音频裁剪')
  const ac = new AC()
  try {
    const decoded = await ac.decodeAudioData(await file.arrayBuffer())
    const sampleRate = decoded.sampleRate
    const safeStart = Math.max(0, Math.min(Number(startMs) || 0, decoded.duration * 1000))
    const safeEnd = Math.max(safeStart + 1, Math.min(Number(endMs) || 0, decoded.duration * 1000))
    const startFrame = Math.round(safeStart * sampleRate / 1000)
    const frames = Math.max(1, Math.round((safeEnd - safeStart) * sampleRate / 1000))
    const channels = []
    for (let index = 0; index < Math.min(2, decoded.numberOfChannels); index++) {
      const source = decoded.getChannelData(index)
      channels.push(source.slice(startFrame, startFrame + frames))
    }
    const blob = new Blob([encodeWav16(channels, sampleRate)], { type: 'audio/wav' })
    const name = safeFileName(title, safeStart, safeEnd - safeStart)
    return typeof File === 'function'
      ? new File([blob], name, { type: 'audio/wav', lastModified: Date.now() })
      : blob
  } finally {
    try { ac.close?.() } catch { /* 忽略 */ }
  }
}
