// P2-10：移动端纸墙「导出并保存」吸底常驻门禁（需 bun run dev，默认 http://127.0.0.1:5173）。
// 断言口径（实测矩形，不用估算）：
//  390×844 / 360×800：
//   ① 吸底条 position: fixed，首屏即在视口底部；滚动到底后仍在视口内常驻；
//   ② scrollWidth === innerWidth，无横向溢出；
//   ③ 主按钮「导出并保存」几何在视口内 + 初始化后稳定可用（审计 §2.1 flake 收口：首屏几何与
//      稳定可用拆开采样——静默重建窗口内按钮会短暂禁用，条件等待骑过该窗口，不写死构建次数）
//   ④ 吸底条规则含 env(safe-area-inset-bottom)（安全区留白）；
//   ⑤ 滚到底后，最后一段可见内容的 bottom ≤ 条顶（末尾不被压住）；
//   ⑥ 导出遮罩显示时，遮罩取消按钮不被吸底条压住；toast-host 层级高于吸底条；
//  桌面 1440×900：导出条非 fixed（留在头部原位），布局不变。
// 反证：把移动端 fixed 规则去掉后本门禁必须红（本地实测记录见 docs/reviews/round-12/round-12-review.md）。
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { ensureDemoVideo } from './fixture-video.mjs'

let pass = 0
let fail = 0
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg) }
  else { fail++; console.error('  ✗ ' + msg) }
}

await assertDevServer()
const browser = await launchBrowser()

// 新浏览器上下文隔离 localStorage：夹具作品必须在同一上下文内创建（归属当前访客 id），再打开纸墙。
async function setupFixture(page) {
  await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  return ensureDemoVideo(page)
}

async function openDrop(page, videoId) {
  await page.goto(`${DEV_URL}/#/drop/${videoId}`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => {
    const b = document.querySelector('.export-btn')
    return !!b && !b.disabled && !document.querySelector('.stage-mask')
  }, null, { timeout: 120000 })
}

// P2-10 时序 flake 收口（审计 §2.1）：首屏可用后 160–187ms 会出现静默重建窗口
// （silentBuilding/_building、按钮禁用，383–461ms 恢复，buildSeq 1→2）。原固定 150ms +
// 跨进程开销可能落进该窗口导致假红。改为「稳定可用」条件：按钮可用且无建台/导出标志，
// 且连续保持 stabilityMs（默认 300ms）——不写死第几次构建、也不盲等固定时长；
// 重建窗口会被条件自然骑过。返回同一回调内的最终状态供断言。
async function waitBtnStable(page, { stabilityMs = 300, timeout = 60000 } = {}) {
  await page.evaluate((ms) => {
    window.__btnStableSince = 0
    window.__btnStableObs = setInterval(() => {
      const b = document.querySelector('.export-btn')
      const bs = window.__dropBtnState?.() || {}
      const usable = !!b && !b.disabled && !bs.silentBuilding && !bs._building && !bs.exporting && !bs.loading
      if (usable && !window.__btnStableSince) window.__btnStableSince = performance.now()
      else if (!usable) window.__btnStableSince = 0
    }, 10)
  }, stabilityMs)
  try {
    await page.waitForFunction((ms) => window.__btnStableSince > 0 && performance.now() - window.__btnStableSince >= ms, stabilityMs, { timeout })
  } finally {
    await page.evaluate(() => { clearInterval(window.__btnStableObs); delete window.__btnStableSince })
  }
  return page.evaluate(() => {
    const b = document.querySelector('.export-btn')
    const bs = window.__dropBtnState?.() || {}
    const rect = b ? b.getBoundingClientRect() : null
    return {
      rect: rect ? { top: Math.round(rect.top), bottom: Math.round(rect.bottom) } : null,
      disabled: b ? b.disabled : null,
      silentBuilding: bs.silentBuilding, _building: bs._building, exporting: bs.exporting,
    }
  })
}

