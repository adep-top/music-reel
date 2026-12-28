// P2-74 卡面模板渲染冒烟（v3.110）：新模板必须真的画出东西，且帧间有动画
// 在真实浏览器里 import 渲染层，按 1080×1920 的竖屏画布逐模板出两帧：
//   ①整个画面不是单色/空白（亮度标准差 ≥ 8、颜色数 ≥ 24）
//   ②两帧（1.2s / 9.4s）有明显差异（≥ 2% 采样点变化），证明不是静态贴图
//   ③TEMPLATES 里除 marbleFrost 外的每个键都有渲染器，反之渲染器不能是野键
import { launchBrowser, assertDevServer, DEV_URL } from './browser.mjs'

await assertDevServer()
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
const errs = []
page.on('pageerror', (e) => errs.push(e.message))
await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
const out = await page.evaluate(async () => {
  const [{ CARD_TEMPLATE_KEYS, drawCardBackdrop, drawCardLyrics, drawCardOverlay }, { TEMPLATES, PALETTES }] = await Promise.all([
    import('/web/src/render/cardTemplates.js'),
    import('/web/src/render/themes.js'),
  ])
  const lines = [
    { startMs: 400, text: '月光落在旧窗台' },
    { startMs: 6000, text: '风把思念轻轻吹来' },
    { startMs: 13200, text: '夜色慢慢白' },
  ]
  const cfg = { text: { size: 44, color: '#ffffff' }, lyricMode: 'cards', palette: 'pink', card: { radius: 22 } }
  const W = 540, H = 960
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const env = { W, H, cfg, palette: PALETTES.pink, lines, totalMs: 20000, song: { durationMs: 20000 }, tpl: '' }
  const render = (tpl, ms) => {
    ctx.clearRect(0, 0, W, H)
    drawCardBackdrop(ctx, tpl, ms, { ...env, tpl })
    drawCardLyrics(ctx, tpl, ms, { ...env, tpl })
    drawCardOverlay(ctx, tpl, ms, { ...env, tpl })
  }
  const stats = (tpl) => {
    render(tpl, 1200)
    const a = ctx.getImageData(0, 0, W, H).data
    render(tpl, 9400)
    const b = ctx.getImageData(0, 0, W, H).data
    let sum = 0, sum2 = 0, n = 0, diff = 0, sampled = 0
    const colors = new Set()
    for (let i = 0; i < a.length; i += 4) {
      const l = (a[i] * 0.299 + a[i + 1] * 0.587 + a[i + 2] * 0.114)
      sum += l; sum2 += l * l; n++
    }
    const mean = sum / n
    const sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean))
    for (let i = 0; i < a.length; i += 4 * 37) {
      sampled++
      if (colors.size < 4000) colors.add(`${a[i] >> 3},${a[i + 1] >> 3},${a[i + 2] >> 3}`)
      if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 12) diff++
    }
    return { sd: +sd.toFixed(1), colors: colors.size, diff: +(diff / sampled).toFixed(3) }
  }
  const result = {}
  for (const tpl of CARD_TEMPLATE_KEYS) result[tpl] = stats(tpl)
  const tplKeys = Object.keys(TEMPLATES).filter((k) => k !== 'marbleFrost').sort()
  return { result, tplKeys, cardKeys: [...CARD_TEMPLATE_KEYS].sort() }
})
let failed = 0
const ok = (name, cond, extra = '') => {
  if (cond) console.log(`✓ ${name}${extra ? `  ${extra}` : ''}`)
  else { failed++; console.log(`✗ ${name}${extra ? `  ${extra}` : ''}`) }
}
for (const [tpl, s] of Object.entries(out.result)) {
  ok(`${tpl}：画面有层次（亮度 σ ≥ 8、颜色 ≥ 24）`, s.sd >= 8 && s.colors >= 24, `σ=${s.sd} colors=${s.colors}`)
  ok(`${tpl}：两帧有动画（变化 ≥ 2%）`, s.diff >= 0.02, `diff=${(s.diff * 100).toFixed(1)}%`)
}
ok('模板表与渲染器一一对应（除 marbleFrost）', JSON.stringify(out.tplKeys) === JSON.stringify(out.cardKeys), `${out.tplKeys.join(',')}`)
for (const k of ['aurora', 'candy', 'bloom']) ok(`新模板已注册：${k}`, out.cardKeys.includes(k))
ok('页面无脚本错误', errs.length === 0, errs.join(' | '))
console.log(`\n${failed ? `✗ ${failed} 项未通过` : '✓ 卡面模板冒烟通过'}`)
await browser.close()
if (failed) process.exit(1)
