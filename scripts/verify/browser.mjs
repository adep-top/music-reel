// 浏览器验证公共工具：找本机 Chrome / 启动 headless。
// 需要 playwright-core（devDependency）与一个 Chromium 内核浏览器；可用 CHROME_PATH 指定。
import { chromium } from 'playwright-core'
import { existsSync, readdirSync } from 'node:fs'
import { writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const DEV_URL = process.env.DEV_URL || 'http://127.0.0.1:5173'
// 可选限速（P2-48 脚本级弱网反证）：THROTTLE_KBPS>0 时给每个新页面挂 CDP 限速会话；
// THROTTLE_STATS_FILE 可选，浏览器关闭时把实测字节数 / 资源数 / 速率写进该 JSON。
const THROTTLE_KBPS = Number(process.env.THROTTLE_KBPS || 0)
const THROTTLE_STATS_FILE = process.env.THROTTLE_STATS_FILE || ''

async function attachThrottle(page, stats) {
  if (!(THROTTLE_KBPS > 0)) return
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 20,
    downloadThroughput: Math.round(THROTTLE_KBPS * 1024),
    uploadThroughput: Math.round(THROTTLE_KBPS * 1024),
  })
  cdp.on('Network.dataReceived', (e) => { stats.bytes += e.dataLength || 0 })
  cdp.on('Network.responseReceived', () => { stats.resources++ })
}

export function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH
  // 1) Playwright 缓存里的 Chromium（macOS / Linux 目录结构都试；支持 PLAYWRIGHT_BROWSERS_PATH）
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    join(homedir(), 'Library/Caches/ms-playwright'),
    join(homedir(), '.cache/ms-playwright'),
  ].filter(Boolean)
  for (const cache of roots) {
    if (!existsSync(cache)) continue
    for (const d of readdirSync(cache).filter((x) => x.startsWith('chromium-')).sort().reverse()) {
      const base = join(cache, d)
      let subs = []
      try { subs = readdirSync(base) } catch { continue }
      for (const sub of subs) {
        for (const p of [
          join(base, sub, 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
          join(base, sub, 'chrome'), // Linux: chrome-linux/chrome 或 chrome-linux64/chrome
          join(base, sub, 'headless_shell'),
        ]) {
          if (existsSync(p)) return p
        }
      }
    }
  }
  const fallbacks = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  ]
  for (const p of fallbacks) if (existsSync(p)) return p
  throw new Error('未找到 Chrome，请设置环境变量 CHROME_PATH 指向 Chrome/Chromium 可执行文件')
}

export async function launchBrowser(extraArgs = []) {
  const browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...extraArgs],
  })
  if (THROTTLE_KBPS > 0) {
    const stats = { kbps: THROTTLE_KBPS, bytes: 0, resources: 0, startedAt: Date.now() }
    const persist = () => {
      if (!THROTTLE_STATS_FILE) return
      stats.endedAt = Date.now()
      stats.ms = stats.endedAt - stats.startedAt
      stats.bytesPerSec = stats.ms > 0 ? Math.round(stats.bytes / (stats.ms / 1000)) : null
      try { writeFileSync(THROTTLE_STATS_FILE, JSON.stringify(stats, null, 2)) } catch { /* 统计落盘失败不阻断脚本 */ }
    }
    process.on('exit', persist)
    const apply = async (page) => attachThrottle(page, stats)
    const origNewPage = browser.newPage.bind(browser)
    browser.newPage = async (...a) => { const p = await origNewPage(...a); await apply(p); return p }
    const origNewCtx = browser.newContext.bind(browser)
    browser.newContext = async (...a) => {
      const c = await origNewCtx(...a)
      const op = c.newPage.bind(c)
      c.newPage = async (...x) => { const p = await op(...x); await apply(p); return p }
      return c
    }
    const origClose = browser.close.bind(browser)
    browser.close = async () => {
      persist()
      return origClose()
    }
    browser.__throttleStats = stats
  }
  return browser
}

export async function assertDevServer() {
  try {
    const res = await fetch(DEV_URL + '/')
    if (!res.ok) throw new Error('HTTP ' + res.status)
  } catch (err) {
    throw new Error(`连不上开发服务器 ${DEV_URL}（${err.message}）：请先在另一个终端运行 bun run dev`)
  }
}