// P2-67 / P2-68 作品库（Gallery）全生命周期 + 规模分页与删除诚实性 · 常驻门禁（verify:gallery）。
// 复用既有 dev server（DEV_URL，默认 5173，同 verify:drop / verify:ai-music-e2e），不另起 vite 实例；
// 造数据只走本地 sim（本地库 + 本地 sim 存储目录），生产一个不造。
//
// 覆盖（与 verify:wait-predicates 不重复：那边守跨页残留陷阱 / 卡片数==响应条数 / 0 条可读红 / 真跳转）：
//   ① 列表真值：空态 / 1 条 / 多条（≥30）、封面缺失占位、搜索命中与无结果、按 updated_at 排序、条数 chip。
//   ② 删除闭环四项：列表即时移除（DOM + GET /api/videos 双验）；分享码转 404「作品不存在或已删除」；
//      drop_layouts / video_shares 该 owner 该作品行清空（sqlite 直读 + GET /api/layouts 读路径 404）；
//      storage 对象删后重新列举（本地 sim 存储目录 walk，给出匹配式），如实记删 / 留。
//   ③ 二次确认文案：写误删不可恢复，禁现「可恢复」。
//   ④ 错误态：列表 500 / 中断 → 中文可读 + 重试按钮 + 无 NaN/undefined/Infinity；点重试后恢复列表。
//   ⑤ 失败分支：直接调 videos 处理函数 mock，drop_layouts / video_shares / 存储删除抛错时，
//      DELETE 仍返回 ok:true，且响应 warnings 带齐 layout/share/storage 三个 scope（P2-68 如实告知，不再静默吞）。
//   ⑥ 分页（P2-68）：62 夹具跨 50 线 → 服务端 total 真值、游标翻完 id 集合无重无漏、同 updated_at 成组不串；
//      前端首页 50、加载更多后全部到位、chip 与 total 逐字一致；第二页失败有可读面板 + 重试入口。
//   ⑦ 删除警告提示（P2-68）：mock DELETE 带三 scope warnings，前端非阻塞面板如实提示，禁现「彻底清除/已清理」。
//   ⑧ 规模：≥30 条下首屏到卡片渲染毫秒（3 次导航取中位）、无横向溢出；不做 FPS 仪表，卡顿如实标注。
// 用法：先 bun run dev，再 bun run verify:gallery。浏览器 / dev server 不可用明确 skip（不静默通过）。
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Database } from 'bun:sqlite'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { gotoReady, ROUTE } from '../review/nav.mjs'
import videosHandler from '../../functions/videos.ts'
import { cleanupVisitor } from '../review/cleanup.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const OUT_DIR = join(ROOT, 'output', 'p268')
const DB_PATH = join(ROOT, '.adep/data/project.sqlite')
const STORAGE_ROOT = join(ROOT, '.adep/sim/storage/local/videos')
mkdirSync(OUT_DIR, { recursive: true })

