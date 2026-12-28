// 霜玻风铃（marbleFrost）输入范围校验：编辑器守卫前置、上传页提示与验收脚本共用同一份规则。
//
// 两层口径：
// 1) 静态上限（直接来自需求承诺）：曲长 30–180s、总字数 ≤150、单句 ≤20 字；
// 2) 节奏时序（按 planRunTiming 算出的「行内实际字距」，与布局同口径，不再拿节拍步长当字距）：
//    - 慢段相邻字间隔 <0.5s 不支持；
//    - 慢段长句（≥10 字）行内实际字距 <0.7s 不支持（节拍 0.5–0.6s、句间无空档时 20 字仅占 ~12s，默认档排不下）；
//    - 快段长句（≥10 字）字间隔 <0.8s 不支持；快段短句（6–9 字）下限 0.45s（样板 demo 的快句 8 字 @0.48s 可用）；
//    - 短句 ≤5 字不套用长句阈值（实测 5 字慢段 0.45s、快段 0.4s 均可排）。
// 校验只做「是否在承诺支持域内」的判定：通过校验的输入仍由容量守卫按实际球径/重力再试算，排不下照样拦截。
import { planRunTiming } from './marbleRun.js'

export const MARBLE_LIMITS = {
  minDurationMs: 30000,
  maxDurationMs: 180000,
  maxChars: 150,
  maxLineChars: 20,
  slowMinGapMs: 500,
  slowLongLineChars: 10,
  slowLongLineMinGapMs: 700,
  fastMinGapMs: 800,
  fastLongLineChars: 10,
  fastShortMinChars: 6,
  fastShortMinGapMs: 450,
  // 自动拆句：拆出的短句目标字数区间 6–9（守字序、不丢字、不改文字）
  autoSplitMinChars: 6,
  autoSplitMaxChars: 9,
}

/** 可执行动作枚举：拆句 / 删字降密 / 放缓节拍 / 切纯音乐模式。 */
export const GUARD_ACTION = {
  SPLIT: 'split-lines',
  FIT: 'fit-lines',
  SHORTEN: 'shorten',
  SLOW: 'slow-down',
  PURE: 'pure-music',
}

/** 由拍距（ms）估算 BPM；缺节拍时退 null。 */
export function bpmFromPeriod(beatPeriodMs) {
  const p = Number(beatPeriodMs)
  if (!(p > 0)) return null
  return Math.round(60000 / p)
}

/** 与 buildRunNodes 一致的字数口径：去掉空白后逐 code point 计数。 */
export function countLineChars(text) {
  return Array.from(String(text || '').replace(/\s/g, '')).length
}

function linePreview(text, max = 8) {
  const chars = Array.from(String(text || '').trim())
  return chars.length > max ? chars.slice(0, max).join('') + '…' : chars.join('')
}

function median(arr) {
  if (!arr.length) return 0
  const a = [...arr].sort((x, y) => x - y)
  return a[Math.floor(a.length / 2)]
}

/**
 * 校验输入是否落在 marbleFrost 承诺支持域内。
 * @param {{durationMs?:number, lines?:Array<{startMs?:number,text?:string}>, rhythm?:{beats?:number[],fast?:number[],beatPeriod?:number}|null}} input
 * @returns {{ok:boolean, errors:Array<{code:string,message:string,li?:number,chars?:number,gapMs?:number}>, warnings:string[], stats:object}}
 */
