// E-19 成片质量双层检测（编码后）
// 用 Mediabunny 解码已编码 blob，复核真实帧数 / 时长 / 音视频偏差 / 冻结帧 / 黑帧。
// 纯浏览器运行（不重编码、不重复渲染）；失败安全回落，不阻断导出。
// 检测结果只进报告，不参与鉴权 / 缓存 / 积分。

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d)
const int = (v, d = 0) => Math.round(num(v, d))

const BLACK_MEAN = 2
const BLACK_SHARE = 0.05
const FREEZE_SHARE = 0.04
const FREEZE_GAP = 0.05
const FREEZE_TOL = 0.25
const AV_GAP_MS = 200
const MAX_FRAMES = 7200
// E-19 补：音频削波与爆音判定（解码 PCM 后按采样峰值统计；只作提示，不阻断导出）。
const CLIP_AMP = 1.0          // 满幅 1.0 视为硬削波
const NEAR_CLIP_AMP = 0.98    // 接近满幅视为轻微削波 / 爆音风险
const CLIP_SHARE_WARN = 0.002 // 硬削波采样占比 >0.2% 才提示，避免正常响度误报
const NEAR_CLIP_SHARE_INFO = 0.02

/** 从 AudioSample 统计削波 / 峰值（解码失败按 NaN 处理，不判红）。 */
function clipStats(sample) {
  try {
    const buf = sample.toAudioBuffer?.()
    if (!buf) return { peak: NaN, clipped: 0, near: 0, frames: 0 }
    const ch0 = buf.getChannelData(0)
    const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0
    let peak = 0
    let clipped = 0
    let near = 0
    const n = Math.min(ch0.length, 65536)
    for (let i = 0; i < n; i++) {
      const a = Math.abs(ch0[i] || 0)
      const b = Math.abs(ch1[i] || 0)
      const m = a > b ? a : b
      if (m > peak) peak = m
      if (m >= CLIP_AMP) clipped++
      else if (m >= NEAR_CLIP_AMP) near++
    }
    return { peak, clipped, near, frames: n }
  } catch {
    return { peak: NaN, clipped: 0, near: 0, frames: 0 }
  }
}

/**
 * 解码检查已编码成片。
 * @param {Blob} blob 已编码产物
 * @param {{durationMs?:number, fps?:number, expectedFrames?:number}} [expected] 预期口径
 * @returns {Promise<{ok:boolean, issues:Array<{level:'warn'|'info', key:string, text:string}>, stats:object}|null>}
 *   null = 环境不支持或解码失败，调用方按「未知」处理，不判红。
 */
