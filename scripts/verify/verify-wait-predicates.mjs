// P2-46 / H21 / v3.67 常驻回归：跨页残留 DOM 导致就绪判据误命中。
// 背景：旧 A9 谓词用整页正文正则扫「没有/未找到/暂无/空」，从上一页（旧编排台 `<kbd>空格</kbd> 播放 / 暂停`）
// 切到作品库时，上一页 DOM 尚未卸载，谓词被残留文字提前命中、读到 0 卡假红；纯冷启动复现不出，必须走跨页序列。
// 四条断言：
//   ① 反例旧判据在「editor-legacy → gallery + 列表接口延迟 3s」下 <300ms 内命中且 cards=0（证明陷阱真实存在）；
//   ② 新判据先等列表响应体、再等卡片数 == 响应条数，cards 与响应一致（绿）；
//   ③ 响应 0 条时走明确失败分支，给出可读红（不留 total=0 哑红）；
//   ④ P2-47 / v3.68：音乐台真实点击顶栏「作品库」必须真跳转（hash 命中 gallery + h1「作品库」挂载），
//      不能被静默拦住、也不能靠宽选择器把残留上一页 DOM 当就绪。
// 用法：先 bun run dev，再 bun run verify:wait-predicates
import { writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { ensureDemoVideo, currentVisitorId, VISITOR_ID_KEY } from './fixture-video.mjs'
import { cleanupVisitor } from '../review/cleanup.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const outDir = join(ROOT, 'output')
mkdirSync(outDir, { recursive: true })

const DELAY_MS = 3000
const OLD_WORDS = ['没有', '未找到', '暂无', '空']
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const isListVideos = (url, method) =>
  method === 'GET' && /\/api\/videos(\?|$)/.test(url) && !/\/api\/videos\/[^/?#]/.test(url) && !url.includes('id=')

// 旧判据（原样反例副本，注释说明：这是被 H21 否决的写法，仅用于证明陷阱存在，不许挪到巡检脚本里）。
function oldPredicate(words) {
  const cards = document.querySelectorAll('.g-card').length
  const body = document.body.innerText || ''
  return cards > 0 || words.some((w) => body.includes(w))
}

// 命中详情：TreeWalker 找最内层文本宿主元素（owner 标签/class）+ 命中词 + 上下文。
function hitDetail(words) {
  const out = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  let node
  while ((node = walker.nextNode())) {
    const t = node.textContent || ''
    for (const w of words) {
      if (t.includes(w)) {
        const el = node.parentElement
        out.push({
          word: w,
          text: t.trim().slice(0, 90),
          owner: el ? el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).trim().split(/\s+/).join('.') : '') : '#text',
        })
      }
    }
  }
  return out.slice(0, 3)
}

await assertDevServer()
const browser = await launchBrowser()
const errors = []
const results = []
const fixtureVisitors = []

async function freshContext() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const page = await ctx.newPage()
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`) })
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`))
  return { ctx, page }
}

async function installDelay(page) {
  await page.route('**/api/videos*', async (route) => {
    const req = route.request()
    if (isListVideos(req.url(), req.method())) await sleep(DELAY_MS)
    await route.continue()
  })
}

// P1（审计）：旧台就绪标记取代固定 2.5s 预热——等 __editorTiming.stageReadyAt（three 舞台就绪），
// 预热目的就是让旧页面完全初始化后再切走制造跨页残留，条件等待等价于原意图且不再猜时长。
async function waitLegacyReady(page) {
  // 超时返回 false（不抛）：调用方干净记失败，不崩栈（P1 收口）
  try {
    await page.waitForFunction(() => !!(window.__editorTiming && window.__editorTiming.stageReadyAt), null, { timeout: 30000 })
    return true
  } catch { return false }
}

async function gotoLegacyThenGallery(page, videoId) {
  await page.goto(`${DEV_URL}/#/editor-legacy/${videoId}`, { waitUntil: 'domcontentloaded' })
  const ready = await waitLegacyReady(page)
  if (ready) await page.evaluate(() => { location.hash = '#/gallery' })
  return ready
}