// 页面内采样：条/按钮/toast/末尾内容矩形 + 样式
function sample() {
  return () => {
    const bar = document.querySelector('[data-testid=sticky-export]')
    const btn = document.querySelector('.export-btn')
    const toast = document.querySelector('.toast-host')
    const rect = (el) => {
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { x: Math.round(b.x), y: Math.round(b.y), right: Math.round(b.right), bottom: Math.round(b.bottom), top: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }
    }
    const cs = (el) => (el ? getComputedStyle(el) : null)
    // env(safe-area-inset-bottom) 规则存在性：扫内嵌 <style> 文本（dev SFC 样式全在内联）；
    // 外部样式表（生产构建）再递归走 cssRules（含 @media 嵌套）兜底。
    // 注意：普通样式规则（type=1）的 cssRules 也是空真值，不能按 r.cssRules 真值判断媒体规则，必须按 type 判定。
    let hasSafeRule = false
    for (const s of document.querySelectorAll('style')) {
      const t = s.textContent || ''
      if (/\.sticky-export/.test(t) && /safe-area-inset-bottom/.test(t)) hasSafeRule = true
    }
    const walk = (rules) => {
      for (const r of rules) {
        if (r.type === CSSRule.MEDIA_RULE) { walk(Array.from(r.cssRules)); continue }
        if (r.type !== CSSRule.STYLE_RULE) continue
        if (/sticky-export/.test(r.cssText || '') && /safe-area-inset-bottom/.test(r.cssText)) hasSafeRule = true
      }
    }
    for (const sheet of document.styleSheets) {
      let rules = []
      try { rules = Array.from(sheet.cssRules) } catch { continue }
      walk(rules)
    }
    // 末尾可见叶子元素（页面流最靠下的那个）
    const main = document.querySelector('.drop-main')
    let lastBottom = 0
    let lastTag = null
    if (main) {
      for (const el of main.querySelectorAll('*')) {
        const r = el.getBoundingClientRect()
        const s = getComputedStyle(el)
        if (r.height > 4 && s.display !== 'none' && el.children.length === 0 && r.bottom > lastBottom) {
          lastBottom = r.bottom
          lastTag = `${el.tagName}.${el.className || ''}`
        }
      }
    }
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      bar: rect(bar),
      barPos: cs(bar)?.position,
      barZ: cs(bar)?.zIndex,
      barPadBottom: cs(bar)?.paddingBottom,
      hasSafeRule,
      btn: rect(btn),
      btnDisabled: btn ? btn.disabled : null,
      toast: rect(toast),
      toastZ: cs(toast)?.zIndex,
      lastBottom: Math.round(lastBottom),
      lastTag,
    }
  }
}

// 遮罩取消按钮与吸底条是否重叠
function sampleMask() {
  return () => {
    const bar = document.querySelector('[data-testid=sticky-export]')
    const mask = document.querySelector('[data-testid=export-mask]')
    const cancel = document.querySelector('[data-testid=cancel-export-overlay]')
    const rect = (el) => {
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), y: Math.round(b.y), h: Math.round(b.height) }
    }
    return { bar: rect(bar), mask: rect(mask), cancel: rect(cancel), cancelExists: !!cancel }
  }
}

