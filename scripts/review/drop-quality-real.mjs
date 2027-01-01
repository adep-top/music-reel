// P0 经典模式质量回归（真实歌曲语料）：10 首真实歌曲按 慢歌/快歌/长句/纯音乐 覆盖，
// 每首在经典模式（renderMode=classic）建台后抽取「起始帧 + 5 个固定时间点」帧，
// 输出单帧 PNG、联系表、像素指标与关卡真相摘要；只读舞台输出，不改拍点/碰撞/物理/引擎。
//
// 用法：
//   bun run dev                                    # 需先起 dev server
//   bun run review:drop-quality-real                # 全量 10 首
//   bun run review:drop-quality-real -- --only viper-lyric
//   bun run review:drop-quality-real -- --with-export piano-slow-lyric,outfoxing-instr,horns-dense
// 产物：output/review/real-songs/<时间戳>/（不入库）
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { DEV_URL, launchBrowser, assertDevServer } from '../verify/browser.mjs'
import { REAL_CORPUS } from './real-songs-corpus.mjs'

const ROOT = resolve(import.meta.dirname, '../..')
const argv = process.argv.slice(2)
function argValue(name) {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] || '' : ''
}
const only = argValue('--only') || ''
const withExportList = (argValue('--with-export') || '').split(',').map((s) => s.trim()).filter(Boolean)
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const outDir = resolve(argValue('--out') || join(ROOT, 'output/review/real-songs', stamp))
const QC_DIR = join(ROOT, 'public/assets/audio/qc-real')
const SAMPLE_US = [0.05, 0.27, 0.49, 0.71, 0.93]
const EXPORT_TIMEOUT_MS = Number(process.env.REAL_QC_EXPORT_TIMEOUT_MS || 300000)

const entries = only ? REAL_CORPUS.filter((e) => e.key === only) : REAL_CORPUS
if (!entries.length) {
  console.error(`语料中找不到 --only=${only}`)
  process.exit(2)
}

function ffprobeSec(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' })
  const v = parseFloat(r.stdout?.trim() || '')
  return Number.isFinite(v) && v > 0 ? v : null
}

const samplesOf = (src) => join(ROOT, 'samples/rhythm', src.split('/').pop())

function ensureServedAudio(entry) {
  if (String(entry.audioSrc).startsWith('/assets/')) return { url: entry.audioSrc, cleanup: () => {} }
  const srcFile = samplesOf(String(entry.audioSrc))
  if (!existsSync(srcFile)) throw new Error(`音频缺失：${srcFile}`)
  mkdirSync(QC_DIR, { recursive: true })
  const ext = String(entry.audioSrc).split('.').pop()
  const name = `${entry.key}.${ext}`
  copyFileSync(srcFile, join(QC_DIR, name))
  return { url: `/assets/audio/qc-real/${name}`, cleanup: () => { /* 最后统一清 */ } }
}

let browser
let page
const pageErrors = []
const consoleErrors = []
const created = []
// 建台超时（秒级可调）：无头 SwiftShader 冷 GL 首次建台偏慢，但 240s+ 属异常，快速失败并落到诊断。
const BUILD_TIMEOUT_MS = Number(process.env.REAL_QC_BUILD_TIMEOUT_MS || 120000)

// 每首换新页面（同浏览器 context，localStorage 访客 id 共享）：
// ① 释放上一首的引擎 iframe/rAF 与内存，避免跨曲残留舞台（__host/__debugLevel 指错）；
// ② 避免连续大舞台后 headless 渲染器崩溃引发连环 “browser has been closed”。
async function newSweepPage() {
  if (page) await page.close().catch(() => {})
  page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  page.on('pageerror', (e) => pageErrors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(String(m.text()).slice(0, 200)) })
  await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  return page
}