// ① 反例：跨页残留应被旧判据提前命中（cards=0 假红）
async function scenarioTrap() {
  const { ctx, page } = await freshContext()
  await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  const visitorId = await currentVisitorId(page)
  const videoId = await ensureDemoVideo(page)
  fixtureVisitors.push(visitorId)
  await installDelay(page)

  await page.goto(`${DEV_URL}/#/editor-legacy/${videoId}`, { waitUntil: 'domcontentloaded' })
  if (!(await waitLegacyReady(page))) {
    await ctx.close()
    results.push({ scenario: '① 反例旧判据跨页残留命中', hitMs: -1, cards: 0, detail: [], residualBeforeSwitch: [], pass: false })
    console.log('① 反例旧判据：✗ 旧台 30s 未就绪（stageReadyAt 未出现），陷阱无法复现')
    return false
  }
  const residualBeforeSwitch = await page.evaluate(hitDetail, OLD_WORDS)
  await page.evaluate(() => { location.hash = '#/gallery' })
  const t0 = Date.now()
  await page.waitForFunction(oldPredicate, OLD_WORDS, { timeout: 20000 })
  const hitMs = Date.now() - t0
  const detail = await page.evaluate(hitDetail, OLD_WORDS)
  const cards = await page.locator('.g-card').count()
  await ctx.close()

  const trapExists = hitMs < 300 && cards === 0 && detail.length > 0
  results.push({ scenario: '① 反例旧判据跨页残留命中', hitMs, cards, detail, residualBeforeSwitch, pass: trapExists })
  console.log(`① 反例旧判据：${hitMs}ms 命中 · cards=${cards} · 命中=${JSON.stringify(detail)} · ${trapExists ? '✓ 陷阱复现' : '✗ 陷阱未复现'}`)
  return trapExists
}

// ② 新判据：等响应 + 卡片数一致
async function scenarioNewPredicate() {
  const { ctx, page } = await freshContext()
  await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  const visitorId = await currentVisitorId(page)
  const videoId = await ensureDemoVideo(page)
  fixtureVisitors.push(visitorId)

  const resps = []
  page.on('response', (r) => { if (isListVideos(r.url(), r.request().method())) resps.push(r) })
  await installDelay(page)
  if (!(await gotoLegacyThenGallery(page, videoId))) {
    await ctx.close()
    results.push({ scenario: '② 新判据等到响应', respCount: null, cards: null, pass: false })
    console.log('② 新判据：✗ 旧台 30s 未就绪（stageReadyAt 未出现），无法制造跨页切换')
    return false
  }

  let resp = resps[0]
  if (!resp) resp = await page.waitForResponse((r) => isListVideos(r.url(), r.request().method()), { timeout: 20000 }).catch(() => null)
  let respVideos = null
  if (resp) { try { respVideos = (await resp.json()).videos || [] } catch { respVideos = null } }
  if (respVideos == null) {
    await ctx.close()
    results.push({ scenario: '② 新判据等到响应', respCount: null, cards: null, pass: false })
    console.log('② 新判据：✗ 没抓到 GET /api/videos 列表响应')
    return false
  }
  await page.waitForFunction((n) => document.querySelectorAll('.g-card').length === n, respVideos.length, { timeout: 20000 })
  const cards = await page.locator('.g-card').count()
  await ctx.close()

  const pass = cards === respVideos.length && respVideos.length > 0
  results.push({ scenario: '② 新判据等到响应', respCount: respVideos.length, cards, pass })
  console.log(`② 新判据：响应 ${respVideos.length} 条 · cards=${cards} · ${pass ? '✓ 一致' : '✗ 不一致'}`)
  return pass
}

