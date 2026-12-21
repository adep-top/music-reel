// 人声对齐 / 歌词来源 单元测试（不联网、不用浏览器）：
//   bun run verify:align
// 覆盖：① LRC / SRT / VTT / 纯文本解析（含 offset、多时间戳、卡拉OK 标签）
//      ② lrclib 检索（注入 fetch 假数据：排序、去重、无同步歌词降级）
//      ③ 人声包络 + 起音检测（合成谐波音，验证时刻误差 ≤ 25ms；中置声道压制旁置伴奏）
//      ④ 逐字吸附（±80ms 吸到起音、同句顺序不倒、找不到就保持原时间）
//      ⑤ 全局相位估计（整体偏移后估回来）
//      ⑥ 关卡数据：相位偏移 / 逐句微调 / 吸附统计 / 分段覆盖 auto:false
import { parseLrc, parseSrt, parseVtt, parseLyricsAny, searchLrclib, linesFromResult } from '../../web/src/lyricsSources.js'
import { analyzeVocal, snapUnits, estimateGlobalOffset, shiftLines, peakEnvelope } from '../../web/src/render/audioAlign.js'
import { buildDropData, shiftRhythm, summarizeSections } from '../../web/src/render/mdPlan.js'

let pass = 0
const fails = []
const ok = (cond, msg, extra = '') => {
  if (cond) { pass++; console.log(`✓ ${msg}${extra ? `  ${extra}` : ''}`) }
  else { fails.push(msg); console.log(`✗ ${msg}${extra ? `  ${extra}` : ''}`) }
}
const near = (a, b, tol) => Math.abs(a - b) <= tol

// ---------------- ① 歌词解析 ----------------
{
  const lrc = `[ar:周杰伦]
[ti:晴天]
[offset:+500]
[00:12.30][01:20.00]故事的小黄花
[00:16.00]<00:16.00>从<00:16.40>出<00:16.80>生<00:17.20>那<00:17.60>年<00:18.00>就<00:18.40>飘<00:18.80>着
[00:20.50]{"r":1}Re So So Si Do Si La`
  const r = parseLrc(lrc)
  ok(r.meta.ar === '周杰伦' && r.meta.ti === '晴天', 'LRC 元信息解析', `${r.meta.ar}/${r.meta.ti}`)
  ok(r.lines.length >= 4, 'LRC 多时间戳逐行拆开', `lines=${r.lines.length}`)
  // offset +500 → 时间戳减 500ms：12.30 → 11.80
  const first = r.lines.find((l) => l.text === '故事的小黄花')
  ok(near(first.startMs, 11800, 1), '[offset:+500] 按 LRC 约定提前 500ms', `${first.startMs}ms`)
  ok(r.lines.some((l) => l.text.startsWith('从出生那年就飘着')), '卡拉OK 标签被清掉', r.lines.map((l) => l.text).find((t) => t.startsWith('从')) || '')
  ok(r.lines.every((l, i, a) => i === 0 || l.startMs >= a[i - 1].startMs), 'LRC 行按时间排序')
}
{
  const srt = `1
00:00:01,000 --> 00:00:03,500
第一句歌词

2
00:00:04,250 --> 00:00:06,000
第二句
<i>带标签</i>`
  const r = parseSrt(srt)
  ok(r.cues.length === 2 && r.lines[1].startMs === 4250, 'SRT 解析（含毫秒与标签）', `${r.lines.map((l) => l.startMs).join(',')}`)
  ok(r.lines[1].text === '第二句 带标签', 'SRT 内联标签清掉', r.lines[1].text)
}
{
  const vtt = `WEBVTT

00:01.000 --> 00:02.500
hello world

00:03.000 --> 00:04.000
第二行`
  const r = parseVtt(vtt)
  ok(r.lines.length === 2 && r.lines[0].startMs === 1000 && r.lines[1].text === '第二行', 'VTT 解析（省略小时）', `${r.lines.length}`)
}
{
  const r = parseLyricsAny('第一句\n\n第二句\n第三句')
  ok(r.format === 'text' && r.lines.length === 3, '纯文本按行铺开', `format=${r.format}`)
  ok(r.lines[1].startMs > r.lines[0].startMs, '纯文本给递增时间（便于后续校准）')
  ok(parseLyricsAny('[00:01.00]x').format === 'lrc', '自动识别 LRC')
  ok(parseLyricsAny('1\n00:00:01,000 --> 00:00:02,000\ny').format === 'srt', '自动识别 SRT')
}

