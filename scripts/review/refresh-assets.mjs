// 视觉物料刷新（v0.3.0 / P2-45）：按线上（或指定 --base）新 UI 重截 docs/screenshots 6 张 + 重录 preview.webp 动画 + 重制 social-preview.png。
// 用法：bun scripts/review/refresh-assets.mjs [--base=https://music-reel.adep.top] [--work=output/assets-refresh]
// 产物：docs/screenshots/{home,composer,gallery,drop-guard,drop-stage,star-hover}.png（1440×900）、
//       preview.webp（640×1136 动画 WebP，~13s）、docs/social-preview.png（1280×640）。
// v3.29 起默认方案 = 3D 纸墙（#/drop/:id）：本脚本不再 bridgeLegacy 绕去旧 2D 编排台；
// 导航统一走 scripts/review/nav.mjs 的 gotoReady（domcontentloaded + 关键选择器就绪，networkidle 仅可选短等待，H20）。
// 守卫卡 / 拆句成品由线上真实路径造数据：POST /api/songs（带歌词 + 节拍）→ POST /api/videos → 打开 #/drop/:id。
// 走查结束按访客 id 清理线上产生的示例作品/草稿/歌曲（cleanupVisitor，R6-02 同步清对象与 uploads 行）。
// 依赖本机 webp 工具链（cwebp / webpmux，homebrew webp）与 playwright-core + Chrome。
import { chromium } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { findChrome } from '../verify/browser.mjs'
import { cleanupVisitor } from './cleanup.mjs'
import { gotoReady } from './nav.mjs'

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/)
    return m ? [m[1], m[2] ?? '1'] : [a, '1']
  })
)
const ROOT = resolve(import.meta.dir, '../..')
const BASE = (args.base || 'https://music-reel.adep.top').replace(/\/$/, '')

