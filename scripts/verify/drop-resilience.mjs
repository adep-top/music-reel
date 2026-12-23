// P2-53 失败可恢复反证（手动 / 一次性跑，不进 verify:all）：
//   ① 前置 mock 抛错一次 → 可读提示 + 重试/换纯音乐入口，点重试后真能建台成功（hits>0）；
//   ② 引擎级：route 改写 level.js，`buildLevel` 第一行抛错 → 面板可读、归因非英文/技术码，重试后救回；
//   ③ 阻断引擎脚本 level.js（abort）→ 遮罩给可读提示（不是白屏）；
//   ④ 390×844 窄屏失败面板：不横向溢出 + 三按钮可见 + 展开诊断详情后再测不溢出（两张截图）。
// 注意：本环境多页面 localStorage 不共享（新页换访客 id，夹具作品随之 404）——①②③ 用同一页，
// ④ 新页前先把访客 id 复制过去。证据落 output/p253/。反证开关 `?__dropFailOnce=1` 生产默认零开销。
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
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

// 取线上 level.js 源码，把 buildLevel 函数体第一行改成抛错（其余原样），用于引擎级抛错反证
async function levelSourceWithThrow() {
  const res = await fetch(new URL('marble-drop/js/level.js', DEV_URL).href)
  const src = await res.text()
  const re = /export\s+async\s+function buildLevel\([^)]*\)\s*\{/
  if (!re.test(src)) throw new Error('未在 level.js 找到 buildLevel 签名，反证改写失败')
  const out = src.replace(re, (m) => `${m}\n  throw new Error('模拟关卡排布失败（引擎级反证）')`)
  return out
}

await assertDevServer()
const browser = await launchBrowser()
let VIDEO_ID = ''
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  page.on('console', (m) => console.log('[console]', m.type(), m.text()))
  page.on('pageerror', (e) => console.log('[pageerror]', e.message))
  await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  VIDEO_ID = await ensureDemoVideo(page)

  // ── ① 前置 mock 抛错一次，重试救回 ───────────────────────────────────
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

  // ── ② 引擎级：buildLevel 抛错（route 改写 level.js），重试救回 ──────────
  const throwSrc = await levelSourceWithThrow()
  await page.route('**/marble-drop/js/level.js', (r) => r.fulfill({
    status: 200, contentType: 'application/javascript; charset=utf-8', body: throwSrc,
  }))
  await page.goto(`${DEV_URL}/#/drop/${VIDEO_ID}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.stage-mask .err-title', { timeout: 60000 })
  const ov2 = await overlayInfo(page)
  ok(!!ov2.title, '② 引擎抛错有可读标题', ov2.title)
  // 归因不是英文/技术码：主文案不含英文 Error、堆栈帧、HTTP/英文路径
  ok(!/[A-Za-z]+\s*Error|^\s*at |https?:\/\/|4\d\d/.test(ov2.reason), '② 归因非英文/技术码', ov2.reason)
  ok(ov2.btns.some((b) => /重试建台/.test(b)), '② 有「重试建台」入口')
  await page.screenshot({ path: join(outDir, '1b-engine-throw-overlay.png') })

  // 撤掉改写路由，让重试走真实引擎
  await page.unroute('**/marble-drop/js/level.js')
  await page.click('.err-actions .btn.primary')
  await waitReady(page)
  const timing2 = await page.evaluate(() => window.__dropTiming || null)
  ok(timing2 && timing2.hits >= 8, '② 重试后建台成功（碰撞数 ≥8）', `hits=${timing2?.hits}`)

  // ── ③ 阻断引擎脚本 level.js（abort），遮罩可读（非白屏）─────────────────
  await page.route('**/marble-drop/js/level.js', (r) => r.abort())
  await page.goto(`${DEV_URL}/#/drop/${VIDEO_ID}?r=abort`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.stage-mask .err-title', { timeout: 70000 })
  const ov3 = await overlayInfo(page)
  ok(!!ov3.title && ov3.text.length > 0, '③ 引擎脚本被阻断有可读提示（非白屏）', ov3.title)
  await page.screenshot({ path: join(outDir, '2-level-abort-overlay.png') })
  await page.unroute('**/marble-drop/js/level.js')

  // ── ④ 390×844 窄屏失败面板：不溢出 + 三按钮 + 诊断折叠后再测 ─────────────
  const visitor = await page.evaluate((k) => localStorage.getItem(k), VISITOR_ID_KEY)
  const narrow = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await narrow.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  await narrow.evaluate(([k, v]) => localStorage.setItem(k, v), [VISITOR_ID_KEY, visitor])
  await narrow.goto(`${DEV_URL}/#/drop/${VIDEO_ID}?__dropFailOnce=1&r=narrow`, { waitUntil: 'domcontentloaded' })
  await narrow.waitForSelector('.stage-mask .err-title', { timeout: 60000 })

  const measureNarrow = () => narrow.evaluate(() => {
    const m = document.querySelector('.stage-mask')
    const btns = [...m.querySelectorAll('.err-actions button, .err-actions a')]
    const visible = btns.map((b) => {
      const r = b.getBoundingClientRect()
      return { text: b.textContent.trim(), visible: r.width > 0 && r.height > 0 && r.bottom <= window.innerHeight + 1 }
    })
    return {
      maskScrollW: m.scrollWidth, maskClientW: m.clientWidth,
      docScrollW: document.documentElement.scrollWidth, docClientW: document.documentElement.clientWidth,
      visible,
    }
  })
  const n1 = await measureNarrow()
  ok(n1.maskScrollW <= n1.maskClientW + 1, '④ 失败面板自身无横向溢出', `mask ${n1.maskScrollW}/${n1.maskClientW}`)
  ok(n1.docScrollW <= n1.docClientW + 1, '④ 页面无横向溢出', `doc ${n1.docScrollW}/${n1.docClientW}`)
  const needBtns = ['重试建台', '换成纯音乐', '回作品库']
  ok(needBtns.every((t) => n1.visible.some((b) => b.text.includes(t) && b.visible)), '④ 三个按钮均可见不裁切', n1.visible.map((b) => b.text).join(' / '))
  await narrow.screenshot({ path: join(outDir, '4-narrow-fail-collapsed.png') })

  // 展开「诊断详情」后再测一次不溢出
  await narrow.click('.err-detail summary')
  await narrow.waitForTimeout(120)
  const n2 = await measureNarrow()
  ok(n2.maskScrollW <= n2.maskClientW + 1, '④ 展开诊断后面板仍无横向溢出', `mask ${n2.maskScrollW}/${n2.maskClientW}`)
  ok(n2.docScrollW <= n2.docClientW + 1, '④ 展开诊断后页面仍无横向溢出', `doc ${n2.docScrollW}/${n2.docClientW}`)
  await narrow.screenshot({ path: join(outDir, '4-narrow-fail-expanded.png') })
  await narrow.close()

  await browser.close()
} finally {
  await browser.close()
}

const report = { at: new Date().toISOString(), videoId: VIDEO_ID, fails }
writeFileSync(join(outDir, 'resilience-report.json'), JSON.stringify(report, null, 2))
console.log(`\n${fails.length ? `✗ 失败 ${fails.length} 项：${fails.join(' / ')}` : '✓ 失败可恢复反证全部通过'}`)
process.exit(fails.length ? 1 : 0)