// ---------------- ② lrclib 检索 ----------------
{
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    const u = new URL(url)
    const q = u.searchParams.get('q') || ''
    const rows = q.includes('晴天')
      ? [
        { id: 2, trackName: '晴天', artistName: '周杰伦', albumName: '叶惠美', duration: 269, plainLyrics: '故事的小黄花\n从出生那年就飘着', syncedLyrics: '' },
        { id: 1, trackName: '晴天', artistName: '周杰伦', albumName: '叶惠美', duration: 269, syncedLyrics: '[00:12.30]故事的小黄花\n[00:16.00]从出生那年就飘着' },
      ]
      : []
    return { ok: true, json: async () => rows }
  }
  const list = await searchLrclib({ title: '晴天 (Live)', artist: '周杰伦', durationMs: 269000, fetchImpl })
  ok(list.length === 2, 'lrclib 检索返回结果', `n=${list.length}`)
  ok(list[0].synced && list[0].id === 1, '有逐行时间轴的排在前面', `id=${list[0]?.id}`)
  ok(calls[0].includes('track_name=') || calls[0].includes('q='), '优先按歌名+歌手查', calls[0].slice(0, 80))
  const viaPlain = linesFromResult(list[1])
  ok(viaPlain.format === 'text' && viaPlain.lines.length === 2, '无同步歌词时降级为纯文本行', viaPlain.format)
  const viaSync = linesFromResult(list[0])
  ok(viaSync.format === 'lrc' && viaSync.lines[0].startMs === 12300, '同步歌词按 LRC 解析', `${viaSync.lines[0]?.startMs}`)
  const empty = await searchLrclib({ title: '', fetchImpl })
  ok(Array.isArray(empty) && empty.length === 0, '空歌名不发请求')
}

// ---------------- 合成音频：中置人声 + 旁置伴奏 ----------------
const SR = 44100
const DUR = 4
function makeBuffer({ onsets, sideNoise = 0, body = 0.05, sr = SR, dur = DUR }) {
  const n = Math.round(sr * dur)
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  let seed = 12345
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed / 0x7fffffff) * 2 - 1 }
  for (let i = 0; i < n; i++) {
    const t = i / sr
    let v = 0
    for (const o of onsets) {
      if (t < o) continue
      const age = t - o
      const env = Math.exp(-age * 18) * Math.min(1, age * 200)
      // 元音：1.5 kHz 主谐波 + 3 kHz 次谐波（落在 1–4 kHz 带内）
      v += body * env * (Math.sin(2 * Math.PI * 1500 * t) * 0.7 + Math.sin(2 * Math.PI * 3000 * t) * 0.3)
    }
    const s = sideNoise ? sideNoise * rnd() : 0
    L[i] = v + s
    R[i] = v - s
  }
  const buf = {
    sampleRate: sr, length: n, numberOfChannels: 2, duration: dur,
    getChannelData: (c) => (c === 0 ? L : R),
  }
  return buf
}
const TRUE_ONSETS = [0.5, 1.2, 1.9, 2.6, 3.3]
{
  const buf = makeBuffer({ onsets: TRUE_ONSETS })
  const an = analyzeVocal(buf)
  ok(an.onsets.length >= TRUE_ONSETS.length, '起音检测数量足够', `found=${an.onsets.length}`)
  const errs = TRUE_ONSETS.map((t) => {
    const best = an.onsets.reduce((m, o) => (Math.abs(o.t - t) < Math.abs(m - t) ? o.t : m), Number.POSITIVE_INFINITY)
    return Math.abs(best - t) * 1000
  })
  ok(Math.max(...errs) <= 25, '起音时刻误差 ≤ 25ms', `max=${Math.max(...errs).toFixed(1)}ms`)
  const peaks = peakEnvelope(buf, 120)
  ok(peaks.cols === 120 && peaks.max.some((v) => v > 0.01), '波形峰值缩略可用')
}

