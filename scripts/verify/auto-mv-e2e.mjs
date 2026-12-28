// 一键生成 MV 端到端回归（需先 bun run dev）：上传无歌词音频 → 点「一键生成 MV 视频」→
// 自动进入编排台 → 自动填入氛围歌词 + 完整排片 → 自动导出成片并出现「下载成片」。
// 用法：bun run verify:auto:e2e        （默认使用 30s 内置示例曲 piano-slow-fast.m4a，约 40s）
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { gotoReady, ROUTE } from '../review/nav.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const AUDIO = join(ROOT, 'public/assets/audio/piano-slow-fast.m4a')
let pass = 0, fail = 0
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg) }
  else { fail++; console.log('  ✗ ' + msg) }
}

await assertDevServer()
const browser = await launchBrowser()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const visitorId = 'mr-auto-e2e-' + Date.now()
await ctx.addInitScript((vid) => { try { localStorage.setItem('music-reel-visitor-id', vid) } catch { /* 忽略 */ } }, visitorId)
// v3.114 / P2-79：记录整段流程里是否出现过导出遮罩（一键生成后应当只预览、不自动导出）
await ctx.addInitScript(() => {
  window.__sawExportMask = false
  setInterval(() => { if (document.querySelector('[data-testid="export-mask"]')) window.__sawExportMask = true }, 100)
})
const page = await ctx.newPage()
const errors = []
const ttsRequests = []
page.on('request', (r) => { if (/\/api\/tts|baidutts|dictvoice/.test(r.url())) ttsRequests.push(r.url()) })
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', (e) => errors.push(e.message))

