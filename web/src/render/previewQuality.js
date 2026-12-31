// E-21 preview quality: preview-only cost control; no beat/physics/export changes.
export const PREVIEW_QUALITY_TIERS = ['full', 'balanced', 'smooth']
export const PREVIEW_QUALITY_LABELS = {
  full: '完整特效',
  balanced: '均衡预览',
  smooth: '流畅模式',
}
export const PREVIEW_QUALITY_VERSION = 1

const env = (key, fallback) => {
  try {
    const v = globalThis?.[key]
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback
  } catch {
    return fallback
  }
}

export function detectPreviewQuality(input = {}) {
  const width = Math.max(0, Number(input.width) || env('innerWidth', 1280))
  const height = Math.max(0, Number(input.height) || env('innerHeight', 800))
  const dpr = Math.min(3, Math.max(0.5, Number(input.dpr) || env('devicePixelRatio', 1)))
  const memory = Number(input.memoryGb) || env('deviceMemory', 0)
  const hardwareConcurrency = Number(input.hardwareConcurrency) || env('hardwareConcurrency', 0)
  const mobile = !!input.mobile || /Android|iPhone|iPad|iPod|Mobile/i.test(`${env('userAgent', '')}${env('navigator', '')}`)
  const small = width <= 430 || height <= 760
  const lowMemory = memory > 0 && memory <= 4
  const weakCpu = hardwareConcurrency > 0 && hardwareConcurrency <= 4
  let tier = 'full'
  if (mobile && (small || dpr >= 3 || lowMemory || weakCpu)) tier = 'balanced'
  if (mobile && (lowMemory || weakCpu || dpr >= 3.5)) tier = 'smooth'
  return {
    tier,
    reason: tier === 'full'
      ? '设备能力充足，默认完整特效'
      : tier === 'balanced'
        ? '移动端预览已降到均衡档：降低像素比与部分后处理'
        : '设备资源有限，已切到流畅模式：降低阴影、粒子与反射开销',
    width, height, dpr, memory, hardwareConcurrency, mobile,
  }
}

export function normalizePreviewQuality(value, fallback = 'full') {
  const base = PREVIEW_QUALITY_TIERS.includes(fallback) ? fallback : 'full'
  return PREVIEW_QUALITY_TIERS.includes(value) ? value : base
}

export function measurePreviewFps(samples, { minSamples = 30, expectedFps = 60, dropRatio = 0.2 } = {}) {
  const list = Array.isArray(samples) ? samples.filter((s) => Number.isFinite(s) && s > 0) : []
  const sampleCount = list.length
  if (sampleCount < minSamples) return { fps: null, dropped: false, suggest: false, sampleCount }
  const fps = sampleCount / (list.reduce((a, b) => a + b, 0) / 1000)
  const dropped = Number.isFinite(fps) && fps > 0 && fps < expectedFps * (1 - dropRatio)
  return {
    fps: Math.round(fps * 10) / 10,
    dropped,
    suggest: dropped && fps < expectedFps * 0.6,
    sampleCount,
  }
}

export function previewQualityPlan(tier) {
  const key = normalizePreviewQuality(tier)
  if (key === 'balanced') return { pixelRatio: 1, shadowSize: 1024, particleScale: 0.6, reflection: false, label: PREVIEW_QUALITY_LABELS.balanced }
  if (key === 'smooth') return { pixelRatio: 1, shadowSize: 512, particleScale: 0.35, reflection: false, label: PREVIEW_QUALITY_LABELS.smooth }
  return { pixelRatio: 2, shadowSize: 2048, particleScale: 1, reflection: true, label: PREVIEW_QUALITY_LABELS.full }
}
