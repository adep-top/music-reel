// 浏览器验证公共工具：找本机 Chrome / 启动 headless。
// 需要 playwright-core（devDependency）与一个 Chromium 内核浏览器；可用 CHROME_PATH 指定。
import { chromium } from 'playwright-core'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const DEV_URL = process.env.DEV_URL || 'http://127.0.0.1:5173'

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
  return chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...extraArgs],
  })
}

export async function assertDevServer() {
  try {
    const res = await fetch(DEV_URL + '/')
    if (!res.ok) throw new Error('HTTP ' + res.status)
  } catch (err) {
    throw new Error(`连不上开发服务器 ${DEV_URL}（${err.message}）：请先在另一个终端运行 bun run dev`)
  }
}