export function validateMarbleInput({ durationMs, lines, rhythm } = {}) {
  const L = MARBLE_LIMITS
  const errors = []
  const warnings = []
  const dur = Number(durationMs) || 0
  const list = Array.isArray(lines) ? lines : []

  // ---------- 1) 静态上限 ----------
  if (!(dur > 0)) {
    errors.push({ code: 'E_DURATION_UNKNOWN', message: '无法读取音频时长（请确认音频能正常播放）' })
  } else if (dur < L.minDurationMs || dur > L.maxDurationMs) {
    errors.push({
      code: 'E_DURATION_OUT',
      message: `曲长 ${(dur / 1000).toFixed(1)}s 超出当前支持范围 30–180s`,
    })
  }

  let totalChars = 0
  let maxLineChars = 0
  const longLines = []
  list.forEach((l, i) => {
    const n = countLineChars(l?.text)
    totalChars += n
    if (n > maxLineChars) maxLineChars = n
    if (n > L.maxLineChars) longLines.push({ li: i, chars: n, text: linePreview(l?.text) })
  })
  if (totalChars > L.maxChars) {
    errors.push({ code: 'E_TOTAL_CHARS', message: `歌词共 ${totalChars} 字，超过当前上限 ${L.maxChars} 字（请删减 ${totalChars - L.maxChars} 字）` })
  }
  if (longLines.length) {
    const shown = longLines.slice(0, 3).map((x) => `第 ${x.li + 1} 句「${x.text}」${x.chars} 字`).join('、')
    const more = longLines.length > 3 ? ` 等 ${longLines.length} 句` : ''
    errors.push({ code: 'E_LINE_CHARS', message: `单句不能超过 ${L.maxLineChars} 字：${shown}${more}（请拆句或删字）` })
  }
  if (totalChars > L.maxChars * 0.9 && totalChars <= L.maxChars) {
    warnings.push(`歌词 ${totalChars} / ${L.maxChars} 字，已接近上限，排不下的概率会变高`)
  }

  // ---------- 2) 节奏时序（与布局同口径的行内实际字距） ----------
  const lineStats = []
  if (totalChars > 0) {
    const groups = planRunTiming(list, dur || 30000, rhythm || null)
    for (const g of groups) {
      const n = g.cs.length
      const dts = []
      for (let k = 1; k < n; k++) dts.push(g.cs[k].t - g.cs[k - 1].t)
      const gapMs = median(dts)
      const raw = list[g.li]
      const entry = { li: g.li, chars: n, fast: g.fast, gapMs: Math.round(gapMs), style: g.fast ? 'fast' : 'slow', text: linePreview(raw?.text) }
      lineStats.push(entry)
      if (n < 2) continue
      const tag = `第 ${g.li + 1} 句「${entry.text}」(${n} 字)`
      if (g.fast) {
        if (n >= L.fastLongLineChars && gapMs < L.fastMinGapMs) {
          errors.push({
            code: 'E_FAST_LONG_DENSE', li: g.li, chars: n, gapMs: Math.round(gapMs),
            message: `${tag} 快段字间隔 ${(gapMs / 1000).toFixed(2)}s < 0.8s，快段长句（≥${L.fastLongLineChars} 字）当前不支持`,
          })
        } else if (n >= L.fastShortMinChars && gapMs < L.fastShortMinGapMs) {
          errors.push({
            code: 'E_FAST_SHORT_DENSE', li: g.li, chars: n, gapMs: Math.round(gapMs),
            message: `${tag} 快段字间隔 ${(gapMs / 1000).toFixed(2)}s < 0.45s，当前不支持`,
          })
        }
      } else {
        if (gapMs < L.slowMinGapMs) {
          errors.push({
            code: 'E_SLOW_DENSE', li: g.li, chars: n, gapMs: Math.round(gapMs),
            message: `${tag} 慢段相邻字间隔 ${(gapMs / 1000).toFixed(2)}s < 0.5s，当前不支持`,
          })
        } else if (n >= L.slowLongLineChars && gapMs < L.slowLongLineMinGapMs) {
          errors.push({
            code: 'E_SLOW_LONG_DENSE', li: g.li, chars: n, gapMs: Math.round(gapMs),
            message: `${tag} 慢段行内实际字距 ${(gapMs / 1000).toFixed(2)}s < 0.7s：长句（≥${L.slowLongLineChars} 字）在 0.5–0.6s 连续慢拍且句间无空档时排不下，请拉长该句时间窗、拆句或放缓节拍`,
          })
        }
      }
    }
    lineStats.sort((a, b) => a.li - b.li)
  }

  errors.forEach((e) => decorate(e, rhythm))

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: { durationMs: dur, totalChars, maxLineChars, lines: lineStats },
  }
}

/** 把一句文本切成 6–9 字短句（守字序、不丢字；返回字数组的数组）。 */
export function chunkChars(text, { min = MARBLE_LIMITS.autoSplitMinChars, max = MARBLE_LIMITS.autoSplitMaxChars } = {}) {
  const chars = Array.from(String(text || '').replace(/\s/g, ''))
  if (!chars.length) return []
  const chunks = Math.ceil(chars.length / max)
  const size = Math.ceil(chars.length / chunks)
  const out = []
  for (let i = 0; i < chars.length; i += size) out.push(chars.slice(i, i + size))
  return out
}

