// 超长歌词自动适配（E_TOTAL_CHARS / E_LINE_CHARS / 节奏超域的一键修复）。
//
// 设计约束（与 marbleFrost 硬门槛一致，不放宽任何阈值）：
// 1) 总字数仍 ≤ MARBLE_LIMITS.maxChars（150），单句仍 ≤ 20 字，曲长与节奏校验仍走 validateMarbleInput；
// 2) 只做「选句 + 句内分段」：保留原句字序与原文，不改写、不造词；超过 150 字时按时间轴均匀选句，
//    让保留的歌词尽量覆盖整首歌（不会只挤在开头 20 秒）；
// 3) 每句保留原 startMs，句内分段按原句时间窗均分；丢弃多少字、拆了多少句都如实回传给界面展示；
// 4) 选中后仍被节奏校验拦下的句子，先按长句规则拆成 ≤9 字，再救不回（单字密度极限 / 慢段过密）才丢句，
//    绝不放宽 validateMarbleInput / autoRepairLines 的门槛。
import { MARBLE_LIMITS, validateMarbleInput, guardVerdict, countLineChars } from './render/marbleLimits.js'

const TIMING_CODES = new Set(['E_FAST_LONG_DENSE', 'E_FAST_SHORT_DENSE', 'E_SLOW_DENSE', 'E_SLOW_LONG_DENSE'])
const FIT_MAX_ITER = 120

function normalize(lines, durationMs) {
  return (Array.isArray(lines) ? lines : [])
    .map((l) => ({ startMs: Math.max(0, Number(l?.startMs) || 0), text: String(l?.text ?? '').trim() }))
    .filter((l) => l.text)
    .sort((a, b) => a.startMs - b.startMs)
}

function charsOf(text) {
  return Array.from(String(text || '').replace(/\s/g, ''))
}

/** 把一句按最多 maxChars 字均分成若干段，时间按原句时间窗（到下一句起点）均分。 */
function splitLine(line, nextStartMs, durationMs, maxChars) {
  const chars = charsOf(line.text)
  if (chars.length <= maxChars) return [{ ...line }]
  const nPieces = Math.ceil(chars.length / maxChars)
  const size = Math.ceil(chars.length / nPieces)
  const end = Math.max(nextStartMs > line.startMs ? nextStartMs : 0, line.startMs + chars.length * 160)
  const span = Math.max(400, Math.min(end - line.startMs, Number(durationMs) || end - line.startMs))
  const out = []
  let k = 0
  for (let i = 0; i < chars.length; i += size) {
    out.push({ startMs: Math.round(line.startMs + (span * k) / nPieces), text: chars.slice(i, i + size).join('') })
    k++
  }
  return out
}

/** 先处理单句超 20 字：按原时间窗拆段（不丢字、不改字序）。 */
function splitOverlongLines(lines, durationMs, maxChars = MARBLE_LIMITS.maxLineChars) {
  const out = []
  let split = 0
  lines.forEach((l, i) => {
    const nextStart = i + 1 < lines.length ? lines[i + 1].startMs : (Number(durationMs) || 30000)
    const pieces = splitLine(l, nextStart, durationMs, maxChars)
    if (pieces.length > 1) split++
    out.push(...pieces)
  })
  return { lines: out, split }
}

/**
 * 从超长歌词里按时间均匀选句，总字数 ≤ limit。
 * 枚举步长/相位候选，按「字数 × 覆盖率」打分：既尽量用满 150 字预算，也不把歌词挤在开头一小段。
 */