const SHOTS = resolve(ROOT, args['shots-dir'] || 'docs/screenshots')
const WORK = resolve(ROOT, args.work || 'output/assets-refresh')
const PREVIEW = resolve(ROOT, args.preview || 'preview.webp')
const SOCIAL = resolve(ROOT, args.social || 'docs/social-preview.png')
const FRAMES_DIR = join(WORK, 'frames')
const VISITOR = `mr-assets-${Date.now().toString(36)}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
mkdirSync(SHOTS, { recursive: true })
mkdirSync(WORK, { recursive: true })
rmSync(FRAMES_DIR, { recursive: true, force: true })
mkdirSync(FRAMES_DIR, { recursive: true })

const report = { base: BASE, visitor: VISITOR, startedAt: new Date().toISOString(), shots: [], preview: null, social: null, checks: {}, errors: [], cleanup: null }
const fail = (m) => { report.errors.push(m); console.log('ERR', m) }

// ---------- 夹具：与 verify-fast-song-guard / P241 认证过的两档同源 ----------
const RHYTHM_VERSION = 1
const PHRASE = '弹珠落片霜玻风铃月光落旧窗台夜色白温柔'
const FIXTURE_AUDIO = '/assets/audio/piano-slow-fast.m4a'

function buildFixture(beatMs, lines, cpl, startMs = 400, durMs = 45000) {
  const ln = []
  for (let i = 0; i < lines; i++) {
    const text = Array.from({ length: cpl }, (_, k) => PHRASE[(i * cpl + k) % PHRASE.length]).join('')
    ln.push({ startMs: startMs + i * cpl * beatMs, text })
  }
  const beats = [], fast = []
  for (let t = startMs; t < durMs - 200; t += beatMs) { beats.push(Math.round(t)); fast.push(1) }
  return { lines: ln, rhythm: { version: RHYTHM_VERSION, beats, fast, beatPeriod: beatMs }, durMs }
}

async function createFixture(page, { title, lines, rhythm, durMs }) {
  return page.evaluate(async ({ title, lines, rhythm, durMs, audioUrl }) => {
    const vid = localStorage.getItem('music-reel-visitor-id') || ''
    const headers = { 'content-type': 'application/json', 'x-visitor-id': vid }
    const songRes = await fetch('/api/songs', {
      method: 'POST', headers,
      body: JSON.stringify({ title, audioUrl, durationMs: durMs, source: 'upload', lyrics: { lines }, rhythm }),
    }).then((r) => r.json())
    if (!songRes?.song?.id) throw new Error('song create fail: ' + JSON.stringify(songRes).slice(0, 200))
    const videoRes = await fetch('/api/videos', {
      method: 'POST', headers,
      body: JSON.stringify({ title, songId: songRes.song.id, config: { stage: 'drop', renderLyrics: true, genLyrics: false, autoLyrics: false } }),
    }).then((r) => r.json())
    if (!videoRes?.video?.id) throw new Error('video create fail: ' + JSON.stringify(videoRes).slice(0, 200))
    return { videoId: videoRes.video.id, songId: songRes.song.id }
  }, { title, lines, rhythm, durMs, audioUrl: FIXTURE_AUDIO })
}

async function readGuard(page) {
  return page.evaluate(() => {
    const card = document.querySelector('.frost-guard')
    if (!card) return null
    const q = (s) => card.querySelector(s)?.textContent?.trim().replace(/\s+/g, ' ') || ''
    return {
      headline: q('.guard-title'),
      reason: q('.guard-reason'),
      suggestion: q('.guard-suggest'),
      actionBtns: [...card.querySelectorAll('.guard-actions button')].map((b) => b.textContent.trim()),
      detail: q('.guard-detail'),
    }
  })
}

// 稳定态判定（D2/D3 返工）：舞台遮罩已消失、无残留 toast、字体加载完成、正文无任何加载态文案。
// 对外物料不许出现「正在搭建 / 节拍解析中 / 正在重建」之类转圈文案，也不许压着瞬时 toast 截图。
async function waitStable(page, { timeout = 90000 } = {}) {
  await page.waitForFunction(() => {
    if (document.querySelector('.stage-mask')) return false
    if (document.querySelectorAll('.toast-pill').length) return false
    if (document.fonts.status !== 'loaded') return false
    if (/正在搭建|节拍解析中|正在对齐|正在换一套|正在按新的对位|正在比选|正在读取作品|正在重建/.test(document.body.innerText || '')) return false
    return true
  }, null, { timeout })
}

// 守卫态下导出按钮的视觉与可点性核查（H19：超域禁导出；只记录结论，不改行为）。
async function readGuardExportBtn(page) {
  return page.evaluate(() => {
    const b = document.querySelector('.export-btn')
    if (!b) return null
    const cs = getComputedStyle(b)
    return { disabled: b.disabled, opacity: cs.opacity, cursor: cs.cursor, text: b.textContent.trim() }
  })
}

// 缺陷扫描：可见文案里不许出现 undefined / 裸露技术码（技术码只允许进折叠「诊断详情」）。
async function scanVisibleDefects(page, label) {
  const found = await page.evaluate(() => {
    const body = document.body.innerText || ''
    const bad = []
    if (/undefined|NaN/.test(body)) bad.push('body 含 undefined/NaN')
    if (/P241/.test(body)) bad.push('body 含内部夹具代号 P241')
    const codes = [...body.matchAll(/E_[A-Z_]+/g)].map((m) => m[0])
    const visibleCodes = codes.filter((c) => {
      // 技术码只允许出现在 <details> 折叠内
      const el = [...document.querySelectorAll('details')].some((d) => d.textContent.includes(c))
      return !el
    })
    if (visibleCodes.length) bad.push('可见技术码: ' + [...new Set(visibleCodes)].join(','))
    return bad
  })
  for (const b of found) fail(`[${label}] ${b}`)
}

const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', '--use-gl=angle', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
})
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'zh-CN' })
await ctx.addInitScript((v) => { try { if (!localStorage.getItem('music-reel-visitor-id')) localStorage.setItem('music-reel-visitor-id', v) } catch { /* ignore */ } }, VISITOR)
const page = await ctx.newPage()
page.on('pageerror', (e) => fail('[pageerror] ' + e.message))
// 夹具 A/B 由本脚本在走查中删除，删除后旧页面挂起的在途请求回 404 属预期流程噪声，单列不记为产品缺陷。
const fixtureIds = new Set()
let real404 = false
page.on('response', (r) => {
  const m = r.url().match(/\/api\/videos\/([^/?#]+)/)
  if (r.status() === 404) {
    if (m && fixtureIds.has(m[1])) (report.fixture404 ||= []).push(r.url())
    else { real404 = true; fail('[404] ' + r.url() + ' @ ' + page.url()) }
  }
})
page.on('console', (m) => {
  if (m.type() !== 'error') return
  if (/ERR_NETWORK_CHANGED|ERR_NETWORK_IO_SUSPENDED|ERR_INTERNET_DISCONNECTED/.test(m.text())) return
  // 浏览器对资源 404 会另打一条无 URL 的 console 错误；与夹具 404 同源时不重复记缺陷。
  if (/Failed to load resource.*404/.test(m.text()) && !real404) return
  fail('[console] ' + m.text())
})

const shot = async (name) => {
  const file = join(SHOTS, name)
  await page.screenshot({ path: file })
  const size = readFileSync(file).length
  report.shots.push({ name, file, size })
  console.log('SHOT', name, size)
}

try {
  // 1) 首页（gotoReady：关键选择器就绪，不靠 networkidle）
  await gotoReady(page, BASE + '/#/', { selector: '.entry-card, .hero-visual, .topbar, .page-root, #app' })
  await sleep(1000)
  await page.mouse.move(1010, 420)
  await sleep(400)
  await shot('home.png')
  report.checks.repoLink = await page.locator('.repo-link').count()
  report.checks.footerOpenSource = (await page.locator('.footer').innerText().catch(() => '')).includes('源码已开源')
  if (!report.checks.repoLink) fail('顶栏 .repo-link 缺失')
  if (!report.checks.footerOpenSource) fail('页脚「源码已开源」缺失')
  await scanVisibleDefects(page, 'home')

  // 2) 音乐台（上传区，AI 配置入口可见即可，不必点开）
  await gotoReady(page, BASE + '/#/composer', { selector: '.seg, .upload-drop, .composer-root, #up-title, .page-root, #app' })
  await sleep(900)
  await page.mouse.move(700, 300)
  await sleep(200)
  await shot('composer.png')
  await scanVisibleDefects(page, 'composer')

  // 3) 线上造守卫夹具：A 档救不了（375ms ≈160BPM，4×11）；B 档拆句能救（700ms ≈86BPM，3×11）
  //    标题用中性真实作品名（不出现 P241 内部夹具代号；墙面标题贴纸与页头标题同源，见 level.js plan.title）。
  const A = buildFixture(375, 4, 11)
  const a = await createFixture(page, { title: '夜色温柔', lines: A.lines, rhythm: A.rhythm, durMs: A.durMs })
  console.log('FIXTURE A', a.videoId)
  const B = buildFixture(700, 3, 11)
  const b = await createFixture(page, { title: '旧窗台的夏天', lines: B.lines, rhythm: B.rhythm, durMs: B.durMs })
  console.log('FIXTURE B', b.videoId)
  fixtureIds.add(a.videoId); fixtureIds.add(b.videoId)

  // 4) drop-guard：A 档不可救守卫卡（含 BPM / 字间隔数字 + 切纯音乐模式按钮；技术码只在折叠详情）
  //    必须等舞台遮罩 / toast / 解析中文案全部消失再截（D2：不许留加载态转圈）。
  await gotoReady(page, BASE + '/#/drop/' + a.videoId, { selector: '.drop-page, #app' })
  await page.waitForSelector('.frost-guard', { timeout: 60000 })
  await waitStable(page)
  const guardA = await readGuard(page)
  report.guardA = guardA
  report.guardExportBtn = await readGuardExportBtn(page)
  console.log('GUARD A', JSON.stringify(guardA), 'EXPORT BTN', JSON.stringify(report.guardExportBtn))
  await shot('drop-guard.png')
  await scanVisibleDefects(page, 'drop-guard')

  // 5) drop-stage：B 档进纸墙 → 自动拆成短句 → 建台完成（标题 + 节拍 chip + 导出条都在）
  await gotoReady(page, BASE + '/#/drop/' + b.videoId, { selector: '.drop-page, #app' })
  await page.waitForSelector('.frost-guard', { timeout: 60000 })
  const guardB = await readGuard(page)
  report.guardB = guardB
  console.log('GUARD B（拆句前）', JSON.stringify(guardB))
  const splitBtn = page.locator('.frost-guard .guard-actions button', { hasText: '拆' })
  if (await splitBtn.count()) {
    await splitBtn.first().click()
  } else {
    fail('B 档未出现「自动拆成短句」按钮')
  }
  // 等建台：__dropTiming.hits > 0（排片命中），并等遮罩 / 拆句 toast / 解析文案全部消失（D3：不压 toast 截图）
  await page.waitForFunction(() => {
    const t = window.__dropTiming
    return !!t && t.hits > 0
  }, null, { timeout: 120000 })
  await waitStable(page)
  const timingB = await page.evaluate(() => window.__dropTiming || null)
  report.stageB = { hits: timingB?.hits, beats: timingB?.beats, buildMs: timingB?.buildMs }
  await shot('drop-stage.png')
  await scanVisibleDefects(page, 'drop-stage')

  // 6) 重录 preview.webp：回到 B 档纸墙舞台，先点播放（父画布只在播放 loop 里逐帧重绘），
  //    canvas 实时采样 13s → 640×1136 圆角帧；cwebp 逐帧编码 → webpmux 合成无限循环动画 WebP。
  await gotoReady(page, BASE + '/#/drop/' + b.videoId, { selector: '.drop-page, #app' })
  await page.waitForFunction(() => {
    const t = window.__dropTiming
    return !!t && t.hits > 0
  }, null, { timeout: 60000 })
  await waitStable(page)
  const playBtn = page.locator('.btn.primary.wide', { hasText: /播放|暂停/ }).first()
  if (await playBtn.count()) { await playBtn.click(); await sleep(800) }
  else fail('预览未找到播放按钮')
  const DURATION_MS = +(args['preview-ms'] || 13000)
  const INTERVAL_MS = +(args['preview-interval'] || 100)
  const W = 640, H = 1136
  console.log('PREVIEW capture', DURATION_MS, 'ms ...')
  const frames = await page.evaluate(async ({ durationMs, intervalMs, w, h }) => {
    const c = document.querySelector('.stage-canvas') || document.querySelector('canvas')
    if (!c) return { error: 'no stage canvas' }
    const off = document.createElement('canvas')
    off.width = w; off.height = h
    const g = off.getContext('2d')
    const out = []
    const t0 = performance.now()
    while (performance.now() - t0 < durationMs) {
      g.save()
      g.fillStyle = '#0a0814'
      g.fillRect(0, 0, w, h)
      g.beginPath()
      if (g.roundRect) g.roundRect(0, 0, w, h, 42); else g.rect(0, 0, w, h)
      g.clip()
      g.drawImage(c, 0, 0, w, h)
      g.restore()
      out.push({ t: Math.round(performance.now() - t0), data: off.toDataURL('image/webp', 0.86).split(',')[1] })
      await new Promise((r) => setTimeout(r, intervalMs))
    }
    return { frames: out, canvasSize: { w: c.width, h: c.height } }
  }, { durationMs: DURATION_MS, intervalMs: INTERVAL_MS, w: W, h: H })
  if (frames?.error || !frames?.frames?.length) throw new Error('preview 采样失败: ' + JSON.stringify(frames?.error || frames))
  const n = frames.frames.length
  const avgMs = Math.max(40, Math.round((frames.frames[n - 1].t - frames.frames[0].t) / Math.max(1, n - 1)))
  let totalMs = 0
  const encFiles = []
  for (let i = 0; i < n; i++) {
    const f = join(FRAMES_DIR, `frame-${String(i).padStart(4, '0')}.webp`)
    writeFileSync(f, Buffer.from(frames.frames[i].data, 'base64'))
    const next = i + 1 < n ? frames.frames[i + 1].t : frames.frames[i].t + avgMs
    const delay = Math.max(40, Math.min(600, Math.round(next - frames.frames[i].t)))
    totalMs += delay
    const enc = join(FRAMES_DIR, `enc-${String(i).padStart(4, '0')}.webp`)
    const encRun = spawnSync('cwebp', [f, '-q', '72', '-m', '6', '-o', enc], { encoding: 'utf8' })
    if (encRun.status !== 0) throw new Error('cwebp 失败: ' + (encRun.stderr || encRun.stdout || '').slice(0, 300))
    encFiles.push({ enc, delay })
  }
  // webpmux：文件与 +delay 必须是独立 token（合并成 file+delay 会被当成文件名）。
  const muxArgs = ['-loop', '0']
  for (const { enc, delay } of encFiles) muxArgs.push('-frame', enc, '+' + delay)
  muxArgs.push('-o', PREVIEW)
  const mux = spawnSync('webpmux', muxArgs, { encoding: 'utf8' })
  if (mux.status !== 0) throw new Error('webpmux 失败: ' + (mux.stderr || mux.stdout || '').slice(0, 400))
  const pvSize = readFileSync(PREVIEW).length
  report.preview = { file: PREVIEW, frames: n, durationMs: totalMs, intervalMs: avgMs, bytes: pvSize, canvasSize: frames.canvasSize }
  console.log('PREVIEW', JSON.stringify(report.preview))

  // 7) 作品库：先删两张 P241 夹具视频（内部标题不进公开物料），再补 3 条草稿让截图有层次（走查结束统一清理）
  await page.evaluate(async ({ aId, bId }) => {
    const headers = { 'content-type': 'application/json', 'x-visitor-id': localStorage.getItem('music-reel-visitor-id') || '' }
    for (const id of [aId, bId]) {
      try { await fetch('/api/videos/' + encodeURIComponent(id), { method: 'DELETE', headers }) } catch { /* ignore */ }
    }
  }, { aId: a.videoId, bId: b.videoId })
  const createdTitles = await page.evaluate(async () => {
    const headers = { 'content-type': 'application/json', 'x-visitor-id': localStorage.getItem('music-reel-visitor-id') || '' }
    const titles = ['雨夜便利店 · 慢板钢琴', '夏日海风 · 轻快吉他', '旧唱片店 · 复古爵士']
    const out = []
    for (const title of titles) {
      try {
        const r = await fetch('/api/videos', { method: 'POST', headers, body: JSON.stringify({ title }) })
        const j = await r.json()
        if (j?.ok) out.push(j.video?.id || title)
      } catch { /* ignore */ }
    }
    return out
  })
  report.createdDrafts = createdTitles.length
  await gotoReady(page, BASE + '/#/gallery', { selector: '.g-card, .gallery-root, .page-root, #app' })
  await sleep(1200)
  await page.mouse.move(700, 500)
  await sleep(200)
  await shot('gallery.png')
  await scanVisibleDefects(page, 'gallery')

  // 8) 顶栏「开源 + Star」悬停浮层（星数取不到时数字隐藏、入口仍在）
  await gotoReady(page, BASE + '/#/', { selector: '.entry-card, .hero-visual, .topbar, .page-root, #app' })
  await sleep(800)
  await page.locator('.repo-link').hover()
  await sleep(600)
  await shot('star-hover.png')
  report.checks.starTipOpacity = await page.locator('.repo-tip').evaluate((el) => getComputedStyle(el).opacity).catch(() => null)
  report.checks.repoLinkVisible = await page.locator('.repo-link').count()
  if (!report.checks.repoLinkVisible) fail('悬停后顶栏 .repo-link 不可见')

  // 9) social-preview.png（1280×640）：用纸墙成品截图做背景 + 文案卡片（纯代码合成）
  const bg = readFileSync(join(SHOTS, 'drop-stage.png')).toString('base64')
  const sp = await browser.newContext({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1, locale: 'zh-CN' })
  const spp = await sp.newPage()
  await spp.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 1280px; height: 640px; overflow: hidden; font-family: "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", system-ui, sans-serif; color: #f3f0ff;
      background: radial-gradient(1100px 520px at 82% 12%, rgba(255,143,192,.34), transparent 60%), radial-gradient(900px 620px at 8% 92%, rgba(110,168,255,.30), transparent 62%), linear-gradient(135deg, #120e24 0%, #1b1435 52%, #0f0c1f 100%); }
    .bg { position: absolute; inset: 0; background: url(data:image/png;base64,${bg}) center/cover no-repeat; opacity: .26; filter: blur(2px) saturate(1.05); transform: scale(1.04); }
    .shade { position: absolute; inset: 0; background: linear-gradient(90deg, rgba(10,8,22,.94) 0%, rgba(10,8,22,.82) 44%, rgba(10,8,22,.36) 72%, rgba(10,8,22,.55) 100%); }
    .wrap { position: absolute; inset: 0; padding: 52px 64px 48px; display: flex; flex-direction: column; justify-content: space-between; }
    .badge { align-self: flex-start; padding: 8px 18px; border-radius: 999px; border: 1px solid rgba(255,143,192,.55); background: rgba(255,143,192,.10); font-size: 20px; letter-spacing: .02em; color: #ffd1e6; font-weight: 600; }
    h1 { font-family: "Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", Georgia, serif; font-size: 118px; line-height: 1.02; font-weight: 700; letter-spacing: -.01em; margin-top: 6px; }
    .sub { margin-top: 14px; font-family: "Songti SC", "Noto Serif CJK SC", Georgia, serif; font-size: 45px; line-height: 1.28; font-weight: 600; }
    .sub em { font-style: normal; background: linear-gradient(90deg, #ff9ccb, #b9a4ff 55%, #8fd8ff); -webkit-background-clip: text; background-clip: text; color: transparent; }
    .desc { margin-top: 16px; font-size: 25px; color: #c9c2e8; letter-spacing: .03em; }
    .bottom { display: flex; align-items: center; gap: 24px; }
    .pill { padding: 13px 30px; border-radius: 999px; background: linear-gradient(90deg, #9fe6ff, #c6d4ff); color: #17102b; font-size: 27px; font-weight: 700; letter-spacing: .01em; }
    .repo { font-size: 23px; color: #d7d0f5; font-family: ui-monospace, "SF Mono", Menlo, monospace; }
    .tags { margin-top: 10px; font-size: 19px; color: #9d93c6; letter-spacing: .04em; }
  </style></head><body>
    <div class="bg"></div><div class="shade"></div>
    <div class="wrap">
      <div>
        <div class="badge">开源 MIT · 纯代码渲染</div>
        <h1>Music Reel</h1>
        <div class="sub">把音乐，变成一支<br><em>有情绪的卡片 MV</em></div>
        <div class="desc">3D 纸墙弹珠落片 × 真实刚体物理 × 一键成片 × 代码合成导出</div>
      </div>
      <div>
        <div class="bottom"><span class="pill">music-reel.adep.top</span><span class="repo">github.com/adep-top/music-reel</span></div>
        <div class="tags">上传 / AI 谱曲 · 对位校准 · 自动拆句 · 1080×1920 代码合成导出 · v0.3.0</div>
      </div>
    </div>
  </body></html>`)
  await spp.waitForTimeout(400)
  await spp.screenshot({ path: SOCIAL })
  report.social = { file: SOCIAL, bytes: readFileSync(SOCIAL).length }
  console.log('SOCIAL', JSON.stringify(report.social))
  await sp.close()
} catch (e) {
  fail('fatal: ' + (e.stack || e.message))
}

// 10) 清理线上走查数据（示例作品 + 草稿 + 歌曲）
try {
  const c = await cleanupVisitor(BASE, VISITOR)
  report.cleanup = { visitorId: VISITOR, videosDeleted: c.videos, songsDeleted: c.songs, failed: c.failed }
  if (c.failed.length) fail('[cleanup] ' + c.failed.join('; '))
  console.log('CLEANUP', JSON.stringify(report.cleanup))
} catch (e) {
  fail('[cleanup] ' + (e?.message || e))
}
await browser.close()
report.finishedAt = new Date().toISOString()
report.ok = report.errors.length === 0
writeFileSync(join(WORK, 'report.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify({ ok: report.ok, shots: report.shots.map((s) => s.name), preview: report.preview, social: report.social, checks: report.checks, cleanup: report.cleanup, errors: report.errors }, null, 2))
process.exit(report.ok ? 0 : 1)
