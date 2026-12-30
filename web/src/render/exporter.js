// 代码合成导出：不调用任何文生视频模型，帧全部由 ReelEngine 逐帧绘制。
//
// 两条通道（R9）：
// A. 精确导出（WebCodecs + Mediabunny，见 ./preciseExport.js）：按帧序号生成时间戳，帧数恒等于 duration×fps，
//    与预览逐帧一致、可精确 seek，慢机器/后台标签不丢帧；
// B. 回退通道（canvas.captureStream + MediaRecorder）：老内核 / 编码器不可用 / 精确通道报错时使用。
//
// 音频两条路径完全相同：优先 OfflineAudioContext 离线混音（原曲 + 全部命中叮当声），失败回退为仅原曲音轨。

import { strikeBus, strike } from './ensembleSound.js'
import { createChimeBus, scheduleChime, velocityFromSpeed } from './pluck.js'
import { fetchAudioBytes, playableUrl } from '../mediaSource.js'
import { hasWebCodecs, exportPrecise, muxRecordedMix, EXPORT_CANCELLED } from './preciseExport.js'

export { EXPORT_CANCELLED }

function cancelledError() {
  const err = new Error('导出已取消')
  err.code = EXPORT_CANCELLED
  return err
}

// T6 导出格式：默认 WebM（VP9），浏览器支持 MP4（H.264 + AAC）时可在编辑器选择 MP4，便于导入剪映/PR/平台
const EXPORT_FORMATS = {
  mp4: {
    ext: 'mp4',
    fallback: 'video/mp4',
    candidates: ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1.42001E,mp4a.40.2', 'video/mp4'],
  },
  webm: {
    ext: 'webm',
    fallback: 'video/webm',
    candidates: ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'],
  },
}

// ---------- R6-04：导出视频码率按曲长自适应（目标单文件 ≤42MiB）----------
// 平台直传单对象上限 50MiB、前端直传阈值 45MiB：长曲（180s）若仍按 6Mbps 录制约 78MB 只能退回分片 + 慢速代理。
// targetTotal = 42MiB*8/durationSec；videoBitsPerSecond = clamp(1.5M, 6M, floor(targetTotal - 128k))。
// 30s 仍封顶 6Mbps（不回归）；180s ≈1.83Mbps（+128k Opus → 预计 ≈42MiB）。
export const EXPORT_TARGET_BYTES = 42 * 1024 * 1024
export const EXPORT_AUDIO_BPS = 128_000
export const EXPORT_MIN_VIDEO_BPS = 1_500_000
export const EXPORT_MAX_VIDEO_BPS = 6_000_000
// PAY-12 高清导出档位：免费基础导出保持不变；高清档提高码率上限与目标体积（最高 12Mbps、目标 ≤64MiB）。
export const EXPORT_HD_TARGET_BYTES = 64 * 1024 * 1024
export const EXPORT_HD_AUDIO_BPS = 192_000
export const EXPORT_HD_MIN_VIDEO_BPS = 2_500_000
export const EXPORT_HD_MAX_VIDEO_BPS = 12_000_000

/** 按曲长选视频码率（bps）。durationSec ≤ 0 / 非法按 30s 档处理；highQuality=true 走高清档。 */
export function pickVideoBitrate(durationSec, { highQuality = false } = {}) {
  const dur = Number(durationSec) > 0 ? Number(durationSec) : 30
  const targetBytes = highQuality ? EXPORT_HD_TARGET_BYTES : EXPORT_TARGET_BYTES
  const audioBps = highQuality ? EXPORT_HD_AUDIO_BPS : EXPORT_AUDIO_BPS
  const minBps = highQuality ? EXPORT_HD_MIN_VIDEO_BPS : EXPORT_MIN_VIDEO_BPS
  const maxBps = highQuality ? EXPORT_HD_MAX_VIDEO_BPS : EXPORT_MAX_VIDEO_BPS
  const targetTotal = (targetBytes * 8) / dur
  const budget = Math.floor(targetTotal - audioBps)
  return Math.round(Math.min(maxBps, Math.max(minBps, budget)))
}

function supportsMime(c) {
  return typeof window !== 'undefined' && window.MediaRecorder?.isTypeSupported ? MediaRecorder.isTypeSupported(c) : false
}

