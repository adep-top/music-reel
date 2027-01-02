// 小球坠落（3D 纸墙）端到端验证：需先 bun run dev。
// 断言：①关卡建成（碰撞数 > 0、每段都有碰撞、没有几秒的空墙）；②逐帧画面非空白（抽 4 帧取像素方差）；
//      ③导出走精确帧通道，帧数 = 时长 × fps，成片时长 = 关卡时长（含片头静音垫）；④成片落库可下载。
// 用法：bun run verify:drop            # 全量（主流程 + 六个反证段）
//      FORMAT=webm bun run verify:drop # WebM
//      bun run verify:drop -- --scenario=encode-fail,cancel-leave   # 开发时分场景（主流程恒跑）
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { ensureDemoVideo, currentVisitorId } from './fixture-video.mjs'
import { dropTries } from '../../web/src/render/mdPlan.js'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const outDir = join(ROOT, 'output')
mkdirSync(outDir, { recursive: true })
const FORMAT = (process.env.FORMAT || 'mp4').toLowerCase()
const FPS = 30
const fails = []
const ok = (cond, msg, extra = '') => {
  if (cond) console.log(`✓ ${msg}${extra ? `  ${extra}` : ''}`)
  else { console.log(`✗ ${msg}${extra ? `  ${extra}` : ''}`); fails.push(msg) }
}

// P1（审计）：开发时分场景跑——主流程恒跑，反证段按 --scenario= 逗号列表选择；
// 全量入口（不传）默认全跑，场景集与断言完全不变。多次补上传（upload-fail-twice）
// 验证产物在连续失败后仍可用，只有一次的用例无法覆盖，故全量必须含它。
const ALL_SCENARIOS = ['encode-fail', 'upload-fail', 'upload-fail-twice', 'cancel-leave', 'cancel-overlay', 'multi-ball']
const scenarioArg = process.argv.slice(2).find((a) => a.startsWith('--scenario='))
const SCENARIOS = new Set(scenarioArg ? scenarioArg.slice('--scenario='.length).split(',').map((s) => s.trim()).filter(Boolean) : ALL_SCENARIOS)
if (scenarioArg && SCENARIOS.size === 0) { console.error('✗ --scenario= 至少给一个场景'); process.exit(2) }
const unknown = [...SCENARIOS].filter((s) => !ALL_SCENARIOS.includes(s))
if (unknown.length) { console.error(`✗ 未知场景：${unknown.join(',')}（可选：${ALL_SCENARIOS.join('/')}）`); process.exit(2) }
console.log(`场景选择：${SCENARIOS.size === ALL_SCENARIOS.length ? '全量' : [...SCENARIOS].join('+')}（主流程恒跑）`)

await assertDevServer()
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
const logs = []
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`))
page.on('pageerror', (e) => fails.push(`pageerror: ${e.message}`))
page.on('requestfailed', (r) => logs.push(`[requestfailed] ${r.method()} ${r.url()} ${r.failure()?.errorText || ''}`))
page.on('response', (r) => { if (r.status() >= 400) logs.push(`[response ${r.status()}] ${r.url()}`) })

await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
const VIDEO_ID = process.env.VIDEO_ID || await ensureDemoVideo(page)
const t0 = Date.now()
// P2-53 复核：构建期间持续采样遮罩文本（ready 后遮罩已卸载，事后再读 body 是空断言）
await page.evaluate(() => {
  window.__p253mask = []
  const seen = new Set()
  setInterval(() => {
    const m = document.querySelector('.stage-mask')
    const t = m ? (m.innerText || '').replace(/\s+/g, ' ').trim() : ''
    if (t && !seen.has(t)) { seen.add(t); window.__p253mask.push(t) }
  }, 20)
})
await page.goto(`${DEV_URL}/#/drop/${VIDEO_ID}`, { waitUntil: 'domcontentloaded' })
try {
  await page.waitForFunction(() => {
    const b = document.querySelector('.drop-actions button.btn.primary')
    return !!b && !b.disabled
  }, null, { timeout: 180000 })
} catch (err) {
  console.error('页面未就绪，日志：', logs.slice(-80).join('\n'))
  const state = await page.evaluate(() => ({
    href: location.href,
    ready: document.readyState,
    body: (document.body?.innerText || '').slice(0, 3000),
    dropTiming: window.__dropTiming || null,
  }))
  console.error('页面状态：', JSON.stringify(state, null, 2))
  throw err
}
const buildMs = Date.now() - t0
const timing = await page.evaluate(() => window.__dropTiming || null)
console.log(`关卡：${JSON.stringify(timing)}（建关 ${buildMs}ms）`)

ok(!!timing, '关卡数据已生成（window.__dropTiming）')
ok(timing?.renderMode === 'classic' && timing?.levelVersion === 2 && timing?.balls === 1,
  '默认走 v1 经典效果（renderMode=classic / LEVEL_VERSION=2 / 单球）',
  `mode=${timing?.renderMode} level=${timing?.levelVersion} balls=${timing?.balls}`)
ok(timing && timing.hits >= 8, '碰撞数足够（≥8）', `hits=${timing?.hits}`)
ok(timing && timing.hits / Math.max(1, timing.T1 - timing.T0) >= 1, '碰撞密度 ≥ 1 次/秒', `${(timing?.hits / (timing?.T1 - timing?.T0)).toFixed(2)}/s`)
ok(timing && timing.sections >= 2, '分段方案 ≥ 2 段', `sections=${timing?.sections}`)

// 建台完成但尚未播放：必须直接检查页面自己的画布，不能先由测试手动画帧。
const initialUi = await page.evaluate(() => {
  const canvas = document.querySelector('.stage-canvas')
  const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
  let sum = 0, n = 0
  for (let i = 0; i < pixels.length; i += 4 * 97) { sum += pixels[i] + pixels[i + 1] + pixels[i + 2]; n += 3 }
  const grid = getComputedStyle(document.querySelector('.style-grid'))
  const chip = getComputedStyle(document.querySelector('[data-testid="style-auto"]'))
  const quality = getComputedStyle(document.querySelector('[data-testid="preview-quality-full"]'))
  return { mean: sum / n, grid: grid.display, chipRadius: parseFloat(chip.borderRadius), qualityRadius: parseFloat(quality.borderRadius) }
})
ok(initialUi.mean > 8, '未播放时预览画布显示内容', JSON.stringify(initialUi))
ok(initialUi.grid === 'grid' && initialUi.chipRadius >= 8 && initialUi.qualityRadius >= 8, '拆分组件的模板和预览画质按钮保留样式')

// P2-53：真实进度——版次单调不减、预算 N 取 dropTries 真值、构建期间采样的每条遮罩文本无脏值
const prog = await page.evaluate(() => (window.__dropProgress && window.__dropProgress()) || null)
ok(!!prog, '进度序列已生成（__dropProgress）')
const maskTexts = await page.evaluate(() => window.__p253mask || [])
const dirty = maskTexts.filter((t) => /NaN|undefined|Infinity|-\s?\d+\s*秒/.test(t))
ok(dirty.length === 0, '构建期间遮罩文本无 NaN/undefined/Infinity/负秒', dirty.slice(0, 3).join(' | '))
// ETA 阈值：任何「约还需 X 秒」都必须 X≥1；X=0 就是假 ETA（0 秒比不显更糟）
const etaRe = /约还需\s*(\d+)\s*秒/g
const etaBad = []
for (const t of maskTexts) { let m; while ((m = etaRe.exec(t))) { if (Number(m[1]) < 1) etaBad.push(t) } }
ok(etaBad.length === 0, '遮罩 ETA 只在 ≥1 秒时出现（禁止「约还需 0 秒」）', etaBad.slice(0, 3).join(' | '))
if (prog && timing) {
  const done = prog.log.filter((x) => x.phase === 'done')
  const versions = done.map((x) => x.version + 1)
  const mono = versions.every((v, i) => i === 0 || v >= versions[i - 1])
  ok(mono, '进度版次单调不减', `versions=${versions.join(',')}`)
  const expectTries = dropTries(timing.beats).tries
  ok(prog.tries === expectTries, `预算 N 取 dropTries 真值（N=${prog.tries}，期望 ${expectTries}）`)
  ok(prog.version <= prog.tries, '最终版次不超过预算', `version=${prog.version} tries=${prog.tries}`)
  ok(done.every((x) => Number.isFinite(x.ms) && x.ms >= 0), '单版耗时为有限非负秒级数值')
  // 遮罩序列里至少出现一条「第 n / N 版」，且 N == dropTries(拍数) 真值
  const stageRe = /第\s*(\d+)\s*\/\s*(\d+)\s*版/g
  const stageN = []
  for (const t of maskTexts) { let m; while ((m = stageRe.exec(t))) stageN.push([Number(m[1]), Number(m[2])]) }
  ok(stageN.length > 0, '遮罩序列出现过「第 n / N 版」', stageN.map(([n, N]) => `${n}/${N}`).join(','))
  const nVals = stageN.map(([n]) => n)
  const monoMask = nVals.every((v, i) => i === 0 || v >= nVals[i - 1])
  ok(monoMask, '遮罩序列版次单调不减', nVals.join(','))
  if (stageN.length) ok(stageN.every(([, N]) => N === expectTries), `遮罩 N 与 dropTries 一致（期望 ${expectTries}）`, stageN.map(([, N]) => `${N}`).join(','))
}

