// 纸墙预览「播完自动回到开头继续播放，直到用户按暂停」回归（需先 bun run dev）。
// 断言：①接近结尾播放 → 播完后自动回绕到开头且仍在播放（按钮仍是「暂停」）；②回绕后时间继续前进；
//      ③点暂停后按钮变「播放」且画面/时间冻结；④再点播放从暂停点继续。
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { ensureDemoVideo } from './fixture-video.mjs'

const fails = []
const ok = (cond, msg, extra = '') => {
  if (cond) console.log(`✓ ${msg}${extra ? `  ${extra}` : ''}`)
  else { console.log(`✗ ${msg}${extra ? `  ${extra}` : ''}`); fails.push(msg) }
}
const secOf = (label) => {
  const m = String(label).match(/(\d+):(\d+)\s*\/\s*(\d+):(\d+)/)
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN
}

await assertDevServer()
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
const pageErrors = []
page.on('pageerror', (e) => pageErrors.push(e.message))
await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
const id = await ensureDemoVideo(page)
await page.goto(`${DEV_URL}/#/drop/${id}`, { waitUntil: 'domcontentloaded' })
await page.waitForFunction(() => !!window.__dropTiming && window.__dropTiming.hits > 0, null, { timeout: 120000 })
await page.waitForFunction(() => {
  const b = document.querySelector('[data-testid=play-btn]')
  return b && !b.disabled
}, null, { timeout: 60000 })

const timing = await page.evaluate(() => window.__dropTiming)
const read = () => page.evaluate(() => ({
  label: (document.querySelector('.drop-side .meta')?.innerText || '').split(' · ')[0].trim(),
  btn: (document.querySelector('[data-testid=play-btn]')?.innerText || '').trim(),
}))

// 拖到结尾前 1.5s
await page.evaluate(({ T0, T1 }) => {
  const el = document.querySelector('.drop-side .seek')
  el.value = String(Math.round(((T1 - 1.5 - T0) / (T1 - T0)) * 1000))
  el.dispatchEvent(new Event('input', { bubbles: true }))
}, timing)
await page.waitForTimeout(250)
ok(secOf((await read()).label) >= 2, '拖动到接近结尾', (await read()).label)
await page.click('[data-testid=play-btn]')

// 等回绕：时间标签回到开头且按钮仍为「暂停」
let wrapped = null
const tw = Date.now()
while (Date.now() - tw < 8000) {
  const s = await read()
  if (/暂停/.test(s.btn) && secOf(s.label) <= 2) { wrapped = s; break }
  await page.waitForTimeout(100)
}
ok(!!wrapped, '播完后自动回到第一帧继续播放（仍在播放态）', wrapped ? wrapped.label : '')

if (wrapped) {
  await page.waitForTimeout(1500)
  const s = await read()
  ok(/暂停/.test(s.btn) && secOf(s.label) > secOf(wrapped.label), '回绕后继续前进，未停住', `${wrapped.label} → ${s.label}`)

  // 暂停：按钮变「播放」、时间冻结
  await page.click('[data-testid=play-btn]')
  await page.waitForTimeout(250)
  const p1 = await read()
  await page.waitForTimeout(1200)
  const p2 = await read()
  ok(/播放/.test(p1.btn), '点暂停后按钮显示「播放」', p1.btn)
  ok(p1.label === p2.label, '暂停后时间冻结', `${p1.label} / ${p2.label}`)

  // 再播放：从暂停点继续前进
  await page.click('[data-testid=play-btn]')
  await page.waitForTimeout(900)
  const r = await read()
  ok(/暂停/.test(r.btn) && secOf(r.label) > secOf(p2.label), '再点播放从暂停点继续', `${p2.label} → ${r.label}`)
}
ok(pageErrors.length === 0, '无页面异常', pageErrors.join(';'))

await browser.close()
if (fails.length) { console.error(`\n✗ preview-loop ${fails.length} 项失败`); process.exit(1) }
console.log('\n✓ preview-loop 全部通过')