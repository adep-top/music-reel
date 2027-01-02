// 小球坠落「对位校准台」端到端验证（需先 bun run dev）。
// 覆盖本轮对标 GordenSun/marble-drop-mv 的五件事：
//   ①全局相位滑杆只改渲染时刻、不重建关卡（同一舞台时间的两帧像素必须一致）
//   ②人声门控的逐字吸附（起音数 > 0，吸附统计回填）
//   ③波形拖拽逐句微调（松手重建，lineShifts 生效且歌词行真的挪了）
//   ④分段方案编辑（墙色/道具/节奏，改过的段 auto:false）
//   ⑤渲染前抽帧预检（7 帧非空白 + 首尾帧差）+ 安全区叠加 + butterchurn 氛围底
//   ⑥歌词导入（LRC 粘贴）与恢复；lrclib 检索（联网，可用 SKIP_NET=1 跳过）
//   ⑦分段覆盖按时间锚点：段落边界移动后墙色不串段（v3.25）
//   ⑧一键自动对位（歌词→起音→相位→吸附→预检）+ A/B 试听（v3.25）
//   ⑨起音表缓存：刷新命中 songs.onsets_json，不下载整段音频也能画波形（v3.25）
// 用法：bun run verify:drop:calib
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { ensureDemoVideo } from './fixture-video.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const outDir = join(ROOT, 'output', 'calib')
mkdirSync(outDir, { recursive: true })
const fails = []
const ok = (cond, msg, extra = '') => {
  if (cond) console.log(`✓ ${msg}${extra ? `  ${extra}` : ''}`)
  else { console.log(`✗ ${msg}${extra ? `  ${extra}` : ''}`); fails.push(msg) }
}
const SKIP_NET = process.env.SKIP_NET === '1'

await assertDevServer()
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })

await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
const VIDEO_ID = process.env.VIDEO_ID || await ensureDemoVideo(page)
await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
await page.evaluate((id) => { location.hash = `#/drop/${id}` }, VIDEO_ID)
await page.waitForFunction(() => {
  const b = document.querySelector('.drop-actions button.btn.primary')
  return !!b && !b.disabled && window.__dropTiming
}, null, { timeout: 180000 })

