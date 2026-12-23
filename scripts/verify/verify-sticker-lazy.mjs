// 贴纸按需解码回归（v3.50.1，需先 bun run dev）：
//  1) 竞态：把手写体 woff2 延迟 2500ms（慢字体现形），进 #/drop/:id，断言无 pageerror、
//     stickers.allMs 有值、ensureStickers 后贴纸组全部可见（不缺、不后补弹入）。
//  2) 一级收敛：awaitedDecodes 明显小于本关贴纸数（deferred > 0），firstFrameMs < allMs。
//  3) A/B 像素：同一 build 默认（按需两级）vs ?stickerAll=1（全解旧行为），t=8s / t=16s
//     逐像素差异 <1%（口径同 output/bench/ab-pixels.mjs：通道差 >8 计差异像素）。
//  4) 导出前全解：ensureStickers() 解析后 stage.stickers 没有任何 visible=false。
// 用法：bun run verify:stickers
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { ensureDemoVideo } from './fixture-video.mjs'
import { gotoReady, ROUTE } from '../review/nav.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const fails = []
const ok = (cond, msg, extra = '') => {
  if (cond) console.log(`✓ ${msg}${extra ? `  ${extra}` : ''}`)
  else { console.log(`✗ ${msg}${extra ? `  ${extra}` : ''}`); fails.push(msg) }
}

await assertDevServer()
const browser = await launchBrowser()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' })

// 手写体慢下载：模拟老访客冷启动里整包命中缓存、字体仍要真下的竞态窗口
await ctx.route('**/fonts/ZCOOLKuaiLe-*.woff2', async (route) => {
  await new Promise((r) => setTimeout(r, 2500))
  await route.continue()
})

const waitReady = (page) => page.waitForFunction(
  () => { const t = window.__dropTiming; return !!(t && t.buildSeq >= 1 && t.hits > 0 && t.rhythmResolvedAt) },
  null, { timeout: 180000 },
)
// 引擎就绪谓词同时要求 __host.ready 与 stickerStats 方法存在：避免舞台重建换帧后读到旧 contentWindow
// （P2-49 竞态收口：B 侧曾在 ensureStickers 后读 __host.stickerStats 拿到 undefined）。
const waitHost = (page) => page.waitForFunction(
  () => { const h = document.querySelector('iframe')?.contentWindow.__host; return !!(h && h.ready && typeof h.stickerStats === 'function') },
  null, { timeout: 180000 },
)
const ensure = (page) => page.evaluate(() => {
  const h = document.querySelector('iframe').contentWindow.__host
  if (!h || typeof h.ensureStickers !== 'function') throw new Error('host/ensureStickers 未就绪')
  return h.ensureStickers()
})
const readStats = (page) => page.evaluate(() => {
  const h = document.querySelector('iframe').contentWindow.__host
  if (!h || typeof h.stickerStats !== 'function') throw new Error('host/stickerStats 未就绪')
  return h.stickerStats()
})
const readTiming = (page) => page.evaluate(() => ({ ...(window.__dropTiming?.stickers || {}) }))

async function decodePng(page, dataUrl) {
  return page.evaluate((u) => new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
      c.getContext('2d').drawImage(img, 0, 0)
      resolve(Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data))
    }
    img.onerror = () => reject(new Error('png decode failed'))
    img.src = u
  }), dataUrl)
}
async function capture(page, t) {
  const dataUrl = await page.evaluate((tt) => new Promise((resolve, reject) => {
    const tryOnce = () => {
      const h = document.querySelector('iframe')?.contentWindow.__host
      if (!h || !h.ready) return false
      try { h.draw(tt); resolve(h.canvas.toDataURL('image/png')); return true } catch { return false }
    }
    if (tryOnce()) return
    let n = 0
    const iv = setInterval(() => { if (tryOnce()) clearInterval(iv); else if (++n > 100) { clearInterval(iv); reject(new Error('png timeout')) } }, 100)
  }), t)
  return decodePng(page, dataUrl)
}
function compare(a, b) {
  const n = a.length / 4
  let diffPx = 0, sumCh = 0
  for (let i = 0; i < a.length; i += 4) {
    const dr = Math.abs(a[i] - b[i]), dg = Math.abs(a[i + 1] - b[i + 1]), db = Math.abs(a[i + 2] - b[i + 2])
    const mx = Math.max(dr, dg, db)
    sumCh += (dr + dg + db) / 3
    if (mx > 8) diffPx++
  }
  return { pixels: n, diffPixels: diffPx, diffPct: Math.round(diffPx / n * 10000) / 100, meanChannelDiff: Math.round(sumCh / n * 100) / 100 }
}