/**
 * 一键缓解：把可拆句拦截的长句按拍点拆成 6–9 字短句，重跑校验。
 * 守同句字序、不丢字、不改文字内容，只增加句内断点（时间按原句时间窗均分）。
 * 救不回（单字密度极限 / 曲长 / 总字数）时保持拦截，动作指向纯音乐模式。
 * @returns {{ok:boolean, changed:boolean, lines:Array, repairs:Array, errors:Array, verdict:object}}
 */
export function autoRepairLines({ durationMs, lines, rhythm } = {}) {
  const L = MARBLE_LIMITS
  const source = (Array.isArray(lines) ? lines : []).map((l) => ({ startMs: Number(l?.startMs) || 0, text: String(l?.text || '') }))
  const v0 = validateMarbleInput({ durationMs, lines: source, rhythm })
  if (v0.ok) {
    return { ok: true, changed: false, lines: source, repairs: [], errors: [], verdict: guardVerdict(v0) }
  }
  const splittable = new Set([GUARD_ACTION.SPLIT])
  const byLi = new Map(v0.errors.filter((e) => Number.isInteger(e.li)).map((e) => [e.li, e]))
  const out = []
  const repairs = []
  let changed = false
  source.forEach((l, i) => {
    const er = byLi.get(i)
    const chars = Array.from(l.text.replace(/\s/g, ''))
    if (er && splittable.has(er.action) && chars.length > L.autoSplitMaxChars) {
      const pieces = chunkChars(l.text)
      const nextStart = i < source.length - 1 ? source[i + 1].startMs : (Number(durationMs) || 30000)
      const span = Math.max(nextStart - l.startMs, chars.length * 160)
      pieces.forEach((piece, k) => {
        out.push({ startMs: Math.round(l.startMs + (span * k) / pieces.length), text: piece.join('') })
      })
      repairs.push({ li: i, chars: chars.length, pieces: pieces.length, code: er.code })
      changed = true
    } else {
      out.push(l)
    }
  })
  const v1 = validateMarbleInput({ durationMs, lines: out, rhythm })
  return { ok: v1.ok, changed, lines: out, repairs, errors: v1.errors, verdict: guardVerdict(v1) }
}

/**
 * 汇总成界面可直接消费的判定块：主文案（可读归因 + 建议 + 动作），技术码仅进 detail。
 * 校验层与容量守卫共用 MARBLE_LIMITS 同一套阈值，保证同一输入同一结论。
 */
export function guardVerdict(v) {
  if (!v) v = { ok: true, errors: [], warnings: [] }
  if (v.ok) {
    return { ok: true, headline: '已在支持范围内', reason: '', suggestion: '', action: null, detail: null, warnings: v.warnings || [] }
  }
  const e = v.errors[0] || {}
  return {
    ok: false,
    headline: '这首排不下，下面是具体原因与调整建议',
    reason: e.message || '',
    suggestion: e.suggestion || '',
    action: e.action || GUARD_ACTION.PURE,
    detail: { code: e.code ?? '', li: e.li, chars: e.chars, gapMs: e.gapMs },
    warnings: v.warnings || [],
  }
}

/**
 * 上传前预估用的歌词解析（与云函数 `parseLyrics` 同规则，仅用于本地提示；入库仍以服务端解析为准）：
 * 含 [mm:ss.xx] 视为 LRC 按时间排序；否则纯文本逐行按 durationMs 均分（缺省每句 4.5s）。
 */
export function parseLyricLines(raw, durationMs) {
  const text = String(raw ?? '').trim()
  if (!text) return []
  const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  const hasStamp = lines.some((l) => /\[\d+:\d+/.test(l))
  if (hasStamp) {
    const out = []
    for (const line of lines) {
      const stamps = [...line.matchAll(/\[(\d+:\d+(?:\.\d+)?)\]/g)]
      const textPart = line.replace(/\[[^\]]*\]/g, '').trim()
      if (!textPart) continue
      for (const s of stamps) {
        const m = s[1].match(/(\d+):(\d+)(?:\.(\d+))?/)
        if (!m) continue
        const startMs = Math.round((Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(`0.${m[3]}`) : 0)) * 1000)
        out.push({ startMs, text: textPart })
      }
    }
    out.sort((a, b) => a.startMs - b.startMs)
    return out
  }
  const total = durationMs && durationMs > 0 ? durationMs : lines.length * 4500
  const step = Math.round(total / lines.length)
  return lines.map((t, i) => ({ startMs: i * step, text: t }))
}

