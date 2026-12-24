// R7-04 超大无损 WAV 客户端 16-bit 重打包端到端验证（本地 dev 或线上均可）：
//   上传 >49MiB 的无损 WAV（48kHz / 24-bit 立体声 180s ≈51.8MB）→ Composer 显示「转换中…」→ 重打包为 16-bit WAV（≈34.56MB）
//   → UI 明示「无损大文件已转为 16-bit WAV 直传（xx MB）」→ 试听 → 3D 纸墙（#/drop/:id）节拍/建台 → 导出成片（≤45MiB）→ 作品库悬停首播。
//   v3.37 起口径走纸墙：节拍来源/建台指标读 window.__dropTiming，chip 读 .drop-title .tag，不再桥接旧编排台。
// 本地 dev（adep 模拟存储无直传）会回退分片并提示「改用分片上传」；线上应走直传单文件（direct-single）。
// 用法：
//   bun scripts/review/wav-repack-e2e.mjs --base=http://127.0.0.1:5173 --file=output/review-r7/long-180s-24bit.wav --out=output/review-r7 --tag=local7
//   bun scripts/review/wav-repack-e2e.mjs --base=https://music-reel.adep.top --file=output/review-r7/long-180s-24bit.wav --out=docs/reviews/round-7/shots --tag=prod7
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync, statSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { findChrome } from '../verify/browser.mjs'
import { cleanupVisitor } from './cleanup.mjs'
import { gotoReady, ROUTE } from './nav.mjs'

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/)
    return m ? [m[1], m[2] ?? '1'] : [a, '1']
  })
)
const BASE = (args.base || 'https://music-reel.adep.top').replace(/\/$/, '')

const IS_PROD = /\/\/music-reel\.adep\.top$/.test(BASE)
const FILE = resolve(args.file || '')
const OUT = resolve(args.out || 'output/review-r7')
const TAG = args.tag || 'wav7'
const TITLE = args.title || '无损大文件 16-bit 重打包实测 180s'
mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
if (!args.file || !existsSync(FILE)) { console.error('需要 --file=<无损 WAV 路径>'); process.exit(2) }
const srcSize = statSync(FILE).size
const srcMB = Math.round((srcSize / 1048576) * 100) / 100
const report = { base: BASE, isProd: IS_PROD, file: FILE, srcSize, srcMB, startedAt: new Date().toISOString(), steps: [], errors: [], measurements: {} }
const step = (name, data) => { report.steps.push({ name, at: new Date().toISOString(), ...(data === undefined ? {} : { data }) }); console.log('STEP', name, data === undefined ? '' : JSON.stringify(data)) }
const fail = (msg) => { report.errors.push(msg); console.log('ERR', msg) }
function ffprobe(file) {
  try {
    const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration,size,format_name:stream=codec_name,width,height,codec_type', '-of', 'json', file], { encoding: 'utf8' })
    if (r.status !== 0) return { error: (r.stderr || '').trim() }
    const j = JSON.parse(r.stdout)
    const v = (j.streams || []).find((s) => s.codec_type === 'video') || {}
    const a = (j.streams || []).find((s) => s.codec_type === 'audio') || {}
    return { size: Number(j.format?.size || 0), duration: Number(j.format?.duration || 0), format: j.format?.format_name || '', video: v.codec_name || '', width: v.width || 0, height: v.height || 0, audio: a.codec_name || '' }
  } catch (e) { return { error: e.message } }
}

