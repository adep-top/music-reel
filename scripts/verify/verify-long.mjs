// P1-3 长时间轴验收（180s / 150 字，无头 Chrome 引擎级，不写库、不碰编辑器自动保存）：
//   1) 布局冷启动耗时 + 150 字节点数；
//   2) engine.simulateAll(180s) 物理全程耗时、命中数、JS 堆占用；
//   3) 全时间轴每 0.25s 抽帧渲染耗时（先预热一帧）（均值 / p95 / 最大）与弹珠屏幕范围（相机跟随是否把球留在画面内）；
//   4) 实际导出 180s webm（真实时钟 MediaRecorder），校验 ≤1.5×曲长（≤270s），记录内存与产物大小。
// 用法：先 bun run dev，再 bun run verify:long            （--export=0 可只跑引擎级测量，不录 180s 视频）
// T5：加 --audio=/assets/audio/long-180s.m4a 用真实编码 180s m4a 做解码内存与导出实测（不传则用 8kHz 静音 WAV）
// 生成 180s 真实 m4a 样本：ffmpeg -y -stream_loop 6 -i public/assets/audio/piano-slow-fast.m4a -t 180 -c:a aac -b:a 128k -ar 44100 public/assets/audio/long-180s.m4a
import { compactSparse150 } from './lib.mjs'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { gotoReady, ROUTE } from '../review/nav.mjs'

const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
  const [k, v = '1'] = a.replace(/^--/, '').split('=')
  return [k, v]
}))
const doExport = args.export !== '0'
const realAudioUrl = args.audio || ''
const { lines, rhythm, totalMs } = compactSparse150()

