// P2-62 移动端 / iOS 导出能力矩阵探测（先量后改，可复跑）。
//
// 用法：
//   1) Playwright 浏览器内核（桌面 Chromium / WebKit 模拟）：
//      bun scripts/research/capability-probe.mjs browser --channel=chromium --label=desktop-chrome
//      bun scripts/research/capability-probe.mjs browser --channel=webkit --label=webkit-playwright
//   2) 本机真 Safari：起同源 HTTP 探针页，Safari 打开后把 JSON POST 回 /report：
//      bun scripts/research/capability-probe.mjs safari --label=desktop-safari
//   3) Android Chrome / iPhone 真机：当前环境无设备 / 接入方式，脚本不产出假数据，
//      矩阵文档对应格记「未验证 / 未真机验证」。
//
// 探测项（与 web/src/render/exporter.js 的 EXPORT_FORMATS / preciseExport.js 的 hasWebCodecs 对齐）：
//   - MediaRecorder.isTypeSupported 各候选 mime（vp9 / vp8 / avc1 / avc1,aac / 工程内全候选）
//   - WebGL2（getContext('webgl2')）、WebCodecs（VideoEncoder/AudioEncoder/VideoFrame）
//   - OffscreenCanvas、MediaSource 存在性 + isTypeSupported('video/mp4;codecs=avc1')
//   - UA 原文、platform、deviceMemory / hardwareConcurrency、触屏点数、视口
//
// 原始 JSON 落 EVIDENCE_DIR（默认 ~/Doubao/chats/38461369028996354/evidence-p262/，不入库）。
// 纪律：WebKit 模拟结论不得写成真机结论；桌面 Safari 与 WebKit 结论不同分别写清。

import { chromium, webkit } from 'playwright-core'
import http from 'node:http'
import { execFile } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { findChrome } from '../verify/browser.mjs'

const EVIDENCE_DIR = process.env.EVIDENCE_DIR
  || join(homedir(), 'Doubao/chats/38461369028996354/evidence-p262')
const PORT = Number(process.env.PROBE_PORT || 8731)
const REPORT_TIMEOUT_MS = Number(process.env.PROBE_TIMEOUT_MS || 60_000)

// 浏览器内执行的探测表达式（返回纯数据；任何异常都包成 { __error }，不抛到页面外）。
const PROBE_SOURCE = `
(function () {
  const safe = (fn) => { try { return fn() } catch (e) { return { __error: String(e) } } }
  const mrExists = typeof MediaRecorder !== 'undefined'
  const mr = mrExists && typeof MediaRecorder.isTypeSupported === 'function'
    ? MediaRecorder.isTypeSupported.bind(MediaRecorder) : null
  const mimes = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/mp4;codecs=avc1',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1.42001E,mp4a.40.2',
    'video/mp4',
    'video/webm'
  ]
  const mrSupport = {}
  for (const m of mimes) mrSupport[m] = safe(() => (mr ? mr(m) : null))
  let webgl2 = null
  const webglProbe = safe(() => {
    const c = document.createElement('canvas')
    webgl2 = !!c.getContext('webgl2')
    return webgl2
  })
  const msExists = typeof MediaSource !== 'undefined'
  const mseMp4 = msExists && typeof MediaSource.isTypeSupported === 'function'
    ? safe(() => MediaSource.isTypeSupported('video/mp4;codecs=avc1')) : null
  return {
    ua: navigator.userAgent,
    platform: navigator.platform,
    deviceMemory: navigator.deviceMemory != null ? navigator.deviceMemory : null,
    hardwareConcurrency: navigator.hardwareConcurrency != null ? navigator.hardwareConcurrency : null,
    maxTouchPoints: navigator.maxTouchPoints != null ? navigator.maxTouchPoints : 0,
    viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
    mediaRecorderExists: mrExists,
    mrSupport,
    webgl2,
    webglProbe,
    webcodecs: {
      VideoEncoder: typeof window.VideoEncoder,
      AudioEncoder: typeof window.AudioEncoder,
      VideoFrame: typeof window.VideoFrame
    },
    offscreenCanvas: typeof OffscreenCanvas !== 'undefined',
    mediaSourceExists: msExists,
    mseMp4Avc1: mseMp4,
    captureStream: typeof HTMLCanvasElement !== 'undefined'
      && typeof HTMLCanvasElement.prototype.captureStream === 'function',
    audioContext: typeof window.AudioContext === 'function' || typeof window.webkitAudioContext === 'function',
    offlineAudioContext: typeof window.OfflineAudioContext === 'function' || typeof window.webkitOfflineAudioContext === 'function'
  }
})()
`

