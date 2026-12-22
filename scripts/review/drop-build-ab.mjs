#!/usr/bin/env bun
// P2-40 同会话交错 A/B 建台对照：两个变体在同一浏览器会话里交替跑 N 次，取中位对比 stage 子段。
// 口径纪律：跨时段 buildMs/stageMs 绝对值不可比；可比口径是 levelBuild.ms + 同会话交错 A/B（v3.58 / H18）。
//
// 用法：
//   ① 线上/已有作品页（URL 模式，需 dev 无关）：
//      bun scripts/review/drop-build-ab.mjs --url=https://music-reel.adep.top/#/drop/<id> --runs=3 \
//        [--variantA=noPrefetchStickers=1] [--variantB=stickerAll=1] [--out=output/bench/ab-stage.json]
//   ② 本地夹具模式（需 bun run dev 在 5173）：
//      bun scripts/review/drop-build-ab.mjs --fixture=312 --runs=3 [--out=output/bench/ab-stage.json]
//
// 变体 B 默认 `stickerAll=1`（强制旧行为：贴纸全解后才首帧），变体 A 默认空。
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser, DEV_URL } from '../verify/browser.mjs'
import { median, classifyStage } from './drop-build-observe.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/)
    return m ? [m[1], m[2] ?? '1'] : [a, '1']
  }),
)
const RUNS = Math.max(1, Number(args.runs) || 3)
const FIXTURE = args.fixture || '312'
const URL = args.url || ''
const OUT = args.out || join(ROOT, 'output/bench/ab-stage.json')
const VAR_A = args.variantA || ''
const VAR_B = args.variantB || 'stickerAll=1'

const FIXTURES = {
  '52': { beats: 52, durMs: 30000, nLines: 4 },
  '120': { beats: 120, durMs: 70000, nLines: 6 },
  '312': { beats: 312, durMs: 180000, nLines: 9 },
}
const fx = FIXTURES[FIXTURE] || FIXTURES['312']
const PHRASE = '弹珠落片霜玻风铃月光落在旧窗台夜色慢慢白'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// URL 模式：拼变体到 hash 后（hash 路由的 query 走 ?/&）
function withVariant(base, variant) {
  if (!variant) return base
  const sep = base.includes('?') ? '&' : '?'
  return `${base}${sep}${variant}`
}

async function readTiming(page) {
  return page.evaluate(() => {
    const t = window.__dropTiming || null
    if (!t) return null
    return {
      beats: Number(t.beats) || 0,
      buildMs: t.buildMs ?? null, stageMs: t.stageMs ?? null,
      levelBuild: t.levelBuild?.ms ?? null,
      stage: t.stage || null, profile: t.profile || null,
    }
  })
}

async function runUrlVariant(page, variant) {
  await page.goto(withVariant(URL, variant), { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => {
    const t = window.__dropTiming
    return !!(t && t.buildSeq >= 1 && Number(t.hits) > 0)
  }, null, { timeout: 180000 })
  await sleep(300)
  return readTiming(page)
}

// 夹具模式：页面上下文里直挂 host.html iframe，复刻 marbleDrop 的计时口径
async function runFixtureVariant(page, stickerAll, seed) {
  return page.evaluate(async ({ fx, seed, stickerAll, PHRASE }) => {
    const md = await import('/web/src/render/mdPlan.js')
    const idx = await (await fetch('/marble-drop/icons/index.json')).json()
    const manifest = {}
    for (const [t, th] of Object.entries(idx.themes || {})) manifest[t] = th.icons.map((i) => ({ file: i.file, w: i.w, h: i.h }))
    const beats = [], fast = []
    const span = fx.durMs / fx.beats
    for (let i = 0; i < fx.beats; i++) beats.push(Math.round(i * span))
    const lines = []
    for (let li = 0; li < fx.nLines; li++) {
      const text = Array.from({ length: 12 }, (_, k) => PHRASE[(seed + li + k) % PHRASE.length]).join('')
      lines.push({ startMs: Math.round((fx.durMs / fx.nLines) * li), text })
    }
    const data = md.buildDropData({ title: 'A/B 夹具', lines, rhythm: { beats, fast }, durationMs: fx.durMs, seed })
    for (const sec of data.plan.sections) if (typeof sec.prop === 'string' && sec.prop.startsWith('pic:')) sec.prop = 'note'

    const t0 = performance.now()
    const iframe = document.createElement('iframe')
    iframe.src = '/marble-drop/host.html'
    Object.assign(iframe.style, { position: 'fixed', left: '-20000px', width: '1080px', height: '1920px', border: '0', opacity: '0', pointerEvents: 'none' })
    document.body.appendChild(iframe)
    await new Promise((res2) => {
      const tick = () => { if (iframe.contentWindow && iframe.contentWindow.__host) res2(); else setTimeout(tick, 30) }
      tick()
    })
    const readyAtParent = performance.now()
    const win = iframe.contentWindow
    const readyAtIframe = win.performance.now()
    let nav = null
    try { nav = win.performance.getEntriesByType('navigation')[0] || null } catch { nav = null }
    const bs = performance.now()
    const host = iframe.contentWindow.__host
    const info = await host.build({ plan: data.plan, beats: data.beats, lyrics: data.lyrics, manifest, pics: {}, w: 1080, h: 1920, stickerAll })
    const be = performance.now()
    iframe.remove()

    // iframeBoot / libParse 在 iframe 时钟内相减；父页 append→导航起始的缝隙落 other
    const docEnd = nav?.responseEnd ?? null
    const iframeBoot = docEnd != null ? Math.max(0, docEnd) : null
    const libParse = docEnd != null ? Math.max(0, readyAtIframe - docEnd) : null
    const glInit = typeof info.stageCtorMs === 'number' ? info.stageCtorMs : null
    const levelBuild = typeof info.levelBuildMs === 'number' ? info.levelBuildMs : info.levelBuild?.ms ?? null
    const setLevel = typeof info.setLevelMs === 'number' ? info.setLevelMs : null
    const accounted = [glInit, levelBuild, setLevel].reduce((a, b) => a + (b || 0), 0)
    const other = Math.max(0, (readyAtParent - t0) - ((iframeBoot || 0) + (libParse || 0)) + (be - bs) - accounted)
    return {
      beats: fx.beats,
      buildMs: Math.round(be - bs), stageMs: Math.round(be - t0),
      levelBuild,
      stage: { iframeBoot, libParse, glInit, levelBuild, setLevel, other },
    }
  }, { fx, seed, stickerAll, PHRASE })
}

const browser = await launchBrowser()
const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()

if (!URL) await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })

const samples = { A: [], B: [] }
const variantQuery = { A: VAR_A, B: VAR_B }
for (let i = 0; i < RUNS * 2; i++) {
  const v = i % 2 === 0 ? 'A' : 'B'
  const seed = Math.floor(i / 2) + 1 // 两变体同一批种子，对照只看变体差异
  let sample
  if (URL) {
    sample = await runUrlVariant(page, variantQuery[v])
  } else {
    sample = await runFixtureVariant(page, v === 'B', seed)
  }
  if (sample) samples[v].push(sample)
  await sleep(200)
}

const SEGMENTS = ['iframeBoot', 'libParse', 'glInit', 'levelBuild', 'setLevel', 'other']
function mediansOf(samples) {
  const m = { buildMs: median(samples.map((s) => s.buildMs)), stageMs: median(samples.map((s) => s.stageMs)) }
  for (const seg of SEGMENTS) m[seg] = median(samples.map((s) => s.stage?.[seg]))
  return m
}
const medians = { A: mediansOf(samples.A), B: mediansOf(samples.B) }
const verdicts = {
  A: classifyStage(samples.A.map((s) => ({ beats: s.beats, stage: s.stage }))),
  B: classifyStage(samples.B.map((s) => ({ beats: s.beats, stage: s.stage }))),
}
const delta = {}
for (const k of ['buildMs', 'stageMs', ...SEGMENTS]) {
  const a = medians.A[k], b = medians.B[k]
  delta[k] = (a == null || b == null) ? null : Math.round((b - a) * 10) / 10
}

const report = {
  generatedAt: new Date().toISOString(),
  mode: URL ? 'url' : 'fixture',
  url: URL || null,
  fixture: URL ? null : fx,
  runsPerVariant: RUNS,
  variants: { A: { query: VAR_A, samples: samples.A, medians: medians.A, verdict: verdicts.A }, B: { query: VAR_B, samples: samples.B, medians: medians.B, verdict: verdicts.B } },
  deltaBMinusA: delta,
}
mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, JSON.stringify(report, null, 2))

console.log(`\nA/B 对照（${report.mode}${URL ? ' · ' + URL : ' · fixture ' + FIXTURE}，每变体 ${RUNS} 次）`)
for (const v of ['A', 'B']) {
  const m = medians[v]
  console.log(`  变体 ${v}${variantQuery[v] ? `（${variantQuery[v]}）` : '（空）'}: buildMs ${m.buildMs} · stageMs ${m.stageMs} · levelBuild ${m.levelBuild} · iframeBoot ${m.iframeBoot} · libParse ${m.libParse} · glInit ${m.glInit} · setLevel ${m.setLevel} · other ${m.other}`)
  console.log(`    判定：${verdicts[v].line}`)
}
console.log(`  Δ(B−A)：${Object.entries(delta).filter(([, v]) => v != null).map(([k, v]) => `${k} ${v > 0 ? '+' : ''}${v}`).join(' · ')}`)
console.log(`  报告：${OUT}`)
await browser.close()
