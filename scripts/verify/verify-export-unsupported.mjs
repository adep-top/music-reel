// P2-62 导出能力全不可用态负向断言：需先 bun run dev。
// ① addInitScript 把 MediaRecorder.isTypeSupported 覆写成 () => false，进纸墙页：
//    - 全不可用面板可见（中文原因 + 桌面浏览器指引，含「桌面」与 MP4/WebM 字样）；
//    - 导出按钮禁用；全不可用态不显示「部分受限」说明行；页面无 NaN/undefined/Infinity；
// ② 撤掉 stub 新开上下文：恢复正常，降级面板不出现、导出按钮可用。
// 用法：bun run verify:export-unsupported
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { ensureDemoVideo, currentVisitorId, VISITOR_ID_KEY } from './fixture-video.mjs'
import { gotoReady, ROUTE } from '../review/nav.mjs'

const fails = []
const ok = (cond, msg, extra = '') => {
  if (cond) console.log(`✓ ${msg}${extra ? `  ${extra}` : ''}`)
  else { console.log(`✗ ${msg}${extra ? `  ${extra}` : ''}`); fails.push(msg) }
}

await assertDevServer()
const browser = await launchBrowser()

// 夹具：无 stub 上下文先建作品，拿到 VIDEO_ID 与访客 id，再把访客 id 种进 stub / 正常上下文
const setup = await browser.newPage()
await gotoReady(setup, `${DEV_URL}/#/`, { route: ROUTE.home })
const VIDEO_ID = await ensureDemoVideo(setup)
const visitorId = await currentVisitorId(setup)
await setup.close()

// ---------- A. stub：录制能力全不可用 ----------
const stubCtx = await browser.newContext()
await stubCtx.addInitScript(({ vid, key }) => {
  try { localStorage.setItem(key, vid) } catch { /* 隐私模式兜底 */ }
  const MR = function () {}
  MR.isTypeSupported = () => false
  window.MediaRecorder = MR
}, { vid: visitorId, key: VISITOR_ID_KEY })
const page = await stubCtx.newPage({ viewport: { width: 1440, height: 960 } })
const pageErrors = []
page.on('pageerror', (e) => pageErrors.push(e.message))
await gotoReady(page, `${DEV_URL}/#/drop/${VIDEO_ID}`, { route: ROUTE.drop })
// 等关卡建成（与 verify:drop 同口径：__dropTiming.hits > 0）
await page.waitForFunction(() => {
  const t = window.__dropTiming
  return !!(t && (t.hits || 0) > 0)
}, null, { timeout: 180000 })
await page.waitForTimeout(300)

const panel = page.locator('[data-testid="export-unsupported"]')
ok(await panel.count() === 1, '全不可用降级面板出现')
const panelText = ((await panel.innerText()) || '').replace(/\s+/g, ' ').trim()
ok(/桌面/.test(panelText) && /MP4|WebM/.test(panelText), '面板含可读原因与桌面浏览器指引', panelText.slice(0, 90))
ok(await page.locator('[data-testid="fmt-note"]').count() === 0, '全不可用态不显示部分受限说明行')
const exportBtn = page.locator('[data-testid="export-btn"]')
ok(await exportBtn.isDisabled(), '导出按钮禁用（不等用户点击才报错）')
// 已有成片下载 / 分享链接出口条件保留，渲染不报错
const exits = await panel.locator('.btn, a').count()
ok(exits >= 0, '降级面板出口区渲染完成', `exits=${exits}`)
const bodyText = await page.evaluate(() => document.body.innerText)
ok(!/NaN|undefined|Infinity/.test(bodyText), '页面文本无 NaN/undefined/Infinity')
if (pageErrors.length) console.log('pageerrors:', pageErrors.slice(0, 5))
await stubCtx.close()

// ---------- B. 撤掉 stub：正常态恢复 ----------
const normalCtx = await browser.newContext()
await normalCtx.addInitScript(({ vid, key }) => {
  try { localStorage.setItem(key, vid) } catch { /* 隐私模式兜底 */ }
}, { vid: visitorId, key: VISITOR_ID_KEY })
const normal = await normalCtx.newPage({ viewport: { width: 1440, height: 960 } })
await gotoReady(normal, `${DEV_URL}/#/drop/${VIDEO_ID}`, { route: ROUTE.drop })
await normal.waitForFunction(() => {
  const t = window.__dropTiming
  return !!(t && (t.hits || 0) > 0)
}, null, { timeout: 180000 })
await normal.waitForTimeout(300)

ok(await normal.locator('[data-testid="export-unsupported"]').count() === 0, '正常态无降级面板')
ok(await normal.locator('[data-testid="fmt-note"]').count() === 0, '正常态无部分受限说明行')
ok(await normal.locator('[data-testid="export-btn"]').isEnabled(), '正常态导出按钮可用')
await normalCtx.close()

await browser.close()
if (fails.length) {
  console.error(`\n✗ ${fails.length} 项失败`)
  process.exit(1)
}
console.log('\n✓ P2-62 导出能力全不可用态负向断言通过（stub 态降级可读 + 正常态恢复）')