try {
  await assertDevServer()
  browser = await launchBrowser()
  await newSweepPage()

  async function createWork(entry, servedUrl) {
    const visitorId = await page.evaluate(() => {
      try { return localStorage.getItem('music-reel-visitor-id') || '' } catch { return '' }
    })
    if (!visitorId) throw new Error('未能读取访客 id')
    const id = await page.evaluate(async ({ visitorId, entry, servedUrl }) => {
      const headers = { 'content-type': 'application/json', 'x-visitor-id': visitorId }
      const lyricsOff = !entry.lyrics || !entry.lyrics.length
      const durSec = entry.sampleSec
      const songRes = await fetch('/api/songs', {
        method: 'POST', headers,
        body: JSON.stringify({
          title: entry.label, audioUrl: servedUrl,
          durationMs: durSec ? Math.round(durSec * 1000) : undefined,
          source: 'upload',
          lyrics: { lines: entry.lyrics || [] },
        }),
      }).then((r) => r.json())
      const songId = songRes?.song?.id
      if (!songId) throw new Error('建歌曲失败：' + JSON.stringify(songRes).slice(0, 200))
      const videoRes = await fetch('/api/videos', {
        method: 'POST', headers,
        body: JSON.stringify({
          title: `${entry.label} · 经典质量回归`,
          songId,
          config: {
            template: 'marbleFrost',
            renderLyrics: !lyricsOff,
            genLyrics: false,
            drop: lyricsOff
              ? { renderMode: 'classic', lyricsOff: true, lyricsSource: 'song' }
              : { renderMode: 'classic', lyrics: entry.lyrics, lyricsSource: 'import' },
          },
        }),
      }).then((r) => r.json())
      const videoId = videoRes?.video?.id
      if (!videoId) throw new Error('建作品失败：' + JSON.stringify(videoRes).slice(0, 200))
      return videoId
    }, { visitorId, entry, servedUrl })
    created.push(id)
    return id
  }

  async function waitBuild(mode, minSeq, timeout = BUILD_TIMEOUT_MS) {
    // 建台完成 ≠ 导出可用：只等 __dropTiming 就绪 + 引擎舞台(__host/__debugLevel)就绪 + 遮罩消失。
    // 导出按钮是否可点（超域护栏 frostGuard 等）单独在 guardOf() 里记录为问题清单项，不再当建台失败。
    await page.waitForFunction(({ m, minSeq }) => {
      const t = window.__dropTiming
      const fr = document.querySelector('iframe')
      return !!t && t.renderMode === m && Number(t.buildSeq || 0) >= minSeq &&
        !document.querySelector('.stage-mask') &&
        !!fr?.contentWindow?.__host && !!fr?.contentWindow?.__debugLevel
    }, { m: mode, minSeq }, { timeout })
    return page.evaluate(() => window.__dropTiming?.buildSeq || 0)
  }

  async function guardOf() {
    // 建台刚完成时可能还在后台静默重建（新歌人声 onset 分析回来触发 silentBuilding），
    // 先等按钮态稳定再读，避免把瞬态 silentBuilding / 重建窗口误记成持久禁用或抽到半建的舞台。
    // ① 等人声分析收敛（ready/failed）+ 无进行中构建；② 等 buildSeq 连续稳定（静默重建完毕）。
    await page.waitForFunction(() => {
      const s = window.__dropBtnState?.()
      return !!s && (s.vocalStatus === 'ready' || s.vocalStatus === 'failed' || s.vocalStatus === 'none') &&
        !s.silentBuilding && !s._building && !s.loading && !s.exporting
    }, null, { timeout: Number(process.env.REAL_QC_SETTLE_TIMEOUT_MS || 60000) }).catch(() => {})
    let seq = -1, stable = 0
    const t0 = Date.now()
    while (Date.now() - t0 < 30000) {
      const cur = await page.evaluate(() => ({
        seq: window.__dropTiming?.buildSeq || 0,
        busy: !!(window.__dropBtnState?.()?.silentBuilding || window.__dropBtnState?.()?._building || window.__dropBtnState?.()?.loading),
      }))
      if (cur.seq === seq && !cur.busy) { stable += 1; if (stable >= 4) break } else { seq = cur.seq; stable = 0 }
      await new Promise((r) => setTimeout(r, 200))
    }
    return page.evaluate(() => {
      const st = window.__dropBtnState?.() || null
      const b = document.querySelector('[data-testid="export-btn"]')
      return st ? { disabled: b ? b.disabled : null, ...st } : { disabled: b ? b.disabled : null, hint: 'no __dropBtnState' }
    })
  }

  async function capture(entry) {
    const data = await page.evaluate(async ({ us }) => {
      const ifr = document.querySelector('iframe')?.contentWindow
      if (!ifr?.__host || !ifr?.__debugLevel) throw new Error('舞台未就绪：缺少 __host / __debugLevel')
      // 等贴纸：正文一级（首帧可见）由建台路径 await；二级后台按 rAF 分批解码，
      // 长曲在无头（iframe 离屏 rAF 可能被节流）下可能等不到全部贴纸，设上限避免整首卡死，并在结果里标记。
      const getHost = () => document.querySelector('iframe')?.contentWindow?.__host
      const getLv = () => document.querySelector('iframe')?.contentWindow?.__debugLevel
      let host = getHost()
      let lv = getLv()
      let stickersWait = 'none'
      if (host?.ensureStickers) {
        stickersWait = await Promise.race([
          Promise.resolve().then(() => host.ensureStickers()).then(() => 'ok', (e) => 'err:' + String(e?.message || e).slice(0, 60)),
          new Promise((r) => setTimeout(() => r('timeout'), 4000)),
        ])
      }
      const canvas = document.querySelector('.stage-canvas')
      const g = canvas.getContext('2d')
      const frames = []
      const times = [0, ...us]
      for (const u of times) {
        const t = lv.T0 + (lv.T1 - lv.T0) * u
        // 静默重建窗口里 stage 可能短暂为 null：重新取 __host / __debugLevel 并重试
        for (let attempt = 0; ; attempt++) {
          host = getHost(); lv = getLv()
          try { host.draw(t); break } catch (e) {
            if (attempt >= 50) throw e
            await new Promise((r) => setTimeout(r, 200))
          }
        }
        g.setTransform(1, 0, 0, 1, 0, 0)
        g.drawImage(host.canvas, 0, 0, canvas.width, canvas.height)
        const d = g.getImageData(0, 0, canvas.width, canvas.height).data
        let sum = 0, sq = 0, color = 0, dark = 0, n = 0
        for (let i = 0; i < d.length; i += 4 * 13) {
          const r = d[i], gg = d[i + 1], bb = d[i + 2]
          const y = (r + gg + bb) / 3
          sum += y; sq += y * y; n++
          if (Math.max(r, gg, bb) - Math.min(r, gg, bb) > 22) color++
          if (y < 190) dark++
        }
        const mean = n ? sum / n : 0
        frames.push({
          u,
          t: u === 0 ? 0 : +Number(t).toFixed(3),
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
          t0: +lv.T0.toFixed(3), t1: +lv.T1.toFixed(3),
          propCounts,
          buildSeq: timing.buildSeq ?? null,
          lyricsOff: timing.lyricsOff ?? null,
          stickersWait,
          lyricTexts: Array.isArray(timing.lyricTexts) ? timing.lyricTexts : null,
        },
        frames,
      }
    }, { us: SAMPLE_US })
    const dir = join(outDir, entry.key)
    mkdirSync(dir, { recursive: true })
    const saved = []
    for (let i = 0; i < data.frames.length; i++) {
      const f = data.frames[i]
      const name = (i === 0 ? '00-start' : `${String(i).padStart(2, '0')}-${Math.round(f.u * 100)}pct`)
      const file = join(dir, `${name}.png`)
      writeFileSync(file, Buffer.from(f.dataUrl.split(',')[1], 'base64'))
      saved.push({ u: f.u, t: f.t, name, file: `${entry.key}/${name}.png`, metrics: f.metrics, dataUrl: f.dataUrl })
    }
    console.log(`  ✓ ${entry.key}：${data.timing.renderMode} / level ${data.timing.levelVersion} / ${data.timing.balls} 球 / ${data.timing.hits} 撞 / ${saved.length} 帧`)
    return { entry, timing: data.timing, frames: saved }
  }

  async function contactSheet(item) {
    const s = item
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{margin:0;padding:22px;background:#11131b;color:#f1edf8;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    h1{margin:0 0 4px;font-size:18px}.sub{color:#a7a1bd;margin-bottom:16px}
    figure{margin:0 0 14px;background:#1d2030;border:1px solid rgba(255,255,255,.08);border-radius:12px;overflow:hidden}
    img{display:block;width:100%;height:auto}figcaption{padding:6px 8px;font-size:11px;color:#b7b0cd;display:flex;justify-content:space-between}
    </style></head><body><h1>${s.entry.label} · 经典单球 × ${s.frames.length} 帧</h1>
    <div class="sub">${s.entry.category} · ${s.timing.renderMode} · level ${s.timing.levelVersion} · ${s.timing.balls} 球 · ${s.timing.hits} 撞 · T0..T1 = ${s.timing.t0}..${s.timing.t1}s · 起点帧(0%) + ${SAMPLE_US.length} 个采样点</div>
    ${s.frames.map((f) => `<figure><img src="${f.dataUrl}" alt="${f.t}s"><figcaption><span>${f.name} @ ${f.t}s</span><span>mean ${f.metrics.mean} · sd ${f.metrics.std} · color ${f.metrics.colorRatio} · dark ${f.metrics.darkRatio}</span></figcaption></figure>`).join('')}
    </body></html>`
    const p = await browser.newPage({ viewport: { width: 900, height: 1000 } })
    await p.setContent(html, { waitUntil: 'load' })
    const h = await p.evaluate(() => Math.ceil(document.documentElement.scrollHeight))
    await p.setViewportSize({ width: 900, height: Math.min(Math.max(h, 600), 40000) })
    await p.screenshot({ path: join(outDir, s.entry.key, 'contact-sheet.png'), fullPage: true })
    await p.close()
  }

  async function exportProbe(entry, item) {
    const g = item.guard || (await guardOf())
    if (g.disabled) {
      const reason = !g.frostOk ? `超域护栏拦截：${g.frostReason || 'frostGuard 未通过'}` : `导出按钮禁用：${JSON.stringify(g)}`
      console.log(`  · ${entry.key} 导出段：guardBlocked（${reason}）→ 跳过点击，记录为问题清单项`)
      return { skipped: 'guardBlocked', reason, guard: g }
    }
    const probe = await page.evaluate(async () => {
      const unsupported = !!document.querySelector('[data-testid="export-unsupported"], .fmt-unsupported')
      let webcodecs = false
      try { webcodecs = !!(window.VideoEncoder && (await window.VideoEncoder.isConfigSupported({ codec: 'vp09.00.10.08', width: 720, height: 1280 })).supported) } catch {}
      let mediaRecorder = false
      try { mediaRecorder = !!(window.MediaRecorder && (window.MediaRecorder.isTypeSupported('video/webm;codecs=vp9') || window.MediaRecorder.isTypeSupported('video/webm;codecs=vp8'))) } catch {}
      return { unsupported, webcodecs, mediaRecorder }
    })
    if (probe.unsupported || (!probe.webcodecs && !probe.mediaRecorder)) {
      console.log(`  · ${entry.key} 导出段：envLimited（页面禁用导出 / 无编码器能力 ${JSON.stringify(probe)}）→ 跳过`)
      return { skipped: 'envLimited', probe }
    }
    await page.evaluate(() => {
      const b = document.querySelector('[data-testid="export-btn"]')
      if (b) b.click()
    })
    const t0 = Date.now()
    let lastFrames = 0
    let lastProgressAt = t0
    let out = null
    while (Date.now() - t0 < EXPORT_TIMEOUT_MS) {
      out = await page.evaluate(() => {
        const w = window.__dropExport?.()
        return w ? { phase: w.phase, frames: w.frames || 0, framesTotal: w.framesTotal || 0, error: w.lastError || '' } : { phase: '', frames: 0, framesTotal: 0, error: '' }
      })
      if (['done', 'error', 'cancelled'].includes(out.phase)) break
      if (out.frames > lastFrames) { lastFrames = out.frames; lastProgressAt = Date.now() }
      else if (Date.now() - lastProgressAt > 120000) {
        out = { phase: 'stalled', error: '120s 无推进' }
        break
      }
      await new Promise((r) => setTimeout(r, 3000))
    }
    const ms = Date.now() - t0
    if (!out) out = { phase: 'timeout', error: `${EXPORT_TIMEOUT_MS}ms 总时限` }
    console.log(`  · ${entry.key} 导出：${out.phase}（${Math.round(ms / 1000)}s${out.error ? ' · ' + out.error : ''}）`)
    return { ...out, ms: Math.round(ms / 1000), probe }
  }

  mkdirSync(outDir, { recursive: true })
  console.log(`语料 ${entries.length} 首：${entries.map((e) => e.key).join(', ')}`)
  const results = []
  for (const entry of entries) {
    console.log(`\n── ${entry.key}（${entry.label} · ${entry.category}）──`)
    const served = ensureServedAudio(entry)
    const tStep = (label, t0) => console.log(`  · [${entry.key}] ${label} ${((Date.now() - t0) / 1000).toFixed(1)}s`)
    try {
      let t0 = Date.now()
      await newSweepPage()
      entry.sampleSec = entry.sampleSec || ffprobeSec(entry.audioSrc.startsWith('/assets/') ? join(ROOT, 'public', entry.audioSrc) : samplesOf(String(entry.audioSrc)))
      tStep('新页面', t0); t0 = Date.now()
      const videoId = await createWork(entry, served.url)
      tStep('建作品', t0); t0 = Date.now()
      // 每首强制整文档导航 + reload：避免 Vue hash 路由复用上一曲 Drop 实例 / 引擎 iframe，
      // 残留上一曲的 __host / __debugLevel（viper-lyric 首跑即因此「舞台未就绪」）。
      await page.goto(`${DEV_URL}/#/drop/${videoId}`, { waitUntil: 'domcontentloaded' })
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {})
      tStep('导航', t0); t0 = Date.now()
      await waitBuild('classic', 1)
      tStep('建台等待', t0); t0 = Date.now()
      const guard = await guardOf()
      tStep('稳定等待', t0); t0 = Date.now()
      const item = await capture(entry)
      tStep('抽帧', t0); t0 = Date.now()
      item.videoId = videoId
      item.guard = guard
      if (item.guard.disabled) {
        console.log(`  ! ${entry.key} 建台成功但导出被禁用：frostOk=${item.guard.frostOk} reason=${item.guard.frostReason || '—'}`)
      }
      await contactSheet(item)
      if (withExportList.includes(entry.key)) item.export = await exportProbe(entry, item)
      results.push(item)
    } catch (e) {
      let diagText = ''
      try {
        const d = await page.evaluate(() => {
          const t = window.__dropTiming || null
          const ifr = document.querySelector('iframe')
          return {
            route: location.hash,
            hostReady: !!(ifr?.contentWindow?.__host),
            lvReady: !!(ifr?.contentWindow?.__debugLevel),
            mask: !!document.querySelector('.stage-mask'),
            maskText: document.querySelector('.stage-mask')?.textContent?.replace(/\s+/g, ' ').slice(0, 80) || null,
            btnDisabled: (() => { const b = document.querySelector('[data-testid="export-btn"]'); return b ? b.disabled : 'n/a' })(),
            errorText: document.querySelector('.load-error, .error-title, [class*="err"]')?.textContent?.replace(/\s+/g, ' ').slice(0, 120) || null,
            timing: t ? { renderMode: t.renderMode, buildSeq: t.buildSeq, levelVersion: t.levelVersion, stageMs: t.stageMs, buildMs: t.buildMs, onsetsSource: t.onsetsSource, lyricsSource: t.lyricsSource } : null,
            btnFlags: (() => {
              const b = document.querySelector('[data-testid="export-btn"]')
              const st = window.__dropBtnState ? window.__dropBtnState() : null
              if (st) return { disabled: b ? b.disabled : 'n/a', ...st }
              return { disabled: b ? b.disabled : 'n/a', hint: 'no __dropBtnState (page 未注入或非 DEV)' }
            })(),
          }
        })
        diagText = ' | diag=' + JSON.stringify(d)
      } catch { /* 页面已崩，取不到诊断 */ }
      console.warn(`  ✗ ${entry.key} 失败：${e.message}${diagText}`)
      results.push({ entry, error: String(e?.message || e) + diagText })
      // 渲染器/浏览器崩溃：重启浏览器，保证剩余曲目继续跑
      if (/browser has been closed|Target page/i.test(String(e?.message || ''))) {
        try { await browser.close().catch(() => {}) } catch {}
        try { browser = await launchBrowser() } catch {}
        try { await newSweepPage() } catch {}
      }
    } finally {
      served.cleanup()
    }
  }

  // 汇总
  const rows = results.map((r) => {
    if (r.error) return `| ${r.entry.key} | ${r.entry.category} | ${r.entry.label} | — | — | — | — | 失败：${r.error} |`
    const f0 = r.frames[0]
    const avg = (k) => (r.frames.reduce((a, f) => a + f.metrics[k], 0) / r.frames.length).toFixed(1)
    const stds = r.frames.map((f) => f.metrics.std)
    const maxSwing = Math.max(...stds.slice(1)) - Math.min(...stds)
    const first = f0.metrics
    const guard = r.guard ? (r.guard.disabled ? (r.guard.frostOk === false ? `护栏拦截：${(r.guard.frostReason || 'frostGuard 未通过').replace(/\|/g, '/')}` : '按钮禁用') : '通过') : '—'
    return `| ${r.entry.key} | ${r.entry.category} | ${r.entry.label} | ${r.timing.balls} | ${r.timing.hits} | ${first.mean} / ${first.darkRatio} | ${avg('std')} / ${maxSwing.toFixed(1)} | ${guard} | ${r.export ? (r.export.phase || r.export.skipped) : '—'} |`
  }).join('\n')
  const md = `# 真实歌曲 · 经典模式质量回归

- 生成时间：${new Date().toISOString()}
- 语料：${entries.length} 首（${entries.map((e) => e.category).join(' / ')}）
- 口径：经典单球（renderMode=classic），每首起始帧(0%) + ${SAMPLE_US.length} 个固定采样点，只读舞台抽帧，不改拍点/碰撞/物理/引擎
- 说明：mean/color/dark 为全帧像素采样指标（每 13 像素取 1，与夹具同口径）；「首帧 mean/dark」看起始帧可读性；「sd 均值/摆幅」为五帧亮度标准差均值与极差，仅作镜头稳定性的粗略代理，需结合联系表人工判读；导出列为可选探针（--with-export）

## 汇总

| 曲目 | 类别 | 标签 | 球数 | 碰撞 | 首帧 mean/dark | sd 均值/摆幅 | 导出守卫 | 导出 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
${rows}

## 导出守卫判定（建台完成 ≠ 导出可用）

${results.map((r) => {
    if (r.error) return `- ${r.entry.key}：建台失败`
    const g = r.guard
    if (!g) return `- ${r.entry.key}：无 __dropBtnState 诊断`
    return `- ${r.entry.key}：${g.disabled ? `禁用（frostOk=${g.frostOk}${g.frostReason ? `，${g.frostReason}` : ''}${g.exportDisabled ? '，exportDisabled=true' : ''}${g.silentBuilding ? '，silentBuilding=true' : ''}）` : '可用'}`
  }).join('\n')}

## 单帧对照

${results.map((r) => r.error ? `- **${r.entry.key}**（失败）：${r.error}` : `- **${r.entry.key}** · [联系表](./${r.entry.key}/contact-sheet.png) · 帧：[${r.frames.map((f) => `\`${f.file}\``).join('、')}](${r.entry.key})`).join('\n')}

## 关卡摘要与页面异常

${results.map((r) => {
    if (r.error) return `- ${r.entry.key}：无（失败）`
    const t = r.timing
    return `- ${r.entry.key}：level ${t.levelVersion} · ${t.balls} 球 · ${t.hits} 撞（fixed ${t.fixedHits}）· ${t.sections} 段 · 道具 ${Object.entries(t.propCounts).map(([k, v]) => `${k}:${v}`).join(',')} · lyricsOff=${t.lyricsOff}${t.lyricTexts ? ` · 歌词 ${t.lyricTexts.length} 句` : ''}`
  }).join('\n')}
- 页面异常：${pageErrors.length ? pageErrors.slice(0, 10).join(' | ') : '无'}
- 控制台错误：${consoleErrors.length ? consoleErrors.slice(0, 10).join(' | ') : '无'}
`
  writeFileSync(join(outDir, 'report.md'), md)
  writeFileSync(join(outDir, 'index.json'), JSON.stringify({
    generatedAt: new Date().toISOString(), stamp, entries: only, withExport: withExportList,
    results: results.map((r) => ({
      key: r.entry.key, category: r.entry.category, label: r.entry.label, videoId: r.videoId || null,
      error: r.error || null, timing: r.timing || null,
      guard: r.guard || null,
      export: r.export || null,
      frames: (r.frames || []).map((f) => ({ name: f.name, t: f.t, metrics: f.metrics })),
    })),
    pageErrors,
    consoleErrors,
  }, null, 2))
  console.log(`\n✓ 真实歌曲质量回归生成：${outDir}`)
  console.log('  report.md · index.json · ' + results.filter((r) => !r.error).length + ' 首联系表+帧')
} finally {
  await browser?.close().catch(() => {})
  rmSync(QC_DIR, { recursive: true, force: true })
}
