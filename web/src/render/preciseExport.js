// WebCodecs 精确帧导出通道（Mediabunny 封装）：逐帧渲染 → 显式时间戳编码 → MP4 / WebM 封装。
//
// 与 MediaRecorder 实时录制的区别（R9 引入）：
// - MediaRecorder 按真实时钟抓帧，慢机器 / 后台标签 / 重帧会丢帧或重复帧，同一个作品两次导出字节不同；
// - 这里每一帧都由 engine.render(t) 按 `i / fps` 算出，时间戳从帧序号派生，帧数恒等于 duration × fps，
//   导出耗时只取决于渲染 + 编码速度（不再被真实时间拖住），成片时间轴与预览逐帧一致。
// 编码/封装失败（老内核、无 H.264/AAC 编码器）由 exporter.js 回退到 MediaRecorder 通道。

let modulePromise = null

/** 懒加载 Mediabunny：只在真正走精确导出时才下载（主包不背 ~70KB 的媒体工具库）。 */
function loadMediaBunny() {
  if (!modulePromise) modulePromise = import('mediabunny')
  return modulePromise
}

/** 当前内核是否具备精确导出能力（WebCodecs 编解码器齐全）。 */
export function hasWebCodecs() {
  return typeof window !== 'undefined'
    && typeof window.VideoEncoder === 'function'
    && typeof window.AudioEncoder === 'function'
    && typeof window.VideoFrame === 'function'
}

const CODECS = {
  mp4: { container: 'mp4', video: 'avc', audio: 'aac', blob: 'video/mp4' },
  webm: { container: 'webm', video: 'vp9', audio: 'opus', blob: 'video/webm' },
}

/**
 * 精确导出成片。
 * @param {object} opts
 * @param {import('./engine.js').ReelEngine} opts.engine
 * @param {number} opts.durationMs 成片总时长（毫秒）
 * @param {number} [opts.fps]
 * @param {'mp4'|'webm'} [opts.format]
 * @param {AudioBuffer|null} [opts.audioBuffer] 离线混音轨（原曲 + 瓷片叮当）；为空时只出画面
 * @param {number} [opts.bitrate] 视频码率（bps）
 * @param {number} [opts.audioBitrate]
 * @param {(p:number, info?:{frames:number,total:number})=>void} [opts.onProgress]
 * @param {(result:{blob:Blob, frames:number, fps:number, ms:number})=>void} [opts.onDone]
 * @param {AbortSignal} [opts.signal] 取消信号：循环内逐帧检查，中止后不注册成片、不保留半成品
 */
export const EXPORT_CANCELLED = 'EXPORT_CANCELLED'

function cancelledError() {
  const err = new Error('导出已取消')
  err.code = EXPORT_CANCELLED
  return err
}

export async function exportPrecise({
  engine,
  durationMs,
  fps = 30,
  format = 'webm',
  audioBuffer = null,
  bitrate = 6_000_000,
  audioBitrate = 128_000,
  onProgress,
  signal,
}) {
  const spec = CODECS[format] || CODECS.webm
  const mb = await loadMediaBunny()
  const {
    Output, BufferTarget, Mp4OutputFormat, WebMOutputFormat,
    CanvasSource, AudioBufferSource, Quality,
  } = mb

  const totalMs = Math.max(1, Number(durationMs) || 1)
  const frames = Math.max(1, Math.round((totalMs / 1000) * fps))
  const outputFormat = spec.container === 'mp4'
    ? new Mp4OutputFormat({ fastStart: 'in-memory' })
    : new WebMOutputFormat()
  const output = new Output({ format: outputFormat, target: new BufferTarget() })

  const videoSource = new CanvasSource(engine.canvas, {
    codec: spec.video,
    quality: new Quality({ bitrate }),
    keyFrameInterval: 2, // 2s 一个关键帧：拖动进度条秒响应，又不至于把文件撑大
    latencyMode: 'quality',
    contentHint: 'detail',
  })
  output.addVideoTrack(videoSource, { frameRate: fps })

  let audioSource = null
  if (audioBuffer) {
    audioSource = new AudioBufferSource({
      codec: spec.audio,
      quality: new Quality({ bitrate: audioBitrate }),
    })
    output.addAudioTrack(audioSource)
  }

  await output.start()
  const t0 = performance.now()
  try {
    if (audioSource) await audioSource.add(audioBuffer)
    for (let i = 0; i < frames; i++) {
      if (signal?.aborted) throw cancelledError()
      const tMs = Math.min((i * 1000) / fps, totalMs)
      engine.render(tMs) // 纯函数逐帧绘制：与预览/重播完全同一份状态
      // 时间戳来自帧序号而不是真实时钟：成片 PTS 严格等间隔，播放器可精确 seek
      await videoSource.add(i / fps, 1 / fps)
      onProgress?.((i + 1) / frames, { frames: i + 1, total: frames })
      // 每 4 帧让出一次主线程，保证「渲染中 x%」进度条与页面不假死
      if ((i & 3) === 3) await new Promise((r) => setTimeout(r, 0))
    }
    videoSource.close()
    audioSource?.close()
    await output.finalize()
  } catch (err) {
    try { videoSource.close() } catch { /* 已关闭 */ }
    try { audioSource?.close() } catch { /* 已关闭 */ }
    try { await output.cancel() } catch { /* 已取消 */ }
    throw err
  }

  const buffer = output.target.buffer
  const blob = new Blob([buffer], { type: spec.blob })
  return { blob, frames, fps, ms: Math.round(performance.now() - t0), container: spec.container }
}

// MediaRecorder can still encode the canvas when real-time audio is blocked.
// Copy its compressed packets (including real gaps), anchor the first frame
// at zero, and mux the existing offline mix. No second render or video encode.
export async function muxRecordedMix(blob, buffer, format, signal) {
  const mb = await loadMediaBunny()
  const spec = CODECS[format] || CODECS.webm
  const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS })
  const output = new mb.Output({
    format: spec.container === 'mp4' ? new mb.Mp4OutputFormat({ fastStart: 'in-memory' }) : new mb.WebMOutputFormat(),
    target: new mb.BufferTarget(),
  })
  try {
    const track = await input.getPrimaryVideoTrack()
    const codec = await track?.getCodec()
    const decoderConfig = await track?.getDecoderConfig()
    const origin = await track?.getFirstTimestampOrNull()
    if (!codec || !decoderConfig || !Number.isFinite(origin)) throw Error('未取得可合成的录制画面')
    const video = new mb.EncodedVideoPacketSource(codec)
    const audio = new mb.AudioBufferSource({ codec: spec.audio, quality: new mb.Quality({ bitrate: 128000 }) })
    output.addVideoTrack(video)
    output.addAudioTrack(audio)
    await output.start()
    if (signal?.aborted) throw cancelledError()
    await audio.add(buffer)
    audio.close()
    let first = true
    for await (const packet of new mb.EncodedPacketSink(track).packets()) {
      if (signal?.aborted) throw cancelledError()
      await video.add(packet.clone({ timestamp: packet.timestamp - origin }), first ? { decoderConfig } : undefined)
      first = false
    }
    if (first) throw Error('未录到画面')
    video.close()
    await output.finalize()
    return new Blob([output.target.buffer], { type: spec.blob })
  } catch (err) {
    await output.cancel().catch(() => {})
    throw err
  } finally { input.dispose() }
}
