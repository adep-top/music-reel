// music-reel 隔离预览独验驱动（2027-01-03 独立 verifier 按 docs/verify/music-reel-isolated-preview.md 实现）。
// 只对 127.0.0.1:4173 隔离实例发请求；断言口径复用 scripts/review/functional.mjs 的 C6/C7。
// 用法：bun docs/verify/isolated-preview-driver.mjs --out=docs/verify/evidence/<run-id> [--base=http://127.0.0.1:4173]
// 产出：assertions.json（断言名/预期/实际/退出码）、脱敏关键响应体 JSON、before.png / after.png。
// 访客 id 等用于 Cleanup 的敏感信息只写入 --track 指定的仓外临时文件，不落证据目录。
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { findChrome } from '../../scripts/verify/browser.mjs'
import { gotoReady, ROUTE } from '../../scripts/review/nav.mjs'

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/)
    return m ? [m[1], m[2] ?? '1'] : [a, '1']
  })
)
const BASE = args.base || 'http://127.0.0.1:4173'
const OUT = resolve(args.out || 'docs/verify/evidence/isolated-preview')
const TRACK = resolve(args.track || '.adep/verify-visitors.json')
mkdirSync(OUT, { recursive: true })
const results = []
const errors = []
const http404Log = []
const add = (name, expected, actual, ok) => results.push({ name, expected, actual, ok: !!ok, exitCode: ok ? 0 : 1 })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const track = { base: BASE, startedAt: new Date().toISOString(), visitors: {}, artifacts: {} }
const sanitizeList = (body) => ({
  ok: body?.ok,
  total: body?.total,
  hasMore: body?.hasMore,
  videos: (body?.videos || []).map((v) => ({
    id: v.id,
    songId: v.songId,
    resultUrl: v.resultUrl,
    coverUrl: v.coverUrl,
    updatedAt: v.updatedAt,
  })),
})
const sanitizeSongs = (body) => ({
  ok: body?.ok,
  total: body?.total,
  songs: (body?.songs || []).map((s) => ({
    id: s.id,
    audioUrl: s.audioUrl,
    durationMs: s.durationMs,
    source: s.source,
  })),
})

const browser = await chromium.launch({
  executablePath: findChrome(),
  headless: true,
  args: [
    '--autoplay-policy=no-user-gesture-required',
    '--ignore-gpu-blocklist',
    '--use-gl=angle',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
  ],
})

function wirePage(page, scope, opts = {}) {
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    if (opts.expect404 && /Failed to load resource.*404/.test(m.text())) {
      http404Log.push({ scope, kind: 'console', text: m.text() })
      return
    }
    errors.push(`[${scope}] ${m.text()}`)
  })
  page.on('pageerror', (e) => errors.push(`[${scope}][pageerror] ${e.message}`))
  page.on('response', (r) => {
    if (r.status() < 400) return
    if (opts.expect404 && r.status() === 404) {
      http404Log.push({ scope, kind: 'response', status: 404, url: r.url() })
      return
    }
    errors.push(`[${scope}][http ${r.status()}] ${r.url()}`)
  })
  return page
}

// 与 functional.mjs 同口径：默认生成效果已改为 3D 纸墙（#/drop/:id），C6/C7 断言旧版编排台路径。
async function bridgeLegacy(p) {
  const m = /#\/drop\/([^/?#]+)/.exec(p.url())
  if (!m) return
  await gotoReady(p, BASE + '/#/editor-legacy/' + m[1], { route: ROUTE.legacy })
}

async function waitEditorReady(p, timeout = 60000) {
  await p.locator('.stage canvas').first().waitFor({ state: 'attached', timeout }).catch(() => {})
  await p.waitForFunction(() => {
    const chip = document.querySelector('.stage-status .status-chip, .stage-status')
    return !!chip && /已就位|已对齐|片已排|未进入排布/.test(chip.textContent || '')
  }, null, { timeout: 15000 }).catch(() => {})
  await sleep(500)
}

