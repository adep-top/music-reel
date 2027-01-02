// 线上真实端到端验收（第 3 轮 R3-01 / R3-02；第 5 轮接入平台直传直取）：
//   --case=export  线上导出默认 30s 示例（~14MB webm）→ 直传单文件（「上传成片 x%」）→ 下载校验
//                  → 作品库打开无 /api/audio 预取 → <video src=adep.top 直链> 秒开播放 → fetch(直链) 下载校验
//   --case=big     线上上传 10MB 音频（60s WAV）或长曲（--file=public/assets/audio/long-180s.m4a，2.9MB/180s）→ 直传（「上传中 x%」）
//                  → 试听（直链 <audio>）→ 编排台打开（默认 3D 纸墙）：R8 命中入库节拍缓存（零整段音频下载、__dropTiming.rhythmSource=cache）→ 导出（R6-04：>120s 成片 ≤45MiB 走直传单文件）
// 用法：bun scripts/review/prod-e2e.mjs --base=https://music-reel.adep.top --case=export --out=docs/reviews/round-5/shots --tag=prod5
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync, statSync, copyFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { findChrome } from '../verify/browser.mjs'
import { gotoReady, ROUTE } from './nav.mjs'
import { cleanupVisitor } from './cleanup.mjs'
import { classifyStage } from './drop-build-observe.mjs'

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/)
    return m ? [m[1], m[2] ?? '1'] : [a, '1']
  })
)
const BASE = (args.base || 'https://music-reel.adep.top').replace(/\/$/, '')

// v3.36：指标口径迁到默认路径（3D 纸墙）的 window.__dropTiming（P2-24 落地）。
// 旧实现会在这里把页面转到 #/editor-legacy/:id 去读 __editorTiming —— 等于每日巡检测的是已停用的旧编排台，
// 真正的默认路径（纸墙）节拍缓存/建台耗时没有任何守护。现在直接在纸墙页读，桥接不再需要。
const CASE = args.case || 'export'
const OUT = resolve(args.out || 'output/prod-e2e')
const TAG = args.tag || 'prod'
mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const report = { case: CASE, base: BASE, startedAt: new Date().toISOString(), steps: [], errors: [], transient: [], measurements: {} }
// R4-07：走查机的设备/网络切换瞬态错误单独记 transient，不算应用错误
const TRANSIENT_NET = /ERR_NETWORK_CHANGED|ERR_NETWORK_IO_SUSPENDED|ERR_INTERNET_DISCONNECTED/i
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
    // 二进制缺失/不可执行时 r.status 为 null、r.stderr 为空，旧写法只回 {error:''} 看不出原因
    if (r.error) return { error: `无法执行 ffprobe：${r.error.message || r.error}` }
    if (r.status !== 0) return { error: (r.stderr || '').trim() || `ffprobe exit ${r.status}` }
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
  args: ['--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', '--use-gl=angle', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
})
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', acceptDownloads: true })
const page = await ctx.newPage()
page.on('console', (m) => { if (m.type() !== 'error') return; const t = m.text(); if (TRANSIENT_NET.test(t)) { report.transient.push(`[console] ${t}`); return } report.errors.push(`[console] ${t}`) })
page.on('pageerror', (e) => report.errors.push(`[pageerror] ${e.message}`))
page.on('response', (r) => { if (r.status() >= 400) report.errors.push(`[http ${r.status()}] ${r.request().method()} ${r.url()}`) })
const audioReqLog = [] // R4-02：记录 /api/audio 请求时刻，用于验证作品库打开不预取
// R8：记录「取整段歌曲音频字节」的非媒体请求（fetch/xhr 到存储 songs/ 对象）：<audio>/<video> 流式播放（resourceType=media）不算整段下载
const songByteFetchLog = []
page.on('request', (r) => {
  const u = r.url()
  if (u.includes('/api/audio')) audioReqLog.push({ at: Date.now(), url: u })
  if (/\/files\/songs(%2F|\/)/.test(u) && r.resourceType() !== 'media') songByteFetchLog.push({ at: Date.now(), url: u, type: r.resourceType(), method: r.method() })
})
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

// v3.221 flake 容错（CI runner 网络波动，run 53275186690）：旧的单发 512KB Range 采样是瞬时快照，
// 双向失真——CI 红跑采样 27KB/s（预算被压到 10s，实测下载 20.3s 假红）；本地复跑采样 569KB/s 而整片
// 实测仅 ~300KB/s（预算 55s，实测 84s 仍红）。小探针既可能撞 congestion 尖峰、也可能因 TCP 慢启动
// 高估持续速率。改为「时间盒式持续速率探针」：最多取 4MB（或整片 25%）、8s 截止，按实收字节/实耗时长
// 计持续速率（贴近真实大文件下载），3 次取中位数；预算按采样×0.6 折算（留 40% 余量：解码/进度回调/UI + 链路波动）。
const NET_PROBE_MAX_BYTES = 4 * 1024 * 1024
const NET_PROBE_MAX_MS = 8000
const NET_PROBE_COUNT = 3
const NET_PROBE_GAP_MS = 300
const NET_FLOOR_BPS = 100_000 // 采样全败时的保守默认速率
const NET_MIN_BPS = 20_000 // 有效采样下的近零速率兜底（防预算随采样无限放宽）
const NET_DISCOUNT = 0.6 // 采样持续速率 → 预算速率折扣（留 40% 余量）
const NET_HEALTHY_BPS = 200_000 // 采样达到该速率视为健康网，悬停保持「秒级」硬口径
async function sampleNetBandwidth(page, url, totalBytes) {
  const probes = []
  for (let i = 0; i < NET_PROBE_COUNT; i++) {
    if (i) await sleep(NET_PROBE_GAP_MS)
    try {
      const p = await page.evaluate(async ({ u, maxBytes }) => {
        const t0 = performance.now()
        const r = await fetch(u, { headers: { Range: `bytes=0-${Math.min(maxBytes, 4 * 1024 * 1024) - 1}` }, cache: 'no-store' })
        if (!r.ok || !r.body) return { sec: 0, bytes: 0, status: r.status }
        const reader = r.body.getReader()
        let bytes = 0
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            bytes += value.byteLength
            if (performance.now() - t0 >= 8000) { await reader.cancel().catch(() => {}); break }
          }
        } catch { /* 中止/中断：按已收字节计 */ }
        const sec = Math.max((performance.now() - t0) / 1000, 0.25)
        return { sec: +sec.toFixed(2), bytes, status: r.status }
      }, { u: url, maxBytes: Math.max(1024, Math.floor((totalBytes || NET_PROBE_MAX_BYTES) * 0.25)) })
      if (p.status >= 200 && p.status < 300 && p.bytes > 0) probes.push({ sec: p.sec, bytes: p.bytes, bps: Math.round(p.bytes / p.sec) })
    } catch { /* 单次探测失败忽略，够数就用中位数 */ }
  }
  const medianBps = probes.length ? probes.map((p) => p.bps).sort((a, b) => a - b)[Math.floor(probes.length / 2)] : null
  const effectiveBps = medianBps == null ? NET_FLOOR_BPS : Math.max(NET_MIN_BPS, Math.round(medianBps * NET_DISCOUNT))
  return { probes, medianBps, effectiveBps, failed: medianBps == null }
}

