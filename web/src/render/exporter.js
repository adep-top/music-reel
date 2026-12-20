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
  const stream = engine.canvas.captureStream(fps)

  // 独立音频元素专供录制，避免与预览播放器争抢 MediaElementSource。
  const audio = new Audio()
  audio.src = audioUrl
  audio.crossOrigin = 'anonymous'
  await waitMetadata(audio)

  const actx = new (window.AudioContext || window.webkitAudioContext)()
  if (actx.state === 'suspended') await actx.resume()
  const src = actx.createMediaElementSource(audio)
  const dest = actx.createMediaStreamDestination()
  src.connect(dest)
  dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t))

  const mime = pickMime()
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 })
  const chunks = []
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
  const stopped = new Promise((res) => { rec.onstop = res })

  await audio.play()

  const metaMs = isFinite(audio.duration) ? audio.duration * 1000 : 0
  const total = durationMs || metaMs || 0
  rec.start()

  await new Promise((resolve) => {
    const tick = () => {
      const t = audio.currentTime * 1000
      engine.render(t)
      onProgress?.(Math.min(1, total ? t / total : 0))
      if ((total && t >= total) || audio.ended) return resolve()
      requestAnimationFrame(tick)
    }
    tick()
  })

  rec.stop()
  audio.pause()
  audio.src = ''
  await stopped
  actx.close()
  return new Blob(chunks, { type: mime })
}