// 空墙守卫：按秒扫一遍碰撞，任何 2.6s 内没有任何碰撞都算空墙
const emptyRun = await page.evaluate(() => {
  const lv = document.querySelector('iframe').contentWindow.__debugLevel
  if (!lv) return null
  let worst = 0
  for (let i = 1; i < lv.hits.length; i++) worst = Math.max(worst, lv.hits[i].t - lv.hits[i - 1].t)
  const framed = lv.hits.filter(h => {
    const [cx, cy] = lv.camAt(h.t)
    return Math.abs(h.x - cx) <= 2 && Math.abs(h.y - cy) <= 4
  }).length
  return { worstGap: Math.round(worst * 100) / 100, hits: lv.hits.length, framed }
})
// v3.198：镜头安全范围修正是多球引擎的能力，经典 v1 引擎沿用原生镜头口径，不在此处硬断言；
// 多球段（下方 mb 段）仍按原口径守护。
if (timing?.renderMode === 'multi') {
  ok(emptyRun && emptyRun.framed === emptyRun.hits, '示例曲每次碰撞都在镜头安全范围', `${emptyRun?.framed}/${emptyRun?.hits}`)
} else {
  console.log(`· 经典 v1 引擎沿用原生运镜口径，跳过多球镜头安全范围断言（${emptyRun?.framed}/${emptyRun?.hits}）`)
}
ok(emptyRun && emptyRun.worstGap <= 2.6, '无长时间空墙（相邻碰撞 ≤ 2.6s）', `worstGap=${emptyRun?.worstGap}s`)

// 抽 4 帧：画面非空白（像素标准差 > 6）
const frames = await page.evaluate(async () => {
  const c = document.querySelector('.stage-canvas')
  const g = c.getContext('2d')
  const f = document.querySelector('iframe')
  const host = f.contentWindow.__host
  const lv = f.contentWindow.__debugLevel
  const out = []
  for (const u of [0.05, 0.35, 0.65, 0.92]) {
    const t = lv.T0 + (lv.T1 - lv.T0) * u
    host.draw(t)
    g.drawImage(host.canvas, 0, 0, c.width, c.height)
    const d = g.getImageData(0, 0, c.width, c.height).data
    let sum = 0, sum2 = 0, n = 0
    for (let i = 0; i < d.length; i += 4 * 97) { const v = (d[i] + d[i + 1] + d[i + 2]) / 3; sum += v; sum2 += v * v; n++ }
    const mean = sum / n
    out.push({ u, mean: Math.round(mean), sd: Math.round(Math.sqrt(Math.max(0, sum2 / n - mean * mean))) })
  }
  return out
})
frames.forEach((f) => ok(f.sd > 6, `抽帧画面有内容（${(f.u * 100).toFixed(0)}% 处）`, `mean=${f.mean} sd=${f.sd}`))

// 示例曲首建后还会按人声起音静默重建。排队期间按钮可点，但 onExport 会拒绝本次点击。
// 保留首建的进度与缓存统计，等重建完成再采预览和导出。自选 VIDEO_ID 可能没有人声。
async function waitForDemoPreview(p) {
  await p.waitForFunction(() => {
    const button = document.querySelector('[data-testid=export-btn]')
    return window.__dropTiming?.onsets > 0 && button && !button.disabled
  }, null, { timeout: 180000 })
}
if (!process.env.VIDEO_ID) await waitForDemoPreview(page)

// E-16 / E-16 候选 UI：候选必须来自真实关卡且可人工点选；点选后导出会用该帧。
const cover = { count: 0, selected: false, active: false }
try {
  await page.click('[data-testid=cover-refresh]')
  await page.waitForSelector('[data-testid=cover-candidate]', { timeout: 30000 })
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=cover-candidate]').length > 0, null, { timeout: 30000 })
  cover.count = await page.$$eval('[data-testid=cover-candidate]', els => els.length)
  await page.click('[data-testid=cover-candidate]')
  await page.waitForSelector('[data-testid=cover-selected]', { timeout: 30000 })
  cover.selected = true
  cover.active = await page.$eval('[data-testid=cover-candidate]', el => el.classList.contains('active'))
} catch (err) { cover.err = err.message }
ok(cover.count > 0, '智能封面候选已生成', `count=${cover.count}`)
ok(cover.selected, '可点选封面候选', cover.err || '')
ok(cover.active, '点选后候选高亮', cover.active ? '' : cover.err || '')

// 导出
await page.selectOption('select.fmt', FORMAT)
// P2-58：采样导出全过程的帧数/片数序列与文案（终值对齐报告帧数、片数终值==总数、全程无脏值）
// P2-65：另存 ETA 采样点（frames/total/文案），供「还需约 N 秒」口径断言：样本 <3、进度 <5%、N<1/非有限都不得出现。
await page.evaluate(() => {
  const stageSample = () => {
    const lv = document.querySelector('iframe')?.contentWindow?.__debugLevel
    if (!lv) return null
    const balls = lv.balls || []
    return {
      offsetMs: window.__dropTiming.offsetMs,
      balls: balls.map(b => [b.id, b.band, b.color, b.radius, b.melody, b.exitAt]),
      events: lv.hits.map(h => [h.t, h.ball ?? 0, ...(balls[h.ball ?? 0]?.posAt(h.t) || [])]),
    }
  }
  window.__p258sample = { preview: stageSample(), frames: [], parts: [], texts: [], eta: [], mask: [], ctrlOk: [], sig: [] }
  setInterval(() => {
    const e = window.__dropExport?.()
    const el = document.querySelector('.export-elapsed') || document.querySelector('.export-error')
    const t = el ? (el.innerText || '').replace(/\s+/g, ' ').trim() : ''
    if (e?.phase === 'render' && window.__dropTiming?.size === '1080x1920' && !window.__p258sample.exportStage) {
      window.__p258sample.exportStage = stageSample()
    }
    if (e) {
      window.__p258sample.frames.push(e.frames); window.__p258sample.parts.push(e.parts)
      window.__p258sample.eta.push({ frames: e.frames, total: e.framesTotal, phase: e.phase, text: t })
    }
    if (t) window.__p258sample.texts.push(t)
    // P2-77：导出遮罩可见性 / 控件锁定 / 可见预览画布像素签名（验证成片帧不在预览 canvas 上快速刷帧）
    const mask = document.querySelector('[data-testid=export-mask]')
    if (mask) {
      window.__p258sample.mask.push((mask.innerText || '').replace(/\s+/g, ' ').trim())
      const play = document.querySelector('[data-testid=play-btn]')
      const seek = document.querySelector('.drop-side .seek')
      const side = document.querySelector('.drop-side')
      window.__p258sample.ctrlOk.push({
        playDisabled: !!(play && play.disabled),
        seekDisabled: !!(seek && seek.disabled),
        sideLocked: !!(side && side.classList.contains('locked')),
        anim: !!mask.querySelector('.em-ring, .em-bar i'),
        cancel: !!mask.querySelector('[data-testid=cancel-export-overlay]'),
      })
      const c = document.querySelector('.stage-canvas')
      if (c && c.width && c.height) {
        try {
          if (!window.__p258sigTmp) { const tmp = document.createElement('canvas'); tmp.width = 16; tmp.height = 16; window.__p258sigTmp = tmp }
          const tmp = window.__p258sigTmp
          const g = tmp.getContext('2d', { willReadFrequently: true })
          g.drawImage(c, 0, 0, 16, 16)
          const d = g.getImageData(0, 0, 16, 16).data
          let h = 0
          for (let i = 0; i < d.length; i += 4) h = (h * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) >>> 0
          window.__p258sample.sig.push(h)
        } catch { /* 采样失败不影响导出 */ }
      }
    }
  }, 100)
})
// P2-65：ETA 采样随 100ms 进度 tick 一起采；编码全程约 20–30s，ETA 窗口（>5% 帧、样本 ≥3）内样本足够。
// 不在此挂 CDP CPU 限速：本机实测 rate=8 会把主线程饿死导致编码挂起（600s 超时）；限速反证走 output/p265/evidence.mjs --phase=eta 单独跑。
const tExp = Date.now()
await page.click('.drop-actions button.btn.primary')
await page.waitForFunction(() => !!document.querySelector('a[download]') || /导出失败/.test(document.body.textContent || ''), null, { timeout: 600000 })
const expSec = +((Date.now() - tExp) / 1000).toFixed(1)
const fail = await page.evaluate(() => /导出失败[^\n]{0,80}/.exec(document.body.textContent || '')?.[0] || '')
ok(!fail, '导出成功', fail || `${expSec}s`)