// ---------- A：默认按需两级解码 ----------
const pageA = await ctx.newPage()
const pageErrors = []
pageA.on('pageerror', (e) => pageErrors.push(e.message))
await gotoReady(pageA, `${DEV_URL}/#/`, { route: ROUTE.home })
const VIDEO_ID = await ensureDemoVideo(pageA)
await pageA.goto(`${DEV_URL}/#/drop/${VIDEO_ID}`, { waitUntil: 'domcontentloaded' })
await waitReady(pageA)
await waitHost(pageA)
await ensure(pageA)
const timingA = await readTiming(pageA)
const statsA = await readStats(pageA)
console.log('A 侧诊断：', JSON.stringify({ timing: timingA, stats: statsA }))

// 断言 1：竞态下无 pageerror，allMs 有值，ensure 后贴纸组全部可见
ok(pageErrors.length === 0, '慢字体竞态下无 pageerror', pageErrors[0] || '')
ok(typeof timingA.allMs === 'number' && timingA.allMs > 0, '二级全解诊断 allMs 有值', `allMs=${timingA.allMs}`)
ok(statsA.hidden === 0, 'ensureStickers 后贴纸组全部可见（不缺贴）', `hidden=${statsA.hidden}/${statsA.total}`)

// 断言 2：一级收敛
ok(statsA.total > 0 && timingA.awaitedDecodes < statsA.total,
  '一级解码张数小于本关贴纸总数（二级有后台解）', `awaited=${timingA.awaitedDecodes}/${statsA.total} deferred=${timingA.deferred}`)
ok((timingA.deferred || 0) > 0, '二级后台解码张数 > 0', `deferred=${timingA.deferred}`)
ok(typeof timingA.firstFrameMs === 'number' && timingA.firstFrameMs < timingA.allMs,
  '一级先于全解完成（firstFrameMs < allMs）', `${timingA.firstFrameMs} < ${timingA.allMs}`)

// 断言 4：ensureStickers 解析后没有任何 visible=false（重读一次，避开快照时机）
await ensure(pageA)
const hiddenNow = await pageA.evaluate(() => {
  const h = document.querySelector('iframe').contentWindow.__host
  if (!h || typeof h.stickerStats !== 'function') throw new Error('host/stickerStats 未就绪')
  return h.stickerStats().hidden
})
ok(hiddenNow === 0, '导出前全解：无残留 visible=false 贴纸组', `hidden=${hiddenNow}`)

const A = { 8: await capture(pageA, 8), 16: await capture(pageA, 16) }

// ---------- B：?stickerAll=1 全解旧行为（A/B 像素对照） ----------
const pageB = await ctx.newPage()
const errorsB = []
pageB.on('pageerror', (e) => errorsB.push(e.message))
await pageB.goto(`${DEV_URL}/#/drop/${VIDEO_ID}?stickerAll=1`, { waitUntil: 'domcontentloaded' })
await waitReady(pageB)
await waitHost(pageB)
await ensure(pageB)
const timingB = await readTiming(pageB)
const statsB = await readStats(pageB)
console.log('B 侧诊断：', JSON.stringify({ timing: timingB, stats: statsB }))
ok(errorsB.length === 0, 'B 侧慢字体竞态下无 pageerror', errorsB[0] || '')
const B = { 8: await capture(pageB, 8), 16: await capture(pageB, 16) }

// 断言 3：A/B 逐像素差异 <1%
for (const t of [8, 16]) {
  const r = compare(A[t], B[t])
  ok(r.diffPct < 1, `A/B t=${t}s 逐像素差异 <1%`, `diff=${r.diffPct}% · 通道差 ${r.meanChannelDiff} · ${r.pixels}px`)
}

await browser.close()
console.log(`\n${fails.length ? `✗ 失败 ${fails.length} 项：${fails.join(' / ')}` : '✓ 贴纸按需解码回归全部通过'}`)
process.exit(fails.length ? 1 : 0)
