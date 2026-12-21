// 出一支「对位校准后」的样片 + 一张校准台截图（人工验收/交付用，不是自动门禁）。
// 流程：建关 → 等人声分析 + 吸附落定 → 按人声建议相位 → 抽帧预检 → 导出 → 落盘 output/
// 用法：bun scripts/review/drop-calib-sample.mjs [--offset=123] [--no-suggest] [--auto]
//   --auto：走「一键自动对位」（歌词→起音→相位→吸附→预检），截图里会带上对位报告
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { DEV_URL, launchBrowser, assertDevServer } from '../verify/browser.mjs'
import { ensureDemoVideo } from '../verify/fixture-video.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const outDir = join(ROOT, 'output')
mkdirSync(outDir, { recursive: true })
const arg = (k, d) => {
  const hit = process.argv.find((a) => a.startsWith(`--${k}=`))
  return hit ? hit.split('=')[1] : d
}
const useSuggest = !process.argv.includes('--no-suggest')
const useAuto = process.argv.includes('--auto')
const fixedOffset = arg('offset', '')

await assertDevServer()
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1440, height: 1040 } })
const logs = []
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`))

await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
const VIDEO_ID = process.env.VIDEO_ID || await ensureDemoVideo(page)
await page.evaluate((id) => { location.hash = `#/drop/${id}` }, VIDEO_ID)
await page.waitForFunction(() => !!window.__dropTiming, null, { timeout: 180000, polling: 200 })
await page.waitForFunction(() => {
  const t = window.__dropTiming
  return t && ((t.onsets > 0 && t.snapped > 0) || t.onsets === 0)
}, null, { timeout: 120000, polling: 200 })
await page.waitForTimeout(1200)

// 相位：默认按人声建议（没有建议时用 --offset）
const suggested = await page.evaluate(() => {
  const b = [...document.querySelectorAll('.card button')].find((x) => x.textContent.includes('按人声建议'))
  const m = /([+-]?\d+)ms/.exec(b?.textContent || '')
  return m ? Number(m[1]) : null
})
let offset = 0
if (useAuto) {
  await page.evaluate(() => document.querySelector('[data-testid=auto-align]')?.click())
  const rep = await page.waitForFunction(() => (window.__dropAuto && window.__dropAuto().report) || false, null, { timeout: 240000, polling: 250 })
    .then((h) => h.jsonValue()).catch(() => null)
  if (!rep) { console.error('一键自动对位失败'); process.exit(1) }
  console.log(`一键自动对位：${JSON.stringify(rep)}`)
  offset = rep.offsetMs
} else if (fixedOffset !== '') offset = Number(fixedOffset) || 0
else if (useSuggest && suggested !== null) offset = suggested
if (offset) {
  await page.evaluate((ms) => {
    const el = document.querySelectorAll('input.seek')[1]
    el.value = String(ms)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, offset)
}
console.log(`相位 ${offset}ms（人声建议 ${suggested}ms）· ${JSON.stringify(await page.evaluate(() => window.__dropTiming))}`)

// 预检
await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('抽 7 帧'))
  b?.click()
})
await page.waitForFunction(() => document.querySelectorAll('.thumbs figure').length >= 7, null, { timeout: 60000 })
const pc = await page.evaluate(() => ({
  bad: document.querySelectorAll('.thumbs figure.bad').length,
  loop: /首尾帧差\s*(\d+)/.exec(document.querySelector('.drop-side').textContent)?.[1] || '',
}))
console.log(`预检：bad=${pc.bad} loopDiff=${pc.loop}`)

// 校准台截图（滚到相位卡）
await page.evaluate(() => {
  const card = [...document.querySelectorAll('.card')].find((c) => c.textContent.includes('相位与对位校准'))
  card?.scrollIntoView({ block: 'center' })
})
await page.waitForTimeout(400)
writeFileSync(join(outDir, 'drop-calib-bench.jpg'), await page.screenshot({ type: 'jpeg', quality: 88 }))

// 导出
await page.selectOption('select.fmt', 'mp4')
const t0 = Date.now()
await page.click('.drop-actions button.btn.primary')
await page.waitForFunction(() => !!document.querySelector('a[download]') || /导出失败/.test(document.body.textContent || ''), null, { timeout: 600000 })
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
if (!got) {
  console.error('导出失败：', logs.filter((l) => /export|失败/.test(l)).slice(-5).join('\n'))
  await browser.close()
  process.exit(1)
}
const ext = (got.name.split('.').pop() || 'mp4').toLowerCase()
const file = join(outDir, `marble-drop-calib.${ext}`)
writeFileSync(file, Buffer.from(got.b64, 'base64'))
console.log(`成片 ${(got.size / 1048576).toFixed(2)}MiB · ${file} · ${((Date.now() - t0) / 1000).toFixed(1)}s`)

// 自检报告：随成片一起落盘（md 给人看、json 给脚本核对），并截一张带报告卡的图
const rep = await page.evaluate(() => window.__dropReport?.() || null)
if (rep) {
  writeFileSync(join(outDir, 'marble-drop-calib-report.md'), rep.markdown)
  writeFileSync(join(outDir, 'marble-drop-calib-report.json'), `${JSON.stringify(rep.json, null, 2)}\n`)
  console.log(`自检报告 verdict=${rep.verdict} · issues=${rep.issues.map((i) => i.key).join(',') || '无'}`)
  await page.evaluate(() => {
    const card = document.querySelector('[data-testid=export-report]')
    card?.scrollIntoView({ block: 'center' })
  })
  await page.waitForTimeout(400)
  writeFileSync(join(outDir, 'drop-report-ui.jpg'), await page.screenshot({ type: 'jpeg', quality: 88 }))
} else console.log('自检报告未生成（__dropReport 为空）')
await browser.close()