const got = await page.evaluate(async () => {
  const a = document.querySelector('a[download]')
  if (!a) return null
  const blob = await (await fetch(a.href)).blob()
  const buf = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  const CH = 0x8000
  for (let i = 0; i < buf.length; i += CH) s += String.fromCharCode.apply(null, buf.subarray(i, i + CH))
  return { name: a.download, type: blob.type, size: blob.size, b64: btoa(s) }
})
if (got) {
  const ext = (got.name.split('.').pop() || FORMAT).toLowerCase()
  const file = join(outDir, `drop.${ext}`)
  writeFileSync(file, Buffer.from(got.b64, 'base64'))
  ok(got.size > 200 * 1024, '成片体积合理（>200KB）', `${(got.size / 1048576).toFixed(2)}MiB · ${file}`)
  const expectFrames = Math.round((timing.T1 - timing.T0) * FPS)
  const log = logs.filter((l) => l.includes('[export]')).join(' | ')
  ok(/webcodecs|精确帧/.test(log), '走精确帧通道（WebCodecs）', log.slice(0, 120))
  const m = /(\d+) 帧 @ 30fps/.exec(log)
  if (m) ok(Math.abs(Number(m[1]) - expectFrames) <= 2, '帧数 = 关卡时长 × 30fps', `${m[1]} / ${expectFrames}`)
  ok(expSec < (timing.T1 - timing.T0) * 1.2, '导出耗时不超过成片时长', `${expSec}s < ${((timing.T1 - timing.T0) * 1.2).toFixed(1)}s`)

  // 成片自检报告：导出后必须随成片给一份可追溯快照（md + json 同源）
  const rep = await page.evaluate(() => window.__dropReport?.() || null)
  ok(!!rep && !!rep.markdown && !!rep.json, '导出后生成自检报告（__dropReport）', rep ? `verdict=${rep.verdict}` : 'null')
  if (rep) {
    ok(rep.json.export.frames > 0 && Math.abs(rep.json.export.frames - expectFrames) <= 2,
      '报告里的帧数与关卡时长一致', `${rep.json.export.frames} / ${expectFrames}`)
    ok(rep.json.export.bytes === got.size, '报告记录的体积 = 实际成片体积', `${rep.json.export.bytes}`)
    ok(/吸附/.test(rep.markdown) && /\d+\/\d+ 字/.test(rep.markdown) && /全局相位/.test(rep.markdown) && !/NaN|undefined/.test(rep.markdown),
      '报告正文含对位数字且无 NaN', `${rep.markdown.length}B`)
    ok(rep.verdict === 'ok' || rep.issues.some((i) => i.level === 'warn'), '结论与告警自洽（ok 时不得有 warn 项）')
  }
  const btns = await page.evaluate(() => ({
    card: !!document.querySelector('[data-testid=export-report]'),
    n: document.querySelectorAll('[data-testid=export-report] button').length,
  }))
  ok(btns.card && btns.n >= 2, '报告卡与下载按钮出现在页面', `buttons=${btns.n}`)

  // E-17 作品版本管理：导出后状态标签必须是「已导出」，改一次编排后必须变成「有未导出的修改」。
  // 先等导出/上传链路落定（phase=done），否则读到的可能是 upload 完成前的旧状态（仍 draft）。
  await page.waitForFunction(() => {
    const e = window.__dropExport?.()
    return !!e && ['done', 'error', 'cancelled'].includes(e.phase)
  }, null, { timeout: 600000 }).catch(() => {})
  {
    const state = await page.evaluate(() => {
      const el = document.querySelector('[data-testid=export-state]')
      return { text: (el?.innerText || '').trim(), key: el?.className || '' }
    })
    ok(state.text === '已导出', '导出成功后版本状态显示「已导出」', state.text)
    const undoBtn = await page.$('[data-testid=undo-btn]')
    ok(!!undoBtn, '撤销入口存在')
    // 改一次编排（换画风）后，状态必须变成「有未导出的修改」，撤销后应回到「已导出」。
    await page.evaluate(() => {
      const btn = document.querySelector('[data-testid=style-moon]')
      if (btn) btn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid=export-state]')
      return (el?.innerText || '').trim() === '有未导出的修改'
    }, null, { timeout: 30000 }).catch(() => {})
    const after = await page.evaluate(() => (document.querySelector('[data-testid=export-state]')?.innerText || '').trim())
    ok(after === '有未导出的修改', '导出后改编排 → 提示「有未导出的修改」', after)
    // 等版本记录 timer（700ms）把改动前快照压进历史后，撤销按钮才可用。
    await page.waitForFunction(() => {
      const btn = document.querySelector('[data-testid=undo-btn]')
      return !!btn && !btn.disabled
    }, null, { timeout: 10000 }).catch(() => {})
    const undoState = await page.evaluate(async () => {
      const btn = document.querySelector('[data-testid=undo-btn]')
      if (!btn || btn.disabled) return { clicked: false, state: (document.querySelector('[data-testid=export-state]')?.innerText || '').trim() }
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      // 撤销后等版本基线更新 + cfgWrites flush + rebuild 完成，再读状态。
      await new Promise(r => setTimeout(r, 3000))
      return { clicked: true, state: (document.querySelector('[data-testid=export-state]')?.innerText || '').trim() }
    })
    ok(undoState.clicked && undoState.state === '已导出', '撤销后回到「已导出」', JSON.stringify(undoState))
    // 撤销只回放编排，不改拍点与碰撞数量
    const hitsAfter = await page.evaluate(() => window.__dropTiming?.hits)
    ok(hitsAfter === timing.hits, '撤销后碰撞数量不变', `${hitsAfter} / ${timing.hits}`)
  }

  // P2-64：导出登记成功后当前会话必须立刻出「分享」入口（登记响应的作品行要回写本地）。
  // 修复前实测：服务端 resultUrl/coverUrl 已就位，但 v-if="video?.resultUrl" 仍按上传前的空值判隐藏，
  // 作者出片后当场找不到分享按钮、刷新才出现（P1-1）。这条断言就是守那个回归。
  // 注意：上面的 a[download] 在编码完成、上传开始前就挂上了（成片失败也能本地下载），
  // 所以必须先等上传落定再断言，否则测的只是「上传还没结束」这个中间态。
  const settled = await page.waitForFunction(() => {
    const e = window.__dropExport?.()
    return !!e && ['done', 'error', 'cancelled'].includes(e.phase)
  }, null, { timeout: 600000 }).then(() => true).catch(() => false)
  const settleObs = await page.evaluate(() => window.__dropExport?.() || null)
  ok(settled && settleObs?.phase === 'done' && !settleObs?.lastError,
    '导出登记落定（上传完成、无错误）', `phase=${settleObs?.phase} lastError=${settleObs?.lastError || ''}`)
  const shareBtn = await page.$('[data-testid=export-report] [data-testid=share-entry]')
  ok(!!shareBtn, '导出后当前会话即出现「分享」入口（不需刷新页面）', shareBtn ? '' : '未找到 [data-testid=share-entry]')
  if (shareBtn) {
    await shareBtn.click()
    await page.waitForSelector('.modal-mask .share-card', { timeout: 15000 }).catch(() => {})
    let dlg = await page.evaluate(() => document.querySelector('.modal-mask .share-card')?.innerText.replace(/\s+/g, ' ').trim() || '')
    if (/开启分享/.test(dlg)) {
      await page.click('.modal-mask .share-card .modal-actions button.btn.primary')
      await page.waitForFunction(
        () => /链接已开启/.test(document.querySelector('.modal-mask .share-card')?.innerText || ''),
        null, { timeout: 20000 }).catch(() => {})
      dlg = await page.evaluate(() => document.querySelector('.modal-mask .share-card')?.innerText.replace(/\s+/g, ' ').trim() || '')
    }
    ok(/链接已开启/.test(dlg) && /\/api\/share\//.test(dlg), '分享入口可用：弹层给出可分享链接', dlg.slice(0, 80))
    // P2-65 ③ 同源时长常驻断言：打开刚生成的分享页，chips 秒数必须与本次成片时长同源同次计算。
    // 单文件分支等 <video> loadedmetadata 比对 video.duration；分片分支页面按设计不挂播放器（part0 不当完整成片），
    // 回落比对自检报告里的成片 durationMs（同一次导出落库值）；两分支都不得带「约」。
    const shareCode = /\/api\/share\/([A-HJKMNP-Z2-9]{8})/.exec(dlg)?.[1]
    if (shareCode) {
      const sp = await browser.newPage()
      await sp.goto(`${DEV_URL}/api/share/${shareCode}`, { waitUntil: 'domcontentloaded' })
      await sp.waitForFunction(() => {
        const v = document.querySelector('video')
        return !v || (v.readyState >= 1 && Number.isFinite(v.duration) && v.duration > 0)
      }, null, { timeout: 20000 })
      const shareMeta = await sp.evaluate(() => {
        const v = document.querySelector('video')
        const body = document.body.innerText
        const sec = [...body.matchAll(/(\d+)\s*秒/g)].map((m) => Number(m[1]))
        return { hasVideo: !!v, videoDuration: v ? v.duration : null, chipSec: sec.length ? sec[sec.length - 1] : null, approx: /约\s*\d+\s*秒/.test(body), body: body.slice(0, 120) }
      })
      const reportSec = rep ? Math.round((rep.json.export.durationMs || 0) / 1000) : null
      const expectSec = shareMeta.hasVideo ? Math.round(shareMeta.videoDuration) : reportSec
      ok(expectSec != null && shareMeta.chipSec === expectSec,
        '分享页 chips 秒数 == 本次成片时长（同源同次计算）',
        shareMeta.hasVideo ? `video=${shareMeta.videoDuration.toFixed(2)}s chips=${shareMeta.chipSec}` : `分片无播放器，报告 durationMs=${reportSec}s chips=${shareMeta.chipSec}`)
      ok(!shareMeta.approx, '成片分支 chips 不带「约」', shareMeta.body)
      await sp.close()
    }
    // 关掉弹层（点遮罩空白处），不影响后续断言
    await page.mouse.click(6, 6)
    await page.waitForSelector('.modal-mask .share-card', { state: 'detached', timeout: 5000 }).catch(() => {})
  }

  // P2-58 观测：编码/上传各一次、帧数终值对齐报告、片数终值==总数、序列单调不减、文案无脏值
  const obs = await page.evaluate(() => window.__dropExport?.() || null)
  const sample = await page.evaluate(() => window.__p258sample || { frames: [], parts: [], texts: [] })
  ok(sample.preview?.events.length === timing.hits && JSON.stringify(sample.preview) === JSON.stringify(sample.exportStage),
    '预览与高清导出逐拍属主、位置、球色、退场及相位一致', `${sample.exportStage?.events.length} 撞`)
  ok(!!obs, '导出观测已生成（__dropExport）')
  ok(obs.encodeRuns === 1, '编码只跑了一次（encodeRuns=1）', `encodeRuns=${obs.encodeRuns}`)
  ok(obs.uploadRuns === 1, '上传只跑了一次（uploadRuns=1）', `uploadRuns=${obs.uploadRuns}`)
  ok(obs.cancelled === false, '本次导出未被取消', `cancelled=${obs.cancelled}`)
  ok(!obs.lastError, '主路径无错误记录', `lastError=${obs.lastError}`)
  if (rep) {
    ok(obs.framesTotal === rep.json.export.frames, '观测帧数终值 == 报告实际帧数', `obs=${obs.framesTotal} report=${rep.json.export.frames}`)
  }
  const frameMono = sample.frames.every((v, i) => i === 0 || v >= sample.frames[i - 1])
  ok(frameMono, '编码帧数序列单调不减', `last=${sample.frames.slice(-3).join(',')}`)
  if (sample.frames.length) ok(sample.frames[sample.frames.length - 1] === (rep?.json.export.frames || obs.framesTotal), '帧数终值对齐成片')
  const partMono = sample.parts.every((v, i) => i === 0 || v >= sample.parts[i - 1])
  ok(partMono, '上传片数序列单调不减', `last=${sample.parts.slice(-3).join(',')}`)
  const dirtyText = sample.texts.filter((t) => /NaN|undefined|Infinity/.test(t))
  ok(dirtyText.length === 0, '导出全程文案无 NaN/undefined/Infinity', dirtyText.slice(0, 3).join(' | '))

  // P2-65 编码 ETA 常驻断言（exportHint 序列，真实文案「还需约 N 秒」；旧正则「约还需」匹配的是建台遮罩，编码行永远命中不了）
  const etaRe = /还需约\s*(\d+)\s*秒/
  const etaHits = sample.eta
    .map((s, i) => { const m = etaRe.exec(s.text || ''); return m ? { i, n: Number(m[1]), frames: s.frames, total: s.total, text: s.text } : null })
    .filter(Boolean)
  ok(etaHits.length > 0, '编码过程至少出现一条 ETA「还需约 N 秒」', `hits=${etaHits.length}`)
  const etaEarly = etaHits.filter((h) => h.i < 3)
  const etaLow = etaHits.filter((h) => h.total > 0 && h.frames / h.total < 0.05)
  const etaBadVal = etaHits.filter((h) => !Number.isFinite(h.n) || h.n < 1)
  ok(etaEarly.length === 0, '前 3 个采样点（样本不足）不显 ETA', etaEarly.map((h) => `#${h.i}:${h.text}`).join(' | '))
  ok(etaLow.length === 0, '进度 <5% 前不显 ETA', etaLow.map((h) => `#${h.i} ${h.frames}/${h.total}`).join(' | '))
  ok(etaBadVal.length === 0, 'ETA 无 NaN/Infinity/负数/约 0 秒', etaBadVal.map((h) => h.text).join(' | '))
  const etaDirty = sample.texts.filter((t) => /NaN|Infinity|-\s?\d+\s*秒|还需约\s*0\s*秒/.test(t))
  ok(etaDirty.length === 0, 'ETA 文案无脏值（NaN/Infinity/负秒/约 0 秒）', etaDirty.slice(0, 3).join(' | '))

  // P2-77：导出/生成中遮罩（含动画、阶段标题、取消入口）+ 控制锁定 + 可见预览不快速刷帧
  const p76mask = sample.mask || []
  ok(p76mask.length > 0, '导出期间预览区显示生成中遮罩（export-mask）', `samples=${p76mask.length}`)
  ok(p76mask.some((t) => /正在逐帧渲染成片|正在上传成片|正在准备高清渲染舞台|正在预检画面/.test(t)), '导出遮罩展示真实阶段标题', p76mask[0]?.slice(0, 60) || '')
  ok(!p76mask.some((t) => /NaN|undefined|Infinity/.test(t)), '导出遮罩文案无 NaN/undefined/Infinity', p76mask.filter((t) => /NaN|undefined|Infinity/.test(t)).slice(0, 2).join(' | '))
  const p76ctrl = sample.ctrlOk || []
  ok(p76ctrl.length > 0 && p76ctrl.every((c) => c.playDisabled && c.seekDisabled && c.sideLocked),
    '导出期间播放/进度条禁用且侧栏锁定', JSON.stringify(p76ctrl[0] || null))
  ok(p76ctrl.every((c) => c.anim && c.cancel), '导出遮罩带加载动画与「取消生成」入口', JSON.stringify(p76ctrl[0] || null))
  const p76sig = sample.sig || []
  let p76sigChanges = 0
  for (let i = 1; i < p76sig.length; i++) if (p76sig[i] !== p76sig[i - 1]) p76sigChanges++
  ok(p76sig.length >= 10 && p76sigChanges <= 4,
    '导出期间可见预览画面不快速刷帧（成片帧画在离屏画布）', `samples=${p76sig.length} changes=${p76sigChanges}`)

  // 成片不是静帧：抽 3 个时间点比字节（时间单位/原点换算错了就会整条片子卡在同一帧）
  try {
    const total = timing.T1 - timing.T0
    const shots = [0.15, 0.5, 0.85].map((u, i) => {
      const f = join(outDir, `drop-shot-${i}.png`)
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', (total * u).toFixed(2), '-i', file, '-frames:v', '1', f])
      return readFileSync(f)
    })
    shots.forEach((b, i) => rmSync(join(outDir, `drop-shot-${i}.png`), { force: true }))
    const same = shots[0].equals(shots[1]) && shots[1].equals(shots[2])
    ok(!same, '成片逐帧在动（三个时间点画面不同）', shots.map((b) => `${b.length}B`).join(' / '))
  } catch (err) {
    console.log(`· 跳过静帧检查（ffmpeg 不可用：${err.message.split('\n')[0]}）`)
  }
}

