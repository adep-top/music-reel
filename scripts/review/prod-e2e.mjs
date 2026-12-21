// 线上真实端到端验收（第 3 轮 R3-01 / R3-02）：
//   --case=export  线上导出默认 30s 示例（~14MB webm）→ 分片上传 → 下载校验 → 作品库播放 / 下载校验
//   --case=big     线上上传 ≥8MB 音频（如 60s WAV ~10.6MB）→ 分片上传 → 试听（分片组装）→ 节拍分析 → 导出 → 下载校验
// 用法：bun scripts/review/prod-e2e.mjs --base=https://music-reel.adep.top --case=export --out=docs/reviews/round-3/shots --tag=prod
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync, statSync, copyFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { findChrome } from '../verify/browser.mjs'

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/)
    return m ? [m[1], m[2] ?? '1'] : [a, '1']
  })
)
const BASE = (args.base || 'https://music-reel.adep.top').replace(/\/$/, '')
const CASE = args.case || 'export'
const OUT = resolve(args.out || 'output/prod-e2e')
const TAG = args.tag || 'prod'
mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const report = { case: CASE, base: BASE, startedAt: new Date().toISOString(), steps: [], errors: [], measurements: {} }
const step = (name, data) => {
  report.steps.push({ name, at: new Date().toISOString(), ...(data === undefined ? {} : { data }) })
  console.log('STEP', name, data === undefined ? '' : JSON.stringify(data))
}
const fail = (msg) => {
  report.errors.push(msg)
  console.log('ERR', msg)
}

function ffprobe(file) {
  try {
    const r = spawnSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration,size,format_name:stream=codec_name,width,height,codec_type', '-of', 'json', file],
      { encoding: 'utf8' }
    )
    if (r.status !== 0) return { error: (r.stderr || '').trim() }
    const j = JSON.parse(r.stdout)
    const v = (j.streams || []).find((s) => s.codec_type === 'video') || {}
    const a = (j.streams || []).find((s) => s.codec_type === 'audio') || {}
    return {
      size: Number(j.format?.size || 0),
      duration: Number(j.format?.duration || 0),
      format: j.format?.format_name || '',
      video: v.codec_name || '', width: v.width || 0, height: v.height || 0,
      audio: a.codec_name || '',
    }
  } catch (e) {
    return { error: e.message }
  }
}

const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', '--use-gl=angle'],
})
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', acceptDownloads: true })
const page = await ctx.newPage()
page.on('console', (m) => { if (m.type() === 'error') report.errors.push(`[console] ${m.text()}`) })
page.on('pageerror', (e) => report.errors.push(`[pageerror] ${e.message}`))
page.on('response', (r) => { if (r.status() >= 400) report.errors.push(`[http ${r.status()}] ${r.request().method()} ${r.url()}`) })
const audioReqLog = [] // R4-02：记录 /api/audio 请求时刻，用于验证作品库打开不预取
page.on('request', (r) => { if (r.url().includes('/api/audio')) audioReqLog.push({ at: Date.now(), url: r.url() }) })
page.setDefaultTimeout(30000)

const api = (path, init = {}) =>
  page.evaluate(async ({ path, init }) => {
    const headers = { ...(init.headers || {}), 'x-visitor-id': localStorage.getItem('music-reel-visitor-id') || '' }
    const r = await fetch(path, { ...init, headers })
    const text = await r.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* ignore */ }
    return { status: r.status, json, text: text.slice(0, 300) }
  }, { path, init })

async function clickAndDownload(locator, trigger, timeout = 30000) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout }), trigger()])
  const p = await dl.path()
  return { path: p, suggested: dl.suggestedFilename() }
}

