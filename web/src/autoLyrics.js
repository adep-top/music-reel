// 无歌词歌曲的「傻瓜式」自动歌词（marbleFrost 霜玻风铃专用兜底）。
//
// 场景：用户上传纯音乐 / 没粘贴歌词的音频时，模板默认就是 marbleFrost（按字落片）。
// 如果没有歌词，buildRunNodes 会得到 0 个拨片、弹珠静止在初始位置——看起来就是「没有拨片、小球卡在空中」。
// 这里按歌曲时长 + 节拍表自动生成一组氛围短句（每句 1–5 字，刻意落在支持域内），
// 并用真实验证器 + 真实排布算法挑选「字数尽量多且能完整排下」的一版，保证不会触发守卫拦截。
//
// 词风（v3.120 / P2-9）：内置 ≥3 套可区分的氛围词风格（温柔晚风 / 夜色星河 / 海风海岸），
// 每套独立词池 + 展示名/说明；`buildAutoLyrics({..., style})` 指定风格，缺省或非法 key 回落默认套。
// 选句/间隔/择优算法与词风无关，故切套只换文字、不换句数与字数。
//
// 约束（与 marbleLimits / marbleRun 同口径）：
//   · 曲长 30–180s、总字数 ≤150、单句 ≤20 字；
//   · 短句 ≤5 字不套用快段长句/短句阈值，慢段相邻字间隔仍需 ≥0.5s；
//   · 最终必须通过 validateMarbleInput 且 buildRunNodes 排出的节点数 == 字数（一字一片、不丢字）。
// 纯函数 + 确定性（同输入恒同输出），不依赖浏览器，可被 verify 脚本直接调用。
import { buildRunNodes } from './render/marbleRun.js'
import { validateMarbleInput, MARBLE_LIMITS, countLineChars } from './render/marbleLimits.js'

// 默认套（温柔晚风）词池——保持 v3.119 及之前的原文不变，旧作品与旧门禁不回归。
export const AUTO_LYRIC_POOLS = {
  5: [
    '风轻轻吹过', '月光落在窗', '夜色慢慢白', '心事悄悄开',
    '云散星光来', '花开正当时', '雨落敲醒街', '一路向光行',
    '晚风入怀来', '梦里与你逢', '山河远阔处', '人间烟火长',
    '星光不肯眠', '岁月缓缓流', '清晨微光亮', '纸短情意长',
  ],
  4: [
    '风轻轻吹', '月光微亮', '夜色温柔', '心事慢慢',
    '云散星明', '花开正好', '雨落无声', '一路向光',
    '晚风入怀', '梦里相逢', '山河远阔', '人间烟火',
    '星光不眠', '岁月缓缓', '清晨微光', '纸短情长',
  ],
  3: [
    '风轻轻', '月光微', '夜色柔', '心事慢',
    '云散开', '花正开', '雨落声', '向光行',
    '晚风来', '梦里逢', '山河远', '烟火长',
    '星不眠', '岁月缓', '晨微光', '情意长',
  ],
  2: [
    '风起', '月光', '夜色', '心事',
    '云散', '花开', '雨落', '向光',
    '晚风', '梦里', '山河', '烟火',
    '星光', '岁月', '清晨', '情长',
  ],
  1: Array.from('风月夜星云花雨光心梦山火清长'),
}

// 夜色星河：星子银河、夜雾灯火的静谧短句。
const NIGHT_POOLS = {
  5: [
    '夜色落满窗', '星子眨眼睛', '月光漫过山', '银河轻轻流',
    '晚星照归途', '萤火绕竹篱', '夜雾漫阶前', '孤星伴长夜',
    '云沉月半弯', '灯影暖微光', '蝉鸣夜空静', '风过林梢轻',
    '梦醒三更月', '檐角挂疏星', '星河入梦来', '夜深灯火明',
  ],
  4: [
    '夜色温柔', '星子微光', '月光漫山', '银河轻流',
    '晚星归途', '萤火微光', '夜雾朦胧', '孤星长夜',
    '云沉月弯', '灯影暖光', '蝉鸣夜静', '风过林梢',
    '三更月色', '檐角疏星', '星河入梦', '夜深灯明',
  ],
  3: [
    '夜色柔', '星子眨', '月光漫', '银河流',
    '晚星归', '萤火绕', '夜雾沉', '孤星照',
    '月半弯', '灯影暖', '夜虫鸣', '林梢风',
    '三更月', '檐角星', '入梦来', '夜深沉',
  ],
  2: [
    '夜色', '星子', '月光', '银河',
    '晚星', '萤火', '夜雾', '孤星',
    '月弯', '灯影', '夜静', '林梢',
    '残月', '疏星', '星河', '夜深',
  ],
  1: Array.from('夜晚星月光河影雾萤火灯蝉林梦'),
}

