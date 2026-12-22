// P2-44：快段长句门限（现 fastMinGapMs=800）真下限离线扫参 + 真实病例清单。
// 先量后改，允许被数据否决：不改 web/src/*、不改 MARBLE_LIMITS 门限、不升 CACHE_VERSION。
//
// 第 1 步：长句 10/11/12 字 × 字间隔 700/725/750/775/800ms，每格 ≥5 组不同 seed/句长/起始时刻，
// 判据缺一不可：丢字 0、命中=片数、P95≤40ms 且 max≤40ms、净空≥10px、0 超容差穿透帧。
// 第 2 步：列夹具清单 / 来源 / BPM / 实测字间隔，统计「≥10 字长句且句间隔 750–800ms」的歌数/句数。
//
// 用法：bun scripts/research/fast-song-gate.mjs [--out=output/bench/fast-song-gate.json]
import { writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { buildRunNodes, planRunTiming, RAIL_GEOM, analyzeRhythm } from '../../web/src/render/marbleRun.js'
import { MarbleSimulation, normalizePhysOptions } from '../../web/src/render/marblePhysics.js'
import { DEMO_PHYSICS, DEMO_GRAVITY, DEMO_BALL_SIZE, countChars } from '../verify/fixtures/demo.mjs'
import { validateMarbleInput } from '../../web/src/render/marbleLimits.js'
import { STEP_HZ, PEN_MAX_PX, gapOBB } from '../verify/lib.mjs'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const SR = 44100
const PHRASE = '弹珠落片霜玻风铃月光落旧窗台夜色白'

// 5 组变体：句长、起始时刻、词序偏移都不同，避免挑一组好看就下结论。
const GROUPS = [
  { lines: 2, startMs: 400, offset: 0 },
  { lines: 3, startMs: 300, offset: 3 },
  { lines: 4, startMs: 500, offset: 6 },
  { lines: 2, startMs: 700, offset: 9 },
  { lines: 3, startMs: 200, offset: 12 },
]

function gateFixture(chars, gapMs, seed) {
  const g = GROUPS[seed % GROUPS.length]
  const lines = []
  let t = g.startMs
  for (let i = 0; i < g.lines; i++) {
    const text = Array.from({ length: chars }, (_, k) => PHRASE[(g.offset + i * chars + k) % PHRASE.length]).join('')
    lines.push({ startMs: t, text })
    t += chars * gapMs + 1200 // 句间留 1.2s 空档，避免跨行挤排布
  }
  const totalMs = t + 800
  const beats = [], fast = []
  for (let b = g.startMs; b < totalMs; b += gapMs) { beats.push(Math.round(b)); fast.push(1) }
  return { lines, rhythm: { beats, fast, beatPeriod: gapMs }, totalMs }
}

// 复刻 verify/lib.mjs runCase 口径，额外返回逐组 gate 判定与余量。
function measure(fixture) {
  const R = (DEMO_BALL_SIZE / 2) * 0.62
  const t0 = Date.now()
  const nodes = buildRunNodes(fixture.lines, fixture.totalMs, fixture.rhythm, { ballRadius: R, gravity: DEMO_GRAVITY })
  const placeMs = Date.now() - t0
  const phys = normalizePhysOptions({ ...DEMO_PHYSICS, gravity: DEMO_GRAVITY })
  const sim = new MarbleSimulation({ nodes, ballRadius: R, swing: 4, runStyle: true, ...phys })
  const chars = countChars(fixture.lines)

  let minGap = Infinity
  for (let i = 0; i < nodes.length; i++) for (let j = 0; j < i; j++) minGap = Math.min(minGap, gapOBB(nodes[i], nodes[j]))
  if (!nodes.length) minGap = 0

  const dtMs = 1000 / STEP_HZ
  let maxPen = 0, overTolFrames = 0
  for (let ms = 0; ms <= fixture.totalMs + 1e-6; ms += dtMs) {
    sim.advanceTo(ms)
    const st = sim.state()
    let depth = 0
    for (const nd of nodes) {
      const dx = st.bx - nd.wx, dy = st.by - nd.wy
      const c = Math.cos(nd.tilt), s = Math.sin(nd.tilt)
      const lx = dx * c + dy * s, ly = -dx * s + dy * c
      const d = Math.hypot(Math.max(Math.abs(lx) - nd.geom.cw / 2, 0), Math.max(Math.abs(ly) - nd.geom.ch / 2, 0))
      depth = Math.max(depth, R - d)
    }
    if (depth > 0) { maxPen = Math.max(maxPen, depth); if (depth > PEN_MAX_PX) overTolFrames++ }
  }

  const hits = sim.hits
  const errs = nodes.map((n, i) => (hits[i] ? +(hits[i].tMs - n.tMs).toFixed(1) : null))
  const absE = errs.filter((e) => e != null).map(Math.abs).sort((a, b) => a - b)
  const p95 = absE.length ? absE[Math.min(absE.length - 1, Math.floor(absE.length * 0.95))] : null
  const max = absE.length ? absE[absE.length - 1] : null

  const fails = []
  if (chars - nodes.length > 0) fails.push(`丢字 ${chars - nodes.length}`)
  if (hits.length !== nodes.length) fails.push(`命中 ${hits.length}/${nodes.length}`)
  if (minGap < 10) fails.push(`净空 ${minGap.toFixed(2)}px < 10px`)
  if (p95 != null && p95 > 40) fails.push(`P95 ${p95}ms > 40ms`)
  if (max != null && max > 40) fails.push(`max ${max}ms > 40ms`)
  if (overTolFrames > 0) fails.push(`超容差穿透帧 ${overTolFrames}`)

  const v = validateMarbleInput({ durationMs: fixture.totalMs, lines: fixture.lines, rhythm: fixture.rhythm })
  return {
    chars, nodes: nodes.length, dropped: chars - nodes.length, hits: hits.length,
    hitRate: chars ? +(hits.length / chars).toFixed(4) : null,
    timing: { p95, max }, minGapPx: +minGap.toFixed(2),
    penetration: { max: +maxPen.toFixed(2), overTolFrames }, placeMs,
    fails, pass: fails.length === 0,
    validator: v.ok ? { ok: true } : { ok: false, codes: v.errors.map((e) => e.code), messages: v.errors.map((e) => e.message) },
  }
}

// ---------- 第 1 步：扫参 ----------
const CHAR_GRID = [10, 11, 12]
const GAP_GRID = [700, 725, 750, 775, 800]
const scan = []
for (const chars of CHAR_GRID) {
  for (const gap of GAP_GRID) {
    const groups = GROUPS.map((_, seed) => ({ seed, ...measure(gateFixture(chars, gap, seed)) }))
    const allPass = groups.every((g) => g.pass)
    const worstMax = Math.max(...groups.map((g) => g.timing.max ?? 0))
    const worstP95 = Math.max(...groups.map((g) => g.timing.p95 ?? 0))
    const worstGap = Math.min(...groups.map((g) => g.minGapPx))
    scan.push({
      chars, gapMs: gap, groups: groups.length, allPass,
      worstP95, worstMax, worstMinGapPx: worstGap,
      marginTimingMs: allPass ? +(40 - worstMax).toFixed(1) : null,
      marginGapPx: allPass ? +(worstGap - 10).toFixed(2) : null,
      groupsDetail: groups.map((g) => ({
        seed: g.seed, lines: GROUPS[g.seed].lines, nodes: g.nodes, dropped: g.dropped, hits: g.hits,
        p95: g.timing.p95, max: g.timing.max, minGapPx: g.minGapPx, overTol: g.penetration.overTolFrames,
        pass: g.pass, fails: g.fails,
      })),
    })
  }
}

// 真下限：仍稳定全部满足的最低字间隔（跨 10/11/12 字都过才算）。
const passGaps = GAP_GRID.filter((gap) => scan.filter((s) => s.gapMs === gap).every((s) => s.allPass))
const trueFloor = passGaps.length ? Math.min(...passGaps) : 800

// ---------- 第 2 步：真实病例清单 ----------
function probeDuration(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' })
  return Number(String(r.stdout || '').trim()) || 0
}
function decodeMono(file) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', 'pipe:1'], { maxBuffer: 1024 * 1024 * 512 })
  if (r.status !== 0) throw new Error(String(r.stderr || 'ffmpeg failed').slice(0, 200))
  const buf = r.stdout
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

const cases = []
// 2a. samples/rhythm 真实音频（CC0 器乐，无自带歌词；记 BPM / 实测拍距）
const audioDir = join(ROOT, 'samples/rhythm')
if (existsSync(audioDir)) {
  for (const f of readdirSync(audioDir).sort()) {
    if (!/\.(mp3|m4a|wav|flac|ogg|aac|opus)$/i.test(f)) continue
    const file = join(audioDir, f)
    const durS = probeDuration(file)
    try {
      const mono = decodeMono(file)
      const rhythm = analyzeRhythm(mono, SR)
      const period = rhythm.beatPeriod
      cases.push({
        source: 'samples/rhythm', file: f, durationMs: Math.round(durS * 1000),
        beatPeriodMs: period, bpm: period ? Math.round(60000 / period) : null,
        lyrics: 'instrumental（无歌词）', longLines750_800: [],
      })
    } catch (e) {
      cases.push({ source: 'samples/rhythm', file: f, error: String(e).slice(0, 120) })
    }
  }
}
// 2b. output/review-r7 合成长曲
const wav = join(ROOT, 'output/review-r7/long-180s-24bit.wav')
if (existsSync(wav)) {
  const durS = probeDuration(wav)
  try {
    const mono = decodeMono(wav)
    const rhythm = analyzeRhythm(mono, SR)
    cases.push({
      source: 'output/review-r7', file: 'long-180s-24bit.wav', durationMs: Math.round(durS * 1000),
      beatPeriodMs: rhythm.beatPeriod, bpm: rhythm.beatPeriod ? Math.round(60000 / rhythm.beatPeriod) : null,
      lyrics: '合成 312 拍长曲（无自带歌词）', longLines750_800: [],
    })
  } catch (e) {
    cases.push({ source: 'output/review-r7', file: 'long-180s-24bit.wav', error: String(e).slice(0, 120) })
  }
}
// 2c. 本地产品库 `.adep/data/project.sqlite`（只读，不动线上访客数据）：
//     与校验层同口径（planRunTiming 行内相邻字间隔中位数）扫全部 songs。
import { Database } from 'bun:sqlite'
const sqlitePath = join(ROOT, '.adep/data/project.sqlite')
const sqliteStats = { total: 0, evaluable: 0, longLines: 0, intervalHits: [], fixtureHits: 0, realHits: 0 }
if (existsSync(sqlitePath)) {
  const db = new Database(sqlitePath, { readonly: true })
  const rows = db.query('SELECT id,title,source,duration_ms,lyrics_json,rhythm_json FROM songs').all()
  for (const s of rows) {
    sqliteStats.total++
    let lyrics = null, rhythm = null
    try { lyrics = JSON.parse(s.lyrics_json || 'null') } catch {}
    try { rhythm = JSON.parse(s.rhythm_json || 'null') } catch {}
    const lines = lyrics?.lines || []
    if (!lines.length || !rhythm) continue
    sqliteStats.evaluable++
    const rh = { beats: rhythm.beats, fast: rhythm.fast, beatPeriod: rhythm.beatPeriod }
    const groups = planRunTiming(lines, s.duration_ms || 30000, rh)
    const hits = []
    groups.forEach((g) => {
      const n = g.cs.length
      const dts = []
      for (let k = 1; k < n; k++) dts.push(g.cs[k].t - g.cs[k - 1].t)
      dts.sort((a, b) => a - b)
      const gapMs = Math.round(dts.length ? dts[Math.floor(dts.length / 2)] : 0)
      if (n >= 10) {
        sqliteStats.longLines++
        if (gapMs >= 750 && gapMs < 800) hits.push({ chars: n, gapMs })
      }
    })
    if (hits.length) {
      // P241-A/B 是 P2-41 离线夹具（合成 750ms 长句），不是真实歌曲；其余 demo/示例/走查标题单列标注。
      const isFixture = /P241/.test(s.title || '')
      hits.forEach((h) => {
        sqliteStats.intervalHits.push({ title: s.title, id: String(s.id || '').slice(0, 8), ...h, fixture: isFixture })
      })
      if (isFixture) sqliteStats.fixtureHits += hits.length
      else sqliteStats.realHits += hits.length
    }
  }
  db.close()
}

// 2d. 辅助样本：samples/rhythm CC0 器乐 + 合成 312 拍 wav（均无自带歌词，单列备查，不计入产品库病例）。
const auxCases = cases

// ---------- 输出 ----------
console.log('== P2-44 长句门限扫参（每格 5 组） ==')
const scanTable = scan.map((s) => ({
  字数: s.chars, 间隔ms: s.gapMs, 全过: s.allPass,
  最差P95: s.worstP95, 最差max: s.worstMax, 最差净空: s.worstMinGapPx,
  时序余量ms: s.marginTimingMs, 净空余量px: s.marginGapPx,
}))
console.table(scanTable)
console.log(`\n真下限（跨字数全过的最低间隔）: ${trueFloor}ms`)
console.log('\n== 辅助样本（器乐/合成，无自带歌词，不计入产品库病例） ==')
console.table(cases.map((c) => ({ source: c.source, file: c.file, bpm: c.bpm, 拍距ms: c.beatPeriodMs, 歌词: c.lyrics, 长句750to800: (c.longLines750_800 || []).length, error: c.error || '' })))
console.log(`\n产品库（project.sqlite）：${sqliteStats.total} 首 / 可评估 ${sqliteStats.evaluable} 首 / ≥10 字长句 ${sqliteStats.longLines} 句 / [750,800) 命中 ${sqliteStats.intervalHits.length} 句（夹具 ${sqliteStats.fixtureHits} / 真实 ${sqliteStats.realHits}）`)
if (sqliteStats.intervalHits.length) console.table(sqliteStats.intervalHits)

const outIdx = process.argv.findIndex((a) => a.startsWith('--out='))
if (outIdx >= 0) {
  const out = resolve(ROOT, process.argv[outIdx].slice(6))
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify({
    generatedAt: new Date().toISOString(),
    criteria: { dropped: 0, hitsEqNodes: true, p95MaxMs: 40, maxMs: 40, minGapPx: 10, overTolFrames: 0 },
    scan, trueFloor,
    realCase: {
      source: '.adep/data/project.sqlite（只读）',
      total: sqliteStats.total, evaluable: sqliteStats.evaluable, longLines: sqliteStats.longLines,
      intervalHits: sqliteStats.intervalHits, fixtureHits: sqliteStats.fixtureHits, realHits: sqliteStats.realHits,
    },
    auxCases,
  }, null, 2))
  console.log('\n已写:', out)
}