/** 按错误码补结构化动作与可读建议（主文案不含技术码，码仅进折叠诊断详情）。 */
function decorate(e, rhythm) {
  const L = MARBLE_LIMITS
  const bpm = bpmFromPeriod(rhythm?.beatPeriod)
  const bpmText = bpm ? `（≈${bpm}BPM）` : ''
  switch (e.code) {
    case 'E_DURATION_OUT':
      e.action = GUARD_ACTION.SHORTEN
      e.suggestion = `曲长需在 ${L.minDurationMs / 1000}–${L.maxDurationMs / 1000}s；可截取到 ${L.maxDurationMs / 1000}s 以内，或改用纯音乐模式`
      break
    case 'E_TOTAL_CHARS':
      e.action = GUARD_ACTION.FIT
      e.suggestion = `歌词需 ≤${L.maxChars} 字；可点「自动精简到 ${L.maxChars} 字」按时间轴均匀保留不超过 ${L.maxChars} 字（未改字序），或改用纯音乐模式`
      break
    case 'E_LINE_CHARS':
      e.action = GUARD_ACTION.SPLIT
      e.suggestion = `单句 ≤${L.maxLineChars} 字；可点「自动拆句」按拍点拆成 ${L.autoSplitMinChars}–${L.autoSplitMaxChars} 字短句，或手动断句`
      break
    case 'E_FAST_LONG_DENSE':
      // 短句密度下限 0.45s：拍距仍低于该值时拆句也救不回，只能转纯音乐
      e.action = (e.gapMs ?? 0) < L.fastShortMinGapMs ? GUARD_ACTION.PURE : GUARD_ACTION.SPLIT
      e.suggestion = e.action === GUARD_ACTION.PURE
        ? `快段字间隔已到单字密度极限（<${(L.fastShortMinGapMs / 1000).toFixed(2)}s${bpmText}），自动拆句也无法缓解，建议改用纯音乐模式`
        : `快段长句（≥${L.fastLongLineChars} 字）字间隔需 ≥${(L.fastMinGapMs / 1000).toFixed(1)}s；可拆成 ${L.autoSplitMinChars}–${L.autoSplitMaxChars} 字短句（短句需 ≥${(L.fastShortMinGapMs / 1000).toFixed(2)}s${bpmText}），仍排不下则改纯音乐模式`
      break
    case 'E_FAST_SHORT_DENSE':
      e.action = GUARD_ACTION.PURE
      e.suggestion = `快段短句字间隔 <${(L.fastShortMinGapMs / 1000).toFixed(2)}s${bpmText}，已到单字密度极限；建议改用纯音乐模式`
      break
    case 'E_SLOW_DENSE':
      e.action = GUARD_ACTION.SLOW
      e.suggestion = `慢段相邻字间隔需 ≥${(L.slowMinGapMs / 1000).toFixed(1)}s；建议拉长句间时间窗或放缓节拍，否则改纯音乐模式`
      break
    case 'E_SLOW_LONG_DENSE':
      e.action = GUARD_ACTION.SPLIT
      e.suggestion = `慢段长句字间隔需 ≥${(L.slowLongLineMinGapMs / 1000).toFixed(1)}s；可拆成短句或拉长时间窗`
      break
    default:
      e.action = GUARD_ACTION.PURE
      e.suggestion = '超出当前支持范围，建议改用纯音乐模式'
  }
  return e
}

/** 把校验错误拼成界面提示（最多显示前 3 条，其余概括）。 */
export function formatInputErrors(errors, max = 3) {
  const list = (errors || []).map((e) => (typeof e === 'string' ? e : e.message)).filter(Boolean)
  if (list.length <= max) return list.join('；')
  return list.slice(0, max).join('；') + `；另有 ${list.length - max} 项超出范围`
}