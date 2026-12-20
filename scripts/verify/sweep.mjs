// P1-1 容量探测：对「球大小 × 重力」网格做布局容量扫描（可选再跑物理），产出热力表。
// 用法：
//   bun run verify:sweep                         # 默认 5 个核心场景（约 10 分钟）
//   bun run verify:sweep -- --only=demo,sparse150   # 只扫指定场景（gap450/gap500/gap550 需显式指定）
//   bun run verify:sweep -- --ball-step=20 --g-step=100   # 粗网格快速看趋势
//   bun run verify:sweep -- --out=/tmp/x.md      # 自定义报告路径（默认 output/verify-sweep/report-<场景>.md）
// 产出：控制台摘要 + 报告文件
import { writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import { buildRunNodes } from '../../web/src/render/marbleRun.js'
import {
  runCase, layoutGate, physicsGate, timingGateDefault, timingGateExtended,
  DEMO_RHYTHM, DEMO_LINES, DEMO_TOTAL_MS, DEMO_BALL_SIZE, DEMO_GRAVITY, DEMO_PHYSICS, countChars, gapOBB,
} from './lib.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
  const [k, v = '1'] = a.replace(/^--/, '').split('=')
  return [k, v]
}))
const num = (k, d) => (args[k] != null ? Number(args[k]) : d)

// ---------- 场景 ----------
function makeTimedLines(starts, counts) {
  const phrase = '弹珠落片霜玻风铃月光落在旧窗台夜色慢慢白'
  return starts.map((s, i) => ({ startMs: s, text: Array.from({ length: counts[i] }, (_, k) => phrase[k % phrase.length]).join('') }))
}
function makeRhythm(totalMs, stepMs, fastAll) {
  const beats = [], fast = []
  for (let t = 0; t < totalMs; t += stepMs) { beats.push(t); fast.push(fastAll ? 1 : 0) }
  return { beats, fast, beatPeriod: stepMs }
}
// 150 字 / 180s：8 句（20×7 + 10），句首每 22s 一句（最后一句 168s）
const DENSE_STARTS = [2000, 24000, 46000, 68000, 90000, 112000, 134000, 156000]
const DENSE_COUNTS = [20, 20, 20, 20, 20, 20, 20, 10]

const SCENARIOS = {
  // S1 基线：样板 demo 30s / 36 字 / 真实节拍
  demo: { lines: DEMO_LINES, rhythm: DEMO_RHYTHM, totalMs: DEMO_TOTAL_MS, tier: 'default', note: '30s / 36 字 / 0.8s 慢段 + 快段' },
  // S2 常见上传·慢歌代表：150 字 / 180s，句内 0.6s
  sparse150: { lines: makeTimedLines(DENSE_STARTS, DENSE_COUNTS), rhythm: makeRhythm(180000, 600, false), totalMs: 180000, tier: 'extended', note: '180s / 150 字 / 句内 0.6s' },
  // S3b/S3c 密度边界探测：句内 0.55s / 0.5s / 0.45s
  gap550: { lines: makeTimedLines(DENSE_STARTS, DENSE_COUNTS), rhythm: makeRhythm(180000, 550, true), totalMs: 180000, tier: 'extended', note: '180s / 150 字 / 句内 0.55s' },
  gap500: { lines: makeTimedLines(DENSE_STARTS, DENSE_COUNTS), rhythm: makeRhythm(180000, 500, true), totalMs: 180000, tier: 'extended', note: '180s / 150 字 / 句内 0.5s' },
  gap450: { lines: makeTimedLines(DENSE_STARTS, DENSE_COUNTS), rhythm: makeRhythm(180000, 450, true), totalMs: 180000, tier: 'extended', note: '180s / 150 字 / 句内 0.45s' },
  // S3 常见上传·快歌代表：150 字 / 180s，句内 0.4s
  mid150: { lines: makeTimedLines(DENSE_STARTS, DENSE_COUNTS), rhythm: makeRhythm(180000, 400, true), totalMs: 180000, tier: 'extended', note: '180s / 150 字 / 句内 0.4s' },
  // S4 上限最坏密度：150 字 / 180s，句内 0.25s、单句 20 字
  dense150: { lines: makeTimedLines(DENSE_STARTS, DENSE_COUNTS), rhythm: makeRhythm(180000, 250, true), totalMs: 180000, tier: 'extended', note: '180s / 150 字 / 句内 0.25s（最坏）' },
  // S5 无节拍兜底（demo 歌词，rhythm=null）
  fallback36: { lines: DEMO_LINES, rhythm: null, totalMs: DEMO_TOTAL_MS, tier: 'extended', note: '30s / 36 字 / 无节拍均分' },
}