const browser = await chromium.launch({ executablePath: findChrome(), headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', '--use-gl=angle', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] })
const VISITOR_ID = args.visitor || `mr-wav-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
const DO_CLEANUP = args.cleanup === '1' || IS_PROD
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', acceptDownloads: true })
await ctx.addInitScript((id) => { try { localStorage.setItem('music-reel-visitor-id', id) } catch { /* ignore */ } }, VISITOR_ID)
const page = await ctx.newPage()
page.on('console', (m) => { if (m.type() !== 'error') return; const t = m.text(); if (/ERR_NETWORK_CHANGED|ERR_NETWORK_IO_SUSPENDED|ERR_INTERNET_DISCONNECTED/i.test(t)) return; report.errors.push(`[console] ${t}`) })
page.on('pageerror', (e) => report.errors.push(`[pageerror] ${e.message}`))
page.on('response', (r) => { if (r.status() >= 400 && !/\/api\/songs\/upload-url$/.test(r.url())) report.errors.push(`[http ${r.status()}] ${r.request().method()} ${r.url()}`) })
// R8：非媒体整段音频字节请求（fetch/xhr 到存储 songs/ 对象；<audio> 流式播放 resourceType=media 不算）
const songByteFetchLog = []
page.on('request', (r) => { const u = r.url(); if (/\/files\/songs(%2F|\/)/.test(u) && r.resourceType() !== 'media') songByteFetchLog.push({ at: Date.now(), url: u, type: r.resourceType(), method: r.method() }) })
page.setDefaultTimeout(30000)
const api = (path, init = {}) => page.evaluate(async ({ path, init }) => {
  const headers = { ...(init.headers || {}), 'x-visitor-id': localStorage.getItem('music-reel-visitor-id') || '' }
  const r = await fetch(path, { ...init, headers })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* ignore */ }
  return { status: r.status, json, text: text.slice(0, 300) }
}, { path, init })

try {
  const tAll = Date.now()
  // 1) 上传：Composer → 上传音乐 → 选文件 → 上传并继续
  await gotoReady(page, BASE + '/#/composer?mode=upload', { route: ROUTE.composer })
  await sleep(700)
  await page.setInputFiles('input[type=file]', FILE)
  await sleep(1500)
  await page.fill('#up-title', TITLE)
  await page.fill('#up-lyrics', '月光落在旧窗台\n风把思念轻轻吹来\n夜色慢慢白\n雨滴敲醒沉睡的街\n月光还是那么温柔')
  await sleep(300)
  const tUp = Date.now()
  const btnSeen = []
  const statusSeen = []
  const noticeSeen = []
  const norm = (t) => t.replace(/\d+\s*%/g, 'x%').replace(/\d+\s*\/\s*\d+/g, 'i/n')
  const btnFirst = {}
  let noticeShot = false
  const probe = setInterval(async () => {
    try { const b = (await page.locator('.form-actions .btn.primary').innerText()).replace(/\s+/g, ' ').trim(); if (b && !btnSeen.includes(b)) { btnSeen.push(b); const k = norm(b); if (!(k in btnFirst)) btnFirst[k] = Math.round((Date.now() - tUp) / 100) / 10 } } catch { /* ignore */ }
    try { const s = (await page.locator('.form-actions .status-line').innerText()).replace(/\s+/g, ' ').trim(); if (s && !statusSeen.includes(s)) statusSeen.push(s) } catch { /* ignore */ }
    try { const n = await page.locator('p.hint', { hasText: '无损大文件' }).first().innerText().catch(() => ''); if (n && !noticeSeen.includes(n)) { noticeSeen.push(n); if (!noticeShot) { noticeShot = true; page.screenshot({ path: join(OUT, `${TAG}-repack-notice.png`) }).catch(() => {}) } } } catch { /* ignore */ }
  }, 150)
  await page.locator('button:has-text("上传并继续")').click()
  await page.waitForSelector('.song-card', { state: 'visible', timeout: 20 * 60 * 1000 })
  clearInterval(probe)
  const uploadSec = Math.round((Date.now() - tUp) / 100) / 10
  const notice = noticeSeen[noticeSeen.length - 1] || ''
  report.measurements.upload = { uploadSec, btnFirst, btnTexts: btnSeen.slice(0, 16), statuses: statusSeen.slice(-10), notice }
  step('upload-done', report.measurements.upload)
  await page.screenshot({ path: join(OUT, `${TAG}-uploaded.png`) })
  if (!noticeSeen.some((n) => /^无损大文件已转为 16-bit WAV 直传（\d+\.\d MB）$/.test(n))) fail(`未出现重打包提示「无损大文件已转为 16-bit WAV 直传（xx MB）」：${JSON.stringify(noticeSeen)}`)
  if (!btnSeen.some((t) => /转换中/.test(t))) fail(`上传过程未出现「转换中…」阶段：${JSON.stringify(btnSeen.slice(0, 12))}`)

  const sl = await api('/api/songs')
  const song = (sl.json?.songs || []).find((s) => s.title === TITLE)
  if (!song) throw new Error('列表里找不到刚上传的歌曲')
  report.measurements.songRecord = { id: song.id, status: song.status, audioUrl: song.audioUrl, partsCount: song.audioParts?.urls?.length || 0, partsMime: song.audioParts?.mime || '', uploadMode: song.audioParts ? 'chunked-parts' : 'direct-single', hasRhythm: !!(song.rhythm?.beats?.length), rhythmVersion: song.rhythm?.version ?? null, rhythmBeats: song.rhythm?.beats?.length || 0, rhythmBytes: song.rhythm ? JSON.stringify(song.rhythm).length : 0 }
  step('api-song-record', report.measurements.songRecord)
  // R8：本地预分析节拍已随歌曲入库；期望 312 拍（51.8MB / 180s 24bit WAV）
  if (!(song.rhythm?.beats?.length > 0)) fail(`歌曲记录未入库节拍缓存（本地预分析未生效）：rhythm=${JSON.stringify(song.rhythm)?.slice(0, 100)}`)
  if (args.expectBeats && song.rhythm?.beats?.length !== Number(args.expectBeats)) fail(`入库节拍数与预期不一致：期望 ${args.expectBeats}，实际 ${song.rhythm?.beats?.length ?? 0}`)
  if (IS_PROD) {
    if (song.audioParts) fail(`线上重打包后应走直传单文件，但仍有 audioParts（${song.audioParts?.urls?.length} 片）`)
    if (!/^https:\/\/adep\.top\/api\/v1\/projects\/[^/]+\/files\/songs%2Fup_[a-f0-9]{24}\.wav$/.test(song.audioUrl || '')) fail(`歌曲 audioUrl 不是 adep.top 直传公开直链：${song.audioUrl}`)
    if (!btnSeen.some((t) => /上传中\s*\d+%/.test(t))) fail(`线上重打包后未出现「上传中 x%」直传进度：${JSON.stringify(btnSeen.slice(0, 12))}`)
    if (btnSeen.some((t) => /改用分片上传/.test(t))) fail(`线上重打包后不应回退分片：${JSON.stringify(btnSeen.filter((t) => /分片/.test(t)))}`)
  } else {
    if (!song.audioParts) fail('本地 dev 模拟存储不支持直传，应回退分片（audioParts）')
    if (!btnSeen.some((t) => /改用分片上传/.test(t))) fail(`本地回退分片未显示「改用分片上传 i/n」：${JSON.stringify(btnSeen.slice(0, 16))}`)
  }

  // 2) 试听：点播放，等 currentTime 前进
  const tPlay = Date.now()
  await page.locator('.song-card .ap-btn').click()
  const readListen = () => page.evaluate(() => {
    const a = document.querySelector('.song-card audio')
    return { srcKind: String(a?.currentSrc || a?.src || '').slice(0, 8), readyState: a?.readyState ?? -1, duration: Math.round((a?.duration || 0) * 10) / 10, paused: a?.paused ?? true, currentTime: Math.round((a?.currentTime || 0) * 100) / 100 }
  })
  let listen = await readListen()
  const tL = Date.now()
  while (!(listen.currentTime > 0.05) && Date.now() - tL < 30000) { await sleep(500); listen = await readListen() }
  const listenReadySec = Math.round((Date.now() - tPlay) / 100) / 10
  report.measurements.listen = { readySec: listenReadySec, ...listen }
  step('song-listen', report.measurements.listen)
  if (!(listen.currentTime > 0) || listen.paused) fail(`歌曲试听未播放：${JSON.stringify(listen)}`)
  if (!(listen.duration > 150)) fail(`歌曲试听时长异常（期望 ~180s）：${listen.duration}`)
  if (IS_PROD && !/^https:/.test(listen.srcKind)) fail(`线上试听未走单文件直链：${listen.srcKind}`)
  await page.screenshot({ path: join(OUT, `${TAG}-song-card.png`) })

  // 3) 进编排台 → 节拍对齐（R8：命中入库节拍缓存，零整段音频下载、秒级就绪）
  const bytesMark = songByteFetchLog.length
  const tEd = Date.now()
  await page.locator('button:has-text("去编排 MV")').click()
  await page.waitForURL(/#\/(?:editor|drop)\//, { timeout: 30000 })
  const videoId = page.url().match(/#\/(?:editor|drop)\/([^/?#]+)/)?.[1] || ''
  step('editor-open', { videoId })
  // v3.37：默认落点就是 3D 纸墙（#/drop/:id），指标直接读 __dropTiming，不再桥接旧编排台
  const tEd2 = tEd
  await page.waitForFunction(() => {
    const t = window.__dropTiming
    return !!t && t.rhythmResolvedAt && t.hits > 0 && !document.querySelector('.stage-mask')
  }, null, { timeout: 240000 })
  const timing = await page.evaluate(() => window.__dropTiming || {})
  report.measurements.dropTiming = {
    rhythmSource: timing.rhythmSource, rhythmResolveMs: timing.rhythmResolveMs,
    clickToRhythmResolvedMs: timing.clickToRhythmResolvedMs, mountToRhythmResolvedMs: timing.mountToRhythmResolvedMs,
    buildMs: timing.buildMs, seed: timing.seed, hits: timing.hits, sections: timing.sections, beats: timing.beats,
    pickMs: timing.pickMs ?? null, stageMs: timing.stageMs ?? null,
    levelBuild: timing.levelBuild || null, violations: timing.violations ?? null,
    // v3.77 / P2-52 观测补口：布局缓存与锁版字段（prod-e2e 同口径），只记不判
    layoutSource: timing.layoutSource ?? null, layoutUsed: timing.layoutUsed ?? null,
    layoutVersion: timing.layoutVersion ?? null, levelBuildUsed: timing.levelBuild?.used ?? null,
  }
  step('drop-ready', report.measurements.dropTiming)
  report.measurements.beatReadySec = Math.round((Date.now() - tEd2) / 100) / 10
  const chips = await page.evaluate(() => [...document.querySelectorAll('.drop-title .tag')].map((e) => e.textContent.trim().replace(/\s+/g, ' ')))
  const rhythmSource = await page.evaluate(() => document.querySelector('[data-rhythm-source]')?.getAttribute('data-rhythm-source') || '')
  const audioByteFetches = songByteFetchLog.length - bytesMark
  Object.assign(report.measurements, { rhythmSource, audioByteFetches, audioFetchList: songByteFetchLog.slice(bytesMark).slice(0, 6) })
  step('beat-ready', { sec: report.measurements.beatReadySec, chips, rhythmSource, audioByteFetches })
  if (rhythmSource !== 'cache') fail(`纸墙节拍未命中入库缓存（data-rhythm-source=${JSON.stringify(rhythmSource)}）：${JSON.stringify(chips)}`)
  if (!(timing.beats > 0)) fail(`纸墙未拿到节拍数：${JSON.stringify(report.measurements.dropTiming)}`)
  if (!(timing.hits > 0) || !(timing.sections >= 1)) fail(`纸墙关卡数据异常（hits/sections）：${JSON.stringify(report.measurements.dropTiming)}`)
  if (audioByteFetches !== 0) fail(`编辑器打开有节拍缓存的歌曲仍发起整段音频字节请求 ${audioByteFetches} 次（应为 0）：${JSON.stringify(songByteFetchLog.slice(bytesMark).slice(0, 6))}`)
  // v3.39 口径拆分：`beatReadySec` 现在是「点去编排 → 纸墙建台完成」，含 3D 舞台搭建（长曲要比节拍解析贵得多）。
  // 真正的 R8「节拍就绪」看 __dropTiming.rhythmResolveMs（缓存命中毫秒级）；建台单独按曲长给预算：
  // 长曲（≥160 拍）一版关卡就上秒，预算内 ≤20s；短曲（<160 拍）仍守 3s。
  const beatsN = Number(timing.beats) || 0
  const long = beatsN >= 160
  const levelBudgetMs = long ? 8000 : 2000      // 关卡 tries 总耗时（v3.39 前长曲是 29s）
  const buildBudgetMs = long ? 30000 : 8000     // 含 iframe 场景构建；headless 走 SwiftShader 软件 GL，比真机贵 2–3 倍
  report.measurements.buildBudgetMs = buildBudgetMs
  if (!(Number(timing.rhythmResolveMs) <= 3000)) {
    fail(`节拍解析非秒级（rhythmResolveMs=${timing.rhythmResolveMs}ms）`)
  }
  // 关卡预算是最硬的指标：它只跟「版数 × 单版成本」有关，不受网络/GL 影响（v3.39 前 24 版白跑 29s → 128s 卡建台）
  const levelMs = Number(timing.levelBuild?.ms) || 0
  if (!(levelMs <= levelBudgetMs)) {
    fail(`关卡版数预算失效（${beatsN} 拍，预算 ${levelBudgetMs}ms）：${levelMs}ms ${JSON.stringify(timing.levelBuild)}`)
  }
  if (!(Number(timing.buildMs) <= buildBudgetMs)) {
    fail(`纸墙建台超预算（${beatsN} 拍，预算 ${buildBudgetMs}ms）：${timing.buildMs}ms ${JSON.stringify(report.measurements.dropTiming)}`)
  }
  const bm = /节拍\s*(\d+)\s*拍/.exec(chips.join(' | '))
  if (!bm || !(Number(bm[1]) > 0)) fail(`未出现「节拍 N 拍 · 缓存 · 零下载」节拍 chip：${JSON.stringify(chips)}`)
  else report.measurements.beats = Number(bm[1])
  if (bm && Number(bm[1]) !== Number(timing.beats)) fail(`节拍 chip 与 __dropTiming 不一致：chip=${bm[1]} timing=${timing.beats}`)
  if (args.expectBeats && Number(bm?.[1]) !== Number(args.expectBeats)) fail(`编辑器显示节拍数与预期不一致：期望 ${args.expectBeats}，实际 ${bm?.[1] ?? '无'}`)
  await page.screenshot({ path: join(OUT, `${TAG}-editor-ready.png`) })

  // 4) 导出
  const expBtn = page.locator('.export-btn')
  await page.waitForFunction(() => { const b = document.querySelector('.export-btn'); return b && !b.disabled }, null, { timeout: 30000 })
  const tExp = Date.now()
  const phaseTexts = []
  const phaseFirst = {}
  const normP = (t) => t.replace(/\d+\s*%/g, 'x%').replace(/\d+\s*\/\s*\d+/g, 'i/n')
  const phaseProbe = setInterval(async () => {
    try {
      const t = (await page.locator('.export-btn').innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
      if (!t) return
      if (!phaseTexts.includes(t)) { phaseTexts.push(t); const k = normP(t); if (!(k in phaseFirst)) phaseFirst[k] = Math.round((Date.now() - tExp) / 100) / 10 }
    } catch { /* ignore */ }
  }, 150)
  await expBtn.click()
  await page.waitForSelector('.download-btn', { state: 'visible', timeout: 45 * 60 * 1000 })
  // v3.38：下载链接在上传开始前就挂上了，必须等记录真的 exported 再清探针/校验
  {
    const deadline = Date.now() + 240000
    let last = null
    while (Date.now() < deadline) {
      const probe = await api(`/api/videos/${videoId}`)
      last = probe.json?.video || null
      if (last && last.status === 'exported' && last.resultUrl) break
      await sleep(1000)
    }
    if (!last || last.status !== 'exported') fail(`成片上传未完成（等待 240s 后 status=${last?.status || 'none'}）`)
  }
  clearInterval(phaseProbe)
  report.measurements.exportSec = Math.round((Date.now() - tExp) / 100) / 10
  const directPctKey = Object.keys(phaseFirst).find((k) => /^上传成片\s*x%/.test(k))
  const chunkKey = Object.keys(phaseFirst).find((k) => /^(上传成片|改用分片上传)\s*i\/n/.test(k))
  report.measurements.exportPhases = { firstSeenSec: phaseFirst, uploadMode: directPctKey ? 'direct-pct' : (chunkKey ? 'chunked' : 'unknown'), texts: phaseTexts.filter((t) => /上传成片|改用分片上传|保存中/.test(t)).slice(0, 30) }
  report.measurements.audioByteFetchesThroughExport = songByteFetchLog.length - bytesMark
  step('export-done', { ...report.measurements.exportPhases, audioByteFetchesThroughExport: report.measurements.audioByteFetchesThroughExport })
  await page.screenshot({ path: join(OUT, `${TAG}-export-done.png`) })
  if (report.measurements.audioByteFetchesThroughExport !== 0) fail(`编辑器打开 + 导出离线混音全过程仍请求整段音频字节 ${report.measurements.audioByteFetchesThroughExport} 次（期望 0，含 R8-04 同会话交接缓存）：${JSON.stringify(songByteFetchLog.slice(bytesMark).slice(0, 6))}`)
  if (IS_PROD) {
    if (!directPctKey) fail(`线上导出上传未出现直传「上传成片 x%」：${JSON.stringify(report.measurements.exportPhases)}`)
    if (phaseTexts.some((t) => /改用分片上传/.test(t)) || chunkKey) fail(`线上导出上传出现分片回退：${JSON.stringify(phaseTexts.filter((t) => /分片|i\/n/.test(t)).slice(0, 8))}`)
  }
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.locator('.download-btn').click()])
  const exportFile = join(OUT, `${TAG}-wav-exported.webm`)
  await dl.saveAs(exportFile)
  const exportSize = statSync(exportFile).size
  const expProbe = ffprobe(exportFile)
  report.measurements.exportFile = { size: exportSize, sizeMB: Math.round((exportSize / 1048576) * 100) / 100, probe: expProbe }
  step('export-file', report.measurements.exportFile)
  if (!(exportSize > 500 * 1024)) fail(`导出文件过小：${exportSize}`)
  if (expProbe.error || !(expProbe.duration > 150)) fail(`导出文件 ffprobe 异常：${JSON.stringify(expProbe)}`)
  if (!(exportSize <= 45 * 1024 * 1024)) fail(`180s 成片 >45MiB：${(exportSize / 1048576).toFixed(1)}MiB`)

  const vr = await api(`/api/videos/${videoId}`)
  const v = vr.json?.video
  report.measurements.videoRecord = { id: v?.id, status: v?.status, resultUrl: v?.resultUrl, partsCount: v?.resultParts?.urls?.length || 0, uploadMode: v?.resultParts ? 'chunked-parts' : 'direct-single' }
  step('api-video-record', report.measurements.videoRecord)
  if (IS_PROD) {
    if (v?.resultParts) fail(`线上成片应直传单文件，不应有 resultParts`)
    if (!/^https:\/\/adep\.top\/api\/v1\/projects\/[^/]+\/files\/videos%2F/.test(v?.resultUrl || '')) fail(`成片 resultUrl 不是 adep.top 直链：${v?.resultUrl}`)
  }

  // 5) 作品库悬停首播
  await gotoReady(page, BASE + '/#/gallery', { route: ROUTE.gallery })
  await sleep(800)
  const card = page.locator('.g-card', { hasText: TITLE }).first()
  await card.waitFor({ state: 'visible', timeout: 20000 })
  await sleep(1200)
  const vidHandle = await card.locator('video').elementHandle({ timeout: 20000 })
  const tG = Date.now()
  await card.locator('.thumb').hover()
  let hoverReadySec = null
  try {
    await page.waitForFunction((el) => !!el && el.readyState >= 2 && el.currentTime > 0 && !el.paused, vidHandle, { timeout: 20000 })
    hoverReadySec = Math.round((Date.now() - tG) / 100) / 10
  } catch { fail('作品库悬停 20s 内未进入播放') }
  report.measurements.gallery = { hoverReadySec }
  step('gallery-hover', report.measurements.gallery)
  if (IS_PROD && (hoverReadySec === null || hoverReadySec > 5)) fail(`作品库悬停首播就绪非秒级：${hoverReadySec}s`)
  await page.screenshot({ path: join(OUT, `${TAG}-gallery-playing.png`) })
  // v3.77 / P2-52 观测补口：同会话二次进入同一作品的纸墙，读布局缓存命中（layoutSource=local-cache|server-cache）与锁版。
  // 只记观测、不参与判定：任何异常只写进 measurements.dropTimingSecondLoad.error，不改 ok。
  if (videoId) {
    try {
      await gotoReady(page, BASE + `/#/drop/${videoId}`, { route: ROUTE.drop })
      await page.waitForFunction(() => {
        const t = window.__dropTiming
        return !!t && t.hits > 0 && !document.querySelector('.stage-mask')
      }, null, { timeout: 240000 })
      const t2 = await page.evaluate(() => window.__dropTiming || {})
      report.measurements.dropTimingSecondLoad = {
        layoutSource: t2.layoutSource ?? null, layoutUsed: t2.layoutUsed ?? null,
        layoutServer: t2.layoutServer ?? null,
        layoutVersion: t2.layoutVersion ?? null, levelBuildMs: t2.levelBuild?.ms ?? null,
        levelBuildUsed: t2.levelBuild?.used ?? null, hits: t2.hits ?? null, violations: t2.violations ?? null,
        buildMs: t2.buildMs ?? null, rhythmSource: t2.rhythmSource ?? null,
      }
      step('drop-second-load', report.measurements.dropTimingSecondLoad)
    } catch (e) {
      report.measurements.dropTimingSecondLoad = { error: String(e?.message || e).slice(0, 300) }
      step('drop-second-load-error', report.measurements.dropTimingSecondLoad)
    }
  }
  report.measurements.totalSec = Math.round((Date.now() - tAll) / 100) / 10
} catch (e) {
  fail('fatal: ' + (e.stack || e.message))
}
report.visitorId = await page.evaluate(() => localStorage.getItem('music-reel-visitor-id')).catch(() => '') || VISITOR_ID
if (DO_CLEANUP) {
  try {
    report.cleanup = await cleanupVisitor(BASE, report.visitorId)
    step('cleanup', report.cleanup)
  } catch (e) { report.cleanup = { failed: [String(e?.message || e)] } }
}
report.finishedAt = new Date().toISOString()
report.ok = report.errors.length === 0
writeFileSync(join(OUT, `${TAG}-wav-repack-report.json`), JSON.stringify(report, null, 2))
console.log(JSON.stringify({ ok: report.ok, errors: report.errors, measurements: report.measurements }, null, 2))
await browser.close()
process.exit(report.ok ? 0 : 1)