for (const [w, h] of [[390, 844], [360, 800]]) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    hasTouch: true, isMobile: true, deviceScaleFactor: 2, locale: 'zh-CN',
  })
  const p = await ctx.newPage()
  const videoId = await setupFixture(p)
  await openDrop(p, videoId)

  const m0 = await p.evaluate(sample())
  console.log(`\n== 移动端 ${w}×${h} 首屏 ==`)
  console.log(JSON.stringify(m0))
  ok(m0.barPos === 'fixed', `${w} 吸底条 fixed 定位（实测 position=${m0.barPos}）`)
  ok(!!m0.bar && m0.bar.bottom <= m0.innerHeight + 2 && m0.bar.bottom >= m0.innerHeight - 30 && m0.bar.top >= 0, `${w} 首屏条在视口底部（bottom=${m0.bar?.bottom} 高=${m0.bar?.h}）`)
  ok(m0.scrollWidth === m0.innerWidth, `${w} 无横向溢出（scrollWidth=${m0.scrollWidth} innerWidth=${m0.innerWidth}）`)
  ok(!!m0.btn && m0.btn.bottom <= m0.innerHeight && m0.btn.top >= 0, `${w} 主按钮首屏几何在视口内（禁用态由「初始化后稳定可用」断言另测，避开静默重建窗口）`)
  ok(m0.hasSafeRule, `${w} 吸底条含 env(safe-area-inset-bottom) 规则（paddingBottom=${m0.barPadBottom}）`)
  ok(!!m0.toast && Number(m0.toastZ) > Number(m0.barZ), `${w} toast 层级高于吸底条（toast z=${m0.toastZ} bar z=${m0.barZ}）`)

  // 初始化后可操作（审计 §2.1 flake 收口）：等静默重建窗口骑过，按钮在稳定态可用
  const st0 = await waitBtnStable(p)
  ok(!!st0.rect && st0.rect.bottom <= m0.innerHeight && st0.rect.top >= 0 && !st0.disabled && !st0.silentBuilding && !st0._building,
    `${w} 主按钮初始化后稳定可用（rect=${JSON.stringify(st0.rect)} disabled=${st0.disabled} 静默建台=${st0.silentBuilding}）`)

  // 滚到底部复测常驻与末尾遮挡
  await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  const st1 = await waitBtnStable(p)
  const m1 = await p.evaluate(sample())
  console.log(`== 滚到底 ${w}×${h} ==`)
  console.log(JSON.stringify(m1))
  ok(m1.barPos === 'fixed', `${w} 滚底后吸底条仍 fixed（position=${m1.barPos}）`)
  ok(!!m1.bar && m1.bar.bottom <= m1.innerHeight + 2 && m1.bar.bottom >= m1.innerHeight - 30 && m1.bar.top >= 0, `${w} 滚底后条仍在视口内（bottom=${m1.bar?.bottom} top=${m1.bar?.top}）`)
  ok(m1.scrollWidth === m1.innerWidth, `${w} 滚底后无横向溢出（scrollWidth=${m1.scrollWidth} innerWidth=${m1.innerWidth}）`)
  ok(!!st1.rect && st1.rect.bottom <= m1.innerHeight && st1.rect.top >= 0 && !st1.disabled && !st1.silentBuilding && !st1._building,
    `${w} 滚底后主按钮仍稳定可用（rect=${JSON.stringify(st1.rect)} disabled=${st1.disabled}）`)
  const barTop = m1.bar?.top
  ok(barTop != null && m1.lastBottom <= barTop + 2, `${w} 末尾内容不被压住（lastBottom=${m1.lastBottom} 条顶=${barTop} 末块=${m1.lastTag}）`)

  // 遮罩层叠：回顶部 → 等按钮稳定可用 → 点导出 → 等遮罩 → 取消按钮不得压在条上 → 取消导出
  await p.evaluate(() => window.scrollTo(0, 0))
  await waitBtnStable(p)
  await p.click('.export-btn')
  await p.waitForSelector('[data-testid=export-mask]', { timeout: 15000 })
  await p.waitForTimeout(150)
  const mm = await p.evaluate(sampleMask())
  console.log(`== 遮罩同屏 ${w}×${h} ==`)
  console.log(JSON.stringify(mm))
  ok(!!mm.bar && mm.cancelExists, `${w} 遮罩与吸底条同屏（cancel 存在=${mm.cancelExists}）`)
  if (mm.bar && mm.cancel) {
    ok(mm.cancel.top >= 0, `${w} 遮罩取消按钮在视口内（top=${mm.cancel.top}）`)
    ok(mm.cancel.bottom <= mm.bar.top + 2, `${w} 遮罩取消按钮不被吸底条压住（cancel.bottom=${mm.cancel.bottom} 条顶=${mm.bar.top}）`)
  }
  const cancelBtn = await p.$('[data-testid=cancel-export-overlay]')
  if (cancelBtn) { await cancelBtn.click().catch(() => undefined) }
  await p.waitForSelector('[data-testid=export-mask]', { state: 'hidden', timeout: 10000 }).catch(() => undefined)
  await ctx.close()
}

// 桌面对照：导出条非 fixed、留在头部原位
const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const dp = await desk.newPage()
const deskVideoId = await setupFixture(dp)
await openDrop(dp, deskVideoId)
const md = await dp.evaluate(sample())
console.log(`\n== 桌面 1440×900 ==`)
console.log(JSON.stringify(md))
ok(md.barPos !== 'fixed', `桌面导出条非 fixed（实测 position=${md.barPos}）`)
ok(!!md.bar && md.bar.top < 200, `桌面导出条留在头部原位（top=${md.bar?.top}）`)
ok(!!md.btn && !md.btnDisabled, `桌面主按钮可见未禁（rect=${JSON.stringify(md.btn)}）`)
ok(md.scrollWidth === md.innerWidth, `桌面无横向溢出（scrollWidth=${md.scrollWidth} innerWidth=${md.innerWidth}）`)
await desk.close()

await browser.close()
if (fail) { console.error(`\n✗ verify:mobile-sticky-export 失败 ${fail} 项`); process.exit(1) }
console.log('\n✓ verify:mobile-sticky-export 全部通过')
