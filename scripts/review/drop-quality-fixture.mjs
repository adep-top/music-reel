// 弹珠落片质量对照夹具（人工评审工具，不是自动“好看”判定）：
// 同一个示例作品串行切换「经典 / 多球增强 / 多球+原版风味」，每个状态在真实关卡 T0..T1
// 的固定 5 个时间点抽帧，输出单帧 PNG、总览联系表、像素指标与关卡真相摘要。
// 只读现有舞台输出，不改拍点、碰撞、物理、配置或引擎；默认落盘 output/review/drop-quality/<时间戳>/。
// 用法（需先 bun run dev）：bun run review:drop-quality [-- --video-id <id>] [--out <目录>]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DEV_URL, launchBrowser, assertDevServer } from '../verify/browser.mjs'
import { ensureDemoVideo } from '../verify/fixture-video.mjs'

const ROOT = resolve(import.meta.dirname, '../..')
const argv = process.argv.slice(2)
function argValue(name) {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] || '' : ''
}
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const outDir = resolve(argValue('--out') || join(ROOT, 'output/review/drop-quality', stamp))
const SAMPLE_US = [0.05, 0.27, 0.49, 0.71, 0.93]

let browser
try {
  await assertDevServer()
  browser = await launchBrowser()
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  const videoId = argValue('--video-id') || await ensureDemoVideo(page)
  await page.goto(`${DEV_URL}/#/drop/${videoId}`, { waitUntil: 'domcontentloaded' })

  async function waitBuild(mode, minSeq, timeout = 120000) {
    await page.waitForFunction(({ m, minSeq }) => {
      const t = window.__dropTiming
      const b = document.querySelector('[data-testid="export-btn"]')
      return !!t && t.renderMode === m && Number(t.buildSeq || 0) >= minSeq &&
        !!b && !b.disabled && !document.querySelector('.stage-mask')
    }, { m: mode, minSeq }, { timeout })
    return page.evaluate(() => window.__dropTiming?.buildSeq || 0)
  }

  async function capture(label) {
    const data = await page.evaluate(async ({ us }) => {
      const frame = document.querySelector('iframe')
      const host = frame?.contentWindow?.__host
      const lv = frame?.contentWindow?.__debugLevel
      if (!host || !lv) throw new Error('舞台未就绪：缺少 __host / __debugLevel')
      try { await host.ensureStickers?.() } catch { /* 贴纸全解失败不阻断抽帧，画面仍按现有状态记录 */ }
      const canvas = document.querySelector('.stage-canvas')
      const g = canvas.getContext('2d')
      const frames = []
      for (const u of us) {
        const t = lv.T0 + (lv.T1 - lv.T0) * u
        host.draw(t)
        g.setTransform(1, 0, 0, 1, 0, 0)
        g.drawImage(host.canvas, 0, 0, canvas.width, canvas.height)
        const d = g.getImageData(0, 0, canvas.width, canvas.height).data
        let sum = 0
        let sq = 0
        let color = 0
        let dark = 0
        let n = 0
        for (let i = 0; i < d.length; i += 4 * 13) {
          const r = d[i]
          const gg = d[i + 1]
          const bb = d[i + 2]
          const y = (r + gg + bb) / 3
          sum += y
          sq += y * y
          n++
          if (Math.max(r, gg, bb) - Math.min(r, gg, bb) > 22) color++
          if (y < 190) dark++
        }
        const mean = n ? sum / n : 0
        frames.push({
          u,
          t: +Number(t).toFixed(3),
          dataUrl: canvas.toDataURL('image/png'),
          metrics: {
            mean: +mean.toFixed(1),
            std: +Math.sqrt(Math.max(0, (n ? sq / n : 0) - mean * mean)).toFixed(1),
            colorRatio: +(n ? color / n : 0).toFixed(3),
            darkRatio: +(n ? dark / n : 0).toFixed(3),
          },
        })
      }
      const hits = Array.isArray(lv.hits) ? lv.hits : []
      const propCounts = {}
      for (const h of hits) {
        const key = h.prop || '?'
        propCounts[key] = (propCounts[key] || 0) + 1
      }
      const timing = window.__dropTiming || {}
      return {
        timing: {
          renderMode: timing.renderMode || '',
          levelVersion: timing.levelVersion ?? null,
          balls: timing.balls ?? null,
          hits: hits.length,
          sections: Array.isArray(lv.secs) ? lv.secs.length : null,
          fixedHits: hits.filter((h) => h.fixed === true).length,
          ensemble: !!lv.ensemble,
          propCounts,
          buildSeq: timing.buildSeq ?? null,
        },
        frames,
      }
    }, { us: SAMPLE_US })
    const dir = join(outDir, label)
    mkdirSync(dir, { recursive: true })
    const saved = []
    for (let i = 0; i < data.frames.length; i++) {
      const f = data.frames[i]
      const file = join(dir, `${String(i + 1).padStart(2, '0')}-${Math.round(f.u * 100)}pct.png`)
      writeFileSync(file, Buffer.from(f.dataUrl.split(',')[1], 'base64'))
      saved.push({
        u: f.u,
        t: f.t,
        file: `${label}/${String(i + 1).padStart(2, '0')}-${Math.round(f.u * 100)}pct.png`,
        metrics: f.metrics,
        dataUrl: f.dataUrl,
      })
    }
    console.log(`  ✓ ${label}：${saved.length} 帧（${data.timing.renderMode} / level ${data.timing.levelVersion} / ${data.timing.balls} 球 / ${data.timing.hits} 撞）`)
    return { label, timing: data.timing, frames: saved }
  }

  mkdirSync(outDir, { recursive: true })
  let seq = await waitBuild('classic', 1)
  const classic = await capture('classic')

  await page.click('[data-testid="render-mode-multi"]')
  seq = await waitBuild('multi', seq + 1)
  const multi = await capture('multi')

  await page.click('[data-testid="classic-flavor-classic"]')
  await page.waitForFunction(() => {
    const b = document.querySelector('[data-testid="classic-flavor-classic"]')
    return !!b && b.classList.contains('active') && !document.querySelector('.stage-mask')
  }, null, { timeout: 30000 })
  seq = await waitBuild('multi', seq + 1)
  const multiFlavor = await capture('multi-original')

  if (errors.length) console.warn(`  ⚠ 页面异常 ${errors.length} 条：${errors.slice(0, 5).join(' | ')}`)

  const states = [classic, multi, multiFlavor]
  const report = {
    generatedAt: new Date().toISOString(),
    videoId,
    sampleUs: SAMPLE_US,
    states: states.map((s) => ({
      label: s.label,
      timing: s.timing,
      frames: s.frames.map(({ dataUrl, ...rest }) => rest),
    })),
    pageErrors: errors,
  }
  writeFileSync(join(outDir, 'metrics.json'), JSON.stringify(report, null, 2))

  const rows = states.map((s) => {
    const avg = (k) => (s.frames.reduce((a, f) => a + f.metrics[k], 0) / s.frames.length).toFixed(k === 'mean' || k === 'std' ? 1 : 3)
    return `| ${s.label} | ${s.timing.renderMode} | ${s.timing.levelVersion} | ${s.timing.balls} | ${s.timing.hits} | ${s.timing.fixedHits} | ${Object.entries(s.timing.propCounts).map(([k, v]) => `${k}:${v}`).join(', ')} | ${avg('mean')} | ${avg('std')} | ${avg('colorRatio')} | ${avg('darkRatio')} |`
  }).join('\n')
  const md = `# 弹珠落片质量对照夹具\n\n- 生成时间：${report.generatedAt}\n- 作品：\`${videoId}\`\n- 采样：真实关卡 T0..T1 的 ${SAMPLE_US.map((u) => `${Math.round(u * 100)}%`).join(' / ')}\n- 边界：只读舞台抽帧，不改拍点、碰撞、物理、配置或引擎；像素指标用于辅助观察，不替代人工评审。\n\n## 状态汇总\n\n| 状态 | 模式 | level | 球数 | 碰撞 | fixed 碰撞 | 碰撞道具计数 | 平均亮度 | 亮度标准差 | 彩色占比 | 暗部占比 |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n${rows}\n\n## 总览\n\n![contact sheet](./contact-sheet.png)\n\n## 单帧文件\n\n${states.map((s) => `- \`${s.label}\`：${s.frames.map((f) => `\`${f.file}\`（${f.t}s）`).join('、')}`).join('\n')}\n`
  writeFileSync(join(outDir, 'report.md'), md)

  const sheetHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{margin:0;padding:22px;background:#11131b;color:#f1edf8;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    h1{margin:0 0 4px;font-size:20px}.sub{color:#a7a1bd;margin-bottom:18px}
    .row{display:grid;grid-template-columns:108px repeat(5,minmax(0,1fr));gap:10px;align-items:start;margin-bottom:16px}
    .meta{padding:10px 8px;border-radius:12px;background:#1d2030;border:1px solid rgba(255,255,255,.08)}
    .meta b{display:block;font-size:15px;color:#fff}.meta span{display:block;font-size:11px;color:#a7a1bd;margin-top:4px}
    figure{margin:0;background:#1d2030;border:1px solid rgba(255,255,255,.08);border-radius:12px;overflow:hidden}
    img{display:block;width:100%;height:auto}figcaption{padding:6px 8px;font-size:11px;color:#b7b0cd;display:flex;justify-content:space-between}
    </style></head><body><h1>弹珠落片 · 经典 / 多球 / 原版风味对照</h1>
    <div class="sub">同一作品 · 真实关卡固定时间点 · ${states.length} 状态 × ${SAMPLE_US.length} 帧 · 仅作视觉评审</div>
    ${states.map((s) => `<div class="row"><div class="meta"><b>${s.label}</b><span>${s.timing.renderMode} · level ${s.timing.levelVersion}</span><span>${s.timing.balls} 球 · ${s.timing.hits} 撞</span><span>${Object.entries(s.timing.propCounts).map(([k, v]) => `${k}:${v}`).join(' ')}</span></div>${s.frames.map((f) => `<figure><img src="${f.dataUrl}" alt="${s.label} ${f.t}s"><figcaption><span>${f.t}s</span><span>sd ${f.metrics.std}</span></figcaption></figure>`).join('')}</div>`).join('')}
    </body></html>`
  const sheet = await browser.newPage({ viewport: { width: 1680, height: 1000 } })
  await sheet.setContent(sheetHtml, { waitUntil: 'load' })
  const fullH = await sheet.evaluate(() => Math.ceil(document.documentElement.scrollHeight))
  await sheet.setViewportSize({ width: 1680, height: Math.min(Math.max(fullH, 900), 4096) })
  await sheet.screenshot({ path: join(outDir, 'contact-sheet.png'), fullPage: true })
  await sheet.close()

  console.log(`\n✓ 质量对照夹具生成：${outDir}`)
  console.log(`  contact-sheet.png · report.md · metrics.json · 单帧 ${states.length * SAMPLE_US.length} 张`)
} finally {
  await browser?.close().catch(() => {})
}