// 成片已落库：下载链接在「上传成片」开始前就挂上了（保证上传失败也能下载），
// 所以这里必须等上传真正结束（resultUrl 出现或超时），不能再拿到下载链接就立刻查库——
// 否则大文件（30s 成片分片 10+ 片）会在上传途中被判成「没落库」。
const tUp = Date.now()
const saved = await page.evaluate(async (id) => {
  const vid = localStorage.getItem('music-reel-visitor-id') || ''
  const deadline = Date.now() + 180000
  let last = { status: '', resultUrl: false, cover: false }
  while (Date.now() < deadline) {
    const r = await fetch('/api/videos?id=' + encodeURIComponent(id), { headers: { 'x-visitor-id': vid } }).then((x) => x.json())
    const v = r.video || r
    last = { status: v?.status || '', resultUrl: !!v?.resultUrl, cover: !!v?.coverUrl }
    if (last.resultUrl) return last
    await new Promise((res) => setTimeout(res, 500))
  }
  return last
}, VIDEO_ID)
ok(saved.resultUrl, '成片已保存到作品库（resultUrl）', `status=${saved.status} · 等待 ${((Date.now() - tUp) / 1000).toFixed(1)}s`)

// 上传落库后再读片数终值（早于此刻读到的是中途快照，不构成终值断言）
const obsFinal = await page.evaluate(() => window.__dropExport?.() || null)
ok(obsFinal?.partsTotal > 0, '上传走了分片/直传通道（partsTotal>0）', `partsTotal=${obsFinal?.partsTotal}`)
ok(obsFinal?.parts === obsFinal?.partsTotal, '上传片数终值 == 分片总数', `${obsFinal?.parts}/${obsFinal?.partsTotal}`)
ok(obsFinal?.uploadRuns === 1, '落库路径上传只跑了一次', `uploadRuns=${obsFinal?.uploadRuns}`)