const hashStage = () => page.evaluate(() => {
  const c = document.querySelector('.stage-canvas')
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
  let h = 0, sum = 0
  for (let i = 0; i < d.length; i += 4) {
    sum += d[i] + d[i + 1] * 3 + d[i + 2] * 7
    if ((i & 4095) === 0) h = (h * 31 + d[i]) % 2147483647
  }
  return { h, sum }
})
const setSeek = (v) => page.evaluate((v) => {
  const el = document.querySelectorAll('input.seek')[0]
  // 测试用连续 seek 值构造完全相同的舞台时刻，避免整数滑杆量化误差。
  el.step = 'any'
  el.value = String(v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}, v)
const setOffset = (ms) => page.evaluate((ms) => {
  const el = document.querySelectorAll('input.seek')[1]
  el.value = String(ms)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}, ms)
const timing = () => page.evaluate(() => window.__dropTiming || null)
const clickText = (txt, sel = 'button') => page.evaluate(({ txt, sel }) => {
  const el = [...document.querySelectorAll(sel)].find((e) => (e.textContent || '').trim().includes(txt))
  if (!el) return false
  el.click()
  return true
}, { txt, sel })
const waitBuild = async (prev, timeout = 90000) => {
  await page.waitForFunction((prev) => (window.__dropTiming?.buildSeq || 0) > prev, prev, { timeout, polling: 120 })
  return timing()
}

// 先等人声分析 + 首次吸附重建全部落定，否则下面「不重建」的断言会被后台重建打断
await page.waitForFunction(() => {
  const t = window.__dropTiming
  return t && t.onsets > 0 && t.snapped > 0
}, null, { timeout: 120000, polling: 200 })
await page.waitForTimeout(1500)
const seqSettled = (await timing()).buildSeq

// ── ① 全局相位只改渲染时刻：同一舞台时间 → 同一画面，且不重建 ─────────────
const t0 = await timing()
const span = t0.T1 - t0.T0
console.log(`关卡：T0=${t0.T0}s T1=${t0.T1}s span=${span.toFixed(2)}s lyrics=${t0.lyrics} hits=${t0.hits}`)
const seekV = 320
const offMs = 250
const steps = offMs / span // seek 单位为千分之一，250ms 对应 offMs/span
ok(offMs > 0 && offMs <= 300, '相位偏移量落在滑杆范围内', `${offMs}ms`)
await setSeek(seekV - steps)
await page.waitForTimeout(120)
const frameShifted = await hashStage()
const beforeSeq = (await timing()).buildSeq
await setOffset(offMs)
await page.waitForTimeout(80)
await setSeek(seekV)
await page.waitForTimeout(120)
const frameAtOffset = await hashStage()
const afterTiming = await timing()
ok(afterTiming.buildSeq === beforeSeq && beforeSeq === seqSettled,
  '拖相位滑杆不重建关卡（零延迟）', `buildSeq=${beforeSeq}→${afterTiming.buildSeq}`)
// 连续 seek 构造同一舞台时刻，避免整数 seek 与整数毫秒相位之间最多 0.5ms 的
// 量化误差被运动场景放大；保留浮点渲染容差及相位归零的反证。
const relDiffA = (a, b) => Math.abs(a - b) / Math.max(1, Math.abs(b))
const SAME_FRAME_TOL = 1e-5
ok(relDiffA(frameShifted.sum, frameAtOffset.sum) <= SAME_FRAME_TOL,
  '相位 +N 与提前 N 播放同一帧（渲染时刻换算正确，亚像素舍入容差内）',
  `${frameShifted.sum} vs ${frameAtOffset.sum} Δrel=${relDiffA(frameShifted.sum, frameAtOffset.sum).toExponential(2)}`)
await setOffset(0)
await page.waitForTimeout(120)
const frameNoOffset = await hashStage()
ok(relDiffA(frameNoOffset.sum, frameAtOffset.sum) > SAME_FRAME_TOL, '相位变化真的换了画面', `${frameNoOffset.sum} vs ${frameAtOffset.sum} Δrel=${relDiffA(frameNoOffset.sum, frameAtOffset.sum).toExponential(2)}`)
await setOffset(0)

// ── ② 人声门控吸附 ────────────────────────────────────────────────
await page.waitForFunction(() => (window.__dropTiming?.onsets || 0) > 0, null, { timeout: 90000, polling: 200 })
const vocalTiming = await timing()
ok(vocalTiming.onsets >= 20, '人声起音已提取（≥20 个）', `onsets=${vocalTiming.onsets}`)
ok(vocalTiming.snapped >= 0 && vocalTiming.snapped <= 999, '吸附统计已回填', `snapped=${vocalTiming.snapped}`)
const alignText = await page.evaluate(() => {
  const el = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes('相位与对位校准'))
  return el ? el.textContent.replace(/\s+/g, ' ').slice(0, 160) : ''
})
ok(/吸附\s*\d+\/\d+\s*字/.test(alignText) || /人声起音 \d+ 个/.test(alignText), '校准台显示人声统计', alignText.slice(0, 80))

// ── ③ 波形拖拽逐句微调 ────────────────────────────────────────────
const dragInfo = await page.evaluate(() => {
  const t = window.__dropTiming
  const lines = window.__dropData?.lyrics?.lines || []
  const k = lines.findIndex((l) => l.t0 > t.T0 + 0.5 && l.t0 < t.T1 - 2)
  if (k < 0) return null
  const el = document.querySelector('.wave')
  el.scrollIntoView({ block: 'center' })
  const wave = el.getBoundingClientRect()
  const x01 = (lines[k].t0 - t.T0) / (t.T1 - t.T0)
  return { k, t0: lines[k].t0, x: wave.left + x01 * wave.width, y: wave.top + wave.height * 0.4, w: wave.width }
})
ok(!!dragInfo, '找到可拖的歌词行', dragInfo ? `第 ${dragInfo.k + 1} 句 @ ${dragInfo.t0.toFixed(2)}s` : '')
if (dragInfo) {
  const seqBeforeDrag = (await timing()).buildSeq
  const dx = dragInfo.w * (0.35 / span)     // 往右拖 0.35s
  await page.mouse.move(dragInfo.x, dragInfo.y)
  await page.mouse.down()
  await page.mouse.move(dragInfo.x + dx * 0.5, dragInfo.y, { steps: 4 })
  await page.mouse.move(dragInfo.x + dx, dragInfo.y, { steps: 4 })
  await page.mouse.up()
  const afterDrag = await waitBuild(seqBeforeDrag)
  ok(afterDrag.lineShifts >= 1, '松手后重建，逐句微调写入', `lineShifts=${afterDrag.lineShifts}`)
  const moved = await page.evaluate((k) => {
    const l = window.__dropData?.lyrics?.lines?.[k]
    return l ? l.t0 : null
  }, dragInfo.k)
  ok(moved !== null && Math.abs(moved - dragInfo.t0 - 0.35) < 0.12, '这一句真的往后挪了约 0.35s',
    `${dragInfo.t0.toFixed(3)} → ${Number(moved).toFixed(3)}`)
}

