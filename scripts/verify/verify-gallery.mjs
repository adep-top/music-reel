// P2-67 作品库（Gallery）全生命周期 + 长期规模数据健康 · 常驻门禁（verify:gallery）。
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
//      DELETE 仍返回 ok:true（三处 catch 只 console.warn，不阻断、列表照样消失——如实记为静默 best-effort）。
//   ⑥ 规模：≥30 条下首屏到卡片渲染毫秒（3 次导航取中位）、无横向溢出；不做 FPS 仪表，卡顿如实标注。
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
const OUT_DIR = join(ROOT, 'output', 'p267')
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

/** 经 HTTP 给指定访客造作品（草稿，不落音频）。返回 id 列表。 */
async function seedVideos(visitorId, titles) {
  const headers = { 'content-type': 'application/json', 'x-visitor-id': visitorId }
  const ids = []
  for (const title of titles) {
    const r = await fetch(`${DEV_URL}/api/videos`, { method: 'POST', headers, body: JSON.stringify({ title }) }).then((x) => x.json())
    if (!r?.video?.id) throw new Error('造夹具作品失败：' + JSON.stringify(r).slice(0, 160))
    ids.push(r.video.id)
  }
  return ids
}

async function apiList(visitorId) {
  return (await fetch(`${DEV_URL}/api/videos`, { headers: { 'x-visitor-id': visitorId } }).then((r) => r.json())).videos || []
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
      evidence.scenarios.failureBranch = { threw, ok: res?.ok === true, note: 'drop_layouts / video_shares / 存储删除各自 catch 只 console.warn，列表照样移除；失败不阻断响应。' }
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
