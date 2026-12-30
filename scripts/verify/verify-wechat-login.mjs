// 微信登录交互回归（需先 bun run dev，默认 http://127.0.0.1:5173；mock /api/auth/me 等接口）。
// 覆盖：
//  1) 桌面弹窗：按钮文案/可访问名、弹窗回跳参数、等待期间禁用、postMessage 成功 → 刷新停原路由 + 跨刷新提示；
//  2) 手动关窗：1 秒后恢复可点并提示已取消登录；
//  3) 普通手机浏览器：降级通用「登录」、不带 mode=wechat、展示微信打开引导；
//  4) 微信内置浏览器：入口「微信登录」、start 带 mode=wechat。
// 说明：Playwright 对 window.open 弹窗的网络拦截不稳定，弹窗内 postMessage 由脚本直接模拟（契约同 AuthCallback）。
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'

let pass = 0
let fail = 0
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg) }
  else { fail++; console.error('  ✗ ' + msg) }
}

await assertDevServer()
const browser = await launchBrowser()

function makeApiHandler(state) {
  return async (route) => {
    const url = new URL(route.request().url())
    const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname === '/api/auth/me') {
      return json({
        ok: true,
        loggedIn: state.loggedIn,
        account: state.loggedIn
          ? { id: 'u1', externalUserRef: 'adep_user_u1', displayName: '微信用户', email: null }
          : null,
        loginEnabled: true,
        wechatLoginEnabled: state.wechat !== false,
        canOps: false,
      })
    }
    if (url.pathname === '/api/auth/adep/start') {
      state.startQuery = url.search
      return json({ ok: true, state: url.searchParams.get('state'), url: state.startUrl ?? '' })
    }
    if (url.pathname === '/api/auth/logout') return json({ ok: true })
    if (url.pathname === '/api/points') return json({ ok: true, balance: 12, packages: [], orders: [], channels: [] })
    if (url.pathname === '/api/repo') return json({ stars: 1 })
    return json({ ok: true })
  }
}

const DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const WX_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.42 NetType/WIFI Language/zh_CN'

// ========== 1 + 2. 桌面弹窗与取消恢复 ==========
console.log('\n== 1/2. 桌面弹窗握手与取消恢复 ==')
{
  const state = { loggedIn: false, wechat: true }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, userAgent: DESKTOP_UA })
  const page = await ctx.newPage()
  await page.route('**/api/**', makeApiHandler(state))
  await page.goto(`${DEV_URL}/#/points?tab=orders`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.account-login-btn', { timeout: 10000 })
  const label = (await page.locator('.account-login-btn').innerText()).trim()
  const aria = await page.locator('.account-login-btn').getAttribute('aria-label')
  ok(label.includes('微信登录') && aria === '微信登录', '桌面端登录按钮显示微信登录（含 aria-label）')
  ok(await page.locator('.account-login-btn .ui-icon').count() === 1, '登录按钮含微信图标')

  const popupPromise = page.waitForEvent('popup')
  await page.locator('.account-login-btn').click()
  const popup = await popupPromise
  await popup.waitForLoadState('domcontentloaded').catch(() => {})
  ok(popup.url().includes('/#/auth/popup?return=%2Fpoints%3Ftab%3Dorders'), '弹窗打开 #/auth/popup 并携带当前路由 return')
  ok(await page.locator('.account-login-btn').isDisabled(), '等待登录期间按钮禁用')

  state.loggedIn = true
  await popup.evaluate(() => window.opener?.postMessage({ source: 'music-reel-auth', type: 'success' }, location.origin))
  await page.waitForSelector('.account-name', { timeout: 10000 })
  ok((await page.locator('.account-name').innerText()).trim() === '微信用户', 'postMessage 成功后刷新为已登录身份')
  ok(page.url().includes('#/points?tab=orders'), '登录成功停留在原路由（不跳 #/points）')
  await page.waitForSelector('.toast-pill', { timeout: 5000 })
  ok((await page.locator('.toast-pill').innerText()).includes('登录成功，游客资产已归并'), '跨刷新展示一次性登录成功提示')
  await popup.close().catch(() => {})

  // 取消恢复
  state.loggedIn = false
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.account-login-btn', { timeout: 10000 })
  const popup2Promise = page.waitForEvent('popup')
  await page.locator('.account-login-btn').click()
  const popup2 = await popup2Promise
  await popup2.waitForTimeout(300)
  await popup2.close()
  await page.waitForFunction(() => {
    const btn = document.querySelector('.account-login-btn')
    return btn && !btn.disabled
  }, null, { timeout: 6000 })
  ok(true, '手动关闭弹窗后按钮恢复可点')
  await page.waitForSelector('.toast-pill', { timeout: 4000 })
  ok((await page.locator('.toast-pill').innerText()).includes('已取消登录'), '手动关闭弹窗提示已取消登录')
  await ctx.close()
}

// ========== 3. 普通手机浏览器：降级通用登录 + 微信引导 ==========
console.log('\n== 3. 普通手机浏览器降级与引导 ==')
{
  const state = { loggedIn: false, wechat: true }
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: IPHONE_UA, hasTouch: true, isMobile: true })
  const page = await ctx.newPage()
  await page.route('**/api/**', makeApiHandler(state))
  await page.goto(`${DEV_URL}/#/points`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.account-login-btn', { timeout: 10000 })
  const aria = await page.locator('.account-login-btn').getAttribute('aria-label')
  ok(aria === '登录', '普通手机浏览器按钮降级为通用「登录」')
  await page.waitForSelector('[data-testid=wechat-browser-guide]', { timeout: 5000 })
  ok((await page.locator('[data-testid=wechat-browser-guide]').innerText()).includes('微信中打开'), '展示到微信打开 / 电脑扫码的引导')
  await page.locator('.account-login-btn').click()
  await page.waitForTimeout(400)
  ok(!!state.startQuery && !state.startQuery.includes('mode=wechat'), '普通手机整页登录不带 mode=wechat')
  await ctx.close()
}

// ========== 4. 微信内置浏览器：微信入口 + mode=wechat ==========
console.log('\n== 4. 微信内置浏览器入口 ==')
{
  const state = { loggedIn: false, wechat: true }
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: WX_UA, hasTouch: true, isMobile: true })
  const page = await ctx.newPage()
  await page.route('**/api/**', makeApiHandler(state))
  await page.goto(`${DEV_URL}/#/points`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.account-login-btn', { timeout: 10000 })
  ok((await page.locator('.account-login-btn').getAttribute('aria-label')) === '微信登录', '微信内置浏览器显示微信登录入口')
  ok(await page.locator('[data-testid=wechat-browser-guide]').count() === 0, '微信内置浏览器不展示手机微信引导')
  await page.locator('.account-login-btn').click()
  await page.waitForTimeout(400)
  ok(!!state.startQuery && state.startQuery.includes('mode=wechat'), '微信内置浏览器整页登录携带 mode=wechat')
  await ctx.close()
}

await browser.close()
if (fail) { console.error(`\n✗ verify:wechat-login 失败 ${fail} 项`); process.exit(1) }
console.log(`\n✓ verify:wechat-login 全部通过（${pass} 项）`)
