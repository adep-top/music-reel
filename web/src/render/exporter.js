// 代码合成导出：canvas.captureStream + 音频轨 → MediaRecorder 录 WebM。
// 不调用任何文生视频模型；帧全部由 ReelEngine 逐帧绘制。
// 音频优先用 OfflineAudioContext 离线混音（原曲 + 全部命中叮当声），混音失败时回退为仅原曲音轨。

import { createChimeBus, scheduleChime, velocityFromSpeed } from './pluck.js'
import { fetchVoiceBytes, decodeVoice, firstChar, scheduleVoice } from './voice.js'

function pickMime() {
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
  if (window.MediaRecorder?.isTypeSupported) {
    for (const c of candidates) if (MediaRecorder.isTypeSupported(c)) return c
  }
  return 'video/webm'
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

/** 离线渲染整条音轨：原曲解码 + 全部命中事件的瓷片叮当声/单字念白按时间点排入，混成一条 AudioBuffer。 */
async function renderMixedTrack(audioUrl, totalMs, hits) {
  const res = await fetch(audioUrl)
  if (!res.ok) throw new Error(`音频获取失败（${res.status}）`)
  const arr = await res.arrayBuffer()
  const sr = 44100
  const decoded = await decodeAudio(arr, sr)
  const OfflineCtor = window.OfflineAudioContext || window.webkitOfflineAudioContext
  const length = Math.max(1, Math.ceil((totalMs / 1000) * sr))
  const off = new OfflineCtor(2, length, sr)

  // 单字念白：先预取并解码本曲所有命中字的发音（失败的字静默跳过，不影响导出）
  const voiceBufs = new Map()
  const chars = [...new Set((hits || []).map((h) => firstChar(h.text)).filter(Boolean))]
  if (chars.length) {
    await Promise.all(chars.map(async (ch) => {
      try {
        const bytes = await fetchVoiceBytes(ch)
        const buf = await decodeVoice(off, ch, bytes)
        if (buf) voiceBufs.set(ch, buf)
      } catch { /* 该字无发音资源 */ }
    }))
  }

  const src = off.createBufferSource()
  src.buffer = decoded
  src.connect(off.destination)
  src.start(0)

  if (hits?.length) {
    const bus = createChimeBus(off)
    for (const h of hits) {
      const t = Math.max(0, h.tMs) / 1000
      if (t * sr >= length) continue
      scheduleChime(off, bus, t, h.index, { velocity: velocityFromSpeed(h.speed), pan: h.pan || 0 })
      const vb = h.text ? voiceBufs.get(firstChar(h.text)) : null
      if (vb) scheduleVoice(off, bus, t, vb, { pan: h.pan || 0, gain: 0.8 })
    }
  }
  return off.startRendering()
}

/**
 * @param {object} opts
 * @param {import('./engine.js').ReelEngine} opts.engine
 * @param {string} opts.audioUrl
 * @param {number} [opts.durationMs]
 * @param {(p:number)=>void} [opts.onProgress]
 * @param {number} [opts.fps]
 * @param {Array<{tMs:number,index:number,speed:number,pan:number,text?:string}>} [opts.hits] 整条时间轴的命中事件（来自 engine.simulateAll）
 */
export async function exportVideo({ engine, audioUrl, durationMs, onProgress, fps = 30, hits = [] }) {
  // 自动按 fps 捕获画布；每帧可选 requestFrame 补强，避免个别内核脏检测漏推帧。
  const stream = engine.canvas.captureStream(fps)
  const videoTrack = stream.getVideoTracks()[0]

  let total = durationMs || 0
  let actx = null
  let audio = null
  let mixedSrc = null
  let audioPlayed = false

  // 路径 A：离线混音轨（原曲 + 叮当声）
  if (hits.length && total > 0) {
    try {
      const mixed = await renderMixedTrack(audioUrl, total, hits)
      actx = new (window.AudioContext || window.webkitAudioContext)()
      if (actx.state === 'suspended') await actx.resume()
      const dest = actx.createMediaStreamDestination()
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t))
      mixedSrc = actx.createBufferSource()
      mixedSrc.buffer = mixed
      mixedSrc.connect(dest)
    } catch (err) {
      console.warn('[export] 离线混音失败，回退为仅原曲音轨：', err)
      if (actx) { await actx.close().catch(() => {}); actx = null }
      mixedSrc = null
    }
  }

  // 路径 B（回退）：独立 audio 元素采集原曲音轨，不含碰撞声
  if (!mixedSrc) {
    audio = new Audio()
    audio.src = audioUrl
    audio.crossOrigin = 'anonymous'
    await waitMetadata(audio)
    try {
      actx = new (window.AudioContext || window.webkitAudioContext)()
      if (actx.state === 'suspended') await actx.resume()
      const src = actx.createMediaElementSource(audio)
      const dest = actx.createMediaStreamDestination()
      src.connect(dest)
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t))
    } catch {
      actx = null
    }
    const metaMs = isFinite(audio.duration) ? audio.duration * 1000 : 0
    if (!total) total = metaMs
  }
  if (!total) total = 30000

  const mime = pickMime()
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 })
  const chunks = []
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
  const stopped = new Promise((res) => { rec.onstop = res })

  rec.start()

  // 画面时间轴按真实时钟推进，与音频播放进度解耦：音频被限流或失效时
  // 仍按 elapsed 跑满总时长并保持逐帧动画；音频自然播完仅作提前退出条件。
  let t0
  if (mixedSrc) {
    mixedSrc.start()
    t0 = performance.now()
    audioPlayed = true
  } else {
    try { await audio.play(); audioPlayed = true } catch { audioPlayed = false }
    t0 = performance.now()
  }

  // 按 fps 节流渲染，避免 rAF 高频推帧产生冗余帧。
  const frameMs = 1000 / fps
  let iv = null
  await new Promise((resolve) => {
    let last = -1
    const tick = () => {
      const elapsed = performance.now() - t0
      if (elapsed - last >= frameMs) {
        last = elapsed
        const t = Math.min(elapsed, total)
        engine.render(t)
        videoTrack?.requestFrame?.()
        onProgress?.(total ? t / total : 0)
      }
      const ended = !mixedSrc && audioPlayed && audio?.ended
      if (elapsed >= total || ended) return resolve()
    }
    // rAF 负责前台高频重绘；interval 兜底，避免标签被后台节流时循环不再被调度而挂起
    const raf = () => { tick(); requestAnimationFrame(raf) }
    raf()
    iv = setInterval(tick, frameMs)
  })
  if (iv) clearInterval(iv)

  rec.stop()
  try { mixedSrc?.stop() } catch { /* 已自然停止 */ }
  if (audio) {
    audio.pause()
    audio.src = ''
  }
  await stopped
  if (actx) await actx.close().catch(() => {})
  return new Blob(chunks, { type: mime })
}