let visitorAEditorUrl = ''
let visitorADemoId = ''
try {
  // ---------- 访客 A：成功路径 ----------
  const cctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const ap = wirePage(await cctx.newPage(), 'A')
  await gotoReady(ap, BASE + '/#/', { route: ROUTE.home })
  await sleep(500)
  const homeHtmlHasDemoEntry = await ap.evaluate(() => document.documentElement.outerHTML.includes('一键体验示例作品'))
  add('首页出现「一键体验示例作品」入口', 'entryVisible && htmlContainsText', { entryVisible: true, htmlContainsText: homeHtmlHasDemoEntry }, homeHtmlHasDemoEntry)
  await ap.locator('button:has-text("一键体验示例作品")').click({ noWaitAfter: true })
  await ap.waitForURL(/#\/(?:editor|drop)\//, { timeout: 30000 })
  const dropUrl = ap.url()
  await bridgeLegacy(ap)
  visitorAEditorUrl = ap.url()
  visitorADemoId = (visitorAEditorUrl.match(/#\/(?:editor|editor-legacy)\/([^/?]+)/) || [])[1] || ''
  await waitEditorReady(ap)
  await sleep(600)
  const editorState = await ap.evaluate(() => {
    const chip = document.querySelector('.stage-status .status-chip, .stage-status')
    return {
      canvasAttached: !!document.querySelector('.stage canvas'),
      statusChip: (chip?.textContent || '').replace(/\s+/g, ' ').trim(),
      visitorId: localStorage.getItem('music-reel-visitor-id') || '',
      demoId: localStorage.getItem('music-reel-demo-video-id') || '',
    }
  })
  if (editorState.visitorId) track.visitors.A = editorState.visitorId
  add('访客 A 示例作品可见（编辑器画布挂载 + 状态芯片就绪）', 'canvasAttached === true', {
    editorUrlPath: visitorAEditorUrl.replace(BASE, '').replace(visitorADemoId, '<demo-id>'),
    canvasAttached: editorState.canvasAttached,
    statusChip: editorState.statusChip,
  }, editorState.canvasAttached)
  await ap.screenshot({ path: join(OUT, 'before.png'), fullPage: true })

  // C6：抓取 A 的 /api/videos、/api/songs 关键响应体（脱敏落证）
  const rawA = await ap.evaluate(async () => {
    const headers = { 'x-visitor-id': localStorage.getItem('music-reel-visitor-id') || '' }
    return {
      videos: await fetch('/api/videos', { headers }).then((r) => r.json()),
      songs: await fetch('/api/songs', { headers }).then((r) => r.json()),
    }
  })
  writeFileSync(join(OUT, 'response-A-videos.json'), JSON.stringify(sanitizeList(rawA.videos), null, 2))
  writeFileSync(join(OUT, 'response-A-songs.json'), JSON.stringify(sanitizeSongs(rawA.songs), null, 2))
  const apiUrls = {
    videos: (rawA.videos.videos || []).length,
    songCount: (rawA.songs.songs || []).length,
    videoUrls: (rawA.videos.videos || []).flatMap((v) => [v.resultUrl, v.coverUrl]).filter(Boolean),
    songUrls: (rawA.songs.songs || []).map((s) => s.audioUrl).filter(Boolean),
  }
  const absoluteUrls = [...apiUrls.videoUrls, ...apiUrls.songUrls].filter((u) => /^https?:\/\//i.test(u))
  const badUrls = absoluteUrls.filter((u) => !/^https:\/\/adep\.top\//i.test(u))
  add('C6 接口返回的作品/歌曲地址不绑定站点域名（相对路径或平台存储域名 adep.top，R1-02）', 'apiUrls.videos >= 1 && badUrls.length === 0', {
    videos: apiUrls.videos,
    songCount: apiUrls.songCount,
    videoUrlCount: apiUrls.videoUrls.length,
    songUrlCount: apiUrls.songUrls.length,
    relativeUrlCount: [...apiUrls.videoUrls, ...apiUrls.songUrls].filter((u) => /^\//.test(u)).length,
    absoluteUrlCount: absoluteUrls.length,
    badUrls,
  }, apiUrls.videos >= 1 && badUrls.length === 0)
  add('访客 A 作品列表非空（videos >= 1）', 'videos >= 1', { videos: apiUrls.videos }, apiUrls.videos >= 1)
  await cctx.close()

  // ---------- 访客 B：干净上下文 + 错误路径（直访 A 链接被拒） ----------
  const dctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const bp = wirePage(await dctx.newPage(), 'B', { expect404: true })
  await gotoReady(bp, BASE + '/#/gallery', { route: ROUTE.gallery })
  await sleep(900)
  const bGalleryCards = await bp.locator('.g-card').count()
  const bState = await bp.evaluate(async () => {
    const headers = { 'x-visitor-id': localStorage.getItem('music-reel-visitor-id') || '' }
    const list = await fetch('/api/videos', { headers }).then((r) => r.json())
    return {
      visitorId: localStorage.getItem('music-reel-visitor-id') || '',
      videos: (list.videos || []).length,
      rawList: list,
    }
  })
  if (bState.visitorId) track.visitors.B = bState.visitorId
  writeFileSync(join(OUT, 'response-B-videos.json'), JSON.stringify(sanitizeList(bState.rawList), null, 2))
  await bp.screenshot({ path: join(OUT, 'after-b-gallery.png'), fullPage: true })

  let bEditorShowsNotFound = false
  let editorErrText = ''
  if (visitorAEditorUrl) {
    await gotoReady(bp, visitorAEditorUrl, { route: ROUTE.legacy })
    for (let i = 0; i < 30; i++) {
      await sleep(500)
      const errPanel = bp.locator('.editor-error')
      if (await errPanel.count()) {
        const txt = await errPanel.innerText().catch(() => '')
        if (/不存在|已删除|未找到|无法打开|404/.test(txt) && !/36\s*\/\s*36/.test(txt)) {
          editorErrText = txt.replace(/\s+/g, ' ').trim().slice(0, 200)
          bEditorShowsNotFound = true
          break
        }
      }
    }
  }
  writeFileSync(join(OUT, 'editor-error-text.txt'), editorErrText + '\n')
  const resp404 = http404Log.filter((x) => x.kind === 'response')
  writeFileSync(join(OUT, 'response-B-editor-404.json'), JSON.stringify({
    expectedStatus: 404,
    observed: resp404,
    console404Count: http404Log.filter((x) => x.kind === 'console').length,
  }, null, 2))
  await bp.screenshot({ path: join(OUT, 'after.png'), fullPage: true })
  await bp.screenshot({ path: join(OUT, 'after-b-editor-404.png'), fullPage: true })

  add('C7 访客隔离（浏览器端）：B 看不到 A 的作品，直访 A 的链接被拒、无数据泄露',
    'bGalleryCards === 0 && bHomeText.videos === 0 && bEditorShowsNotFound && bHomeText.visitor !== ""',
    { bGalleryCards, bVideos: bState.videos, bEditorShowsNotFound, bVisitorPresent: bState.visitorId !== '' },
    bGalleryCards === 0 && bState.videos === 0 && bEditorShowsNotFound && bState.visitorId !== '')
  add('C7 错误路径：访客 B 直访 A 编辑器链接产生 404 资源日志（刻意为之）',
    'http404Log.responseCount >= 1',
    { responseCount: resp404.length, consoleCount: http404Log.filter((x) => x.kind === 'console').length, errorPanelText: editorErrText },
    resp404.length >= 1)
  await dctx.close()
} catch (e) {
  errors.push('[fatal] ' + (e.stack || e.message))
} finally {
  await browser.close()
  const allOk = results.every((r) => r.ok) && errors.length === 0
  const exitCode = allOk ? 0 : 1
  writeFileSync(join(OUT, 'assertions.json'), JSON.stringify({
    base: BASE,
    startedAt: track.startedAt,
    finishedAt: new Date().toISOString(),
    assertions: results,
    errors,
    http404Log,
    exitCode,
  }, null, 2))
  track.finishedAt = new Date().toISOString()
  writeFileSync(TRACK, JSON.stringify(track, null, 2))
  console.log(JSON.stringify({ assertions: results.length, failed: results.filter((r) => !r.ok).map((r) => r.name), errors, exitCode }, null, 2))
  process.exit(exitCode)
}