export async function postCheckBlob(blob, { durationMs = 0, fps = 30, expectedFrames = 0 } = {}) {
  if (!blob || typeof blob !== 'object') return null
  if (typeof window === 'undefined' || typeof VideoDecoder !== 'function') return null

  try {
    const mb = await import('mediabunny')
    const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS })
    const vTrack = await input.getPrimaryVideoTrack()
    const aTrack = await input.getPrimaryAudioTrack()
    if (!vTrack) {
      await input.dispose()
      return {
        ok: false,
        issues: [{ level: 'warn', key: 'no-video-track', text: '成片没有可解码的视频轨' }],
        stats: {},
      }
    }

    const vSink = new mb.VideoSampleSink(vTrack)
    const aSink = aTrack ? new mb.AudioSampleSink(aTrack) : null
    const totalMs = num(durationMs)
    const expectedFps = num(fps, 30)
    const expect = expectedFrames > 0 ? int(expectedFrames) : Math.round((totalMs / 1000) * expectedFps)

    const canvas = typeof OffscreenCanvas === 'function'
      ? new OffscreenCanvas(64, 64)
      : document.createElement('canvas')
    canvas.width = 64
    canvas.height = 64
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) {
      await input.dispose()
      return null
    }

    const readMean = (sample) => {
      try {
        sample.draw(ctx, 0, 0, 64, 64)
        const data = ctx.getImageData(0, 0, 64, 64).data
        let sum = 0
        for (let i = 0; i < data.length; i += 4) sum += (data[i] + data[i + 1] + data[i + 2]) / 3
        return sum / (data.length / 4)
      } catch {
        return NaN
      }
    }

    let count = 0
    let firstTs = null
    let lastTs = null
    let lastMean = -1
    let lastEnd = 0
    let frozen = 0
    let black = 0

    // 全帧解码：真实帧数 / 时间轴 / 黑帧与冻结帧用同一次遍历，不额外渲染。
    for await (const sample of vSink.samples()) {
      const ts = num(sample.timestamp)
      const dur = Math.max(0, num(sample.duration))
      const mean = readMean(sample)

      if (firstTs === null) firstTs = ts
      if (lastTs !== null && ts - lastTs <= Math.max(FREEZE_GAP, dur * 0.5)) {
        if (mean >= 0 && lastMean >= 0 && Math.abs(mean - lastMean) < FREEZE_TOL) frozen++
      }
      if (mean >= 0 && mean < BLACK_MEAN) black++

      sample.close?.()
      lastTs = ts
      lastMean = mean
      lastEnd = Math.max(lastEnd, ts + dur)
      count++
      if (count >= MAX_FRAMES) break
    }

    let audioFrames = 0
    let audioFirst = null
    let audioLastEnd = 0
    let clipPeak = 0
    let clipCount = 0
    let nearCount = 0
    let clipSampled = 0
    if (aSink) {
      for await (const sample of aSink.samples()) {
        if (audioFirst === null) audioFirst = num(sample.timestamp)
        audioLastEnd = Math.max(audioLastEnd, num(sample.timestamp) + Math.max(0, num(sample.duration)))
        sample.close?.()
        audioFrames++
        const cs = clipStats(sample)
        if (Number.isFinite(cs.peak)) {
          clipPeak = Math.max(clipPeak, cs.peak)
          clipCount += cs.clipped
          nearCount += cs.near
          clipSampled += cs.frames
        }
        if (audioFrames >= MAX_FRAMES) break
      }
    }

    const videoDuration = Math.max(0, lastEnd - num(firstTs))
    const audioDuration = aSink ? Math.max(0, audioLastEnd - num(audioFirst)) : 0
    const avGapMs = aSink && videoDuration > 0 && audioDuration > 0
      ? (audioDuration - videoDuration) * 1000
      : null

    const stats = {
      frames: count,
      expectedFrames: expect,
      durationSec: videoDuration,
      firstTs: num(firstTs),
      lastTs: num(lastTs),
      fpsDetected: firstTs !== null && count > 1 && videoDuration > 0 ? count / videoDuration : 0,
      black,
      frozen,
      truncated: count >= MAX_FRAMES,
      audioFrames,
      audioDurationSec: audioDuration,
      avGapMs,
      blackSampled: true,
      clipPeak: clipPeak || 0,
      clippedSamples: clipCount,
      nearClippedSamples: nearCount,
      clipSampled,
      clipSampledValid: clipSampled > 0,
    }

    const issues = []
    if (count !== expect) {
      issues.push({ level: 'warn', key: 'frame-count', text: `媒体容器实际帧数 ${count} ≠ 预期 ${expect}（渲染提交帧数 ≠ 编码后帧数）` })
    }
    if (totalMs > 0 && videoDuration > 0 && Math.abs(videoDuration * 1000 - totalMs) > 500) {
      issues.push({ level: 'warn', key: 'duration-mismatch', text: `实际视频时长 ${videoDuration.toFixed(2)}s ≠ 预期 ${(totalMs / 1000).toFixed(2)}s（偏差 >0.5s）` })
    }
    if (count > 0 && black / count > BLACK_SHARE) {
      issues.push({ level: 'warn', key: 'black-frames', text: `解码检测到 ${black} 帧接近全黑（可能过场空墙或渲染失败）` })
    }
    if (count > 0 && frozen / count > FREEZE_SHARE) {
      issues.push({ level: 'warn', key: 'freeze-frames', text: `检测到 ${frozen} 帧疑似静止画面（占比 ${(frozen / count * 100).toFixed(1)}%）` })
    }
    if (avGapMs !== null && Math.abs(avGapMs) > AV_GAP_MS) {
      issues.push({
        level: 'warn',
        key: 'av-gap',
        text: `音视频时长偏差 ${avGapMs > 0 ? '+' : ''}${Math.round(avGapMs)}ms（允许 ±${AV_GAP_MS}ms）`,
      })
    }
    if (count === 0) {
      issues.push({ level: 'warn', key: 'no-frames', text: '视频轨解码到 0 帧（可能编码产物损坏）' })
    }
    if (clipSampled > 0) {
      const clipShare = clipCount / clipSampled
      if (clipShare > CLIP_SHARE_WARN) {
        issues.push({
          level: 'warn',
          key: 'audio-clipping',
          text: `音频检测到硬削波：峰值 ${clipPeak.toFixed(3)}，硬削波采样占比 ${(clipShare * 100).toFixed(2)}%（可能爆音）`,
        })
      } else if (clipCount > 0 || nearCount / Math.max(1, clipSampled) > NEAR_CLIP_SHARE_INFO) {
        issues.push({
          level: 'info',
          key: 'audio-near-clipping',
          text: `音频峰值 ${clipPeak.toFixed(3)}，接近满幅采样 ${nearCount} 个（轻微削波风险，不阻断导出）`,
        })
      }
    }

    await input.dispose()
    return { ok: issues.length === 0, issues, stats }
  } catch {
    return null
  }
}
