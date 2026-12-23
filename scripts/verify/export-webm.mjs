// 浏览器全流程导出验证（按需跑）：打开 #/editor-legacy/id_demo_frost → 等节拍表写入 → 点导出 → 保存 output/marbleFrost-sample.webm。
// 同时给出 P0 性能门槛判断：导出耗时 ≤ 1.5 × 曲长（30s → ≤45s）。
// 用法：先 bun run dev（且本地库里有 id_demo_frost），再 bun run verify:export
import { writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { ensureDemoVideo, currentVisitorId } from './fixture-video.mjs'
import { gotoReady, ROUTE } from '../review/nav.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const outDir = join(ROOT, 'output')
const framesDir = join(outDir, 'verify-frames')
mkdirSync(framesDir, { recursive: true })
const DURATION_S = 30
await assertDevServer()
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } })
const errors = []
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`) })
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`))
await gotoReady(page, `${DEV_URL}/#/`, { route: ROUTE.home })
const VIDEO_ID = process.env.VIDEO_ID || await ensureDemoVideo(page)
await gotoReady(page, `${DEV_URL}/#/editor-legacy/${VIDEO_ID}`, { route: ROUTE.legacy })
await page.waitForSelector('canvas', { timeout: 15000 })
// 等编辑器自动分析节奏并保存（config.rhythm 写回，带 sourceUrl）
let rhythmInfo = null
for (let k = 0; k < 80; k++) {
  await page.waitForTimeout(250)
  const visitorId = await currentVisitorId(page)
  rhythmInfo = await page.evaluate(async ({ id, visitorId }) => {
    const r = await fetch('/api/videos?id=' + encodeURIComponent(id), { headers: { 'x-visitor-id': visitorId } }).then((x) => x.json())
    const v = r.video || r
    const c = v?.config || {}
    return c.rhythm?.beats?.length ? { beats: c.rhythm.beats.length, fast: (c.rhythm.fast || []).reduce((a, b) => a + b, 0), sourceUrl: !!c.rhythm.sourceUrl } : null
  }, { id: VIDEO_ID, visitorId })
  if (rhythmInfo?.sourceUrl) break
}
console.log('rhythm persisted:', JSON.stringify(rhythmInfo))
if (!rhythmInfo) {
  console.error('✗ 节拍表未写入，可能页面报错：', errors.slice(0, 8))
  await browser.close()
  process.exit(1)
}
await page.waitForTimeout(1500)
await page.screenshot({ path: join(framesDir, 'frost-editor-ui.png') })
const t0 = Date.now()
await page.click('button:has-text("导出视频")')
await page.waitForSelector('a[download="reel.webm"]', { state: 'visible', timeout: 180000 })
const seconds = +((Date.now() - t0) / 1000).toFixed(1)
const limit = 1.5 * DURATION_S
console.log(`export finished in ${seconds}s（门槛 ≤${limit}s → ${seconds <= limit ? 'PASS' : 'FAIL'}）`)
const b64 = await page.evaluate(async () => {
  const a = document.querySelector('a[download="reel.webm"]')
  const blob = await (await fetch(a.href)).blob()
  const buf = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  const CH = 0x8000
  for (let i = 0; i < buf.length; i += CH) s += String.fromCharCode.apply(null, buf.subarray(i, i + CH))
  return { type: blob.type, size: blob.size, b64: btoa(s) }
})
writeFileSync(join(outDir, 'marbleFrost-sample.webm'), Buffer.from(b64.b64, 'base64'))
console.log('saved webm', b64.type, b64.size, 'bytes')
console.log('errors:', errors.length ? errors.slice(0, 8) : 'none')
await browser.close()
if (seconds > limit) process.exit(1)