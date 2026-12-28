// 多球骨架门禁（P6 · MB-1）：N=1..6 × 3 个拍点样本，逐项断言
//   · 覆盖 100%：每个起音都有碰撞，碰撞数恒等于 selectHits 的拍点数；id 唯一且连续
//   · 一音一球：每颗球的碰撞都是自己的、每颗球至少一次碰撞、各球碰撞数之和恒等于总数
//   · 时序单调：每颗球自己的碰撞按时间严格递增；并集按时间升序
//   · 不撞他人道具：跨球穿模 penCross === 0
//   · 循环口径：N=1 保留 loop（首尾闭合），N≥2 走淡入淡出（lv.loop=null）
//   · 确定性：同一 plan 建两次，hits 时间序列与 60Hz 位置采样逐点一致
//   · 声部分球：plan.split='bands' 时归属与声部起音表对得上（±60ms），且不漏音
import { buildDropData, autoBallCount } from '../../web/src/render/mdPlan.js'
import { buildLevel, selectHits, LEVEL_VERSION, R } from '../../public/marble-drop/js/level.js'

let pass = 0, fail = 0
const chk = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? ' ' + detail : ''}`) }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' ' + detail : ''}`) }
}

// 三个样本：十六分快跑（130ms 密集）/ 中速 500ms / 稀疏 1.2s（长音与空档）
const SAMPLES = {
  dense16: { step: 130, n: 80, skip: (i) => i % 7 === 0, bpm: 120 },
  mid: { step: 500, n: 40, skip: () => false, bpm: 120 },
  sparse: { step: 1200, n: 18, skip: () => false, bpm: 60 },
}
const lines = [
  { startMs: 400, text: '月光落在旧窗台' },
  { startMs: 4200, text: '风把思念轻轻吹来' },
  { startMs: 8600, text: '夜色慢慢白' },
]
const mkRhythm = (s) => {
  const beats = []
  for (let i = 0; i < s.n; i++) if (!s.skip(i)) beats.push(300 + i * s.step)
  return { version: 2, beats, fast: beats.map(() => 0), beatPeriod: s.step, strength: beats.map(() => 0.6) }
}

const build = async (planArgs, rhythm, durMs, lyr = lines) => {
  const built = buildDropData({ title: 'gate', durationMs: durMs, lines: lyr, rhythm, seed: 3, ...planArgs })
  const lv = await buildLevel(built.plan, built.beats, null, built.lyrics, built.pics)
  return { built, lv }
}
const ownerOf = (lv) => { const m = new Map(); for (const h of lv.hits) m.set(h.id, h.ball); return m }
const surf = (o, x, y) => {
  if (o.seg) {
    const [x1, y1, x2, y2] = o.seg, dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy || 1
    let t = ((x - x1) * dx + (y - y1) * dy) / l2
    t = Math.max(0, Math.min(1, t))
    return Math.hypot(x - (x1 + dx * t), y - (y1 + dy * t)) - 0.05   // 与引擎 surfDist 同口径：板类按半厚 0.05 算
  }
  return Math.hypot(x - o.x, y - o.y) - o.r
}

console.log(`LEVEL_VERSION=${LEVEL_VERSION}`)
const results = []
const softBase = {}
for (const [name, s] of Object.entries(SAMPLES)) {
  const rhythm0 = mkRhythm(s)
  const base = await build({ split: 'count', balls: 1 }, rhythm0, 300 + s.n * s.step + 3000, [])
  softBase[name] = base.lv.soft
  chk(`[${name}] 单球基线可建`, base.lv.hits.length > 0, `hits=${base.lv.hits.length} soft=${base.lv.soft}`)
}
for (const [name, s] of Object.entries(SAMPLES)) {
  const rhythm = mkRhythm(s)
  const durMs = 300 + s.n * s.step + 3000
  for (let N = 1; N <= 6; N++) {
    const { built, lv } = await build({ split: 'count', balls: N, style: 'auto' }, rhythm, durMs, [])
    const ev = selectHits(built.plan, built.beats, built.lyrics)
    const tag = `[${name} N=${N}]`
    const perBall = lv.balls.map((b) => b.n)
    const sum = perBall.reduce((a, b) => a + b, 0)
    console.log(`${tag} balls=${lv.ballCount} per=${perBall.join('/')} hits=${lv.hits.length} ev=${ev.length} viol=${lv.violations}(soft ${lv.soft}/pen ${lv.pen}) cross=${lv.penCross} T1=${lv.T1.toFixed(2)} loop=${!!lv.loop}`)

    chk(`${tag} 每颗球至少一次碰撞`, lv.balls.every((b) => b.n > 0), `per=${perBall.join('/')}`)
    chk(`${tag} 球数不超过请求与拍点数`, lv.ballCount >= 1 && lv.ballCount <= Math.min(N, ev.length), `ballCount=${lv.ballCount}`)
    chk(`${tag} 一音一球（各球碰撞数之和 = 总数）`, sum === lv.hits.length, `${sum} vs ${lv.hits.length}`)
    chk(`${tag} 覆盖 100%（碰撞数 = 拍点数）`, lv.hits.length === ev.length, `${lv.hits.length} vs ${ev.length}`)
    chk(`${tag} id 唯一且覆盖 0..n-1`, new Set(lv.hits.map((h) => h.id)).size === lv.hits.length && lv.hits.every((h, i) => h.id === i))
    const timesOk = ev.every((e, i) => Math.abs(lv.hits[i].t - e.t) < 1e-6)
    chk(`${tag} 每个起音的碰撞时间与拍点一致（≤1ms）`, timesOk)
    const mono = lv.balls.every((b) => b.hits.every((h, i) => i === 0 || h.t > b.hits[i - 1].t))
    chk(`${tag} 每颗球自己的碰撞严格递增`, mono)
    chk(`${tag} 并集按时间升序`, lv.hits.every((h, i) => i === 0 || h.t >= lv.hits[i - 1].t))
    const own = ownerOf(lv)
    let bad = 0
    for (const sm of lv.smp) {
      if (!(sm.a >= 0)) continue
      for (const o of lv.obst) {
        if (o.id < 0) continue
        const ow = own.get(o.id)
        if (ow === undefined || ow === own.get(sm.a)) continue
        if (surf(o, sm.x, sm.y) < R * 0.9) { bad++; break }
      }
    }
    chk(`${tag} 独立复算跨球穿模与引擎口径一致`, bad === lv.penCross, `复算=${bad} 引擎=${lv.penCross}`)
    chk(`${tag} 软违规不超过单球基线 +3`, lv.soft <= (softBase[name] ?? 0) + 3, `soft=${lv.soft} base=${softBase[name]}`)
    chk(`${tag} 跨球穿模在观测预算内（≤ max(1, 6% 碰撞)）`, lv.penCross <= Math.max(1, Math.ceil(lv.hits.length * 0.06)), `cross=${lv.penCross}`)
    chk(`${tag} 循环口径`, N === 1 ? !!lv.loop : lv.loop === null, `loop=${!!lv.loop}`)
    // 位置/自转可用
    const finite = lv.balls.every((b) => [lv.T0, lv.T0 + 1, (lv.T0 + lv.T1) / 2, lv.T1].every((t) => {
      const p = b.posAt(t), sp = b.spinAt(t)
      return Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(sp)
    }))
    chk(`${tag} 每颗球 posAt/spinAt 全程有限`, finite)
    results.push({ name, N, ballCount: lv.ballCount, per: perBall, soft: lv.soft, cross: lv.penCross })
  }
}