/** 当前浏览器可用的导出格式（供编辑器导出格式下拉使用）。 */
export function exportFormats() {
  return Object.entries(EXPORT_FORMATS).map(([key, f]) => {
    const hit = f.candidates.find(supportsMime) || null
    return { key, ext: f.ext, supported: !!hit, mime: hit }
  })
}

/** 当前导出的实际通道（UI 用来显示「精确帧」还是「实时录制」）。 */
export function exportPipeline(format = 'webm') {
  if (!hasWebCodecs()) return { engine: 'recorder', label: '实时录制' }
  const f = EXPORT_FORMATS[format] || EXPORT_FORMATS.webm
  const mimeOk = f.candidates.some(supportsMime)
  return mimeOk || format === 'mp4'
    ? { engine: 'webcodecs', label: '精确帧' }
    : { engine: 'recorder', label: '实时录制' }
}

function pickMime(format = 'webm') {
  const f = EXPORT_FORMATS[format] || EXPORT_FORMATS.webm
  for (const c of f.candidates) if (supportsMime(c)) return c
  return f.fallback
}

/** 等待音频元数据就绪，超时兜底避免卡在加载阶段。 */
function waitMetadata(audio, timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (audio.readyState >= 1 && isFinite(audio.duration)) return resolve()
    const timer = setTimeout(done, timeoutMs)
    function done() {
      clearTimeout(timer)
      audio.removeEventListener('loadedmetadata', done)
      resolve()
    }
    audio.addEventListener('loadedmetadata', done)
  })
}

function decodeAudio(arr, sr) {
  const OfflineCtor = window.OfflineAudioContext || window.webkitOfflineAudioContext
  const probe = new OfflineCtor(2, 1, sr)
  return new Promise((resolve, reject) => {
    try {
      const p = probe.decodeAudioData(arr, resolve, reject)
      if (p && typeof p.then === 'function') p.then(resolve, reject)
    } catch (err) {
      reject(err)
    }
  })
}

/** 离线渲染整条音轨：原曲解码 + 全部命中事件的瓷片叮当声按时间点排入，混成一条 AudioBuffer。 */
async function renderMixedTrack(audioUrl, audioParts, totalMs, hits, padMs = 0, hitPadMs = padMs) {
  const arr = await fetchAudioBytes({ audioUrl, audioParts })
  const sr = 44100
  const decoded = await decodeAudio(arr, sr)
  const OfflineCtor = window.OfflineAudioContext || window.webkitOfflineAudioContext
  const length = Math.max(1, Math.ceil((totalMs / 1000) * sr))
  const off = new OfflineCtor(2, length, sr)

  const src = off.createBufferSource()
  src.buffer = decoded
  src.connect(off.destination)
  // 片头预卷（如 3D 小球坠落的前奏导入段）用静音垫，原曲整体后移 padMs
  src.start(Math.max(0, padMs || 0) / 1000)

  if (hits?.length) {
    const bus = hits[0].trackId ? strikeBus(off) : createChimeBus(off)
    for (const h of hits) {
      const t = (Math.max(0, h.tMs) + Math.max(0, hitPadMs || 0)) / 1000
      if (t * sr >= length) continue
      if (h.trackId) strike(off, bus, h, t)
      else scheduleChime(off, bus, t, h.index, { velocity: velocityFromSpeed(h.speed), pan: h.pan || 0 })
    }
  }
  const rendered = await off.startRendering()
  if (hits?.[0]?.trackId) {
    let peak = .98
    for (let c = 0; c < rendered.numberOfChannels; c++) {
      const ch = rendered.getChannelData(c)
      for (let i = 0; i < ch.length; i++) peak = Math.max(peak, Math.abs(ch[i]))
    }
    if (peak > .98) for (let c = 0; c < rendered.numberOfChannels; c++) {
      const ch = rendered.getChannelData(c)
      for (let i = 0; i < ch.length; i++) ch[i] *= .98 / peak
    }
  }
  return rendered
}