// ── ④ 分段方案编辑（墙色 / 节奏 → auto:false）──────────────────────
const seqBeforeEdit = (await timing()).buildSeq
const edited = await page.evaluate(() => {
  const color = document.querySelector('.secs input[type=color]')
  if (!color) return false
  color.value = '#123456'
  color.dispatchEvent(new Event('change', { bubbles: true }))
  return true
})
ok(edited, '分段表里有墙色编辑控件')
if (edited) {
  await waitBuild(seqBeforeEdit)
  const sec = await page.evaluate(() => {
    const s = window.__dropData?.plan?.sections?.[0]
    return s ? { wall: s.wall, auto: s.auto, density: s.density || 'auto' } : null
  })
  ok(sec && sec.wall === '#123456', '第一段墙色改成 #123456', JSON.stringify(sec))
  ok(sec && sec.auto === false, '改过的段标 auto:false', JSON.stringify(sec))
  const badge = await page.evaluate(() => !!document.querySelector('.secs .badge'))
  ok(badge, '分段表出现「手动」徽标')
}

// ── ④b 分段覆盖按时间锚点（段落边界移动后不串段）─────────────────
{
  const plan = await page.evaluate(() => {
    const secs = window.__dropData?.plan?.sections || []
    return { n: secs.length, text: secs[1]?.text || '', t: secs[1]?.t || 0 }
  })
  ok(plan.n >= 2, '关卡至少两段（便于验证锚点寻址）', `sections=${plan.n}`)
  if (plan.n >= 2) {
    const seqA = (await timing()).buildSeq
    const painted = await page.evaluate(() => {
      const colors = document.querySelectorAll('.secs input[type=color]')
      if (colors.length < 2) return false
      colors[1].value = '#654321'
      colors[1].dispatchEvent(new Event('change', { bubbles: true }))
      return true
    })
    ok(painted, '第二段可改墙色')
    await waitBuild(seqA)
    const paintedSec = await page.evaluate(() => {
      const s = window.__dropData?.plan?.sections?.[1]
      return s ? { wall: s.wall, auto: s.auto, text: s.text, t: s.t } : null
    })
    ok(paintedSec && paintedSec.wall === '#654321' && paintedSec.auto === false,
      '第二段墙色生效并标手动', JSON.stringify(paintedSec))

    // 把该段第一句往后拖 1.2s：段落起点跟着漂，手动墙色必须仍跟着这一段（而不是按下标串到别段）
    const spot = await page.evaluate(() => {
      const secs = window.__dropData?.plan?.sections || []
      const t = window.__dropTiming
      const sec = secs[1]
      if (!sec) return null
      const lines = window.__dropData?.lyrics?.lines || []
      const k = lines.findIndex((l) => l.t0 >= sec.t - 0.01)
      if (k < 0) return null
      const wave = document.querySelector('.wave').getBoundingClientRect()
      const x01 = (lines[k].t0 - t.T0) / (t.T1 - t.T0)
      // 用「这句歌词的文本」标识要跟住的那一段（段文本可能是拼接，空段文本会撞车）
      return { k, text: sec.text, lineText: lines[k].text, t: sec.t, x: wave.left + x01 * wave.width, y: wave.top + wave.height * 0.4, w: wave.width }
    })
    if (spot) {
      const seqB = (await timing()).buildSeq
      const dx = spot.w * (1.2 / span)
      await page.mouse.move(spot.x, spot.y)
      await page.mouse.down()
      await page.mouse.move(spot.x + dx * 0.5, spot.y, { steps: 5 })
      await page.mouse.move(spot.x + dx, spot.y, { steps: 5 })
      await page.mouse.up()
      const movedTiming = await waitBuild(seqB)
      const after = await page.evaluate(() => (window.__dropData?.plan?.sections || []).map((x) => ({ t: x.t, wall: x.wall, auto: x.auto })))
      // 按「时间段」找回原来那一段（段文本不随 plan 下发，且段落数/下标都可能变）
      const same = after.find((x) => Math.abs(x.t - spot.t) <= 4)
      ok(!!same, '段落边界移动后仍能按时间找回该段', `sections=${after.length} t=${after.map((x) => x.t).join(',')}`)
      ok(same && same.wall === '#654321' && same.auto === false,
        '段落边界移动后手动墙色仍跟随该段（按时间锚点寻址）', same ? `t ${spot.t}→${same.t} wall=${same.wall}` : '')
      ok(after[0].wall !== '#654321', '没有串到第一段上', `sec0=${after[0]?.wall}`)
      ok(movedTiming.lostEdits === 0, '没有产生失效的手动设置', `lostEdits=${movedTiming.lostEdits}`)
    }
  }
}