// ---------- P2-57 服务端布局缓存：跨上下文 server-cache 命中 / 归属隔离 / 服务端不可用回落 ----------
const visitorA = await currentVisitorId(page)
const firstTiming = timing
ok(firstTiming?.layoutSource === 'build', '首建未命中任何缓存（layoutSource=build）', `source=${firstTiming?.layoutSource}`)
ok(firstTiming?.layoutServer?.read === 'miss' || firstTiming?.layoutServer?.read === 'skip', '首建服务端读为未命中/跳过', `read=${firstTiming?.layoutServer?.read}`)

// 1) 全新 browser context（只写 A 的 visitor id，不含任何 mr-drop-layout: 键）→ 服务端缓存命中
const ctx2 = await browser.newContext()
const p2 = await ctx2.newPage({ viewport: { width: 1440, height: 960 } })
p2.on('pageerror', (e) => fails.push(`server-cache pageerror: ${e.message}`))
await p2.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
await p2.evaluate((id) => { localStorage.clear(); localStorage.setItem('music-reel-visitor-id', id) }, visitorA)
await p2.goto(`${DEV_URL}/#/drop/${VIDEO_ID}`, { waitUntil: 'domcontentloaded' })
await p2.waitForFunction(() => { const b = document.querySelector('.drop-actions button.btn.primary'); return !!b && !b.disabled }, null, { timeout: 180000 })
const t2 = await p2.evaluate(() => window.__dropTiming || null)
ok(t2?.layoutSource === 'server-cache', '全新上下文二次进入 → 服务端缓存命中（server-cache）', `source=${t2?.layoutSource}`)
ok(t2?.layoutServer?.read === 'hit', '服务端读命中', `read=${t2?.layoutServer?.read} readMs=${t2?.layoutServer?.readMs}ms`)
ok(t2?.seed === firstTiming.seed, '二次进入 seed 与首建一致', `seed=${t2?.seed} / ${firstTiming.seed}`)
ok(t2?.layoutVersion === firstTiming.layoutVersion, '二次进入锁版号与首建一致', `version=${t2?.layoutVersion} / ${firstTiming.layoutVersion}`)
ok(t2?.hits === firstTiming.hits, '二次进入 hits 逐字段相等', `hits=${t2?.hits} / ${firstTiming.hits}`)
// P2-57 缓存作用语义断言（不受 iframe/GL 冷启动噪声影响）：命中走锁版 → locked=true、只跑一版、跳过 seed 比选。
// 注意：短曲首建可能早停即 1 版，此时 used 不构成「缓存省版数」对比，只如实打印 t1/t2，不写成省了版数。
const b1 = firstTiming.levelBuild
const b2 = t2.levelBuild
ok(b2?.locked === true, '命中走 plan.lockVersion（levelBuild.locked=true）', `locked=${b2?.locked}`)
ok(b2?.used === 1, '命中只跑一版（levelBuild.used=1）', `t2 used=${b2?.used} / t1 used=${b1?.used}`)
if (b1 && b1.used > 1) {
  ok(b2.used < b1.used, '命中版数搜索少于首建', `used=${b2.used} < ${b1.used}`)
} else {
  console.log(`· 首建 used=${b1?.used}（早停即 1 版），used 不构成缓存省版数对比，如实记录 t1=${b1?.used} / t2=${b2?.used}`)
}
ok(t2.pickMs === 0, '命中跳过候选 seed 比选（pickMs=0）', `pickMs=${t2.pickMs}`)
ok(Number.isFinite(firstTiming.pickMs) && firstTiming.pickMs > 0, '首建跑过候选 seed 比选（pickMs>0）', `pickMs=${firstTiming.pickMs}`)
ok(Number.isFinite(t2?.buildMs) && t2.buildMs < firstTiming.buildMs, `二次进入 buildMs 低于首建（${t2?.buildMs}ms < ${firstTiming.buildMs}ms）`)

