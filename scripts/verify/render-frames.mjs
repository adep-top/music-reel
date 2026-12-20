// 浏览器抽帧验证（按需跑，不是硬门槛）：无头 Chrome 里用真实 ReelEngine 渲染样板 demo 若干时刻，
// 输出 PNG 到 output/verify-frames/，并打印 WebGL 背景是否加载、节点数、每帧渲染耗时、弹珠屏幕范围。
// 用法：先 bun run dev，再 bun run verify:render   （可用 TIMES=410,18300 指定抽帧时刻 ms）
import { writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DEMO_RHYTHM, DEMO_LINES, DEMO_TOTAL_MS, DEMO_BALL_SIZE, DEMO_PHYSICS } from './fixtures/demo.mjs'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const outDir = join(ROOT, 'output', 'verify-frames')
mkdirSync(outDir, { recursive: true })
await assertDevServer()
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
const logs = []
page.on('console', (m) => { if (m.type() !== 'debug') logs.push(`[${m.type()}] ${m.text()}`) })
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`))
await page.goto(DEV_URL + '/', { waitUntil: 'networkidle' })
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
console.log('抽帧输出目录:', outDir)
console.log('logs:', logs.length ? logs.slice(0, 8) : 'none')
await browser.close()