function parseCli() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      channel: { type: 'string', default: 'chromium' },
      label: { type: 'string', default: 'probe' },
      grade: { type: 'string', default: '' },
    },
  })
  return { mode: positionals[0], values }
}

function saveRecord(label, grade, probe) {
  mkdirSync(EVIDENCE_DIR, { recursive: true })
  const record = {
    label,
    grade, // 实测 | 模拟 | 未验证
    collectedAt: new Date().toISOString(),
    probe,
  }
  const file = join(EVIDENCE_DIR, `${label}.json`)
  writeFileSync(file, JSON.stringify(record, null, 2))
  console.log(`✓ 探测记录已写 ${file}`)
  return record
}

const PROBE_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>capability probe</title></head>
<body><p>正在探测浏览器能力…</p><script>
(async function () {
  const probe = ${PROBE_SOURCE}
  window.__probe = probe
  const label = new URLSearchParams(location.search).get('label') || 'probe'
  try {
    const r = await fetch('/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label, probe }),
    })
    document.body.dataset.status = 'reported ' + r.status
  } catch (e) {
    document.body.dataset.status = 'error ' + String(e)
  }
})()
</script></body></html>`

// 同源本地服务：probe.html 内联探测，结果既挂 window.__probe（playwright 读取），
// 也 POST 回 /report（真机 Safari 回执通道）。WebCodecs 等 API 只在安全上下文暴露，
// about:blank / data: URL 的不透明源会被当成非安全上下文，故浏览器模式也走 127.0.0.1。
function startProbeServer() {
  return new Promise((resolve) => {
    let reportResolve = null
    const server = http.createServer((req, res) => {
      const url = req.url || ''
      if (req.method === 'GET' && url.startsWith('/probe.html')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(PROBE_HTML)
        return
      }
      if (req.method === 'POST' && url.startsWith('/report')) {
        let body = ''
        req.on('data', (c) => { body += c })
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'text/plain' })
          res.end('ok')
          if (reportResolve) {
            let data = null
            try { data = JSON.parse(body) } catch { /* 回执解析失败由调用方兜底 */ }
            reportResolve(data)
          }
        })
        return
      }
      res.writeHead(404)
      res.end('not found')
    })
    server.waitReport = new Promise((r) => { reportResolve = r })
    server.listen(PORT, '127.0.0.1', () => resolve(server))
  })
}

async function runBrowser(channel, label, grade) {
  const launcher = channel === 'webkit' ? webkit : chromium
  const launchOpts = channel === 'chromium'
    ? { executablePath: findChrome() }
    : {}
  const server = await startProbeServer()
  const browser = await launcher.launch({
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist'],
    ...launchOpts,
  })
  try {
    const page = await browser.newPage()
    await page.goto(`http://127.0.0.1:${PORT}/probe.html?label=${encodeURIComponent(label)}`)
    await page.waitForFunction(() => window.__probe !== undefined, { timeout: 15_000 })
    const probe = await page.evaluate(() => window.__probe)
    return saveRecord(label, grade, probe)
  } finally {
    await browser.close()
    server.close()
  }
}

function runSafari(label, grade) {
  return new Promise((resolve, reject) => {
    let settled = false
    let server
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      server?.close()
      reject(new Error(`等待 Safari 回执超时（${REPORT_TIMEOUT_MS}ms）：未收到 /report POST`))
    }, REPORT_TIMEOUT_MS)

    startProbeServer().then((srv) => {
      server = srv
      srv.waitReport.then((data) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        srv.close()
        if (!data || !data.probe) { reject(new Error('Safari 回执体缺少 probe 字段')); return }
        resolve(saveRecord(data.label || label, grade, data.probe))
      })
      const url = `http://127.0.0.1:${PORT}/probe.html?label=${encodeURIComponent(label)}`
      console.log(`· 启动同源探针 ${url}，调起本机 Safari…`)
      execFile('/usr/bin/open', ['-a', 'Safari', url], (err) => {
        if (err && !settled) {
          settled = true
          clearTimeout(timer)
          srv.close()
          reject(err)
        }
      })
    })
  })
}

async function main() {
  const { mode, values } = parseCli()
  const label = values.label
  const grade = values.grade || (mode === 'browser' && values.channel === 'webkit' ? '模拟' : '实测')
  if (mode === 'browser') {
    const record = await runBrowser(values.channel, label, grade)
    console.log(JSON.stringify(record.probe.mrSupport, null, 2))
    return
  }
  if (mode === 'safari') {
    const record = await runSafari(label, grade)
    console.log(JSON.stringify(record.probe.mrSupport, null, 2))
    return
  }
  console.error('未知模式：browser | safari。详见脚本头注释。')
  process.exit(1)
}

main().catch((e) => {
  console.error('✗ 探测失败：', e.message || e)
  process.exit(1)
})