console.log('\n== 一键生成 MV 端到端回归（无歌词上传） ==')
await gotoReady(page, DEV_URL + '/#/composer?mode=upload', { route: ROUTE.composer })
await page.setInputFiles('input[type=file]', AUDIO)
await page.waitForSelector('.dz-file-name', { timeout: 10000 })
ok(await page.getByTestId('one-click-mv').isVisible(), '上传页提供「一键生成 MV 视频」按钮')
ok(await page.locator('button:has-text("上传并继续")').isVisible(), '保留「上传并继续」旧入口（兼容既有流程）')
// v3.17：纯音乐默认不生成歌词、不渲染歌词（上传页两项开关默认关）
const uploadOpts = await page.evaluate(() => ({
  switches: [...document.querySelectorAll('[data-testid="upload-lyric-options"] [role="switch"]')].map((e) => e.getAttribute('aria-checked')),
}))
ok(uploadOpts.switches.length === 2 && uploadOpts.switches.every((v) => v === 'false'), `上传页歌词开关默认都关闭（${uploadOpts.switches.join(',')}）`)
const oneclickHint = ((await page.getByTestId('oneclick-hint').innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim()
ok(/不会自动上传/.test(oneclickHint) && /导出并保存/.test(oneclickHint), `上传页说明一键生成只进入预览、不会自动上传：${oneclickHint.slice(0, 40)}…`)

await page.getByTestId('one-click-mv').click()
await page.waitForFunction(() => /^#\/drop\/./.test(location.hash), null, { timeout: 60000 })
// v3.114 / P2-79：一键生成只进入纸墙预览，不再自动导出/自动上传；确认效果后由用户点「导出并保存」
{
  const m = /#\/drop\/([^/?#]+)(?:\?([^#]*))?/.exec(page.url())
  ok(!!m && !/autoExport/.test(page.url()), `点击后自动上传、新建作品并进入纸墙预览（无 autoExport：${page.url()}）`)
}
// 等纸墙搭台完成、loading 遮罩撤掉（此时应为可播放的实时预览）
let stageReady = true
try {
  await page.waitForFunction(() => !!document.querySelector('.stage-canvas') && !document.querySelector('.stage-mask') && !!document.querySelector('.export-btn'), null, { timeout: 90000 })
} catch { stageReady = false }
ok(stageReady, '纸墙搭台完成、loading 遮罩撤掉，露出可交互预览')
await page.waitForTimeout(1800)
const previewFirst = await page.evaluate(() => ({
  sawMask: !!window.__sawExportMask,
  hasMask: !!document.querySelector('[data-testid="export-mask"]'),
  hasDownload: !!document.querySelector('[data-testid="download-btn"]'),
  hint: (document.querySelector('[data-testid="preview-first-hint"]')?.innerText || '').replace(/\s+/g, ' ').trim(),
  exp: window.__dropExport ? window.__dropExport() : null,
  uri: location.hash,
}))
ok(!previewFirst.sawMask && !previewFirst.hasMask, '停在一键生成进入的预览页：没有自动进入导出/编码遮罩')
ok(!previewFirst.hasDownload && (previewFirst.exp?.encodeRuns || 0) === 0 && (previewFirst.exp?.uploadRuns || 0) === 0,
  `没有自动编码/上传（encodeRuns=${previewFirst.exp?.encodeRuns}, uploadRuns=${previewFirst.exp?.uploadRuns}）`)
ok(/先预览/.test(previewFirst.hint) && /导出并保存/.test(previewFirst.hint), `预览区提示先预览、确认后点「导出并保存」：${previewFirst.hint.slice(0, 40)}…`)
// 旧版编排台（#/editor-legacy）保留 ?autoExport=1 语义仅作历史回归：这里显式带上标记继续原断言
{
  const m = /#\/drop\/([^/?#]+)/.exec(page.url())
  if (m) await page.goto(`${DEV_URL}/#/editor-legacy/${m[1]}?autoExport=1`, { waitUntil: 'domcontentloaded' })
}
let sawBoot = true
try {
  await page.waitForSelector('[data-testid="editor-boot-loading"]', { state: 'visible', timeout: 8000 })
} catch { sawBoot = false }
ok(sawBoot, '进入编排台 / 一键生成期间先显示 loading SVG 动画遮罩')
await page.waitForTimeout(2500)

const state = await page.evaluate(() => ({
  hash: location.hash,
  lines: document.querySelectorAll('.lyric-item').length,
  chars: document.querySelector('.count-pill')?.textContent || '',
  chips: [...document.querySelectorAll('.status-chip')].map((e) => e.textContent.trim()),
  autoNote: document.querySelector('.auto-lyrics-note')?.textContent || '',
  pureNote: document.querySelector('.lyric-pure-note')?.textContent || '',
  banner: document.querySelector('.alert-banner')?.textContent || '',
  stageBlock: document.querySelector('.stage-block')?.textContent || '',
  switches: [...document.querySelectorAll('[data-testid="editor-lyric-options"] [role="switch"]')].map((e) => e.getAttribute('aria-checked')),
}))
ok(!/autoExport/.test(state.hash), '进入编辑器后自动清理 autoExport 标记（刷新不重复导出）')
ok(state.lines === 0, `默认不自动生成歌词（${state.lines} 句）`)
ok(state.switches.length === 2 && state.switches.every((v) => v === 'false'), `编辑器歌词开关默认关闭（${state.switches.join(',')}）`)
ok(/纯音乐/.test(state.chips.join(' ')) && /不渲染歌词/.test(state.chips.join(' ')), `默认纯音乐模式：${state.chips[0] || ''}`)
ok(/纯音乐氛围画面/.test(state.pureNote), '歌词面板提示当前为纯音乐氛围画面（不生成/不渲染歌词）')
ok(!state.banner && !state.stageBlock, '纯音乐模式不触发输入超范围 / 排不下拦截')

// 等自动导出完成（下载成片按钮出现）
let exported = true
try {
  await page.waitForSelector('.download-btn:visible', { timeout: 120000 })
} catch { exported = false }
ok(exported, '默认纯音乐一键流程自动完成渲染 + 上传 + 作品库保存，出现「下载成片」')
let bootClosed = true
try {
  await page.waitForSelector('[data-testid="editor-boot-loading"]', { state: 'detached', timeout: 5000 })
} catch { bootClosed = false }
ok(bootClosed, '一键生成完成后撤掉 loading 遮罩并露出编辑器')
const pureVisualA = await page.evaluate(() => (typeof window.__editorProbe === 'function' ? window.__editorProbe() : null))
await page.waitForTimeout(700)
const pureVisualB = await page.evaluate(() => (typeof window.__editorProbe === 'function' ? window.__editorProbe() : null))
ok(!!pureVisualA && pureVisualA.lines === 0 && pureVisualA.paddles > 0 && !!pureVisualA.ball,
  `纯音乐默认模式仍渲染玻璃球与钢琴拨片（拨片 ${pureVisualA?.paddles || 0} 片）`)
ok(!!pureVisualA?.ball && !!pureVisualB?.ball && (pureVisualA.ball.x !== pureVisualB.ball.x || pureVisualA.ball.y !== pureVisualB.ball.y),
  `纯音乐默认模式玻璃球持续运动（${pureVisualA?.ball?.x},${pureVisualA?.ball?.y} → ${pureVisualB?.ball?.x},${pureVisualB?.ball?.y}）`)

// 编辑器内用户显式开启「自动生成歌词」→ 生成氛围歌词并自动打开渲染歌词 → 拨片全部就位
await page.locator('[data-testid="editor-lyric-options"] [role="switch"]').nth(1).click()
await page.waitForTimeout(1200)
const afterGen = await page.evaluate(() => ({
  lines: document.querySelectorAll('.lyric-item').length,
  chars: document.querySelector('.count-pill')?.textContent?.trim() || '',
  chips: [...document.querySelectorAll('.status-chip')].map((e) => e.textContent.trim()),
  autoNote: document.querySelector('.auto-lyrics-note')?.textContent || '',
  banner: document.querySelector('.alert-banner')?.textContent || '',
  switches: [...document.querySelectorAll('[data-testid="editor-lyric-options"] [role="switch"]')].map((e) => e.getAttribute('aria-checked')),
}))
ok(afterGen.lines > 0 && afterGen.switches.every((v) => v === 'true'), `开启「自动生成歌词」后生成 ${afterGen.chars} 并自动开启渲染`)
ok(/自动填入氛围短句/.test(afterGen.autoNote), '歌词面板显示自动歌词提示')
ok(afterGen.chips.some((c) => /拨片\s*\d+\s*\/\s*\d+\s*片已就位/.test(c)) && !afterGen.banner, `拨片全部就位：${afterGen.chips[0] || ''}`)

// 再关闭「渲染歌词」→ 回到纯音乐模式且导出不被守卫拦截
await page.locator('[data-testid="editor-lyric-options"] [role="switch"]').first().click()
await page.waitForTimeout(500)
const afterOff = await page.evaluate(() => ({
  chips: [...document.querySelectorAll('.status-chip')].map((e) => e.textContent.trim()),
  pureNote: document.querySelector('.lyric-pure-note')?.textContent || '',
  exportDisabled: document.querySelector('.export-btn')?.disabled,
}))
ok(afterOff.chips.some((c) => /纯音乐/.test(c) && /不渲染歌词/.test(c)) && /不显示歌词/.test(afterOff.pureNote) && /玻璃球与钢琴拨片/.test(afterOff.pureNote) && afterOff.exportDisabled === false,
  '关闭「渲染歌词」后回到纯音乐模式（保留玻璃球与拨片），导出按钮可用')

ok(ttsRequests.length === 0, `预览与导出全程 0 次 TTS 念白请求（${ttsRequests.length}）`)
ok(errors.length === 0, `控制台无错误（${errors.length}）`)
if (errors.length) console.log('  errors:', errors.slice(0, 5))
await page.screenshot({ path: join(ROOT, 'output', 'verify-auto-mv-done.png') })

await browser.close()
console.log(`\n${fail ? '✗' : '✓'} 一键生成 MV 端到端回归：${pass} 通过 / ${fail} 失败`)
if (fail) process.exit(1)