// 2) 隔离反例：另一访客 B 读不到 A 的 entry（带 videoId → 404/未命中；不带 videoId → owner 不匹配未命中）
const isoB = await p2.evaluate(async ({ key, vid }) => {
  const bId = 'v_iso_b_' + Math.random().toString(16).slice(2, 10)
  const h = { 'x-visitor-id': bId }
  const r1 = await fetch(`/api/layouts?key=${encodeURIComponent(key)}&videoId=${encodeURIComponent(vid)}`, { headers: h })
    .then(async (x) => ({ status: x.status, body: await x.json().catch(() => null) }))
  const r2 = await fetch(`/api/layouts?key=${encodeURIComponent('mr-drop-layout:v_iso_b_other:v1:1:1:1:30000:h')}`, { headers: h })
    .then(async (x) => ({ status: x.status, body: await x.json().catch(() => null) }))
  return { r1, r2 }
}, { key: t2.layoutCacheKey || '', vid: VIDEO_ID })
ok(isoB.r1.body?.hit === false || isoB.r1.status === 404 || isoB.r1.body?.error, 'B 带 videoId 读 A 的布局 → 404/未命中', `status=${isoB.r1.status} ${JSON.stringify(isoB.r1.body).slice(0, 120)}`)
ok(isoB.r1.body?.entry == null, 'B 响应不含 A 的 entry（不跨访客读）')
ok(isoB.r2.body?.hit === false && isoB.r2.body?.entry == null, 'B 用自己的键也读不到（owner 不匹配）')

// 2b) PUT 不得抢他人行：fp 兜底键（不含作品 id、与 owner 无关）撞键时，后来者不得覆盖原 owner 的行。
//     A 先写 seed=2 → B 再写 seed=4 必须被拒（409 OWNED_BY_OTHER）→ A 读回 seed 仍为 2，B 读不到。
const OWN_KEY = `mr-drop-layout:fp:3:9:30000:p257-${Date.now().toString(36)}`
const own = await p2.evaluate(async ({ key, vid, aId }) => {
  const bId = 'v_iso_b_' + Math.random().toString(16).slice(2, 10)
  const hA = { 'content-type': 'application/json', 'x-visitor-id': aId }
  const hB = { 'content-type': 'application/json', 'x-visitor-id': bId }
  const payload = (seed) => JSON.stringify({
    key, seed, version: 1, levelVersion: 1, configHash: 'p257own',
    hits: 81, violations: 0, buildMs: 100,
  })
  const call = (path, method, headers, body) =>
    fetch('/api/layouts' + path, { method, headers, body })
      .then(async (x) => ({ status: x.status, body: await x.json().catch(() => null) }))
  const aPut = await call('', 'PUT', hA, payload(2))
  const bPut = await call('', 'PUT', hB, payload(4))
  const aGet = await call(`?key=${encodeURIComponent(key)}`, 'GET', hA)
  const bGet = await call(`?key=${encodeURIComponent(key)}`, 'GET', hB)
  const bPutOwned = await call('', 'PUT', hB, JSON.stringify({
    key, videoId: vid, seed: 4, version: 1, levelVersion: 1, configHash: 'p257own',
  }))
  return { aPut, bPut, aGet, bGet, bPutOwned }
}, { key: OWN_KEY, vid: VIDEO_ID, aId: visitorA })
ok(own.aPut.body?.ok === true, 'A 首写该布局键成功', `status=${own.aPut.status}`)
ok(own.bPut.status === 409 || own.bPut.body?.ok === false, 'B 撞键 PUT 被拒（不抢他人行 OWNED_BY_OTHER）', `status=${own.bPut.status} ${JSON.stringify(own.bPut.body).slice(0, 100)}`)
ok(own.aGet.body?.hit === true && own.aGet.body?.entry?.seed === 2, 'A 读回仍是自己的 seed=2（行未被 B 改写）', `seed=${own.aGet.body?.entry?.seed}`)
ok(own.bGet.body?.hit === false && own.bGet.body?.entry == null, 'B 读不到 A 的布局行')
ok(own.bPutOwned.status === 404, 'B 拿 A 的 videoId PUT → 404（归属校验与读同口径）', `status=${own.bPutOwned.status}`)
await ctx2.close()

// 3) 服务端不可用反例：拦断 /api/layouts → 建台仍成功（hits>0），read=fail，不报错不白屏
const ctx3 = await browser.newContext()
const p3 = await ctx3.newPage({ viewport: { width: 1440, height: 960 } })
p3.on('pageerror', (e) => fails.push(`failover pageerror: ${e.message}`))
await p3.route('**/api/layouts**', (route) => route.abort())
await p3.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
const vid3 = await ensureDemoVideo(p3)
await p3.goto(`${DEV_URL}/#/drop/${vid3}`, { waitUntil: 'domcontentloaded' })
await p3.waitForFunction(() => { const b = document.querySelector('.drop-actions button.btn.primary'); return !!b && !b.disabled }, null, { timeout: 180000 })
const t3 = await p3.evaluate(() => window.__dropTiming || null)
ok(t3?.hits > 0, '布局服务不可用：建台仍成功（hits>0）', `hits=${t3?.hits}`)
ok(t3?.layoutServer?.read === 'fail', '服务端读失败被记录 read=fail（静默回落本地重建）', `read=${t3?.layoutServer?.read}`)
ok(Number.isFinite(t3?.buildMs), '不可用路径建台耗时有限（未挂死）', `buildMs=${t3?.buildMs}ms`)
await ctx3.close()

// ---------- P2-58 导出可感知 + 可恢复：四条反证 ----------
async function openReadyDrop() {
  const ctx = await browser.newContext()
  const p = await ctx.newPage({ viewport: { width: 1440, height: 960 } })
  p.on('pageerror', (e) => fails.push(`p258 pageerror: ${e.message}`))
  await p.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  const vid = await ensureDemoVideo(p)
  await p.goto(`${DEV_URL}/#/drop/${vid}`, { waitUntil: 'domcontentloaded' })
  await waitForDemoPreview(p)
  return { ctx, p, vid }
}
async function savedResultUrl(p, vid) {
  return p.evaluate(async (id) => {
    const visitor = localStorage.getItem('music-reel-visitor-id') || ''
    const r = await fetch('/api/videos?id=' + encodeURIComponent(id), { headers: { 'x-visitor-id': visitor } }).then((x) => x.json())
    const v = r.video || r
    return { status: v?.status || '', resultUrl: !!v?.resultUrl }
  }, vid)
}

// 先等产品侧失败真信号（catch 分支同步写入的 error.kind / 终态 phase），再断言面板可见。
// 比纯 waitForSelector 更严格：error.kind 非空证明本轮 catch 分支确实跑过并回填了 exportError，
// 而不是命中上一轮残留 / 未被正确卸载的旧面板；元素可见性只是其后 DOM  consequence。
async function waitExportFailure(p, { timeout = 180000 } = {}) {
  await p.waitForFunction(() => {
    const e = window.__dropExport?.()
    return !!e && !!e.error?.kind && ['error', 'cancelled'].includes(e.phase || '')
  }, null, { timeout })
  await p.waitForSelector('[data-testid=export-error]', { timeout: 5000 })
}

// 反证①：强制编码失败 → 可读归因 + 重试入口，编码只跑一次
if (SCENARIOS.has('encode-fail')) {
const c1 = await openReadyDrop()
await c1.p.evaluate(() => { window.__FORCE_ENCODE_FAIL__ = true })
await c1.p.click('.drop-actions button.btn.primary')
await waitExportFailure(c1.p, { timeout: 120000 })
const e1 = await c1.p.evaluate(() => ({
  ...(window.__dropExport?.() || {}),
  ui: {
    title: document.querySelector('[data-testid=export-error] .err-title')?.innerText || '',
    reason: document.querySelector('[data-testid=export-error] .err')?.innerText || '',
    retry: !!document.querySelector('[data-testid=retry-export-btn]'),
  },
}))
ok(!!e1.ui.title && !!e1.ui.reason, '编码失败 → 可读归因面板', e1.ui.title)
ok(e1.ui.retry, '失败后出现重试入口')
ok(e1.encodeRuns === 1, '编码失败只跑一次（encodeRuns=1）', `encodeRuns=${e1.encodeRuns}`)
ok(!!e1.lastError, '失败码进入折叠诊断（lastError 非空）', `lastError=${e1.lastError}`)
await c1.ctx.close()
}

