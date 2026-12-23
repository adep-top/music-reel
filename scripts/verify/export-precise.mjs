// 精确帧导出（WebCodecs + Mediabunny）端到端验证：需先 bun run dev。
// 断言：①实际走 webcodecs 通道；②成片帧数 = 时长 × fps（不丢帧/不重复帧）；③音轨存在；④MP4 的 moov 在 mdat 之前（可秒开 seek）。
// 用法：bun run verify:export:precise            # WebM（VP9 + Opus）
//      FORMAT=mp4 bun run verify:export:precise  # MP4（H.264 + AAC）
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { ensureDemoVideo, currentVisitorId } from './fixture-video.mjs'
import { gotoReady, ROUTE } from '../review/nav.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const outDir = join(ROOT, 'output')
mkdirSync(outDir, { recursive: true })
const FORMAT = (process.env.FORMAT || 'webm').toLowerCase()
const FPS = 30
const DURATION_S = 30

await assertDevServer()
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } })
const errors = []
const logs = []
page.on('console', (m) => {
  logs.push(`[${m.type()}] ${m.text()}`)
  if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`)
})
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`))

await gotoReady(page, `${DEV_URL}/#/`, { route: ROUTE.home })
const VIDEO_ID = process.env.VIDEO_ID || await ensureDemoVideo(page)
await gotoReady(page, `${DEV_URL}/#/editor-legacy/${VIDEO_ID}`, { route: ROUTE.legacy })
await page.waitForSelector('canvas', { timeout: 15000 })

// 等节拍表写入（与 export-webm.mjs 同口径）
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
if (!rhythmInfo) {
  console.error('✗ 节拍表未写入，页面可能报错：', errors.slice(0, 8))
  await browser.close()
  process.exit(1)
}
await page.waitForTimeout(800)

// 选格式
await page.selectOption('select.fmt-select', FORMAT)

// LEGACY=1：强制回退通道（验证 WebCodecs 不可用时的老链路仍然出片）
const LEGACY = process.env.LEGACY === '1'
if (LEGACY) await page.evaluate(() => { window.__FORCE_RECORDER__ = true })

const t0 = Date.now()
await page.click('button:has-text("导出视频")')
await page.waitForSelector(`a[download="reel.${FORMAT}"]`, { state: 'visible', timeout: 240000 })
const seconds = +((Date.now() - t0) / 1000).toFixed(1)
// 导出通道由 exporter 的 console.info 自报（「精确帧导出完成」/「回退实时录制」）
const pipelineLog = logs.filter((l) => l.includes('[export]')).join(' | ')

const got = await page.evaluate(async (fmt) => {
  const a = document.querySelector(`a[download="reel.${fmt}"]`)
  const blob = await (await fetch(a.href)).blob()
  const buf = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  const CH = 0x8000
  for (let i = 0; i < buf.length; i += CH) s += String.fromCharCode.apply(null, buf.subarray(i, i + CH))
  return { type: blob.type, size: blob.size, b64: btoa(s) }
}, FORMAT)

const file = join(outDir, `marbleFrost-precise.${FORMAT}`)
writeFileSync(file, Buffer.from(got.b64, 'base64'))

// ffprobe 校验
let probe = {}
try {
  const raw = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries',
    'format=duration,size,bit_rate:stream=index,codec_name,codec_type,width,height,nb_read_frames,avg_frame_rate',
    '-of', 'json', file], { encoding: 'utf8' })
  probe = JSON.parse(raw)
} catch (err) {
  console.error('✗ ffprobe 失败（需要 ffmpeg）：', err.message)
  await browser.close()
  process.exit(1)
}
const v = (probe.streams || []).find((s) => s.codec_type === 'video') || {}
const a = (probe.streams || []).find((s) => s.codec_type === 'audio') || {}
const frames = Number(v.nb_read_frames) || 0
const expected = Math.round(DURATION_S * FPS)
let fastStart = 'n/a'
if (FORMAT === 'mp4') {
  const bytes = readFileSync(file)
  const moov = bytes.indexOf(Buffer.from('moov'))
  const mdat = bytes.indexOf(Buffer.from('mdat'))
  fastStart = moov >= 0 && mdat >= 0 && moov < mdat ? 'yes' : 'no'
}

const checks = [
  [LEGACY ? '走回退通道（强制）' : '走精确帧通道',
    LEGACY ? (/实时录制通道/.test(pipelineLog) ? 'yes' : 'no') : (/精确帧导出完成/.test(pipelineLog) ? 'yes' : 'no'),
    LEGACY ? /实时录制通道/.test(pipelineLog) : /精确帧导出完成/.test(pipelineLog)],
  ['视频编码', `${v.codec_name}`, v.codec_name === (FORMAT === 'mp4' ? 'h264' : 'vp9')],
  ['音频编码', `${a.codec_name}`, a.codec_name === (FORMAT === 'mp4' ? 'aac' : 'opus')],
  ['帧数', `${frames}/${expected}`, LEGACY ? frames > 0 : frames === expected],
  ['时长', `${Number(probe.format?.duration || 0).toFixed(2)}s`, Math.abs(Number(probe.format?.duration) - DURATION_S) < 0.5],
  ['fastStart（moov 在 mdat 前）', fastStart, FORMAT === 'mp4' && !LEGACY ? fastStart === 'yes' : true],
  ['导出耗时 ≤ 曲长', `${seconds}s ≤ ${DURATION_S}s`, LEGACY ? seconds <= DURATION_S * 1.5 : seconds <= DURATION_S],
]
let ok = true
for (const [name, val, pass] of checks) {
  const good = pass === true
  if (!good) ok = false
  console.log(`${good ? '✓' : '✗'} ${name}: ${val}`)
}
console.log(`成片 ${(got.size / 1048576).toFixed(2)}MiB · ${got.type} · 页内错误 ${errors.length}`)
if (errors.length) console.log('errors:', errors.slice(0, 6))
await browser.close()
if (!ok) process.exit(1)