// 海风海岸：浪花潮汐、碧海归舟的清亮短句。
const SEA_POOLS = {
  5: [
    '海风轻轻吹', '浪花拍岸来', '潮声伴入眠', '海鸥掠浪飞',
    '碧海连天青', '帆影逐风去', '潮汐退沙洲', '浪花碎成珠',
    '海风送归舟', '碧波荡夕阳', '礁石听潮声', '椰影晚风柔',
    '海面浮金光', '渔船归晚潮', '轻舟荡碧水', '蓝海云影阔',
  ],
  4: [
    '海风轻吹', '浪花拍岸', '潮声入眠', '海鸥掠浪',
    '碧海连天', '帆影逐风', '潮汐沙洲', '浪花碎珠',
    '海风归舟', '碧波夕阳', '礁石听潮', '椰影晚风',
    '海面金光', '渔船晚潮', '轻舟碧水', '蓝海云阔',
  ],
  3: [
    '海风吹', '浪花拍', '潮声起', '海鸥飞',
    '碧海青', '帆影去', '潮汐退', '浪花碎',
    '海归舟', '碧波荡', '礁石响', '椰影摇',
    '海面光', '渔舟归', '轻舟荡', '海云阔',
  ],
  2: [
    '海风', '浪花', '潮声', '海鸥',
    '碧海', '帆影', '潮汐', '浪珠',
    '归舟', '碧波', '礁石', '椰影',
    '金光', '晚潮', '轻舟', '蓝海',
  ],
  1: Array.from('海潮风浪海鸥帆礁椰碧舟云夕'),
}

// 全部可选风格；`default` 永远是第一项并作为兜底。pools 键与句长 5/4/3/2/1 对齐。
export const AUTO_LYRIC_STYLES = [
  { key: 'default', name: '温柔晚风', desc: '月色晚风、人间烟火的温柔短句', pools: AUTO_LYRIC_POOLS },
  { key: 'night', name: '夜色星河', desc: '星子银河、夜雾灯火的静谧短句', pools: NIGHT_POOLS },
  { key: 'sea', name: '海风海岸', desc: '浪花潮汐、碧海归舟的清亮短句', pools: SEA_POOLS },
]

const STYLE_MAP = Object.fromEntries(AUTO_LYRIC_STYLES.map((s) => [s.key, s]))
export const DEFAULT_AUTO_STYLE = 'default'

/** 归一化风格 key：未知 / 空值回落默认套；返回可安全持久化的 key。 */
export function normalizeAutoStyle(key) {
  const k = String(key ?? '')
  return STYLE_MAP[k] ? k : DEFAULT_AUTO_STYLE
}

function poolsOf(style) {
  return STYLE_MAP[normalizeAutoStyle(style)].pools
}

// 每句间隔候选（ms）：从密到疏；按生成后的总字数从多到少尝试，找到第一个能完整排下的版本。
const AUTO_LINE_INTERVALS = [2600, 3000, 3400, 3800, 4300, 4800, 5400, 6000, 6800, 7600, 8600, 9800]
const AUTO_LINE_SIZES = [5, 4, 3, 2, 1]

function mergedBeatsOf(rhythm) {
  // 与 planRunTiming 相同的快拍合并口径，避免自动句落在被合并掉的密集击键上
  const raw = Array.isArray(rhythm?.beats) ? rhythm.beats : []
  const out = []
  for (let i = 0; i < raw.length; i++) {
    const b = Number(raw[i])
    if (!Number.isFinite(b) || b < 0) continue
    const isFast = !!rhythm?.fast?.[i]
    const prevT = out.length ? out[out.length - 1] : -1e9
    if (isFast && b - prevT < 380) continue
    out.push(b)
  }
  out.sort((a, b) => a - b)
  return out
}

function buildCandidateLines({ durationMs, beats, perLine, intervalMs, pools }) {
  const pool = pools[perLine] || pools[1]
  const lines = []
  let chars = 0
  let pi = 0
  let bi = 0
  let t = beats.length ? 0 : Math.min(600, Math.max(0, Math.round(durationMs * 0.05)))
  const maxLines = Math.ceil(MARBLE_LIMITS.maxChars / perLine)
  while (lines.length < maxLines && chars + perLine <= MARBLE_LIMITS.maxChars) {
    let start
    if (beats.length) {
      while (bi < beats.length && beats[bi] < t) bi++
      if (bi >= beats.length) break
      start = Math.round(beats[bi])
      if (start >= durationMs - 600) break
    } else {
      if (t >= durationMs - 600) break
      start = Math.round(t)
    }
    if (lines.length && start <= lines[lines.length - 1].startMs) {
      t = lines[lines.length - 1].startMs + 150
      continue
    }
    lines.push({ startMs: start, text: pool[pi % pool.length] })
    pi++
    chars += perLine
    t = start + Math.max(intervalMs, perLine * 320)
  }
  return lines
}