// 反证②：上传途中断网 → 超时/网络可读归因，保留编码产物；恢复网络后重试只补上传（encodeRuns 不变）
if (SCENARIOS.has('upload-fail')) {
const c2 = await openReadyDrop()
await c2.p.route('**/api/videos/**', (route) => route.abort())
await c2.p.click('.drop-actions button.btn.primary')
await waitExportFailure(c2.p)
const e2a = await c2.p.evaluate(() => window.__dropExport?.() || null)
ok(e2a?.error?.retryUpload === true, '上传失败保留编码产物（重试只补上传）', `retryUpload=${e2a?.error?.retryUpload} kind=${e2a?.error?.kind}`)
ok(e2a?.encodeRuns === 1, '断网前编码只跑一次', `encodeRuns=${e2a?.encodeRuns}`)
ok(/网络|超时|不可用|失败/.test(e2a?.error?.reason || ''), '失败归因可读（非技术码直出）', e2a?.error?.reason || '')
// 恢复网络 → 点「只重试上传」→ 等成片落库
await c2.p.unroute('**/api/videos/**')
await c2.p.click('[data-testid=retry-export-btn]')
await c2.p.waitForFunction(async (id) => {
  const visitor = localStorage.getItem('music-reel-visitor-id') || ''
  const r = await fetch('/api/videos?id=' + encodeURIComponent(id), { headers: { 'x-visitor-id': visitor } }).then((x) => x.json())
  return !!(r.video || r)?.resultUrl
}, c2.vid, { timeout: 180000 })
const e2b = await c2.p.evaluate(() => window.__dropExport?.() || null)
ok(e2b?.encodeRuns === 1, '重试只补上传、未重编码（encodeRuns 仍=1）', `encodeRuns=${e2b?.encodeRuns} uploadRuns=${e2b?.uploadRuns}`)
await c2.ctx.close()
}

// 反证②b：连续两次补上传失败 → 第三次成功；两次失败之间编码产物与本地下载链接都保留（「只补上传」不是一次性的）
if (SCENARIOS.has('upload-fail-twice')) {
const c4 = await openReadyDrop()
await c4.p.route('**/api/videos/**', (route) => route.abort())
await c4.p.click('.drop-actions button.btn.primary')
await waitExportFailure(c4.p)
const e4a = await c4.p.evaluate(() => ({ ...(window.__dropExport?.() || {}), dl: !!document.querySelector('a[download]') }))
ok(e4a.encodeRuns === 1, '第一次失败前编码只跑一次', `encodeRuns=${e4a.encodeRuns}`)
ok(e4a.uploadRuns === 1, '第一次补上传失败（uploadRuns=1）', `uploadRuns=${e4a.uploadRuns}`)
ok(e4a.dl, '第一次失败后本地下载链接仍在（产物未被丢弃）')
ok(e4a.error?.retryUpload === true, '第一次失败保留产物、可继续只补上传', `retryUpload=${e4a.error?.retryUpload}`)
// 第二次补上传仍失败
await c4.p.click('[data-testid=retry-export-btn]')
await waitExportFailure(c4.p)
const e4b = await c4.p.evaluate(() => ({ ...(window.__dropExport?.() || {}), dl: !!document.querySelector('a[download]') }))
ok(e4b.encodeRuns === 1, '第二次失败前仍未重编码', `encodeRuns=${e4b.encodeRuns}`)
ok(e4b.uploadRuns === 2, '第二次补上传失败（uploadRuns=2）', `uploadRuns=${e4b.uploadRuns}`)
ok(e4b.dl, '第二次失败后本地下载链接仍在（产物未被丢弃）')
ok(e4b.error?.retryUpload === true, '第二次失败仍保留产物、可继续只补上传', `retryUpload=${e4b.error?.retryUpload}`)
// 恢复网络 → 第三次补上传成功
await c4.p.unroute('**/api/videos/**')
await c4.p.click('[data-testid=retry-export-btn]')
await c4.p.waitForFunction(async (id) => {
  const visitor = localStorage.getItem('music-reel-visitor-id') || ''
  const r = await fetch('/api/videos?id=' + encodeURIComponent(id), { headers: { 'x-visitor-id': visitor } }).then((x) => x.json())
  return !!(r.video || r)?.resultUrl
}, c4.vid, { timeout: 180000 })
const e4c = await c4.p.evaluate(() => ({ ...(window.__dropExport?.() || {}), dl: !!document.querySelector('a[download]') }))
ok(e4c.encodeRuns === 1, '第三次成功后编码仍只跑一次（encodeRuns=1）', `encodeRuns=${e4c.encodeRuns}`)
ok(e4c.uploadRuns === 3, '上传共跑三次（uploadRuns=3，前两次失败 + 第三次成功）', `uploadRuns=${e4c.uploadRuns}`)
ok(e4c.dl, '成功后本地下载链接仍在')
await c4.ctx.close()
}