// 中置声道压制：同一个中置人声 + 大量硬旁置伴奏噪声，起音仍能被找到
{
  const buf = makeBuffer({ onsets: TRUE_ONSETS, sideNoise: 0.5, body: 0.28 })
  const an = analyzeVocal(buf)
  const hit = TRUE_ONSETS.filter((t) => an.onsets.some((o) => Math.abs(o.t - t) <= 0.03)).length
  ok(hit >= TRUE_ONSETS.length - 1, '旁置伴奏被压制后仍能抓到人声起音', `${hit}/${TRUE_ONSETS.length}`)
}

// ---------------- ④ 逐字吸附 ----------------
{
  const onsets = TRUE_ONSETS.map((t, i) => ({ t, v: 0.6 + i * 0.05 }))
  // 字的时间故意偏 -60ms / +70ms，应该在 ±80ms 内被吸回起音
  const lines = [{
    t0: 0.44, t1: 1.3, text: '一二',
    units: [
      { c: '一', t: 0.44, t1: 0.7, s: 0.4 },
      { c: '二', t: 1.27, t1: 1.5, s: 1.2 },
    ],
  }]
  const r = snapUnits(lines, onsets, { maxShiftMs: 80 })
  ok(near(r.lines[0].units[0].t, 0.5, 0.008), '第一个字吸到最近的起音', `${r.lines[0].units[0].t}`)
  ok(near(r.lines[0].units[1].t, 1.2, 0.008), '第二个字吸到最近的起音', `${r.lines[0].units[1].t}`)
  ok(r.stats.snapped === 2 && r.stats.maxShiftMs <= 80, '吸附统计正确（≤80ms）', JSON.stringify(r.stats))
  // 超出窗口：不吸附，保持原时间
  const far = snapUnits([{ t0: 2.95, t1: 3.2, text: '三', units: [{ c: '三', t: 2.95, t1: 3.1, s: 2.9 }] }], [{ t: 3.3, v: 1 }], { maxShiftMs: 80 })
  ok(far.stats.snapped === 0 && near(far.lines[0].units[0].t, 2.95, 0.001), '超出 ±80ms 不吸附（保持原时间）')
  // 顺序守卫：两个字抢同一个起音时后一个字顺延
  const dup = snapUnits([{ t0: 0.5, t1: 0.7, text: '四四', units: [
    { c: '四', t: 0.5, t1: 0.6, s: 0.45 }, { c: '四', t: 0.505, t1: 0.6, s: 0.46 },
  ] }], [{ t: 0.5, v: 1 }], { maxShiftMs: 80 })
  ok(dup.lines[0].units[1].t > dup.lines[0].units[0].t, '同句字序不倒（后一个字顺延）', dup.lines[0].units.map((u) => u.t).join(','))
}

// ---------------- ⑤ 全局相位 ----------------
{
  const onsets = TRUE_ONSETS.map((t) => ({ t, v: 1 }))
  // 真值 0.5/1.2/1.9 先整体后移 120ms，估计器应该把它挪回 -120ms
  const shifted = shiftLines([{ t0: 0.5, t1: 1.2, units: [{ c: 'a', t: 0.5 }, { c: 'b', t: 1.2 }, { c: 'c', t: 1.9 }] }], 120)
  const est = estimateGlobalOffset(shifted, onsets, { maxMs: 300 })
  ok(near(est.offsetMs, -120, 8), '整体偏移 +120ms 能被估回 -120ms', `${est.offsetMs}ms`)
  const zero = estimateGlobalOffset([{ t0: 0.5, t1: 1.2, units: [{ c: 'a', t: 0.5 }, { c: 'b', t: 1.2 }, { c: 'c', t: 1.9 }] }], onsets)
  ok(zero.offsetMs === 0, '已经对齐时不乱挪', `${zero.offsetMs}ms`)
}

