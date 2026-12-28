// P2-66 AI 音乐生成闭环 · 浏览器端到端门禁（verify:ai-music-e2e）。
// 复用既有 dev server（DEV_URL，默认 5173，同 verify:drop / verify:auto:e2e），不另起 vite 实例——
// 本地第二实例的存储直链签名 / CORS 是平台本地限制，不是本项目代码；本门禁只验产品链路。
//   本地 stub 音乐桥接（Bun.serve）提供 /suno/generate、/suno/feed/<id>、/v1/audio/music/<id>/content；
//   content 成功段返回真的 45.87s MP3 夹具，失败段返回 text/html 错误页。
// 成功路径：AI 配置弹窗（申请链接 / 帮助悬浮 / env 名标注）→ 填提示词 + 歌词 → 生成 →
//          页面实测「实际 45.9 秒」（不是请求的 120）→ 落库 songs.duration_ms == 实测 →
//          audio_url 指向本项目存储 → 进纸墙 hits>0 / sections>=1 → 导出 done → 分享页可播。
// 失败路径：stub 返回 text/html → 失败面板中文可读、无脏文本、重试按钮不卡死。
// 运行：先 bun run dev，再 bun run verify:ai-music-e2e
// 注：浏览器不可用 / dev server 未起时明确 skip 退出（不静默通过）。
import { existsSync, mkdirSync, readFileSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { launchBrowser, assertDevServer, DEV_URL } from './browser.mjs'
import { gotoReady, ROUTE } from '../review/nav.mjs'

const ROOT = new URL('../../', import.meta.url).pathname
const OUT_DIR = join(ROOT, 'output', 'p266')
const FIX_DIR = join(OUT_DIR, 'fixtures')
const REAL_MP3 = '/tmp/suno120.mp3'
const FIX_MP3 = join(FIX_DIR, 'suno120.mp3')

const EXPECTED_SEC = 45.871020
const EXPECTED_MS = Math.round(EXPECTED_SEC * 1000)

let fails = 0
function ok(cond, msg, extra = '') {
  if (cond) console.log(`  ✓ ${msg}${extra ? `  ${extra}` : ''}`)
  else { fails++; console.error(`  ✗ ${msg}${extra ? `  ${extra}` : ''}`) }
}

// ---------- 夹具：优先复用 /tmp 真实 45.87s MP3；缺则 ffmpeg 造 45s 静音 MP3 ----------
function ensureFixture() {
  mkdirSync(FIX_DIR, { recursive: true })
  if (existsSync(FIX_MP3)) return FIX_MP3
  if (existsSync(REAL_MP3)) { copyFileSync(REAL_MP3, FIX_MP3); return FIX_MP3 }
  console.log('  · 无真实 MP3 夹具，用 ffmpeg 造 45s 静音 MP3')
  spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '45', '-b:a', '64k', FIX_MP3])
  return FIX_MP3
}

// ---------- 本地 stub 音乐桥接 ----------
let stubMode = 'audio' // 'audio' | 'html'
let stub
function startStub() {
  const audioBytes = readFileSync(FIX_MP3)
  stub = Bun.serve({
    port: 0,
    fetch(req) {
      const url = new URL(req.url)
      if (url.pathname === '/suno/generate' && req.method === 'POST') {
        return Response.json({ id: 'mock_task', status: 'queued' })
      }
      if (/^\/suno\/feed\/(.+)/.test(url.pathname)) {
        return Response.json({
          status: 'completed',
          audio_url: `http://127.0.0.1:${stub.port}/v1/audio/music/mock_task/content`,
          duration: 120,
          title: 'AI 测试曲',
          lyrics: '月光落在窗台\n风轻轻吹来',
        })
      }
      if (url.pathname === '/v1/audio/music/mock_task/content') {
        if (stubMode === 'html') {
          return new Response('<html><body>Bad Gateway 502</body></html>', {
            headers: { 'content-type': 'text/html' },
          })
        }
        return new Response(audioBytes, { headers: { 'content-type': 'audio/mpeg' } })
      }
      return new Response('not found', { status: 404 })
    },
  })
  return stub
}

async function openConfig(page) {
  await page.locator('.ai-status-bar .ai-status-btn, .ai-cfg-btn').first().click()
  await page.waitForSelector('.ai-dialog', { timeout: 5000 })
}

async function saveConfig(page, stubBase) {
  await page.locator('#ai-f-base').fill(stubBase)
  await page.locator('#ai-f-key').fill('stub-key')
  await page.locator('#ai-f-model').fill('minimax-music-3')
  await page.getByRole('button', { name: /保存配置/ }).click()
  await page.waitForSelector('.ai-dialog', { state: 'hidden', timeout: 5000 })
}

