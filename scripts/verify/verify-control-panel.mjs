// v3.200 编排台控制面板重设计门禁（需先 bun run dev）：
// 常驻播放坞（调任意参数随时能播）+ 分组快捷导航 + E-31 漏迁样式补齐 + 紧凑排版。
import { DEV_URL, launchBrowser, assertDevServer } from './browser.mjs'
import { ensureDemoVideo } from './fixture-video.mjs'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const drop = read('../../web/src/pages/Drop.vue')
const playback = read('../../web/src/components/drop/PlaybackControls.vue')
const fails = []
const ok = (msg, cond, extra = '') => {
  if (cond) console.log(`✓ ${msg}${extra ? `  ${extra}` : ''}`)
  else { console.log(`✗ ${msg}${extra ? `  ${extra}` : ''}`); fails.push(msg) }
}

console.log('== 静态结构与样式 ==')
ok('播放坞 sticky 常驻 + 分组导航', /\.side-dock\s*\{[^}]*position:\s*sticky/.test(drop) && drop.includes('class="side-nav"'))
ok('六组参数分组齐全', ['visual', 'multi', 'align', 'lyrics', 'sections', 'tools'].every((g) => drop.includes(`data-group="${g}"`)))
ok('分组默认全展开（不隐藏既有控件）', /v-show="!collapsedGroups\./.test(drop) && !/v-if="!collapsedGroups\./.test(drop))
ok('分组导航使用面板内滚动、不滚走预览', /side\.scrollTo\(\{ top:/.test(drop) && /window\.scrollTo\(\{ top:/.test(drop))
ok('播放条压缩为三行且画质横排', ['pb-top', 'quality-row', 'pb-seek'].every((c) => playback.includes(c)) && /\.drop-page \.quality-row\s*\{[^}]*display:\s*flex/.test(drop))
ok('移动端播放坞避开 sticky 顶栏', /top:\s*var\(--topbar-h/.test(drop))
ok('导出条「比例」标签不竖排', /\.fmt-field \.lab\s*\{[^}]*white-space:\s*nowrap/.test(drop))
for (const sel of ['camera-grid', 'diag-lanes', 'cover-candidate', 'instrument-role-grid', 'structure-list', 'preset-box', 'version-list', 'anomaly-list']) {
  ok(`补齐 E-31 漏迁样式 .${sel}`, drop.includes(`.drop-page .${sel}`))
}

console.log('\n== 桌面浏览器实测 ==')
await assertDevServer()
const browser = await launchBrowser()
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  const VIDEO_ID = await ensureDemoVideo(page)
  await page.goto(`${DEV_URL}/#/drop/${VIDEO_ID}`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => !!document.querySelector('.drop-page') && !document.querySelector('[data-testid="play-btn"]')?.disabled, null, { timeout: 90000 })

  const base = await page.evaluate(() => {
    const side = document.querySelector('.drop-side')
    const dock = document.querySelector('.side-dock')
    const bar = document.querySelector('.playbar')
    return {
      sideScrollH: side.scrollHeight,
      sideClientH: side.clientHeight,
      dockH: Math.round(dock.getBoundingClientRect().height),
      barH: Math.round(bar.getBoundingClientRect().height),
      pbTopH: Math.round(document.querySelector('.pb-top').getBoundingClientRect().height),
      navCount: Array.from(document.querySelectorAll('.nav-chip')).filter((b) => b.offsetParent).length,
      dockVar: getComputedStyle(document.querySelector('.drop-page')).getPropertyValue('--dock-h'),
    }
  })
  ok('经典模式侧栏显著紧凑（<3200px，原 4190px）', base.sideScrollH < 3200, `scrollH=${base.sideScrollH}`)
  ok('播放坞紧凑（<200px）且首行单行', base.dockH < 200 && base.pbTopH < 45, `dock=${base.dockH} top=${base.pbTopH}`)
  ok('分组导航 5 组（经典模式隐藏多球组）', base.navCount === 5, `navs=${base.navCount}`)
  ok('坞高实测写入 --dock-h', !!base.dockVar && parseInt(base.dockVar) >= base.dockH - 2, base.dockVar)

  await page.evaluate(() => { const s = document.querySelector('.drop-side'); s.scrollTop = s.scrollHeight })
  await page.waitForTimeout(250)
  const scrolled = await page.evaluate(() => {
    const side = document.querySelector('.drop-side').getBoundingClientRect()
    const dock = document.querySelector('.side-dock').getBoundingClientRect()
    const play = document.querySelector('[data-testid="play-btn"]').getBoundingClientRect()
    return { scrollTop: Math.round(document.querySelector('.drop-side').scrollTop), dockTop: Math.round(dock.top), sideTop: Math.round(side.top), playVisible: play.top >= side.top && play.bottom <= side.bottom }
  })
  ok('滚动参数到底部后播放坞仍吸顶常驻', scrolled.scrollTop > 1000 && Math.abs(scrolled.dockTop - scrolled.sideTop) <= 2 && scrolled.playVisible,
    `scrollTop=${scrolled.scrollTop} dockTop=${scrolled.dockTop} sideTop=${scrolled.sideTop}`)

  await page.click('[data-testid="panel-nav-tools"]')
  await page.waitForTimeout(650)
  const nav = await page.evaluate(() => {
    const g = document.querySelector('[data-group="tools"]').getBoundingClientRect()
    const dock = document.querySelector('.side-dock').getBoundingClientRect()
    return { gap: Math.round(g.top - dock.bottom), active: document.querySelector('.nav-chip.active')?.textContent, scrollY: Math.round(window.scrollY) }
  })
  ok('点分组导航精准定位到常驻坞下方', nav.gap >= 0 && nav.gap <= 24 && nav.active === '校验·版本', `gap=${nav.gap} active=${nav.active}`)
  ok('分组导航不滚走页面/预览画布', nav.scrollY === 0, `scrollY=${nav.scrollY}`)

  await page.click('[data-group="tools"] .group-head .mini')
  const collapsed = await page.evaluate(() => getComputedStyle(document.querySelector('[data-group="tools"] .group-body')).display)
  await page.click('[data-group="tools"] .group-head .mini')
  const expanded = await page.evaluate(() => getComputedStyle(document.querySelector('[data-group="tools"] .group-body')).display)
  ok('分组可手动收起 / 展开', collapsed === 'none' && expanded !== 'none', `${collapsed} → ${expanded}`)

  await page.click('[data-testid="render-mode-multi"]')
  await page.waitForFunction(() => window.__dropTiming?.renderMode === 'multi' && !document.querySelector('[data-testid="play-btn"]')?.disabled, null, { timeout: 90000 })
  const multi = await page.evaluate(() => ({
    navVisible: !!document.querySelector('[data-testid="panel-nav-multi"]')?.offsetParent,
    group: !!document.querySelector('[data-group="multi"]'),
    navCount: Array.from(document.querySelectorAll('.nav-chip')).filter((b) => b.offsetParent).length,
  }))
  ok('切多球模式后多球分组与导航出现', multi.navVisible && multi.group && multi.navCount === 6, `navs=${multi.navCount}`)
} finally { await browser.close() }

console.log('\n== 移动端 390×844 实测 ==')
try {
  const browser2 = await launchBrowser()
  const p = await browser2.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`${DEV_URL}/#/`, { waitUntil: 'domcontentloaded' })
  const VIDEO_ID = await ensureDemoVideo(p)
  await p.goto(`${DEV_URL}/#/drop/${VIDEO_ID}`, { waitUntil: 'domcontentloaded' })
  await p.waitForFunction(() => !!document.querySelector('.drop-page') && !document.querySelector('[data-testid="play-btn"]')?.disabled, null, { timeout: 90000 })
  await p.evaluate(() => window.scrollTo(0, 900))
  await p.waitForTimeout(300)
  const m = await p.evaluate(() => {
    const dock = document.querySelector('.side-dock').getBoundingClientRect()
    const bar = document.querySelector('[data-testid=sticky-export]').getBoundingClientRect()
    const play = document.querySelector('[data-testid="play-btn"]').getBoundingClientRect()
    return {
      dockTop: Math.round(dock.top),
      topbarH: Math.round(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h')) || 0),
      playVisible: play.top >= dock.top && play.bottom <= dock.bottom,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      aboveExport: dock.bottom <= bar.top,
    }
  })
  ok('移动端播放坞贴在顶栏下方且播放按钮可见', Math.abs(m.dockTop - m.topbarH) <= 2 && m.playVisible, `dockTop=${m.dockTop} topbarH=${m.topbarH}`)
  ok('移动端无横向溢出且不与底部导出条重叠', m.overflow === 0 && m.aboveExport, `overflow=${m.overflow}`)
  await browser2.close()
} finally { /* 已关闭 */ }

ok('全程无页面异常', errors.length === 0, errors.join(' | '))
if (fails.length) { console.error(`\n✗ verify:control-panel 失败 ${fails.length} 项`); process.exit(1) }
console.log('\n✓ verify:control-panel 全部通过')
