// 评审用截图采集：按真实用户路径走一遍首页 / 音乐台 / 编排台 / 作品库，
// 输出桌面（1440×900）与移动端（390×844）截图、console 错误、横向溢出与关键文本检查。
// 用法：bun scripts/review/capture.mjs --out=docs/reviews/round-1/shots [--base=http://127.0.0.1:5173] [--tag=local]
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { findChrome } from '../verify/browser.mjs'
import { gotoReady, reloadReady, ROUTE } from './nav.mjs'
import { cleanupVisitors } from './cleanup.mjs'

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/)
    return m ? [m[1], m[2] ?? '1'] : [a, '1']
  })
)
const BASE = args.base || 'http://127.0.0.1:5173'

// v3.28：默认生成效果已改为 3D 纸墙（#/drop/:id）。本脚本断言/截图的是旧版编排台，
// 落到 drop 后先按默认路径截纸墙（v3.37），再显式转到 /editor-legacy/:id 截旧编排台的检查器/标签页（历史结构与回归口径不变）。
async function bridgeLegacy(p) {
  const m = /#\/drop\/([^/?#]+)/.exec(p.url())
  if (!m) return
  // H21：走统一导航门槛（先等 hash 命中 legacy，再等 Editor 专属标记），不再裸 goto 绕过路由就绪判据
  await gotoReady(p, BASE + '/#/editor-legacy/' + m[1], { route: ROUTE.legacy })
}
const OUT = resolve(args.out || 'output/review-shots')
const TAG = args.tag || 'local'
// 巡检/清理：--cleanup 或 --visitor-prefix=<prefix> 时注入唯一访客 id 并在结束时经 API 删除其作品/歌曲
const CLEANUP = !!args.cleanup
const VISITOR_PREFIX = args['visitor-prefix'] || (CLEANUP ? `mr-cap-${Date.now().toString(36)}` : '')
const trackedVisitors = new Set()
let ctxSeq = 0
mkdirSync(OUT, { recursive: true })

