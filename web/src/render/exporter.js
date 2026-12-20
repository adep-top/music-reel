// 代码合成导出：canvas.captureStream + 音频轨 → MediaRecorder 录 WebM。
// 不调用任何文生视频模型；帧全部由 ReelEngine 逐帧绘制。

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

/**
 * @param {object} opts
 * @param {import('./engine.js').ReelEngine} opts.engine
 * @param {string} opts.audioUrl
 * @param {number} [opts.durationMs]
 * @param {(p:number)=>void} [opts.onProgress]
 * @param {number} [opts.fps]
 */
export async function exportVideo({ engine, audioUrl, durationMs, onProgress, fps = 30 }) {
  // 自动按 fps 捕获画布；每帧可选 requestFrame 补强，避免个别内核脏检测漏推帧。
  const stream = engine.canvas.captureStream(fps)
  const videoTrack = stream.getVideoTracks()[0]

  // 独立音频元素专供录制，避免与预览播放器争抢 MediaElementSource。
  const audio = new Audio()
  audio.src = audioUrl
  audio.crossOrigin = 'anonymous'
  await waitMetadata(audio)

  // 音频轨接入 AudioContext（容错：采集失败不阻塞视频轨录制）。
  let actx = null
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

  const mime = pickMime()
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 })
  const chunks = []
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
  const stopped = new Promise((res) => { rec.onstop = res })

  const metaMs = isFinite(audio.duration) ? audio.duration * 1000 : 0
  const total = durationMs || metaMs || 30000

  // 尝试播放音频；被自动播放拦截或音频失效时不阻塞画面录制。
  let audioPlayed = false
  try { await audio.play(); audioPlayed = true } catch { audioPlayed = false }

  rec.start()

  // 画面时间轴按真实时钟推进，与音频播放进度解耦：音频被限流或失效时
  // 仍按 elapsed 跑满总时长并保持逐帧动画；音频自然播完仅作提前退出条件。
  // 按 fps 节流渲染，避免 rAF 高频推帧产生冗余帧。
  const frameMs = 1000 / fps
  const t0 = performance.now()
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
      const ended = audioPlayed && audio.ended
      if (elapsed >= total || ended) return resolve()
    }
    // rAF 负责前台高频重绘；interval 兜底，避免标签被后台节流时循环不再被调度而挂起
    const raf = () => { tick(); requestAnimationFrame(raf) }
    raf()
    iv = setInterval(tick, frameMs)
  })
  if (iv) clearInterval(iv)

  rec.stop()
  audio.pause()
  audio.src = ''
  await stopped
  if (actx) await actx.close().catch(() => {})
  return new Blob(chunks, { type: mime })
}