// 默认跑 5 个核心场景（顺序约 10 分钟）；密度边界场景 gap450/gap500/gap550 用 --only= 单独跑
const DEFAULT_ONLY = ['demo', 'sparse150', 'mid150', 'dense150', 'fallback36']
const only = args.only ? String(args.only).split(',') : DEFAULT_ONLY
const balls = []
for (let b = num('ball-min', 80); b <= num('ball-max', 260) + 1e-9; b += num('ball-step', 10)) balls.push(Math.round(b))
const gravities = []
for (let g = num('g-min', 300); g <= num('g-max', 1400) + 1e-9; g += num('g-step', 20)) gravities.push(Math.round(g))
const withPhysics = args.physics !== '0'
const layoutOnly = (ln, totalMs, rhythm, R, gravity) => {
  const nodes = buildRunNodes(ln, totalMs, rhythm, { ballRadius: R, gravity })
  let minGap = Infinity
  for (let i = 0; i < nodes.length; i++) for (let j = 0; j < i; j++) minGap = Math.min(minGap, gapOBB(nodes[i], nodes[j]))
  if (!nodes.length) minGap = 0
  return { nodes: nodes.length, minGap: +minGap.toFixed(2) }
}

const report = []
const lines = []
lines.push('# marbleFrost 容量热力表（P1-1 自动生成，勿手改数字）')
lines.push('')
lines.push(`- 生成时间：${new Date().toISOString()}`)
lines.push(`- 网格：球 ${balls[0]}–${balls[balls.length - 1]}（步进 ${num('ball-step', 10)}）× 网格点数 ${balls.length}；重力 ${gravities[0]}–${gravities[gravities.length - 1]}（步进 ${num('g-step', 20)}）× 网格点数 ${gravities.length}；共 ${balls.length * gravities.length} 组/场景`)
lines.push('- 布局通过 = 零丢字（节点=字数）且片间净空 ≥10px；物理通过 = 穿透 ≤2px(>2px 帧=0) 且跨度时序达标（demo 用默认档 ≤40/≤33ms，其余用扩展档 ≤80/≤50ms）')
lines.push('- 复现：`bun run verify:sweep`（可加 `-- --only=demo` 等）')
lines.push('')

