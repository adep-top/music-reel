// P2-10 评审截图采集：移动端 390×844 / 360×800（首屏 / 滚动中 / 滚到底 / 遮罩同屏）+ 桌面 1440×900 对照。
// 实测矩形与遮挡结论落 docs/reviews/round-12/measurements.json；截图落 docs/reviews/round-12/。
// 用法：bun scripts/review/round-12-capture.mjs [--base=http://127.0.0.1:5173] [--tag=local]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DEV_URL, launchBrowser, assertDevServer } from '../verify/browser.mjs'
import { ensureDemoVideo } from '../verify/fixture-video.mjs'

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => { const m = a.match(/^--([^=]+)(?:=(.*))?$/); return m ? [m[1], m[2] ?? '1'] : [a, '1'] }),
)
const BASE = args.base || DEV_URL
const TAG = args.tag || 'local'
const OUT = resolve(args.out || 'docs/reviews/round-12')
mkdirSync(OUT, { recursive: true })

const browser = await launchBrowser()
const report = { base: BASE, tag: TAG, viewports: [] }

const sample = () => {
  const bar = document.querySelector('[data-testid=sticky-export]')
  const btn = document.querySelector('.export-btn')
  const rect = (el) => {
    if (!el) return null
    const b = el.getBoundingClientRect()
    return { x: Math.round(b.x), y: Math.round(b.y), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }
  }
  const cs = (el) => (el ? getComputedStyle(el) : null)
  const main = document.querySelector('.drop-main')
  let lastBottom = 0, lastTag = null
  if (main) for (const el of main.querySelectorAll('*')) {
    const r = el.getBoundingClientRect(); const s = getComputedStyle(el)
    if (r.height > 4 && s.display !== 'none' && el.children.length === 0 && r.bottom > lastBottom) { lastBottom = r.bottom; lastTag = `${el.tagName}.${el.className || ''}` }
  }
  return {
    innerWidth: window.innerWidth, innerHeight: window.innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    scrollY: Math.round(window.scrollY),
    bar: rect(bar), barPos: cs(bar)?.position, barZ: cs(bar)?.zIndex, barPadBottom: cs(bar)?.paddingBottom,
    btn: rect(btn), btnDisabled: btn ? btn.disabled : null,
    lastBottom: Math.round(lastBottom), lastTag,
    lastContentClear: bar ? Math.round(lastBottom) <= Math.round(bar.getBoundingClientRect().top) + 2 : null,
  }
}

const sampleMask = () => {
  const bar = document.querySelector('[data-testid=sticky-export]')
  const cancel = document.querySelector('[data-testid=cancel-export-overlay]')
  const rect = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height) } }
  return { bar: rect(bar), cancel: rect(cancel), cancelExists: !!cancel, clear: bar && cancel ? Math.round(cancel.getBoundingClientRect().bottom) <= Math.round(bar.getBoundingClientRect().top) + 2 : null }
}

async function openDrop(p, videoId) {
  await p.goto(`${BASE}/#/drop/${videoId}`, { waitUntil: 'domcontentloaded' })
  await p.waitForFunction(() => { const b = document.querySelector('.export-btn'); return !!b && !b.disabled && !document.querySelector('.stage-mask') }, null, { timeout: 120000 })
  await p.waitForTimeout(200)
}

async function captureViewport(w, h, tag) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, locale: 'zh-CN' })
  const p = await ctx.newPage()
  await p.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' })
  const videoId = await ensureDemoVideo(p)
  await openDrop(p, videoId)

  const first = await p.evaluate(sample)
  await p.screenshot({ path: join(OUT, `${TAG}-mobile-${tag}-first.png`) })

  // 滚动到中段
  await p.evaluate(() => window.scrollTo(0, Math.max(0, (document.documentElement.scrollHeight - window.innerHeight) / 2)))
  await p.waitForTimeout(200)
  const middle = await p.evaluate(sample)
  await p.screenshot({ path: join(OUT, `${TAG}-mobile-${tag}-scroll.png`) })

  // 滚到底
  await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await p.waitForTimeout(250)
  const bottom = await p.evaluate(sample)
  await p.screenshot({ path: join(OUT, `${TAG}-mobile-${tag}-bottom.png`) })

  // 回顶部 → 遮罩同屏
  await p.evaluate(() => window.scrollTo(0, 0))
  await p.waitForTimeout(150)
  await p.click('.export-btn')
  await p.waitForSelector('[data-testid=export-mask]', { timeout: 15000 })
  await p.waitForTimeout(200)
  const mask = await p.evaluate(sampleMask)
  await p.screenshot({ path: join(OUT, `${TAG}-mobile-${tag}-mask.png`) })
  const cancelBtn = await p.$('[data-testid=cancel-export-overlay]')
  if (cancelBtn) await cancelBtn.click().catch(() => undefined)
  await p.waitForSelector('[data-testid=export-mask]', { state: 'hidden', timeout: 10000 }).catch(() => undefined)

  report.viewports.push({ viewport: `${w}×${h}`, videoId, first, middle, bottom, mask })
  await ctx.close()
}

await assertDevServer()
await captureViewport(390, 844, '390')
await captureViewport(360, 800, '360')

// 桌面对照
const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const dp = await desk.newPage()
await dp.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' })
const deskVideoId = await ensureDemoVideo(dp)
await openDrop(dp, deskVideoId)
const desktop = await dp.evaluate(sample)
await dp.screenshot({ path: join(OUT, `${TAG}-desktop-1440.png`) })
report.viewports.push({ viewport: '1440×900', videoId: deskVideoId, desktop })
await desk.close()

await browser.close()
writeFileSync(join(OUT, 'measurements.json'), JSON.stringify(report, null, 2))
console.log('截图与实测已落盘：', OUT)
console.log(JSON.stringify(report.viewports, null, 2))