/**
 * 导出成片：优先精确帧通道（WebCodecs），不可用/报错时回退实时录制（MediaRecorder）。
 * @param {object} opts
 * @param {import('./engine.js').ReelEngine} opts.engine
 * @param {string} opts.audioUrl
 * @param {{mime?:string,urls:string[]}|null} [opts.audioParts] 分片上传歌曲的清单（R3-02）
 * @param {number} [opts.durationMs]
 * @param {(p:number)=>void} [opts.onProgress]
 * @param {number} [opts.fps]
 * @param {Array<{tMs:number,index:number,speed:number,pan:number}>} [opts.hits] 整条时间轴的命中事件（来自 engine.simulateAll）
 * @param {'webm'|'mp4'} [opts.format] 导出容器格式（默认 webm；mp4 需浏览器支持 H.264/AAC 编码）
 * @param {(info:{pipeline:'webcodecs'|'recorder',frames?:number,ms?:number})=>void} [opts.onPipeline] 实际使用的通道（诊断/巡检断言）
 * @param {number} [opts.audioPadMs] 片头静音垫（毫秒）：成片首帧对应歌曲 0s 之前时，音频整体后移
 * @param {number} [opts.hitPadMs] 碰撞音在片头的提前量，默认与原声相同
 * @param {boolean} [opts.ensemble] 合奏原曲必须保留片头垫，优先将实时画面与离线音轨封装
 * @param {AbortSignal} [opts.signal] 取消信号：精确通道逐帧检查；实时通道在渲染循环与停止阶段检查
 */
export async function exportVideo({
  engine, audioUrl, audioParts = null, durationMs, onProgress, fps = 30,
  hits = [], format = 'webm', onPipeline, audioPadMs = 0, hitPadMs = audioPadMs, ensemble = false, highQuality = false, signal,
}) {
  if (signal?.aborted) throw cancelledError()
  let total = durationMs || 0
  const durationSec = (total || 30000) / 1000
  const videoBps = pickVideoBitrate(durationSec, { highQuality })
  const audioBps = highQuality ? EXPORT_HD_AUDIO_BPS : EXPORT_AUDIO_BPS

  // DEV 反证钩子：window.__FORCE_ENCODE_FAIL__ = true 强制编码失败（验证失败分类与重试入口，生产产物按 DEV 裁剪）
  if (typeof window !== 'undefined' && window.__FORCE_ENCODE_FAIL__ === true) {
    const err = new Error('forced encoder failure')
    err.code = 'ENCODE_FAIL'
    throw err
  }

  // 离线混音（原曲 + 叮当声）。精确通道必须拿到 AudioBuffer 才能一起编码音频；失败则整条链路回退实时录制。
  let mixed = null
  if (total > 0) {
    try {
      mixed = await renderMixedTrack(audioUrl, audioParts, total, hits, audioPadMs, hitPadMs)
    } catch (err) {
      if (signal?.aborted) throw cancelledError()
      if (ensemble || hits?.[0]?.trackId) throw Error('合奏音轨混音失败，请检查原曲后重试')
      console.warn('[export] 离线混音失败：', err)
    }
  }

  if (signal?.aborted) throw cancelledError()
  // 诊断/巡检可用：window.__FORCE_RECORDER__ = true 强制走回退通道，验证老链路仍然可用
  const forceRecorder = typeof window !== 'undefined' && window.__FORCE_RECORDER__ === true
  if (mixed && hasWebCodecs() && !forceRecorder) {
    try {
      const res = await exportPrecise({
        engine,
        durationMs: total,
        fps,
        format,
        audioBuffer: mixed,
        bitrate: videoBps,
        audioBitrate: audioBps,
        onProgress,
        signal,
      })
      onPipeline?.({ pipeline: 'webcodecs', frames: res.frames, ms: res.ms })
      console.info(`[export] 精确帧导出完成：${res.frames} 帧 @ ${fps}fps · ${res.ms}ms · ${(res.blob.size / 1048576).toFixed(2)}MiB（${res.container}）`)
      return res.blob
    } catch (err) {
      if (signal?.aborted || err?.code === EXPORT_CANCELLED) throw cancelledError()
      console.warn('[export] 精确帧通道失败，回退实时录制：', err)
    }
  }

  onPipeline?.({ pipeline: 'recorder' })
  return exportByRecorder({
    onPipeline, engine, audioUrl, audioParts, total, hits, onProgress, fps, format, videoBps, mixed, ensemble, signal,
  })
}

