// 评审用功能走查：把「真用户会点的路径」都跑一遍并记录证据（截图 + JSON 结果）。
// 用法：bun scripts/review/functional.mjs --out=docs/reviews/round-1/shots --tag=r1 [--base=http://127.0.0.1:5173]
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { findChrome } from '../verify/browser.mjs'
import { gotoReady, ROUTE } from './nav.mjs'
import { cleanupVisitors } from './cleanup.mjs'

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/)
    return m ? [m[1], m[2] ?? '1'] : [a, '1']
  })
)
const BASE = args.base || 'http://127.0.0.1:5173'
const OUT = resolve(args.out || 'output/review-func')
const TAG = args.tag || 'local'
// 巡检/清理：--cleanup 或 --visitor-prefix=<prefix> 时给每个浏览器上下文注入唯一访客 id 并记录，
// 结束时经 API 删除这些访客名下的作品/歌曲（不触碰历史无主数据）。不传时保持原行为（由应用自动生成访客 id）。
const CLEANUP = !!args.cleanup
const VISITOR_PREFIX = args['visitor-prefix'] || (CLEANUP ? `mr-func-${Date.now().toString(36)}` : '')
const trackedVisitors = new Set()
let ctxSeq = 0
mkdirSync(OUT, { recursive: true })
const ROOT = resolve(import.meta.dir, '../..')
const results = []
const errors = []
const transient = [] // 基础设施瞬态（如静态资源被平台网关偶发 502），单独记录不判失败
const suspectApi = [] // 挂起待复探的 GET 接口 5xx（收尾 resolveSuspectApi 复探 2xx 才转瞬态）
const add = (name, ok, detail) => results.push({ name, ok: !!ok, detail })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', '--use-gl=angle', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
})

async function newContext(opts = {}) {
  const c = await browser.newContext(opts)
  if (VISITOR_PREFIX) {
    const vid = `${VISITOR_PREFIX}-${++ctxSeq}`
    trackedVisitors.add(vid)
    await c.addInitScript((v) => {
      try { if (!localStorage.getItem('music-reel-visitor-id')) localStorage.setItem('music-reel-visitor-id', v) } catch { /* ignore */ }
    }, vid)
  }
  return c
}

async function newPage(ctx, scope, opts = {}) {
  const page = await ctx.newPage()
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    // C7 刻意用访客 B 直访访客 A 的作品链接，预期产生一次 404 资源日志
    if (opts.expect404 && /Failed to load resource.*404/.test(m.text())) return
    // 502 统一由 response 处理器按 URL 归类（静态资源瞬态 / 接口报错），避免重复计数
    if (/Failed to load resource: the server responded with a status of (502|503|504)/.test(m.text())) return
    errors.push(`[${scope}] ${m.text()}`)
  })
  page.on('pageerror', (e) => errors.push(`[${scope}][pageerror] ${e.message}`))
  page.on('response', (r) => {
    if (r.status() < 400) return
    if (opts.expect404 && r.status() === 404) return
    // 平台网关偶发 502/503/504 打在静态图片/字体资源上：记为瞬态，不算应用错误（接口仍严格计入 errors）
    if ([502, 503, 504].includes(r.status()) && /\/assets\/.+\.(jpg|jpeg|png|webp|svg|woff2?|ttf)(\?|$)/i.test(r.url())) {
      transient.push({ scope, status: r.status(), url: r.url(), at: new Date().toISOString() })
      return
    }
    // 只读 GET 接口撞上平台网关 5xx：先挂起，收尾时用同一组请求头直接复探——复探 2xx 证伪「应用接口坏了」才记瞬态，
    // 复探仍失败照旧进 errors（POST/PUT 等非幂等请求不在此列，一律严格计入 errors）
    if ([502, 503, 504].includes(r.status()) && r.request().method() === 'GET' && /\/api\//.test(r.url())) {
      suspectApi.push({ scope, status: r.status(), url: r.url(), at: new Date().toISOString(), headers: r.request().headers() })
      return
    }
    errors.push(`[${scope}][http ${r.status()}] ${r.url()}`)
  })
  return page
}

// 收尾复核挂起的「GET 接口 5xx」：同 URL 同请求头最多探 3 次，2xx 记瞬态（平台网关抖动），否则回填 errors
async function resolveSuspectApi() {
  for (const s of suspectApi.splice(0)) {
    let ok = false
    let lastStatus = 0
    let lastErr = ''
    for (let i = 0; i < 3 && !ok; i++) {
      if (i) await sleep(400)
      try {
        const headers = {}
        for (const [k, v] of Object.entries(s.headers || {})) {
          if (/^(host|content-length|connection|accept-encoding)$/i.test(k)) continue
          headers[k] = v
        }
        const res = await fetch(s.url, { headers, signal: AbortSignal.timeout(15000) })
        lastStatus = res.status
        ok = res.status >= 200 && res.status < 300
      } catch (e) { lastErr = e?.message || String(e) }
    }
    if (ok) transient.push({ ...s, kind: 'api-gateway-5xx', probeStatus: lastStatus })
    else errors.push(`[${s.scope}][http ${s.status}] ${s.url}（同头复探 3 次仍失败：${lastStatus || lastErr || 'error'}）`)
  }
}

// 慢速 CI / 软件渲染环境：等编辑器画布挂载 + 状态文案就绪，避免在加载中途继续点击/导航（导致 init 晚到拿不到 canvas）
// v3.28：默认生成效果已改为 3D 纸墙（#/drop/:id）。本脚本断言的是旧版编排台（模板卡 / 容量守卫 / studio-bar /
// 键盘快捷键），所以落到 #/drop/:id 后显式转到 /editor-legacy/:id 继续，断言口径不变。
async function bridgeLegacy(p) {
  const m = /#\/drop\/([^/?#]+)/.exec(p.url())
  if (!m) return
  // H21：走统一导航门槛（先等 hash 命中 legacy，再等 Editor 专属标记），不再裸 goto 绕过路由就绪判据
  await gotoReady(p, BASE + '/#/editor-legacy/' + m[1], { route: ROUTE.legacy })
}

async function waitEditorReady(p, timeout = 60000) {
  await p.locator('.stage canvas').first().waitFor({ state: 'attached', timeout }).catch(() => {})
  // H21：就绪判据收窄到状态芯片选择器（不再扫整页正文，避免全局静态文案误命中）
  await p.waitForFunction(() => {
    const chip = document.querySelector('.stage-status .status-chip, .stage-status')
    return !!chip && /已就位|已对齐|片已排|未进入排布/.test(chip.textContent || '')
  }, null, { timeout: 15000 }).catch(() => {})
  await sleep(500)
}

// v3.221 flake 容错（CI runner 网络波动，run 53275186690 / 53278214933）：上传链路 =
// 签发 POST（30s 超时 · 有界重试）+ XHR PUT（45s 停滞看门狗）+ 登记 POST（30s 超时 · 有界重试），
// 弱网下整链可达分钟级。旧的固定 sleep(3500) / 30s 等待会把「还在传」误判成用例红（两次红点都在上传链路）。
// 统一以「去编排 MV」按钮可见为上传+建档完成的真实谓词，放宽到 150s，并给一次整链重试。
const UPLOAD_RESULT_TIMEOUT_MS = 150000
async function uploadSongAndWait(p, { file, title, lyrics, timeout = UPLOAD_RESULT_TIMEOUT_MS, shot = 'upload-filled' }) {
  await gotoReady(p, BASE + '/#/composer?mode=upload', { route: ROUTE.composer })
  await sleep(400)
  await p.locator('input[type=file]').first().setInputFiles(file)
  await sleep(400)
  if (title != null) await p.locator('#up-title').fill(title)
  if (lyrics != null) await p.locator('#up-lyrics').fill(lyrics)
  await p.screenshot({ path: join(OUT, `${TAG}-${shot}.png`), fullPage: true })
  await p.locator('button:has-text("上传并继续")').click({ noWaitAfter: true })
  const done = await p.locator('button:has-text("去编排")').waitFor({ state: 'visible', timeout }).then(() => true).catch(() => false)
  if (done) return { ok: true, url: p.url() }
  const errText = (await p.locator('.status-line, .toast, .toast-host').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160)
  return { ok: false, errText, url: p.url() }
}