const report = { base: BASE, tag: TAG, shots: [], checks: [], errors: [], overflow: [], transient: [] }
// R4-07：设备/网络切换引起的瞬态网络错误（ERR_NETWORK_CHANGED / ERR_NETWORK_IO_SUSPENDED）单独记为 transient，不算应用错误
const TRANSIENT_NET = /ERR_NETWORK_CHANGED|ERR_NETWORK_IO_SUSPENDED|ERR_INTERNET_DISCONNECTED/i
const shot = async (page, name, opts = {}) => {
  const file = join(OUT, `${TAG}-${name}.png`)
  await page.screenshot({ path: file, ...opts })
  report.shots.push({ name, file })
}
const recordErrors = (page, scope) => {
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    const t = m.text()
    if (TRANSIENT_NET.test(t)) { report.transient.push(`[${scope}][console] ${t}`); return }
    report.errors.push(`[${scope}][console] ${t}`)
  })
  page.on('pageerror', (e) => report.errors.push(`[${scope}][pageerror] ${e.message}`))
  // R3-08：把所有 HTTP ≥400 的响应 URL 记为错误（不再只依赖 console 文案），便于定位 404/500
  page.on('response', (r) => {
    if (r.status() >= 400) report.errors.push(`[${scope}][http ${r.status()}] ${r.url()}`)
  })
  page.on('requestfailed', (r) => {
    const u = r.url()
    // 音频元素切歌 / 暂停 / 卸载时浏览器会主动中止未完成的媒体请求（net::ERR_ABORTED），属正常现象，不计入错误
    const errText = r.failure()?.errorText || ''
    if (errText === 'net::ERR_ABORTED' && (r.resourceType() === 'media' || /\/assets\/audio\//.test(u))) return
    if (TRANSIENT_NET.test(errText)) { report.transient.push(`[${scope}][reqfail-transient] ${u} ${errText}`); return }
    report.errors.push(`[${scope}][reqfail] ${u} ${errText}`)
  })
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const checkOverflow = async (page, label) => {
  const r = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
    offenders: [...document.querySelectorAll('body *')]
      .filter((el) => {
        const b = el.getBoundingClientRect()
        return b.width > 0 && (b.right > window.innerWidth + 1 || b.left < -1) && getComputedStyle(el).position !== 'fixed'
      })
      .slice(0, 6)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className || '').split(' ')[0]}:${Math.round(el.getBoundingClientRect().left)}..${Math.round(el.getBoundingClientRect().right)}`),
  }))
  if (r.sw > r.iw + 1) report.overflow.push({ label, ...r })
  return r
}

const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', '--use-gl=angle', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
})

async function newContext(opts = {}) {
  const c = await browser.newContext(opts)
  if (VISITOR_PREFIX) {
    const vid = `${VISITOR_PREFIX}-${++ctxSeq}`
    trackedVisitors.add(vid)
    await c.addInitScript((v) => {
      try { if (!localStorage.getItem('music-reel-visitor-id')) localStorage.setItem('music-reel-visitor-id', v) } catch { /* ignore */ }
    }, vid)
  }
  return c
}

async function runDesktop() {
  const ctx = await newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'zh-CN' })
  const page = await ctx.newPage()
  recordErrors(page, 'desktop')

  // 1. 首页
  await gotoReady(page, BASE + '/#/', { route: ROUTE.home })
  await page.evaluate(() => localStorage.clear())
  await reloadReady(page, { route: ROUTE.home })
  await sleep(900)
  await page.mouse.move(1000, 420)
  await shot(page, 'd-home')
  await checkOverflow(page, 'd-home')

  // 2. 音乐台 · AI 模式
  await gotoReady(page, BASE + '/#/composer', { route: ROUTE.composer })
  await sleep(700)
  await shot(page, 'd-composer-ai')
  await checkOverflow(page, 'd-composer-ai')

  // 2b. AI 配置弹窗
  await page.locator('.topbar .ai-cfg-btn').click()
  await sleep(500)
  await shot(page, 'd-ai-dialog')
  const helpBtn = page.locator('.ai-cfg-dialog [aria-label*="帮助"], .ai-cfg-dialog .help-btn, .ai-cfg-dialog button:has-text("?")').first()
  if (await helpBtn.count()) {
    await helpBtn.hover()
    await sleep(350)
    await shot(page, 'd-ai-dialog-help')
  }
  await page.keyboard.press('Escape')
  await sleep(350)

  // 3. 音乐台 · 上传模式
  await page.locator('.seg button:has-text("上传音乐")').click()
  await sleep(500)
  await shot(page, 'd-composer-upload')
  await checkOverflow(page, 'd-composer-upload')

  // 4. 作品库
  await gotoReady(page, BASE + '/#/gallery', { route: ROUTE.gallery })
  await sleep(700)
  await shot(page, 'd-gallery')
  await checkOverflow(page, 'd-gallery')

  // 5. 首页 → 一键体验示例作品 → 编排台
  await gotoReady(page, BASE + '/#/', { route: ROUTE.home })
  await sleep(500)
  await page.locator('button:has-text("一键体验示例作品")').click()
  await page.waitForURL(/#\/(?:editor|drop)\//, { timeout: 30000 })
  // v3.37：默认落点是 3D 纸墙，先按默认路径截「真实首屏形态」，再桥接旧编排台截检查器/标签页（历史结构与回归口径不变）
  if (/#\/drop\//.test(page.url())) {
    await page.waitForFunction(() => {
      const t = window.__dropTiming
      return !!t && t.hits > 0 && t.rhythmResolvedAt && !document.querySelector('.stage-mask')
    }, null, { timeout: 180000 }).catch(() => {})
    await sleep(1200)
    await page.mouse.move(5, 5)
    await shot(page, 'd-drop-play')
    await checkOverflow(page, 'd-drop')
    const dropInfo = await page.evaluate(() => {
      const t = window.__dropTiming || {}
      const chip = document.querySelector('[data-rhythm-source]')
      return { hits: t.hits, sections: t.sections, beats: t.beats, buildMs: t.buildMs, seed: t.seed, rhythmSource: t.rhythmSource, chip: (chip?.textContent || '').trim() }
    })
    report.checks.push({ label: 'drop wall 关卡/节拍/分段', ok: dropInfo.hits > 0 && dropInfo.sections >= 1 && dropInfo.beats > 0, snippet: dropInfo })
  }
  await bridgeLegacy(page)
  await sleep(5500)
  await shot(page, 'd-editor-play')
  await checkOverflow(page, 'd-editor')
  const editorText = await page.locator('.page-root').innerText()
  report.checks.push({ label: 'editor 36/36', ok: /36\s*\/\s*36/.test(editorText), snippet: (editorText.match(/\d+\s*\/\s*\d+/g) || []).slice(0, 5) })

  // 5b. 各检查器标签
  const tabs = page.locator('.insp-tab')
  const tabCount = await tabs.count()
  for (let i = 0; i < tabCount; i++) {
    await tabs.nth(i).click()
    await sleep(450)
    await shot(page, `d-editor-tab-${i + 1}`)
  }
  // 5c. 回到风格页，停留到中段播放再截一张
  await tabs.first().click()
  await sleep(4000)
  await shot(page, 'd-editor-later')
  // 5d. 悬停导出格式下拉
  const fmt = page.locator('.fmt-select')
  const fmtOptions = await fmt.locator('option').allInnerTexts().catch(() => [])
  report.checks.push({ label: 'export formats', ok: fmtOptions.length > 0, snippet: fmtOptions })
  // 5e. 回到作品库（应出现示例作品）
  await page.locator('.studio-bar a[title="返回作品库"]').click()
  await sleep(1200)
  await shot(page, 'd-gallery-after-demo')
  await ctx.close()
}

async function runMobile() {
  const ctx = await newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
  })
  const page = await ctx.newPage()
  recordErrors(page, 'mobile')
  await gotoReady(page, BASE + '/#/', { route: ROUTE.home })
  await sleep(800)
  await shot(page, 'm-home')
  await shot(page, 'm-home-full', { fullPage: true })
  await checkOverflow(page, 'm-home')

  await gotoReady(page, BASE + '/#/composer', { route: ROUTE.composer })
  await sleep(700)
  await shot(page, 'm-composer-ai')
  await shot(page, 'm-composer-ai-full', { fullPage: true })
  await checkOverflow(page, 'm-composer-ai')
  // 移动端 AI 弹窗 + 帮助
  await page.locator('.topbar .ai-cfg-btn').click()
  await sleep(500)
  await shot(page, 'm-ai-dialog')
  await checkOverflow(page, 'm-ai-dialog')
  const mHelp = page.locator('.ai-cfg-dialog [aria-label*="帮助"], .ai-cfg-dialog .help-btn').first()
  if (await mHelp.count()) {
    await mHelp.click()
    await sleep(350)
    await shot(page, 'm-ai-dialog-help')
  }
  await page.keyboard.press('Escape')
  await sleep(300)

  await gotoReady(page, BASE + '/#/gallery', { route: ROUTE.gallery })
  await sleep(600)
  await shot(page, 'm-gallery')

  await gotoReady(page, BASE + '/#/', { route: ROUTE.home })
  await sleep(400)
  await page.locator('button:has-text("一键体验示例作品")').tap()
  await page.waitForURL(/#\/(?:editor|drop)\//, { timeout: 30000 })
  await bridgeLegacy(page)
  await sleep(5000)
  await shot(page, 'm-editor')
  await shot(page, 'm-editor-full', { fullPage: true })
  await checkOverflow(page, 'm-editor')
  await ctx.close()
}

try {
  await runDesktop()
} catch (e) {
  report.errors.push('[desktop][fatal] ' + (e.stack || e.message))
}
try {
  await runMobile()
} catch (e) {
  report.errors.push('[mobile][fatal] ' + (e.stack || e.message))
}
await browser.close()
if (CLEANUP) {
  const cleanup = await cleanupVisitors(BASE, [...trackedVisitors])
  report.cleanup = { visitors: cleanup.visitors, videosDeleted: cleanup.videosDeleted, songsDeleted: cleanup.songsDeleted, failed: cleanup.failed }
  for (const f of cleanup.failed) report.errors.push('[cleanup] ' + f)
  console.log('CLEANUP', JSON.stringify(report.cleanup))
}
writeFileSync(join(OUT, `${TAG}-report.json`), JSON.stringify(report, null, 2))
console.log(JSON.stringify({ shots: report.shots.length, checks: report.checks, overflow: report.overflow, errors: report.errors, transient: report.transient, ...(report.cleanup ? { cleanup: report.cleanup } : {}) }, null, 2))
process.exit(report.errors.length === 0 && report.overflow.length === 0 ? 0 : 1)