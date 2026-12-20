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

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: { durationMs: dur, totalChars, maxLineChars, lines: lineStats },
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

/** 把校验错误拼成界面提示（最多显示前 3 条，其余概括）。 */
export function formatInputErrors(errors, max = 3) {
  const list = (errors || []).map((e) => (typeof e === 'string' ? e : e.message)).filter(Boolean)
  if (list.length <= max) return list.join('；')
  return list.slice(0, max).join('；') + `；另有 ${list.length - max} 项超出范围`
}