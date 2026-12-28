// P2-83 作品库批量删除门禁（verify:gallery-batch）：
//   ① 静态结构：后端单删/批删共用级联清理、前端批量条/复选/确认/进度/诚实汇总；
//   ② 后端接口：400 校验、跨访客归属隔离（不动他人行）、重复 id 幂等、级联三 scope warnings、
//      部分失败明细、删除行失败不误报 deleted；
//   ③ 浏览器真链路：勾选删除 / 全选 + 跨 10 条分批 / 筛选态全选 / 级联与清理告警 / 失败保留 /
//      移动端无横向溢出。
// 用法：先 bun run dev，再 bun run verify:gallery-batch。浏览器/dev server 不可用明确 skip。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { gotoReady, ROUTE } from '../review/nav.mjs'
import videosHandler from '../../functions/videos.ts'
import { cleanupVisitor } from '../review/cleanup.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const OUT_DIR = join(ROOT, 'output', 'p283')
mkdirSync(OUT_DIR, { recursive: true })

let fails = 0
const results = []
function ok(cond, msg, extra = '') {
  if (cond) console.log(`  ✓ ${msg}${extra ? `  ${extra}` : ''}`)
  else { fails++; console.error(`  ✗ ${msg}${extra ? `  ${extra}` : ''}`) }
  results.push({ ok: !!cond, msg, extra })
}
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const VKEY = 'music-reel-visitor-id'
const newVisitor = (tag) => `v_batch_${tag}_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`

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
async function apiBatch(visitorId, ids) {
  const r = await fetch(`${DEV_URL}/api/videos/batch-delete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-visitor-id': visitorId },
    body: JSON.stringify({ ids }),
  })
  return { status: r.status, body: await r.json() }
}
async function newContext(browser, vid, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, locale: 'zh-CN' })
  const page = await ctx.newPage()
  await ctx.addInitScript((p) => { try { localStorage.setItem(p.k, p.vid) } catch { } }, { k: VKEY, vid })
  return { ctx, page }
}

function staticChecks() {
  console.log('\n== ① 静态结构与口径 ==')
  const vue = read('web/src/pages/Gallery.vue')
  const api = read('web/src/api.js')
  const fn = read('functions/videos.ts')
  ok(fn.includes("action === 'batch-delete'") && fn.includes('MAX_BATCH_DELETE = 20'), '后端提供 POST /api/videos/batch-delete 且限制单批 ≤20')
  ok(fn.includes('async function deleteVideoCascade') && fn.includes('deleteVideoCascade(ctx, db, existing, owner)'), '单删与批删共用 deleteVideoCascade，不另写一套级联逻辑')
  ok(fn.includes('ownedRow(vid)') && fn.includes("code: 'NOT_FOUND'") && fn.includes("code: 'INVALID_ID'"), '逐条归属校验，非法/不属于本人的 id 进 failed 明细')
  ok(fn.includes('warnings.push({ id: vid, ...w })') && fn.includes("console.warn('[videos] batch delete failed'"), '批量告警带作品 id，删除异常结构化记录')
  ok(api.includes("batchDelete: (ids) => request('videos/batch-delete'"), 'api.videos.batchDelete 封装到位')
  ok(vue.includes('const BATCH_CHUNK = 10') && vue.includes('api.videos.batchDelete(chunk)'), '前端按 10 条一批串行删除')
  ok(vue.includes('data-testid="batch-toggle"') && vue.includes('data-testid="batch-bar"') && vue.includes('data-testid="batch-select-all"') && vue.includes('data-testid="batch-delete-btn"'), '批量管理入口、全选与删除按钮齐备')
  ok(vue.includes('全选当前筛选') && vue.includes('另有 {{ remainingCount }} 个未加载'), '全选范围诚实限定当前筛选已加载项')
  const confirmBlock = vue.slice(vue.indexOf('const dialogMessage'), vue.indexOf('const batchProgressPct'))
  const summaryBlock = vue.slice(vue.indexOf('data-testid="batch-summary"'), vue.indexOf('<!-- 空仓 -->'))
  const uiText = confirmBlock + summaryBlock
  ok(/删除后无法恢复/.test(uiText) && !/可恢复/.test(uiText) && !/彻底/.test(uiText) && !/已清理/.test(uiText), '批量删除确认与汇总禁「可恢复/彻底/已清理」')
  ok(vue.includes('agg.failed.push') && vue.includes('videos.value = videos.value.filter'), '整批失败记入 failed，仅按真实 deleted 移除卡片')
}

async function backendChecks() {
  console.log('\n== ② 后端接口：校验 / 归属隔离 / 级联告警 / 部分失败 ==')
  const owner = newVisitor('backend')
  const other = newVisitor('other')
  const ids = await seedVideos(owner, ['后端 A', '后端 B', '后端 C'])
  const foreignIds = await seedVideos(other, ['别人的作品'])
  const headers = { 'content-type': 'application/json', 'x-visitor-id': owner }

  const bad = await fetch(`${DEV_URL}/api/videos/batch-delete`, { method: 'POST', headers, body: JSON.stringify({}) })
  ok(bad.status === 400 && (await bad.json()).error === 'BAD_IDS', '缺少 ids 返回 400 BAD_IDS')
  const tooMany = await apiBatch(owner, Array.from({ length: 21 }, (_, i) => `id_${String(i).padStart(20, '0')}`))
  ok(tooMany.status === 400 && tooMany.body.error === 'TOO_MANY_IDS', '超过 20 条返回 400 TOO_MANY_IDS')

  const cross = await apiBatch(owner, [...foreignIds, 'bad!id', ids[0], ids[0]])
  ok(cross.status === 200 && cross.body.deleted.length === 1 && cross.body.deleted[0] === ids[0], '跨访客/非法 id 被拒，本人合法 id 正常删除', JSON.stringify(cross.body.failed))
  ok(cross.body.failed.some((f) => f.code === 'NOT_FOUND') && cross.body.failed.some((f) => f.code === 'INVALID_ID'), 'failed 明细给出 NOT_FOUND / INVALID_ID')
  ok((await apiList(other)).some((v) => v.id === foreignIds[0]), '他人作品行未被触碰')
  ok(cross.body.deleted.filter((x) => x === ids[0]).length === 1, '重复 id 幂等去重，只计一次删除')

  // 级联清理告警（mock 三处抛错）：作品行删除成功照旧进 deleted，三 scope 告警带 id
  const throwers = { drop_layouts: true, video_shares: true, storage: true }
  const mockTable = (name) => {
    const chain = {
      where: () => chain,
      first: async () => (name === 'videos' ? { id: 'mock_batch', visitor_id: 'owner12345678', result_url: null, cover_url: null, result_parts_json: null } : null),
      get: async () => { if (throwers.video_shares && name === 'video_shares') throw new Error('mock shares get down'); return [] },
      delete: async () => { if (throwers.drop_layouts && name === 'drop_layouts') throw new Error('mock layouts delete down') },
      update: async () => {},
      insert: async () => {},
    }
    return chain
  }
  const mockCtx = {
    method: 'POST', path: '/api/videos/batch-delete', query: {},
    headers: { 'x-visitor-id': 'owner12345678' }, body: { ids: ['mock_batch'] }, env: {},
    cloud: {
      db: { table: (name) => mockTable(name) },
      storage: { list: async () => { throw new Error('mock storage list down') }, remove: async () => { throw new Error('mock storage remove down') } },
    },
  }
  const mr = await videosHandler(mockCtx)
  ok(mr?.ok === true && mr.deleted?.length === 1 && mr.failed?.length === 0, '级联三处抛错时作品行删除照旧进 deleted、不抛异常')
  const scopes = (mr?.warnings || []).map((w) => w.scope)
  ok(['layout', 'share', 'storage'].every((s) => scopes.includes(s)) && mr.warnings.every((w) => w.id === 'mock_batch'), 'warnings 覆盖三 scope 且逐条带 id', scopes.join(','))

  // 删除行本身失败：不进 deleted，进 failed
  const failRowCtx = {
    ...mockCtx,
    cloud: {
      db: {
        table: (name) => ({
          where: () => ({
            where: () => ({ first: async () => (name === 'videos' ? { id: 'mock_batch' } : null), delete: async () => { if (name === 'videos') throw new Error('db down') } }),
            first: async () => (name === 'videos' ? { id: 'mock_batch', visitor_id: 'owner12345678' } : null),
            delete: async () => {},
            get: async () => [],
          }),
        }),
      },
      storage: { list: async () => [], remove: async () => {} },
    },
  }
  const fr = await videosHandler(failRowCtx)
  ok(fr?.ok === true && fr.deleted?.length === 0 && fr.failed?.[0]?.code === 'DELETE_FAILED', '作品行删除失败不误报 deleted，进 failed:DELETE_FAILED')

  await cleanupVisitor(DEV_URL, owner)
  await cleanupVisitor(DEV_URL, other)
}

async function browserChecks(browser) {
  console.log('\n== ③ 浏览器：勾选 / 分批 / 全选 / 筛选 / 告警 / 失败 / 移动端 ==')
  const evidence = {}
  // ③-a 勾选 2 条 + 确认文案 + 级联清理闭环
  {
    const vid = newVisitor('pick')
    const ids = await seedVideos(vid, ['批量 A', '批量 B', '保留 C'])
    const { ctx, page } = await newContext(browser, vid)
    await gotoReady(page, `${DEV_URL}/#/gallery`, { route: ROUTE.gallery })
    await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 3, null, { timeout: 10000 })
    await page.locator('[data-testid=batch-toggle]').click()
    await page.waitForSelector('[data-testid=batch-bar]')
    ok(await page.locator('[data-testid=batch-card]').count() === 3, '批量模式为每张卡片显示复选框')
    const cardTitles = await page.locator('[data-testid=batch-card] .title').allInnerTexts()
    await page.locator('[data-testid=batch-card]').nth(0).locator('.g-check input').check()
    await page.locator('[data-testid=batch-card]').nth(1).click()
    ok(/已选 2 个/.test(await page.locator('[data-testid=batch-selected-count]').innerText()), '勾选与点卡片都能选中，计数实时更新')
    await page.screenshot({ path: join(OUT_DIR, 'batch-mode.png'), fullPage: false })
    await page.locator('[data-testid=batch-delete-btn]').click()
    await page.waitForSelector('.modal-card[role=dialog]')
    const dlg = await page.locator('.modal-card[role=dialog]').innerText()
    ok(/已选 2 个作品/.test(dlg) && /无法恢复/.test(dlg) && !/可恢复/.test(dlg), '批量确认弹窗写明数量与不可恢复')
    await page.waitForTimeout(250) // 等弹层过渡完成再截图
    await page.screenshot({ path: join(OUT_DIR, 'batch-confirm.png'), fullPage: false })
    await page.locator('.modal-card[role=dialog] .danger-solid').click()
    await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 1, null, { timeout: 15000 })
    const after = await apiList(vid)
    ok(after.length === 1 && after[0].title === cardTitles[2], '勾选的 2 条真删（DOM + GET /api/videos 双验），未选保留', `left=${after[0]?.title || '无'}`)
    ok(/共 1 个作品/.test(await page.locator('.toolbar-count').innerText()), '删除后 chip 总数随服务端同步')
    await ctx.close()
    await cleanupVisitor(DEV_URL, vid)
  }

  // ③-b 12 条全选 → 跨 10 条分批（10 + 2），删空并显示诚实汇总
  {
    const vid = newVisitor('chunks')
    await seedVideos(vid, Array.from({ length: 12 }, (_, i) => `分批条目 ${i + 1}`))
    const { ctx, page } = await newContext(browser, vid)
    const batches = []
    page.on('request', (r) => { if (/\/api\/videos\/batch-delete$/.test(r.url())) { try { batches.push(JSON.parse(r.postData() || '{}').ids?.length || 0) } catch { } } })
    await gotoReady(page, `${DEV_URL}/#/gallery`, { route: ROUTE.gallery })
    await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 12, null, { timeout: 10000 })
    await page.locator('[data-testid=batch-toggle]').click()
    await page.locator('[data-testid=batch-select-all]').check()
    ok(/已选 12 个/.test(await page.locator('[data-testid=batch-selected-count]').innerText()), '全选当前筛选命中全部 12 条')
    await page.locator('[data-testid=batch-delete-btn]').click()
    await page.locator('.modal-card[role=dialog] .danger-solid').click()
    await page.waitForSelector('[data-testid=batch-summary]', { timeout: 20000 })
    const summary = await page.locator('[data-testid=batch-summary]').innerText()
    ok(batches.join(',') === '10,2', '12 条按 10 + 2 两批串行发送', `batches=${batches.join(',')}`)
    ok(/已删除 12 个作品/.test(summary) && !/彻底|已清理/.test(summary), '汇总如实报已删除 12 个，禁「彻底/已清理」')
    ok(await page.locator('.g-card').count() === 0 && (await apiList(vid)).length === 0, '全部删除后列表与服务端均为 0')
    ok(await page.locator('[data-testid=batch-bar]').count() === 0, '删除成功后自动退出批量模式')
    evidence.chunks = { batches, summary: summary.replace(/\s+/g, ' ').trim() }
    await ctx.close()
    await cleanupVisitor(DEV_URL, vid)
  }

  // ③-c 筛选态全选：只删当前筛选（草稿），已导出保留
  {
    const vid = newVisitor('filter')
    const ids = await seedVideos(vid, ['草稿一', '草稿二', '成片三'])
    await fetch(`${DEV_URL}/api/videos/${ids[2]}/result`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-visitor-id': vid },
      body: JSON.stringify({ resultUrl: 'videos/demo.webm' }),
    })
    const { ctx, page } = await newContext(browser, vid)
    await gotoReady(page, `${DEV_URL}/#/gallery`, { route: ROUTE.gallery })
    await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 3, null, { timeout: 10000 })
    await page.locator('.seg.sm button', { hasText: '草稿' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 2, null, { timeout: 8000 })
    await page.locator('[data-testid=batch-toggle]').click()
    await page.locator('[data-testid=batch-select-all]').check()
    ok(/全选当前筛选（2 个）/.test(await page.locator('[data-testid=batch-bar]').innerText()), '全选范围按当前筛选收缩为 2 条草稿')
    await page.locator('[data-testid=batch-delete-btn]').click()
    await page.locator('.modal-card[role=dialog] .danger-solid').click()
    await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 0, null, { timeout: 15000 })
    const left = await apiList(vid)
    ok(left.length === 1 && left[0].id === ids[2], '已导出作品未被误删（筛选态全选只删当前筛选）')
    await ctx.close()
    await cleanupVisitor(DEV_URL, vid)
  }

  // ③-d 部分失败 + 三 scope 告警 → 诚实面板、失败项保留、可重试
  {
    const vid = newVisitor('partial')
    const ids = await seedVideos(vid, ['失败项 A', '成功项 B', '成功项 C'])
    const { ctx, page } = await newContext(browser, vid)
    await gotoReady(page, `${DEV_URL}/#/gallery`, { route: ROUTE.gallery })
    await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 3, null, { timeout: 10000 })
    await page.route('**/api/videos/batch-delete', (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        deleted: [ids[1], ids[2]],
        failed: [{ id: ids[0], code: 'DELETE_FAILED', message: '删除作品失败，请重试' }],
        warnings: [
          { id: ids[1], scope: 'layout', code: 'LAYOUT_CLEAN_FAILED' },
          { id: ids[1], scope: 'share', code: 'SHARE_CLEAN_FAILED' },
          { id: ids[1], scope: 'storage', code: 'STORAGE_CLEAN_FAILED' },
        ],
      }),
    }))
    await page.locator('[data-testid=batch-toggle]').click()
    await page.locator('[data-testid=batch-select-all]').check()
    await page.locator('[data-testid=batch-delete-btn]').click()
    await page.locator('.modal-card[role=dialog] .danger-solid').click()
    await page.waitForSelector('[data-testid=batch-summary][data-kind="failed"]', { timeout: 15000 })
    const sum = await page.locator('[data-testid=batch-summary]').innerText()
    ok(/已删除 2 个作品，1 个删除失败/.test(sum) && !/彻底|已清理/.test(sum), '部分失败如实报 2 成功 / 1 失败，禁「彻底/已清理」', sum.replace(/\s+/g, ' ').trim().slice(0, 110))
    ok(await page.locator('.g-card').count() === 1 && await page.locator('[data-testid=batch-bar]').count() === 1, '失败项保留且停留在批量模式便于重试')
    const warn = await page.locator('.panel.warn').innerText().catch(() => '')
    ok(/布局缓存/.test(warn) && /分享记录/.test(warn) && /存储文件/.test(warn) && /定期回收/.test(warn), '三 scope 级联告警以中文露出并写明定期回收')
    await page.unroute('**/api/videos/batch-delete')
    await ctx.close()
    await cleanupVisitor(DEV_URL, vid)
  }

  // ③-e 移动端 390×844 无横向溢出，批量条完整可用
  {
    const vid = newVisitor('mobile')
    await seedVideos(vid, ['移动 A', '移动 B'])
    const { ctx, page } = await newContext(browser, vid, { width: 390, height: 844 })
    await gotoReady(page, `${DEV_URL}/#/gallery`, { route: ROUTE.gallery })
    await page.waitForFunction(() => document.querySelectorAll('.g-card').length === 2, null, { timeout: 10000 })
    await page.locator('[data-testid=batch-toggle]').click()
    await page.locator('[data-testid=batch-select-all]').check()
    const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }))
    ok(overflow.sw <= overflow.iw, '390×844 批量模式无横向溢出', `sw=${overflow.sw} iw=${overflow.iw}`)
    ok(await page.locator('[data-testid=batch-delete-btn]').isVisible(), '移动端删除所选按钮可见')
    await page.screenshot({ path: join(OUT_DIR, 'batch-mobile.png'), fullPage: false })
    await ctx.close()
    await cleanupVisitor(DEV_URL, vid)
  }
  return evidence
}

async function main() {
  await assertDevServer()
  staticChecks()
  await backendChecks()
  const browser = await launchBrowser()
  const evidence = {}
  try { evidence.browser = await browserChecks(browser) } finally { await browser.close() }
  writeFileSync(join(OUT_DIR, 'batch.json'), JSON.stringify({ results, evidence }, null, 2))
  if (fails) { console.error(`\n✗ verify:gallery-batch 失败 ${fails} 项`); process.exit(1) }
  console.log(`\n✓ verify:gallery-batch 全部通过（${results.length} 项）`)
}

try {
  await main()
} catch (e) {
  if (/未找到 Chrome|playwright|browser|连不上开发服务器/i.test(e.message)) {
    console.log(`\n· skip：无可用浏览器 / dev server 未起（${e.message}）；未跑本门禁不算通过`)
    process.exit(0)
  }
  console.error('\n✗ verify:gallery-batch 失败：', e.message)
  process.exit(1)
}
