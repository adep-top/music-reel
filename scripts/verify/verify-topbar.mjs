// P2-65 补：顶栏窄屏分层常驻断言（需 bun run dev，默认 http://127.0.0.1:5173）。
// 断言口径（稳态：先等 [data-testid=account-entry] 内登录按钮/账号名落定再量，登录位是异步 me() 渲染，早量会少算）：
//  320（<360 档）：.points-entry-balance 隐藏（display:none 或宽 0），积分按钮宽 32，无横向溢出，首链接完整可见；
//  360 / 375 / 390（≥360 档）：余额数字可见，积分按钮宽 ≥46px，无横向溢出，五入口全在视口，首链接完整可见。
// 本地 dev loginEnabled=false，用 route 桩 /api/auth/me 复现稳态登录位；/api/repo 桩 stars:1。
// 边界：不碰开源图标+星数、不把导航改纯图标、AI 按钮 32×32 与 aria-label 不在此脚本内削弱。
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

async function measureTopbar(page) {
  return page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { x: Math.round(b.x), right: Math.round(b.right), w: Math.round(b.width), h: Math.round(b.height) }
    }
    const nav = document.querySelector('.nav')
    const links = [...document.querySelectorAll('.nav a')].map((a) => ({ text: a.innerText.replace(/\s+/g, ''), ...rect(a) }))
    const brand = rect(document.querySelector('.brand-mark'))
    const navR = rect(nav)
    const btn = document.querySelector('.points-entry-btn')
    const bal = document.querySelector('.points-entry-balance')
    const balStyle = bal ? getComputedStyle(bal) : null
    const accountEl = document.querySelector('[data-testid=account-entry]')
    const visible = (r) => !!r && r.x >= 0 && r.right <= window.innerWidth
    const entries = [
      brand, navR, rect(btn), rect(accountEl),
      rect(document.querySelector('.ai-cfg-btn')), rect(document.querySelector('.repo-link')),
    ]
    return {
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      headerH: Math.round(document.querySelector('.topbar').getBoundingClientRect().height),
      nav: navR,
      links,
      firstLink: links[0] || null,
      points: rect(btn),
      balance: {
        visible: !!bal && balStyle.display !== 'none' && bal.offsetWidth > 0,
        w: bal ? bal.offsetWidth : 0,
        text: bal ? bal.innerText.trim() : null,
      },
      entriesAllInView: entries.every(visible),
      accountPresent: !!accountEl,
    }
  })
}

for (const w of [320, 360, 375, 390]) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: 844 },
    hasTouch: true, isMobile: true, deviceScaleFactor: 2, locale: 'zh-CN',
  })
  const p = await ctx.newPage()
  await p.route('**/api/auth/me', (r) => r.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, loggedIn: false, account: null, loginEnabled: true, canOps: false }),
  }))
  await p.route('**/api/repo', (r) => r.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ stars: 1 }),
  }))
  await gotoReady(p, DEV_URL + '/#/', { route: ROUTE.home })
  // 稳态等待：account-entry 存在即等其内登录按钮/账号名渲染完；未启用登录时 entry 不出现，跳过。
  await p.waitForFunction(() => {
    const e = document.querySelector('[data-testid=account-entry]')
    if (!e) return true
    return !!e.querySelector('.account-login-btn, .account-name')
  }, null, { timeout: 8000 })
  await p.waitForTimeout(200)

  const m = await measureTopbar(p)
  console.log(`\n== ${w}px ==`)
  console.log(JSON.stringify(m))
  ok(m.scrollWidth === m.innerWidth, `${w} 无横向溢出（scrollWidth=${m.scrollWidth} innerWidth=${m.innerWidth}）`)
  ok(m.entriesAllInView, `${w} 五入口全在视口`)
  ok(!!m.firstLink && m.firstLink.x >= 0 && m.firstLink.right <= m.innerWidth, `${w} 首链接「${m.firstLink?.text}」完整可见`)
  ok(m.headerH <= 52, `${w} 顶栏单行（headerH=${m.headerH}）`)
  if (w < 360) {
    ok(!m.balance.visible, `${w} <360：余额数字隐藏（仅 ✦ 图标）`)
    ok(m.points && m.points.w === 32, `${w} 积分按钮宽 32（实测 ${m.points?.w}）`)
  } else {
    ok(m.balance.visible, `${w} ≥360：余额数字可见`)
    ok(m.points && m.points.w >= 46, `${w} 积分按钮宽 ≥46（实测 ${m.points?.w}）`)
  }
  await ctx.close()
}

await browser.close()
if (fail) { console.error(`\n✗ verify:topbar 失败 ${fail} 项`); process.exit(1) }
console.log('\n✓ verify:topbar 全部通过')