for (const key of only) {
  const sc = SCENARIOS[key]
  if (!sc) { console.error('未知场景:', key); process.exit(1) }
  const chars = countChars(sc.lines)
  const t0 = performance.now()
  const layoutPass = []
  const physicsPass = []
  const physicsFail = []
  const best = []
  let buildMsSum = 0, buildMsMax = 0
  for (const b of balls) {
    const R = (b / 2) * 0.62
    for (const g of gravities) {
      const t = performance.now()
      const r = layoutOnly(sc.lines, sc.totalMs, sc.rhythm, R, g)
      const dt = performance.now() - t
      buildMsSum += dt; if (dt > buildMsMax) buildMsMax = dt
      const ok = r.nodes === chars && r.minGap >= 10
      if (ok) layoutPass.push({ b, g })
      else best.push({ b, g, nodes: r.nodes, gap: r.minGap })
      if (ok && withPhysics) {
        const rc = runCase(`${key} b${b} g${g}`, {
          ballSize: b, phy: { gravity: g }, rh: sc.rhythm, ln: sc.lines, totalMs: sc.totalMs,
        })
        const fails = [...physicsGate(rc), ...(sc.tier === 'default' ? timingGateDefault(rc) : timingGateExtended(rc))]
        const rec = { b, g, timing: `${rc.hitTiming.max}/${rc.hitTiming.p95}`, pen: rc.penetration.max, gap: rc.minGap }
        if (fails.length) physicsFail.push({ ...rec, why: fails.join('；') })
        else physicsPass.push(rec)
      }
    }
  }
  const elapsed = ((performance.now() - t0) / 1000).toFixed(1)
  const total = balls.length * gravities.length
  console.log(`\n== ${key}：${sc.note}（${chars} 字）==`)
  console.log(`  组合 ${total}：布局通过 ${layoutPass.length}，物理+时序通过 ${withPhysics ? physicsPass.length : '（跳过物理）'}，布局耗时均 ${(buildMsSum / total).toFixed(1)}ms 最大 ${buildMsMax.toFixed(0)}ms，用时 ${elapsed}s`)
  if (layoutPass.length) {
    const byBall = {}
    layoutPass.forEach((p) => { (byBall[p.b] = byBall[p.b] || []).push(p.g) })
    const desc = Object.entries(byBall).map(([b, gs]) => `球 ${b}：重力 ${compactRanges(gs)}`).join('；')
    console.log('  布局通过组合 → ' + (desc.length > 600 ? desc.slice(0, 600) + ' …' : desc))
  }
  if (withPhysics && physicsFail.length) console.log(`  物理/时序未过 ${physicsFail.length} 组，例：` + physicsFail.slice(0, 3).map((x) => `球${x.b}/g${x.g} ${x.why}`).join('；'))
  if (best.length) {
    best.sort((a, c) => c.nodes - a.nodes)
    console.log('  放得最多（仍丢字）：' + best.slice(0, 5).map((x) => `球${x.b}/g${x.g} ${x.nodes}/${chars}`).join('、'))
  }

  report.push({ key, note: sc.note, chars, total, layoutPass, physicsPass, physicsFail, worst: best.slice(0, 12) })
  lines.push(`## ${key}：${sc.note}（${chars} 字）`)
  lines.push('')
  lines.push(`- 组合数 ${total}｜布局通过 **${layoutPass.length}**｜物理+时序通过 **${withPhysics ? physicsPass.length : '—'}**｜布局耗时均值 ${(buildMsSum / total).toFixed(1)}ms / 最大 ${buildMsMax.toFixed(0)}ms`)
  lines.push('')
  if (layoutPass.length) {
    const byBall = {}
    layoutPass.forEach((p) => { (byBall[p.b] = byBall[p.b] || []).push(p.g) })
    lines.push('| 球大小 \\ 通过的重力值 | 备注 |')
    lines.push('| --- | --- |')
    for (const [b, gs] of Object.entries(byBall)) {
      const phy = physicsPass.filter((p) => p.b === +b)
      lines.push(`| ${b} | ${compactRanges(gs)}${withPhysics ? `（其中物理+时序也过：${phy.length ? phy.map((p) => p.g).join(',') : '无'}）` : ''} |`)
    }
    lines.push('')
  } else lines.push('> 该场景在当前算法下全网格都放不下（见下方最好成绩）。', '')
  if (best.length) {
    best.sort((a, c) => c.nodes - a.nodes)
    lines.push('放得最多但仍丢字的组合（前 8）：')
    lines.push('')
    lines.push('| 球 | 重力 | 放下/字数 | 净空 |')
    lines.push('| --- | --- | --- | --- |')
    best.slice(0, 8).forEach((x) => lines.push(`| ${x.b} | ${x.g} | ${x.nodes}/${chars} | ${x.gap}px |`))
    lines.push('')
  }
}

function compactRanges(nums) {
  const a = [...nums].sort((x, y) => x - y)
  const out = []
  let s = a[0], p = a[0]
  for (let i = 1; i <= a.length; i++) {
    if (i < a.length && a[i] - p === 1) { p = a[i]; continue }
    out.push(s === p ? `${s}` : `${s}–${p}`)
    s = p = a[i]
  }
  return out.join(', ')
}

const outDir = join(ROOT, 'output', 'verify-sweep')
mkdirSync(outDir, { recursive: true })
const outFile = resolve(outDir, args.out || 'report.md')
writeFileSync(outFile, lines.join('\n'))
console.log('\n报告已写入:', outFile)