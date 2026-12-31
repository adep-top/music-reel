// E-20：导出前预估。只用本设备历史导出真值做滑动估算；样本不足必须显式「暂无法估算」。

const ESTIMATE_KEY = 'mr-export-estimate:v1'
const ESTIMATE_MAX = 12
const ESTIMATE_MIN = 3

function cleanSample(raw) {
  const sample = raw && typeof raw === 'object' ? raw : {}
  const at = Math.round(Number(sample.at) || 0)
  const durationMs = Math.round(Number(sample.durationMs) || 0)
  const bytes = Math.round(Number(sample.bytes) || 0)
  const encodeMs = Math.round(Number(sample.encodeMs) || 0)
  return {
    at,
    ext: String(sample.ext || '').slice(0, 8),
    pipeline: String(sample.pipeline || '').slice(0, 24),
    highQuality: sample.highQuality === true,
    width: Math.round(Number(sample.width) || 0),
    height: Math.round(Number(sample.height) || 0),
    durationMs,
    bytes,
    encodeMs,
  }
}

function validSample(sample) {
  return sample.at > 0
    && ['mp4', 'webm'].includes(sample.ext)
    && ['webcodecs', 'recorder'].includes(sample.pipeline)
    && sample.width > 0
    && sample.height > 0
    && sample.durationMs >= 5000 && sample.durationMs <= 30 * 60 * 1000
    && sample.bytes > 1024 && sample.bytes <= 128 * 1024 * 1024
    && sample.encodeMs >= 100 && sample.encodeMs <= 30 * 60 * 1000
}

function median(values) {
  const rows = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!rows.length) return null
  const mid = Math.floor(rows.length / 2)
  return rows.length % 2 ? rows[mid] : (rows[mid - 1] + rows[mid]) / 2
}

export function readExportEstimates(storage = (typeof localStorage === 'undefined' ? null : localStorage)) {
  try {
    const raw = JSON.parse(storage?.getItem?.(ESTIMATE_KEY) || '[]')
    const list = Array.isArray(raw) ? raw.map(cleanSample).filter(validSample) : []
    return list.sort((a, b) => b.at - a.at).slice(0, ESTIMATE_MAX)
  } catch {
    return []
  }
}

export function recordExportEstimate(input, storage = (typeof localStorage === 'undefined' ? null : localStorage)) {
  const sample = cleanSample(input)
  if (!validSample(sample) || !storage?.setItem) return false
  const list = [sample, ...readExportEstimates(storage)]
    .filter((item, index, rows) => rows.findIndex(row => row.at === item.at) === index)
    .slice(0, ESTIMATE_MAX)
  try {
    storage.setItem(ESTIMATE_KEY, JSON.stringify(list))
    return true
  } catch {
    return false
  }
}

/**
 * 根据同设备、同格式 / 通道 / 画质 / 分辨率的历史样本估算。
 * @returns {null|{samples,sizeBytes,sizeRange,timeMs,timeRange}}
 */
export function estimateExport({ durationMs, ext, pipeline, highQuality, width = 1080, height = 1920, samples } = {}) {
  const total = Math.round(Number(durationMs) || 0)
  if (total < 5000) return null
  const rows = (Array.isArray(samples) ? samples : readExportEstimates())
    .filter(sample => sample.ext === String(ext || '')
      && sample.pipeline === String(pipeline || '')
      && sample.highQuality === (highQuality === true)
      && sample.width === Math.round(Number(width) || 0)
      && sample.height === Math.round(Number(height) || 0))
  if (rows.length < ESTIMATE_MIN) return null
  const sizeRates = rows.map(sample => sample.bytes / sample.durationMs).filter(Number.isFinite)
  const timeRates = rows.map(sample => sample.encodeMs / sample.durationMs).filter(Number.isFinite)
  const sizeRate = median(sizeRates)
  const timeRate = median(timeRates)
  if (!sizeRate || !timeRate) return null
  return {
    samples: rows.length,
    sizeBytes: Math.round(total * sizeRate),
    sizeRange: [Math.round(total * Math.min(...sizeRates)), Math.round(total * Math.max(...sizeRates))],
    timeMs: Math.round(total * timeRate),
    timeRange: [Math.round(total * Math.min(...timeRates)), Math.round(total * Math.max(...timeRates))],
  }
}