// ---------------- ⑥ 关卡数据 ----------------
{
  const rhythm = { beats: [0, 600, 1200, 1800, 2400, 3000], fast: [false, false, false, false, false, false] }
  const lines = [
    { startMs: 500, text: '雨滴敲醒沉睡的街' },
    { startMs: 2100, text: '月光落在旧窗台' },
  ]
  const base = buildDropData({ title: '霜玻风铃', durationMs: 4000, lines, rhythm, seed: 1 })
  ok(base.plan.sections.length >= 1, '基础关卡建成', `sections=${base.plan.sections.length}`)
  ok(base.alignStats === null, '没给起音表时不吸附')
  const shifted = buildDropData({ title: '霜玻风铃', durationMs: 4000, lines, rhythm, seed: 1, offsetMs: 120 })
  ok(shifted.offsetMs === 120, '相位偏移写回诊断', `${shifted.offsetMs}ms`)
  const t0base = base.lyrics.lines[0].units[0].t
  const t0shift = shifted.lyrics.lines[0].units[0].t
  ok(near((t0shift - t0base) * 1000, 120, 1), '相位偏移把逐字时间整体后移', `${Math.round((t0shift - t0base) * 1000)}ms`)
  ok(near(shifted.beats.beats[0] - base.beats.beats[0], 0.12, 0.001), '节拍表跟着一起挪', `${shifted.beats.beats[0]}s`)

  const lineShifts = [0, -250]
  const per = buildDropData({ title: 'x', durationMs: 4000, lines, rhythm, seed: 1, lineShifts })
  ok(near((per.lyrics.lines[1].t0 - base.lyrics.lines[1].t0) * 1000, -250, 2), '逐句微调只影响该句', `${Math.round((per.lyrics.lines[1].t0 - base.lyrics.lines[1].t0) * 1000)}ms`)

  const onsets = [0.5, 0.62, 0.74, 1.2, 1.32, 1.44, 1.56, 1.68, 2.1, 2.22, 2.34, 2.46].map((t) => ({ t, v: 1 }))
  const aligned = buildDropData({ title: 'x', durationMs: 4000, lines, rhythm, seed: 1, align: { onsets } })
  ok(aligned.alignStats && aligned.alignStats.snapped > 0, '给了起音表就吸附逐字时间', JSON.stringify(aligned.alignStats))

  const edits = [{ wall: '#123456', prop: 'star', density: 'beat' }]
  const edited = buildDropData({ title: 'x', durationMs: 4000, lines, rhythm, seed: 1, sectionEdits: edits })
  ok(edited.plan.sections[0].wall === '#123456' && edited.plan.sections[0].prop === 'star', '分段覆盖生效（墙色/道具）', `${edited.plan.sections[0].wall}/${edited.plan.sections[0].prop}`)
  ok(edited.plan.sections[0].density === 'beat' && edited.plan.sections[0].auto === false, '手动改过的段标 auto:false')
  const sum = summarizeSections(edited.plan)
  ok(sum[0].auto === false && sum[0].density === 'beat', 'summarizeSections 带出手动标记与节奏', JSON.stringify(sum[0]))
  const back = buildDropData({ title: 'x', durationMs: 4000, lines, rhythm, seed: 1, sectionEdits: [null] })
  ok(back.plan.sections[0].auto !== false, '清空覆盖后回到自动')

  // 负相位不能把时间压成负数
  const neg = buildDropData({ title: 'x', durationMs: 4000, lines, rhythm, seed: 1, offsetMs: -300 })
  ok(neg.lyrics.lines[0].t0 >= 0 && neg.lyrics.lines[0].units.every((u) => u.t >= 0), '负相位不产生负时间')
  const sr = shiftRhythm({ beats: [100, 700, 1300], fast: [true, false, true] }, -300)
  ok(sr.beats.length === 2 && sr.beats[0] === 400 && sr.fast[1] === true && sr.fast[0] === false,
    '节拍平移后早于 0 的点被丢掉、fast 标记跟着走', `${JSON.stringify(sr.beats)} / ${JSON.stringify(sr.fast)}`)
}

console.log(`\n${fails.length ? `✗ 失败 ${fails.length} 项：${fails.join(' / ')}` : `✓ 全部通过（${pass} 项）`}`)
process.exit(fails.length ? 1 : 0)
