// 同页连续导出回归（按需跑 / verify:all 浏览器段合并入口）：
// 修复「导出结束后残留 rAF 循环把共享画布重绘成终帧、导致同页第二次导出成片随机穿插终帧」。
// P0-2（审计去重）：总门禁只建一份 demo、只开一次页面——
//   首轮 = export-webm 场景（未手动选择时默认 WebM 断言 + 按钮可用 + 可见下载名 + UI 截图 +
//   marbleFrost-sample.webm + 计时 ≤1.5×曲长）；第二轮同页播放后切 MP4（缺能力按已有策略回退），
//   检查链接变化、按钮复位、时间戳不倒退、无终帧插入。
// 单跑 CLI 仍保留：verify:export（export-webm.mjs，只跑首轮快验）与 verify:export2（本脚本，全流程）。
// 用法：先 bun run dev，再 bun run verify:export2
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { ensureDemoVideo, currentVisitorId } from './fixture-video.mjs'
import { gotoReady, ROUTE } from '../review/nav.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const outDir = join(ROOT, 'output')
mkdirSync(outDir, { recursive: true })
const framesDir = join(outDir, 'verify-frames')
mkdirSync(framesDir, { recursive: true })
const DURATION_S = 30
const FPS = 30
const W = 54, H = 96, FS = W * H * 3

await assertDevServer()
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } })
const errors = []
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`) })
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`))
await gotoReady(page, `${DEV_URL}/#/`, { route: ROUTE.home })
const VIDEO_ID = process.env.VIDEO_ID || await ensureDemoVideo(page)
await gotoReady(page, `${DEV_URL}/#/editor-legacy/${VIDEO_ID}`, { route: ROUTE.legacy })
await page.waitForSelector('canvas', { timeout: 15000 })
// 等编辑器自动分析节奏并保存（config.rhythm 写回，带 sourceUrl）
let rhythmInfo = null
for (let k = 0; k < 80; k++) {
  await page.waitForTimeout(250)
  const visitorId = await currentVisitorId(page)
  rhythmInfo = await page.evaluate(async ({ id, visitorId }) => {
    const r = await fetch('/api/videos?id=' + encodeURIComponent(id), { headers: { 'x-visitor-id': visitorId } }).then((x) => x.json())
    const v = r.video || r
    const c = v?.config || {}
    return c.rhythm?.beats?.length ? { beats: c.rhythm.beats.length, sourceUrl: !!c.rhythm.sourceUrl } : null
  }, { id: VIDEO_ID, visitorId })
  if (rhythmInfo?.sourceUrl) break
}
console.log('rhythm persisted:', JSON.stringify(rhythmInfo))
if (!rhythmInfo) {
  console.error('✗ 节拍表未写入，可能页面报错：', errors.slice(0, 8))
  await browser.close()
  process.exit(1)
}
await page.waitForTimeout(1200)
await page.screenshot({ path: join(framesDir, 'frost-editor-ui.png') })

// ── 首轮：未手动选择格式，断言默认 WebM（默认格式错必须触发失败）──────────────────
const defaultFmt = await page.evaluate(() => document.querySelector('select.fmt-select')?.value || '')
if (defaultFmt !== 'webm') {
  console.error(`✗ 首轮默认格式断言失败：未手动选择时 select.fmt-select = ${JSON.stringify(defaultFmt)}，预期 webm`)
  await browser.close()
  process.exit(1)
}
const btnUsable = await page.evaluate(() => {
  const b = document.querySelector('button.export-btn')
  return !!b && !b.disabled
})
if (!btnUsable) {
  console.error('✗ 首轮按钮可用性断言失败：button.export-btn 缺失或禁用')
  await browser.close()
  process.exit(1)
}
console.log('首轮默认格式断言：webm（未手动选择），导出按钮可用')

async function runExport(fmt, tag, prevHref, select = true) {
  if (select) await page.selectOption('select.fmt-select', fmt)
  // 记录点击前已存在的下载链接（上一轮的 blob URL）：上传阶段 download 名会先变、href 还是旧的，
  // 必须把「href 相对上一轮发生变化」作为完成判据，否则会把上一轮的成片当成这一轮的产物。
  const t0 = Date.now()
  await page.click('button.export-btn')
  await page.waitForFunction(() => document.querySelector('button.export-btn')?.disabled === true, null, { timeout: 30000 })
  await page.waitForFunction(({ fmt, prevHref }) => {
    const a = document.querySelector('a.download-btn')
    const btn = document.querySelector('button.export-btn')
    return !!a && a.download === `reel.${fmt}` && !!a.href && a.href !== prevHref && !!btn && !btn.disabled
  }, { fmt, prevHref }, { timeout: 240000 })
  const seconds = +((Date.now() - t0) / 1000).toFixed(1)
  const b64 = await page.evaluate(async (fmt) => {
    const a = document.querySelector('a.download-btn')
    const blob = await (await fetch(a.href)).blob()
    const buf = new Uint8Array(await blob.arrayBuffer())
    let s = ''
    const CH = 0x8000
    for (let i = 0; i < buf.length; i += CH) s += String.fromCharCode.apply(null, buf.subarray(i, i + CH))
    return { type: blob.type, size: blob.size, b64: btoa(s) }
  }, fmt)
  const href = await page.evaluate(() => document.querySelector('a.download-btn')?.href || '')
  // 产物清单（P0-2 迁移契约）：首轮 marbleFrost-sample.webm、第二轮 marbleFrost-export-2.<fmt>
  const file = tag === 'sample' ? join(outDir, 'marbleFrost-sample.webm') : join(outDir, `marbleFrost-export-2.${fmt}`)
  writeFileSync(file, Buffer.from(b64.b64, 'base64'))
  console.log(`${tag} (${fmt}) ${b64.type} ${(b64.size / 1048576).toFixed(1)}MB in ${seconds}s`)
  return { file, fmt, seconds, href }
}