async function runExport(isDemo, expectedTitle, opts = {}) {
  const t0 = Date.now()
  const bytesMark = songByteFetchLog.length
  // 1) 进入编排台
  if (isDemo) {
    await gotoReady(page, BASE + '/#/', { route: ROUTE.home })
    await sleep(600)
    await page.evaluate(() => { window.__editorClickAt = performance.now() })
    await page.locator('button:has-text("一键体验示例作品")').click()
  } else {
    await page.evaluate(() => { window.__editorClickAt = performance.now() })
    await page.locator('button:has-text("去编排 MV")').click()
  }
  await page.waitForURL(/#\/(?:editor|drop)\//, { timeout: 30000 })
  const videoId = page.url().match(/#\/(?:editor|drop)\/([^/?#]+)/)?.[1] || ''
  step('editor-open', { videoId, url: page.url() })
  report.measurements.videoId = videoId
  // 2) 等关卡建成（默认路径 = 3D 纸墙）：__dropTiming 一到就说明节拍解析 + 比选 + 建台都完成了
  await page.waitForFunction(() => {
    const t = window.__dropTiming
    return !!(t && t.buildSeq >= 1 && t.hits > 0 && t.rhythmResolvedAt)
  }, null, { timeout: 240000 }).catch(() => fail('纸墙关卡未在 240s 内建成（等待超时）'))
  // 舞台遮罩撤掉 = 用户真的可以点了
  await page.waitForSelector('.stage-mask', { state: 'detached', timeout: 60000 }).catch(() => fail('舞台加载遮罩 60s 内未撤下'))
  const ready = await page.evaluate(() => {
    const txt = [...document.querySelectorAll('.drop-title .tag')].map((e) => e.textContent.trim().replace(/\s+/g, ' '))
    return { chips: txt }
  })
  const beatReadySec = Math.round((Date.now() - t0) / 100) / 10
  const rhythmInfo = await page.evaluate(() => {
    const t = window.__dropTiming || {}
    const chip = document.querySelector('[data-rhythm-source]')
    return {
      rhythmSource: t.rhythmSource || chip?.getAttribute('data-rhythm-source') || '',
      rhythmChip: chip ? chip.textContent.trim().replace(/\s+/g, ' ') : '',
      beats: Number(t.beats) || 0,
    }
  })
  const audioByteFetches = songByteFetchLog.length - bytesMark
  // R8：页面内 timing 分解（点击去编排 → 取到视频/歌曲 → 节拍缓存解析 → 引擎/排布初始化）
  const timing = await page.evaluate(() => {
    const t = window.__dropTiming || {}
    const clickAt = typeof window.__editorClickAt === 'number' ? window.__editorClickAt : 0
    const rel = (v) => (typeof v === 'number' ? Math.round(v - clickAt) : null)
    const mountToRhythmResolvedMs = (typeof t.setupAt === 'number' && typeof t.rhythmResolvedAt === 'number' && t.rhythmResolvedAt > 0)
      ? Math.round(t.rhythmResolvedAt - t.setupAt)
      : null
    return {
      // click→setup 包含「去编排 MV」里的 POST /api/videos（新建作品等），与编排台自身打开无关
      clickToSetupMs: rel(t.setupAt), clickToRhythmResolvedMs: rel(t.rhythmResolvedAt), rhythmResolveMs: t.rhythmResolveMs ?? null,
      mountToRhythmResolvedMs,
      // 纸墙口径：建台耗时 / 比选结论 / 命中 seed 缓存（旧版编排台的 engineMs 在纸墙里对应 buildMs）
      buildMs: t.buildMs ?? null, pick: t.pick || null, seed: t.seed ?? null, camShift: t.camShift ?? null,
      seedFromCache: !!t.seedFromCache, hits: t.hits ?? null, sections: t.sections ?? null,
      // v3.70 布局缓存观测：命中来源 / 缓存版号 / 未命中原因 / 入选版号（used）
      layoutSource: t.layoutSource ?? null, layoutUsed: t.layoutUsed ?? null,
      layoutServer: t.layoutServer ?? null,
      layoutVersion: t.layoutVersion ?? null, levelBuildUsed: t.levelBuild?.used ?? null,
      // v3.58 stage 子段：iframeBoot/libParse/glInit/levelBuild/setLevel/other（残差落 other）
      stage: t.stage || null,
      // 文档导航标识：每次真实 reload 都会换新的 timeOrigin；用于断言三次采样来自独立建台
      navId: typeof performance !== 'undefined' ? performance.timeOrigin : null,
    }
  })

  // v3.58 观测判定：同会话再加载 2 次凑够 ≥3 样本，取中位 stage 子段对基线判定。
  // 单跑 buildMs 绝对值受 headless SwiftShader 冷编译 / 资源竞争影响极大（今天实测 312 拍 20.8–44.3s、levelBuild 稳定 2.55s），
  // 不再用单跑绝对值门槛判退化；退化只认 levelBuild 变慢，iframeBoot/glInit 抬升归环境不报警。
  const readStageSample = async () => {
    await page.waitForFunction(() => {
      const t = window.__dropTiming
      return !!(t && t.buildSeq >= 1 && t.hits > 0 && t.rhythmResolvedAt)
    }, null, { timeout: 240000 }).catch(() => fail('纸墙关卡未在 240s 内建成（等待超时）'))
    await page.waitForSelector('.stage-mask', { state: 'detached', timeout: 60000 }).catch(() => fail('舞台加载遮罩 60s 内未撤下'))
    return page.evaluate(() => {
      const t = window.__dropTiming || {}
      return {
        beats: Number(t.beats) || 0, buildMs: t.buildMs ?? null, stage: t.stage || null,
        layoutSource: t.layoutSource ?? null, layoutUsed: t.layoutUsed ?? null,
        layoutServer: t.layoutServer ?? null,
        layoutVersion: t.layoutVersion ?? null, levelBuildUsed: t.levelBuild?.used ?? null,
        navId: typeof performance !== 'undefined' ? performance.timeOrigin : null,
      }
    })
  }
  const stageSamples = [timing]
  for (let r = 0; r < 2; r++) {
    // 同 hash URL 的 goto 只触发 hashchange、不重载文档；必须显式 reload 才是一次真实建台，
    // 否则 3 个样本会是同一个 __dropTiming，中位判据失去吸收 headless 噪声的意义。
    await page.goto(`${BASE}/#/drop/${videoId}`, { waitUntil: 'domcontentloaded' })
    await page.reload({ waitUntil: 'domcontentloaded' })
    stageSamples.push(await readStageSample())
  }
  // 硬断言：三次采样必须来自不同文档导航（timeOrigin 互不相同）。任一重复即说明 reload 没生效、
  // 中位判定是拿同一份 timing 重复计数，直接失败而不是当作 3 个独立样本上报。
  const navIds = stageSamples.map((s) => s.navId)
  if (navIds.some((v) => v == null) || new Set(navIds).size !== navIds.length) {
    fail(`三次建台未独立（navId/timeOrigin 重复）：${JSON.stringify(navIds)}；reload 未生效`)
  }
  const stageVerdict = classifyStage(stageSamples.map((s) => ({ beats: s.beats || rhythmInfo.beats || 0, stage: s.stage })))
  report.measurements.editorReady = { beatReadySec, ...rhythmInfo, audioByteFetches, timing, audioFetchList: songByteFetchLog.slice(bytesMark).slice(0, 6), stageVerdict, stageSamples }
  step('editor-ready', { sec: Math.round((Date.now() - t0) / 1000), beatReadySec, ...ready, ...rhythmInfo, audioByteFetches, timing, stageVerdict })
  await page.screenshot({ path: join(OUT, `${TAG}-${CASE}-editor-ready.png`) })
  if (opts.expectCachedRhythm) {
    if (rhythmInfo.rhythmSource !== 'cache') fail(`编辑器节拍未命中入库缓存（data-rhythm-source=${JSON.stringify(rhythmInfo.rhythmSource)}，期望 cache）：${rhythmInfo.rhythmChip}`)
    if (audioByteFetches !== 0) fail(`编辑器打开有节拍缓存的歌曲仍发起整段音频字节请求 ${audioByteFetches} 次（应为 0）：${JSON.stringify(report.measurements.editorReady.audioFetchList)}`)
    if (timing.rhythmResolveMs == null || !(timing.rhythmResolveMs <= 200)) fail(`节拍缓存解析耗时异常（应 ≤200ms，直接命中、零解码）：${timing.rhythmResolveMs}ms`)
    // R8 目标口径：编辑器打开（组件挂载）→ 节拍就绪 <2s（零整段音频下载）。click→setup 含 POST /api/videos 建作品，不计入编辑器打开耗时
    const openToRhythmMs = timing.mountToRhythmResolvedMs
    report.measurements.editorReady.rhythmReadySec = typeof openToRhythmMs === 'number' ? Math.round(openToRhythmMs) / 1000 : null
    if (!(typeof openToRhythmMs === 'number' && openToRhythmMs <= 2000)) fail(`编辑器打开→节拍就绪非秒级（R8 目标 <2s）：mountToRhythmResolvedMs=${openToRhythmMs}ms，timing=${JSON.stringify(timing)}`)
    if (typeof timing.clickToSetupMs === 'number' && timing.clickToSetupMs > 1000) {
      report.measurements.editorReady.note = `点击去编排→编排台挂载 ${timing.clickToSetupMs}ms（含 POST /api/videos 新建作品）；编排台挂载→节拍就绪 ${openToRhythmMs}ms（缓存解析 ${timing.rhythmResolveMs}ms）；建台 ${timing.buildMs}ms（seed ${timing.seed} · camShift ${timing.camShift}）`
      console.log('NOTE', report.measurements.editorReady.note)
    }
    // 纸墙专属：一字一片、片片必被撞的硬门槛（旧口径靠「拨片 36/36」文案，现在直接从关卡统计读）
    const beats = rhythmInfo.beats || 0
    report.measurements.editorReady.beats = beats
    if (!(beats > 0)) fail(`纸墙关卡没有吃到节拍（__dropTiming.beats=${beats}）：${JSON.stringify(rhythmInfo)}`)
    if (!(Number(timing.hits) > 0)) fail(`纸墙关卡没有任何碰撞事件（__dropTiming.hits=${timing.hits}）`)
    if (!(Number(timing.sections) >= 1)) fail(`纸墙关卡没有分段（__dropTiming.sections=${timing.sections}）`)
    // v3.58 单跑 buildMs 绝对值只作「卡死」守卫（90s）：headless 冷 GL/资源竞争可把 buildMs 抬到 20–44s 而 levelBuild 稳定 2.55s，
    // 退化判定走上面 ≥3 次中位 stage 子段（stageVerdict），不再用单跑绝对值门槛。
    if (typeof timing.buildMs === 'number' && timing.buildMs > 90000) fail(`纸墙建台卡死（>90s）：buildMs=${timing.buildMs}ms；${stageVerdict.line}`)
    if (args.expectBeats && Number(args.expectBeats) !== Number(beats)) fail(`节拍数与预期不一致：期望 ${args.expectBeats} 拍，实际 ${beats} 拍`)
    if (args.expectBeats) report.measurements.editorReady.expectBeats = Number(args.expectBeats)
  }

  // 3) 触发导出，等成片生成 + 上传完成（下载按钮出现）
  // R4-03/R5：轮询导出按钮文案，记录「渲染中 x%」→「上传成片 x%」（直传百分比）或「上传成片 i/n」（旧分片回退）阶段与耗时
  const tExport = Date.now()
  const expBtn = page.locator('.export-btn')
  await page.waitForFunction(() => { const b = document.querySelector('.export-btn'); return b && !b.disabled }, null, { timeout: 30000 })
  const phaseTexts = []
  const phaseFirst = {}
  let uploadShot = false
  const normPhase = (t) => t.replace(/\d+\s*%/g, 'x%').replace(/\d+\s*\/\s*\d+/g, 'i/n')
  const phaseProbe = setInterval(async () => {
    try {
      const t = (await page.locator('.export-btn').innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
      if (!t) return
      if (!phaseTexts.includes(t)) {
        phaseTexts.push(t)
        const key = normPhase(t)
        if (!(key in phaseFirst)) phaseFirst[key] = Math.round((Date.now() - tExport) / 100) / 10
      }
      if (/上传成片/.test(t) && !uploadShot) {
        uploadShot = true
        page.screenshot({ path: join(OUT, `${TAG}-${CASE}-export-uploading.png`) }).catch(() => {})
      }
    } catch { /* 忽略 */ }
  }, 150)
  await expBtn.click()
  await page.waitForSelector('.download-btn', { state: 'visible', timeout: 40 * 60 * 1000 })
  // v3.38：下载链接在上传**开始前**就挂上了（保证上传失败也能下载），拿到 `.download-btn` 就收工会把
  // 「正在上传」误判成没落库（实测直接读到 status=draft、上传阶段文案才走到 0%）。这里等到记录真的 exported 再清探针。
  {
    const deadline = Date.now() + 180000
    let last = null
    while (Date.now() < deadline) {
      const probe = await api('/api/videos')
      last = (probe.json?.videos || []).find((v) => v.id === videoId) || null
      if (last && last.status === 'exported' && last.resultUrl) break
      await sleep(1000)
    }
    if (!last || last.status !== 'exported') {
      fail(`上传成片未完成（等待 180s 后 status=${last?.status || 'none'}，成片可能仍在上传）`)
    }
  }
  clearInterval(phaseProbe)
  report.measurements.exportSec = Math.round((Date.now() - tExport) / 100) / 10
  // R6-01：直传重试文案「上传成片 44% · 网络波动重试 1/2」经 normPhase →「上传成片 x% · 网络波动重试 i/n」仍算直传阶段；回退文案「改用分片上传 1/n」算分片阶段
  const directPctKey = Object.keys(phaseFirst).find((k) => /^上传成片\s*x%/.test(k))
  const chunkKey = Object.keys(phaseFirst).find((k) => /^(上传成片|改用分片上传)\s*i\/n/.test(k))
  const uploadStart = directPctKey !== undefined ? phaseFirst[directPctKey] : (chunkKey !== undefined ? phaseFirst[chunkKey] : undefined)
  report.measurements.exportPhases = {
    firstSeenSec: phaseFirst,
    uploadStartSec: uploadStart ?? null,
    uploadSec: uploadStart !== undefined ? Math.round((report.measurements.exportSec - uploadStart) * 10) / 10 : null,
    renderSec: uploadStart ?? report.measurements.exportSec,
    uploadMode: directPctKey !== undefined ? 'direct-pct' : (chunkKey !== undefined ? 'chunked' : 'unknown'),
    texts: phaseTexts.filter((t) => !/%/.test(t) || /(^|\s)(0|25|50|75|100)%/.test(t) || /^上传成片/.test(t)).slice(0, 30),
  }
  if (uploadStart === undefined) fail('导出过程未出现「上传成片」阶段文案（R4-03/R5）')
  if (directPctKey === undefined) fail(`导出上传阶段未捕获直传百分比文案「上传成片 x%」（实际捕获：${JSON.stringify(phaseTexts.slice(0, 24))}）`)
  if (phaseTexts.some((t) => /改用分片上传/.test(t)) || chunkKey !== undefined) fail(`导出上传出现分片回退（应直传单文件成功）：${JSON.stringify(phaseTexts.filter((t) => /改用分片上传|上传成片\s*\d+\/\d+/.test(t)))}`)
  const upSec = report.measurements.exportPhases.uploadSec
  // 上传耗时受走查环境上行带宽限制（实测 0.65–1.13MB/s）：14MB 约 13.4–15.1s、34.4MB（180s 自适应码率成片）约 35–55s（同带宽封顶）。
  // 预算按 ≥0.5MB/s 给：max(45s, 成片字节/500KB/s)（等拿到 exportSize 后再断言，见下）；具体数值记录在 measurements 里做新旧对比
  step('export-phases', report.measurements.exportPhases)
  const dlHref = await page.locator('.download-btn').getAttribute('href')
  const audioByteFetchesTotal = songByteFetchLog.length - bytesMark
  report.measurements.editorReady.audioByteFetchesThroughExport = audioByteFetchesTotal
  if (opts.expectCachedRhythm && audioByteFetchesTotal !== 0) fail(`编辑器打开 + 导出离线混音全过程仍请求整段音频字节 ${audioByteFetchesTotal} 次（期望 0，含 R8-04 同会话交接缓存）：${JSON.stringify(songByteFetchLog.slice(bytesMark).slice(0, 6))}`)
  step('export-done', { exportSec: report.measurements.exportSec, hrefKind: String(dlHref || '').slice(0, 5), phases: report.measurements.exportPhases, audioByteFetchesThroughExport: audioByteFetchesTotal })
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
  // R6-04：>120s 长曲用自适应码率录制，成片必须 ≤45MiB（才能走直传单文件；目标 ≤42MiB）
  report.measurements.exportFile.sizeMB = Math.round((exportSize / 1048576) * 100) / 100
  if (exportProbe.duration > 120 && exportSize > 45 * 1024 * 1024) fail(`长曲（${Math.round(exportProbe.duration)}s）成片 ${(exportSize / 1048576).toFixed(1)}MiB > 45MiB 上限（会退回分片）`)
  // 导出直传上传耗时预算：带宽感知（≥0.5MB/s 下界；14MB→45s，34.4MB→69s），只防回退到分钟级/分片
  const upBudget = Math.max(45, Math.ceil(exportSize / 500_000))
  report.measurements.exportPhases.uploadBudgetSec = upBudget
  if (upSec === null || !(upSec <= upBudget)) fail(`导出直传上传耗时异常（>${upBudget}s 预算）：${upSec}s（成片 ${(exportSize / 1048576).toFixed(1)}MiB，上传阶段文案 ${JSON.stringify(phaseTexts.filter((t) => /上传成片/.test(t)).slice(0, 12))}）`)

  // 5) 接口记录核对（R5：直传单文件成片 → resultUrl 为 adep.top 公开直链、无 resultParts 分片清单）
  const list = await api('/api/videos')
  const rec = (list.json?.videos || []).find((v) => v.id === videoId)
  const parts = rec?.resultParts
  report.measurements.videoRecord = {
    status: rec?.status, resultUrl: rec?.resultUrl, coverUrl: rec?.coverUrl,
    partsCount: parts?.urls?.length || 0, partsMime: parts?.mime || '', firstUrl: parts?.urls?.[0] || '',
    uploadMode: rec?.resultParts ? 'chunked-parts' : 'direct-single',
  }
  step('api-video-record', report.measurements.videoRecord)
  if (!rec || rec.status !== 'exported') fail('接口记录未标记 exported')
  if (rec?.resultParts) fail(`直传成片不应再有 resultParts 分片清单：${JSON.stringify(parts)}`)
  if (!/^https:\/\/adep\.top\/api\/v1\/projects\/[^/]+\/files\/videos%2F/.test(rec?.resultUrl || '')) fail(`成片 resultUrl 不是 adep.top 公开直链：${rec?.resultUrl}`)
  if (!String(rec?.resultUrl || '').includes(encodeURIComponent(`videos/${videoId}.`))) fail(`成片直链路径与作品 id 不符：${rec?.resultUrl}`)

  // 6) 作品库：打开不预取 /api/audio → <video src=adep.top 直链> 秒开悬停播放 → fetch(直链) 下载校验
  const audioBeforeGallery = audioReqLog.length
  await gotoReady(page, BASE + '/#/gallery', { route: ROUTE.gallery })
  await sleep(800)
  const card = page.locator('.g-card', { hasText: expectedTitle }).first()
  await card.waitFor({ state: 'visible', timeout: 20000 })
  await sleep(1200)
  const prefetchOnOpen = audioReqLog.length - audioBeforeGallery
  const openState = await page.evaluate((el) => {
    const v = el.querySelector('video')
    return { srcAttr: v ? String(v.getAttribute('src') || '') : '', poster: v ? String(v.getAttribute('poster') || '') : '', cards: document.querySelectorAll('.g-card').length }
  }, await card.elementHandle())
  report.measurements.galleryLazy = { audioReqsOnOpen: prefetchOnOpen, openState }
  step('gallery-lazy-check', report.measurements.galleryLazy)
  if (prefetchOnOpen !== 0) fail(`作品库打开即预取 /api/audio ${prefetchOnOpen} 次（应为 0）`)
  if (!/^https:\/\/adep\.top\/api\/v1\/projects\/[^/]+\/files\/videos%2F/.test(openState.srcAttr)) fail(`作品库直传成片 <video src> 不是 adep.top 直链：${openState.srcAttr}`)
  const vidHandle = await card.locator('video').elementHandle({ timeout: 20000 })
  if (!vidHandle) throw new Error(`作品库卡片未渲染 <video>：${expectedTitle}`)
  // v3.221 flake 容错：先做稳健带宽采样（3 次 Range 取中位数），悬停首播预算按采样自适应——
  // run 53275186690 实测采样 27KB/s、首播 17.1s，旧口径固定 5s「秒级」硬门槛把慢网首帧判成代码红。
  const netSample = await sampleNetBandwidth(page, rec.resultUrl, exportSize)
  const netBps = netSample.failed ? NET_FLOOR_BPS : netSample.medianBps
  step('gallery-net-baseline', { medianBps: netSample.medianBps, probes: netSample.probes, effectiveBps: netSample.effectiveBps, fullTheoreticalSec: Math.round((exportSize / Math.max(netBps, 1)) * 10) / 10 })
  // 悬停即播：<video> 原生 Range 流式播放，不再拼 Blob；记录悬停→首帧/播放就绪耗时
  // 计时从 hover 动作落定后开始（Playwright 内部 actionability 的 rAF 稳定性检查受 runner 负载影响，不是播放耗时）；
  // 等待谓词用 50ms 间隔轮询而非默认 rAF —— 软件渲染 + 视频解码把帧率压低时 rAF 轮询会把判定拖到 10s+（2026-12-27 CI 实测 10.3s / 12-24 同路径 0.2s）
  // v3.221 预算口径：健康网（采样 ≥200KB/s）保持「秒级」5s 硬门槛不变；采样证明慢网时放宽到「整片理论下载时长 ×0.95」——
  // 直链流式起播必然早于整片下完，Blob 回退路径必须等整片下完才能播，仍会被拦（阈值不失去意义）。
  const hoverBudgetSec = netBps >= NET_HEALTHY_BPS ? 5 : Math.min(20, Math.max(5, Math.round((exportSize / Math.max(netBps, 1)) * 0.95)))
  await card.locator('.thumb').hover()
  const tG = Date.now()
  let hoverReadyMs = null
  try {
    await page.waitForFunction((el) => {
      if (!el) return false
      return el.readyState >= 2 && el.currentTime > 0 && !el.paused
    }, vidHandle, { timeout: 30000, polling: 50 })
    hoverReadyMs = Date.now() - tG
  } catch { fail('悬停 30s 内未进入播放（直链流式播放未就绪）') }
  await sleep(900)
  const vidState = await page.evaluate(async (v) => {
    v.muted = true
    try { await v.play() } catch { /* ignore */ }
    await new Promise((r) => setTimeout(r, 800))
    return { src: String(v.currentSrc || v.src || ''), srcKind: String(v.currentSrc || v.src || '').slice(0, 8), readyState: v.readyState, duration: Math.round(v.duration * 10) / 10, paused: v.paused, currentTime: v.currentTime, w: v.videoWidth, h: v.videoHeight }
  }, vidHandle)
  const hoverReadySec = hoverReadyMs === null ? null : Math.round(hoverReadyMs / 100) / 10
  report.measurements.galleryPlay = { hoverReadySec, hoverBudgetSec, ...vidState, audioReqsAfterHover: audioReqLog.length - audioBeforeGallery }
  step('gallery-play', report.measurements.galleryPlay)
  await page.screenshot({ path: join(OUT, `${TAG}-${CASE}-gallery-playing.png`) })
  if (!(vidState.currentTime > 0) || vidState.paused) fail(`作品库预览未真正播放：${JSON.stringify(vidState)}`)
  if (!(vidState.duration > 20)) fail(`作品库预览时长异常：${vidState.duration}`)
  if (!String(vidState.src || '').startsWith('https://adep.top/')) fail(`作品库预览未走 adep.top 单文件直链流式播放：${vidState.src}`)
  if (hoverReadySec === null || !(hoverReadySec <= hoverBudgetSec)) fail(`作品库悬停首播就绪耗时超出预算：${hoverReadySec}s > ${hoverBudgetSec}s（中位采样 ${netSample.medianBps ?? 'failed→' + NET_FLOOR_BPS}B/s，整片理论 ${Math.round((exportSize / Math.max(netBps, 1)) * 10) / 10}s；慢网按理论时长口径，直链流式应早于整片下完）`)
  if (report.measurements.galleryPlay.audioReqsAfterHover !== 0) fail(`直链成片播放不应走 /api/audio 代理：${report.measurements.galleryPlay.audioReqsAfterHover} 次`)

  // R5：单文件直链下载走 fetch(直链) → Blob（作品库按钮，带进度）；预算按稳健采样自适应（v3.221 flake 容错）：
  // 有效速率 = 中位持续采样×0.6（下限 20KB/s；采样全败回退 100KB/s 保守默认），预算 = max(30s, 整片/有效速率)；
  // 健康网口径：采样 400KB/s → 14MB 预算约 60s；慢网不再被 110KB/s 地板压成假红（run 53275186690：预算 10s vs 实测 20.3s）。
  const dlBtn = card.locator('.actions button:has-text("下载")')
  const dlCount = await dlBtn.count()
  if (!dlCount) {
    fail('作品库未出现下载按钮（button）')
  } else {
    const seenLabels = []
    const labelProbe = setInterval(async () => {
      try { const t = (await dlBtn.innerText()).replace(/\s+/g, ' ').trim(); if (t && !seenLabels.includes(t)) seenLabels.push(t) } catch { /* 忽略 */ }
    }, 80)
    const downloadOnce = async () => {
      const tD = Date.now()
      const got = await clickAndDownload(dlBtn, () => dlBtn.click(), 600000)
      const dlSec = Math.round((Date.now() - tD) / 100) / 10
      const galFile = join(OUT, `${TAG}-${CASE}-gallery-downloaded.webm`)
      copyFileSync(got.path, galFile)
      return { dlSec, galFile, suggested: got.suggested }
    }
    let dl = await downloadOnce()
    clearInterval(labelProbe)
    const rawDlSec = Math.round((exportSize / Math.max(netBps, 1)) * 10) / 10
    let dlBps = netSample.failed ? NET_FLOOR_BPS : Math.max(NET_MIN_BPS, Math.round(netSample.medianBps * NET_DISCOUNT))
    let dlBudget = Math.max(30, Math.round((exportSize / dlBps) * 10) / 10)
    if (dl.dlSec > dlBudget) {
      // 必要重试：首次下载超预算可能是 congestion 恰好落在下载窗口——重采样带宽 + 重下一次；
      // 重试严格更快且不超自己的预算才放行（应用路径真慢时重试同样慢，仍会红），两次都红照旧判失败。
      const reSample = await sampleNetBandwidth(page, rec.resultUrl, exportSize)
      const reBps = reSample.failed ? NET_FLOOR_BPS : Math.max(NET_MIN_BPS, Math.round(reSample.medianBps * NET_DISCOUNT))
      const reBudget = Math.max(30, Math.round((exportSize / reBps) * 10) / 10)
      const re = await downloadOnce()
      const retryOk = re.dlSec <= reBudget && re.dlSec < dl.dlSec
      report.measurements.galleryDownloadRetry = { firstSec: dl.dlSec, firstBudgetSec: dlBudget, reSec: re.dlSec, reBudgetSec: reBudget, reMedianBps: reSample.medianBps, retryOk }
      step('gallery-download-retry', report.measurements.galleryDownloadRetry)
      if (retryOk) { dl = re; dlBps = reBps; dlBudget = reBudget }
    }
    const galSize = statSync(dl.galFile).size
    const galProbe = ffprobe(dl.galFile)
    report.measurements.galleryDownload = { sec: dl.dlSec, size: galSize, suggested: dl.suggested, probe: galProbe, sizeMatchesExport: galSize === exportSize, labels: seenLabels, netBaselineSec: rawDlSec, overheadSec: Math.round((dl.dlSec - rawDlSec) * 10) / 10, budgetSec: dlBudget, budgetBps: dlBps, medianBps: netSample.medianBps, probes: netSample.probes }
    step('gallery-download', report.measurements.galleryDownload)
    if (galSize !== exportSize) fail(`作品库下载大小与导出不一致：${galSize} vs ${exportSize}`)
    if (galProbe.error) fail(`作品库下载 ffprobe 失败：${JSON.stringify(galProbe)}`)
    if (!(dl.dlSec <= dlBudget)) fail(`作品库直链下载耗时 ${dl.dlSec}s 超出带宽感知预算 ${dlBudget}s（中位采样 ${netSample.medianBps ?? 'failed→' + NET_FLOOR_BPS}B/s ×${NET_DISCOUNT} → ${dlBps}B/s；整片理论 ${rawDlSec}s；应用路径应有界）`)
    if (audioReqLog.length !== 0) fail(`直传直取链路不应请求 /api/audio 代理：${audioReqLog.length} 次`)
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
    await gotoReady(page, BASE + '/#/composer?mode=upload', { route: ROUTE.composer })
    await sleep(700)
    const BIG_TITLE = args.title || '大文件直传实测 60s'
    await page.setInputFiles('input[type=file]', file)
    await sleep(1500)
    await page.fill('#up-title', BIG_TITLE)
    await page.fill('#up-lyrics', '月光落在旧窗台\n风把思念轻轻吹来\n夜色慢慢白\n雨滴敲醒沉睡的街\n月光还是那么温柔')
    await sleep(400)
    await page.screenshot({ path: join(OUT, `${TAG}-big-form.png`) })
    const uploadSeen = []
    const uploadBtnSeen = []
    const statusProbe = setInterval(async () => {
      try { const t = await page.locator('.status-line').innerText(); if (t && !uploadSeen.includes(t)) uploadSeen.push(t) } catch { /* ignore */ }
      try { const b = (await page.locator('.form-actions .btn.primary').innerText()).replace(/\s+/g, ' ').trim(); if (b && !uploadBtnSeen.includes(b)) uploadBtnSeen.push(b) } catch { /* ignore */ }
    }, 150)
    await page.locator('button:has-text("上传并继续")').click()
    await page.waitForSelector('.song-card', { state: 'visible', timeout: 180000 })
    clearInterval(statusProbe)
    report.measurements.uploadSec = Math.round((Date.now() - tUp) / 100) / 10
    report.measurements.uploadStatuses = uploadSeen.slice(-12)
    report.measurements.uploadBtnTexts = uploadBtnSeen.slice(-12)
    step('upload-done', { uploadSec: report.measurements.uploadSec, statuses: report.measurements.uploadStatuses, btn: report.measurements.uploadBtnTexts })
    await page.screenshot({ path: join(OUT, `${TAG}-big-uploaded.png`) })
    if (!uploadBtnSeen.some((t) => /上传中\s*\d+%/.test(t)) && !uploadSeen.some((t) => /上传中\s*\d+%/.test(t))) {
      fail(`歌曲直传未显示「上传中 x%」进度文案（按钮：${JSON.stringify(uploadBtnSeen)} 状态：${JSON.stringify(uploadSeen)}）`)
    }
    // 直传单 PUT 的耗时由走查环境上行带宽决定（同一网络实测 10.58MB：16.3s ≈ 0.65MB/s；第 4 轮 4 片分片基线 14.6s）：门槛只防回退到分钟级，具体数值记录在 measurements 做对比
    const songUpBudget = Math.max(45, Math.ceil(statSync(file).size / 500_000))
    report.measurements.uploadBudgetSec = songUpBudget
    if (!(report.measurements.uploadSec <= songUpBudget)) fail(`歌曲直传上传耗时异常（>${songUpBudget}s 预算）：${report.measurements.uploadSec}s`)

    // R5：直传单文件记录核对（无 audioParts 分片清单；audioUrl 为 adep.top 公开直链）
    const sl = await api('/api/songs')
    const song = (sl.json?.songs || []).find((s) => s.title === BIG_TITLE)
    report.measurements.songRecord = {
      id: song?.id, status: song?.status, audioUrl: song?.audioUrl,
      partsCount: song?.audioParts?.urls?.length || 0, partsMime: song?.audioParts?.mime || '', firstUrl: song?.audioParts?.urls?.[0] || '',
      uploadMode: song?.audioParts ? 'chunked-parts' : 'direct-single',
      hasRhythm: !!(song?.rhythm?.beats?.length), rhythmVersion: song?.rhythm?.version ?? null, rhythmBeats: song?.rhythm?.beats?.length || 0,
      rhythmBytes: song?.rhythm ? JSON.stringify(song.rhythm).length : 0,
    }
    step('api-song-record', report.measurements.songRecord)
    if (!song) throw new Error('列表里找不到刚上传的歌曲')
    // R8：上传前本地预分析节拍已随歌曲入库（登录前零下载缓存）
    if (!(song?.rhythm?.beats?.length > 0)) fail(`歌曲记录未入库节拍缓存（song.rhythm=${JSON.stringify(song?.rhythm)?.slice(0, 120)}）：本地预分析未生效`)
    if (song?.rhythm && args.expectBeats && song.rhythm.beats.length !== Number(args.expectBeats)) fail(`入库节拍数与预期不一致：期望 ${args.expectBeats}，实际 ${song.rhythm.beats.length}`)
    if (song.audioParts) fail(`直传歌曲不应再有 audioParts 分片清单（${song.audioParts?.urls?.length} 片）`)
    if (!/^https:\/\/adep\.top\/api\/v1\/projects\/[^/]+\/files\/songs%2Fup_[a-f0-9]{24}\.\w+$/.test(song.audioUrl || '')) fail(`歌曲 audioUrl 不是 adep.top 直传公开直链：${song.audioUrl}`)

    // 试听：单文件直链直接作为 <audio src>（不再拼 Blob）；记录播放器就绪耗时（应为秒级）
    const tPlay = Date.now()
    await page.waitForFunction(() => {
      const a = document.querySelector('.song-card audio')
      return a && /^https:\/\/adep\.top\//.test(String(a.currentSrc || a.src || ''))
    }, null, { timeout: 30000 })
    const audioReadySec = Math.round((Date.now() - tPlay) / 100) / 10
    await sleep(600)
    await page.locator('.song-card .ap-btn').click()
    // R6：长曲（180s m4a）在弱网下 play() 后需等待缓冲起播：轮询 currentTime 最多 12s，记录采样轨迹便于诊断
    const readListen = () => page.evaluate(() => {
      const a = document.querySelector('.song-card audio')
      const state = document.querySelector('.song-card .ap-state')?.textContent.trim() || ''
      const time = document.querySelector('.song-card .ap-time')?.textContent.trim() || ''
      return { src: String(a.currentSrc || a.src || ''), srcKind: String(a.currentSrc || a.src || '').slice(0, 8), readyState: a.readyState, duration: Math.round(a.duration * 10) / 10, paused: a.paused, currentTime: Math.round(a.currentTime * 100) / 100, state, time }
    })
    const listenSamples = []
    let listen = await readListen()
    const tListen0 = Date.now()
    while (!(listen.currentTime > 0.05) && !listen.paused && Date.now() - tListen0 < 12000) {
      await sleep(500)
      listen = await readListen()
      listenSamples.push({ atMs: Date.now() - tListen0, currentTime: listen.currentTime, readyState: listen.readyState, paused: listen.paused })
    }
    report.measurements.songListen = { readySec: audioReadySec, samples: listenSamples.length, ...listen }
    step('song-listen', report.measurements.songListen)
    if (!(listen.currentTime > 0) || listen.paused) fail(`歌曲试听未播放：${JSON.stringify(listen)}`)
    if (!(listen.duration > 30)) fail(`歌曲试听时长异常：${listen.duration}`)
    if (!String(listen.src || '').startsWith('https://adep.top/')) fail(`歌曲试听未走单文件直链：${listen.src}`)
    if (!(audioReadySec <= 5)) fail(`歌曲试听就绪耗时非秒级：${audioReadySec}s`)
    await page.screenshot({ path: join(OUT, `${TAG}-big-song-card.png`) })

    // 进入编排台：R8 应命中入库节拍缓存（零整段音频下载、秒出「节拍已对齐 · N 拍」）→ 导出（R8-04 同会话交接零下载）
    await runExport(false, BIG_TITLE, { expectCachedRhythm: true })
    if (audioReqLog.length !== 0) fail(`直传歌曲试听/节拍/导出链路不应回退 /api/audio 代理：${audioReqLog.length} 次`)
  } else {
    throw new Error(`未知 --case=${CASE}`)
  }
} catch (e) {
  fail('fatal: ' + (e.stack || e.message))
}

report.visitorId = await page.evaluate(() => localStorage.getItem('music-reel-visitor-id')).catch(() => '')
report.finishedAt = new Date().toISOString()
report.ok = report.errors.length === 0
await browser.close()
if (args.cleanup && report.visitorId) {
  // 巡检/清理：删掉本次走查访客名下的作品/歌曲（R6-02 同步清理对象与 uploads 行）
  const c = await cleanupVisitor(BASE, report.visitorId)
  report.cleanup = { visitorId: c.visitorId, videosDeleted: c.videos, songsDeleted: c.songs, failed: c.failed }
  for (const f of c.failed) report.errors.push('[cleanup] ' + f)
  report.ok = report.errors.length === 0
  console.log('CLEANUP', JSON.stringify(report.cleanup))
}
writeFileSync(join(OUT, `${TAG}-e2e-${CASE}-report.json`), JSON.stringify(report, null, 2))
console.log(JSON.stringify({ ok: report.ok, errors: report.errors, measurements: report.measurements, ...(report.cleanup ? { cleanup: report.cleanup } : {}) }, null, 2))
process.exit(report.ok ? 0 : 1)