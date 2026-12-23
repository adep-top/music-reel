// P2-49 建台确定性离线探针（不联网、不依赖浏览器）：
//  1) 假时钟：把 Date.now / performance.now 替换成每次调用 +10^9 的假时钟再 buildLevel，
//     输出必须与正常时钟逐字段一致 —— 证明墙钟不参与继续/停止判断，同一输入恒产同一版。
//  2) 锁版复现：全量搜索选出的入选版号，经 plan.lockVersion 锁定后只跑那一版，布局必须逐字段一致。
//  3) 旧字段 ignored：plan.deadlineMs 仍被忽略，build.deadlineIgnored=true，且不改变选版结果。
// 用法：bun run verify:determinism
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const levelMod = await import(join(ROOT, 'public/marble-drop/js/level.js'))
const mdPlan = await import(join(ROOT, 'web/src/render/mdPlan.js'))
const layoutCache = await import(join(ROOT, 'web/src/render/layoutCache.js'))
const { buildLevel, LEVEL_VERSION } = levelMod
const { buildDropData } = mdPlan
const { manifestSignature, layoutConfigHash } = layoutCache

const index = JSON.parse(await import('node:fs/promises').then((fs) => fs.readFile(join(ROOT, 'public/marble-drop/icons/index.json'), 'utf8')))
const manifest = {}
for (const [t, th] of Object.entries(index.themes || {})) manifest[t] = th.icons.map((i) => ({ file: i.file, w: i.w, h: i.h }))

const fails = []
const ok = (cond, msg, extra = '') => {
  if (cond) console.log(`✓ ${msg}${extra ? `  ${extra}` : ''}`)
  else { console.log(`✗ ${msg}${extra ? `  ${extra}` : ''}`); fails.push(msg) }
}

function fixture(beats, durMs, linesText) {
  const span = durMs / beats
  const rhythm = { beats: Array.from({ length: beats }, (_, i) => Math.round(600 + i * span)), fast: [] }
  const lines = linesText.map((text, i) => ({ startMs: Math.round((durMs / linesText.length) * i), text }))
  return buildDropData({ title: '确定性探针', lines, rhythm, durationMs: durMs, seed: 3 })
}

function snap(lv) {
  return {
    T0: lv.T0, T1: lv.T1, loop: !!lv.loop, violations: lv.violations,
    hits: lv.hits.map((h) => ({ t: +h.t.toFixed(4), x: +h.x.toFixed(4), y: +h.y.toFixed(4), prop: h.prop, sec: h.sec })),
    secs: lv.secs.map((s) => ({ k: s.k, t0: +s.t0.toFixed(4), n: s.n, stickers: s.stickers })),
    stickers: lv.stickers.map((s) => ({ file: s.file, x: +s.x.toFixed(4), y: +s.y.toFixed(4), r: +s.r.toFixed(4) })),
    decals: lv.decals.map((d) => ({ text: d.text, x: +d.x.toFixed(4), y: +d.y.toFixed(4), size: +d.size.toFixed(4) })),
  }
}

// 两个档位：短曲（24 版）+ 长曲（6 版），覆盖 staleStop / 提前收两条路径
const cases = [
  ['短曲 52 拍 / 30s', 52, 30000, ['唱着旋律的歌', '吉他琴音和音符', '夜空中闪耀的星', '海浪拍打沙滩']],
  ['长曲 312 拍 / 180s', 312, 180000, ['眼泪说再见想念你', '春天花开蝴蝶飞舞', '城市街头霓虹地铁', '梦想宇宙星空翅膀']],
]

const realDateNow = Date.now
const realPerfNow = performance.now.bind(performance)

async function withFakeClock(fn) {
  let t = 1e12
  Date.now = () => (t += 1e9)
  performance.now = () => (t += 1e9)
  try { return await fn() } finally { Date.now = realDateNow; performance.now = realPerfNow }
}

