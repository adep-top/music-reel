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
// 注入「作品行已有成片」：本会话没有 blob，只有服务端 result_url —— 降级态的下载出口必须指向它
const FAKE_RESULT = 'https://file.example.invalid/api/v1/projects/p/files/videos%2Fp262-fixture.mp4'
await page.route('**/api/videos?id=*', async (route) => {
  const resp = await route.fetch()
  let json
  try { json = await resp.json() } catch { return route.fulfill({ response: resp }) }
  const v = json?.video || json
  if (v && typeof v === 'object') { v.resultUrl = FAKE_RESULT; v.resultMime = 'video/mp4' }
  await route.fulfill({ response: resp, json })
})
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
// 出口区：历史成片（视频行已有 result_url，但本会话没有 blob）必须给真下载 + 分享 + 作品库入口
// 严格断言而不是「渲染没报错」：href 必须等于注入的 result_url，证明绑定的是作品行而非本会话 blob
const dl = panel.locator('[data-testid="fmt-download"]')
ok(await dl.count() === 1, '历史成片给「下载已有成片」出口（不依赖本会话 blob）')
ok((await dl.getAttribute('href')) === FAKE_RESULT, '下载出口 href 取作品行 result_url', await dl.getAttribute('href'))
ok(await panel.locator('[data-testid="fmt-share"]').count() === 1, '历史成片给「复制分享链接」出口')
ok(await panel.locator('[data-testid="fmt-gallery"]').count() === 1, '给「去作品库查看」出口', await panel.locator('[data-testid="fmt-gallery"]').getAttribute('href'))
const bodyText = await page.evaluate(() => document.body.innerText)
ok(!/NaN|undefined|Infinity/.test(bodyText), '页面文本无 NaN/undefined/Infinity')
ok(pageErrors.length === 0, 'stub 态页面无未捕获异常', pageErrors.slice(0, 3).join(' | '))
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
