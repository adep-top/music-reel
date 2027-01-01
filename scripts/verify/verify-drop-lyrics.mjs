// 纸墙歌词链路回归（v3.116 / P2-80）：
// 1) 纯函数：超长歌词自动适配（fitLyricsToGuard）——不放宽阈值、守字序/时间轴、确定性、不可修回曲长错误如实返回 ok=false；
// 2) 浏览器（需 dev server 5173）：上传页顶层 config.renderLyrics/genLyrics 生效、
//    - 纯音乐：0 句 / 无 E_TOTAL_CHARS 守卫 / 顶部说明卡可一键启用并自动精简；
//    - 自动生成歌词：开关联动 renderLyrics，纸墙按节拍生成氛围短句并显示说明；
//    - 超长歌词：自动精简到 ≤150 字、无守卫、刷新后保持；
//    - v3.210 快段字距护栏：自动句内分段、无守卫、导出可用、可恢复原文。
// 用法：node scripts/verify/verify-drop-lyrics.mjs [--unit|--browser]
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fitLyricsToGuard, fitSummary } from '../../web/src/lyricFit.js'
import { validateMarbleInput, MARBLE_LIMITS, countLineChars } from '../../web/src/render/marbleLimits.js'
import { parseLrc } from '../../web/src/lyricsSources.js'

// P2-8 固定夹具：仓库内 LRC（不依赖桌面 hx.mp3 / 网络），41 行 / 恰好 485 个有效字符（不含时间戳与空白）。
// 指纹守护：夹具字节被任何改动都会让 sha256 断言变红；字数/句数另作零容差断言。
const FIXTURE_LRC = join(import.meta.dirname, 'fixtures/lyrics-485-41.lrc')
const FIXTURE_LINES = 41
const FIXTURE_CHARS = 485
const FIXTURE_SHA256 = '1af0cb5d968f56aff4a25b873ad2029261d72f607022c60b40f7868ce4e6b1e0'

