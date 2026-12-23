// P2-53 失败可恢复反证（手动 / 一次性跑，不进 verify:all）：
//   ① 模拟建台抛错一次 → 可读提示 + 重试建台入口 + 换纯音乐入口，点重试后真能建台成功（hits>0）；
//   ② 阻断引擎脚本 level.js → 遮罩给可读提示（不是白屏）；
//   ③ 390×844 窄屏：无横向溢出 + 截图。
// 注意：本环境多页面 localStorage 不共享（新页换访客 id，夹具作品随之 404）——①② 用同一页，
// ③ 新页前先把访客 id 复制过去。证据落 output/p253/。反证开关 `?__dropFailOnce=1` 生产默认零开销。
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { ensureDemoVideo, VISITOR_ID_KEY } from './fixture-video.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const outDir = join(ROOT, 'output/p253')
mkdirSync(outDir, { recursive: true })
const fails = []
const ok = (cond, msg, extra = '') => {
  if (cond) console.log(`✓ ${msg}${extra ? `  ${extra}` : ''}`)
  else { console.log(`✗ ${msg}${extra ? `  ${extra}` : ''}`); fails.push(msg) }
}

async function overlayInfo(page) {
  return page.evaluate(() => {
    const m = document.querySelector('.stage-mask')
    if (!m) return { present: false, title: '', reason: '', btns: [], text: '' }
    const btns = [...m.querySelectorAll('.err-actions button, .err-actions a')].map((b) => b.textContent.trim())
    return {
      present: true,
      title: m.querySelector('.err-title')?.textContent || '',
      reason: m.querySelector('.err')?.textContent || '',
      btns, text: m.textContent.trim(),
    }
  })
}

const waitReady = (page) => page.waitForFunction(() => {
  const b = document.querySelector('.drop-actions button.btn.primary')
  return !!b && !b.disabled
}, null, { timeout: 180000 })

await assertDevServer()
const browser = await launchBrowser()
let VIDEO_ID = ''
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  page.on('console', (m) => console.log('[console]', m.type(), m.text()))
  page.on('pageerror', (e) => console.log('[pageerror]', e.message))
  await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  VIDEO_ID = await ensureDemoVideo(page)

  // ── ① 模拟建台失败一次，重试救回 ───────────────────────────────────
  await page.goto(`${DEV_URL}/#/drop/${VIDEO_ID}?__dropFailOnce=1`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.stage-mask .err-title', { timeout: 60000 })
  const ov1 = await overlayInfo(page)
  ok(!!ov1.title, '① 失败有可读标题', ov1.title)
  ok(ov1.btns.some((b) => /重试建台/.test(b)), '① 有「重试建台」入口')
  ok(ov1.btns.some((b) => /纯音乐/.test(b)), '① 有「换成纯音乐」入口')
  await page.screenshot({ path: join(outDir, '1-mock-fail-overlay.png') })

  await page.click('.err-actions .btn.primary')
  await waitReady(page)
  const timing = await page.evaluate(() => window.__dropTiming || null)
  ok(timing && timing.hits >= 8, '① 重试后建台成功（碰撞数 ≥8）', `hits=${timing?.hits}`)
  await page.screenshot({ path: join(outDir, '1-retry-ok.png') })

  // ── ② 阻断引擎脚本 level.js，遮罩可读（非白屏）─────────────────────
  await page.route('**/marble-drop/js/level.js', (r) => r.abort())
  await page.goto(`${DEV_URL}/#/drop/${VIDEO_ID}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.stage-mask .err-title', { timeout: 70000 })
  const ov2 = await overlayInfo(page)
  ok(!!ov2.title && ov2.text.length > 0, '② 引擎脚本被阻断有可读提示（非白屏）', ov2.title)
  await page.screenshot({ path: join(outDir, '2-level-abort-overlay.png') })

  // ── ③ 390×844 窄屏不溢出（独立新页，先复制访客 id）─────────────────
  const visitor = await page.evaluate((k) => localStorage.getItem(k), VISITOR_ID_KEY)
  const narrow = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await narrow.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  await narrow.evaluate(([k, v]) => localStorage.setItem(k, v), [VISITOR_ID_KEY, visitor])
  await narrow.goto(`${DEV_URL}/#/drop/${VIDEO_ID}`, { waitUntil: 'domcontentloaded' })
  await waitReady(narrow)
  const overflow = await narrow.evaluate(() => {
    const box = document.querySelector('.stage-box')
    return {
      boxScrollW: box.scrollWidth, boxClientW: box.clientWidth,
      docScrollW: document.documentElement.scrollWidth, docClientW: document.documentElement.clientWidth,
    }
  })
  ok(overflow.docScrollW <= overflow.docClientW + 1, '③ 390 窄屏无横向溢出', JSON.stringify(overflow))
  await narrow.screenshot({ path: join(outDir, '3-narrow-viewport.png') })
  await narrow.close()

  await browser.close()
} finally {
  await browser.close()
}

const report = { at: new Date().toISOString(), videoId: VIDEO_ID, fails }
writeFileSync(join(outDir, 'resilience-report.json'), JSON.stringify(report, null, 2))
console.log(`\n${fails.length ? `✗ 失败 ${fails.length} 项：${fails.join(' / ')}` : '✓ 失败可恢复反证全部通过'}`)
process.exit(fails.length ? 1 : 0)