// ── ④c 一键自动对位 + A/B 试听 ───────────────────────────────────
{
  const clicked = await page.evaluate(() => {
    const b = document.querySelector('[data-testid=auto-align]')
    if (!b) return false
    b.click()
    return true
  })
  ok(clicked, '相位卡里有「一键自动对位」按钮')
  if (clicked) {
    const got = await page.waitForFunction(() => {
      const a = window.__dropAuto && window.__dropAuto()
      return a && a.report ? a.report : false
    }, null, { timeout: 180000, polling: 250 }).then((h) => h.jsonValue()).catch(() => null)
    ok(!!got, '自动对位产出报告', got ? `offset=${got.offsetMs}ms snapped=${got.snapped}/${got.total}` : 'timeout')
    if (got) {
      const tAuto = await timing()
      ok(Math.abs(tAuto.offsetMs - got.offsetMs) <= 1, '相位按建议值套用', `${tAuto.offsetMs} vs ${got.offsetMs}`)
      ok(tAuto.snap === true, '吸附已自动开启')
      ok(got.snapped > 0, '自动对位完成逐字吸附', `${got.snapped}/${got.total} · 低置信 ${got.lowConfidence}`)
      ok(got.blank === 0, '自动对位顺带跑完预检（无空白帧）', `blank=${got.blank} loopDiff=${got.loopDiff}`)
      const report = await page.evaluate(() => document.querySelector('.report')?.textContent.replace(/\s+/g, ' ') || '')
      ok(/相位/.test(report) && /吸附/.test(report), '页面展示对位报告', report.slice(0, 70))

      const abBefore = await page.evaluate(() => window.__dropAuto().abRuns)
      await clickText('A/B 试听')
      const abDone = await page.waitForFunction((before) => {
        const a = window.__dropAuto && window.__dropAuto()
        return a && a.abRuns > before ? { runs: a.abRuns } : false
      }, abBefore, { timeout: 40000, polling: 200 }).then((h) => h.jsonValue()).catch(() => null)
      ok(!!abDone, 'A/B 试听跑完两遍（原相位 → 对齐后）', `runs=${abDone?.runs}`)
      const tAb = await timing()
      ok(Math.abs(tAb.offsetMs - got.offsetMs) <= 1, 'A/B 结束后相位回到对齐后的值', `${tAb.offsetMs}ms`)
    }
  }
}

// ── ⑤ 预检 / 安全区 / 氛围底 ──────────────────────────────────────
const safeCount = await page.evaluate(() => document.querySelectorAll('.stage-box .safe').length)
ok(safeCount === 2, '舞台叠加了上 8% / 下 20% 安全区',
  await page.evaluate(() => [...document.querySelectorAll('.stage-box .safe')].map((e) => e.className).join('|')))