// ③ 响应 0 条：明确失败分支 + 可读红（不退化空态）
async function scenarioEmptyReadableRed() {
  const { ctx, page } = await freshContext()
  await page.goto(`${DEV_URL}/#/gallery`, { waitUntil: 'domcontentloaded' })
  let resp = await page.waitForResponse((r) => isListVideos(r.url(), r.request().method()), { timeout: 20000 }).catch(() => null)
  let respVideos = null
  if (resp) { try { respVideos = (await resp.json()).videos || [] } catch { respVideos = null } }
  const hash = await page.evaluate(() => location.hash).catch(() => '')
  await ctx.close()

  const red = respVideos == null
    ? `没抓到 GET /api/videos 列表响应（route=${hash}），无法判定作品库就绪：前置数据没建成或访客上下文不对`
    : respVideos.length === 0
      ? `作品库列表返回 0 条：前置数据没建成或访客上下文不对（GET /api/videos → videos=[]），total=0`
      : null
  const pass = red != null && /0 条|没抓到/.test(red) && /前置数据没建成|访客上下文不对/.test(red)
  results.push({ scenario: '③ 0 条可读红', respCount: respVideos == null ? null : respVideos.length, red, pass })
  console.log(`③ 0 条可读红：respCount=${respVideos == null ? null : respVideos.length} · ${pass ? '✓ 可读红' : '✗ 缺可读原因'} · ${red || ''}`)
  return pass
}

// ④ 真实点击路径：音乐台点顶栏「作品库」→ 真跳转（hash 命中 gallery + 唯一标记 h1「作品库」挂载）
async function scenarioClickNav() {
  const { ctx, page } = await freshContext()
  const dialogs = []
  page.on('dialog', async (d) => { dialogs.push(d.message()); await d.dismiss().catch(() => {}) })
  await page.goto(`${DEV_URL}/#/composer`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#ai-prompt', { timeout: 10000 })
  await sleep(700)

  await page.locator('.topbar a[href="#/gallery"]').click()
  const t0 = Date.now()
  // 等 hash 命中 gallery（路由先切）
  await page.waitForFunction(() => location.hash === '#/gallery', null, { timeout: 5000 })
  const hashMs = Date.now() - t0
  // 再等路由唯一且与数据无关的标记：h1 文本 ==「作品库」（残留 Composer h1「音乐台」不算）
  await page.waitForFunction(() => {
    const heads = [...document.querySelectorAll('.page-head h1')].map((e) => e.textContent.trim())
    return heads.includes('作品库')
  }, null, { timeout: 5000 })
  const headMs = Date.now() - t0
  await sleep(400)
  const cards = await page.locator('.g-card').count()
  const endHash = await page.evaluate(() => location.hash)
  const endH1 = await page.evaluate(() => [...document.querySelectorAll('.page-head h1')].map((e) => e.textContent.trim()))
  await ctx.close()

  const pass = endHash === '#/gallery' && endH1.includes('作品库') && dialogs.length === 0
  results.push({
    scenario: '④ 音乐台点作品库真跳转', hashMs, headMs, cards, endHash, endH1,
    dialogs, pass,
  })
  console.log(`④ 点作品库：hash=${hashMs}ms · 作品库挂载=${headMs}ms · cards=${cards} · 弹窗=${dialogs.length} · ${pass ? '✓ 真跳转' : '✗ 被拦/未挂载'}`)
  return pass
}

let ok = true
ok = await scenarioTrap() && ok
ok = await scenarioNewPredicate() && ok
ok = await scenarioEmptyReadableRed() && ok
ok = await scenarioClickNav() && ok

// 清理本地夹具
for (const v of fixtureVisitors) {
  await cleanupVisitor(DEV_URL, v).catch(() => {})
}
await browser.close()

writeFileSync(join(outDir, 'verify-wait-predicates.json'), JSON.stringify({ results, errors }, null, 2))
console.log('errors:', errors.length ? errors.slice(0, 6) : 'none')
if (!ok) { console.error('✗ verify:wait-predicates 失败'); process.exit(1) }
console.log('✓ verify:wait-predicates 通过：跨页残留陷阱可复现，新判据等到响应且 0 条有可读红')