// ---------- A. 桌面功能走查 ----------
const ctx = await newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const page = await newPage(ctx, 'A')
try {
  // A1. 路由切换后滚动位置是否重置
  await gotoReady(page, BASE + '/#/', { route: ROUTE.home })
  await sleep(500)
  await page.evaluate(() => window.scrollTo(0, 900))
  await sleep(200)
  await page.locator('.entry-card').first().click({ noWaitAfter: true })
  let scrollAfterNav = 999
  for (let i = 0; i < 24; i++) {
    await sleep(250)
    scrollAfterNav = await page.evaluate(() => window.scrollY)
    if (scrollAfterNav < 10 && /#\/(composer|editor)/.test(page.url())) break
  }
  add('A1 路由切换后滚动回顶', scrollAfterNav < 10, `scrollY=${scrollAfterNav}`)

  // A2. 编辑器在 1440×900 / 1366×768 下是否需要滚动才能看到底部状态与时间轴
  for (const vp of [{ width: 1440, height: 900 }, { width: 1366, height: 768 }]) {
    await page.setViewportSize(vp)
    await gotoReady(page, BASE + '/#/', { route: ROUTE.home })
    await sleep(400)
    await page.locator('button:has-text("一键体验示例作品")').click({ noWaitAfter: true })
await page.waitForURL(/#\/(?:editor|drop)\//, { timeout: 30000 })
    await bridgeLegacy(page)
    await waitEditorReady(page)
    await sleep(1200)
    const m = await page.evaluate(() => {
      const chips = [...document.querySelectorAll('.stage-status, .status-chips, .stage-chips')].pop()
      const bar = document.querySelector('.studio-bar')?.getBoundingClientRect()
      const btns = document.querySelectorAll('.editor-stage button, .stage-toolbar button')
      return {
        sh: document.documentElement.scrollHeight,
        ih: window.innerHeight,
        barBottom: bar ? Math.round(bar.bottom) : null,
        chipsBottom: chips ? Math.round(chips.getBoundingClientRect().bottom) : null,
        stageBtns: btns.length,
      }
    })
    add(`A2 编辑器 ${vp.width}×${vp.height} 一屏无滚动`, m.sh <= m.ih + 1, m)
    await page.screenshot({ path: join(OUT, `${TAG}-editor-${vp.width}x${vp.height}.png`) })
  }
  await page.setViewportSize({ width: 1440, height: 900 })

  // A3. 预览舞台元素级高清截图（检查拨片/文字/轨道/阴影细节）
  // 复用上一轮编排台的作品 id：无 id 的 editor-legacy 会被应用重定向到首页，不能作为路由就绪判据。
  const legacyId = (page.url().match(/#\/(?:editor-legacy|drop)\/([^/?#]+)/) || [])[1]
  if (legacyId) {
    await gotoReady(page, BASE + `/#/editor-legacy/${legacyId}`, { route: ROUTE.legacy })
    await sleep(1200)
    const stage = page.locator('.stage, .preview-stage, .stage-wrap').first()
    if (await stage.count()) {
      await stage.screenshot({ path: join(OUT, `${TAG}-stage-crop.png`) }).catch((e) => add('A3 stage crop', false, e.message))
    }
  }

  // A4. 导入上传音乐流程（歌曲 + 纯文本歌词）
  let up = await uploadSongAndWait(page, { file: join(ROOT, 'public/assets/audio/piano-slow-fast.m4a'), title: '评审走查 · 上传成片', lyrics: '月光落在旧窗台\n风把思念轻轻吹来\n夜色慢慢白' })
  if (!up.ok) up = await uploadSongAndWait(page, { file: join(ROOT, 'public/assets/audio/piano-slow-fast.m4a'), title: '评审走查 · 上传成片', lyrics: '月光落在旧窗台\n风把思念轻轻吹来\n夜色慢慢白' }) // 弱网瞬态：整链重试一次
  const uploadedText = up.ok ? await page.locator('body').innerText() : ''
  add('A4 上传音乐→创建成功', up.ok && /去编排/.test(uploadedText), up.ok ? '上传成功，出现「去编排 MV」' : `上传 ${UPLOAD_RESULT_TIMEOUT_MS / 1000}s 内未完成（弱网或上传失败）：${up.errText} url=${up.url}`)
  if (up.ok) {
    await page.screenshot({ path: join(OUT, `${TAG}-after-upload.png`), fullPage: true })
    const goEdit = page.locator('button:has-text("去编排")')
    if (await goEdit.count()) {
      await goEdit.click({ noWaitAfter: true }).catch(() => {})
    } else {
      // 可能停在预览卡，点“进入编排台”
      const go = page.locator('button:has-text("进入编排")')
      if (await go.count()) await go.click({ noWaitAfter: true }).catch(() => {})
    }
    await page.waitForURL(/#\/(?:editor|drop)\//, { timeout: 60000 }).catch(() => {})
    await bridgeLegacy(page)
    if (/#\/(?:editor-legacy|editor)\//.test(page.url())) {
      await waitEditorReady(page)
      await page.screenshot({ path: join(OUT, `${TAG}-upload-editor.png`) })
      const body = await page.locator('.page-root').innerText()
      add('A4b 上传作品进入编排台就位', /\d+\s*\/\s*\d+\s*片/.test(body) || /已就位/.test(body), (body.match(/[^\n]*片[^\n]*/g) || []).slice(0, 3))
    }
  }

  // A5. 超长单句歌词拦截（与 A4 同一上传等待口径：真实谓词 + 150s + 整链重试一次）
  const LONG_LINE = '一二三四五六七八九十一二三四五六七八九十一二三四五六'
  let a5 = { ok: false, detail: '' }
  for (let attempt = 1; attempt <= 2 && !a5.ok; attempt++) {
    const r = await uploadSongAndWait(page, { file: join(ROOT, 'public/assets/audio/piano-slow-fast.m4a'), lyrics: LONG_LINE, shot: 'upload-filled-long' })
    if (!r.ok) { a5.detail = `上传阶段未进入编辑器（尝试 ${attempt}/2）：${r.errText} url=${r.url}`; continue }
    await page.screenshot({ path: join(OUT, `${TAG}-after-upload-long.png`), fullPage: true })
    const goEdit2 = page.locator('button:has-text("去编排")')
    await goEdit2.click({ noWaitAfter: true }).catch(() => {})
    await page.waitForURL(/#\/(?:editor|drop)\//, { timeout: 60000 }).catch(() => {})
    await bridgeLegacy(page)
    if (/#\/(?:editor-legacy|editor)/.test(page.url())) {
      await page.locator('.alert-banner').waitFor({ state: 'visible', timeout: 20000 }).catch(() => {})
      const banner = await page.locator('.alert-banner').innerText().catch(() => '')
      await page.screenshot({ path: join(OUT, `${TAG}-blocked-banner.png`) })
      a5.ok = /超出|拦截/.test(banner)
      a5.detail = banner.slice(0, 120) || '拦截横幅为空'
    } else {
      a5.detail = `上传阶段未进入编辑器（尝试 ${attempt}/2）：url=${page.url()}`
    }
  }
  add('A5 超长单句被拦截且有提示', a5.ok, a5.detail)

  // A6. 编辑器模板切换（非 frost 模板）+ 播放无报错
  await gotoReady(page, BASE + '/#/', { route: ROUTE.home })
  await sleep(400)
  await page.locator('button:has-text("一键体验示例作品")').click({ noWaitAfter: true })
await page.waitForURL(/#\/(?:editor|drop)\//, { timeout: 30000 })
  await bridgeLegacy(page)
  await waitEditorReady(page)
  await sleep(600)
  const before = errors.length
  await page.locator('.template-card:has-text("雾感毛玻璃"), button:has-text("雾感毛玻璃")').first().click({ noWaitAfter: true, timeout: 60000 })
  await sleep(1500)
  await page.screenshot({ path: join(OUT, `${TAG}-tpl-mist.png`) })
  add('A6 切换模板（雾感毛玻璃）无报错', errors.length === before, errors.slice(before))
  await page.locator('.template-card:has-text("弹珠落片 · 霜玻风铃"), button:has-text("霜玻风铃")').first().click({ noWaitAfter: true, timeout: 60000 })
  await sleep(2000)

  // A7. 键盘快捷键：空格暂停/播放、R 重播
  await page.locator('body').click({ position: { x: 700, y: 500 } })
  await page.keyboard.press('Space')
  await sleep(400)
  const pausedLabel = await page.locator('button[aria-label="播放"], button[aria-label="暂停"]').first().getAttribute('aria-label').catch(() => null)
  add('A7 空格切换播放/暂停', pausedLabel === '播放', `aria-label=${pausedLabel}`)
  await page.keyboard.press('Space')
  await sleep(300)

  // A8. 切换配色 + 换一换 无报错
  const beforeColor = errors.length
  await page.locator('.palette-card:has-text("薄荷"), button:has-text("薄荷")').first().click({ noWaitAfter: true, timeout: 60000 })
  await sleep(1200)
  await page.screenshot({ path: join(OUT, `${TAG}-palette-mint.png`) })
  add('A8 切换配色无报错', errors.length === beforeColor, errors.slice(beforeColor))

  // A9. 作品库搜索与筛选
  // H21 / v3.67：就绪判据必须同时满足「路由已切到 gallery」+「列表接口响应到达」；
  // 先抓 GET /api/videos 响应体，再要求 DOM 卡片数与响应条数一致；过滤态等「共 0 个作品」/「没有匹配的作品」
  // 这个明确结论信号，不靠固定 sleep。响应拿不到必须明确失败，不许静默退化成 DOM 空态。
  const videoListResps = []
  const listRespHandler = (r) => {
    const u = r.url()
    if (r.request().method() === 'GET' && /\/api\/videos(\?|$)/.test(u) && !/\/api\/videos\/[^/?#]/.test(u) && !u.includes('id=')) videoListResps.push(r)
  }
  page.on('response', listRespHandler)
  await gotoReady(page, BASE + '/#/gallery', { route: ROUTE.gallery })
  // 列表响应可能在监听挂上后才发出；waitForResponse 兜底，超时即明确失败（不拿 DOM 空态造假绿）
  let listResp = videoListResps[0]
  if (!listResp) {
    listResp = await page.waitForResponse(
      (r) => r.request().method() === 'GET' && /\/api\/videos(\?|$)/.test(r.url()) && !/\/api\/videos\/[^/?#]/.test(r.url()) && !r.url().includes('id='),
      { timeout: 20000 }
    ).catch(() => null)
  }
  let respVideos = null
  if (listResp) {
    try { respVideos = (await listResp.json()).videos || [] } catch { respVideos = null }
  }
  if (!listResp || respVideos == null) {
    add('A9 作品库搜索过滤', false, `没抓到 GET /api/videos 列表响应（route=${await page.evaluate(() => location.hash)}），无法判定作品库就绪：前置数据没建成或访客上下文不对`)
    await page.screenshot({ path: join(OUT, `${TAG}-gallery-empty.png`) })
    page.off('response', listRespHandler)
  } else {
    // 等 DOM 就绪：卡片数 == 响应条数（数量稳定，不靠 sleep）
    await page.waitForFunction((n) => document.querySelectorAll('.g-card').length === n, respVideos.length, { timeout: 20000 })
    const total = await page.locator('.g-card').count()
    if (respVideos.length === 0) {
      add('A9 作品库搜索过滤', false, `作品库列表返回 0 条：前置数据没建成或访客上下文不对（GET /api/videos → videos=[]），total=${total}`)
      await page.screenshot({ path: join(OUT, `${TAG}-gallery-empty.png`) })
    } else {
      await page.locator('input[type=search], input[placeholder*="搜索"]').first().fill('不存在的标题xyz')
      // 过滤态专属信号：计数行「共 0 个作品」或搜索无结果 h3 出现（筛完确实 0 条的结论，不是加载证据）
      await page.waitForFunction(() => {
        const count = document.querySelector('.toolbar-count')?.textContent || ''
        const h3 = [...document.querySelectorAll('.empty-state h3')].map((e) => e.textContent).join('|')
        return /共\s*0\s*个作品/.test(count) || /没有匹配的作品/.test(h3)
      }, null, { timeout: 20000 })
      const filtered = await page.locator('.g-card').count()
      const emptyText = await page.locator('.page-root').innerText()
      const respConsistent = total === respVideos.length
      // 收尾断言：只认过滤态专属文案「没有匹配的作品」，不再用单字「空」扫整页正文（跨页残留/全局文案会误命中）
      const emptyHint = (emptyText.match(/[^\n]*(没有匹配的作品|还没有作品)[^\n]*/g) || []).slice(0, 2)
      add('A9 作品库搜索过滤', total > 0 && filtered === 0 && respConsistent && /没有匹配的作品/.test(emptyText),
        { total, filtered, respCount: respVideos.length, respConsistent, emptyHint })
      await page.screenshot({ path: join(OUT, `${TAG}-gallery-empty.png`) })
    }
  }
  page.off('response', listRespHandler)

  // A10. AI 配置弹窗：帮助悬浮 + 保存/清空校验
  await page.locator('.topbar .ai-cfg-btn').click({ noWaitAfter: true })
  await sleep(500)
  await page.locator('.ai-cfg-dialog, .ai-dialog, [role=dialog]').first().waitFor({ timeout: 3000 }).catch(() => {})
  const helpBtn = page.locator('.ai-help-btn').first()
  if (await helpBtn.count()) {
    await helpBtn.hover()
    await sleep(400)
    await page.screenshot({ path: join(OUT, `${TAG}-ai-help-hover.png`) })
    const tipVisible = await page.locator('.ai-tip').first().isVisible()
    add('A10 AI 弹窗帮助提示悬浮可见', tipVisible, tipVisible)
  } else add('A10 AI 弹窗帮助提示悬浮可见', false, '.ai-help-btn 不存在')
  // 填错误地址保存
  const apiBaseInput = page.locator('input[placeholder*="bridge"]').first()
  if (await apiBaseInput.count()) {
    await apiBaseInput.fill('ftp://bad')
    await page.locator('.ai-save').click({ noWaitAfter: true })
    await sleep(500)
    const dlgText = await page.locator('.ai-cfg-dialog, .ai-dialog, [role=dialog]').first().innerText().catch(() => '')
    add('A10b AI 弹窗非法地址校验', /http|地址|格式|无效|正确/.test(dlgText), (dlgText.match(/[^\n]*(http|地址|格式|无效|正确)[^\n]*/g) || []).slice(0, 3))
    await page.screenshot({ path: join(OUT, `${TAG}-ai-invalid.png`) })
  }
} catch (e) {
  errors.push('[A][fatal] ' + (e.stack || e.message))
}

// ---------- B. 移动端走查 ----------
const mctx = await newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN',
})
const mp = await newPage(mctx, 'B')
try {
  // B1. 首页滚动到中段点击 CTA → 进入编辑器后滚动位置
  await gotoReady(mp, BASE + '/#/', { route: ROUTE.home })
  await sleep(700)
  await mp.evaluate(() => window.scrollTo(0, 600))
  await sleep(200)
  await mp.locator('.entry-card').first().scrollIntoViewIfNeeded()
  await mp.locator('.entry-card').first().tap()
  let mScroll = 999
  for (let i = 0; i < 24; i++) {
    await sleep(250)
    mScroll = await mp.evaluate(() => window.scrollY)
    if (mScroll < 10 && /#\/(composer|editor)/.test(mp.url())) break
  }
  add('B1 移动端路由切换后滚动回顶', mScroll < 10, `scrollY=${mScroll}`)
  await mp.screenshot({ path: join(OUT, `${TAG}-m-after-nav-scroll.png`) })

  // B2. 移动端编辑器点击一键体验后落点
  await gotoReady(mp, BASE + '/#/', { route: ROUTE.home })
  await sleep(500)
  await mp.locator('button:has-text("一键体验示例作品")').tap({ noWaitAfter: true })
await mp.waitForURL(/#\/(?:editor|drop)\//, { timeout: 30000 })
  await bridgeLegacy(mp)
  await waitEditorReady(mp)
  await sleep(800)
  const mEditorScroll = await mp.evaluate(() => window.scrollY)
  add('B2 移动端首页→示例作品落地在页面顶部', mEditorScroll < 10, `scrollY=${mEditorScroll}`)
  await mp.screenshot({ path: join(OUT, `${TAG}-m-editor-landing.png`) })

  // B3. 移动端编辑器顶部标题可读性（input 宽度）
  const titleInfo = await mp.evaluate(() => {
    const el = document.querySelector('.title-input')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { w: Math.round(r.width), sw: el.scrollWidth, cw: el.clientWidth, value: el.value }
  })
  add('B3 移动端编辑器标题不被截断', titleInfo && titleInfo.sw <= titleInfo.cw + 1, titleInfo)
} catch (e) {
  errors.push('[B][fatal] ' + (e.stack || e.message))
}

// ---------- C. 第 1 轮问题修复复核（R1-01 / R1-02 / R1-05 / R1-07 / R1-08 / R1-12） ----------
// 辅助：吉祥物若可见则不得与任何可点击控件矩形相交
async function mascotCheck(p) {
  return p.evaluate(() => {
    const wrap = document.querySelector('.mascot')
    const btn = document.querySelector('.mascot-btn')
    if (!wrap || !btn) return { skip: true }
    const st = getComputedStyle(btn)
    const visible = st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05 && !wrap.classList.contains('dodge')
    if (!visible) return { visible: false, hits: [] }
    const r = btn.getBoundingClientRect()
    const hits = []
    for (const el of document.querySelectorAll('a, button, input, textarea, select, [role="button"], .entry-card, .g-card')) {
      if (wrap.contains(el)) continue
      const b = el.getBoundingClientRect()
      if (b.width < 2 || b.height < 2) continue
      if (b.bottom <= 0 || b.top >= innerHeight || b.right <= 0 || b.left >= innerWidth) continue
      if (b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top) {
        hits.push(`${el.tagName}.${String(el.className || '').split(' ')[0]}:${String(el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 16)}`)
      }
    }
    return { visible: true, hits: [...new Set(hits)].slice(0, 6) }
  })
}

let visitorAEditorUrl = ''
let visitorADemoId = ''
{
  const cctx = await newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const cp = await newPage(cctx, 'C1')
  try {
    // C1. 吉祥物避让：1440×900 与 1280×800 下首页 / 音乐台两模式 / 编排台，顶部与滚动到底部均检查
    const overlapLog = []
    for (const vp of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
      await cp.setViewportSize(vp)
      for (const target of [
        { name: 'home', url: '/#/' },
        { name: 'composer-ai', url: '/#/composer?mode=ai' },
        { name: 'composer-upload', url: '/#/composer?mode=upload' },
      ]) {
        await gotoReady(cp, BASE + target.url, { route: target.name === 'home' ? ROUTE.home : ROUTE.composer })
        await sleep(900)
        for (const pos of ['top', 'mid', 'bottom']) {
          await cp.evaluate((i) => {
            const max = document.documentElement.scrollHeight - innerHeight
            window.scrollTo(0, i === 0 ? 0 : i === 1 ? Math.round(max * 0.5) : max)
          }, pos === 'top' ? 0 : pos === 'mid' ? 1 : 2)
          let r = { hits: [] }
          for (let k = 0; k < 8; k++) {
            await sleep(450)
            r = await mascotCheck(cp)
            if (!r.hits?.length) break
          }
          if (r.hits?.length) overlapLog.push(`${vp.width}x${vp.height} ${target.name}@${pos}: ${r.hits.join(', ')}`)
        }
      }
    }

    // C2. 音乐台上传后：深色试听播放器替换原生 audio；记录示例作品地址供 C3 使用
    await cp.setViewportSize({ width: 1440, height: 900 })
    await gotoReady(cp, BASE + '/#/composer?mode=upload', { route: ROUTE.composer })
    await sleep(500)
    await cp.locator('input[type=file]').first().setInputFiles(join(ROOT, 'public/assets/audio/piano-slow-fast.m4a'))
    await sleep(500)
    await cp.locator('#up-title').fill('评审走查 · 播放器与封面')
    await cp.locator('#up-lyrics').fill('月光落在旧窗台\n风把思念轻轻吹来\n夜色慢慢白')
    await cp.locator('button:has-text("上传并继续")').click({ noWaitAfter: true })
    await cp.locator('.song-card, button:has-text("去编排")').first().waitFor({ state: 'visible', timeout: 45000 }).catch(() => {})
    await sleep(600)
    const playerInfo = await cp.evaluate(() => {
      const card = document.querySelector('.song-card')
      return {
        hasCard: !!card,
        customPlayer: !!card?.querySelector('.audio-player'),
        nativeControls: card ? card.querySelectorAll('audio[controls]').length : -1,
        audioSrc: card?.querySelector('audio')?.getAttribute('src') || '',
        playBtn: !!card?.querySelector('.ap-btn'),
      }
    })
    // 本地：相对路径 /api/...；线上：平台存储域名 https://adep.top/api/...（与站点不同源，必须绝对）
    const audioSrcOk = /^\/api\//.test(playerInfo.audioSrc) || /^https:\/\/adep\.top\/api\//.test(playerInfo.audioSrc)
    add('C2 上传结果使用深色试听播放器（无原生白底 audio）', playerInfo.hasCard && playerInfo.customPlayer && playerInfo.playBtn && playerInfo.nativeControls === 0 && audioSrcOk, playerInfo)
    await cp.screenshot({ path: join(OUT, `${TAG}-composer-upload-result.png`), fullPage: true })
    await cp.locator('button:has-text("去编排")').click({ noWaitAfter: true }).catch(() => {})
    await cp.waitForURL(/#\/(?:editor|drop)\//, { timeout: 30000 }).catch(() => {})
    // C8（v3.37 起走默认页面 3D 纸墙）：线上存储直链与站点不同源（adep.top，无 CORS 头），
    // 上传歌曲的节拍必须经 /api/audio 分片代理现场分析出来，纸墙标题区 chip 显示「N 拍 · 本次分析」。
    if (/#\/drop\//.test(cp.url())) {
      await cp.waitForFunction(() => {
        const t = window.__dropTiming
        return !!t && t.rhythmResolvedAt && !document.querySelector('.stage-mask')
      }, null, { timeout: 240000 }).catch(() => {})
      const c8 = await cp.evaluate(() => {
        const t = window.__dropTiming || {}
        const chip = document.querySelector('[data-rhythm-source]')
        return { rhythmSource: t.rhythmSource, beats: t.beats, rhythmResolveMs: t.rhythmResolveMs, buildMs: t.buildMs, hits: t.hits, sections: t.sections, chip: (chip?.textContent || '').trim(), chipSource: chip?.getAttribute('data-rhythm-source') || '' }
      })
      add('C8 上传歌曲进入纸墙后节拍分析成功（跨域存储走 /api/audio 分片代理）',
        (c8.rhythmSource === 'analyzed' || c8.rhythmSource === 'cache') && c8.beats > 0 && c8.hits > 0 && c8.sections >= 1 && /节拍\s*\d+\s*拍/.test(c8.chip), c8)
    } else {
      add('C8 上传歌曲进入纸墙后节拍分析成功（跨域存储走 /api/audio 分片代理）', false, `未落到纸墙：${cp.url()}`)
    }
    await bridgeLegacy(cp)
    await waitEditorReady(cp)

    // C3. 编排台：吉祥物避让 + 模板卡排版（R1-12）+ 物理页文案折叠（R1-08）
    for (const pos of ['top', 'bottom']) {
      await cp.evaluate((i) => window.scrollTo(0, i ? document.documentElement.scrollHeight : 0), pos === 'bottom' ? 1 : 0)
      await sleep(750)
      const r = await mascotCheck(cp)
      if (r.hits?.length) overlapLog.push(`1440x900 editor@${pos}: ${r.hits.join(', ')}`)
    }
    add('C1 桌面端吉祥物不与可点击控件重叠（1440×900 / 1280×800，首页/音乐台两模式/编排台）', overlapLog.length === 0, overlapLog)
    const tplInfo = await cp.evaluate(() => {
      const cards = [...document.querySelectorAll('.tpl-card')]
      const bad = []
      for (const c of cards) {
        const cr = c.getBoundingClientRect()
        const name = c.querySelector('.tpl-name')
        const rec = c.querySelector('.rec')
        if (!name) { bad.push('no-name:' + c.innerText); continue }
        const nr = name.getBoundingClientRect()
        const nr2 = name.cloneNode(true)
        // 单行检测：名称文本 scrollWidth <= clientWidth+1，且高度在单行范围
        if (name.scrollWidth > name.clientWidth + 1) bad.push('ellipsis:' + name.innerText)
        if (nr.height > 22) bad.push('wrap:' + name.innerText)
        if (nr.right > cr.right + 0.5 || nr.left < cr.left - 0.5) bad.push('overflow:' + name.innerText)
        if (rec) {
          const rr = rec.getBoundingClientRect()
          if (rr.left < nr.right - 0.5) bad.push('rec-overlap:' + name.innerText)
          if (rr.right > cr.right + 0.5) bad.push('rec-outside:' + name.innerText)
        }
        void nr2
      }
      return { count: cards.length, bad }
    })
    add('C4 模板卡标题单行且「推荐」角标不压字（R1-12）', tplInfo.count >= 6 && tplInfo.bad.length === 0, tplInfo)
    await cp.locator('.insp-tab:has-text("物理"), button:has-text("物理")').first().click({ noWaitAfter: true, timeout: 30000 }).catch(() => {})
    await sleep(500)
    const inspInfo = await cp.evaluate(() => {
      const note = document.querySelector('.insp-note')
      const more = document.querySelector('.insp-more')
      return {
        noteText: (note?.innerText || '').slice(0, 60),
        noteHeight: note ? Math.round(note.getBoundingClientRect().height) : -1,
        hasMore: !!more,
        moreOpenByDefault: more?.hasAttribute('open') ?? null,
      }
    })
    add('C5 物理页说明精简为 2–3 行 + 「了解更多」折叠（R1-08）', inspInfo.hasMore && inspInfo.moreOpenByDefault === false && inspInfo.noteHeight > 0 && inspInfo.noteHeight < 70, inspInfo)
    await cp.screenshot({ path: join(OUT, `${TAG}-editor-insp-motion.png`) })

    // C6. 首页示例作品（访客 A）→ 记录URL，并校验接口返回的都是相对地址（R1-02）
    await gotoReady(cp, BASE + '/#/', { route: ROUTE.home })
    await sleep(500)
    await cp.locator('button:has-text("一键体验示例作品")').click({ noWaitAfter: true })
await cp.waitForURL(/#\/(?:editor|drop)\//, { timeout: 30000 })
    await bridgeLegacy(cp)
    visitorAEditorUrl = cp.url()
    visitorADemoId = (visitorAEditorUrl.match(/#\/(?:editor|editor-legacy)\/([^/?]+)/) || [])[1] || ''
    await waitEditorReady(cp)
    await sleep(600)
    const apiUrls = await cp.evaluate(async () => {
      const vid = (localStorage.getItem('music-reel-demo-video-id') || '')
      const headers = { 'x-visitor-id': localStorage.getItem('music-reel-visitor-id') || '' }
      const list = await fetch('/api/videos', { headers }).then((r) => r.json())
      const songs = await fetch('/api/songs', { headers }).then((r) => r.json())
      return {
        vid,
        videos: (list.videos || []).length,
        videoUrls: (list.videos || []).flatMap((v) => [v.resultUrl, v.coverUrl]).filter(Boolean),
        songUrls: (songs.songs || []).map((s) => s.audioUrl).filter(Boolean),
      }
    })
    // 只允许「相对路径」或平台存储域名 https://adep.top/...；绑定站点自身域名 / 本机端口的绝对地址均视为违规
    const absoluteUrls = [...apiUrls.videoUrls, ...apiUrls.songUrls].filter((u) => /^https?:\/\//i.test(u))
    const badUrls = absoluteUrls.filter((u) => !/^https:\/\/adep\.top\//i.test(u))
    add('C6 接口返回的作品/歌曲地址不绑定站点域名（相对路径或平台存储域名 adep.top，R1-02）', apiUrls.videos >= 1 && badUrls.length === 0, { ...apiUrls, badUrls })
  } catch (e) {
    errors.push('[C1][fatal] ' + (e.stack || e.message))
  }

  // C7. 访客隔离（R1-01）：新浏览器上下文（访客 B）看不到访客 A 的示例作品，直接打开 A 的编辑器链接被拒
  try {
    const dctx = await newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
    const dp = await newPage(dctx, 'C2', { expect404: true })
    await gotoReady(dp, BASE + '/#/gallery', { route: ROUTE.gallery })
    await sleep(900)
    const bGalleryCards = await dp.locator('.g-card').count()
    const bHomeText = await dp.evaluate(async () => {
      const headers = { 'x-visitor-id': localStorage.getItem('music-reel-visitor-id') || '' }
      const list = await fetch('/api/videos', { headers }).then((r) => r.json())
      return { visitor: localStorage.getItem('music-reel-visitor-id'), videos: (list.videos || []).length }
    })
    await gotoReady(dp, BASE + '/#/gallery', { route: ROUTE.gallery })
    await sleep(600)
    await dp.screenshot({ path: join(OUT, `${TAG}-visitor-b-gallery.png`) })
    // 访客 B 直接访问访客 A 的作品链接
    let bEditorShowsNotFound = false
    if (visitorAEditorUrl) {
      await gotoReady(dp, visitorAEditorUrl, { route: ROUTE.legacy })
      let txt = ''
      for (let i = 0; i < 30; i++) {
        await sleep(500)
        // H21 / v3.68：只认 Editor 专用错误面板 `.editor-error`，不再扫整页 body 正文（避免全局静态文案/残留 DOM 误命中）
        const errPanel = dp.locator('.editor-error')
        if (await errPanel.count()) {
          txt = await errPanel.innerText().catch(() => '')
          bEditorShowsNotFound = /不存在|已删除|未找到|无法打开|404/.test(txt) && !/36\s*\/\s*36/.test(txt)
          if (bEditorShowsNotFound) break
        }
      }
      await dp.screenshot({ path: join(OUT, `${TAG}-visitor-b-open-a-url.png`) })
    }
    add('C7 访客隔离（浏览器端）：B 看不到 A 的作品，直访 A 的链接被拒、无数据泄露', bGalleryCards === 0 && bHomeText.videos === 0 && bEditorShowsNotFound && bHomeText.visitor !== '', { bGalleryCards, bVideos: bHomeText.videos, bEditorShowsNotFound })
    await dctx.close()
  } catch (e) {
    errors.push('[C2][fatal] ' + (e.stack || e.message))
  }
  await cctx.close()
}

// ---------- D. 第 3 轮 UI 细节回归（R3-03..R3-07） ----------
{
  // D1/D2：移动端首页 —— 浮签不压曲名、顶栏 AI 配置入口可读可点（P2-65 ④ 后窄屏只显图标 + aria-label）
  const mctx2 = await newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN' })
  const mp2 = await newPage(mctx2, 'D1')
  try {
    await gotoReady(mp2, BASE + '/#/', { route: ROUTE.home })
    await sleep(900)
    const mh = await mp2.evaluate(() => {
      const c2 = document.querySelector('.float-chip.c2')
      const c2Visible = !!c2 && getComputedStyle(c2).display !== 'none' && c2.getBoundingClientRect().width > 0
      const hit = (a, b) => a && b && a.left < b.right - 2 && b.left < a.right - 2 && a.top < b.bottom - 2 && b.top < a.bottom - 2
      const cap = document.querySelector('.mock-caption')?.getBoundingClientRect()
      const sub = document.querySelector('.mock-sub')?.getBoundingClientRect()
      const chips = [...document.querySelectorAll('.float-chip')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.getBoundingClientRect())
      const coversCaption = !!cap && chips.some((r) => hit(r, cap))
      const coversSub = !!sub && chips.some((r) => hit(r, sub))
      const aiBtn = document.querySelector('.ai-cfg-btn')
      // P2-65 ④：≤430 窄屏顶栏单行，AI 入口只显图标（短标签「AI」隐藏），语义靠 aria-label + ≥32×32 热区
      const aiLabel = aiBtn?.getAttribute('aria-label') || ''
      const aiRect = aiBtn?.getBoundingClientRect()
      return {
        c2Visible, coversCaption, coversSub, aiLabel,
        aiW: aiRect ? Math.round(aiRect.width) : 0,
        aiH: aiRect ? Math.round(aiRect.height) : 0,
        aiFullyVisible: !!aiRect && aiRect.width > 0 && aiRect.left >= 0 && aiRect.right <= window.innerWidth,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
      }
    })
    await mp2.screenshot({ path: join(OUT, `${TAG}-d1-mobile-home-topbar.png`) })
    add('D1 移动端首页浮签不再压住样机曲名 / 副标题（R3-04）', !mh.c2Visible && !mh.coversCaption && !mh.coversSub, mh)
    add('D2 移动端顶栏 AI 配置入口为 ≥32×32 图标按钮、aria-label 可读、完整在视口内且无横向溢出（R3-05 / P2-65 ④）',
      /AI/i.test(mh.aiLabel) && mh.aiW >= 32 && mh.aiH >= 32 && mh.aiFullyVisible && mh.overflowX <= 1, mh)
  } catch (e) {
    errors.push('[D1][fatal] ' + (e.stack || e.message))
  }
  await mctx2.close()

  // D3/D4：桌面编排台 —— 画面 tab 渐变模式无重复上传行；toast 不压播放控件 / 状态条（R3-06 / R3-03）
  const dctx2 = await newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const dp2 = await newPage(dctx2, 'D2')
  try {
    await gotoReady(dp2, BASE + '/#/', { route: ROUTE.home })
    await sleep(400)
    await dp2.locator('button:has-text("一键体验示例作品")').click({ noWaitAfter: true })
await dp2.waitForURL(/#\/(?:editor|drop)\//, { timeout: 30000 })
    await bridgeLegacy(dp2)
    await waitEditorReady(dp2)
    await dp2.locator('.insp-tab').first().waitFor({ state: 'visible', timeout: 60000 })
    await sleep(600)
    // 慢速软件渲染下 Playwright 的「stable」等 rAF 判定可能被渲染循环饿死（30s 超时，2026-12-27 CI 实测），
    // 与下方「声音」tab 同口径：直接派发 click，Vue 处理器等价触发
    await dp2.locator('.insp-tab:has-text("画面")').dispatchEvent('click')
    await sleep(500)
    const gradRow = await dp2.locator('.file-row').count()
    await dp2.screenshot({ path: join(OUT, `${TAG}-d3-scene-gradient.png`) })
    await dp2.locator('.seg button:has-text("上传背景图")').dispatchEvent('click')
    await sleep(500)
    const imgRow = await dp2.locator('.file-row').count()
    await dp2.screenshot({ path: join(OUT, `${TAG}-d3-scene-image.png`) })
    await dp2.locator('.seg button:has-text("渐变底色")').dispatchEvent('click')
    await sleep(300)
    add('D3 画面 tab 渐变模式不重复显示「上传背景图」行，切到图片模式才出现选图行（R3-06）', gradRow === 0 && imgRow === 1, { gradRow, imgRow })

    // toast：点「声音」→「重新分析」触发「正在重新分析音频节拍…」
    // 慢速软件渲染下（已加载大背景图）Playwright 稳定性检查可能被 rAF 饿死：直接派发 click，Vue 处理器等价触发
    await dp2.locator('.insp-tab:has-text("声音")').dispatchEvent('click')
    await sleep(500)
    await dp2.locator('.mini-btn:has-text("重新分析")').dispatchEvent('click')
    await dp2.waitForTimeout(450)
    const m = await dp2.evaluate(() => {
      const hit = (a, b) => a.left < b.right - 2 && b.left < a.right - 2 && a.top < b.bottom - 2 && b.top < a.bottom - 2
      const toasts = [...document.querySelectorAll('.toast-pill')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0)
      const sels = ['.play-btn', '.status-chip', '.export-btn', '.download-btn', '.stage', '.insp-tabs', '.topbar-right', '.brand', '.editor-title', '.title-input']
      const hits = []
      for (const s of sels) for (const e of document.querySelectorAll(s)) {
        const r = e.getBoundingClientRect()
        if (r.width === 0 || r.height === 0) continue
        if (toasts.some((t) => hit(t, r))) hits.push(s)
      }
      const t = toasts[0]
      return { toastCount: toasts.length, toastRect: t ? { x: Math.round(t.x), y: Math.round(t.y), w: Math.round(t.width), h: Math.round(t.height) } : null, hits: [...new Set(hits)] }
    })
    await dp2.screenshot({ path: join(OUT, `${TAG}-d4-editor-toast.png`) })
    add('D4 桌面编排台 toast 不遮挡播放键 / 状态条 / 舞台 / 导出按钮 / 标签栏（R3-03）', m.toastCount >= 1 && m.hits.length === 0, m)
  } catch (e) {
    errors.push('[D2][fatal] ' + (e.stack || e.message))
  }
  await dctx2.close()
}

// ---------- E. 第 4 轮优化回归（R4-02 作品库懒加载 / R4-05 下载进度 / R4-06 AI 按钮失焦） ----------
// 用本地拦截 /api/videos 与 /api/audio 构造「访客有 2 条已导出分片成片」的场景，不依赖真实 14MB 成片与弱网。
{
  const ectx = await newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', acceptDownloads: true })
  const ep = await newPage(ectx, 'E')
  const PROJ = '0e8976ca-11fb-4201-a78c-ed517de12335'
  const partUrl = (name) => `https://adep.top/api/v1/projects/${PROJ}/files/${encodeURIComponent(name)}`
  const mkVideo = (id, title) => ({
    id, title, status: 'exported', updatedAt: Date.now(), coverUrl: '', config: {},
    resultUrl: partUrl(`videos/${id}.res.part0`),
    resultParts: { mime: 'video/webm', urls: [partUrl(`videos/${id}.res.part0`), partUrl(`videos/${id}.res.part1`)] },
  })
  const audioReqs = []
  const BYTES8 = Buffer.from([26, 69, 223, 163, 26, 69, 223, 163]).toString('base64')
  // 仅拦截列表接口 GET /api/videos，其余 /api/* 透传
  await ectx.route('**/api/videos', (route) => {
    const u = new URL(route.request().url())
    if (u.pathname === '/api/videos' && route.request().method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, videos: [mkVideo('id_lazy_a', '懒加载测试成片 A'), mkVideo('id_lazy_b', '懒加载测试成片 B')] }) })
    }
    return route.continue()
  })
  // 模拟弱网分片代理：每片 1.1s 延迟后返回 8 字节（total=8 → 只需 1 次取数即拼完该片）
  await ectx.route('**/api/audio**', async (route) => {
    audioReqs.push({ url: route.request().url(), at: Date.now() })
    await sleep(1100)
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, total: 8, via: 'mock', b64: BYTES8 }) })
  })
  try {
    // E1. 懒加载：打开含 2 条已导出分片成片的作品库，不发起任何 /api/audio 预取，视频也无 src
    await gotoReady(ep, BASE + '/#/gallery', { route: ROUTE.gallery })
    await sleep(1600)
    const onOpen = await ep.evaluate(() => ({
      cards: document.querySelectorAll('.g-card').length,
      srcKinds: [...document.querySelectorAll('.g-card video')].map((v) => String(v.getAttribute('src') || '').slice(0, 5)),
      perfAudio: performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/audio')).length,
    }))
    const reqsOnOpen = audioReqs.length
    await ep.screenshot({ path: join(OUT, `${TAG}-e-gallery-lazy-open.png`) })
    add('E1 作品库打开不预取分片成片（无 /api/audio 请求、video 无 src，R4-02）', onOpen.cards === 2 && reqsOnOpen === 0 && onOpen.perfAudio === 0 && onOpen.srcKinds.every((k) => k === ''), { ...onOpen, audioReqsOnOpen: reqsOnOpen })

    // E2. 悬停后才组装：先显示「正在加载成片…」，完成后该卡片 video 绑定 blob:，未悬停卡片仍不拉取
    await ep.locator('.g-card .thumb').first().hover()
    await ep.locator('.thumb-loading').first().waitFor({ state: 'visible', timeout: 4000 }).catch(() => {})
    const loadingText = await ep.locator('.thumb-loading').first().innerText().catch(() => '')
    const loadingShot = await ep.locator('.g-card').first().screenshot({ path: join(OUT, `${TAG}-e-gallery-loading.png`) }).then(() => true).catch(() => false)
    add('E2 悬停触发组装期间显示「正在加载成片…」轻量提示（R4-02）', /正在加载成片/.test(loadingText) && loadingShot === true, loadingText.replace(/\s+/g, ' ').trim())
    // 鼠标移开（不自动播放 8 字节桩数据），字节仍会取回并绑定 blob: src
    await ep.mouse.move(4, 4)
    await ep.waitForFunction(() => {
      const v = document.querySelector('.g-card video')
      return v && String(v.getAttribute('src') || '').startsWith('blob:')
    }, null, { timeout: 20000 })
    await sleep(300)
    const afterHover = await ep.evaluate(() => ({
      srcKinds: [...document.querySelectorAll('.g-card video')].map((v) => String(v.getAttribute('src') || '').slice(0, 5)),
      loadingLeft: document.querySelectorAll('.thumb-loading').length,
    }))
    const reqsForFirst = audioReqs.length
    add('E3 仅悬停的卡片按需组装（blob: src），未悬停卡片不拉取且加载提示已消失（R4-02）', reqsForFirst === 2 && afterHover.srcKinds[0] === 'blob:' && afterHover.srcKinds[1] === '' && afterHover.loadingLeft === 0, { audioReqs: reqsForFirst, ...afterHover })
    await ep.screenshot({ path: join(OUT, `${TAG}-e-gallery-after-hover.png`) })

    // E4. 未组装过的分片成片点「下载」：2 片 × 1.1s 期间按钮显示「下载中 xx%」进度（R4-05）
    const dlBtn = ep.locator('.g-card').nth(1).locator('.actions button:has-text("下载")')
    const seenLabels = []
    const labelProbe = setInterval(async () => {
      try { const t = (await dlBtn.innerText()).replace(/\s+/g, ' ').trim(); if (t && !seenLabels.includes(t)) seenLabels.push(t) } catch { /* 忽略 */ }
    }, 100)
    const [dl] = await Promise.all([ep.waitForEvent('download', { timeout: 30000 }), dlBtn.click({ noWaitAfter: true })])
    clearInterval(labelProbe)
    add('E4 分片成片下载中按钮显示百分比进度（R4-05）', seenLabels.some((t) => /下载中\s*\d+%/.test(t)), { seenLabels, file: dl.suggestedFilename(), audioReqsTotal: audioReqs.length })

    // E5. 关闭 AI 配置弹窗后，顶栏 AI 按钮不残留 focus ring（已主动失焦、:focus-visible 不命中，R4-06）
    await gotoReady(ep, BASE + '/#/', { route: ROUTE.home })
    await sleep(600)
    await ep.locator('.topbar .ai-cfg-btn').click({ noWaitAfter: true })
    await ep.locator('.ai-dialog').waitFor({ state: 'visible', timeout: 4000 })
    await sleep(350)
    await ep.keyboard.press('Escape')
    await ep.locator('.ai-dialog').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})
    await sleep(400)
    const aiFocus = await ep.evaluate(() => {
      const btn = document.querySelector('.topbar .ai-cfg-btn')
      const ae = document.activeElement
      return {
        dialogOpen: !!document.querySelector('.ai-dialog'),
        activeIsBtn: !!btn && ae === btn,
        activeTag: ae ? `${ae.tagName}.${String(ae.className || '').split(' ')[0]}` : '',
        focusVisible: !!btn && btn.matches(':focus-visible'),
        outlineStyle: btn ? getComputedStyle(btn).outlineStyle : '',
      }
    })
    await ep.screenshot({ path: join(OUT, `${TAG}-e-ai-btn-after-close.png`) })
    add('E5 关闭 AI 弹窗后顶栏按钮不残留粉色 focus ring（R4-06）', !aiFocus.dialogOpen && !aiFocus.activeIsBtn && !aiFocus.focusVisible, aiFocus)
  } catch (e) {
    errors.push('[E][fatal] ' + (e.stack || e.message))
  }
  await ectx.close()
}

// ---------- F. 第 5 轮回归（R5 直传直取：直链 <video> 流式播放 / fetch(直链) 下载 / 上传进度文案） ----------
// 通过拦截 /api/videos、/api/songs/upload-url|upload-complete 与 adep.top 存储请求（PUT 201 / GET 200），
// 在本地不依赖真实平台即可验证前端直传直取链路。
{
  const fctx = await newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', acceptDownloads: true })
  const fp = await newPage(fctx, 'F')
  const PROJ = '0e8976ca-11fb-4201-a78c-ed517de12335'
  const DIRECT_URL = `https://adep.top/api/v1/projects/${PROJ}/files/${encodeURIComponent('videos/id_direct_f.webm')}`
  const tiny = readFileSync(join(ROOT, 'scripts/verify/fixtures/tiny.webm'))
  const audioBytes = readFileSync(join(ROOT, 'public/assets/audio/piano-slow-fast.m4a'))
  const audioReqs = []
  const putCalls = []
  let issued = null
  let lastUploadUrl = ''
  const songId = 'id_direct_f_song'
  const preflights = []
  // 本地直传落点（真实跨域 PUT + CORS 预检）：模拟平台存储路由 OPTIONS 204 / PUT 201，并延迟 800ms 便于观察「上传中 x%」
  const CORS = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, HEAD, PUT, OPTIONS',
    'access-control-allow-headers': 'content-type, range, cache-control, if-none-match',
    'access-control-max-age': '86400',
  }
  // 仅本地走查时起 127.0.0.1 存根（可做真实浏览器跨域预检：fctx 的 route 拦截会让 Chromium 跳过 OPTIONS）；
  // 线上走查页是 https 公网源，浏览器 Private Network Access 会拦截对 loopback 的请求，故线上改用 route 拦截 adep.top PUT 来观测直传。
  const IS_LOCAL = /127\.0\.0\.1|localhost/.test(BASE)
  const putSrv = IS_LOCAL
    ? Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        async fetch(req) {
          if (req.method === 'OPTIONS') {
            preflights.push({ origin: req.headers.get('origin') || '', reqMethod: req.headers.get('access-control-request-method') || '', reqHeaders: req.headers.get('access-control-request-headers') || '' })
            return new Response(null, { status: 204, headers: CORS })
          }
          if (req.method === 'PUT') {
            const buf = await req.arrayBuffer()
            putCalls.push({ url: req.url, contentType: req.headers.get('content-type') || '', size: buf.byteLength, hasVisitorHeader: !!req.headers.get('x-visitor-id') })
            await sleep(800)
            return new Response('', { status: 201, headers: CORS })
          }
          return new Response('', { status: 404, headers: CORS })
        },
      })
    : null
  await fctx.route('**/api/videos', (route) => {
    const u = new URL(route.request().url())
    if (u.pathname === '/api/videos' && route.request().method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, videos: [{ id: 'id_direct_f', title: '直传单文件成片 F', status: 'exported', updatedAt: Date.now(), coverUrl: '', config: {}, resultUrl: DIRECT_URL, resultParts: null }] }) })
    }
    return route.continue()
  })
  await fctx.route('**/api/audio**', (route) => {
    audioReqs.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'NOT_EXPECTED' }) })
  })
  await fctx.route('**/api/songs/upload-url', (route) => {
    issued = { uploadId: 'uplocalf0123456789', path: 'songs/up_uplocalf0123456789.m4a' }
    const uploadUrl = IS_LOCAL
      ? `http://127.0.0.1:${putSrv.port}/api/v1/projects/local/files/${encodeURIComponent(issued.path)}?x-expires=999&x-signature=s&x-prefix=songs%2F&x-visibility=public`
      : `https://adep.top/api/v1/projects/local/files/${encodeURIComponent(issued.path)}?x-expires=999&x-signature=s&x-prefix=songs%2F&x-visibility=public`
    lastUploadUrl = uploadUrl
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...issued, uploadUrl, expiresAt: new Date(Date.now() + 900000).toISOString() }) })
  })
  await fctx.route('**/api/songs/upload-complete', (route) => {
    const audioUrl = `https://adep.top/api/v1/projects/${PROJ}/files/${encodeURIComponent(issued?.path || 'songs/up_uplocalf0123456789.m4a')}`
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, via: 'direct', song: { id: songId, title: '直传上传 F', source: 'upload', audioUrl, audioParts: null, durationMs: 30000, lyrics: { lines: [] }, status: 'succeeded', createdAt: Date.now() } }) })
  })
  await fctx.route('https://adep.top/**', async (route) => {
    const req = route.request()
    const u = new URL(req.url())
    if (req.method() === 'OPTIONS') {
      preflights.push({ origin: req.headers()['origin'] || '', reqMethod: req.headers()['access-control-request-method'] || '', reqHeaders: req.headers()['access-control-request-headers'] || '' })
      return route.fulfill({ status: 204, headers: CORS, body: '' })
    }
    if (req.method() === 'PUT') {
      const buf = req.postDataBuffer() || Buffer.alloc(0)
      putCalls.push({ url: req.url(), contentType: req.headers()['content-type'] || '', size: buf.length, hasVisitorHeader: !!req.headers()['x-visitor-id'] })
      await sleep(800)
      return route.fulfill({ status: 201, headers: CORS, body: '' })
    }
    if (req.method() !== 'GET') return route.fulfill({ status: 405, headers: { 'access-control-allow-origin': '*' }, body: '' })
    const isSong = /songs(%2F|\/)/.test(u.pathname)
    if (!isSong) await sleep(350) // 模拟成片下载耗时，便于观察「下载中」按钮进度
    return route.fulfill({ status: 200, contentType: isSong ? 'audio/mp4' : 'video/webm', headers: { 'access-control-allow-origin': '*' }, body: isSong ? audioBytes : tiny })
  })
  try {
    // F1. 作品库直传单文件：直接 <video src=adep.top 直链>，打开无 /api/audio
    await gotoReady(fp, BASE + '/#/gallery', { route: ROUTE.gallery })
    await sleep(900)
    const open = await fp.evaluate(() => {
      const v = document.querySelector('.g-card video')
      return { src: v ? String(v.getAttribute('src') || '') : '', cards: document.querySelectorAll('.g-card').length }
    })
    add('F1 作品库直传单文件成片直接绑定 adep.top 直链（<video src> 不拼 Blob），且打开不请求 /api/audio', open.cards === 1 && open.src === DIRECT_URL && audioReqs.length === 0, { ...open, audioReqs: audioReqs.length })
    // F2. 悬停直链成片即播（原生流式播放）
    await fp.locator('.g-card .thumb').hover()
    const played = await fp.waitForFunction(() => {
      const v = document.querySelector('.g-card video')
      return v && v.readyState >= 2 && v.currentTime > 0 && !v.paused
    }, null, { timeout: 8000 }).then(() => true).catch(() => false)
    const playState = await fp.evaluate(() => { const v = document.querySelector('.g-card video'); return { src: String(v.currentSrc || v.src || ''), currentTime: v.currentTime, paused: v.paused, readyState: v.readyState } })
    add('F2 悬停直链成片即播（<video> 原生流式播放，不经 /api/audio 代理）', played && playState.src === DIRECT_URL && audioReqs.length === 0, playState)
    await fp.screenshot({ path: join(OUT, `${TAG}-f-gallery-direct-playing.png`) })
    await fp.mouse.move(4, 4)
    // F3. 下载走 fetch(直链)→Blob 保存，字节与原成片一致
    const dlBtn = fp.locator('.g-card .actions button:has-text("下载")')
    const dlLabels = []
    const lp = setInterval(async () => { try { const t = (await dlBtn.innerText()).replace(/\s+/g, ' ').trim(); if (t && !dlLabels.includes(t)) dlLabels.push(t) } catch { /* 忽略 */ } }, 60)
    const [dl] = await Promise.all([fp.waitForEvent('download', { timeout: 15000 }), dlBtn.click({ noWaitAfter: true })])
    clearInterval(lp)
    const dlBytes = readFileSync(await dl.path())
    add('F3 直传单文件下载走 fetch(直链)→Blob 保存，文件字节与原成片一致（按钮有下载反馈）', dlBytes.length === tiny.length && dlBytes.equals(tiny) && dl.suggestedFilename() === 'reel.webm' && dlLabels.some((t) => /下载中/.test(t)), { bytes: dlBytes.length, suggested: dl.suggestedFilename(), labels: dlLabels, audioReqs: audioReqs.length })

    // F4. 上传歌曲直传：XHR PUT 到 adep.top 签名 URL（不带访客头），按钮显示「上传中 x%」，未走旧 multipart 接口
    const uploadPosts = []
    fp.on('request', (r) => { console.error('[req]', r.method(), r.url()) })
    fp.on('request', (r) => { try { if (r.method() === 'POST' && /\/api\/songs\/upload$/.test(new URL(r.url()).pathname)) uploadPosts.push(r.url()) } catch { /* 忽略 */ } })
    await gotoReady(fp, BASE + '/#/composer?mode=upload', { route: ROUTE.composer })
    await sleep(600)
    await fp.locator('input[type=file]').first().setInputFiles(join(ROOT, 'public/assets/audio/piano-slow-fast.m4a'))
    await sleep(800)
    await fp.fill('#up-title', '直传上传 F')
    const btnTexts = []
    const bp = setInterval(async () => { try { const t = (await fp.locator('.form-actions .btn.primary').innerText()).replace(/\s+/g, ' ').trim(); if (t && !btnTexts.includes(t)) btnTexts.push(t) } catch { /* 忽略 */ } }, 60)
    await fp.locator('button:has-text("上传并继续")').click({ noWaitAfter: true })
    await fp.waitForSelector('.song-card', { state: 'visible', timeout: 30000 })
    clearInterval(bp)
    await sleep(300)
    const songPuts = putCalls.filter((c) => /uplocalf0123456789/.test(c.url || ''))
    const post = songPuts[0] || {}
    // F5. 真实浏览器跨域预检（仅本地）：fctx 的 route 拦截会让 Chromium 跳过预检，故用无拦截的裸 context 直接 XHR PUT 本地存根，确认真实 OPTIONS 204 + CORS 头
    let pfRes = null
    let pfOk = true
    if (IS_LOCAL) {
      const pctx = await newContext()
      const pfp = await pctx.newPage()
      await pfp.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
      const pfUrl = lastUploadUrl.replace('up_uplocalf0123456789.m4a', 'up_preflight_check.m4a')
      pfRes = await pfp.evaluate((u) => new Promise((res) => {
        const x = new XMLHttpRequest(); x.open('PUT', u); x.setRequestHeader('content-type', 'audio/x-m4a')
        x.onload = () => res(x.status); x.onerror = () => res('err'); x.send(new Blob([new Uint8Array(8)], { type: 'audio/x-m4a' }))
      }), pfUrl)
      await pctx.close()
      const pf = preflights[0] || {}
      pfOk = pfRes === 201 && preflights.length >= 1 && pf.reqMethod === 'PUT' && /5173/.test(pf.origin || '')
    }
    // 线上 route 拦截路径拿不到请求体字节与逐字节上传进度事件（真实浏览器直传进度由 prod-e2e --case=big/export 实测「上传中 x%」「上传成片 x%」），本地存根则严格校验
    const sizeOk = IS_LOCAL ? post.size === audioBytes.length : (post.size === 0 || post.size === audioBytes.length)
    const progOk = IS_LOCAL ? btnTexts.some((t) => /上传中\s*\d+%/.test(t)) : btnTexts.some((t) => /上传中/.test(t))
    add('F4 上传歌曲优先直传：XHR PUT 到签名 URL（跨域预检 204 + PUT 201，不带 x-visitor-id），按钮显示「上传中 x%」，未走旧 multipart 接口',
      songPuts.length === 1 && /x-visibility=public/.test(post.url || '') && sizeOk && !post.hasVisitorHeader && /^audio\//.test(post.contentType || '') && pfOk && progOk && uploadPosts.length === 0,
      { putCalls: songPuts.length, urlHasVis: /x-visibility=public/.test(post.url || ''), size: post.size, hasVisitorHeader: post.hasVisitorHeader, contentType: post.contentType, preflightPutStatus: pfRes, preflights, btnTexts, uploadPosts, preflightChecked: IS_LOCAL })
    await fp.screenshot({ path: join(OUT, `${TAG}-f-upload-direct.png`) })
  } catch (e) {
    errors.push('[F][fatal] ' + (e.stack || e.message))
  }
  if (putSrv) putSrv.stop(true)
  await fctx.close()
}

await browser.close()
await resolveSuspectApi()
let cleanup = null
if (CLEANUP) {
  cleanup = await cleanupVisitors(BASE, [...trackedVisitors])
  for (const f of cleanup.failed) errors.push('[cleanup] ' + f)
  console.log('CLEANUP', JSON.stringify({ visitors: cleanup.visitors, videosDeleted: cleanup.videosDeleted, songsDeleted: cleanup.songsDeleted, failed: cleanup.failed }))
}
writeFileSync(join(OUT, `${TAG}-functional.json`), JSON.stringify({ results, errors, transient, ...(cleanup ? { cleanup: { visitors: cleanup.visitors, videosDeleted: cleanup.videosDeleted, songsDeleted: cleanup.songsDeleted, failed: cleanup.failed } } : {}) }, null, 2))
console.log(JSON.stringify({ results: results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.name} ${typeof r.detail === 'string' ? r.detail : JSON.stringify(r.detail)}`), errors, transient }, null, 2))
process.exit(results.every((r) => r.ok) && errors.length === 0 ? 0 : 1)