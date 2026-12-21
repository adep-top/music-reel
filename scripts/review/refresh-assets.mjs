// 视觉物料刷新（v0.2.0）：按线上（或指定 --base）新 UI 重截 docs/screenshots 6 张 + 重录 preview.webp 动画 + 重制 social-preview.png。
// 用法：bun scripts/review/refresh-assets.mjs [--base=https://music-reel.adep.top] [--work=output/assets-refresh]
// 产物：docs/screenshots/{home,composer,gallery,editor-marbleFrost-hit,editor-marbleFrost-late,star-hover}.png（1440×900）、
//       preview.webp（640×1136 动画 WebP，~13s）、docs/social-preview.png（1280×640）。
// 走查结束按访客 id 清理线上产生的示例作品/草稿（调用 cleanupVisitor，R6-02 同步清对象与 uploads 行）。
// 依赖本机 img2webp（homebrew webp）与 playwright-core + Chrome。
import { chromium } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { findChrome } from '../verify/browser.mjs'
import { cleanupVisitor } from './cleanup.mjs'

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/)
    return m ? [m[1], m[2] ?? '1'] : [a, '1']
  })
)
const ROOT = resolve(import.meta.dir, '../..')
const BASE = (args.base || 'https://music-reel.adep.top').replace(/\/$/, '')

// v3.28：默认生成效果已改为 3D 纸墙（#/drop/:id）。本脚本断言/截图的是旧版编排台，
// 落到 drop 后显式转到 /editor-legacy/:id 继续，断言口径不变（prod-e2e 的指标迁移见 P2-24）。
async function bridgeLegacy(p) {
  const m = /#\/drop\/([^/?#]+)/.exec(p.url())
  if (!m) return
  await p.goto(BASE + '/#/editor-legacy/' + m[1], { waitUntil: 'domcontentloaded' }).catch(() => {})
}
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

const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', '--use-gl=angle', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
})
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'zh-CN' })
await ctx.addInitScript((v) => { try { if (!localStorage.getItem('music-reel-visitor-id')) localStorage.setItem('music-reel-visitor-id', v) } catch { /* ignore */ } }, VISITOR)
const page = await ctx.newPage()
page.on('pageerror', (e) => fail('[pageerror] ' + e.message))
page.on('console', (m) => { if (m.type() === 'error' && !/ERR_NETWORK_CHANGED|ERR_NETWORK_IO_SUSPENDED|ERR_INTERNET_DISCONNECTED/.test(m.text())) fail('[console] ' + m.text()) })

const shot = async (name) => {
  const file = join(SHOTS, name)
  await page.screenshot({ path: file })
  const size = readFileSync(file).length
  report.shots.push({ name, file, size })
  console.log('SHOT', name, size)
}