const results = []
// 首轮：不手动 select（默认已是 webm，断言过），只点击导出；prevHref 传 '' 要求本轮链接非空
results.push(await runExport('webm', 'sample', '', false))
// 两次导出之间不刷新页面，留给预览循环自动播放一小会（真实用户操作节奏）
await page.waitForTimeout(1500)

// ── 第二轮：同页切 MP4（缺能力按已有策略回退）────────────────────────────────────
const formats = await page.evaluate(() => [...document.querySelectorAll('select.fmt-select option')].filter((o) => !o.disabled).map((o) => o.value))
const secondFmt = formats.includes('mp4') ? 'mp4' : 'webm'
results.push(await runExport(secondFmt, 'export-2', results[0].href || ''))
await browser.close()

// ── 抽帧分析：终帧副本 / 时间戳回退；ffmpeg 缺失显式记未验证，工具在但失败按失败处理 ──
const ffmpegOk = spawnSync('ffmpeg', ['-version']).status === 0
function analyze(file) {
  const ptsRaw = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', file], { encoding: 'utf8', maxBuffer: 1024 * 1024 * 64 })
  if (ptsRaw.status !== 0) throw new Error(`ffprobe 失败：${String(ptsRaw.stderr).slice(0, 200)}`)
  const pts = ptsRaw.stdout.trim().split('\n').map(Number).filter((x) => !Number.isNaN(x))
  let backwards = 0
  let dups = 0
  for (let i = 1; i < pts.length; i++) {
    if (pts[i] < pts[i - 1] - 1e-6) backwards++
    else if (Math.abs(pts[i] - pts[i - 1]) < 1e-6) dups++
  }
  const rawFile = file + '.small.rgb'
  const ff = spawnSync('ffmpeg', ['-v', 'quiet', '-y', '-i', file, '-vf', `scale=${W}:${H}`, '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', rawFile], { maxBuffer: 1024 * 1024 * 64 })
  if (ff.status !== 0) throw new Error('ffmpeg 抽帧失败')
  const buf = readFileSync(rawFile)
  const n = Math.floor(buf.length / FS)
  const luma = (i) => {
    const o = i * FS
    const a = new Float64Array(W * H)
    for (let p = 0; p < W * H; p++) a[p] = buf[o + p * 3] * 0.299 + buf[o + p * 3 + 1] * 0.587 + buf[o + p * 3 + 2] * 0.114
    return a
  }
  const dist = (a, b) => { let s = 0; for (let k = 0; k < a.length; k++) s += Math.abs(a[k] - b[k]); return s / a.length }
  const last = luma(n - 1)
  // 终帧副本：与片尾 1.5s 内的帧外观几乎一致（L1≤1.5/255），却出现在片尾 1.5s 之前
  const guard = Math.max(0, n - Math.ceil(FPS * 1.5))
  const injected = []
  for (let i = 0; i < guard; i++) {
    if (dist(luma(i), last) <= 1.5) injected.push(i)
  }
  return { frames: n, ptsCount: pts.length, backwards, dups, injected }
}

let ok = true
for (let k = 0; k < results.length; k++) {
  const r = results[k]
  const limit = 1.5 * DURATION_S
  const timingOk = r.seconds <= limit || k > 0 // 第 2 次断言导出本身不超时即可（门槛按单次计）
  let stats = null
  let analysisNote = null
  try {
    stats = analyze(r.file)
  } catch (err) {
    analysisNote = err.message
  }
  if (analysisNote) {
    if (ffmpegOk) {
      console.error(`  ✗ ${r.file} 抽帧分析失败（终帧穿插/时间戳未验证）：${analysisNote}`)
      ok = false
    } else {
      console.log(`  （本机无 ffmpeg：${r.file} 终帧穿插/时间戳检查未验证，显式跳过）`)
    }
  }
  console.log(`[${k === 0 ? '第 1 次（默认 WebM）' : '第 2 次'}] ${r.fmt} ${r.seconds}s（门槛 ≤${limit}s）：`, stats ? `frames=${stats.frames} pts=${stats.ptsCount} backwards=${stats.backwards} dups=${stats.dups} injected=${stats.injected.length}${stats.injected.length ? ' @' + stats.injected.slice(0, 12).join(',') : ''}` : '无 ffmpeg 统计')
  if (stats) {
    if (stats.injected.length) { console.error(`  ✗ 检测到 ${stats.injected.length} 帧终帧副本穿插在片中`); ok = false }
    if (stats.backwards) { console.error(`  ✗ 帧时间戳回退 ${stats.backwards} 次`); ok = false }
  }
  if (!timingOk) { console.error('  ✗ 导出耗时超过门槛'); ok = false }
}
console.log('errors:', errors.length ? errors.slice(0, 6) : 'none')
if (!ok) process.exit(1)
console.log('✓ verify:export2 通过：旧编排台首轮默认 WebM + 同页连续导出无终帧穿插')