await clickText('抽 7 帧')
await page.waitForFunction(() => document.querySelectorAll('.thumbs figure').length >= 7, null, { timeout: 60000 })
const pc = await page.evaluate(() => ({
  n: document.querySelectorAll('.thumbs figure').length,
  bad: document.querySelectorAll('.thumbs figure.bad').length,
  loop: /首尾帧差\s*(\d+)/.exec(document.querySelector('.drop-side').textContent)?.[1] || '',
}))
ok(pc.n === 7 && pc.bad === 0, '预检抽 7 帧且没有空白帧', `n=${pc.n} bad=${pc.bad}`)
ok(pc.loop !== '', '预检给出首尾帧差', `loopDiff=${pc.loop}`)

await clickText('氛围底')
// P1（审计）：删掉 2.5s 固定预热——直接等「氛围底开启且逐帧在渲染」的联合条件
// （canvas.on + __ambientFrames>20，即原固定等待想等到的状态），最多 30s；超时干净断言失败（不崩栈）
let ambientReady = true
try {
  await page.waitForFunction(() => {
    const c = document.querySelector('canvas.ambient')
    return !!(c && c.classList.contains('on') && (window.__ambientFrames || 0) > 20)
  }, null, { timeout: 30000 })
} catch { ambientReady = false }
const ambient = await page.evaluate(() => {
  const c = document.querySelector('canvas.ambient')
  if (!c) return { on: false }
  return { on: c.classList.contains('on'), frames: window.__ambientFrames || 0, hasGL: !!c.getContext('webgl2') }
})
ok(ambientReady && ambient.on, '氛围底已开启（canvas 进入 on 状态）', JSON.stringify(ambient))
ok(ambientReady && ambient.frames > 20, '氛围底逐帧在渲染（butterchurn 未停摆）', `frames=${ambient.frames}`)
await clickText('氛围底')

// ── ⑥ 歌词导入 / lrclib 检索 ──────────────────────────────────────
const seqBeforeLyrics = (await timing()).buildSeq
await clickText('换歌词 / 自动获取')
await page.waitForTimeout(200)
const pasted = await page.evaluate(() => {
  const ta = document.querySelector('.lyric-panel textarea')
  if (!ta) return false
  const lrc = ['[00:01.00]第一句测试歌词', '[00:05.50]第二句测试歌词', '[00:09.00]第三句测试歌词', '[00:13.00]第四句测试歌词', '[00:17.00]第五句测试歌词'].join('\n')
  ta.value = lrc
  ta.dispatchEvent(new Event('input', { bubbles: true }))
  return true
})
ok(pasted, '歌词面板有粘贴框')
if (pasted) {
  await clickText('导入文本')
  const afterImport = await waitBuild(seqBeforeLyrics)
  ok(afterImport.lyrics === 5, 'LRC 导入后关卡只有 5 句歌词', `lyrics=${afterImport.lyrics}`)
  const firstLine = await page.evaluate(() => window.__dropData?.lyrics?.lines?.[0]?.text || '')
  ok(/第一句测试歌词/.test(firstLine), '导入的第一句真的上了墙', firstLine)
  // 恢复歌曲歌词
  const seqRestore = (await timing()).buildSeq
  await clickText('换歌词 / 自动获取')
  await page.waitForTimeout(150)
  await clickText('恢复歌曲歌词')
  const restored = await waitBuild(seqRestore)
  const firstRestored = await page.evaluate(() => window.__dropData?.lyrics?.lines?.[0]?.text || '')
  ok(restored.lyrics >= 1 && !/第一句测试歌词/.test(firstRestored), '能恢复歌曲自带歌词',
    `lyrics=${restored.lyrics} first=${firstRestored}`)
}