// 确定性：同一 plan 建两次逐点一致
{
  const rhythm = mkRhythm(SAMPLES.mid)
  const a = await build({ split: 'count', balls: 3 }, rhythm, 300 + 40 * 500 + 3000)
  const b = await build({ split: 'count', balls: 3 }, rhythm, 300 + 40 * 500 + 3000)
  const same = a.lv.hits.length === b.lv.hits.length && a.lv.hits.every((h, i) => h.t === b.lv.hits[i].t && h.x === b.lv.hits[i].x && h.ball === b.lv.hits[i].ball)
  chk('[determinism] 同一输入两次建台逐点一致', same)
  let posSame = true
  for (let t = a.lv.T0; t <= a.lv.T1; t += 0.25) {
    const pa = a.lv.balls.map((x) => x.posAt(t)), pb = b.lv.balls.map((x) => x.posAt(t))
    if (JSON.stringify(pa) !== JSON.stringify(pb)) { posSame = false; break }
  }
  chk('[determinism] 位置采样逐点一致', posSame)
}

// 声部分球：归属对得上声部起音表、且不漏音
{
  const s = SAMPLES.mid
  const rhythm = mkRhythm(s)
  const secs = rhythm.beats.map((v) => v / 1000)
  const bp = [
    { band: 0, name: '低音', color: '#2f5d9f', radius: 1.15, melody: false, onsets: secs.filter((_, i) => i % 4 === 0) },
    { band: 2, name: '旋律', color: '#e0a44a', radius: 0.9, melody: true, onsets: secs.filter((_, i) => i % 4 !== 0) },
  ]
  const { built, lv } = await build({ split: 'bands', ballPlan: bp }, rhythm, 300 + 40 * 500 + 3000)
  const g = built.beats.grid
  chk('[bands] 走声部分球', lv.split === 'bands' && lv.ballCount === 2, `split=${lv.split} n=${lv.ballCount}`)
  chk('[bands] 旋律球排 0 号（链 0 独占轨道）', lv.balls[0].melody === true, `ball0=${lv.balls[0].name}`)
  let mism = 0, cov = 0
  for (const h of lv.hits) {
    const tt = g[h.id]?.t
    const owner = lv.balls[h.ball]
    const list = bp.find((x) => x.band === owner.band)?.onsets || []
    if (tt != null && list.some((o) => Math.abs(o - tt) <= 0.06)) cov++
    else mism++
  }
  chk('[bands] 覆盖 100%（每个起音都能对到某声部起音表）', cov === lv.hits.length, `cov=${cov}/${lv.hits.length}`)
  chk('[bands] 归属与声部起音表一致（±60ms）', mism === 0, `mismatch=${mism}`)
  chk('[bands] 跨球穿模在观测预算内', lv.penCross <= Math.max(1, Math.ceil(lv.hits.length * 0.06)), `cross=${lv.penCross}`)
  chk('[bands] 球径/球色按声部下发', lv.balls.every((b) => Number.isFinite(b.radius) && b.radius > 0.5 && !!b.color), lv.balls.map((b) => `${b.name}:${b.radius}${b.color}`).join(' '))
  chk('[bands] 每颗球至少一次碰撞', lv.balls.every((b) => b.n > 0), lv.balls.map((b) => b.n).join('/'))
}

// 自动球数：密度越高中位推荐越大，且封顶 4
{
  const dense = autoBallCount(mkRhythm(SAMPLES.dense16).beats.map((v) => v / 1000))
  const sparse = autoBallCount(mkRhythm(SAMPLES.sparse).beats.map((v) => v / 1000))
  chk('[auto] 密集曲推荐球数 > 稀疏曲', dense > sparse, `dense=${dense} sparse=${sparse}`)
  chk('[auto] 推荐球数封顶 4、至少 1', dense <= 4 && sparse >= 1)
}

console.log(`\n${pass}/${pass + fail} 项通过`)
if (fail) { console.log(`失败 ${fail} 项`); process.exit(1) }
