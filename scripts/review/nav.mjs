// 巡检导航与环境探测公共层（v3.61）。
// 纪律：networkidle 不得作为判定主门槛——平台限速时大资源拉不完会让 30s 超时被记成代码红；
//       导航以「关键选择器就绪」为准，networkidle 至多降级为可选短等待、失败不影响判定。
import { findChrome } from '../verify/browser.mjs'

export const SLOW_RESOURCE_SEC = 8 // 单关键资源 >8s 视为窗口不可用（与 ab:stage 口径一致）
export const NAV_READY_TIMEOUT_MS = 60000 // 关键选择器兜底超时（仅兜底，不是主门槛）
export const IDLE_TIMEOUT_MS = 5000 // networkidle 可选短等待，超时忽略

// 各路由导航后必须就绪的真实业务元素（原本靠 networkidle 隐式保证的「页面已渲染」由这些显式选择器顶上）。
// v3.67 / H21：每条路由带 `expect`（location.hash 正则）——先等路由真的切到该路由，再等业务元素就绪；
// 选择器只取「该路由专属」的标记，不再用 `.page-root` / `#app` / `.topbar` 这类全局节点（跨页残留 DOM 会误命中）。
// v3.68 / H21：就绪标记必须「路由唯一且与数据无关」。gallery 的 `.page-head h1` 在 Composer 也存在（残留在 DOM 里），
// 所以加 `text` 双条件：选中元素文本必须等于「作品库」；不用 `.search-box`（空作品库时工具栏不渲染，数据相关）。
// `.stage-col` 在 Editor 与 Drop 都存在，legacy 选择器去掉它，只留 Editor 专属的 `.legacy-bar, .studio-bar`。
export const ROUTE = {
  home: { expect: /#\/?$/, selector: '.hero-visual, .entry-card' },
  composer: { expect: /#\/composer/, selector: '.composer-layout, #up-title' },
  gallery: { expect: /#\/gallery/, selector: '.page-head h1', text: '作品库' },
  legacy: { expect: /#\/editor-legacy/, selector: '.legacy-bar, .studio-bar' },
  drop: { expect: /#\/drop\//, selector: '.drop-page' },
}

// 就绪谓词：真实函数 + arg，返回布尔（禁止返回对象/数组被 waitForFunction 当 truthy 首轮回调）。
// 命中元素文本与 `text` 相等时才算新页就绪；text 缺省只要求元素存在。
const READY_PREDICATE = (args) => {
  const { selector, text } = args
  const el = document.querySelector(selector)
  if (!el) return false
  if (!text) return true
  return el.textContent.trim() === text
}

async function waitRouteReady(page, route, timeout) {
  if (!route) return
  const { selector, text } = route
  if (!selector) return
  await page.waitForFunction(READY_PREDICATE, { selector, text: text || null }, { timeout })
}

// 先等路由 hash 命中（跨页残留 DOM 不算新页就绪）；expect 为正则的 source 字符串，浏览器侧重建。
async function waitRouteExpect(page, expect, timeout) {
  if (!expect) return
  await page.waitForFunction((source) => new RegExp(source).test(location.hash), expect.source, { timeout })
}

// 导航到就绪：domcontentloaded → 路由 hash 命中 → 显式选择器/waitForFunction 就绪；networkidle 降级为可选短等待，超时忽略。
// 不删断言：原本后续步骤里的 waitForURL / waitForFunction / locator.waitFor 全部保留，本函数只替换导航门槛。
// opts：`route`（ROUTE 条目）或显式 `selector` / `text` / `expect` / `readyFn`；`route` 优先于显式 selector/expect；
//       `waitUntil` 默认 'domcontentloaded'（等脚本解析完再开始选择器轮询，避免 commit 把 60s 选择器预算
//       耗在等模块下载上；实测对照见 docs/research/patrol-wait-predicates.md §6.5）。goto/reload 必须显式传
//       `timeout`，否则走 Playwright 默认 30s，60s 兜底在导航这一步不生效。
export async function gotoReady(page, url, opts = {}) {
  const { route, selector: selOpt, text: textOpt, expect: expOpt, readyFn, timeout = NAV_READY_TIMEOUT_MS, waitUntil = 'domcontentloaded', idle = true, idleTimeout = IDLE_TIMEOUT_MS } = opts
  const selector = route ? route.selector : selOpt
  const text = route ? route.text : textOpt
  const expect = route ? route.expect : expOpt
  await page.goto(url, { waitUntil, timeout })
  await waitRouteExpect(page, expect, timeout)
  if (selector) {
    await waitRouteReady(page, { selector, text }, timeout)
  } else if (readyFn) {
    await page.waitForFunction(readyFn, null, { timeout })
  }
  if (idle) await page.waitForLoadState('networkidle', { timeout: idleTimeout }).catch(() => {})
}

// reload 到就绪（替代原来的 page.reload({ waitUntil: 'networkidle' })）。
export async function reloadReady(page, opts = {}) {
  const { route, selector: selOpt, text: textOpt, expect: expOpt, timeout = NAV_READY_TIMEOUT_MS, waitUntil = 'domcontentloaded', idle = true, idleTimeout = IDLE_TIMEOUT_MS } = opts
  const selector = route ? route.selector : selOpt
  const text = route ? route.text : textOpt
  const expect = route ? route.expect : expOpt
  await page.reload({ waitUntil, timeout })
  await waitRouteExpect(page, expect, timeout)
  if (selector) await waitRouteReady(page, { selector, text }, timeout)
  if (idle) await page.waitForLoadState('networkidle', { timeout: idleTimeout }).catch(() => {})
}

// 给浏览器上下文挂 CDP 限速（downloadThroughput 单位 B/s；用于本地复现弱网环境）。
export async function applyThrottle(page, downloadKbps) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 20,
    downloadThroughput: Math.round(downloadKbps * 1024),
    uploadThroughput: Math.round(downloadKbps * 1024),
  })
  return cdp
}

// 关键资源速率探测：three.module.min.js + 首屏 index-*.js，逐资源记 bytes / durationSec / bytesPerSec。
// 判定：任一资源 durationSec > SLOW_RESOURCE_SEC 即 envLimited（窗口不可用）；速率 = bytes / durationSec。
// 探测在页面上下文里 fetch（渲染器发起，CDP emulateNetworkConditions 限速才生效；page.request.get 走独立通道不受限速）。
// 探测本身失败（拿不到/超时）按受限处理——不能在没证明健康时放行真红判定。
export async function probeResources(page, base, { throttleKbps = null } = {}) {
  const resources = []
  await page.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 10000 })
  // 页面骨架先不限速拉取；限速只作用于随后的关键资源探测（复刻：壳已开、重资产卡住）。
  if (throttleKbps && throttleKbps > 0) await applyThrottle(page, throttleKbps)
  const push = async (name, url, { hard = true } = {}) => {
    const t0 = Date.now()
    try {
      const res = await page.evaluate(async (u) => {
        const r = await fetch(u, { credentials: 'include' })
        const buf = await r.arrayBuffer()
        return { bytes: buf.byteLength, status: r.status }
      }, url)
      const durationSec = (Date.now() - t0) / 1000
      const bytes = res.bytes
      const bytesPerSec = durationSec > 0 ? Math.round(bytes / durationSec) : null
      resources.push({
        name, url, bytes,
        durationSec: +durationSec.toFixed(3),
        bytesPerSec,
        httpStatus: res.status,
        limited: hard && durationSec > SLOW_RESOURCE_SEC,
      })
    } catch (e) {
      resources.push({
        name, url, bytes: null, durationSec: null, bytesPerSec: null, httpStatus: null,
        limited: hard, error: String(e.message || e),
      })
    }
  }

  // 解析首屏 index bundle 文件名（从首页 HTML 抓 assets/index-*.js）
  let indexUrl = null
  try {
    const html = await page.content()
    const m = /assets\/index-[^"]+\.js/.exec(html)
    if (m) indexUrl = `${base}/${m[0]}`
  } catch { /* 留空，index 资源记为探测失败 */ }

  await push('three.module.min.js', `${base}/marble-drop/vendor/three.module.min.js`)
  if (indexUrl) {
    await push('index-*.js', indexUrl)
  } else {
    // dev 模式无打包 index：回退探 /web/src/main.js；该项非决定性（three 才是重资源），失败不单独判受限。
    await push('main.js(dev)', `${base}/web/src/main.js`, { hard: false })
  }

  const limited = resources.some((r) => r.limited)
  const kbps = resources.filter((r) => r.bytesPerSec != null).map((r) => +(r.bytesPerSec / 1024).toFixed(1))
  const kbText = kbps.length ? kbps.join(' / ') : '未取到'
  const line = limited
    ? `环境受限（实测 ${kbText} KB/s，单资源阈值 ${SLOW_RESOURCE_SEC}s），非代码失败：跳过 step`
    : `关键资源速率正常（${kbText} KB/s，阈值 ${SLOW_RESOURCE_SEC}s）`
  return { resources, limited, line, thresholdSec: SLOW_RESOURCE_SEC }
}

export { findChrome }