// 反证③④：在途切路由被拦下（leave-mask）；放弃并离开即取消，不产生已导出记录、不留孤儿成片
if (SCENARIOS.has('cancel-leave')) {
const c3 = await openReadyDrop()
await c3.p.click('.drop-actions button.btn.primary')
await c3.p.waitForSelector('.export-elapsed', { timeout: 60000 })
await c3.p.evaluate(() => {
  const a = document.querySelector('a[href*="gallery"]')
  if (a) a.click(); else location.hash = '#/gallery'
})
await c3.p.waitForSelector('[data-testid=leave-mask]', { timeout: 5000 })
const nav = await c3.p.evaluate(() => ({ hash: location.hash, onDrop: /#\/drop\//.test(location.hash) }))
ok(nav.onDrop, '在途切路由被拦，仍停留在纸墙页', `hash=${nav.hash}`)
await c3.p.waitForTimeout(300) // 遮罩按钮挂载/事件绑定完成后再点（与真实用户操作间隔一致）
await c3.p.click('[data-testid=leave-mask] .leave-box button.ghost')
await c3.p.waitForFunction(() => (window.__dropExport?.() || {}).cancelled === true, null, { timeout: 30000 })
const e3 = await c3.p.evaluate(() => window.__dropExport?.() || null)
ok(e3?.cancelled === true, '放弃并离开后进入取消态', `cancelled=${e3?.cancelled}`)
const e3ui = await c3.p.evaluate(() => ({
  reason: document.querySelector('[data-testid=export-error] .err')?.innerText || '',
  hint: document.querySelector('.export-elapsed')?.innerText || '',
}))
ok(/临时分片|临时对象|不会合成|不登记/.test(`${e3ui.reason} ${e3ui.hint}`), '取消提示写明已上传临时分片的去向（不合成/不登记/服务端临时对象）', `${e3ui.reason} ${e3ui.hint}`)
const orphan3 = await savedResultUrl(c3.p, c3.vid)
ok(!orphan3.resultUrl, '取消后无「已导出」记录、无孤儿成片', `status=${orphan3.status} resultUrl=${orphan3.resultUrl}`)
await c3.ctx.close()
}

// P2-77 反证：遮罩内「取消生成」按钮在编码中可直接取消（不用先点回作品库再放弃），取消后不登记成片
if (SCENARIOS.has('cancel-overlay')) {
const c5 = await openReadyDrop()
await c5.p.click('.drop-actions button.btn.primary')
await c5.p.waitForSelector('[data-testid=export-mask]', { timeout: 30000 })
await c5.p.waitForFunction(() => (window.__dropExport?.() || {}).framesTotal > 0, null, { timeout: 60000 })
await c5.p.click('[data-testid=cancel-export-overlay]')
await c5.p.waitForFunction(() => {
  const e = window.__dropExport?.() || {}
  return !document.querySelector('[data-testid=export-mask]') && !['precheck', 'prepare', 'render', 'upload'].includes(e.phase || '')
}, null, { timeout: 60000 })
const e5 = await c5.p.evaluate(() => window.__dropExport?.() || null)
const orphan5 = await savedResultUrl(c5.p, c5.vid)
ok(e5?.phase === 'cancelled', '遮罩内取消生成 → 进入取消态', `phase=${e5?.phase} cancelled=${e5?.cancelled}`)
ok(!orphan5.resultUrl, '遮罩内取消后不登记成片', `status=${orphan5.status} resultUrl=${orphan5.resultUrl}`)
await c5.ctx.close()
}

// ---------- P2-78 多球分球：观测字段 / 一音一球 / 改球数与换策略真重建 / 缓存键隔离 ----------
if (SCENARIOS.has('multi-ball')) {
const mb = await openReadyDrop()
// v3.198：多球是显式可选特性，先切到 multi 模式再验分球链路（经典默认路径见首段断言）
await mb.p.click('[data-testid=render-mode-multi]')
await mb.p.waitForFunction(() => {
  const b = document.querySelector('[data-testid=export-btn]')
  return window.__dropTiming?.renderMode === 'multi' && window.__dropTiming?.hits > 0 && !!b && !b.disabled
}, null, { timeout: 90000 })
const mb0 = await mb.p.evaluate(() => window.__dropTiming || null)
const sumBalls = (t) => (t?.perBall || []).reduce((a, b) => a + (b.hits || 0), 0)
ok(mb0 && Number.isInteger(mb0.balls) && mb0.balls >= 1, '观测 __dropTiming.balls 为整数 ≥1', `balls=${mb0?.balls}`)
ok(mb0 && Number.isInteger(mb0.ballsAuto) && mb0.ballsAuto >= 1, '观测 __dropTiming.ballsAuto 有效', `ballsAuto=${mb0?.ballsAuto}`)
ok(mb0 && (mb0.split === 'bands' || mb0.split === 'count'), '观测 __dropTiming.split 合法', `split=${mb0?.split}`)
ok(mb0 && Array.isArray(mb0.perBall) && mb0.perBall.length === mb0.balls && sumBalls(mb0) === mb0.hits,
  '一音一球：Σ perBall.hits == hits', `${sumBalls(mb0)} vs ${mb0?.hits}`)
ok(mb0 && Array.isArray(mb0.bandsShare) && Number.isFinite(mb0.bandFlipRate ?? 0), '观测 bandsShare / bandFlipRate 存在')
await mb.p.click('[data-testid=split-count]')
await mb.p.waitForFunction(() => window.__dropTiming?.split === 'count', null, { timeout: 60000 })
await mb.p.click('[data-testid=balls-3]')
await mb.p.waitForFunction(() => window.__dropTiming?.split === 'count' && window.__dropTiming?.balls === 3, null, { timeout: 60000 })
const mb1 = await mb.p.evaluate(() => window.__dropTiming || null)
ok(mb1.buildSeq >= mb0.buildSeq + 2, '换策略 + 改球数触发真重建', `buildSeq ${mb0.buildSeq} → ${mb1.buildSeq}`)
ok(mb1.hits === mb0.hits && sumBalls(mb1) === mb1.hits, '改球数不丢音、不重复撞', `${sumBalls(mb1)} vs ${mb1.hits}`)
// 防旧布局缓存套用：split/balls 进指纹后，刷新恢复 count-3 且命中新键（不回退 bands 布局）
await mb.p.waitForTimeout(900)
await mb.p.reload({ waitUntil: 'domcontentloaded' })
await mb.p.waitForFunction(() => {
  const b = document.querySelector('.drop-actions button.btn.primary')
  return !!b && !b.disabled && window.__dropTiming?.hits > 0
}, null, { timeout: 180000 })
const mb2 = await mb.p.evaluate(() => window.__dropTiming || null)
ok(mb2.split === 'count' && mb2.balls === 3, '刷新后保持 split=count / balls=3（键隔离生效）', `split=${mb2.split} balls=${mb2.balls} source=${mb2.layoutSource}`)
ok(mb2.hits === mb0.hits && sumBalls(mb2) === mb2.hits, '缓存命中路径仍一音一球', `${sumBalls(mb2)} vs ${mb2.hits}`)
await mb.p.click('[data-testid=split-auto]')
await mb.p.waitForFunction(() => window.__dropTiming?.split === 'bands', null, { timeout: 60000 })
const mb3 = await mb.p.evaluate(() => window.__dropTiming || null)
ok(mb3.hits === mb0.hits && sumBalls(mb3) === mb3.hits, '切回按声部不丢音、不重复撞', `${sumBalls(mb3)} vs ${mb3.hits}`)
ok(mb2.layoutSource === 'local-cache' && mb2.levelBuild.locked && mb2.bandsSource === 'cache',
  '刷新数量档命中新键锁版，歌曲复用声部缓存', mb2.layoutSource)
const mainBand = mb3.perBall.find(b => b.melody)?.band
ok(Number.isInteger(mainBand) && mb3.balls > 1, '夹具有主球与其他球')
const reloadSplit = async () => {
  await mb.p.reload({ waitUntil: 'domcontentloaded' })
  await mb.p.waitForFunction(() => window.__dropTiming?.hits > 0 &&
    document.querySelector('[data-testid=split-auto]')?.disabled === false, null, { timeout: 90000 })
  return mb.p.evaluate(() => window.__dropTiming)
}
if (Number.isInteger(mainBand) && mb3.balls > 1) {
  const savedBand = mb.p.waitForResponse(r => r.url().includes('/api/videos') && r.request().method() === 'PUT' &&
    r.request().postDataJSON()?.config?.drop?.disabledBands?.includes(mainBand) && r.ok())
  await mb.p.click(`[data-testid=band-${mainBand}]`)
  await mb.p.waitForFunction(seq => window.__dropTiming?.buildSeq > seq, mb3.buildSeq, { timeout: 60000 })
  await savedBand
  const restored = await reloadSplit()
  ok(restored.split === 'bands' && restored.layoutSource === 'local-cache' && restored.levelBuild.locked &&
    restored.layoutCacheKey !== mb2.layoutCacheKey && restored.perBall.every(b => !b.melody && b.band !== mainBand) &&
    restored.hits === mb0.hits && sumBalls(restored) === mb0.hits &&
    await mb.p.getAttribute(`[data-testid=band-${mainBand}]`, 'aria-pressed') === 'false',
    '禁用主带后刷新锁定独立布局，禁用状态和逐球合计正确')
}
// 等长换拍让旧缓存失效。拦截回写只应影响下次加载，解码失败才应回退数量档。
await mb.p.route('**/api/songs?*', async route => {
  const response = await route.fetch()
  const json = await response.json()
  json.song.rhythm.beats = json.song.rhythm.beats.map(t => t + 1)
  await route.fulfill({ response, json })
})
let writes = 0
await mb.p.route('**/api/songs/bands', route => { writes++; return route.fulfill({ status: 500, json: { error: 'TEST' } }) })
const moved = await reloadSplit()
ok(writes > 0 && moved.bandsSource === 'computed' && moved.split === 'bands' && moved.layoutSource === 'build' &&
  moved.hits === mb0.hits, '等长换拍重算声部并重建布局，回写失败仍按声部')
await mb.p.route('**/assets/audio/piano-slow-fast.m4a*', route => route.abort())
const fallback = await reloadSplit()
ok(fallback.split === 'count' && fallback.balls === 3 && fallback.hits === mb0.hits &&
  await mb.p.isVisible('[data-testid=split-fallback-note]') &&
  (await mb.p.textContent('[data-testid=split-current]')).includes('3 颗球 · 按数量'),
  '声部分析失败后界面与计划同步回退数量档，保留手选球数与全部碰撞')
await mb.ctx.close()
}

await browser.close()
console.log(`\n${fails.length ? `✗ 失败 ${fails.length} 项：${fails.join(' / ')}` : '✓ 全部通过'}`)
process.exit(fails.length ? 1 : 0)