async function runExport(isDemo, expectedTitle) {
  const t0 = Date.now()
  // 1) 进入编排台
  if (isDemo) {
    await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
    await sleep(600)
    await page.locator('button:has-text("一键体验示例作品")').click()
  } else {
    await page.locator('button:has-text("去编排 MV")').click()
  }
  await page.waitForURL(/#\/editor\//, { timeout: 30000 })
  const videoId = page.url().match(/#\/editor\/([^/?#]+)/)?.[1] || ''
  step('editor-open', { videoId, url: page.url() })
  report.measurements.videoId = videoId

  // 2) 等排布 / 节拍就绪
  await page.waitForFunction(
    () => /拨片\s*36\s*\/\s*36\s*片已就位/.test(document.body.innerText) || /已对齐/.test(document.body.innerText),
    null,
    { timeout: 60000 }
  )
  await page.waitForFunction(
    () => /节拍已对齐/.test(document.body.innerText),
    null,
    { timeout: 240000 }
  ).catch(() => fail('节拍未对齐（等待超时）'))
  const ready = await page.evaluate(() => {
    const txt = [...document.querySelectorAll('.status-chip')].map((e) => e.textContent.trim().replace(/\s+/g, ' '))
    return { chips: txt }
  })
  step('editor-ready', { sec: Math.round((Date.now() - t0) / 1000), ...ready })
  await page.screenshot({ path: join(OUT, `${TAG}-${CASE}-editor-ready.png`) })

  // 3) 触发导出，等成片生成 + 分片上传完成（下载按钮出现）
  // R4-03：轮询导出按钮文案，记录「渲染中 x%」→「上传成片 i/n」阶段与各自耗时
  const tExport = Date.now()
  const expBtn = page.locator('.export-btn')
  await page.waitForFunction(() => { const b = document.querySelector('.export-btn'); return b && !b.disabled }, null, { timeout: 30000 })
  const phaseTexts = []
  const phaseFirst = {}
  let uploadShot = false
  const phaseProbe = setInterval(async () => {
    try {
      const t = (await page.locator('.export-btn').innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
      if (!t) return
      if (!phaseTexts.includes(t)) {
        phaseTexts.push(t)
        const key = t.replace(/\d+\s*%/, 'x%').replace(/\d+\s*\/\s*\d+/, 'i/n')
        if (!(key in phaseFirst)) phaseFirst[key] = Math.round((Date.now() - tExport) / 100) / 10
      }
      if (/上传成片/.test(t) && !uploadShot) {
        uploadShot = true
        page.screenshot({ path: join(OUT, `${TAG}-${CASE}-export-uploading.png`) }).catch(() => {})
      }
    } catch { /* 忽略 */ }
  }, 250)
  await expBtn.click()
  await page.waitForSelector('.download-btn', { state: 'visible', timeout: 40 * 60 * 1000 })
  clearInterval(phaseProbe)
  report.measurements.exportSec = Math.round((Date.now() - tExport) / 100) / 10
  const uploadStart = phaseFirst['上传成片 i/n']
  report.measurements.exportPhases = {
    firstSeenSec: phaseFirst,
    uploadStartSec: uploadStart ?? null,
    uploadSec: uploadStart !== undefined ? Math.round((report.measurements.exportSec - uploadStart) * 10) / 10 : null,
    renderSec: uploadStart ?? report.measurements.exportSec,
    texts: phaseTexts.filter((t) => !/%/.test(t) || /(^|\s)(0|25|50|75|100)%/.test(t)).slice(0, 24),
  }
  if (uploadStart === undefined) fail('导出过程未出现「上传成片 i/n」阶段文案（R4-03）')
  step('export-phases', report.measurements.exportPhases)
  const dlHref = await page.locator('.download-btn').getAttribute('href')
  step('export-done', { exportSec: report.measurements.exportSec, hrefKind: String(dlHref || '').slice(0, 5), phases: report.measurements.exportPhases })
  await page.screenshot({ path: join(OUT, `${TAG}-${CASE}-export-done.png`) })

  // 4) 通过页面「下载成片」拿到真实文件并 ffprobe
  const exported = await clickAndDownload(page.locator('.download-btn'), () => page.locator('.download-btn').click(), 60000)
  const exportFile = join(OUT, `${TAG}-${CASE}-exported.webm`)
  copyFileSync(exported.path, exportFile)
  const exportSize = statSync(exportFile).size
  const exportProbe = ffprobe(exportFile)
  report.measurements.exportFile = { file: exportFile, size: exportSize, suggested: exported.suggested, probe: exportProbe }
  step('export-downloaded', { size: exportSize, probe: exportProbe })
  if (!(exportSize > 500 * 1024)) fail(`导出文件过小：${exportSize}`)
  if (exportProbe.error || !(exportProbe.duration > 20)) fail(`导出文件 ffprobe 异常：${JSON.stringify(exportProbe)}`)

  // 5) 接口记录核对（分片清单）
  const list = await api('/api/videos')
  const rec = (list.json?.videos || []).find((v) => v.id === videoId)
  const parts = rec?.resultParts
  report.measurements.videoRecord = {
    status: rec?.status, resultUrl: rec?.resultUrl, coverUrl: rec?.coverUrl,
    partsCount: parts?.urls?.length || 0, partsMime: parts?.mime || '', firstUrl: parts?.urls?.[0] || '',
  }
  step('api-video-record', report.measurements.videoRecord)
  if (!rec || rec.status !== 'exported') fail('接口记录未标记 exported')
  if (!parts || !(parts.urls?.length >= 2)) fail(`接口记录缺少 resultParts 分片清单：${JSON.stringify(parts)}`)
  const firstU = parts?.urls?.[0] || ''
  if (/^https?:\/\//i.test(firstU) && !/^https:\/\/adep\.top\//.test(firstU)) fail(`分片地址为非平台存储域的绝对地址：${firstU}`)
  if (!firstU) fail('分片地址为空')

  // 6) 作品库：打开不预取（R4-02）→ 悬停时才组装（出现「正在加载成片…」）→ blob 播放 + 分片下载校验
  const audioBeforeGallery = audioReqLog.length
  await page.goto(BASE + '/#/gallery', { waitUntil: 'networkidle' })
  await sleep(800)
  const card = page.locator('.g-card', { hasText: expectedTitle }).first()
  await card.waitFor({ state: 'visible', timeout: 20000 })
  await sleep(1200)
  const prefetchOnOpen = audioReqLog.length - audioBeforeGallery
  report.measurements.galleryLazy = { audioReqsOnOpen: prefetchOnOpen }
  step('gallery-lazy-check', report.measurements.galleryLazy)
  if (prefetchOnOpen !== 0) fail(`作品库打开即预取 /api/audio ${prefetchOnOpen} 次（应为 0，R4-02 懒加载）`)
  const tG = Date.now()
  await card.locator('.thumb').hover()
  const loadingSeen = await card.locator('.thumb-loading').first().waitFor({ state: 'visible', timeout: 6000 }).then(() => true).catch(() => false)
  report.measurements.galleryLazy.loadingTipSeen = loadingSeen
  if (!loadingSeen) fail('悬停分片成片未出现「正在加载成片…」提示（R4-02）')
  await page.screenshot({ path: join(OUT, `${TAG}-${CASE}-gallery-loading.png`) })
  const vidHandle = await card.locator('video').elementHandle({ timeout: 20000 })
  if (!vidHandle) throw new Error(`作品库卡片未渲染 <video>：${expectedTitle}`)
  await page.waitForFunction((el) => !!el && String(el.currentSrc || el.src || '').startsWith('blob:'), vidHandle, { timeout: 300000 })
  const assembleSec = Math.round((Date.now() - tG) / 100) / 10
  report.measurements.galleryLazy.audioReqsAfterHover = audioReqLog.length - audioBeforeGallery
  const vidState = await page.evaluate(async (v) => {
    v.muted = true
    try { await v.play() } catch { /* ignore */ }
    await new Promise((r) => setTimeout(r, 1200))
    return { srcKind: String(v.src).slice(0, 5), readyState: v.readyState, duration: Math.round(v.duration * 10) / 10, paused: v.paused, currentTime: v.currentTime, w: v.videoWidth, h: v.videoHeight }
  }, vidHandle)
  report.measurements.galleryPlay = { assembleSec, ...vidState }
  step('gallery-play', report.measurements.galleryPlay)
  await page.screenshot({ path: join(OUT, `${TAG}-${CASE}-gallery-playing.png`) })
  if (!(vidState.currentTime > 0) || vidState.paused) fail(`作品库预览未真正播放：${JSON.stringify(vidState)}`)
  if (!(vidState.duration > 20)) fail(`作品库预览时长异常：${vidState.duration}`)

  const dlBtn = card.locator('.actions button:has-text("下载")')
  const dlCount = await dlBtn.count()
  if (!dlCount) {
    fail('作品库未出现分片下载按钮（button）')
  } else {
    const tD = Date.now()
    const got = await clickAndDownload(dlBtn, () => dlBtn.click(), 300000)
    const galFile = join(OUT, `${TAG}-${CASE}-gallery-downloaded.webm`)
    copyFileSync(got.path, galFile)
    const galSize = statSync(galFile).size
    const galProbe = ffprobe(galFile)
    report.measurements.galleryDownload = { sec: Math.round((Date.now() - tD) / 100) / 10, size: galSize, suggested: got.suggested, probe: galProbe, sizeMatchesExport: galSize === exportSize }
    step('gallery-download', report.measurements.galleryDownload)
    if (galSize !== exportSize) fail(`作品库下载大小与导出不一致：${galSize} vs ${exportSize}`)
    if (galProbe.error) fail(`作品库下载 ffprobe 失败：${JSON.stringify(galProbe)}`)
  }
}

try {
  if (CASE === 'export') {
    await runExport(true, '示例作品 · 月光落在旧窗台')
  } else if (CASE === 'big') {
    const file = resolve(args.file || '')
    if (!args.file || !existsSync(file)) throw new Error('--case=big 需要 --file=<本地音频绝对/相对路径>')
    const sizeMB = Math.round((statSync(file).size / 1048576) * 100) / 100
    step('big-file', { file, sizeMB })
    const tUp = Date.now()
    await page.goto(BASE + '/#/composer?mode=upload', { waitUntil: 'networkidle' })
    await sleep(700)
    await page.setInputFiles('input[type=file]', file)
    await sleep(1500)
    await page.fill('#up-title', '大文件分片实测 60s')
    await page.fill('#up-lyrics', '月光落在旧窗台\n风把思念轻轻吹来\n夜色慢慢白\n雨滴敲醒沉睡的街\n月光还是那么温柔')
    await sleep(400)
    await page.screenshot({ path: join(OUT, `${TAG}-big-form.png`) })
    const uploadSeen = []
    const statusProbe = setInterval(async () => {
      try { const t = await page.locator('.status-line').innerText(); if (t && !uploadSeen.includes(t)) uploadSeen.push(t) } catch { /* ignore */ }
    }, 400)
    await page.locator('button:has-text("上传并继续")').click()
    await page.waitForSelector('.song-card', { state: 'visible', timeout: 180000 })
    clearInterval(statusProbe)
    report.measurements.uploadSec = Math.round((Date.now() - tUp) / 100) / 10
    report.measurements.uploadStatuses = uploadSeen.slice(-8)
    step('upload-done', { uploadSec: report.measurements.uploadSec, statuses: report.measurements.uploadStatuses })
    await page.screenshot({ path: join(OUT, `${TAG}-big-uploaded.png`) })

    // 分片清单核对
    const sl = await api('/api/songs')
    const song = (sl.json?.songs || []).find((s) => s.title === '大文件分片实测 60s')
    report.measurements.songRecord = {
      id: song?.id, status: song?.status, audioUrl: song?.audioUrl,
      partsCount: song?.audioParts?.urls?.length || 0, partsMime: song?.audioParts?.mime || '', firstUrl: song?.audioParts?.urls?.[0] || '',
    }
    step('api-song-record', report.measurements.songRecord)
    if (!song) throw new Error('列表里找不到刚上传的歌曲')
    if (!(song.audioParts?.urls?.length >= 3)) fail(`歌曲缺少 audioParts 分片清单（${song.audioParts?.urls?.length}）`)
    if (/^https?:\/\//.test(song.audioUrl || '') && !/^https:\/\/adep\.top\//.test(song.audioUrl)) fail(`歌曲 audioUrl 为非平台存储域的绝对地址：${song.audioUrl}`)

    // 试听：分片组装为 blob URL 并能播放
    const tPlay = Date.now()
    await page.waitForFunction(() => {
      const a = document.querySelector('.song-card audio')
      return a && String(a.currentSrc || a.src || '').startsWith('blob:')
    }, null, { timeout: 240000 })
    await sleep(600)
    await page.locator('.song-card .ap-btn').click()
    await sleep(2600)
    const listen = await page.evaluate(() => {
      const a = document.querySelector('.song-card audio')
      const state = document.querySelector('.song-card .ap-state')?.textContent.trim() || ''
      const time = document.querySelector('.song-card .ap-time')?.textContent.trim() || ''
      return { srcKind: String(a.src).slice(0, 5), readyState: a.readyState, duration: Math.round(a.duration * 10) / 10, paused: a.paused, currentTime: Math.round(a.currentTime * 100) / 100, state, time }
    })
    report.measurements.songListen = { assembleSec: Math.round((Date.now() - tPlay) / 100) / 10, ...listen }
    step('song-listen', report.measurements.songListen)
    if (!(listen.currentTime > 0) || listen.paused) fail(`歌曲试听未播放：${JSON.stringify(listen)}`)
    if (!(listen.duration > 30)) fail(`歌曲试听时长异常：${listen.duration}`)
    await page.screenshot({ path: join(OUT, `${TAG}-big-song-card.png`) })

    // 进入编排台 → 节拍分析 → 导出
    await runExport(false, '大文件分片实测 60s')
  } else {
    throw new Error(`未知 --case=${CASE}`)
  }
} catch (e) {
  fail('fatal: ' + (e.stack || e.message))
}

report.visitorId = await page.evaluate(() => localStorage.getItem('music-reel-visitor-id')).catch(() => '')
report.finishedAt = new Date().toISOString()
report.ok = report.errors.length === 0
writeFileSync(join(OUT, `${TAG}-e2e-${CASE}-report.json`), JSON.stringify(report, null, 2))
console.log(JSON.stringify({ ok: report.ok, errors: report.errors, measurements: report.measurements }, null, 2))
await browser.close()
process.exit(report.ok ? 0 : 1)