/**
 * 为无歌词歌曲生成可完整排布的自动歌词。
 * @param {{durationMs?:number, rhythm?:{beats?:number[],fast?:number[],beatPeriod?:number}|null, ballRadius?:number, gravity?:number, maxChars?:number, style?:string}} opts
 * @returns {{lines:Array<{startMs:number,text:string}>, ok:boolean, chars:number, attempts:number, style:string}}
 */
export function buildAutoLyrics({ durationMs, rhythm = null, ballRadius = 49.6, gravity = 680, maxChars = MARBLE_LIMITS.maxChars, style } = {}) {
  const styleKey = normalizeAutoStyle(style)
  const pools = poolsOf(styleKey)
  const dur = Number(durationMs) || 0
  const limit = Math.max(1, Math.min(MARBLE_LIMITS.maxChars, Number(maxChars) || MARBLE_LIMITS.maxChars))
  const beats = mergedBeatsOf(rhythm)
  const candidates = []
  for (const perLine of AUTO_LINE_SIZES) {
    if (perLine > limit) continue
    for (const intervalMs of AUTO_LINE_INTERVALS) {
      let lines = buildCandidateLines({ durationMs: dur, beats, perLine, intervalMs, pools })
      if (!lines.length) continue
      // 总字数上限（maxChars 可小于 150）
      let chars = 0
      const trimmed = []
      for (const l of lines) {
        const n = countLineChars(l.text)
        if (chars + n > limit) break
        trimmed.push(l)
        chars += n
      }
      lines = trimmed
      if (!lines.length) continue
      const v = validateMarbleInput({ durationMs: dur, lines, rhythm })
      if (!v.ok) continue
      candidates.push({ lines, chars, perLine, intervalMs })
      break // 同一 perLine 下只需保留最短间隔（字数最多）的合法候选
    }
  }
  // 字数多的优先；同字数时句长更长（句数更少、更像正常歌词）优先
  candidates.sort((a, b) => b.chars - a.chars || b.perLine - a.perLine || a.intervalMs - b.intervalMs)
  let attempts = 0
  let best = null
  for (const cand of candidates) {
    attempts++
    const chars = cand.lines.reduce((a, l) => a + countLineChars(l.text), 0)
    const nodes = buildRunNodes(cand.lines, dur, rhythm, { ballRadius, gravity })
    if (nodes.length === chars && chars > 0) {
      return { lines: cand.lines, ok: true, chars, attempts, style: styleKey }
    }
    if (!best || chars > best.chars) best = { ...cand, chars }
  }
  // 兜底：即便所有合法候选都没能完整排下，也返回字数最多的一版（交由编辑器守卫显式提示，不静默丢字）
  if (best) {
    return { lines: best.lines, ok: false, chars: best.chars, attempts, style: styleKey }
  }
  // 极端兜底（例如曲长超出 30–180s）：仍生成稀疏单字句，页面会由输入校验横幅明确说明超范围原因
  const fallbackLines = buildCandidateLines({
    durationMs: dur || 30000,
    beats,
    perLine: 1,
    intervalMs: Math.max(2400, Math.round((dur || 30000) / Math.max(1, Math.min(limit, 40)))),
    pools,
  })
  const chars = fallbackLines.reduce((a, l) => a + countLineChars(l.text), 0)
  return { lines: fallbackLines, ok: false, chars, attempts, style: styleKey }
}
/**
 * v3.19 纯音乐氛围模式：不生成也不渲染任何歌词文字，只沿用同一套节拍排片算法
 * 生成「不可见占位拨片」（零宽字符，不显示旁字、不触发守卫/歌词 UI），
 * 让霜玻风铃在关闭歌词渲染时依然有玻璃球 + 钢琴拨片的弹跳画面。
 */
export function buildAmbientLines(opts = {}) {
  const auto = buildAutoLyrics(opts)
  const lines = (auto.lines || []).map((l) => ({
    startMs: Number(l.startMs) || 0,
    text: '\u200b'.repeat(Array.from(String(l.text || '')).length || 1),
  }))
  const chars = lines.reduce((a, l) => a + Array.from(l.text).length, 0)
  return { lines, ok: !!auto.ok && lines.length > 0, chars, attempts: auto.attempts || 0, style: auto.style || DEFAULT_AUTO_STYLE }
}