await assertDevServer()
const browser = await launchBrowser(['--enable-precise-memory-info', '--js-flags=--expose-gc'])
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
const errors = []
const infoLogs = []
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`[error] ${m.text()}`)
  else if (m.type() === 'info' && m.text().includes('[export]')) infoLogs.push(m.text())
})
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`))
await gotoReady(page, DEV_URL + '/', { route: ROUTE.home })

const res = await page.evaluate(async ({ lines, rhythm, totalMs, doExport, realAudioUrl }) => {
  const { ReelEngine } = await import('/web/src/render/engine.js')
  const { buildRunNodes, clearRunMemo } = await import('/web/src/render/marbleRun.js')
  const { exportVideo } = await import('/web/src/render/exporter.js')
  const mem = () => (performance.memory ? {
    usedMB: +(performance.memory.usedJSHeapSize / 1048576).toFixed(1),
    totalMB: +(performance.memory.totalJSHeapSize / 1048576).toFixed(1),
  } : null)
  const gc = () => { try { window.gc?.() } catch { /* ignore */ } }

  const song = { title: 'P1-3 180s', durationMs: totalMs, lyrics: { lines } }
  const config = {
    template: 'marbleFrost', palette: 'pink',
    background: { kind: 'gradient', color: '#2b2740', mist: 0.55 },
    particles: { enabled: true, kind: 'leaf', count: 18, speed: 1 },
    card: { radius: 22, alpha: 0.28, rotate: 6, layout: 'stagger', swing: 4 },
    text: { size: 44, color: '#ffffff', stroke: true, scatter: true },
    ball: { enabled: true, size: 160 },
    physics: { gravity: 680, restitution: 0.56, springHz: 1.5, springZeta: 0.1 },
    rhythm, overrideLines: lines,
  }

  // 1) 冷布局
  clearRunMemo()
  const tL = performance.now()
  const nodes = buildRunNodes(lines, totalMs, rhythm, { ballRadius: 49.6, gravity: 680 })
  const layoutMs = +(performance.now() - tL).toFixed(1)

  const canvas = document.createElement('canvas')
  const engine = new ReelEngine(canvas, { song, config })
  for (let k = 0; k < 80 && !engine.frostBg; k++) await new Promise((r) => setTimeout(r, 50))
  const glass = !!engine._ensureGlass?.()
  gc(); const memBefore = mem()

  // 2) 物理全程（240Hz 子步推进到 180s）
  const tS = performance.now()
  const hits = engine.simulateAll(totalMs)
  const simMs = +(performance.now() - tS).toFixed(1)
  gc(); const memAfterSim = mem()

  // 3) 抽帧渲染（每 0.25s 一帧，先渲染一帧预热 WebGL 首帧编译开销）+ 相机跟随
  engine.render(0)
  const times = []
  for (let t = 0; t <= totalMs; t += 250) times.push(t)
  const renderMs = []
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9
  let camMinX = 1e9, camMaxX = -1e9, camMinY = 1e9, camMaxY = -1e9
  let missing = 0
  for (const t of times) {
    const a = performance.now()
    engine.render(t)
    renderMs.push(performance.now() - a)
    const st = engine.lastMarble
    if (!st) { missing++; continue }
    const sx = st.bx - st.camX, sy = st.by - st.camY
    minX = Math.min(minX, sx); maxX = Math.max(maxX, sx)
    minY = Math.min(minY, sy); maxY = Math.max(maxY, sy)
    camMinX = Math.min(camMinX, st.camX); camMaxX = Math.max(camMaxX, st.camX)
    camMinY = Math.min(camMinY, st.camY); camMaxY = Math.max(camMaxY, st.camY)
  }
  const sorted = [...renderMs].sort((a, b) => a - b)
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
  const renderStats = {
    frames: times.length,
    mean: +(renderMs.reduce((a, b) => a + b, 0) / renderMs.length).toFixed(2),
    p95: +pct(0.95).toFixed(2),
    max: +sorted[sorted.length - 1].toFixed(2),
    ballScreen: { x: [Math.round(minX), Math.round(maxX)], y: [Math.round(minY), Math.round(maxY)] },
    camRange: { x: [Math.round(camMinX), Math.round(camMaxX)], y: [Math.round(camMinY), Math.round(camMaxY)] },
    missing,
  }
  gc(); const memAfterRender = mem()

  // 4) 真实导出 180s：默认 8kHz 静音 WAV；传 realAudioUrl 时用真实编码 m4a 并先测解码耗时/内存
  let exp = null
  let audioDecode = null
  if (doExport) {
    let url
    let revoke = false
    if (realAudioUrl) {
      const r = await fetch(realAudioUrl)
      if (!r.ok) throw new Error(`真实音频获取失败 ${r.status}: ${realAudioUrl}`)
      const arr = await r.arrayBuffer()
      const AC = window.AudioContext || window.webkitAudioContext
      const ac = new AC()
      gc(); const memB = mem()
      const td = performance.now()
      const ab = await ac.decodeAudioData(arr.slice(0))
      const decodeMs = +(performance.now() - td).toFixed(1)
      ac.close?.()
      gc(); const memA = mem()
      audioDecode = {
        bytesMB: +(arr.byteLength / 1048576).toFixed(2),
        duration: +ab.duration.toFixed(2), sampleRate: ab.sampleRate, channels: ab.numberOfChannels,
        decodeMs, memBefore: memB, memAfter: memA,
      }
      url = realAudioUrl
    } else {
      const sr = 8000
      const n = sr * Math.round(totalMs / 1000)
      const wav = new Uint8Array(44 + n * 2)
      const dv = new DataView(wav.buffer)
      const w = (o, s) => { for (let i = 0; i < s.length; i++) wav[o + i] = s.charCodeAt(i) }
      w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ')
      dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true)
      dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true)
      w(36, 'data'); dv.setUint32(40, n * 2, true)
      url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }))
      revoke = true
    }
    const t0 = performance.now()
    let lastP = 0
    const blob = await exportVideo({ engine, audioUrl: url, durationMs: totalMs, hits, fps: 30, onProgress: (p) => { lastP = p } })
    const elapsed = +((performance.now() - t0) / 1000).toFixed(1)
    if (revoke) URL.revokeObjectURL(url)
    gc(); const memAfterExport = mem()
    exp = { elapsed, sizeMB: +(blob.size / 1048576).toFixed(1), type: blob.type, progress: +lastP.toFixed(3), memAfterExport }
  }

  return {
    nodes: nodes.length, chars: lines.reduce((a, l) => a + Array.from(l.text).length, 0),
    layoutMs, simMs, hits: hits.length, glass,
    mem: { before: memBefore, afterSim: memAfterSim, afterRender: memAfterRender },
    renderStats, exp, audioDecode, realAudio: !!realAudioUrl,
  }
}, { lines, rhythm, totalMs, doExport, realAudioUrl })

console.log('\n== P1-3 长时间轴验收：180s / 150 字 / 0.6s 慢拍 / 球 160 / 重力 680 ==')
console.log(`布局: ${res.nodes}/${res.chars} 字，冷启动 ${res.layoutMs}ms`)
console.log(`物理全程 simulateAll(180s): ${res.simMs}ms（${res.hits} 次命中）｜WebGL 玻璃层: ${res.glass ? '就绪' : '不可用'}｜抽帧无状态帧: ${res.renderStats.missing}`)
console.log(`抽帧 ${res.renderStats.frames} 帧（每 0.25s）: 均值 ${res.renderStats.mean}ms/帧，p95 ${res.renderStats.p95}ms，最大 ${res.renderStats.max}ms（门槛均值 ≤33ms/帧）`)
console.log(`相机跟随: 弹珠屏幕范围 x ${res.renderStats.ballScreen.x.join('..')} y ${res.renderStats.ballScreen.y.join('..')}（画布 1080×1920）；相机行程 x ${res.renderStats.camRange.x.join('..')} y ${res.renderStats.camRange.y.join('..')}`)
if (res.mem.before) {
  console.log(`JS 堆: 初始 ${res.mem.before.usedMB}MB → 物理全程后 ${res.mem.afterSim.usedMB}MB → 抽帧后 ${res.mem.afterRender.usedMB}MB${res.exp?.memAfterExport ? ` → 导出后 ${res.exp.memAfterExport.usedMB}MB（total ${res.exp.memAfterExport.totalMB}MB）` : ''}`)
} else {
  console.log('JS 堆: 浏览器未暴露 performance.memory')
}
const fails = []
if (res.nodes !== res.chars) fails.push(`丢字 ${res.chars - res.nodes}`)
if (res.hits !== res.chars) fails.push(`命中 ${res.hits}/${res.chars}`)
if (!res.glass) fails.push('WebGL 玻璃层未就绪')
if (res.renderStats.missing > 0) fails.push(`有 ${res.renderStats.missing} 帧无弹珠状态`)
if (res.renderStats.mean > 33) fails.push(`抽帧均值 ${res.renderStats.mean}ms > 33ms`)
if (res.renderStats.max > 200) fails.push(`单帧最大 ${res.renderStats.max}ms > 200ms`)
const [x0, x1] = res.renderStats.ballScreen.x
const [y0, y1] = res.renderStats.ballScreen.y
if (x0 < -20 || x1 > 1100 || y0 < -20 || y1 > 1940) fails.push(`弹珠出画：x ${x0}..${x1} y ${y0}..${y1}`)
if (res.audioDecode) {
  const d = res.audioDecode
  console.log(`真实音频解码: ${d.duration}s / ${d.sampleRate}Hz / ${d.channels}ch，${d.bytesMB}MB，耗时 ${d.decodeMs}ms｜JS 堆 ${d.memBefore?.usedMB}MB → ${d.memAfter?.usedMB}MB`)
  if (d.duration < totalMs / 1000 - 1) fails.push(`真实音频时长 ${d.duration}s < ${totalMs / 1000}s`)
}
if (res.exp) {
  const limit = 1.5 * (totalMs / 1000)
  console.log(`导出 180s: 实际 ${res.exp.elapsed}s（门槛 ≤${limit}s → ${res.exp.elapsed <= limit ? 'PASS' : 'FAIL'}）｜产物 ${res.exp.type} ${res.exp.sizeMB}MB｜进度到 ${res.exp.progress}`)
  // R6-04：180s 自适应码率（≈1.83Mbps）后单文件目标 ≤42MiB、硬上限 45MiB（≤50MiB 平台单对象上限才能走直传单文件）
  const bitrateLog = infoLogs.find((t) => t.includes('视频码率'))
  console.log(`R6-04 码率日志: ${bitrateLog || '（未捕获到 [export] 视频码率 console.info）'}｜产物 ${res.exp.sizeMB}MB（目标 ≤42MiB / 硬上限 ≤45MiB）`)
  if (!bitrateLog) fails.push('未捕获 [export] 码率 console.info')
  else if (!/1829kbps/.test(bitrateLog) && totalMs === 180000) fails.push(`180s 码率日志非 1829kbps：${bitrateLog}`)
  if (res.exp.sizeMB > 45) fails.push(`180s 成片 ${res.exp.sizeMB}MB > 45MiB 上限（直传单文件会退回分片）`)
  if (res.exp.elapsed > limit) fails.push(`导出耗时 ${res.exp.elapsed}s > ${limit}s`)
  if (res.exp.progress < 0.999) fails.push(`导出未跑满全程（进度 ${res.exp.progress}）`)
}
if (errors.length) fails.push('控制台报错: ' + errors.slice(0, 3).join(' | '))
await browser.close()
if (fails.length) {
  console.error('\n✗ P1-3 长时间轴验收失败：' + fails.join('；'))
  process.exit(1)
}
console.log('\n✓ P1-3 长时间轴验收通过')