try {
  // 1) 首页
  await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
  await sleep(1000)
  await page.mouse.move(1010, 420)
  await sleep(400)
  await shot('home.png')
  // 顶栏开源入口 + 页脚「源码已开源」仍在
  report.checks.repoLink = await page.locator('.repo-link').count()
  report.checks.footerOpenSource = (await page.locator('.footer').innerText().catch(() => '')).includes('源码已开源')
  if (!report.checks.repoLink) fail('顶栏 .repo-link 缺失')
  if (!report.checks.footerOpenSource) fail('页脚「源码已开源」缺失')

  // 2) 音乐台
  await page.goto(BASE + '/#/composer', { waitUntil: 'networkidle' })
  await sleep(900)
  await page.mouse.move(700, 300)
  await sleep(200)
  await shot('composer.png')

  // 3) 首页 → 一键体验示例作品 → 编排台（marbleFrost）
  await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
  await sleep(500)
  await page.locator('button:has-text("一键体验示例作品")').click()
  await page.waitForURL(/#\/(?:editor|drop)\//, { timeout: 30000 })
  await bridgeLegacy(page)
  const editorUrl = page.url()
  report.editorUrl = editorUrl
  await page.waitForFunction(
    () => /拨片\s*36\s*\/\s*36\s*片已就位/.test(document.body.innerText) && /节拍已对齐/.test(document.body.innerText),
    null,
    { timeout: 90000 }
  )
  // 等播放到 0:04–0:06 附近截「命中」画面（风格 tab）
  await page.waitForFunction(() => /0:0[4-6]\s*\/\s*0:30/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {})
  await sleep(350)
  await shot('editor-marbleFrost-hit.png')

  // 切「声音」tab，等播放到 0:06+ 截后段
  await page.locator('.insp-tab:has-text("声音")').first().click()
  await page.waitForFunction(() => /0:0[6-9]\s*\/\s*0:30/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {})
  await sleep(300)
  await shot('editor-marbleFrost-late.png')

  // 4) 作品库：补充 3 条草稿让作品库截图有层次（走查结束统一清理）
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
  await page.goto(BASE + '/#/gallery', { waitUntil: 'networkidle' })
  await sleep(1200)
  await page.mouse.move(700, 500)
  await sleep(200)
  await shot('gallery.png')

  // 5) 顶栏「开源 + Star」悬停
  await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
  await sleep(800)
  await page.locator('.repo-link').hover()
  await sleep(600)
  await shot('star-hover.png')
  report.checks.starTipVisible = await page.locator('.repo-tip').evaluate((el) => getComputedStyle(el).opacity)

  // 6) 重录 preview.webp：回到编排台，canvas 实时采样 13s → 640×1136 圆角帧 → img2webp
  await page.goto(editorUrl, { waitUntil: 'networkidle' })
  await page.waitForFunction(
    () => /拨片\s*36\s*\/\s*36\s*片已就位/.test(document.body.innerText) && /节拍已对齐/.test(document.body.innerText),
    null,
    { timeout: 60000 }
  )
  await sleep(1200)
  const DURATION_MS = +(args['preview-ms'] || 13000)
  const INTERVAL_MS = +(args['preview-interval'] || 100)
  const W = 640, H = 1136
  console.log('PREVIEW capture', DURATION_MS, 'ms ...')
  const frames = await page.evaluate(async ({ durationMs, intervalMs, w, h }) => {
    const c = document.querySelector('.stage canvas')
    if (!c) return { error: 'no .stage canvas' }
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
  const frameFiles = []
  const n = frames.frames.length
  const avgMs = Math.max(40, Math.round((frames.frames[n - 1].t - frames.frames[0].t) / Math.max(1, n - 1)))
  let totalMs = 0
  for (let i = 0; i < n; i++) {
    const f = join(FRAMES_DIR, `frame-${String(i).padStart(4, '0')}.webp`)
    writeFileSync(f, Buffer.from(frames.frames[i].data, 'base64'))
    const next = i + 1 < n ? frames.frames[i + 1].t : frames.frames[i].t + avgMs
    const delay = Math.max(40, Math.min(600, Math.round(next - frames.frames[i].t)))
    totalMs += delay
    frameFiles.push({ f, delay })
  }
  const img2webpArgs = ['-loop', '0', '-min_size']
  for (const { f, delay } of frameFiles) img2webpArgs.push('-d', String(delay), '-lossy', '-q', '72', '-m', '6', f)
  img2webpArgs.push('-o', PREVIEW)
  const enc = spawnSync('img2webp', img2webpArgs, { encoding: 'utf8' })
  if (enc.status !== 0) throw new Error('img2webp 失败: ' + (enc.stderr || enc.stdout || '').slice(0, 400))
  const pvSize = readFileSync(PREVIEW).length
  report.preview = { file: PREVIEW, frames: n, durationMs: totalMs, intervalMs: avgMs, bytes: pvSize, canvasSize: frames.canvasSize }
  console.log('PREVIEW', JSON.stringify(report.preview))

  // 7) social-preview.png（1280×640）：用新编排台截图做背景 + 文案卡片（纯代码合成）
  const bg = readFileSync(join(SHOTS, 'editor-marbleFrost-hit.png')).toString('base64')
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
        <div class="desc">弹珠落片 × 真实刚体物理 × 一键成片 × 直传直取</div>
      </div>
      <div>
        <div class="bottom"><span class="pill">music-reel.adep.top</span><span class="repo">github.com/adep-top/music-reel</span></div>
        <div class="tags">上传 / AI 谱曲 · 7 套模板 · 1080×1920 代码合成导出 · v0.2.0</div>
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

// 8) 清理线上走查数据（示例作品 + 草稿 + 歌曲）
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