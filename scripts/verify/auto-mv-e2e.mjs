// 一键生成 MV 端到端回归（需先 bun run dev）：上传无歌词音频 → 点「一键生成 MV 视频」→
// 自动进入编排台 → 自动填入氛围歌词 + 完整排片 → 自动导出成片并出现「下载成片」。
// 用法：bun run verify:auto:e2e        （默认使用 30s 内置示例曲 piano-slow-fast.m4a，约 40s）
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'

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
await ctx.addInitScript(() => { try { localStorage.setItem('music-reel-visitor-id', 'mr-auto-e2e-' + Date.now()) } catch { /* 忽略 */ } })
const page = await ctx.newPage()
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', (e) => errors.push(e.message))

console.log('\n== 一键生成 MV 端到端回归（无歌词上传） ==')
await page.goto(DEV_URL + '/#/composer?mode=upload', { waitUntil: 'networkidle' })
await page.setInputFiles('input[type=file]', AUDIO)
await page.waitForSelector('.dz-file-name', { timeout: 10000 })
ok(await page.getByTestId('one-click-mv').isVisible(), '上传页提供「一键生成 MV 视频」按钮')
ok(await page.locator('button:has-text("上传并继续")').isVisible(), '保留「上传并继续」旧入口（兼容既有流程）')

await page.getByTestId('one-click-mv').click()
await page.waitForFunction(() => location.hash.startsWith('#/editor/'), null, { timeout: 60000 })
ok(true, '点击后自动上传、新建作品并进入编排台')
await page.waitForTimeout(2500)

const state = await page.evaluate(() => ({
  hash: location.hash,
  lines: document.querySelectorAll('.lyric-item').length,
  chars: document.querySelector('.count-pill')?.textContent || '',
  chips: [...document.querySelectorAll('.status-chip')].map((e) => e.textContent.trim()),
  autoNote: document.querySelector('.auto-lyrics-note')?.textContent || '',
  banner: document.querySelector('.alert-banner')?.textContent || '',
  stageBlock: document.querySelector('.stage-block')?.textContent || '',
}))
ok(!/autoExport/.test(state.hash), '进入编辑器后自动清理 autoExport 标记（刷新不重复导出）')
ok(state.lines > 0 && /字/.test(state.chars), `无歌词自动生成氛围歌词：${state.chars.trim()}`)
ok(/自动填入氛围短句/.test(state.autoNote), '歌词面板显示自动歌词提示')
ok(state.chips.some((c) => /拨片\s*\d+\s*\/\s*\d+\s*片已就位/.test(c))
  && state.chips.every((c) => !/只能排下|超出支持范围/.test(c)), `拨片全部就位：${state.chips[0] || ''}`)
ok(!state.banner && !state.stageBlock, '未出现输入超范围 / 排不下拦截横幅')

// 等自动导出完成（下载成片按钮出现）
let exported = true
try {
  await page.waitForSelector('.download-btn:visible', { timeout: 120000 })
} catch { exported = false }
ok(exported, '一键流程自动完成渲染 + 上传 + 作品库保存，出现「下载成片」')
ok(errors.length === 0, `控制台无错误（${errors.length}）`)
if (errors.length) console.log('  errors:', errors.slice(0, 5))
await page.screenshot({ path: join(ROOT, 'output', 'verify-auto-mv-done.png') })

await browser.close()
console.log(`\n${fail ? '✗' : '✓'} 一键生成 MV 端到端回归：${pass} 通过 / ${fail} 失败`)
if (fail) process.exit(1)