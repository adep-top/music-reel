// 浏览器抽帧验证（按需跑，不是硬门槛）：无头 Chrome 里用真实 ReelEngine 渲染样板 demo 若干时刻，
// 输出 PNG 到 output/verify-frames/，并打印 WebGL 背景是否加载、节点数、每帧渲染耗时、弹珠屏幕范围。
// 用法：先 bun run dev，再 bun run verify:render   （可用 TIMES=410,18300 指定抽帧时刻 ms）
import { writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DEMO_RHYTHM, DEMO_LINES, DEMO_TOTAL_MS, DEMO_BALL_SIZE, DEMO_PHYSICS } from './fixtures/demo.mjs'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { gotoReady, ROUTE } from '../review/nav.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const outDir = join(ROOT, 'output', 'verify-frames')
mkdirSync(outDir, { recursive: true })
await assertDevServer()
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
const logs = []
page.on('console', (m) => { if (m.type() !== 'debug') logs.push(`[${m.type()}] ${m.text()}`) })
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`))
await gotoReady(page, DEV_URL + '/', { route: ROUTE.home })
const times = (process.env.TIMES || '410,1250,2010,17900,18300,18700,19600,20500,21450,22800,23600,26000').split(',').map(Number)
const frames = await page.evaluate(async ({ rhythm, lines, totalMs, ballSize, physics, times }) => {
  const { ReelEngine } = await import('/web/src/render/engine.js')
  const song = { title: '慢板钢琴', durationMs: totalMs, lyrics: { lines } }
  const canvas = document.createElement('canvas')
  const config = {
    template: 'marbleFrost', palette: 'pink',
    background: { kind: 'gradient', color: '#2b2740', mist: 0.55 },
    particles: { enabled: true, kind: 'leaf', count: 18, speed: 1 },
    card: { radius: 22, alpha: 0.28, rotate: 6, layout: 'stagger', swing: 4 },
    text: { size: 44, color: '#ffffff', stroke: true, scatter: true },
    ball: { enabled: true, size: ballSize },
    physics,
    rhythm,
    overrideLines: lines,
  }
  const engine = new ReelEngine(canvas, { song, config })
  for (let k = 0; k < 60 && !engine.frostBg; k++) await new Promise((r) => setTimeout(r, 50))
  const out = []
  for (const ms of times) {
    engine.render(ms)
    out.push({ name: `run_${String(ms).padStart(5, '0')}.png`, url: canvas.toDataURL('image/png') })
  }
  const hits = engine.simulateAll(totalMs)
  out.push({ name: 'info.txt', text: `frostBg=${!!engine.frostBg} hits=${hits.length}` })
  engine.render(18300)
  const t0 = performance.now()
  for (let k = 0; k < 30; k++) engine.render(18300 + k * 16)
  out.push({ name: 'perf.txt', text: `30 frames ${((performance.now() - t0) / 30).toFixed(2)}ms/frame` })
  let minY = 1e9, maxY = -1e9, minX = 1e9, maxX = -1e9
  for (let ms = 0; ms <= totalMs; ms += 100) {
    engine.render(ms)
    const st = engine.lastMarble
    const sy = st.by - st.camY, sx = st.bx - st.camX
    minY = Math.min(minY, sy); maxY = Math.max(maxY, sy); minX = Math.min(minX, sx); maxX = Math.max(maxX, sx)
  }
  out.push({ name: 'screen.txt', text: `ball screen x ${minX.toFixed(0)}..${maxX.toFixed(0)} y ${minY.toFixed(0)}..${maxY.toFixed(0)} (H=1920)` })
  return out
}, { rhythm: DEMO_RHYTHM, lines: DEMO_LINES, totalMs: DEMO_TOTAL_MS, ballSize: DEMO_BALL_SIZE, physics: DEMO_PHYSICS, times })
for (const f of frames) {
  if (f.url) writeFileSync(join(outDir, f.name), Buffer.from(f.url.split(',')[1], 'base64'))
  else console.log(f.name, f.text)
}

// P1-5：2D 回退（禁用 WebGL）+ night 配色自动抽帧与可读性/非空帧检查
const fallback = await page.evaluate(async ({ rhythm, lines, totalMs, ballSize, physics }) => {
  const { ReelEngine } = await import('/web/src/render/engine.js')
  const config = {
    template: 'marbleFrost', palette: 'night',
    background: { kind: 'gradient', color: '#101322', mist: 0.45 },
    particles: { enabled: true, kind: 'leaf', count: 18, speed: 1 },
    card: { radius: 22, alpha: 0.28, rotate: 6, layout: 'stagger', swing: 4 },
    text: { size: 44, color: '#ffffff', stroke: true, scatter: true },
    ball: { enabled: true, size: ballSize },
    physics, rhythm, overrideLines: lines,
  }
  const canvas = document.createElement('canvas')
  const engine = new ReelEngine(canvas, { song: { title: '2D fallback', durationMs: totalMs, lyrics: { lines } }, config })
  for (let k = 0; k < 60 && !engine.frostBg; k++) await new Promise((r) => setTimeout(r, 50))
  engine._glassFailed = true
  const hits = engine.simulateAll(totalMs)
  const shots = []
  for (const [name, t] of [['2d-rest', 600], ['2d-hit', hits[2].tMs + 120], ['2d-late', hits[8].tMs + 60]]) {
    engine.render(t)
    const ctx = engine.ctx
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    let sum = 0, sum2 = 0, n = 0
    for (let i = 0; i < img.length; i += 4 * 97) {
      const l = 0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2]
      sum += l; sum2 += l * l; n++
    }
    const mean = sum / n
    const std = Math.sqrt(Math.max(0, sum2 / n - mean * mean))
    shots.push({ name: `run_${name}.png`, url: canvas.toDataURL('image/png'), mean: +mean.toFixed(1), std: +std.toFixed(1) })
  }
  // night 配色下 GL 路径同帧抽一张用于对比可读性
  const glCanvas = document.createElement('canvas')
  const glEngine = new ReelEngine(glCanvas, { song: { title: 'night GL', durationMs: totalMs, lyrics: { lines } }, config })
  for (let k = 0; k < 60 && !glEngine.frostBg; k++) await new Promise((r) => setTimeout(r, 50))
  const glHits = glEngine.simulateAll(totalMs)
  glEngine.render(glHits[2].tMs + 120)
  const glUrl = glCanvas.toDataURL('image/png')
  return { shots, glUrl, glass2d: !engine._glassFailed && !!engine._glass, hits: hits.length }
}, { rhythm: DEMO_RHYTHM, lines: DEMO_LINES, totalMs: DEMO_TOTAL_MS, ballSize: DEMO_BALL_SIZE, physics: DEMO_PHYSICS })
for (const f of fallback.shots) writeFileSync(join(outDir, f.name), Buffer.from(f.url.split(',')[1], 'base64'))
writeFileSync(join(outDir, 'run_night-gl-hit.png'), Buffer.from(fallback.glUrl.split(',')[1], 'base64'))
const fbOk = fallback.glass2d === false && fallback.shots.every((f) => f.std > 12)
console.log(`2D 回退 + night：${fbOk ? '✓' : '✗'} ${fallback.shots.map((f) => `${f.name} 均值 ${f.mean} 方差 ${f.std}`).join('；')}；night GL 抽帧 run_night-gl-hit.png`)
if (!fbOk) { console.error('2D 回退抽帧异常（空帧或仍走了 WebGL）'); await browser.close(); process.exit(1) }

console.log('抽帧输出目录:', outDir)
console.log('logs:', logs.length ? logs.slice(0, 8) : 'none')
await browser.close()