async function main() {
  ensureFixture()
  await assertDevServer()
  const stubServer = startStub()
  const stubBase = `http://127.0.0.1:${stubServer.port}/suno`
  console.log(`dev server：${DEV_URL}；stub 桥接：${stubBase}`)

  const browser = await launchBrowser()
  const errors = []

  try {
    // ================= 成功路径 =================
    console.log('\n== 成功路径：AI 配置 → 生成 → 实测时长 → 纸墙 → 导出 → 分享可播 ==')
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } })
      await ctx.addInitScript(() => {
        try { if (!localStorage.getItem('music-reel-visitor-id')) localStorage.setItem('music-reel-visitor-id', 'mr-aimusic-e2e-' + Date.now()) } catch { /* 忽略 */ }
      })
      const page = await ctx.newPage()
      page.on('console', (m) => { if (m.type() === 'error') errors.push('[success] ' + m.text()) })
      page.on('pageerror', (e) => errors.push('[success] PAGEERROR ' + e.message))
      page.on('requestfailed', (r) => {
        const fail = r.failure()?.errorText || ''
        if (fail === 'net::ERR_ABORTED') return // 路由切换/卸载导致的中止，非真实失败
        errors.push('[success] REQFAIL ' + r.url() + ' :: ' + fail)
      })
      page.on('response', async (r) => {
        try {
          // 本地环境下布局缓存回写 / 起音缓存回写是尽力而为的 404（线上有对应路由），不计入报错。
          if (/\/api\/layouts$/.test(r.url()) || /\/api\/songs\/onsets/.test(r.url())) return
          if (r.status() >= 400) {
            let body = ''
            try { body = (await r.text()).slice(0, 160) } catch { /* 忽略 */ }
            errors.push(`[success] HTTP ${r.status()} ${r.request().method()} ${r.url()} :: ${body}`)
          }
        } catch { /* 页面卸载/导航导致取响应失败，忽略（错误由 errors 数组外的断言路径兜底） */ }
      })

      await gotoReady(page, DEV_URL + '/#/composer', { route: ROUTE.composer })

      // 打开 AI 配置弹窗
      await openConfig(page)
      const dialog = page.locator('.ai-dialog')

      // env 名标注：5 个字段都带 MUSIC_ 徽标
      const envBadges = await dialog.locator('.ai-env').allInnerTexts()
      ok(['MUSIC_PROVIDER', 'MUSIC_API_BASE', 'MUSIC_API_KEY', 'MUSIC_MODEL', 'MUSIC_STYLE_DEFAULT'].every((k) => envBadges.includes(k)),
        '5 个字段都标出对应 env 名', envBadges.join('/'))
      // 「如何申请」链接存在且 href 非空 http(s)
      const applyHrefs = await dialog.locator('.ai-apply').evaluateAll((els) => els.map((a) => a.getAttribute('href') || ''))
      ok(applyHrefs.length >= 3 && applyHrefs.every((h) => /^https?:\/\//.test(h)), '每个字段都有「如何申请」跳转链接且 href 非空', applyHrefs.slice(0, 3).join(','))
      // 「?」帮助悬浮出文案
      await dialog.locator('.ai-help-btn').nth(1).hover()
      await page.waitForTimeout(250)
      ok(await dialog.locator('.ai-tip').nth(1).isVisible(), '悬浮 ? 按钮显示教程文案')

      await saveConfig(page, stubBase)

      // 填提示词 + 歌词，请求 120 秒
      await page.locator('#ai-prompt').fill('雨夜钢琴，治愈氛围')
      await page.locator('#ai-lyrics').fill('月光落在窗台\n风轻轻吹来')
      await page.locator('#ai-dur').fill('120')
      await page.getByRole('button', { name: /生成音乐/ }).click()

      // 等歌曲卡片或失败面板
      await page.waitForFunction(() => document.querySelector('.song-card') || document.querySelector('.gen-failure'), null, { timeout: 30000 })
      const failPanel = await page.$('.gen-failure')
      if (failPanel) {
        const txt = await failPanel.innerText()
        ok(false, '成功路径不应出现失败面板', txt.slice(0, 120))
      } else {
        await page.waitForSelector('.song-card', { timeout: 10000 })
        const statusText = await page.locator('.status-line').innerText()
        const mActual = /实际\s*([0-9]+(?:\.[0-9]+)?)\s*秒/.exec(statusText)
        ok(!!mActual, `页面显示实测时长标注：${statusText.trim().slice(0, 60)}`)
        const shownSec = mActual ? Number(mActual[1]) : NaN
        ok(Number.isFinite(shownSec) && Math.abs(shownSec - EXPECTED_SEC) < 1.0, `页面实测 ≈ ${EXPECTED_SEC}s（实际 ${shownSec}s，非请求 120s）`)
        ok(!/120\s*秒/.test(statusText) || mActual, '标注未采用请求的 120 秒回声值')

        // 落库真值：songs.duration_ms == 实测，不等于 120000
        const songs = await page.evaluate(async () => {
          const res = await fetch('/api/songs', { headers: { 'x-visitor-id': localStorage.getItem('music-reel-visitor-id') || '' } })
          return res.json()
        })
        const row = [...(songs?.songs || [])][0]
        ok(row, '后端可读到本次生成的歌曲行')
        if (row) {
          ok(Math.abs(row.durationMs - EXPECTED_MS) <= 50, `songs.duration_ms=${row.durationMs} 等于实测 ${EXPECTED_MS}ms（±50ms）`)
          ok(row.durationMs !== 120000, 'songs.duration_ms 不等于回声的 120000ms')
          ok(row.audioUrl && !row.audioUrl.includes(`127.0.0.1:${stub.port}`), 'audio_url 指向本项目存储，不回指桥接地址')
        }

        // 进纸墙
        await page.click('.song-card .btn.primary')
        await page.waitForFunction(() => /^#\/drop\//.test(location.hash), null, { timeout: 15000 })

        await page.waitForFunction(() => {
          const t = window.__dropTiming
          return !!(t && t.hits > 0 && t.sections >= 1)
        }, null, { timeout: 60000 })
        const timing = await page.evaluate(() => window.__dropTiming || null)
        ok(timing && timing.hits > 0, '纸墙建成：碰撞数 > 0', `hits=${timing?.hits} sections=${timing?.sections}`)
        ok(timing && timing.sections >= 1, '纸墙分段 ≥ 1', `sections=${timing?.sections}`)

        const bodyText = await page.locator('body').innerText()
        ok(!/NaN|undefined|Infinity/.test(bodyText), '纸墙页面无 NaN/undefined/Infinity 脏文本')

        // 导出
        await page.click('.drop-actions button.btn.primary')
        await page.waitForFunction(() => {
          const e = window.__dropExport?.()
          return !!e && ['done', 'error', 'cancelled'].includes(e.phase)
        }, null, { timeout: 600000 })
        const obs = await page.evaluate(() => window.__dropExport?.() || null)
        ok(obs?.phase === 'done' && !obs?.lastError, '导出登记落定（phase=done，无错误）',
          `phase=${obs?.phase} frames=${obs?.frames} lastError=${obs?.lastError || ''}`)

        const shareBtn = await page.$('[data-testid=export-report] [data-testid=share-entry]')
        ok(!!shareBtn, '导出后当前会话出现「分享」入口')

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
          const code = /\/api\/share\/([A-HJKMNP-Z2-9]{8})/.exec(dlg)?.[1]
          ok(/链接已开启/.test(dlg) && code, '分享弹层给出 /api/share/<code> 链接', dlg.slice(0, 80))
          if (code) {
            const sp = await browser.newPage()
            await sp.goto(`${DEV_URL}/api/share/${code}`, { waitUntil: 'domcontentloaded' })
            await sp.waitForFunction(() => {
              const v = document.querySelector('video')
              if (v) return v.readyState >= 2
              return document.querySelectorAll('a[download]').length > 0
            }, null, { timeout: 20000 })
            const shareMeta = await sp.evaluate(() => {
              const v = document.querySelector('video')
              const parts = document.querySelectorAll('a[download]').length
              return { hasVideo: !!v, readyState: v ? v.readyState : null, parts }
            })
            ok(shareMeta.hasVideo ? shareMeta.readyState >= 2 : shareMeta.parts > 0,
              '分享页可播：<video> readyState≥2 或有分片下载入口', JSON.stringify(shareMeta))
            await sp.close()
          }
        }
      }
      await ctx.close()
    }

    if (errors.length) console.log('  · 成功段报错：', errors.slice(0, 20).join(' | '))

    // ================= 失败路径：stub 返回 text/html =================
    console.log('\n== 失败路径：桥接返回 HTML 错误页 → 失败面板可读、不卡死 ==')
    {
      stubMode = 'html'
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } })
      await ctx.addInitScript(() => {
        try { if (!localStorage.getItem('music-reel-visitor-id')) localStorage.setItem('music-reel-visitor-id', 'mr-aimusic-fail-' + Date.now()) } catch { /* 忽略 */ }
      })
      const page = await ctx.newPage()
      page.on('pageerror', (e) => errors.push('[fail] PAGEERROR ' + e.message))
      page.on('requestfailed', (r) => {
        const fail = r.failure()?.errorText || ''
        if (fail === 'net::ERR_ABORTED') return
        errors.push('[fail] REQFAIL ' + r.url() + ' :: ' + fail)
      })
      page.on('response', (r) => { if (r.status() >= 400) errors.push(`[fail] HTTP ${r.status()} ${r.request().method()} ${r.url()}`) })
      await gotoReady(page, DEV_URL + '/#/composer', { route: ROUTE.composer })

      await openConfig(page)
      await saveConfig(page, stubBase)

      await page.locator('#ai-prompt').fill('短曲')
      await page.locator('#ai-lyrics').fill('几句词')
      await page.getByRole('button', { name: /生成音乐/ }).click()

      await page.waitForFunction(() => document.querySelector('.gen-failure') || document.querySelector('.status-line.error'), null, { timeout: 30000 })
      const failPanel = await page.$('.gen-failure')
      const failTxt = failPanel
        ? await page.locator('.gen-failure .guard-reason').innerText()
        : await page.locator('.status-line.error').innerText()
      ok(/音频|音频内容|错误页|content-type|不是/.test(failTxt), '失败归因中文可读', failTxt.slice(0, 100))
      ok(!/NaN|undefined|Infinity/.test(failTxt), '失败文案无 NaN/undefined/Infinity')
      const retryDisabled = await page.locator('.gen-failure button.btn.primary').first().getAttribute('disabled')
      ok(retryDisabled === null, '重试按钮未 disabled 卡死')
      await ctx.close()
    }

    ok(errors.length === 0, `浏览器控制台无报错（${errors.length} 条）`, errors.slice(0, 20).join(' | '))

    // ================= 402：余额不足（站点 env 扣费路径） =================
    console.log('\n== 402：余额 0 + 单价 10 → 积分不足面板可读、含真实 10/0、不卡死 ==')
    {
      // 先读站点定价：env 未配置音乐服务时本环境不具备 402 前提，跳过本子项（不算通过）。
      const prRes = await fetch(DEV_URL + '/api/points', { headers: { 'x-visitor-id': 'mr-aimusic-zero-pricing' } })
      const pricing = await prRes.json()
      if (!pricing?.pricing?.siteConfigured) {
        console.log('  · skip：当前环境站点 env 未配置音乐服务，402 本子项不适用')
      } else {
        const cost = Number(pricing.pricing.aiMusicCost) || 10
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } })
        await ctx.addInitScript(() => {
          try { if (!localStorage.getItem('music-reel-visitor-id')) localStorage.setItem('music-reel-visitor-id', 'mr-aimusic-zero-' + Date.now()) } catch { /* 忽略 */ }
        })
        const z = await ctx.newPage()
        z.on('pageerror', (e) => errors.push('[402] PAGEERROR ' + e.message))
        z.on('requestfailed', (r) => errors.push('[402] REQFAIL ' + r.url()))
        await gotoReady(z, DEV_URL + '/#/composer', { route: ROUTE.composer })

        // 不打开/保存 BYOK 配置 → 走站点 env 配置（source=env，扣费生效）。
        await z.locator('#ai-prompt').fill('余额不足测试')
        await z.locator('#ai-lyrics').fill('几句词')
        await z.getByRole('button', { name: /生成音乐/ }).click()

        await z.waitForFunction(() => {
          const el = document.querySelector('.status-line.error, .gen-failure')
          return !!el && /积分余额不足|积分不足/.test(el.innerText)
        }, null, { timeout: 15000 })
        const zeroTxt = await z.evaluate(() => {
          const el = document.querySelector('.status-line.error, .gen-failure')
          return el ? el.innerText.replace(/\s+/g, ' ').trim() : ''
        })
        ok(/积分余额不足/.test(zeroTxt), '页面出现可读「积分余额不足」归因', zeroTxt.slice(0, 80))
        ok(zeroTxt.includes(String(cost)), `文案带真实所需积分 ${cost}`, zeroTxt.slice(0, 80))
        ok(/当前余额 0|余额 0|0 积分/.test(zeroTxt), '文案带真实当前余额 0', zeroTxt.slice(0, 80))
        ok(!/NaN|undefined|Infinity/.test(zeroTxt), '402 文案无 NaN/undefined/Infinity')
        const genDisabled = await z.getByRole('button', { name: /生成音乐/ }).getAttribute('disabled')
        ok(genDisabled === null, '生成按钮未 disabled 卡死')
        await ctx.close()
      }
    }
  } finally {
    if (browser) await browser.close()
    if (stubServer) stubServer.stop(true)
  }
}

try {
  await main()
} catch (e) {
  if (/未找到 Chrome|playwright|browser|连不上开发服务器/i.test(e.message)) {
    console.log(`\n· skip：无可用浏览器 / dev server 未起（${e.message}）；未跑本门禁不算通过`)
    process.exit(0)
  }
  console.error('\n✗ verify:ai-music-e2e 失败：', e.message)
  process.exit(1)
}

if (fails) {
  console.error(`\n✗ verify:ai-music-e2e 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:ai-music-e2e 全部通过')
