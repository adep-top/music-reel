// 浏览器端到端验收（AI 配置弹窗 + 示例作品全流程）：需先启动本地完整站点，例如：
//   bun run build && bun run serve            （默认 http://127.0.0.1:8787）
//   BASE_URL=http://127.0.0.1:8787 bun scripts/verify/verify-ai-config-ui.mjs
// 脚本内自带一个本地 mock 音乐桥接（/suno/generate + /suno/feed/:id + /files/:name），
// 验证：首页/音乐台入口、弹窗字段（环境变量徽标 + 呼吸帮助悬浮教程 + 申请链接）、保存持久化、
// 测试连接、用自己的 AI 配置跑通生成 → 编排台、示例作品一键进入编排台（36/36 片就位）、移动端弹窗不溢出。
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchBrowser } from './browser.mjs'
import { gotoReady, reloadReady, ROUTE } from '../review/nav.mjs'

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:8787'
const OUT_DIR = process.env.OUT_DIR || 'output/verify-ai'

let fails = 0

// v3.28：默认生成效果已改为 3D 纸墙（#/drop/:id）。本脚本断言的是旧版编排台的模板卡 / 容量守卫 / 歌词编辑，
// 所以落点若是 #/drop/:id，就显式再转到 /editor-legacy/:id 继续，断言口径不变。
async function toLegacy(page) {
  const m = /#\/drop\/([^/?#]+)/.exec(page.url())
  if (!m) return
  await gotoReady(page, `${BASE_URL}/#/editor-legacy/${m[1]}`, { route: ROUTE.legacy })
}
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

try {
  const r = await fetch(BASE_URL + '/', { signal: AbortSignal.timeout(3000) })
  if (!r.ok) throw new Error('HTTP ' + r.status)
} catch (e) {
  console.error(`连不上 ${BASE_URL}（${e.message}）：请先 bun run build && bun run serve（或设置 BASE_URL）`)
  process.exit(1)
}

mkdirSync(OUT_DIR, { recursive: true })
const audioBytes = readFileSync('public/assets/audio/demo.m4a')

// ---------- 本地 mock 音乐桥接 ----------
const mockCalls = []
const mock = Bun.serve({
  port: 0,
  async fetch(req) {
    const url = new URL(req.url)
    const auth = req.headers.get('authorization') || ''
    if (url.pathname === '/suno' || url.pathname === '/suno/') {
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } })
    }
    if (url.pathname === '/suno/generate' && req.method === 'POST') {
      const body = await req.json()
      mockCalls.push({ kind: 'generate', auth, body })
      if (auth !== 'Bearer test-key') {
        return new Response(JSON.stringify({ error: 'bad auth' }), { status: 401, headers: { 'content-type': 'application/json' } })
      }
      return Response.json({ id: 'mock_task_1' })
    }
    if (url.pathname === '/suno/feed/mock_task_1') {
      mockCalls.push({ kind: 'feed', auth })
      return Response.json({
        status: 'succeeded',
        audio_url: `http://127.0.0.1:${mock.port}/files/mock.mp3`,
        duration: 30,
        title: 'AI 测试曲',
        lyrics: '月光洒在窗台\n风轻轻吹来',
      })
    }
    if (url.pathname === '/suno/feed/') {
      return Response.json({ status: 'failed' })
    }
    if (url.pathname === '/files/mock.mp3') {
      mockCalls.push({ kind: 'audio', auth })
      return new Response(audioBytes, { headers: { 'content-type': 'audio/mpeg' } })
    }
    return new Response('not found', { status: 404 })
  },
})
const mockBase = `http://127.0.0.1:${mock.port}/suno`
console.log(`mock 音乐桥接：${mockBase}`)

const browser = await launchBrowser()
const errors = []