function pickSpreadSubset(units, limit, totalStart, totalEnd) {
  const n = units.length
  if (!n) return { lines: [], sourceDropped: 0, coverage: 0 }
  const lens = units.map((u) => countLineChars(u.text))
  const total = lens.reduce((a, b) => a + b, 0)
  if (total <= limit) return { lines: units.map((u) => ({ ...u })), sourceDropped: 0, coverage: 1 }
  const span = Math.max(1, totalEnd - totalStart)
  let best = null
  const consider = (idxs) => {
    if (!idxs.length) return
    const sel = idxs.map((i) => units[i])
    const sum = idxs.reduce((a, i) => a + lens[i], 0)
    const cov = Math.max(0, Math.min(1, (sel[sel.length - 1].startMs - sel[0].startMs) / span))
    // 覆盖全曲权重高于多留 2 个字：只挤在开头的 150 字不能压过覆盖整曲的 140 字
    const score = sum * (0.65 + 0.35 * cov) + Math.min(cov, 1) * 2
    if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && sum > best.sum)) {
      best = { idxs: [...idxs], sum, cov, score }
    }
  }
  // 步长从 2 起（步长 1 会只保留开头一段，覆盖不了全曲）；最多枚举到 18，足够覆盖常见长歌词
  for (let stride = 2; stride <= Math.min(n, 18); stride++) {
    for (let offset = 0; offset < stride && offset < n; offset++) {
      const idxs = []
      let sum = 0
      for (let i = offset; i < n; i += stride) {
        if (sum + lens[i] <= limit) { idxs.push(i); sum += lens[i] }
      }
      consider(idxs)
    }
  }
  if (!best) {
    // 极端情况：单句都超过 limit（前面已按 20 字拆过，通常不会发生）
    best = { idxs: [] }
  }
  const chosen = new Set(best.idxs)
  let sum = best.sum || 0
  // 预算还有零头：在不破坏均匀度的前提下补 1–3 句（优先补离已选句时间最远、且放得下的）
  for (let add = 0; add < 3 && sum < limit; add++) {
    let cand = -1
    let candDist = -1
    for (let i = 0; i < n; i++) {
      if (chosen.has(i) || sum + lens[i] > limit) continue
      let minD = span
      for (const j of chosen) minD = Math.min(minD, Math.abs(units[i].startMs - units[j].startMs))
      if (minD > candDist) { candDist = minD; cand = i }
    }
    if (cand < 0) break
    chosen.add(cand); sum += lens[cand]
  }
  const idxs = [...chosen].sort((a, b) => a - b)
  const sel = idxs.map((i) => ({ ...units[i] }))
  const cov = sel.length > 1 ? Math.max(0, Math.min(1, (sel[sel.length - 1].startMs - sel[0].startMs) / span)) : 1
  return { lines: sel, sourceDropped: n - sel.length, coverage: cov }
}

function replaceLine(lines, idx, pieces) {
  return [...lines.slice(0, idx), ...pieces, ...lines.slice(idx + 1)]
}

/**
 * 把任意歌词适配到纸墙当前支持域内。
 * @param {{durationMs?:number, lines?:Array<{startMs?:number,text?:string}>, rhythm?:object|null}} input
 * @returns {{ok:boolean, changed:boolean, lines:Array, errors:Array, verdict:object,
 *   originalChars:number, keptChars:number, originalLines:number, keptLines:number,
 *   droppedChars:number, droppedLines:number, splitCount:number, coverage:number}}
 */