const args = process.argv.slice(2)
const unitOnly = args.includes('--unit')
const browserOnly = args.includes('--browser')
let pass = 0, fail = 0
const ok = (cond, msg, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${msg}${extra ? `（${extra}）` : ''}`) }
  else { fail++; console.log(`  ✗ ${msg}${extra ? `（${extra}）` : ''}`) }
}
const isSubseq = (small, big) => {
  let i = 0
  for (const ch of big) if (ch === small[i]) i++
  return i === small.length
}
const charsOfLines = (lines) => lines.map((l) => String(l.text || '').replace(/\s/g, '')).join('')

const pool = ['晚风吹过旧窗台', '月光落在你眉间', '街灯把影子拉长', '心事写进夜色里', '云散开星光落下来']
if (!browserOnly) {
  console.log('\n== 1) fitLyricsToGuard 纯函数 ==')
  const beats = [], fast = []
  for (let t = 300; t < 89862 - 300; t += 330) { beats.push(Math.round(t)); fast.push(1) }
  const rhythm = { version: 2, beats, fast, beatPeriod: 330 }
  const lines = Array.from({ length: 41 }, (_, i) => ({ startMs: i * 2000, text: pool[i % 5] }))
  const r = fitLyricsToGuard({ durationMs: 89862, lines, rhythm })
  ok(r.ok && r.changed, '超长歌词自动适配成功', `${r.originalChars}→${r.keptChars} 字 / ${r.keptLines} 句`)
  ok(r.keptChars <= MARBLE_LIMITS.maxChars && r.keptLines <= 20, '保留字数 ≤150、句数受控')
  ok(r.coverage >= 0.9, '按时间轴均匀选句，覆盖全曲', `覆盖率 ${r.coverage}`)
  ok(r.lines.every((l) => countLineChars(l.text) <= MARBLE_LIMITS.maxLineChars), '单句仍 ≤20 字')
  ok(validateMarbleInput({ durationMs: 89862, lines: r.lines, rhythm }).ok, '适配结果通过 validateMarbleInput（未放宽阈值）')
  ok(isSubseq(charsOfLines(r.lines), charsOfLines(lines)), '守原字序（保留内容是原歌词子序列）')
  ok(r.lines.every((l, i) => i === 0 || l.startMs >= r.lines[i - 1].startMs), '时间轴单调不减')
  const rAgain = fitLyricsToGuard({ durationMs: 89862, lines, rhythm })
  ok(JSON.stringify(rAgain.lines) === JSON.stringify(r.lines), '同输入结果确定')
  ok(/未改字序/.test(fitSummary(r)), '提示文案说明未改字序/保留时间轴')

  const long = Array.from({ length: 30 }, (_, i) => ({ startMs: i * 2800, text: '月光落在你眉间星光不眠' }))
  const r2 = fitLyricsToGuard({ durationMs: 89862, lines: long, rhythm })
  ok(r2.ok && r2.splitCount > 0 && r2.keptChars <= 150, '长句超域可句内分段并守 150 字上限', `拆 ${r2.splitCount} 处 / 留 ${r2.keptChars} 字`)
  ok(isSubseq(charsOfLines(r2.lines), charsOfLines(long)), '分段不丢字序')
  ok(r2.lines.every((l) => countLineChars(l.text) <= MARBLE_LIMITS.maxLineChars), '分段后单句 ≤20 字')

  const valid = lines.slice(0, 5).map((l) => ({ ...l }))
  const rv = fitLyricsToGuard({ durationMs: 30000, lines: valid.map((l, i) => ({ ...l, startMs: 1000 + i * 5000, text: pool[i] })), rhythm: null })
  ok(rv.ok && !rv.changed, '合法歌词不做改动')
  const rShort = fitLyricsToGuard({ durationMs: 12000, lines: lines.slice(0, 5), rhythm })
  ok(!rShort.ok && rShort.errors.some((e) => e.code === 'E_DURATION_OUT'), '曲长超域无法靠精简修回：如实返回 ok=false + E_DURATION_OUT')

  // v3.210（RS-01）：快段字距护栏（E_FAST_LONG_DENSE / E_FAST_SHORT_DENSE）自动句内分段后通过，不丢字序
  const denseLines = [
    { startMs: 1000, text: '我们踩着拍子' },
    { startMs: 5000, text: '快歌加长句十八字看球和字是否都能跟上节拍' },
  ]
  const vDense = validateMarbleInput({ durationMs: 30000, lines: denseLines, rhythm })
  ok(!vDense.ok && vDense.errors.some((e) => e.code === 'E_FAST_LONG_DENSE'), '快段长句/短句字距命中护栏（适配前）')
  const rDense = fitLyricsToGuard({ durationMs: 30000, lines: denseLines, rhythm })
  ok(rDense.ok && rDense.changed && rDense.splitCount > 0, '快段字距护栏可由 fitLyricsToGuard 自动句内分段修回', `拆 ${rDense.splitCount} 处`)
  ok(rDense.keptChars === rDense.originalChars && isSubseq(charsOfLines(rDense.lines), charsOfLines(denseLines)), '快段护栏自动适配不丢字序（保留全部字符）')
  ok(validateMarbleInput({ durationMs: 30000, lines: rDense.lines, rhythm }).ok, '快段护栏适配结果通过 validateMarbleInput（未放宽阈值）')

  // ---- P2-8：固定 485 字 / 41 句真实口径夹具（LRC 解析 → fitLyricsToGuard 全路径） ----
  console.log('\n== 1b) 485 字 / 41 句固定夹具（真实口径全路径） ==')
  const fixtureRaw = readFileSync(FIXTURE_LRC, 'utf8')
  const fixtureSha = createHash('sha256').update(readFileSync(FIXTURE_LRC)).digest('hex')
  ok(fixtureSha === FIXTURE_SHA256, '夹具字节指纹未被静默改写（sha256）', fixtureSha.slice(0, 12))
  const fx = parseLrc(fixtureRaw)
  const fxChars = fx.lines.reduce((a, l) => a + countLineChars(l.text), 0)
  ok(fx.lines.length === FIXTURE_LINES, `夹具恰好 ${FIXTURE_LINES} 句（零容差）`, `实测 ${fx.lines.length} 句`)
  ok(fxChars === FIXTURE_CHARS, `夹具恰好 ${FIXTURE_CHARS} 字（不含时间戳/空白，零容差）`, `实测 ${fxChars} 字`)
  ok(fx.lines.every((l, i) => i === 0 || l.startMs === fx.lines[i - 1].startMs + 2000), '夹具时间戳每 2s 递增')
  ok(fx.lines[fx.lines.length - 1].startMs === 80000, '夹具末行时间戳 ≈01:20', `${(fx.lines[fx.lines.length - 1].startMs / 1000).toFixed(0)}s`)
  ok(fx.lines.every((l) => countLineChars(l.text) <= MARBLE_LIMITS.maxLineChars), '夹具单句 ≤20 字')

  const fxBeats = [], fxFast = []
  for (let t = 300; t < 89862 - 300; t += 330) { fxBeats.push(Math.round(t)); fxFast.push(1) }
  const fxRhythm = { version: 2, beats: fxBeats, fast: fxFast, beatPeriod: 330 }
  const fxr = fitLyricsToGuard({ durationMs: 89862, lines: fx.lines, rhythm: fxRhythm })
  ok(fxr.ok && fxr.changed, '夹具进入自动适配路径', `${fxr.originalChars}→${fxr.keptChars} 字 / ${fxr.keptLines} 句`)
  ok(fxr.keptChars <= MARBLE_LIMITS.maxChars, '适配后保留字数 ≤150', `${fxr.keptChars} 字`)
  ok(fxr.keptLines > 0 && fxr.keptLines <= fxr.originalLines, '保留句数受控', `${fxr.keptLines} 句（原 ${fxr.originalLines} 句）`)
  ok(fxr.coverage >= 0.9, '按时间轴均匀选句，覆盖率 ≥0.9', `覆盖率 ${fxr.coverage}`)
  ok(fxr.lines.every((l) => countLineChars(l.text) <= MARBLE_LIMITS.maxLineChars), '适配后单句仍 ≤20 字')
  ok(isSubseq(charsOfLines(fxr.lines), charsOfLines(fx.lines)), '保留内容是原歌词子序列（未改字序）')
  ok(fxr.lines.every((l, i) => i === 0 || l.startMs >= fxr.lines[i - 1].startMs), '适配后时间轴单调不减')
  ok(validateMarbleInput({ durationMs: 89862, lines: fxr.lines, rhythm: fxRhythm }).ok, '适配结果通过 validateMarbleInput（未放宽阈值）')
  const fxrAgain = fitLyricsToGuard({ durationMs: 89862, lines: fx.lines, rhythm: fxRhythm })
  ok(JSON.stringify(fxrAgain.lines) === JSON.stringify(fxr.lines), '同输入适配结果确定')
  ok(/未改字序/.test(fitSummary(fxr)), '适配文案说明未改字序', fitSummary(fxr))
}

if (!unitOnly) {
  console.log('\n== 2) 纸墙歌词浏览器回归（30s 样板音频夹具） ==')
  const { DEV_URL, launchBrowser, assertDevServer } = await import('./browser.mjs')
  await assertDevServer()
  const browser = await launchBrowser()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  const visitorId = await page.evaluate(() => localStorage.getItem('music-reel-visitor-id') || '')
  if (!visitorId) throw new Error('未取到访客 id')
  const AUDIO = '/assets/audio/piano-slow-fast.m4a'
  const makeSong = (title, lines) => page.evaluate(async ({ visitorId, title, lines, audio }) => {
    const headers = { 'content-type': 'application/json', 'x-visitor-id': visitorId }
    const r = await fetch('/api/songs', {
      method: 'POST', headers,
      body: JSON.stringify({ title, audioUrl: audio, durationMs: 30000, source: 'upload', lyrics: { lines } }),
    }).then((x) => x.json())
    if (!r?.song?.id) throw new Error('创建夹具歌曲失败：' + JSON.stringify(r).slice(0, 160))
    return r.song.id
  }, { visitorId, title, lines, audio: AUDIO })
  const makeVideo = (songId, config) => page.evaluate(async ({ visitorId, songId, config }) => {
    const headers = { 'content-type': 'application/json', 'x-visitor-id': visitorId }
    const r = await fetch('/api/videos', {
      method: 'POST', headers,
      body: JSON.stringify({ title: '歌词链路夹具', songId, config }),
    }).then((x) => x.json())
    if (!r?.video?.id) throw new Error('创建夹具作品失败：' + JSON.stringify(r).slice(0, 160))
    return r.video.id
  }, { visitorId, songId, config })

  // P0-3（审计）：删掉 600ms×4 + 前置 600ms 的固定空等（名义 12s，且 30s 超时被吞掉难定位），
  // 换成联合条件：路由命中当前作品 + 本次构建数据就绪（hits>0）+ 业务元素就绪（导出按钮可用、
  // 无遮罩、无静默建台/导出中/加载中）+ 场景歌词预期。未达条件立即输出最后状态并使场景失败；
  // 超时不再吞掉。轮询走 waitForFunction（rAF），不空睡；慢构建靠 120s 窗口容忍，慢失败显式暴露。
  const waitBuilt = async (expect = {}, vid = null) => {
    const expLyrics = expect.lyrics
    const expMinLyrics = expect.minLyrics
    const expSource = expect.lyricsSource
    const expFitted = expect.fitted
    const expText = expect.textIncludes
    try {
      await page.waitForFunction(({ vid, expLyrics, expMinLyrics, expSource, expFitted, expText }) => {
        if (vid && !location.hash.includes(`/drop/${vid}`)) return false // 路由命中当前作品：防跨导航旧页面残留提前满足
        const t = window.__dropTiming
        if (!t || !(t.hits > 0)) return false // 数据对应本次构建（空态/未建台不算就绪）
        const b = document.querySelector('.export-btn')
        if (!b || b.disabled) return false // 业务元素就绪：导出可用
        if (document.querySelector('.stage-mask')) return false // 遮罩消失不作唯一条件，还要按钮可用
        const bs = window.__dropBtnState?.()
        if (bs && (bs.silentBuilding || bs._building || bs.exporting || bs.loading)) return false // 无静默建台/导出中
        if (expLyrics !== undefined && t.lyrics !== expLyrics) return false
        if (expMinLyrics !== undefined && !(t.lyrics >= expMinLyrics)) return false
        if (expSource !== undefined && t.lyricsSource !== expSource) return false
        if (expFitted !== undefined && !(t.lyricsFit?.fitted === true)) return false
        if (expText && !t.lyricTexts?.join('').includes(expText)) return false // 数据身份：歌词内容必须含本作品标记（同文档 hash 导航会短暂残留上一作品数据）
        return true
      }, { vid, expLyrics, expMinLyrics, expSource, expFitted, expText }, { timeout: 120000 })
    } catch (err) {
      const state = await page.evaluate(() => ({
        hash: location.hash,
        timing: window.__dropTiming ? { hits: window.__dropTiming.hits, lyrics: window.__dropTiming.lyrics, lyricsSource: window.__dropTiming.lyricsSource, fitted: window.__dropTiming.lyricsFit?.fitted, buildSeq: window.__dropBuildSeq } : null,
        btn: window.__dropBtnState?.(),
        mask: !!document.querySelector('.stage-mask'),
      })).catch(() => null)
      throw new Error(`waitBuilt 120s 未达联合条件：${JSON.stringify(expect)}；最后状态：${JSON.stringify(state)}`)
    }
  }
  const waitStable = async (vid, expect = {}) => {
    await page.goto(`${DEV_URL}/#/drop/${vid}`, { waitUntil: 'domcontentloaded' })
    await waitBuilt(expect, vid)
    return page.evaluate(() => ({
      timing: window.__dropTiming,
      guard: (document.querySelector('.frost-guard')?.innerText || '').replace(/\s+/g, ' ').trim(),
      fitNote: (document.querySelector('[data-testid=lyric-fit-note]')?.innerText || '').replace(/\s+/g, ' ').trim(),
      pureNote: (document.querySelector('[data-testid=lyric-pure-note]')?.innerText || '').replace(/\s+/g, ' ').trim(),
      exportDisabled: !!document.querySelector('.export-btn')?.disabled,
      sideText: document.querySelector('.drop-side')?.innerText || '',
    }))
  }
  const longLines = Array.from({ length: 25 }, (_, i) => ({ startMs: 500 + i * 1150, text: pool[i % 5] }))

  // A. 上传页顶层 genLyrics=true → 纸墙按节拍生成氛围歌词（不再 0 句）
  {
    const sid = await makeSong('歌词夹具-自动生成', [])
    const vid = await makeVideo(sid, { template: 'marbleFrost', renderLyrics: true, genLyrics: true, autoLyrics: false, stage: 'drop' })
    const r = await waitStable(vid, { minLyrics: 1, lyricsSource: 'auto' })
    ok(r.timing?.lyrics > 0, '顶层 genLyrics=true：纸墙生成歌词（不再 0 句）', `${r.timing?.lyrics} 句`)
    ok(r.timing?.lyricsSource === 'auto', '歌词来源标记 auto')
    ok(!r.guard && /已按节拍生成/.test(r.fitNote), '显示自动生成说明卡且无守卫')
    ok(!r.exportDisabled, '导出按钮可用')
    ok(!/NaN|undefined|Infinity/.test(r.sideText), '侧栏无 NaN/undefined')

    // P2-9：氛围词风格选择器——默认套生效、三套可点、切套即时换词且不破坏守卫/导出，刷新后保持
    ok(r.timing?.lyricsStyle === 'default', '默认氛围词风格落库透出 lyricsStyle=default', r.timing?.lyricsStyle)
    const chips = await page.evaluate(() => ['default', 'night', 'sea'].map((k) => ({
      k, present: !!document.querySelector(`[data-testid=autolyric-style-${k}]`),
      active: document.querySelector(`[data-testid=autolyric-style-${k}]`)?.getAttribute('aria-checked') === 'true',
    })))
    ok(chips.every((c) => c.present), '三套氛围词 chips 均渲染')
    ok(chips.find((c) => c.k === 'default')?.active && chips.filter((c) => c.active).length === 1, '默认套 chip 为激活态')

    const beforeTexts = JSON.stringify(r.timing?.lyricTexts || [])
    const seqA = await page.evaluate(() => window.__dropBuildSeq || 0)
    await page.getByTestId('autolyric-style-night').click()
    await page.waitForFunction((x) => (window.__dropBuildSeq || 0) > x, seqA, { timeout: 60000 })
    await page.waitForFunction(() => {
      const bs = window.__dropBtnState?.()
      const b = document.querySelector('.export-btn')
      return !!b && !b.disabled && !document.querySelector('.stage-mask') && !!bs && !bs.silentBuilding && !bs._building && !bs.exporting
    }, null, { timeout: 60000 })
    const r2 = await page.evaluate(() => ({
      timing: window.__dropTiming,
      guard: (document.querySelector('.frost-guard')?.innerText || '').replace(/\s+/g, ' ').trim(),
      exportDisabled: !!document.querySelector('.export-btn')?.disabled,
      active: document.querySelector('[data-testid=autolyric-style-night]')?.getAttribute('aria-checked'),
    }))
    ok(r2.timing?.lyricsStyle === 'night', '切到「夜色星河」后 lyricsStyle 持久化为 night')
    ok(r2.active === 'true', '「夜色星河」chip 激活态')
    ok(JSON.stringify(r2.timing?.lyricTexts || []) !== beforeTexts, '切套后歌词文字已替换为夜色星河词池')
    ok(r2.timing?.lyrics > 0 && !r2.guard, '切套后仍无 E_TOTAL_CHARS 守卫')
    ok(!r2.exportDisabled, '切套后导出按钮可用')
    ok(!/NaN|undefined|Infinity/.test(JSON.stringify(r2.timing?.lyricTexts)), '切套后歌词无脏文本')

    // 刷新后风格与歌词仍保持（drop.autoStyle 已回写服务端）
    const afterSwitchTexts = JSON.stringify(r2.timing?.lyricTexts || [])
    await page.reload({ waitUntil: 'domcontentloaded' })
    await waitBuilt({ minLyrics: 1 })
    const r3 = await page.evaluate(() => ({
      timing: window.__dropTiming,
      guard: !!document.querySelector('.frost-guard'),
      fitNote: (document.querySelector('[data-testid=lyric-fit-note]')?.innerText || '').replace(/\s+/g, ' '),
    }))
    ok(r3.timing?.lyricsStyle === 'night', '刷新后仍保持夜色星河风格（autoStyle 持久化读回一致）')
    ok(JSON.stringify(r3.timing?.lyricTexts || []) === afterSwitchTexts, '刷新后歌词与切套后一致（确定性重建）')
    ok(!r3.guard && /已按节拍生成/.test(r3.fitNote), '刷新后无守卫且说明卡仍在')
  }

  // B. 顶层 renderLyrics=false → 纯音乐模式（不读歌词、不触发 E_TOTAL_CHARS），可一键启用并自动精简
  {
    const sid = await makeSong('歌词夹具-纯音乐', longLines)
    const vid = await makeVideo(sid, { template: 'marbleFrost', renderLyrics: false, genLyrics: false, autoLyrics: false, stage: 'drop' })
    const r = await waitStable(vid, { lyrics: 0 })
    ok(r.timing?.lyrics === 0 && !r.guard, '纯音乐：0 句且不触发 E_TOTAL_CHARS 守卫')
    ok(/当前为纯音乐模式/.test(r.pureNote), '顶部显示纯音乐说明卡与启用入口')
    ok(!r.exportDisabled, '纯音乐模式导出可用')
    await page.getByTestId('enable-lyrics').click()
    await page.waitForFunction(() => {
      const bs = window.__dropBtnState?.()
      const b = document.querySelector('.export-btn')
      return (window.__dropTiming?.lyrics || 0) > 0 && !!b && !b.disabled && !document.querySelector('.stage-mask') && !!bs && !bs.silentBuilding && !bs._building && !bs.exporting
    }, null, { timeout: 60000 })
    const r2 = await page.evaluate(() => ({
      timing: window.__dropTiming,
      guard: (document.querySelector('.frost-guard')?.innerText || '').replace(/\s+/g, ' ').trim(),
      fitNote: (document.querySelector('[data-testid=lyric-fit-note]')?.innerText || '').replace(/\s+/g, ' ').trim(),
    }))
    ok(r2.timing?.lyrics > 0 && r2.timing?.lyricsSource === 'song', '纯音乐点「启用歌词」后恢复歌词', `${r2.timing?.lyrics} 句`)
    ok(!r2.guard && /歌词已自动适配/.test(r2.fitNote), '启用时自动精简并显示适配说明')
  }

  // C. 超长歌词 + renderLyrics=true → 自动精简、无守卫、刷新保持
  {
    const sid = await makeSong('歌词夹具-超长', longLines)
    const vid = await makeVideo(sid, { template: 'marbleFrost', renderLyrics: true, genLyrics: false, autoLyrics: false, stage: 'drop' })
    const r = await waitStable(vid, { minLyrics: 1, fitted: true })
    const t = r.timing
    ok(t?.lyrics > 0 && t?.lyricsFit?.fitted, '超长歌词进入纸墙自动精简', `${t?.lyricsFit?.originalChars}→${t?.lyricsFit?.keptChars} 字 / ${t?.lyrics} 句`)
    ok(t?.lyricsFit?.keptChars <= 150 && !r.guard, '精简后 ≤150 字且无 E_TOTAL_CHARS 守卫')
    ok(/歌词已自动适配/.test(r.fitNote), '显示适配说明卡')
    ok(!r.exportDisabled, '自动精简后导出可用')
    const before = JSON.stringify(t?.lyricsFit?.keptChars)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await waitBuilt({ minLyrics: 1, fitted: true })
    const r2 = await page.evaluate(() => ({
      fit: window.__dropTiming?.lyricsFit,
      note: (document.querySelector('[data-testid=lyric-fit-note]')?.innerText || '').replace(/\s+/g, ' '),
      guard: !!document.querySelector('.frost-guard'),
    }))
    ok(JSON.stringify(r2.fit?.keptChars) === before && /歌词已自动适配/.test(r2.note) && !r2.guard, '刷新后精简结果与说明仍在')
    // v3.117 / P2-7：精简可逆——可展开看原始歌词、一键恢复完整版（回守卫卡）、再自动精简回来
    const orig = await page.evaluate(() => ({
      detail: !!document.querySelector('[data-testid=orig-lyrics-detail]'),
      restore: !!document.querySelector('[data-testid=restore-original-lyrics]'),
      summary: (document.querySelector('[data-testid=orig-lyrics-detail] summary')?.textContent || '').trim(),
    }))
    ok(orig.detail && orig.restore && /25 句/.test(orig.summary), '精简后可查看原始歌词并恢复完整版', orig.summary)
    const seqA = await page.evaluate(() => window.__dropBuildSeq || 0)
    await page.getByTestId('restore-original-lyrics').click()
    await page.waitForFunction((x) => (window.__dropBuildSeq || 0) > x, seqA, { timeout: 60000 })
    await page.waitForFunction(() => !document.querySelector('.stage-mask') && !!document.querySelector('.frost-guard'), null, { timeout: 30000 })
    const restored = await page.evaluate(() => ({
      hasFit: !!document.querySelector('[data-testid=auto-fit-lyrics]'),
      disabled: !!document.querySelector('.export-btn')?.disabled,
      note: !!document.querySelector('[data-testid=lyric-fit-note]'),
    }))
    ok(restored.hasFit && restored.disabled && !restored.note, '恢复完整歌词后回到守卫卡并禁用导出')
    const seqB = await page.evaluate(() => window.__dropBuildSeq || 0)
    await page.getByTestId('auto-fit-lyrics').click()
    await page.waitForFunction((x) => (window.__dropBuildSeq || 0) > x, seqB, { timeout: 60000 })
    await page.waitForFunction(() => !document.querySelector('.stage-mask') && !document.querySelector('.frost-guard') && !!document.querySelector('[data-testid=lyric-fit-note]'), null, { timeout: 30000 })
    const refit = await page.evaluate(() => ({
      fit: window.__dropTiming?.lyricsFit,
      lyrics: window.__dropTiming?.lyrics,
      disabled: !!document.querySelector('.export-btn')?.disabled,
      restore: !!document.querySelector('[data-testid=restore-original-lyrics]'),
    }))
    ok(refit.fit?.fitted && refit.lyrics > 0 && refit.lyrics <= 150 && !refit.disabled && refit.restore, '再次自动精简恢复可用且恢复入口保留')
  }
  // D. v3.210（RS-01）：导入歌词命中快段字距护栏 → 初始化自动适配，不再建台成功但导出被禁
  {
    const dense = [
      { startMs: 600, text: '月光落在旧窗台' },
      { startMs: 9533, text: '风把思念轻轻吹来' },
      { startMs: 18467, text: '夜色慢慢白' },
      { startMs: 27400, text: '雨滴敲醒沉睡的街' },
    ]
    const sid = await makeSong('歌词夹具-快段护栏', dense)
    const vid = await makeVideo(sid, { template: 'marbleFrost', renderLyrics: true, genLyrics: false, autoLyrics: false, stage: 'drop' })
    const r = await waitStable(vid, { minLyrics: 1, fitted: true, textIncludes: '雨滴敲醒' })
    ok(r.timing?.lyricsFit?.fitted && /歌词已自动适配/.test(r.fitNote), '导入歌词快段字距护栏进入纸墙自动适配', `${r.timing?.lyrics} 句`)
    ok(!r.guard && !r.exportDisabled, '自动适配后无护栏且导出按钮可用')
    const dOrig = await page.evaluate(() => ({
      detail: !!document.querySelector('[data-testid=orig-lyrics-detail]'),
      restore: !!document.querySelector('[data-testid=restore-original-lyrics]'),
      summary: (document.querySelector('[data-testid=orig-lyrics-detail] summary')?.textContent || '').trim(),
    }))
    ok(dOrig.detail && dOrig.restore && /4 句/.test(dOrig.summary), '快段护栏自动适配保留原始歌词恢复入口', dOrig.summary)
  }
  ok(errors.length === 0, '无页面/控制台异常', errors.slice(0, 2).join(' | '))
  await browser.close()
}

console.log(`\n${fail ? '✗' : '✓'} 纸墙歌词链路：${pass} 通过 / ${fail} 失败`)
if (fail) process.exit(1)