async function main() {
for (const [name, beats, durMs, linesText] of cases) {
  const data = fixture(beats, durMs, linesText)

  // 1) 假时钟 vs 正常时钟
  const lvReal = await buildLevel(data.plan, data.beats, manifest, data.lyrics, null)
  const lvFake = await withFakeClock(() => buildLevel(data.plan, data.beats, manifest, data.lyrics, null))
  const sameClock = JSON.stringify(snap(lvReal)) === JSON.stringify(snap(lvFake))
  ok(sameClock, `${name} 假时钟布局逐字段一致`, `版号 ${lvReal.build.version} vs ${lvFake.build.version}  used ${lvReal.build.used}/${lvFake.build.used}`)

  // 2) 锁版复现：用全量搜索的入选版号锁定，必须逐字段一致
  const lockedPlan = JSON.parse(JSON.stringify(data.plan))
  lockedPlan.lockVersion = lvReal.build.version
  const lvLocked = await buildLevel(lockedPlan, data.beats, manifest, data.lyrics, null)
  const sameLock = JSON.stringify(snap(lvReal)) === JSON.stringify(snap(lvLocked))
  ok(sameLock, `${name} lockVersion 复现逐字段一致`, `locked=${lvLocked.build.locked} version=${lvLocked.build.version} used=${lvLocked.build.used}`)

  // 3) 旧 deadlineMs 被忽略：结果不变，deadlineIgnored=true
  const oldPlan = JSON.parse(JSON.stringify(data.plan))
  oldPlan.deadlineMs = 5000
  const lvOld = await buildLevel(oldPlan, data.beats, manifest, data.lyrics, null)
  const sameOld = JSON.stringify(snap(lvReal)) === JSON.stringify(snap(lvOld))
  ok(sameOld && lvOld.build.deadlineIgnored === true, `${name} 旧 deadlineMs 被忽略且不改选版`, `deadlineIgnored=${lvOld.build.deadlineIgnored} used=${lvOld.build.used}`)
}

ok(Number.isInteger(LEVEL_VERSION) && LEVEL_VERSION >= 1, 'LEVEL_VERSION 已导出且 ≥1', `v${LEVEL_VERSION}`)

// 4) 清单签名入键：换贴纸 manifest / 立牌 pics 必须换签名与配置哈希；同一份清单多次调用结果稳定。
const manifestA = { music: [{ file: 'icons/music/guitar.webp', w: 359, h: 396 }], night: [{ file: 'icons/night/moon.webp', w: 200, h: 200 }] }
const manifestB = { music: [{ file: 'icons/music/guitar.webp', w: 380, h: 420 }], night: [{ file: 'icons/night/moon.webp', w: 200, h: 200 }] }
const picsA = { 'pic:pets/cat': { file: 'props/pets/cat.webp', fx: 'spark', w: 396, h: 350 } }
const picsB = { 'pic:pets/cat': { file: 'props/pets/cat.webp', fx: 'spark', w: 400, h: 350 } }
const sigA = manifestSignature(manifestA, picsA)
const sigB = manifestSignature(manifestB, picsB)
const fpBase = { lineText: '歌词', shifts: '', edits: '', align: '' }
ok(sigA !== sigB && manifestSignature(manifestA, picsA) === sigA, '换贴纸/立牌清单签名必须变化且同清单稳定', `sigA=${sigA.slice(0, 24)}… sigB=${sigB.slice(0, 24)}…`)
ok(layoutConfigHash(fpBase, sigA) !== layoutConfigHash(fpBase, sigB), '清单签名变化必须反映到配置哈希（缓存键自动失效）')
// 对象枚举顺序打乱时签名仍一致（排序固定）
const shuffledManifest = { night: manifestA.night, music: manifestA.music }
ok(manifestSignature(shuffledManifest, picsA) === sigA, '清单签名与对象枚举顺序无关')
}

main().then(() => {
  console.log(`\n${fails.length ? `✗ 失败 ${fails.length} 项：${fails.join(' / ')}` : '✓ 建台确定性探针全部通过'}`)
  process.exit(fails.length ? 1 : 0)
}).catch((e) => { console.error('✗ 建台确定性探针异常：', e); process.exit(1) })
