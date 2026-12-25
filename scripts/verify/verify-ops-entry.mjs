// P2-65 补：canOps 页脚入口显隐常驻断言（需 bun run dev，默认 http://127.0.0.1:5173）。
// 口径：
//  ① me() canOps=true  → 页脚 [data-testid=ops-entry-link] 可见，点击直达 #/ops；
//  ② me() canOps=false → 运营后台链接不进 DOM（游客/非运营）。
// 本脚本只桩 /api/auth/me 响应（本地会话夹具口径见 verify:account 2.2b 的真实会话接线断言）；不连生产、不造生产会话。
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { gotoReady, ROUTE } from '../review/nav.mjs'

let pass = 0
let fail = 0
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg) }
  else { fail++; console.error('  ✗ ' + msg) }
}

await assertDevServer()
const browser = await launchBrowser()

async function openWith(canOps) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' })
  const p = await ctx.newPage()
  await p.route('**/api/auth/me', (r) => r.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, loggedIn: canOps, account: canOps ? { id: 'ops-1', externalUserRef: 'ops@jajabjbj.top', displayName: '运营', email: 'ops@jajabjbj.top' } : null, loginEnabled: true, canOps }),
  }))
  await p.route('**/api/repo', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ stars: 1 }) }))
  await gotoReady(p, DEV_URL + '/#/', { route: ROUTE.home })
  await p.waitForSelector('footer, .topbar', { timeout: 8000 }).catch(() => undefined)
  await p.waitForTimeout(400)
  return { ctx, p }
}

// ① 运营态：入口可见 + 点击直达 #/ops
{
  const { ctx, p } = await openWith(true)
  const link = p.locator('[data-testid=ops-entry-link]')
  ok(await link.count() === 1, '运营态：页脚运营后台链接进 DOM')
  ok(await link.isVisible().catch(() => false), '运营态：链接可见')
  await link.click()
  await p.waitForFunction(() => location.hash === '#/ops', null, { timeout: 5000 })
  ok(p.url().includes('#/ops'), '点击直达 #/ops（实际 ' + p.url() + '）')
  await ctx.close()
}

// ② 非运营态：链接不进 DOM
{
  const { ctx, p } = await openWith(false)
  const link = p.locator('[data-testid=ops-entry-link]')
  ok(await link.count() === 0, '非运营态：运营后台链接不进 DOM')
  await ctx.close()
}

await browser.close()
if (fail) { console.error(`\n✗ verify:ops-entry 失败 ${fail} 项`); process.exit(1) }
console.log('\n✓ verify:ops-entry 全部通过')
