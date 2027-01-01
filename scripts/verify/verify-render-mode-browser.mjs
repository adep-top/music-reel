// 效果模式浏览器端到端验证（需先 bun run dev）：
// 经典引擎建台 → 画面非空白 → 显式切到多球引擎 → 再切回经典引擎；断言宿主 iframe、引擎版本与球数均按模式隔离。
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { ensureDemoVideo } from './fixture-video.mjs'

const fails = []
const ok = (msg, cond, extra = '') => {
  if (cond) console.log(`✓ ${msg}${extra ? `  ${extra}` : ''}`)
  else { console.log(`✗ ${msg}${extra ? `  ${extra}` : ''}`); fails.push(msg) }
}

await assertDevServer()
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
const logs = []
page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`))
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`) })
page.on('response', (r) => { if (r.status() >= 400) logs.push(`[${r.status()}] ${r.url()}`) })
page.on('requestfailed', (r) => logs.push(`[failed] ${r.url()} ${r.failure()?.errorText || ''}`))

async function waitMode(mode) {
  try {
    await page.waitForFunction((m) => {
      const t = window.__dropTiming
      const b = document.querySelector('[data-testid="export-btn"]')
      return !!t && t.renderMode === m && !!b && !b.disabled
    }, mode, { timeout: 90000 })
  } catch (e) {
    const state = await page.evaluate(() => ({
      href: location.href,
      body: (document.body?.innerText || '').slice(0, 1500),
      timing: window.__dropTiming || null,
      iframes: Array.from(document.querySelectorAll('iframe')).map((f) => f.getAttribute('src')),
    }))
    console.error('等待模式超时，页面状态：', JSON.stringify(state, null, 2))
    console.error('日志：', logs.slice(-40).join('\n'))
    throw e
  }
}

async function snapshot() {
  return await page.evaluate(() => {
    const c = document.querySelector('.stage-canvas')
    let stat = null
    if (c) {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      let sum = 0, sq = 0, n = 0
      for (let i = 0; i < d.length; i += 4 * 97) {
        const v = (d[i] + d[i + 1] + d[i + 2]) / 3
        sum += v; sq += v * v; n++
      }
      const mean = n ? sum / n : 0
      stat = { mean: +mean.toFixed(1), std: +Math.sqrt(Math.max(0, (n ? sq / n : 0) - mean * mean)).toFixed(1) }
    }
    return {
      timing: window.__dropTiming || null,
      iframes: Array.from(document.querySelectorAll('iframe')).map((f) => f.getAttribute('src')),
      renderModeCurrent: document.querySelector('[data-testid="render-mode-current"]')?.textContent?.trim() || '',
      canvas: stat,
    }
  })
}

try {
  await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  const VIDEO_ID = await ensureDemoVideo(page)
  await page.goto(`${DEV_URL}/#/drop/${VIDEO_ID}`, { waitUntil: 'domcontentloaded' })
  await waitMode('classic')
  const c = await snapshot()
  ok('默认进入经典效果模式', c.timing?.renderMode === 'classic', `current=${c.renderModeCurrent}`)
  ok('经典宿主 iframe 为 /marble-drop/classic/host.html', c.iframes.some((s) => (s || '').includes('/marble-drop/classic/host.html')), c.iframes.join(','))
  ok('经典引擎 LEVEL_VERSION=2 且单球', c.timing?.levelVersion === 2 && c.timing?.balls === 1, `level=${c.timing?.levelVersion} balls=${c.timing?.balls}`)
  ok('经典画面非空白（有层次）', c.canvas && c.canvas.std > 8, JSON.stringify(c.canvas))
  ok('经典模式隐藏多球专属面板', (await page.locator('[data-testid="split-card"]').count()) === 0)
  ok('经典模式隐藏舞台双球合奏入口', (await page.locator('[data-testid="wall-duet"]').count()) === 0)
  ok('经典模式保留普通舞台播放按钮', (await page.locator('[data-testid="wall-play"]').count()) === 1)
  const guideClassic = await page.evaluate(() => ({
    text: document.querySelector('[data-testid="workflow-mode"]')?.textContent?.replace(/\s+/g, ' ').trim() || '',
    badge: document.querySelector('[data-testid="render-mode-classic-badge"]')?.textContent?.trim() || '',
    steps: Array.from(document.querySelectorAll('[data-testid="workflow-guide"] .wg-steps li')).map((el) => el.textContent.trim()),
  }))
  ok('三步出片引导在经典模式可见且标明默认',
    /经典模式.*默认/.test(guideClassic.text) && guideClassic.badge === '默认' && guideClassic.steps.length === 3,
    JSON.stringify(guideClassic))

  await page.click('[data-testid="render-mode-multi"]')
  await waitMode('multi')
  const m = await snapshot()
  ok('显式切换进入多球增强模式', m.timing?.renderMode === 'multi', `current=${m.renderModeCurrent}`)
  ok('多球宿主 iframe 为 /marble-drop/host.html', m.iframes.some((s) => (s || '').includes('/marble-drop/host.html')), m.iframes.join(','))
  ok('多球引擎 LEVEL_VERSION=13', m.timing?.levelVersion === 13, `level=${m.timing?.levelVersion}`)
  ok('多球画面非空白', m.canvas && m.canvas.std > 8, JSON.stringify(m.canvas))
  ok('显式多球模式保留舞台双球合奏入口', (await page.locator('[data-testid="wall-duet"]').count()) === 1)
  const guideMulti = await page.evaluate(() => ({
    text: document.querySelector('[data-testid="workflow-mode"]')?.textContent?.replace(/\s+/g, ' ').trim() || '',
    badge: document.querySelector('[data-testid="render-mode-multi-badge"]')?.textContent?.trim() || '',
  }))
  ok('切多球后引导与选项明确标为实验特性',
    /多球增强.*实验/.test(guideMulti.text) && guideMulti.badge === '实验',
    JSON.stringify(guideMulti))

  await page.click('[data-testid="render-mode-classic"]')
  await waitMode('classic')
  const c2 = await snapshot()
  ok('可切回经典效果且宿主恢复', c2.timing?.levelVersion === 2 && c2.iframes.some((s) => (s || '').includes('/marble-drop/classic/host.html')))
  ok('切回后画面非空白', c2.canvas && c2.canvas.std > 8, JSON.stringify(c2.canvas))
} finally {
  await browser.close()
}
console.log(`\n${fails.length ? `✗ ${fails.length} 项失败` : '✓ 效果模式浏览器验证全绿'}`)
if (fails.length) process.exit(1)
