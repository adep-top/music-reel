// 页面级氛围底：butterchurn（Milkdrop for WebGL）跟着当前歌曲跳动，铺在小球坠落舞台的后面。
// 只做「看着氛围」的页面背景，不进成片（成片被纸墙整幅覆盖，加了也看不见）；
// 依赖按需动态加载（butterchurn 323K + 极简预设包 187K），关掉就不下载。

let viz = null
let ac = null
let analyser = null
let source = null
let canvasEl = null
let audioEl = null
let raf = 0
let presets = null
let names = []
let lastSwitch = 0
let presetIdx = 0

const SWITCH_MS = 22000

function sizeOf(canvas) {
  const w = Math.max(320, Math.round(canvas.clientWidth || 640))
  const h = Math.max(180, Math.round(canvas.clientHeight || 360))
  return { w, h }
}

async function ensureGraph(canvas, audio) {
  const [{ default: butterchurn }, { default: pack }] = await Promise.all([
    import('butterchurn'),
    import('butterchurn-presets/lib/butterchurnPresetsMinimal.min.js'),
  ])
  presets = presets || pack
  names = names.length ? names : Object.keys(presets)
  ac = ac || new (window.AudioContext || window.webkitAudioContext)()
  if (ac.state === 'suspended') await ac.resume().catch(() => {})
  // 同一个 <audio> 只能建一次 MediaElementSource；建过一次就复用
  if (!source && audio) {
    try {
      source = ac.createMediaElementSource(audio)
      analyser = ac.createAnalyser()
      analyser.fftSize = 2048
      source.connect(analyser)
      analyser.connect(ac.destination)   // 必须接回目的地，否则歌就没声了
    } catch {
      source = null
    }
  }
  if (!analyser) {   // 拿不到音源时给一个空分析器，画面仍然会动（只是不跟拍）
    analyser = ac.createAnalyser()
    analyser.fftSize = 1024
  }
  const { w, h } = sizeOf(canvas)
  viz = butterchurn.createVisualizer(ac, canvas, { width: w, height: h, pixelRatio: 1, textureRatio: 0.5 })
  viz.connectAudio(analyser)
  presetIdx = Math.floor(Math.random() * names.length)
  try { viz.loadPreset(presets[names[presetIdx]], 0) } catch { /* 个别预设坏了就跳过 */ }
  lastSwitch = performance.now()
  return viz
}

function tick() {
  if (!viz) return
  const now = performance.now()
  if (now - lastSwitch > SWITCH_MS && names.length > 1) {
    presetIdx = (presetIdx + 1 + Math.floor(Math.random() * 3)) % names.length
    try { viz.loadPreset(presets[names[presetIdx]], 2.5) } catch { /* 忽略 */ }
    lastSwitch = now
  }
  try { viz.render() } catch { /* 忽略 */ }
  if (typeof window !== 'undefined') window.__ambientFrames = (window.__ambientFrames || 0) + 1
  raf = requestAnimationFrame(tick)
}

/** 打开氛围底（必须在用户手势里调用，否则 AudioContext 起不来） */
export async function startAmbient(canvas, audio) {
  canvasEl = canvas
  audioEl = audio
  if (!viz) await ensureGraph(canvas, audio)
  const { w, h } = sizeOf(canvas)
  try { viz.setRendererSize(w, h) } catch { /* 忽略 */ }
  if (!raf) raf = requestAnimationFrame(tick)
  return viz
}

export function resizeAmbient() {
  if (!viz || !canvasEl) return
  const { w, h } = sizeOf(canvasEl)
  try { viz.setRendererSize(w, h) } catch { /* 忽略 */ }
}

export function stopAmbient() {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
}

/** 彻底释放（离开页面时调用）：先把音频图拆掉，否则 <audio> 会一直走 WebAudio */
export function disposeAmbient() {
  stopAmbient()
  try { source?.disconnect() } catch { /* 忽略 */ }
  try { analyser?.disconnect() } catch { /* 忽略 */ }
  viz = null
  analyser = null
  source = null
  canvasEl = null
  audioEl = null
  if (ac) { try { ac.close() } catch { /* 忽略 */ } ac = null }
}
