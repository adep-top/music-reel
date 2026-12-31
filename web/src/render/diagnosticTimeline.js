// E-12 音乐可视化诊断时间线：整合波形 / 起音 / 声部 / 歌词 / 镜头 / 异常，
// 提供缩放、局部循环、逐帧检查与「只看有问题的地方」跳转。
// 纯函数、确定性：只消费既有分析结果，不新增拍点、不改歌词、不改关卡。
export const DIAGNOSTIC_VERSION = 1

export const DIAGNOSTIC_ZOOMS = [
  { key: 'full', label: '整曲', span: 1 },
  { key: 'verse', label: '近景', span: 0.25 },
  { key: 'hit', label: '逐击', span: 0.08 },
]

/** 「只看有问题的地方」涉及的事件类型。 */
export const PROBLEM_KINDS = ['anomaly', 'low-confidence', 'snap-drift']

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d)

/** 组装诊断时间线事件流（秒）。输入全部来自既有分析，不虚构。 */
export function buildDiagnosticTimeline({ durationSec, onsets = [], structure = [], sections = [], lines = [],
  anomalies = [], lowConfidence = [], snapDrift = [], cameraAnchors = [] } = {}) {
  const total = num(durationSec, 0)
  if (total <= 0) return { version: DIAGNOSTIC_VERSION, events: [], durationSec: 0 }
  const events = []
  const push = (t, kind, label, text, level = 'warn', extra = {}) => {
    if (!Number.isFinite(t) || t < 0 || t > total) return
    events.push({ t: Math.round(t * 1000) / 1000, kind, label, text, level, ...extra })
  }
  for (const o of onsets) push(num(o?.t), 'onset', '起音', `起音强度 ${(num(o?.v) * 100).toFixed(0)}%`, 'info')
  for (const seg of structure || []) {
    push(num(seg?.startSec), 'structure', '结构', `${seg?.label || '段落'} 开始`, 'info')
    push(num(seg?.endSec), 'structure', '结构', `${seg?.label || '段落'} 结束`, 'info')
  }
  for (const s of sections || []) push(num(s?.t ?? s?.startSec), 'section', '分段', '段落边界', 'info')
  for (const l of lines || []) push(num((l?.startMs ?? l?.t) / 1000), 'lyric', '歌词', String(l?.text || ''), 'info')
  for (const a of anomalies || []) {
    for (const sample of a?.samples || []) {
      push(num(sample?.t ?? a?.at), 'anomaly', a?.label || '异常', a?.text || '', a?.level || 'warn', { key: a?.key })
    }
    if (!a?.samples?.length) push(num(a?.at), 'anomaly', a?.label || '异常', a?.text || '', a?.level || 'warn', { key: a?.key })
  }
  for (const e of lowConfidence || []) push(num(e?.t), 'low-confidence', '低置信', `置信度 ${(num(e?.confidence) * 100).toFixed(0)}%`, 'info')
  for (const e of snapDrift || []) push(num(e?.t), 'snap-drift', '吸附偏差', `偏差 ${Math.round(num(e?.driftMs))}ms`, 'info')
  for (const anchor of cameraAnchors || []) push(num(anchor?.t), 'camera', '运镜', anchor?.label || '镜头锚点', 'info')
  events.sort((a, b) => a.t - b.t || (a.kind < b.kind ? -1 : 1))
  return { version: DIAGNOSTIC_VERSION, events, durationSec: total }
}

/** 缩放窗口：以当前时间为中心，取 span 比例的时长。 */
export function zoomWindow({ durationSec, centerSec, span = 1 } = {}) {
  const total = num(durationSec, 0)
  const center = clamp(num(centerSec, total / 2), 0, total)
  const spanValue = clamp(num(span, 1), 0.02, 1)
  const half = (total * spanValue) / 2
  return {
    startSec: Math.max(0, center - half),
    endSec: Math.min(total, center + half),
    span: spanValue,
  }
}

/** 「只看有问题的地方」：返回异常 / 低置信 / 吸附偏差事件的时间点（秒）。 */
export function problemTimes(timeline = {}) {
  const kinds = new Set(['anomaly', 'low-confidence', 'snap-drift'])
  return (timeline?.events || []).filter((e) => kinds.has(e.kind)).map((e) => e.t)
}

/** 局部循环：给定起止秒，返回可循环区间；非法输入回落整曲。 */
export function loopRange({ durationSec, startSec, endSec } = {}) {
  const total = num(durationSec, 0)
  if (total <= 0) return { startSec: 0, endSec: 0, valid: false }
  const start = clamp(num(startSec, 0), 0, total)
  const end = clamp(num(endSec, total), 0, total)
  if (end <= start) return { startSec: start, endSec: start, valid: false }
  return { startSec: start, endSec: end, valid: end - start >= 0.05 }
}