let fails = 0
const results = []
function ok(cond, msg, extra = '') {
  if (cond) console.log(`  ✓ ${msg}${extra ? `  ${extra}` : ''}`)
  else { fails++; console.error(`  ✗ ${msg}${extra ? `  ${extra}` : ''}`) }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const VKEY = 'music-reel-visitor-id'
const isListVideos = (url) => /\/api\/videos(\?|$)/.test(url) && !/\/api\/videos\/[^/?#]/.test(url)

function newVisitor(tag) {
  return `v_gallery_${tag}_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`
}

/** 经 HTTP 给指定访客造作品（草稿，不落音频）。返回 id 列表。
 *  P1（审计）：分批并发（默认 8 路）——同一真实 API、同一数据，不新增批量造数接口；
 *  按 titles 保序收集（ids[i] 仍对应 titles[i]，分页夹具的 ids.slice(48,53) 依赖此顺序）。
 *  微测 62 条：串行 3.67s → 并发 0.70s；全脚本 A/B 增益在噪声内，保留（安全无覆盖风险）。 */
async function seedVideos(visitorId, titles, concurrency = 8) {
  const headers = { 'content-type': 'application/json', 'x-visitor-id': visitorId }
  const jobs = titles.map((title) =>
    fetch(`${DEV_URL}/api/videos`, { method: 'POST', headers, body: JSON.stringify({ title }) })
      .then((x) => x.json())
      .catch((err) => { throw new Error(`造夹具作品失败（${title}）：${err?.message || err}`) }),
  )
  const ids = []
  for (let i = 0; i < jobs.length; i += concurrency) {
    const batch = await Promise.all(jobs.slice(i, i + concurrency))
    for (const r of batch) {
      if (!r?.video?.id) throw new Error('造夹具作品失败：' + JSON.stringify(r).slice(0, 160))
      ids.push(r.video.id)
    }
  }
  return ids
}

async function apiList(visitorId) {
  return (await fetch(`${DEV_URL}/api/videos`, { headers: { 'x-visitor-id': visitorId } }).then((r) => r.json())).videos || []
}

// P2-68：游标翻完全部页，返回 total / id 集合 / 页数 / 重复 id（用于无重无漏比对）
async function apiWalk(visitorId) {
  const ids = new Set()
  const dups = []
  let cursor = ''
  let total = -1
  let pages = 0
  for (let p = 0; p < 20; p++) {
    const q = new URLSearchParams()
    if (cursor) q.set('cursor', cursor)
    const r = await fetch(`${DEV_URL}/api/videos?${q}`, { headers: { 'x-visitor-id': visitorId } }).then((x) => x.json())
    total = r.total
    pages++
    for (const v of r.videos || []) {
      if (ids.has(v.id)) dups.push(v.id)
      ids.add(v.id)
    }
    cursor = r.nextCursor || ''
    if (!r.hasMore) break
  }
  return { total, ids, dups, pages }
}

function storageFilesFor(vid) {
  if (!existsSync(STORAGE_ROOT)) return []
  const esc = vid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^${esc}(\\.|-cover\\.|\\.res\\.part)`)
  return readdirSync(STORAGE_ROOT)
    .filter((n) => re.test(n))
    .map((name) => ({ name, size: statSync(join(STORAGE_ROOT, name)).size }))
}

function readDb() {
  if (!existsSync(DB_PATH)) return null
  return new Database(DB_PATH, { readonly: true })
}

async function main() {
  await assertDevServer()
  const browser = await launchBrowser()
  const visitors = []
  const evidence = { scenarios: {}, scale: {}, storage: {}, db: {}, errors: [] }

  try {
    // ============ ① 空态 ============
    console.log('\n== ① 空态：全新访客作品库为空 ==')
    {
      const vid = newVisitor('empty')
      visitors.push(vid)
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
      const page = await ctx.newPage()
      await ctx.addInitScript((p) => { try { localStorage.setItem(p.k, p.vid) } catch { } }, { k: VKEY, vid })
      await gotoReady(page, `${DEV_URL}/#/gallery`, { route: ROUTE.gallery })
      // 就绪信号取路由唯一的空态 h3（页面刚挂载、数据未回时卡片数天然为 0，不能拿 0 卡当就绪门槛）
      await page.waitForSelector('.empty-state h3', { timeout: 10000 })
      const cards = await page.locator('.g-card').count()
      const emptyTitle = await page.locator('.empty-state h3').innerText().catch(() => '')
      const hasError = await page.locator('.panel.error').count()
      ok(cards === 0, '空态卡片数 = 0', `cards=${cards}`)
      ok(/还没有作品/.test(emptyTitle), '空态提示「还没有作品」', emptyTitle.trim())
      ok(hasError === 0, '空态无错误面板')
      evidence.scenarios.empty = { cards, emptyTitle: emptyTitle.trim(), hasError }
      await ctx.close()
    }

    // ============ ② 列表真值：多条 / 占位 / 搜索 / 排序 / 规模 ============
    console.log('\n== ② 列表真值：31 条草稿 + 封面占位 + 搜索 + 排序 + 规模 ==')
    {
      const vid = newVisitor('list')
      visitors.push(vid)
      const titles = Array.from({ length: 31 }, (_, i) => `清单条目 ${String(i + 1).padStart(2, '0')}`)
      titles.push('搜索靶标 Alpha')
      const ids = await seedVideos(vid, titles)
      // 把第 1 条 updated_at 推晚，验证列表按 updated_at desc 排（与卡片显示日期一致）
      await fetch(`${DEV_URL}/api/videos/${ids[0]}`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-visitor-id': vid }, body: JSON.stringify({ title: '清单条目 01 晚编辑' }) })

      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
      const page = await ctx.newPage()
      await ctx.addInitScript((p) => { try { localStorage.setItem(p.k, p.vid) } catch { } }, { k: VKEY, vid })

      // 规模：3 次导航取中位 TTI（t0 → 卡片渲染就绪）
      const ttis = []
      for (let n = 0; n < 3; n++) {
        const t0 = Date.now()
        await gotoReady(page, `${DEV_URL}/#/gallery`, { route: ROUTE.gallery })
        await page.waitForFunction((m) => document.querySelectorAll('.g-card').length >= m, titles.length, { timeout: 15000 })
        ttis.push(Date.now() - t0)
      }
      ttis.sort((a, b) => a - b)
      const ttiMedian = ttis[1]
      evidence.scale.ttis = ttis
      evidence.scale.ttiMedianMs = ttiMedian
      evidence.scale.method = 'gotoReady 前记 t0，waitForFunction 等 .g-card 数 == 种子数；3 次导航取中位；冷启首跳含 dev bundle/引擎加载，warm 跳为纯列表渲染'
      evidence.scale.cards = titles.length

      const cards = await page.locator('.g-card').count()
      ok(cards === titles.length, `列表返回 ${titles.length} 条全部渲染`, `cards=${cards}`)
      const chip = await page.locator('.toolbar-count').innerText().catch(() => '')
      ok(new RegExp(`共 ${titles.length} 个作品`).test(chip), '条数 chip 与实际一致', chip.trim())

      // 封面缺失占位：草稿无 resultUrl/coverUrl → DraftThumb（.draft-thumb），无破损 img/video
      const firstCard = page.locator('.g-card').first()
      const hasDraftThumb = await firstCard.locator('.draft-thumb').count()
      const brokenMedia = await firstCard.locator('img[src], video[src]').count()
      ok(hasDraftThumb > 0, '无封面草稿渲染 DraftThumb 占位', `draft-thumb=${hasDraftThumb}`)
      ok(brokenMedia === 0, '占位卡片无未挂 src 的 img/video')

      // 排序：晚编辑那条排在最前（updated_at desc）
      const firstTitle = await page.locator('.g-card .title').first().innerText()
      ok(/晚编辑/.test(firstTitle), '晚编辑作品排在最前（updated_at desc）', firstTitle.trim())

      // 搜索命中
      await page.locator('.search-box input').fill('Alpha')
      await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 1, null, { timeout: 8000 })
      const hitCards = await page.locator('.g-card').count()
      const hitTitle = await page.locator('.g-card .title').first().innerText()
      ok(hitCards === 1 && /Alpha/.test(hitTitle), '搜索命中 1 条', `cards=${hitCards} ${hitTitle.trim()}`)
      // 搜索无结果
      await page.locator('.search-box input').fill('根本不存在的关键词')
      await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 0, null, { timeout: 8000 })
      const noResult = await page.locator('.empty-state h3').innerText().catch(() => '')
      ok(/没有匹配的作品/.test(noResult), '搜索无结果提示「没有匹配的作品」', noResult.trim())
      // 清除筛选恢复
      await page.locator('.empty-state button.ghost').click()
      await page.waitForFunction((m) => document.querySelectorAll('.g-card').length >= m, titles.length, { timeout: 8000 })

      // 横向溢出
      const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }))
      ok(overflow.sw <= overflow.iw, '≥30 条无横向溢出', `scrollWidth=${overflow.sw} innerWidth=${overflow.iw}`)
      // 滚动到底：卡片不丢失、无横向溢出；记录 scrollHeight 供规模复盘
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      await sleep(200)
      const atBottom = await page.evaluate(() => ({ sh: document.body.scrollHeight, cards: document.querySelectorAll('.g-card').length }))
      ok(atBottom.cards === titles.length, '滚动到底卡片不丢失', `cards=${atBottom.cards} scrollHeight=${atBottom.sh}`)
      await page.screenshot({ path: join(OUT_DIR, 'gallery-list-32.png'), fullPage: false })
      evidence.scenarios.list = { cards, titles: titles.length, ttiMedian, overflow, firstTitle: firstTitle.trim(), scrollHeight: atBottom.sh, viewport: 1440 }
      await ctx.close()
    }

    // ============ ③ 删除闭环四项 ============
    console.log('\n== ③ 删除闭环：列表移除 / 分享 404 / 布局与分享行清空 / 存储对象列举 ==')
    {
      const vid = newVisitor('del')
      visitors.push(vid)
      const headers = { 'content-type': 'application/json', 'x-visitor-id': vid }
      const [id] = await seedVideos(vid, ['闭环探测 · 待删除'])
      // 落一条布局结论 + 登记成片 + 写本地存储对象
      await fetch(`${DEV_URL}/api/layouts`, { method: 'PUT', headers, body: JSON.stringify({ key: `p267-layout-${id}`, videoId: id, seed: 1, version: 1, levelVersion: 1, configHash: 'p267hash' }) })
      await fetch(`${DEV_URL}/api/videos/${id}/result`, { method: 'POST', headers, body: JSON.stringify({ resultUrl: `videos/${id}.webm`, coverUrl: `videos/${id}-cover.jpg` }) })
      mkdirSync(STORAGE_ROOT, { recursive: true })
      writeFileSync(join(STORAGE_ROOT, `${id}.webm`), Buffer.alloc(128))
      writeFileSync(join(STORAGE_ROOT, `${id}-cover.jpg`), Buffer.alloc(64))
      // 开分享拿 code
      const sh = await fetch(`${DEV_URL}/api/share/open`, { method: 'POST', headers, body: JSON.stringify({ videoId: id }) }).then((r) => r.json())
      const code = sh.code
      ok(!!code, '删除前开启分享拿到 code', code || '')

      const db = readDb()
      const before = db
        ? {
            layouts: db.query('select count(*) c from drop_layouts where video_id=?').get(id).c,
            shares: db.query('select count(*) c from video_shares where video_id=?').get(id).c,
          }
        : null
      evidence.db.before = before
      evidence.storage.before = storageFilesFor(id)

      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
      const page = await ctx.newPage()
      await ctx.addInitScript((p) => { try { localStorage.setItem(p.k, p.vid) } catch { } }, { k: VKEY, vid })
      await gotoReady(page, `${DEV_URL}/#/gallery`, { route: ROUTE.gallery })
      await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 1, null, { timeout: 10000 })

      // ③-a 确认文案：不可恢复，禁现「可恢复」
      await page.locator('.g-card .actions .del').click()
      await page.waitForSelector('.modal-card[role=dialog]', { timeout: 5000 })
      const dlg = await page.locator('.modal-card[role=dialog]').innerText()
      ok(/无法恢复/.test(dlg), '确认弹窗写明误删无法恢复', dlg.replace(/\s+/g, ' ').trim())
      ok(!/可恢复/.test(dlg), '确认弹窗不出现「可恢复」字样')

      // ③-b 确认删除
      await page.locator('.modal-card[role=dialog] .danger-solid').click()
      await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 0, null, { timeout: 10000 })

      // ① 列表即时移除：DOM 双验 + GET /api/videos
      const domCards = await page.locator('.g-card').count()
      const afterList = await apiList(vid)
      ok(domCards === 0 && !afterList.some((x) => x.id === id), '删除后列表即时移除（DOM + GET /api/videos）', `dom=${domCards} api=${afterList.length}`)

      // ② 分享码转 404 + 文案
      const shareRes = await fetch(`${DEV_URL}/api/share/${code}`)
      const shareBody = await shareRes.text()
      ok(shareRes.status === 404 && /作品不存在或已删除/.test(shareBody), '分享码转 404「作品不存在或已删除」', `HTTP ${shareRes.status}`)

      // ③ drop_layouts / video_shares 行清空（sqlite 直读 + 读路径 404）
      const after = db
        ? {
            layouts: db.query('select count(*) c from drop_layouts where video_id=?').get(id).c,
            shares: db.query('select count(*) c from video_shares where video_id=?').get(id).c,
          }
        : null
      evidence.db.after = after
      ok(after && after.layouts === 0, 'drop_layouts 该 owner 该作品行清空', `layouts=${before?.layouts}→${after?.layouts}`)
      ok(after && after.shares === 0, 'video_shares 该 owner 该作品行清空', `shares=${before?.shares}→${after?.shares}`)
      const layGet = await fetch(`${DEV_URL}/api/layouts?key=p267-layout-${id}&videoId=${id}`, { headers: { 'x-visitor-id': vid } })
      ok(layGet.status === 404, 'GET /api/layouts 读路径 404（作品行已删）', `HTTP ${layGet.status}`)

      // ④ storage 对象删后重新列举（本地 sim 目录 walk，匹配式 <id>.webm / <id>-cover.jpg / <id>.res.part*）
      const storageAfter = storageFilesFor(id)
      evidence.storage.after = storageAfter
      ok(storageAfter.length === 0, '存储对象已删（列举 0 命中）', `残留=${storageAfter.map((f) => f.name).join(',') || '无'}`)
      if (db) db.close()
      await ctx.close()
    }

    // ============ ④ 错误态：500 / 中断 → 中文可读 + 重试恢复 ============
    console.log('\n== ④ 错误态：列表 500 / 中断 → 可读面板 + 重试按钮 + 恢复 ==')
    {
      const vid = newVisitor('err')
      visitors.push(vid)
      // 先造 2 条夹具，作为「重试后恢复」的实到位证据（空访客不能拿来当恢复证明）
      await seedVideos(vid, ['重试靶标 A', '重试靶标 B'])
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
      const page = await ctx.newPage()
      await ctx.addInitScript((p) => { try { localStorage.setItem(p.k, p.vid) } catch { } }, { k: VKEY, vid })

      const isList = (url) => isListVideos(url)
      let listReqs = 0
      page.on('request', (r) => { if (isList(r.url())) listReqs++ })
      // 500 注入
      await page.route('**/api/videos**', (route) => {
        if (isList(route.request().url())) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'INTERNAL' }) })
        return route.continue()
      })
      await gotoReady(page, `${DEV_URL}/#/gallery`, { route: ROUTE.gallery })
      await page.waitForSelector('.panel.error', { timeout: 10000 })
      const errText = await page.locator('.panel.error').innerText()
      const retryDisabled = await page.locator('.panel.error button').getAttribute('disabled')
      ok(/服务暂时不可用|请求超时|网络开小差|稍后重试/.test(errText), '500 错误面板中文可读', errText.replace(/\s+/g, ' ').trim().slice(0, 80))
      ok(!/NaN|undefined|Infinity/.test(errText), '错误文案无 NaN/undefined/Infinity')
      ok(retryDisabled === null, '重试按钮未 disabled 卡死', `disabled=${retryDisabled}`)
      const cardsOnError = await page.locator('.g-card').count()
      const warnOnError = await page.locator('.panel.warn').count()
      const emptyOnError = await page.locator('.panel.empty-state').count()
      const gridOnError = await page.locator('.gallery-grid').count()
      // 红的情形：错误态与列表/空态/警告同框（v-if/v-else-if 链被打断，loaded 分支跟着错误态一起渲染）
      ok(
        cardsOnError === 0 && warnOnError === 0 && emptyOnError === 0 && gridOnError === 0,
        '错误态只出错误面板（卡片/警告/空态/网格 均为 0）',
        `cards=${cardsOnError} warn=${warnOnError} empty=${emptyOnError} grid=${gridOnError}`,
      )

      // 撤掉 500，点重试；等卡片实到位（DOM）后逐项断言
      const reqsBeforeRetry = listReqs
      await page.unroute('**/api/videos**')
      await page.route('**/api/videos**', (route) => (isList(route.request().url()) ? route.continue() : route.continue()))
      await page.locator('.panel.error button').click()
      await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 2, null, { timeout: 10000 })
      const cards = await page.locator('.g-card').count()
      const chip = await page.locator('.toolbar-count').innerText().catch(() => '')
      const errPanels = await page.locator('.panel.error').count()
      ok(cards === 2, '重试后 2 条夹具实到位（DOM 卡片数）', `cards=${cards}`)
      ok(/共 2 个作品/.test(chip), '条数 chip 显示「共 2 个作品」', chip.trim())
      ok(errPanels === 0, '错误面板计数 = 0（locator count）', `panels=${errPanels}`)
      ok(listReqs > reqsBeforeRetry && listReqs >= 2, '重试后重新请求了列表接口', `listReqs=${listReqs} before=${reqsBeforeRetry}`)
      await ctx.close()
    }

    // ④-b 网络中断（abort）→ 中文网络/超时可读面板
    {
      const vid = newVisitor('neterr')
      visitors.push(vid)
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
      const page = await ctx.newPage()
      await ctx.addInitScript((p) => { try { localStorage.setItem(p.k, p.vid) } catch { } }, { k: VKEY, vid })
      await page.route('**/api/videos**', (route) => (isListVideos(route.request().url()) ? route.abort() : route.continue()))
      await gotoReady(page, `${DEV_URL}/#/gallery`, { route: ROUTE.gallery })
      await page.waitForSelector('.panel.error', { timeout: 10000 })
      const netText = await page.locator('.panel.error').innerText()
      ok(/网络开小差|请求超时|稍后重试/.test(netText), '中断错误面板中文可读', netText.replace(/\s+/g, ' ').trim().slice(0, 80))
      ok(!/NaN|undefined|Infinity/.test(netText), '中断文案无 NaN/undefined/Infinity')
      await ctx.close()
    }

    // ============ ⑤ 失败分支（直接调处理函数 mock）：级联抛错不阻断 DELETE ============
    console.log('\n== ⑤ 失败分支：布局 / 分享行 / 存储删除抛错 → DELETE 仍 ok:true（best-effort 静默吞） ==')
    {
      const throwers = { drop_layouts: true, video_shares: true, storage: true }
      const mockTable = (name) => {
        const chain = {
          where: () => chain,
          first: async () => (name === 'videos' ? { id: 'mock_id', visitor_id: 'owner12345678', result_url: null, cover_url: null, result_parts_json: null } : null),
          get: async () => { if (throwers.video_shares && name === 'video_shares') throw new Error('mock shares get down'); return [] },
          delete: async () => { if (throwers.drop_layouts && name === 'drop_layouts') throw new Error('mock layouts delete down') },
          update: async () => {},
          insert: async () => {},
        }
        return chain
      }
      const mockCtx = {
        method: 'DELETE',
        path: '/api/videos/mock_id',
        query: {},
        headers: { 'x-visitor-id': 'owner12345678' },
        body: {},
        env: {},
        cloud: {
          db: { table: (name) => mockTable(name) },
          storage: { list: async () => { throw new Error('mock storage list down') }, remove: async () => { throw new Error('mock storage remove down') } },
        },
      }
      let res
      let threw = false
      try { res = await videosHandler(mockCtx) } catch (e) { threw = true; res = { error: e.message } }
      ok(!threw && res?.ok === true, '级联三处抛错时 DELETE 仍返回 ok:true、不抛异常', `ok=${res?.ok}`)
      const warnScopes = (res?.warnings || []).map((w) => w.scope)
      // P2-68：三处失败必须各自进 warnings；红的情形：某条 catch 吞掉未收集、或响应丢 warnings 字段
      ok(res?.ok === true && warnScopes.length === 3, '三处失败都进响应 warnings（layout/share/storage 齐全）', `scopes=${warnScopes.join(',')}`)
      ok(['layout', 'share', 'storage'].every((s) => warnScopes.includes(s)), 'warnings 覆盖 layout / share / storage 三个 scope', '')
      evidence.scenarios.failureBranch = { threw, ok: res?.ok === true, warnings: res?.warnings || [], note: 'drop_layouts / video_shares / 存储删除各自 catch 收集 warnings；作品行删除成功不阻断响应，前端非阻塞如实告知。' }
    }

    // ============ ⑥ 分页（P2-68）：62 条跨 50 线 → total 真值 / 游标无重无漏 / 同 updated_at 成组 / 前端加载更多 ============
    console.log('\n== ⑥ 分页：62 条跨 50 线 + 同 updated_at 成组 + 前端加载更多 + 第二页失败重试 ==')
    {
      const vid = newVisitor('page')
      visitors.push(vid)
      const titles = Array.from({ length: 62 }, (_, i) => `分页条目 ${String(i + 1).padStart(2, '0')}`)
      const ids = await seedVideos(vid, titles)
      // 造夹具（非产品路径）：显式排时间轴，让「同一毫秒的 5 条」正好压在 50 条分页线上
      // —— 前 48 条严格更新、第 49–53 名共用同一 updated_at、其后 9 条更旧。
      // 这样第 1 页末位与第 2 页首位同 ts，去掉 id tiebreak 就必然漏 2 条（这才是能红的夹具）。
      // 走本地 sim 库直写，仅测试夹具用；产品代码永远走 now()。
      const baseTs = Date.now() - 3600_000
      const pinnedTs = baseTs - 48 * 1000
      const pinnedIds = ids.slice(48, 53)
      {
        const wdb = new Database(DB_PATH)
        try {
          const st = wdb.query('update videos set updated_at = ? where id = ?')
          ids.forEach((id, i) => {
            const ts = i < 48 ? baseTs - i * 1000 : i < 53 ? pinnedTs : pinnedTs - (i - 52) * 1000
            st.run(ts, id)
          })
        } finally { wdb.close() }
      }
      const tsCount = (() => {
        const rdb = readDb()
        if (!rdb) return null
        try { return rdb.query('select count(*) c from videos where visitor_id = ? and updated_at = ?').get(vid, pinnedTs).c } finally { rdb.close() }
      })()
      // 边界自检：第 1 页 50 条里应刚好含该组 2 条（第 49、50 名），剩 3 条落在第 2 页
      const boundary = (() => {
        const rdb = readDb()
        if (!rdb) return null
        try {
          const rows = rdb.query('select id from videos where visitor_id = ? order by updated_at desc, id desc limit 50').all(vid)
          return rows.filter((r) => pinnedIds.includes(r.id)).length
        } finally { rdb.close() }
      })()

      const walk = await apiWalk(vid)
      // 红的情形：total 被 limit 截断成 50、或分页把同 ts 组丢弃/重复
      ok(walk.total === 62, '服务端 total === 62（不受 limit 影响）', `total=${walk.total}`)
      ok(tsCount === 5, '同 updated_at 成组夹具就位（5 条同一毫秒）', `tsCount=${tsCount}`)
      // 红的情形：夹具没压在分页线上（组全落在第 1 页或全在第 2 页）→ 后面的「同 ts 不丢」变成恒真，必须挡在门口
      ok(boundary === 2, '同 ts 组确实跨在 50 条分页线上（首屏含 2 条）', `firstPagePinned=${boundary}`)
      ok(walk.pages >= 2, '跨 50 线确实需要 ≥2 页', `pages=${walk.pages}`)
      ok(walk.dups.length === 0, '游标翻页无重复 id', `dups=${walk.dups.slice(0, 5).join(',') || '无'}`)
      const missing = ids.filter((id) => !walk.ids.has(id))
      // 红的情形：任一条夹具没被任何一页返回（漏项），或返回了非本访客的行
      ok(missing.length === 0 && walk.ids.size === ids.length, '游标翻完 id 集合与夹具逐字相等（无漏项）', `missing=${missing.length} ids=${walk.ids.size}/${ids.length}`)
      const pinnedSeen = pinnedIds.filter((id) => walk.ids.has(id)).length
      ok(pinnedSeen === pinnedIds.length, '同 updated_at 成组跨页不丢（5/5 全在其中）', `pinned=${pinnedSeen}/${pinnedIds.length}`)
      evidence.scenarios.pagination = { total: walk.total, pages: walk.pages, dups: walk.dups.length, missing: missing.length, pinnedTs, tsCount, boundary, pinnedSeen }

      // 前端：首屏 50 → 加载更多 → 62；chip 报总数
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
      const page = await ctx.newPage()
      await ctx.addInitScript((p) => { try { localStorage.setItem(p.k, p.vid) } catch { } }, { k: VKEY, vid })
      await gotoReady(page, `${DEV_URL}/#/gallery`, { route: ROUTE.gallery })
      await page.waitForFunction((m) => document.querySelectorAll('.g-card').length === m, 50, { timeout: 15000 })
      const firstPage = await page.locator('.g-card').count()
      const chipText = await page.locator('.toolbar-count').innerText()
      ok(firstPage === 50, '首屏只加载一页（50 张）', `cards=${firstPage}`)
      // 红的情形：chip 报的是已加载条数（50）而不是服务端总数（62）
      ok(/共 62 个作品/.test(chipText), 'chip 报服务端真实总数（共 62 个作品）', chipText.trim())
      await page.locator('.gallery-more button.btn.ghost').first().click()
      await page.waitForFunction((m) => document.querySelectorAll('.g-card').length === m, 62, { timeout: 15000 })
      const allCards = await page.locator('.g-card').count()
      ok(allCards === 62, '点「加载更多」后 62 张全到位', `cards=${allCards}`)
      const moreGone = await page.locator('.gallery-more').count()
      ok(moreGone === 0, '全部加载完后「加载更多」区消失', `moreBlocks=${moreGone}`)
      // 筛选态 chip：命中数与总数并存
      await page.locator('.search-box input').fill('分页条目 62')
      await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 1, null, { timeout: 8000 })
      const filteredChip = await page.locator('.toolbar-count').innerText()
      // 红的情形：筛选态仍只报总数（看不到命中数）
      ok(/筛选 1 个（共 62）/.test(filteredChip), '筛选态 chip 同时给命中数与总数', filteredChip.trim())
      await page.locator('.search-box input').fill('')
      await page.waitForFunction((m) => document.querySelectorAll('.g-card').length === m, 62, { timeout: 8000 })
      await ctx.close()

      // 第二页失败：cursor 请求 500 → 可读面板 + 剩余条数 + 重试可恢复
      const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
      const page2 = await ctx2.newPage()
      await ctx2.addInitScript((p) => { try { localStorage.setItem(p.k, p.vid) } catch { } }, { k: VKEY, vid })
      const isCursorReq = (u) => isListVideos(u) && /[?&]cursor=/.test(u)
      await page2.route('**/api/videos**', (route) => {
        if (isCursorReq(route.request().url())) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'INTERNAL' }) })
        return route.continue()
      })
      await gotoReady(page2, `${DEV_URL}/#/gallery`, { route: ROUTE.gallery })
      await page2.waitForFunction((m) => document.querySelectorAll('.g-card').length === m, 50, { timeout: 15000 })
      await page2.locator('.gallery-more button.btn.ghost').first().click()
      await page2.waitForSelector('.gallery-more .panel.error', { timeout: 10000 })
      const moreErrText = await page2.locator('.gallery-more .panel.error').innerText()
      const cardsAfterFail = await page2.locator('.g-card').count()
      const errDirty = /NaN|undefined|Infinity/.test(moreErrText)
      // 红的情形：失败后把 50 张当成全部（无提示）、或提示里没有剩余条数、或脏文本
      ok(/还有 12 个作品没加载出来/.test(moreErrText), '分页失败明确「还有 12 个没加载出来」', moreErrText.replace(/\s+/g, ' ').trim().slice(0, 80))
      ok(cardsAfterFail === 50, '分页失败时已加载的 50 张仍在', `cards=${cardsAfterFail}`)
      ok(!errDirty, '分页失败文案无 NaN/undefined/Infinity')
      await page2.unroute('**/api/videos**')
      await page2.route('**/api/videos**', (route) => route.continue())
      await page2.locator('.gallery-more .panel.error button').click()
      await page2.waitForFunction((m) => document.querySelectorAll('.g-card').length === m, 62, { timeout: 15000 })
      const cardsAfterRetry = await page2.locator('.g-card').count()
      ok(cardsAfterRetry === 62, '点重试后补齐 62 张', `cards=${cardsAfterRetry}`)
      evidence.scenarios.paginationFail = { moreErrText: moreErrText.replace(/\s+/g, ' ').trim(), cardsAfterFail, cardsAfterRetry }
      await ctx2.close()
    }

    // ============ ⑦ 删除警告提示（P2-68）：三 scope warnings → 前端非阻塞如实告知 ============
    console.log('\n== ⑦ 删除警告：DELETE 带三 scope warnings → 面板如实提示（禁「彻底」） ==')
    {
      const vid = newVisitor('warn')
      visitors.push(vid)
      const [id] = await seedVideos(vid, ['警告探测 · 待删除', '警告探测 · 保留'])
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
      const page = await ctx.newPage()
      await ctx.addInitScript((p) => { try { localStorage.setItem(p.k, p.vid) } catch { } }, { k: VKEY, vid })
      // 注入 DELETE 响应：作品行已删（ok:true）+ 三处清理失败告警。产品路径由 ⑤ 的 mock 反证覆盖。
      await page.route('**/api/videos/**', (route) => {
        if (route.request().method() !== 'DELETE') return route.continue()
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, warnings: [{ scope: 'layout', code: 'LAYOUT_CLEAN_FAILED' }, { scope: 'share', code: 'SHARE_CLEAN_FAILED' }, { scope: 'storage', code: 'STORAGE_CLEAN_FAILED' }] }),
        })
      })
      await gotoReady(page, `${DEV_URL}/#/gallery`, { route: ROUTE.gallery })
      await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 2, null, { timeout: 10000 })
      await page.locator('.g-card').first().locator('.actions .del').click()
      await page.waitForSelector('.modal-card[role=dialog]', { timeout: 5000 })
      await page.locator('.modal-card[role=dialog] .danger-solid').click()
      await page.waitForSelector('.panel.warn', { timeout: 10000 })
      const warnText = await page.locator('.panel.warn').innerText()
      const cardsWithWarn = await page.locator('.g-card').count()
      // 红的情形：警告面板把 loaded 分支吞掉（v-else-if 链断）→ 列表整块消失、卡片 0 张
      ok(cardsWithWarn > 0, '警告面板出现时列表仍在（v-else-if 链未被插入元素打断）', `cards=${cardsWithWarn}`)
      // 红的情形：文案写「彻底清除 / 已清理」、或漏掉 scope 名、或面板根本没出现
      ok(/作品已删除/.test(warnText) && /清理失败/.test(warnText), '警告面板如实说明「作品已删除 + 部分清理失败」', warnText.replace(/\s+/g, ' ').trim().slice(0, 90))
      ok(/布局缓存/.test(warnText) && /分享记录/.test(warnText) && /存储文件/.test(warnText), '三个 scope 都以中文名露出', '')
      ok(!/彻底|已清理/.test(warnText), '文案不含「彻底」「已清理」', '')
      ok(/定期回收/.test(warnText), '写明后续由定期回收处理', '')
      await page.locator('.panel.warn button').click()
      await page.waitForFunction(() => !document.querySelector('.panel.warn'), null, { timeout: 5000 })
      const warnAfterClose = await page.locator('.panel.warn').count()
      // 红的情形：点「知道了」后面板仍在（count 仍为 1）
      ok(warnAfterClose === 0, '「知道了」关闭警告面板（locator count === 0）', `panels=${warnAfterClose}`)
      evidence.scenarios.deleteWarning = { warnText: warnText.replace(/\s+/g, ' ').trim() }
      await page.unroute('**/api/videos/**')
      await ctx.close()
    }
  } finally {
    for (const v of visitors) {
      const c = await cleanupVisitor(DEV_URL, v).catch(() => ({ failed: ['cleanup'] }))
      if (c.failed?.length) evidence.errors.push(`${v}: ${c.failed.join(',')}`)
    }
    await browser.close()
  }

  writeFileSync(join(OUT_DIR, 'gallery.json'), JSON.stringify(evidence, null, 2))
  console.log('\n规模（≥30 条）：TTI 中位 =', evidence.scale.ttiMedianMs, 'ms；逐次 =', evidence.scale.ttis?.join(' / '), 'ms')
  if (fails) { console.error(`\n✗ verify:gallery 失败 ${fails} 项`); process.exit(1) }
  console.log('\n✓ verify:gallery 全部通过')
}

try {
  await main()
} catch (e) {
  if (/未找到 Chrome|playwright|browser|连不上开发服务器/i.test(e.message)) {
    console.log(`\n· skip：无可用浏览器 / dev server 未起（${e.message}）；未跑本门禁不算通过`)
    process.exit(0)
  }
  console.error('\n✗ verify:gallery 失败：', e.message)
  process.exit(1)
}
