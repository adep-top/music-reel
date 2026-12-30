// 多球骨架门禁（P6 · MB-1）：N=1..6 × 3 个拍点样本，逐项断言
//   · 覆盖 100%：每个起音都有碰撞，碰撞数恒等于 selectHits 的拍点数；id 唯一且连续
//   · 一音一球：每颗球的碰撞都是自己的、每颗球至少一次碰撞、各球碰撞数之和恒等于总数
//   · 时序单调：每颗球自己的碰撞按时间严格递增；并集按时间升序
//   · 跨球穿模：独立复算 penCross 并以 120Hz 回放检查最终几何
//   · 循环口径：N=1 保留 loop（首尾闭合），N≥2 走淡入淡出（lv.loop=null）
//   · 确定性：同一 plan 建两次，hits 时间序列与 60Hz 位置采样逐点一致
//   · 声部分球：plan.split='bands' 时归属与声部起音表对得上（±60ms），且不漏音
import { splitLayoutSignature, layoutCacheKey } from '../../web/src/render/layoutCache.js'
import { buildDropData, autoBallCount, toDropBeats, resolveDropSplit } from '../../web/src/render/mdPlan.js'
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

// 直接回放最终关卡，独立于引擎的九点采样和避障索引。包含开场、静止、滑轨、退场及落杯。
function checkReplay(tag, lv) {
  if (lv.ballCount < 2) return
  const props = lv.obst.filter(o => o.id >= 0).sort((a, b) => a.id - b.id)
  let misses = 0, cross = 0, first = ''
  for (const b of lv.balls) {
    const foreign = props.filter(o => lv.hits[o.id].ball !== b.id)
    for (const h of b.hits) {
      const [x, y] = b.posAt(h.t)
      if (!(Math.hypot(x - h.x, y - h.y) < 1e-5 && Math.abs(surf(props[h.id], x, y) - R) < 1e-5)) misses++
    }
    for (let t = lv.T0; t < (b.exitAt ?? lv.T1); t += 1 / 120) {
      const [x, y] = b.posAt(t)
      for (const o of foreign) {
        if (Math.abs(x - o.x) > 2 || Math.abs(y - o.y) > 2) continue
        if (surf(o, x, y) < R * 0.9) {
          cross++
          first ||= `球 ${b.id} 道具 ${o.id} 时刻 ${t.toFixed(3)}s`
          break
        }
      }
    }
  }
  chk(tag + ' 逐拍接触属主道具', !misses && props.length === lv.hits.length, `未接触=${misses}`)
  chk(tag + ' 跨球穿模为零', !cross && !lv.penCross, `九点=${lv.penCross} 120Hz=${cross} ${first}`)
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
    checkReplay(tag, lv)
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

// 换种子覆盖六球快段入场、四球中途换手，以及未加载图片立牌的场景。
for (const [seed, balls, sample] of [
  [3, 6, { step: 120, n: 36, skip: () => false }],
  [5, 4, SAMPLES.dense16],
  [4, 2, { step: 120, n: 36, skip: () => false }],
]) {
  const rhythm = mkRhythm(sample)
  const { lv } = await build({ seed, split: 'count', balls }, rhythm, 3300 + sample.n * sample.step, [])
  const tag = `[seed=${seed} N=${balls} ${sample.step}ms]`
  chk(tag + ' 缺图库也能按原始起音建台', lv.hits.length === rhythm.beats.length &&
    lv.hits.every((h, i) => h.ball === i % balls && Math.abs(h.t * 1000 - rhythm.beats[i]) < 1))
  checkReplay(tag, lv)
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
  checkReplay('[bands]', lv)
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

// 设计 §11：以原始起音为准，不能只和可能已经删拍的 selectHits 作比较。
for (const [step, n, text] of [[120, 10, ''], [130, 10, ''], [250, 24, '快歌一句十二个字'], [120, 36, '快歌一句十二个字']]) {
  const rhythm = mkRhythm({ step, n, skip: () => false })
  const bandInfo = { active: [0, 1, 2], melodyBand: 1, assign: rhythm.beats.map((_, i) => i % 3) }
  const modes = Array.from({ length: 6 }, (_, i) => ({ split: 'count', balls: i + 1 }))
  modes.push({ split: 'auto' }, { split: 'bands', disabledBands: [1] })
  for (const mode of modes) {
    const { built, lv } = await build({ seed: 1, bandInfo, ...mode }, rhythm, n * step + 1500, text ? [{ startMs: 300, text }] : [])
    const tag = `[${step}ms × ${n} ${mode.split} ${mode.balls || (mode.disabledBands ? '禁主' : '全开')}]`
    checkReplay(tag, lv)
    const counts = rhythm.beats.map(() => 0)
    let extra = 0, max = 0
    for (const h of lv.hits) {
      const ms = h.t * 1000
      const i = rhythm.beats.findIndex(t => Math.abs(t - ms) <= 25)
      if (i < 0) { extra++; continue }
      counts[i]++
      max = Math.max(max, Math.abs(rhythm.beats[i] - ms))
    }
    const missing = counts.filter(c => !c).length
    const duplicate = counts.reduce((s, c) => s + Math.max(0, c - 1), 0)
    chk(tag + ' 原始起音逐点匹配', !missing && !duplicate && !extra, `漏=${missing} 重=${duplicate} 额外=${extra} 最大偏差=${max.toFixed(3)}ms`)
    const owners = lv.balls.flatMap(b => b.hits.map(h => [h.id, b.id])).sort((a, b) => a[0] - b[0])
    chk(tag + ' 归属唯一且符合策略', built.plan.split === (mode.balls ? 'count' : 'bands') &&
      owners.length === n && owners.every(([id, ball], i) => id === i && lv.hits[i]?.ball === ball &&
        (mode.balls ? ball === i % mode.balls : lv.balls[ball].band === (mode.disabledBands && i % 3 === 1 ? 0 : i % 3))))
    if (text) {
      const rows = lv.decals.filter(d => d.kind === 'lyric')
      chk(tag + ' 歌词保留并正常排版', rows.map(d => d.text).join('').replace(/\s/g, '') === text &&
        rows.every(d => d.ok && Number.isFinite(d.x + d.y) && d.size > 0))
    }
  }
}
{
  const rhythm = mkRhythm({ step: 250, n: 48, skip: () => false })
  const { built, lv } = await build({ split: 'count', balls: 3, sectionEdits: [{ startSec: 3, rail: true }] }, rhythm, 13000, [])
  const sec = built.plan.sections.find(s => s.editAt === 3)
  chk('手动强开密集段轨道也让位给原始起音', sec && !sec.rail && lv.hits.length === rhythm.beats.length &&
    lv.hits.every((h, i) => Math.abs(h.t * 1000 - rhythm.beats[i]) <= 25))
}

// 同球数换属主、等长换拍、禁用带和退化都必须按最终方案解释。
{
  const times = [300, 800, 1300, 1800, 2300, 2800]
  const beats = toDropBeats({ beats: times }, 3500)
  const bandInfo = { active: [0, 1, 2], melodyBand: 1, assign: [0, 1, 2, 0, 1, 2] }
  const key = (b, info, off = []) => layoutCacheKey({
    lineCount: 0, secCount: 1, beatN: times.length, durMs: 3500,
    edits: splitLayoutSignature(b, resolveDropSplit(b, { bandInfo: info, disabledBands: off }), off),
    shifts: '', align: '', sig: '', lineText: '',
  }, LEVEL_VERSION, 'fixture')
  const base = key(beats, bandInfo)
  chk('同球数换归属使布局键失效', base !== key(beats, { ...bandInfo, assign: [1, 0, 2, 0, 1, 2] }))
  chk('同拍数换时刻使布局键失效', base !== key(toDropBeats({ beats: times.map(t => t + 10) }, 3500), bandInfo))
  chk('禁用顺序不影响布局键', key(beats, bandInfo, [0, 1]) === key(beats, bandInfo, [1, 0]))
  const muted = resolveDropSplit(beats, { bandInfo, disabledBands: [1] })
  chk('禁主带后等距并入低带且不重选主带', muted.count === 2 && muted.ballPlan.every(b => !b.melody) &&
    JSON.stringify(muted.ballPlan.map(b => b.onsets)) === '[[0.3,0.8,1.8,2.3],[1.3,2.8]]')
  for (const info of [null, { ...bandInfo, degraded: true }, { ...bandInfo, assign: [0] }]) {
    const s = resolveDropSplit(beats, { bandInfo: info, balls: 3 })
    chk('无归属、退化或长度不匹配保留数量选择', s.split === 'count' && s.count === 3 && !s.ballPlan)
  }
  const fallback = toDropBeats({ beats: [100, 520, 920] }, 2400)
  chk('不足四个起音即使兜底网格碰巧等长也不能套原归属', fallback.uniformFallback && fallback.beats.length === 3 &&
    resolveDropSplit(fallback, { bandInfo: { ...bandInfo, assign: [0, 1, 2] } }).split === 'count')
}

// 一颗球静默近十秒时，镜头只取所有球的均值会让两个声部都出画。
{
  const rhythm = mkRhythm({ step: 800, n: 32, skip: () => false })
  const bandInfo = { active: [0, 1], melodyBand: 0, assign: rhythm.beats.map((_, i) => i < 13 || (i >= 21 && i < 25) ? 1 : 0) }
  const { lv } = await build({ split: 'bands', bandInfo }, rhythm, 27000, [])
  checkReplay('[长静默]', lv)
  const visible = lv.hits.every(h => {
    const [x, y] = lv.balls[h.ball].posAt(h.t)
    const [cx, cy] = lv.camAt(h.t)
    return Math.hypot(x - h.x, y - h.y) < 1e-5 && Math.abs(x - cx) <= 2 && Math.abs(y - cy) <= 4
  })
  chk('长静默后换球，属主逐拍到达道具且接触点在取景范围内', visible && lv.hits.length === rhythm.beats.length)
}

// 长曲建台预算（设计 §9）：312 拍 / 560ms 合成长曲，B 档 3 声部建台 ≤ 单球 × 1.4（附 120ms 计时噪声余量）
{
  const n = 312, step = 560
  const beats = []
  for (let i = 0; i < n; i++) beats.push(300 + i * step)
  const rhythm = { version: 2, beats, fast: beats.map(() => 0), beatPeriod: step, strength: beats.map(() => 0.6) }
  const durMs = 300 + n * step + 3000
  const lyr = [
    { startMs: 400, text: '眼泪说再见想念你' },
    { startMs: 10000, text: '春天花开蝴蝶飞舞' },
    { startMs: 30000, text: '城市街头霓虹地铁' },
    { startMs: 60000, text: '梦想宇宙星空翅膀' },
  ]
  const secs = beats.map((v) => v / 1000)
  const bp = [
    { band: 0, name: '低音', color: '#2f5d9f', radius: 1.15, melody: false, onsets: secs.filter((_, i) => i % 8 === 0) },
    { band: 1, name: '和声', color: '#2fb3a4', radius: 1, melody: false, onsets: secs.filter((_, i) => i % 8 === 2 || i % 8 === 3) },
    { band: 2, name: '旋律', color: '#e0a44a', radius: 0.9, melody: true, onsets: secs.filter((_, i) => i % 8 !== 0 && i % 8 !== 2 && i % 8 !== 3) },
  ]
  const timed = async (planArgs) => {
    const built = buildDropData({ title: 'long', durationMs: durMs, lines: lyr, rhythm, seed: 3, ...planArgs })
    const t0 = performance.now()
    const lv = await buildLevel(built.plan, built.beats, null, built.lyrics, built.pics)
    return { lv, ms: performance.now() - t0 }
  }
  const one = await timed({ split: 'count', balls: 1 })
  const band = await timed({ split: 'bands', ballPlan: bp })
  chk('[long] 长曲 312 拍单球可建', one.lv.hits.length === 312, `hits=${one.lv.hits.length} ms=${one.ms.toFixed(0)}`)
  chk('[long] 长曲 B 档 3 声部可建且每球有声', band.lv.ballCount === 3 && band.lv.hits.length === 312 && band.lv.balls.every((b) => b.n > 0),
    `balls=${band.lv.ballCount} hits=${band.lv.hits.length} per=${band.lv.balls.map((b) => b.n).join('/')} ms=${band.ms.toFixed(0)}`)
  checkReplay('[long]', band.lv)
  const budget = one.ms * 1.4 + 120
  chk('[long] 多球建台耗时 ≤ 单球 × 1.4（+120ms 余量）', band.ms <= budget, `${band.ms.toFixed(0)}ms ≤ ${budget.toFixed(0)}ms（单球 ${one.ms.toFixed(0)}ms）`)
}

console.log(`\n${pass}/${pass + fail} 项通过`)
if (fail) { console.log(`失败 ${fail} 项`); process.exit(1) }