export function fitLyricsToGuard({ durationMs, lines, rhythm } = {}) {
  const L = MARBLE_LIMITS
  const dur = Number(durationMs) || 0
  const src = normalize(lines, dur)
  const originalChars = src.reduce((a, l) => a + countLineChars(l.text), 0)
  const originalLines = src.length
  if (!src.length) {
    const v = validateMarbleInput({ durationMs: dur, lines: [], rhythm })
    return {
      ok: v.ok, changed: false, lines: [], errors: v.errors, verdict: guardVerdict(v),
      originalChars: 0, keptChars: 0, originalLines: 0, keptLines: 0,
      droppedChars: 0, droppedLines: 0, splitCount: 0, coverage: 0,
    }
  }

  // 1) 单句 >20 字先拆（保留全部原文字）
  const pre = splitOverlongLines(src, dur, L.maxLineChars)
  let units = pre.lines
  let splitCount = pre.split
  let sourceDropped = 0
  let coverage = 1

  // 2) 总字数超 150：按时间均匀选句
  const totalUnitChars = units.reduce((a, l) => a + countLineChars(l.text), 0)
  if (totalUnitChars > L.maxChars) {
    const picked = pickSpreadSubset(units, L.maxChars, units[0].startMs, units[units.length - 1].startMs)
    units = picked.lines
    sourceDropped += picked.sourceDropped
    coverage = picked.coverage
  }

  // 3) 节奏校验修复：长句按 ≤9 字拆（不改字序），救不回的句子丢弃；绝不放宽校验阈值
  let finalLines = units
  for (let iter = 0; iter < FIT_MAX_ITER; iter++) {
    const v = validateMarbleInput({ durationMs: dur, lines: finalLines, rhythm })
    if (v.ok) break
    const err = v.errors.find((e) => Number.isInteger(e.li) && TIMING_CODES.has(e.code))
    if (!err) break
    const line = finalLines[err.li]
    const chars = charsOf(line.text)
    // 可拆场景：长句过密（按错误拆到 5/9 字）与快段短句过密（拆到 ≤5 字，≤5 字不套用快段下限）。
    // 慢段过密（E_SLOW_DENSE）拆句不改变字距，只能丢句；拆一次仍不过也丢句，不把歌词切成一地单字。
    const isFastShort = err.code === 'E_FAST_SHORT_DENSE'
    const isFastLong = err.code === 'E_FAST_LONG_DENSE'
    const canSplit = (isFastLong || err.code === 'E_SLOW_LONG_DENSE' || isFastShort)
      && chars.length > 5
      && (!isFastLong || (err.gapMs ?? 0) > 0)
    const maxPiece = isFastShort || (isFastLong && (err.gapMs ?? 0) < L.fastShortMinGapMs)
      ? 5
      : L.autoSplitMaxChars
    if (canSplit) {
      const nextStart = err.li + 1 < finalLines.length ? finalLines[err.li + 1].startMs : dur
      const pieces = splitLine(line, nextStart, dur, maxPiece)
      if (pieces.length > 1) {
        finalLines = replaceLine(finalLines, err.li, pieces)
        splitCount++
        continue
      }
    }
    // 救不回：丢这句（已经超预算选句，丢句在预期内），字序不变
    finalLines = [...finalLines.slice(0, err.li), ...finalLines.slice(err.li + 1)]
  }

  // 4) 丢句后若某句时间被拉长、可能触发新的时序错误，再跑一遍修复（最多两轮）
  for (let round = 0; round < 2; round++) {
    const v = validateMarbleInput({ durationMs: dur, lines: finalLines, rhythm })
    if (v.ok) break
    const err = v.errors.find((e) => Number.isInteger(e.li) && TIMING_CODES.has(e.code))
    if (!err) break
    finalLines = [...finalLines.slice(0, err.li), ...finalLines.slice(err.li + 1)]
  }

  const vFinal = validateMarbleInput({ durationMs: dur, lines: finalLines, rhythm })
  const keptChars = finalLines.reduce((a, l) => a + countLineChars(l.text), 0)
  const changed = finalLines.length !== originalLines
    || originalChars !== keptChars
    || finalLines.some((l, i) => l.text !== src[i]?.text || Number(l.startMs) !== Number(src[i]?.startMs))
  return {
    ok: vFinal.ok,
    changed,
    lines: finalLines,
    errors: vFinal.errors,
    verdict: guardVerdict(vFinal),
    originalChars,
    keptChars,
    originalLines,
    keptLines: finalLines.length,
    droppedChars: Math.max(0, originalChars - keptChars),
    droppedLines: Math.max(0, sourceDropped),
    splitCount,
    coverage: Math.round(coverage * 100) / 100,
  }
}

/** 给界面 toast / 提示卡用的一句话摘要。 */
export function fitSummary(rep, { auto = false } = {}) {
  if (!rep) return ''
  if (auto) return `已按节拍生成 ${rep.keptLines} 句 / ${rep.keptChars} 字氛围歌词`
  if (!rep.changed) return `歌词 ${rep.keptChars} 字 / ${rep.keptLines} 句，无需调整`
  const parts = [`原歌词 ${rep.originalChars} 字`, `保留 ${rep.keptChars} 字 / ${rep.keptLines} 句`]
  if (rep.droppedChars > 0) parts.push(`精简 ${rep.droppedChars} 字`)
  if (rep.splitCount > 0) parts.push(`句内分段 ${rep.splitCount} 处`)
  return parts.join(' · ') + '（未改字序，保留原时间轴）'
}