if (!SKIP_NET) {
  await clickText('换歌词 / 自动获取')
  await page.waitForTimeout(200)
  await page.evaluate(() => {
    const inp = document.querySelector('.lyric-panel input.txt')
    if (!inp) return
    inp.value = '晴天'
    inp.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await clickText('lrclib 检索')
  const got = await page.waitForFunction(() => {
    const items = document.querySelectorAll('.results li').length
    const err = document.querySelector('.lyric-panel .err')?.textContent || ''
    return items > 0 ? { items } : (err ? { err } : false)
  }, null, { timeout: 40000 }).then((h) => h.jsonValue()).catch(() => ({ items: 0, err: 'timeout' }))
  ok(got.items >= 1, 'lrclib 免 key 检索返回结果（浏览器直连 CORS 可用）', `results=${got.items} ${got.err || ''}`)
}

// ── ⑦ 配置持久化：刷新后逐句微调 / 分段编辑还在 ──────────────────
// （前面导入歌词时把逐句微调清空过，这里再拖一次，验证写入后端后刷新还在）
const pre = (await timing()).buildSeq
const again = await page.evaluate(() => {
  const t = window.__dropTiming
  const lines = window.__dropData?.lyrics?.lines || []
  const k = lines.findIndex((l) => l.t0 > t.T0 + 0.5 && l.t0 < t.T1 - 2)
  if (k < 0) return null
  const wave = document.querySelector('.wave').getBoundingClientRect()
  return { x: wave.left + ((lines[k].t0 - t.T0) / (t.T1 - t.T0)) * wave.width, y: wave.top + wave.height * 0.4, w: wave.width }
})
if (again) {
  const dx = again.w * (0.3 / span)
  // P1（审计）：监听响应先于触发——等 700ms 防抖保存的 PUT 响应落定（最多 8s），
  // 不靠固定 1.2s 猜防抖结束；PUT 没来按 timeout 记，恢复后仍缺失由刷新后断言兜住
  const saved = new Promise((resolve) => {
    const timer = setTimeout(() => resolve('timeout-no-put'), 8000)
    const handler = (r) => {
      if (r.request().method() === 'PUT' && /\/api\/videos\/[^/?#]+$/.test(r.url())) {
        clearTimeout(timer); page.off('response', handler); resolve(r.status())
      }
    }
    page.on('response', handler)
  })
  await page.mouse.move(again.x, again.y)
  await page.mouse.down()
  await page.mouse.move(again.x + dx, again.y, { steps: 6 })
  await page.mouse.up()
  await waitBuild(pre)
  console.log(`  防抖保存 PUT 响应：${await saved}`)
} else {
  await page.waitForTimeout(300) // 本段无拖拽：无待落库保存，轻量间隔后刷新
}
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForFunction(() => !!window.__dropTiming, null, { timeout: 180000, polling: 200 })
const restored2 = await page.evaluate(() => ({
  t: window.__dropTiming,
  wall: window.__dropData?.plan?.sections?.[0]?.wall || '',
  auto: window.__dropData?.plan?.sections?.[0]?.auto,
}))
ok(restored2.t.lineShifts >= 1, '刷新后逐句微调仍在（config.drop 持久化）', `lineShifts=${restored2.t.lineShifts}`)
ok(restored2.wall === '#123456' && restored2.auto === false, '刷新后分段墙色与手动标记仍在', JSON.stringify({ wall: restored2.wall, auto: restored2.auto }))

// ── ⑨ 起音表缓存：命中 songs.onsets_json（不下载整段音频、波形缩略随缓存回来）──
await page.waitForFunction(() => (window.__dropTiming?.onsets || 0) > 0, null, { timeout: 120000, polling: 200 })
const cacheInfo = await page.evaluate(() => ({
  source: window.__dropTiming.onsetsSource,
  fetches: window.__dropTiming.audioFetches,
  ms: window.__dropTiming.analyzeVocalMs,
  peaks: window.__dropTiming.peaks,
  onsets: window.__dropTiming.onsets,
}))
ok(cacheInfo.source === 'cache', '刷新后起音命中 songs.onsets_json 缓存', JSON.stringify(cacheInfo))
ok(cacheInfo.fetches === 0, '命中缓存不再下载整段音频', `audioFetches=${cacheInfo.fetches}`)
ok(cacheInfo.peaks > 100, '波形缩略随缓存返回（校准台照常画波形）', `cols=${cacheInfo.peaks}`)

// 截图存档
const shot = await page.screenshot({ type: 'jpeg', quality: 82, fullPage: false })
writeFileSync(join(outDir, 'calib.jpg'), shot)

ok(errors.length === 0, '页面没有 JS 报错', errors.slice(0, 3).join(' | '))
await browser.close()

console.log(fails.length ? `\n✗ 失败 ${fails.length} 项：${fails.join('；')}` : '\n✓ 全部通过')
process.exit(fails.length ? 1 : 0)
