// 效果模式门禁（v1 经典效果默认 / 多球可选）：
// 1) 默认模式与开关语义：classic 为默认，多球必须显式开启；
// 2) 经典链路与 v1 逐字节同源：mdPlanClassic、classic/js/level.js、classic/js/props.js；
// 3) 经典引擎运行时：LEVEL_VERSION=2、单球、碰撞点全贴真实起音，且与 v1 编排输出逐字段一致；
// 4) 接线守卫：Drop.vue 的模式选择、配置持久化、引擎/预算按模式切换，SW 缓存前缀不被破坏。
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync, cpSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '../..')
const read = (p) => readFileSync(join(root, p), 'utf8')
const gitShow = (p) => execFileSync('git', ['show', `v1:${p}`], { cwd: root, encoding: 'utf8' })

let pass = 0
const fails = []
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? `  ${detail}` : ''}`) }
  else { fails.push(`${name}${detail ? ` — ${detail}` : ''}`); console.log(`  ✗ ${name}${detail ? `  ${detail}` : ''}`) }
}

const mode = await import(pathToFileURL(join(root, 'web/src/render/renderMode.js')).href)
ok('默认效果模式为 v1 经典', mode.DEFAULT_RENDER_MODE === 'classic' && mode.normalizeRenderMode(undefined) === 'classic')
ok('任意未知值兜底经典', ['', null, 'legacy', 'MULTI'].every((v) => mode.normalizeRenderMode(v) === 'classic'))
ok('多球必须显式开启 multi', mode.normalizeRenderMode('multi') === 'multi')
ok('效果模式档位明确标出默认 / 实验',
  mode.RENDER_MODES.find((m) => m.key === 'classic')?.badge === '默认' &&
  mode.RENDER_MODES.find((m) => m.key === 'multi')?.badge === '实验')
ok('两套宿主与关卡模块隔离',
  mode.HOST_BY_MODE.classic === '/marble-drop/classic/host.html' &&
  mode.HOST_BY_MODE.multi === '/marble-drop/host.html' &&
  mode.LEVEL_BY_MODE.classic === '/marble-drop/classic/js/level.js' &&
  mode.LEVEL_BY_MODE.multi === '/marble-drop/js/level.js')

for (const f of ['public/marble-drop/classic/host.html', 'public/marble-drop/classic/js/level.js',
  'public/marble-drop/classic/js/scene.js', 'public/marble-drop/classic/js/props.js',
  'web/src/render/mdPlanClassic.js']) {
  ok(`经典文件存在 ${f}`, existsSync(join(root, f)))
}

const same = (a, b) => a === b
ok('经典 level.js 与 v1 逐字节一致', same(gitShow('public/marble-drop/js/level.js'), read('public/marble-drop/classic/js/level.js')))
ok('经典 props.js 与 v1 逐字节一致', same(gitShow('public/marble-drop/js/props.js'), read('public/marble-drop/classic/js/props.js')))
ok('经典 mdPlan 与 v1 逐字节一致', same(gitShow('web/src/render/mdPlan.js'), read('web/src/render/mdPlanClassic.js')))
const sceneDiff = read('public/marble-drop/classic/js/scene.js').replaceAll('/marble-drop/js/director_fx.js', './director_fx.js')
  .replaceAll('/marble-drop/icons/_pack/', 'icons/_pack/')
ok('经典 scene.js 仅改 2 处共享资源路径', same(gitShow('public/marble-drop/js/scene.js'), sceneDiff))
const hostClassic = read('public/marble-drop/classic/host.html')
ok('经典 host.html 仅改资源路径与兼容观测字段',
  hostClassic.includes('levelVersion: 2, balls: 1, ballInfo: [], ensemble: null, instrument: null') &&
  hostClassic.includes('/marble-drop/vendor/three.module.min.js') &&
  !hostClassic.includes('instrumentSummary'))

const lvClassic = await import(pathToFileURL(join(root, 'public/marble-drop/classic/js/level.js')).href)
const lvMulti = await import(pathToFileURL(join(root, 'public/marble-drop/js/level.js')).href)
ok('经典引擎 LEVEL_VERSION=2', Number(lvClassic.LEVEL_VERSION) === 2, `实际 ${lvClassic.LEVEL_VERSION}`)
ok('多球引擎 LEVEL_VERSION=13 已递增', Number(lvMulti.LEVEL_VERSION) === 13, `实际 ${lvMulti.LEVEL_VERSION}`)

// 运行时：经典编排 + 经典引擎产出与 v1 逐字段一致
const tmp = mkdtempSync(join(tmpdir(), 'mr-render-mode-'))
try {
  const v1PlanPath = join(tmp, 'v1-mdPlan.mjs')
  writeFileSync(v1PlanPath, gitShow('web/src/render/mdPlan.js'))
  // v1 的 mdPlan 依赖 render/ 下的纯 JS 模块（v1..main 间未改动），整目录复制供离线动态 import
  cpSync(join(root, 'web/src/render'), tmp, { recursive: true })
  const v1Plan = await import(pathToFileURL(v1PlanPath).href)
  const classicPlan = await import(pathToFileURL(join(root, 'web/src/render/mdPlanClassic.js')).href)
  const rhythm = { beats: [420, 960, 1520, 2100, 2700, 3320, 3950, 4600], strength: [0.6, 0.8, 0.5, 0.9, 0.7, 0.6, 0.8, 0.5], version: 2 }
  const lines = [{ startMs: 400, text: '小球沿着纸墙落下' }, { startMs: 2100, text: '每一拍都轻轻碰一下' }]
  const a = v1Plan.buildDropData({ title: '一致性夹具', artist: '测试', durationMs: 8000, lines, rhythm, seed: 2 })
  const b = classicPlan.buildDropData({ title: '一致性夹具', artist: '测试', durationMs: 8000, lines, rhythm, seed: 2 })
  ok('经典编排与 v1 输出逐字段一致', JSON.stringify(a) === JSON.stringify(b))
  const lv = lvClassic.attach(await lvClassic.buildLevel(b.plan, b.beats, {}, b.lyrics, b.pics))
  ok('经典关卡为单球结构（无多球分球字段）', lv.ballCount === undefined && lv.balls === undefined && !lv.ensemble)
  ok('经典关卡碰撞点全贴真实起音', lv.hits.length === rhythm.beats.length &&
    lv.hits.every((h, i) => Math.abs(h.t - rhythm.beats[i] / 1000) <= 0.025),
    `hits=${lv.hits.length} beats=${rhythm.beats.length}`)

  const { scoreFixture, stageFixture } = await import('./ensemble-fixture.mjs')
  const flavorFixture = { ...scoreFixture(), lines: [{ startMs: 400, text: '月亮还是什么温柔' }] }
  const multi = await stageFixture(flavorFixture, 2)
  const multiAgain = await stageFixture(flavorFixture, 2)
  const targetView = (stageLevel) => stageLevel.hits.map((h) => [
    h.id, h.ball, h.prop, h.fixed, h.motif, h.t, h.x, h.y, h.s, h.nx, h.ny,
  ])
  const multiPropList = (lv, sec) => {
    const s = lv.secs[sec]
    return Array.isArray(s.prop) ? s.prop : [s.prop]
  }
  ok('双球合奏碰撞目标是原版（v1）分段道具，不再强制固定 bar 挡板',
    multi.lv.ballCount === 2 && multi.lv.hits.length > 0 &&
    multi.lv.hits.every((h) => multiPropList(multi.lv, h.sec).includes(h.prop) && h.fixed !== true && h.motif === undefined),
    `props=${[...new Set(multi.lv.hits.map((h) => h.prop))].join(',')}`)
  ok('双球合奏原版碰撞目标确定性一致（同输入同输出）',
    JSON.stringify(targetView(multi.lv)) === JSON.stringify(targetView(multiAgain.lv)))
} finally {
  rmSync(tmp, { recursive: true, force: true })
}

const drop = read('web/src/pages/Drop.vue')
const modePanel = read('web/src/components/drop/ModePanel.vue')
const pkg = JSON.parse(read('package.json'))
const qualityFixture = read('scripts/review/drop-quality-fixture.mjs')
ok('效果模式面板渲染档位徽标', /m\.badge/.test(modePanel) && /class="mode-badge"/.test(modePanel))
ok('编排台展示三步出片引导与当前模式',
  /data-testid="workflow-guide"/.test(drop) &&
  /data-testid="workflow-mode"/.test(drop) &&
  /isClassic \? '经典模式 · 默认' : '多球增强 · 实验'/.test(drop))
ok('质量对照夹具注册并覆盖两态固定抽帧（经典 / 多球原版风味）',
  pkg.scripts?.['review:drop-quality'] === 'node scripts/review/drop-quality-fixture.mjs' &&
  existsSync(join(root, 'scripts/review/drop-quality-fixture.mjs')) &&
  qualityFixture.includes("render-mode-multi") &&
  qualityFixture.includes("capture('multi')") &&
  !qualityFixture.includes('classic-flavor-classic') &&
  qualityFixture.includes('contact-sheet.png') &&
  qualityFixture.includes('metrics.json'))
ok('Drop.vue 默认 cfg.renderMode=classic', /renderMode:\s*DEFAULT_RENDER_MODE/.test(drop))
ok('Drop.vue 不再提供原版风味切换开关',
  !/classic-flavor/.test(drop) && !/setClassicFlavor/.test(drop) && !/classicFlavor/.test(drop))
ok('Drop.vue 持久化 renderMode 到 video.config.drop', /snapshotDrop\(\)[\s\S]{0,120}renderMode:\s*renderModeKey\.value/.test(drop))
ok('Drop.vue 经典/多球各自选择编排实现', /planBuilder\.value\(/.test(drop) && /isClassic\.value \? buildClassicDropData : buildDropData/.test(drop))
ok('Drop.vue 引擎按模式建台', /renderMode:\s*renderModeKey\.value/.test(drop) && /getLevelVersion\(renderModeKey\.value\)/.test(drop) &&
  /pickBestSeed\(\{[\s\S]{0,260}renderMode:\s*renderModeKey\.value/.test(drop))
ok('Drop.vue 提供效果模式选择卡', /testid="render-mode"/.test(drop) && /@change="setRenderMode"/.test(drop))
ok('Drop.vue 多球组不再渲染「原版风味」开关卡',
  !/testid="classic-flavor"/.test(drop) && /v-if="!isClassic" class="drop-group" data-group="multi"/.test(drop))
ok('__dropTiming 上报 renderMode 与 levelVersion', /renderMode:\s*renderModeKey\.value,\s*levelVersion:\s*levelVer/.test(drop))
ok('经典模式隐藏并禁用舞台双球合奏入口',
  /const showDuet = computed\(\(\) => !isClassic\.value && canDuet\.value/.test(drop) &&
  /v-if="showDuet"/.test(drop) &&
  /function toggleDuet\(\) \{\s*if \(isClassic\.value\) return/.test(drop) &&
  /if \(k === DEFAULT_RENDER_MODE\) \{\s*cfg\.ensemble\.enabled = false\s*cfg\.ensemble\.relay = false\s*\}/.test(drop) &&
  /if \(isClassic\.value\) \{\s*cfg\.ensemble\.enabled = false\s*cfg\.ensemble\.relay = false\s*\}/.test(drop))
const demo = read('web/src/demo.js')
ok('内置示例只在显式多球模式自动启用双球合奏',
  /export function useDemoDuet\(video\) \{[\s\S]{0,120}d\.renderMode === 'multi'/.test(demo))
ok('SW 缓存前缀仍只含 /marble-drop/ 与 /assets/', read('public/sw.js').includes('const SCOPE = /^\\/(marble-drop|assets)\\//'))

// 原版风味定稿：multi 模式墙面装饰/贴纸/歌词排版与碰撞目标统一 v1 口径（无切换开关）
const plan = read('web/src/render/mdPlan.js')
ok('mdPlan 固定下发 wallFlavor=classic 且不再接收 classicFlavor', !/classicFlavor/.test(plan) && /const wallFlavor = 'classic'/.test(plan))
const level = read('public/marble-drop/js/level.js')
ok('多球引擎 decorate 按 wallFlavor=classic 关闭球道整列避让、保留歌词可读性兜底', level.includes("const classicFlavor = plan.wallFlavor === 'classic'") &&
  level.includes('(lv.ensemble && !classicFlavor)') &&
  !level.includes('(lv.ballCount > 1 && !classicFlavor)'))
const decorateAt = level.indexOf('function decorate(')
const flavorUses = [...level.matchAll(/wallFlavor/g)].map((m) => m.index || 0)
ok('多球引擎 wallFlavor 仅在 decorate 非碰撞装饰层读取',
  decorateAt > 0 && flavorUses.length > 0 && flavorUses.every((i) => i > decorateAt))

console.log(`\n${pass}/${pass + fails.length} 项通过`)
if (fails.length) {
  console.error('✗ 硬红：\n' + fails.map((f) => `  - ${f}`).join('\n'))
  process.exit(1)
}
console.log('✓ 效果模式门禁通过')