// Suspended contexts may never resolve resume() without user activation.
async function resumeAudio(ctx, signal) {
  if (ctx.state !== 'suspended') return
  let timer, abort
  try {
    await Promise.race([ctx.resume(), new Promise((_, reject) => {
      abort = () => reject(cancelledError())
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) abort()
      timer = setTimeout(() => reject(Error('浏览器未允许启用音频，请点击页面后重试')), 3000)
    })])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

async function exportByRecorder({
  hits, onPipeline, engine, audioUrl, audioParts, total, onProgress, fps, format, videoBps, mixed, ensemble, signal,
}) {
  // 捕获策略：支持 requestFrame 的内核用 captureStream(0) 关闭自动捕获，由导出循环每帧显式 requestFrame，
  // 帧节奏/时间戳完全由导出循环决定（同时避免"自动捕获 + 手动补帧"双重推帧造成重复帧和重复时间戳）；
  // 不支持 requestFrame 的内核回退为 captureStream(fps) 自动捕获。
  const probe = engine.canvas.captureStream(0)
  const canRequestFrame = typeof probe.getVideoTracks()[0]?.requestFrame === 'function'
  let stream = probe
  if (!canRequestFrame) {
    probe.getTracks().forEach((t) => t.stop())
    stream = engine.canvas.captureStream(fps)
  }
  const videoTrack = stream.getVideoTracks()[0]

  let actx = null
  let audio = null
  let mixedSrc = null, audioPlayed = false
  // Real-time Web Audio can start tens of milliseconds after canvas capture.
  // For ensemble, preserve the offline timestamp even when resume() works.
  let muxAfter = false
  if (mixed && (ensemble || hits?.[0]?.trackId) && typeof AudioEncoder === 'function') {
    try {
      const config = { codec: format === 'mp4' ? 'mp4a.40.2' : 'opus',
        sampleRate: mixed.sampleRate, numberOfChannels: mixed.numberOfChannels, bitrate: EXPORT_AUDIO_BPS }
      muxAfter = (await AudioEncoder.isConfigSupported(config)).supported
    } catch { /* 老内核继续走实时混音 */ }
    if (signal?.aborted) { videoTrack.stop(); throw cancelledError() }
  }

  // 路径 A：离线混音轨（原曲 + 叮当声）
  if (mixed && !muxAfter) {
    try {
      actx = new (window.AudioContext || window.webkitAudioContext)()
      await resumeAudio(actx, signal)
      const dest = actx.createMediaStreamDestination()
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t))
      mixedSrc = actx.createBufferSource()
      mixedSrc.buffer = mixed
      mixedSrc.connect(dest)
    } catch (err) {
      if (actx) { await actx.close().catch(() => {}); actx = null }
      mixedSrc = null
      for (const t of stream.getAudioTracks()) { stream.removeTrack(t); t.stop() }
      if (signal?.aborted) { videoTrack.stop(); throw cancelledError() }
      // Record video only and mux the exact offline mix without playing it.
      muxAfter = typeof AudioEncoder === 'function'
      if (!muxAfter) console.warn('[export] 实时通道挂载离线混音失败：', err)
    }
  }

  // 路径 B（回退）：独立 audio 元素采集原曲音轨，不含碰撞声
  if (!mixedSrc && !muxAfter && (ensemble || hits?.[0]?.trackId)) {
    stream.getTracks().forEach(t => t.stop())
    throw Error('实时录制无法挂载合奏音轨，请允许浏览器播放音频后重试')
  }
  if (!mixedSrc && !muxAfter) {
    audio = new Audio()
    // 分片歌曲先拼 Blob URL；单文件直链需同源或带 CORS 才能被 MediaElementSource 采到（跨域无 CORS 时此回退路径静音，主路径为离线混音）
    try { audio.src = await playableUrl(audioUrl, audioParts) } catch { audio.src = audioUrl }
    if (!/^blob:/.test(audio.src)) audio.crossOrigin = 'anonymous'
    await waitMetadata(audio)
    try {
      actx = new (window.AudioContext || window.webkitAudioContext)()
      await resumeAudio(actx, signal)
      const src = actx.createMediaElementSource(audio)
      const dest = actx.createMediaStreamDestination()
      src.connect(dest)
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t))
    } catch {
      await actx?.close().catch(() => {})
      actx = null
      if (signal?.aborted) { videoTrack.stop(); throw cancelledError() }
    }
    const metaMs = isFinite(audio.duration) ? audio.duration * 1000 : 0
    if (!total) total = metaMs
  }
  if (!total) total = 30000

  const mime = pickMime(format)
  // R6-04：按曲长自适应码率（30s 仍 6Mbps；180s ≈1.83Mbps，目标单文件 ≤42MiB 走单文件直传）
  const durationSec = total / 1000
  const estMB = (((videoBps + EXPORT_AUDIO_BPS) * durationSec) / 8 / 1048576).toFixed(1)
  console.info(`[export] 实时录制通道 · 视频码率 ${Math.round(videoBps / 1000)}kbps（时长 ${durationSec.toFixed(1)}s，音频 128kbps，预计成片 ≈${estMB}MB，目标 ≤42MiB）`)
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: videoBps })
  const chunks = []
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
  const stopped = new Promise((res) => { rec.onstop = res })

  rec.start()

  // 画面时间轴按真实时钟推进，与音频播放进度解耦：音频被限流或失效时
  // 仍按 elapsed 跑满总时长并保持逐帧动画；音频自然播完仅作提前退出条件。
  let t0
  if (mixedSrc || muxAfter) {
    mixedSrc?.start()
    t0 = performance.now()
    audioPlayed = true
  } else {
    try { await audio.play(); audioPlayed = true } catch { audioPlayed = false }
    t0 = performance.now()
  }

  // 按 fps 节流渲染，避免 rAF 高频推帧产生冗余帧。
  const frameMs = 1000 / fps
  let iv = null
  let rafId = 0
  let done = false
  let renderedFrames = 0
  let exportErr = null
  try {
    await new Promise((resolve, reject) => {
      let last = -frameMs
      const tick = () => {
        if (done) return
        if (signal?.aborted) {
          done = true
          reject(cancelledError())
          return
        }
        try {
          const elapsed = performance.now() - t0
          if (elapsed - last >= frameMs) {
            const t = Math.min(elapsed, total)
            engine.render(t)
            renderedFrames++
            // v3.19：按「渲染完成后的时刻」计算下一帧间隔，重帧渲染后主动让出主线程呼吸时间，
            // 避免 rAF 与 interval 连续无间隙追帧把页面拖死（导出仍由真实时钟 timeline 对齐音频）。
            last = performance.now() - t0
            if (canRequestFrame) videoTrack?.requestFrame?.()
            onProgress?.(total ? t / total : 0)
          }
          const ended = !mixedSrc && audioPlayed && audio?.ended
          if (elapsed >= total || ended) {
            done = true
            resolve()
          }
        } catch (err) {
          done = true
          reject(err)
        }
      }
      // rAF 负责前台高频重绘；interval 兜底，避免标签被后台节流时循环不再被调度而挂起
      const raf = () => {
        if (done) return
        tick()
        if (!done) rafId = requestAnimationFrame(raf)
      }
      tick()
      if (!done) {
        rafId = requestAnimationFrame(raf)
        iv = setInterval(tick, frameMs)
      }
    })
  } catch (err) {
    exportErr = err
  } finally {
    // 导出循环必须彻底停机：只清 interval 不够，残留的 rAF 链会在导出结束后继续每帧
    // engine.render(total) 把共享画布重绘成终帧，污染预览并让同页后续导出的成片随机穿插终帧。
    done = true
    if (iv) clearInterval(iv)
    if (rafId) cancelAnimationFrame(rafId)
    iv = null
    rafId = 0
  }

  const stopping = rec.state !== 'inactive'
  if (stopping) rec.stop()
  try { mixedSrc?.stop() } catch { /* 已自然停止 */ }
  if (audio) {
    audio.pause()
    audio.src = ''
  }
  if (stopping) await stopped
  // 停止画布捕获轨（含混音目的轨），释放旧捕获管线，避免残留轨继续推帧
  stream.getTracks().forEach((t) => t.stop())
  if (actx) await actx.close().catch(() => {})
  if (signal?.aborted) throw cancelledError()
  if (exportErr) throw exportErr
  const video = new Blob(chunks, { type: mime })
  const result = muxAfter ? await muxRecordedMix(video, mixed, format, signal) : video
  if (signal?.aborted) throw cancelledError()
  onPipeline?.({ pipeline: 'recorder', frames: renderedFrames, ms: Math.round(performance.now() - t0) })
  return result
}
