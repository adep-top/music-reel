// 多球模式墙面贴纸防压扁回归（需先 bun run dev）：
// 强拍运镜锚点不得再让镜头俯仰突增，导致墙面贴纸与间距被透视压矮后弹回。
// 用真实多球引擎（示例曲自动选 macro 运镜）逐拍点采样 camera pitch，并对首个强拍前后帧做贴纸像素纵横比测量。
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
page.on('pageerror', (e) => fails.push(`pageerror: ${e.message}`))

try {
  await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  const VIDEO_ID = await ensureDemoVideo(page)
  await page.goto(`${DEV_URL}/#/drop/${VIDEO_ID}`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.__dropTiming?.renderMode, null, { timeout: 90000 })
  await page.click('[data-testid="render-mode-multi"]')
  await page.waitForFunction(() => window.__dropTiming?.renderMode === 'multi', null, { timeout: 90000 })
  await page.waitForFunction(() => {
    const ifr = Array.from(document.querySelectorAll('iframe')).find(f => (f.getAttribute('src') || '') === '/marble-drop/host.html')
    return !!(ifr?.contentWindow?.__debugLevel && ifr?.contentWindow?.__host?.ready)
  }, null, { timeout: 90000 })

  const res = await page.evaluate(async () => {
    const ifr = Array.from(document.querySelectorAll('iframe')).find(f => (f.getAttribute('src') || '') === '/marble-drop/host.html')
    const host = ifr.contentWindow.__host
    const lv = ifr.contentWindow.__debugLevel
    await host.ensureStickers()

    const c = document.querySelector('.stage-canvas')
    const ctx = c.getContext('2d')
    const draw = (t) => { host.draw(t); ctx.drawImage(host.canvas, 0, 0, c.width, c.height); return ifr.contentWindow.__debugCamera }

    // 最大黄色贴纸连通块（示例曲开场戴帽月亮）的 h/w，用来量化墙面贴纸是否被垂直压扁
    const yellowAspect = () => {
      const w = c.width, h = c.height
      const d = ctx.getImageData(0, 0, w, h).data
      const x0 = Math.floor(w * 0.40), x1 = Math.floor(w * 0.98)
      const y0 = Math.floor(h * 0.30), y1 = Math.floor(h * 0.62)
      const at = (x, y) => {
        const i = (y * w + x) * 4
        return d[i] > 200 && d[i + 1] > 140 && d[i + 2] < 130 && d[i] - d[i + 2] > 100
      }
      const seen = new Set()
      let best = null
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const key = y * w + x
          if (seen.has(key) || !at(x, y)) continue
          const q = [key]; seen.add(key)
          let loX = x, hiX = x, loY = y, hiY = y, n = 0
          while (q.length) {
            const k = q.pop(), cx = k % w, cy = (k - cx) / w
            n++
            if (cx < loX) loX = cx; if (cx > hiX) hiX = cx
            if (cy < loY) loY = cy; if (cy > hiY) hiY = cy
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              const nx = cx + dx, ny = cy + dy
              if (nx < x0 || nx >= x1 || ny < y0 || ny >= y1) continue
              const nk = ny * w + nx
              if (!seen.has(nk) && at(nx, ny)) { seen.add(nk); q.push(nk) }
            }
          }
          if (!best || n > best.n) best = { n, w: hiX - loX + 1, h: hiY - loY + 1 }
        }
      }
      return best ? { ...best, aspect: best.h / best.w } : null
    }

    const anchors = (lv.director?.anchors || []).filter(a => Number.isFinite(a?.t))
    let maxPitchJump = 0, minCosRatio = 1, worstAnchor = null
    for (const a of anchors) {
      const before = draw(a.t - 0.01)
      const after = draw(a.t + 0.01)
      const jump = Math.abs(after.pitch - before.pitch)
      const cosRatio = Math.cos(after.pitch) / Math.cos(before.pitch)
      if (jump > maxPitchJump) { maxPitchJump = jump; worstAnchor = a.t }
      if (cosRatio < minCosRatio) minCosRatio = cosRatio
    }
    const first = anchors[0]
    draw(first.t - 0.01)
    const beforeBlob = yellowAspect()
    const beforeCam = draw(first.t - 0.01)
    const afterCam = draw(first.t + 0.01)
    const afterBlob = yellowAspect()
    return {
      mode: lv.director?.mode, anchors: anchors.length,
      maxPitchJump: +maxPitchJump.toFixed(4), minCosRatio: +minCosRatio.toFixed(4), worstAnchor,
      beforePitch: +beforeCam.pitch.toFixed(4), afterPitch: +afterCam.pitch.toFixed(4),
      beforeBlob, afterBlob,
      aspectRatio: beforeBlob && afterBlob ? +(afterBlob.aspect / beforeBlob.aspect).toFixed(4) : null,
    }
  })

  ok('示例曲多球模式进入强拍锚点运镜', res.mode === 'macro' && res.anchors > 0, `mode=${res.mode} anchors=${res.anchors}`)
  ok('全曲锚点俯仰跳变 ≤0.06 rad', res.maxPitchJump <= 0.06, `max=${res.maxPitchJump} @t=${res.worstAnchor}`)
  ok('全曲锚点墙面透视高度比 ≥0.97', res.minCosRatio >= 0.97, `min=${res.minCosRatio}`)
  ok('首强拍前后镜头俯仰稳定', Math.abs(res.afterPitch - res.beforePitch) <= 0.06,
    `${res.beforePitch} → ${res.afterPitch}`)
  ok('首强拍前后墙面贴纸纵横比无压扁（0.94~1.06）',
    res.aspectRatio !== null && res.aspectRatio >= 0.94 && res.aspectRatio <= 1.06,
    `ratio=${res.aspectRatio} before=${res.beforeBlob?.aspect?.toFixed(3)} after=${res.afterBlob?.aspect?.toFixed(3)}`)
} finally {
  await browser.close()
}
console.log(`\n${fails.length ? `✗ ${fails.length} 项失败` : '✓ 墙面贴纸防压扁验证全绿'}`)
if (fails.length) process.exit(1)