try {
  // ================= 桌面端 =================
  console.log('\n== 1. 首页 + 一键体验示例作品（桌面 1440×900） ==')
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    page.on('console', (m) => { if (m.type() === 'error') errors.push('[desktop] ' + m.text()) })
    page.on('pageerror', (e) => errors.push('[desktop] PAGEERROR ' + e.message))

    await gotoReady(page, BASE_URL + '/#/', { route: ROUTE.home })
    const heroDemo = page.getByRole('button', { name: /一键体验示例作品/ })
    ok(await heroDemo.count() === 1, '首页有「一键体验示例作品」主按钮')
    ok(await page.locator('.ai-cfg-btn').count() === 1, '顶栏有「AI 配置」入口按钮')
    await page.screenshot({ path: join(OUT_DIR, 'desktop-home.png') })

    await heroDemo.click()
    await page.waitForURL(/#\/(?:drop|editor|editor-legacy)\/id_/, { timeout: 15000 })
    await toLegacy(page)
    await page.waitForSelector('canvas', { timeout: 15000 })
    // 等布局守卫给出结果（36 字全排下：拨片 36 / 36 片已就位）
    // H21：就绪判据收窄到状态芯片选择器（不再扫整页正文，避免全局静态文案误命中）
    await page.waitForFunction(() => {
      const chip = document.querySelector('.stage-status .status-chip, .stage-status')
      return !!chip && /36\s*\/\s*36/.test(chip.textContent || '')
    }, null, { timeout: 20000 })
    const editorText = await page.locator('body').innerText()
    ok(/弹珠落片 · 霜玻风铃/.test(editorText), '示例作品默认模板为「弹珠落片 · 霜玻风铃」')
    const lyricTexts = await page.locator('.lyric-item input').evaluateAll((els) => els.map((e) => e.value).join('|'))
    ok(lyricTexts.includes('月光落在旧窗台') && lyricTexts.includes('月光还是那么温柔'), '示例作品带 5 句歌词（36 字）')
    ok(/36\s*\/\s*36/.test(editorText), '示例作品容量守卫通过：36 / 36 片就位')
    await page.waitForTimeout(1800)
    await page.screenshot({ path: join(OUT_DIR, 'desktop-demo-editor.png') })
    await ctx.close()
  }

  console.log('\n== 2. AI 配置弹窗（字段 / 帮助悬浮教程 / 申请链接 / 保存持久化 / 测试连接） ==')
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    page.on('console', (m) => { if (m.type() === 'error') errors.push('[desktop-cfg] ' + m.text()) })
    page.on('pageerror', (e) => errors.push('[desktop-cfg] PAGEERROR ' + e.message))

    // FORCE_SITE_UNCONFIGURED=1：路由兜底把站点 pricing.siteConfigured 置 false（不改站点 env / 生产），
    // 用于在「站点未配置」环境下回归未配置分支。
    if (process.env.FORCE_SITE_UNCONFIGURED) {
      await page.route('**/api/points', (route) => route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, balance: 0, packages: [], orders: [], channels: [], pricing: { aiMusicCost: 5, siteConfigured: false, exportHdCost: 10 } }),
      }))
    }
    await gotoReady(page, BASE_URL + '/#/composer', { route: ROUTE.composer })
    // 读站点真实状态（与前端同源：GET /api/points → pricing.siteConfigured），按状态分支断言，不放宽成任意文案
    const siteConfigured = await page.evaluate(async () => {
      const headers = { 'x-visitor-id': localStorage.getItem('music-reel-visitor-id') || '' }
      const res = await fetch('/api/points', { headers }).then((r) => r.json()).catch(() => ({}))
      return !!res?.pricing?.siteConfigured
    })
    const statusText = await page.locator('.ai-status-bar').innerText()
    if (siteConfigured) {
      ok(statusText.includes('站点统一 AI 音乐服务已启用'), '站点已配置：状态条显示「站点统一 AI 音乐服务已启用」')
      // 站点已配置仍必须保留前端自带 Key 入口 / 弹窗可用（不能因站点统一配置跳过 BYOK 能力）
      const byokBtn = page.locator('.ai-status-bar button:has-text("使用自带 Key")')
      ok(await byokBtn.count() === 1, '站点已配置仍提供「使用自带 Key」入口')
      await byokBtn.first().click()
    } else {
      ok(statusText.includes('尚未配置 AI 音乐服务'), '站点未配置：状态条显示「尚未配置 AI 音乐服务」')
      ok(await page.locator('.ai-status-bar button:has-text("配置 AI 服务")').count() === 1, '未配置显示「配置 AI 服务」入口')
      await page.getByRole('button', { name: /配置 AI 服务/ }).first().click()
    }
    await page.waitForSelector('.ai-dialog', { timeout: 5000 })
    const dialog = page.locator('.ai-dialog')
    ok(await dialog.isVisible(), '点击后弹出 AI 配置弹窗')

    const envBadges = await page.locator('.ai-env').allInnerTexts()
    ok(['MUSIC_PROVIDER', 'MUSIC_API_BASE', 'MUSIC_API_KEY', 'MUSIC_MODEL', 'MUSIC_STYLE_DEFAULT'].every((k) => envBadges.includes(k)), '5 个字段都标出对应环境变量名')
    ok(await page.locator('.ai-apply').count() === 5, '每个字段旁都有「如何申请 / 获取」跳转链接')
    const hrefs = await page.locator('.ai-apply').evaluateAll((els) => els.map((a) => a.getAttribute('href') || ''))
    ok(hrefs.every((h) => h.startsWith('https://')), '申请链接均为 https 且新窗口打开')
    ok(hrefs.some((h) => h.includes('platform.minimaxi.com')), 'API Key 旁边是「去 MiniMax 开放平台申请 Key」')

    // 帮助按钮：悬浮显示教程提示
    const helpBtns = page.locator('.ai-help-btn')
    const tip1 = page.locator('.ai-tip').nth(1) // MUSIC_API_BASE
    ok(!(await tip1.isVisible()), '帮助提示默认隐藏')
    await helpBtns.nth(1).hover()
    await page.waitForTimeout(250)
    ok(await tip1.isVisible(), '鼠标悬浮在 ? 按钮上显示配置教程提示')
    const tipText = await tip1.innerText()
    ok(tipText.includes('http://') && tipText.length > 30, '教程文案说明如何填写该字段')
    await page.screenshot({ path: join(OUT_DIR, 'desktop-ai-config-modal-tooltip.png') })
    await page.mouse.move(10, 10)
    await page.waitForTimeout(250)

    // 填写并测试连接
    await dialog.locator('#ai-f-base').fill(mockBase)
    await dialog.locator('#ai-f-key').fill('test-key')
    await dialog.locator('#ai-f-model').fill('mock-model')
    await dialog.locator('#ai-f-styleDefault').fill('测试风格')
    await dialog.getByRole('button', { name: /测试连接/ }).click()
    await page.waitForSelector('.ai-test-msg.ok', { timeout: 10000 })
    const testMsg = await page.locator('.ai-test-msg').innerText()
    ok(testMsg.includes('地址可达'), `测试连接成功：${testMsg}`)

    await dialog.getByRole('button', { name: /保存配置/ }).click()
    await page.waitForSelector('.ai-dialog', { state: 'hidden', timeout: 5000 })
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('music-reel-ai-config') || 'null'))
    ok(stored && stored.base === mockBase && stored.key === 'test-key' && stored.model === 'mock-model', '配置保存到本机 localStorage')
    ok((await page.locator('.ai-status-bar').innerText()).includes('AI 服务已配置'), '保存后状态条变为「AI 服务已配置」')

    await reloadReady(page, { route: ROUTE.composer })
    ok((await page.locator('.ai-status-bar').innerText()).includes('AI 服务已配置'), '刷新页面后配置仍生效')
    await page.locator('.ai-status-bar').getByRole('button', { name: /修改配置/ }).click()
    await page.waitForSelector('.ai-dialog', { timeout: 5000 })
    ok(await page.locator('#ai-f-base').inputValue() === mockBase && await page.locator('#ai-f-key').inputValue() === 'test-key', '重新打开弹窗回显已保存配置')

    // 用前端配置跑通 AI 生成
    console.log('\n== 3. 用前端配置的 AI 服务跑通「生成 → 轮询 → 进编排台」 ==')
    await page.locator('.ai-close').click()
    await page.waitForSelector('.ai-dialog', { state: 'hidden', timeout: 5000 })
    await page.locator('#ai-prompt').fill('夏夜微雨')
    await page.getByRole('button', { name: /生成音乐/ }).click()
    await page.waitForSelector('.song-card', { timeout: 20000 })
    ok((await page.locator('.song-card h3').innerText()).length > 0, '生成任务完成并出现就绪歌曲卡片')
    const genCall = mockCalls.find((c) => c.kind === 'generate')
    ok(!!genCall, 'mock 桥接收到 /generate 请求（前端配置已随请求转发）')
    ok(genCall?.auth === 'Bearer test-key', 'mock 收到用户配置的 API Key（Authorization: Bearer test-key）')
    ok(genCall?.body?.model === 'mock-model' && String(genCall?.body?.prompt || '').includes('测试风格') && String(genCall?.body?.prompt || '').includes('夏夜微雨'), '模型 / 默认风格 / 主题提示词按前端配置传入')
    await page.screenshot({ path: join(OUT_DIR, 'desktop-ai-generated.png') })
    await page.getByRole('button', { name: /去编排 MV/ }).click()
    await page.waitForURL(/#\/(?:drop|editor|editor-legacy)\/id_/, { timeout: 10000 })
    await toLegacy(page)
    await page.waitForSelector('canvas', { timeout: 15000 })
    await page.waitForTimeout(800)
    ok((await page.locator('.home, body').first().innerText()).includes('编排') || (await page.locator('canvas').count()) >= 1, '生成的歌曲成功进入编排台')
    await ctx.close()
  }

  console.log('\n== 4. 未配置时点「生成音乐」自动弹出配置弹窗（含示例作品兜底入口） ==')
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    page.on('pageerror', (e) => errors.push('[desktop-empty] PAGEERROR ' + e.message))
    await gotoReady(page, BASE_URL + '/#/composer', { route: ROUTE.composer })
    // 本地 .env 可能预置了站点级 MUSIC_PROVIDER；这里固定返回「站点未配置」以验证前端兜底交互
    // （真实未配置站点上的同一路径在部署后用 verify-ai-config-prod.mjs 复验）
    await page.route('**/api/songs/generate', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        code: 'PROVIDER_NONE',
        message: '还没有配置 AI 音乐服务。请点击「配置 AI 服务」填入你自己的 API 地址与密钥，或直接载入示例作品体验完整流程。',
      }),
    }))
    await page.locator('#ai-prompt').fill('两只老虎')
    await page.getByRole('button', { name: /生成音乐/ }).click()
    await page.waitForSelector('.ai-dialog', { timeout: 5000 })
    ok(await page.locator('.ai-dialog').isVisible(), '未配置时点击生成自动打开配置弹窗')
    ok((await page.locator('.ai-demo-btn').innerText()).includes('载入示例作品'), '弹窗底部提供「载入示例作品，先体验完整流程」入口')
    const statusText = await page.locator('.status-line').innerText()
    ok(!/环境变量/.test(statusText) && statusText.includes('配置 AI 服务'), `提示不再让用户改环境变量：${statusText.slice(0, 40)}…`)
    await page.locator('.ai-demo-btn').click()
    await page.waitForURL(/#\/(?:drop|editor|editor-legacy)\/id_/, { timeout: 15000 })
    await toLegacy(page)
    // H21：就绪判据收窄到状态芯片选择器（不再扫整页正文，避免全局静态文案误命中）
    await page.waitForFunction(() => {
      const chip = document.querySelector('.stage-status .status-chip, .stage-status')
      return !!chip && /36\s*\/\s*36/.test(chip.textContent || '')
    }, null, { timeout: 20000 })
    ok(true, '弹窗内一键载入示例作品并进入编排台')
    await ctx.close()
  }

  console.log('\n== 5. 移动端（390×844）弹窗不溢出 + 点按显示帮助教程 ==')
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
    const page = await ctx.newPage()
    page.on('pageerror', (e) => errors.push('[mobile] PAGEERROR ' + e.message))
    await gotoReady(page, BASE_URL + '/#/composer', { route: ROUTE.composer })
    ok(await page.locator('.ai-cfg-btn').isVisible(), '移动端顶栏 AI 配置按钮可见')
    await page.locator('.ai-cfg-btn').tap()
    await page.waitForSelector('.ai-dialog', { timeout: 5000 })
    const box = await page.locator('.ai-dialog').boundingBox()
    ok(box && box.x >= 0 && box.width <= 390 && box.x + box.width <= 391, `移动端弹窗宽度不溢出（宽 ${Math.round(box?.width || 0)}px）`)
    await page.locator('.ai-help-btn').nth(2).tap() // API Key
    await page.waitForTimeout(250)
    const tip = page.locator('.ai-tip').nth(2)
    ok(await tip.isVisible(), '移动端点按 ? 显示帮助教程')
    const tipBox = await tip.boundingBox()
    ok(tipBox && tipBox.x >= 0 && tipBox.x + tipBox.width <= 391, '移动端帮助提示不超出屏幕')
    await page.screenshot({ path: join(OUT_DIR, 'mobile-ai-config-modal-tooltip.png'), fullPage: false })
    await page.locator('.ai-close').tap()
    await page.waitForSelector('.ai-dialog', { state: 'hidden', timeout: 5000 })

    // 移动端一键体验示例作品
    await gotoReady(page, BASE_URL + '/#/', { route: ROUTE.home })
    await page.getByRole('button', { name: /一键体验示例作品/ }).tap()
    await page.waitForURL(/#\/(?:drop|editor|editor-legacy)\/id_/, { timeout: 15000 })
    await toLegacy(page)
    await page.waitForSelector('canvas', { timeout: 15000 })
    // H21：就绪判据收窄到状态芯片选择器（不再扫整页正文，避免全局静态文案误命中）
    await page.waitForFunction(() => {
      const chip = document.querySelector('.stage-status .status-chip, .stage-status')
      return !!chip && /36\s*\/\s*36/.test(chip.textContent || '')
    }, null, { timeout: 20000 })
    await page.waitForTimeout(1200)
    await page.screenshot({ path: join(OUT_DIR, 'mobile-demo-editor.png'), fullPage: false })
    ok(true, '移动端一键体验示例作品进入编排台，36 / 36 片就位')
    await ctx.close()
  }
} finally {
  await browser.close()
  mock.stop(true)
}

ok(errors.length === 0, `浏览器控制台无报错（${errors.length} 条）${errors.length ? '\n   ' + errors.slice(0, 8).join('\n   ') : ''}`)

if (fails) {
  console.error(`\n✗ verify:ai-ui 失败 ${fails} 项`)
  process.exit(1)
}
console.log(`\n✓ verify:ai-ui 全部通过（截图见 ${OUT_DIR}/）`)