// 人声对齐 / 歌词来源 单元测试（不联网、不用浏览器）：
//   bun run verify:align
// 覆盖：① LRC / SRT / VTT / 纯文本解析（含 offset、多时间戳、卡拉OK 标签）
//      ② lrclib 检索（注入 fetch 假数据：排序、去重、无同步歌词降级）
//      ③ 人声包络 + 起音检测（合成谐波音，验证时刻误差 ≤ 25ms；中置声道压制旁置伴奏）
//      ④ 逐字吸附（±80ms 吸到起音、同句顺序不倒、找不到就保持原时间）
//      ⑤ 全局相位估计（整体偏移后估回来）
//      ⑥ 关卡数据：相位偏移 / 逐句微调 / 吸附统计 / 分段覆盖 auto:false
//      ⑦ 分段覆盖按「时间锚点」寻址（段落重切不串段、失效可识别、旧配置下标兼容）
//      ⑧ 起音表缓存载荷（版本校验 / int8 波形缩略往返 / 非法输入拒绝）+ 低置信度标记
//      ⑨ 成片自检报告（markdown/json 同源、告警判定、无 NaN、文件名清洗）
import { parseLrc, parseSrt, parseVtt, parseLyricsAny, searchLrclib, linesFromResult } from '../../web/src/lyricsSources.js'
import {
  analyzeVocal, snapUnits, estimateGlobalOffset, shiftLines, peakEnvelope,
  onsetsPayload, onsetsFromPayload, ONSET_VERSION, LOW_CONF,
} from '../../web/src/render/audioAlign.js'
import { buildDropData, shiftRhythm, summarizeSections, lostSectionEdits } from '../../web/src/render/mdPlan.js'
import { buildExportReport, reportFileName, REPORT_SCHEMA, LOOP_DIFF_WARN } from '../../web/src/render/exportReport.js'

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

// ---------------- ⑦ 分段覆盖按时间锚点 ----------------
{
  const beats = []
  for (let t = 0; t <= 12000; t += 600) beats.push(t)
  const rhythm = { beats, fast: beats.map(() => false) }
  // 攒够 4 句必切段（参考项目规则），第 5 句单独成第二段
  const lines = [
    { startMs: 500, text: '第一段第一句' },
    { startMs: 2500, text: '第一段第二句' },
    { startMs: 4500, text: '第一段第三句' },
    { startMs: 6500, text: '第一段第四句' },
    { startMs: 9000, text: '第二段第一句' },
  ]
  const mk = (extra) => buildDropData({ title: 'x', durationMs: 12000, lines, rhythm, seed: 1, ...extra })
  const base = mk({})
  ok(base.plan.sections.length >= 2, '两段式关卡建成', `sections=${base.plan.sections.length}`)
  const s1 = base.plan.sections[1].t
  // 只有一条覆盖（数组下标 0），锚点却指向第二段：必须落在第二段上，证明不再按下标串段
  const anchored = mk({ sectionEdits: [{ startSec: s1 + 0.3, wall: '#abcdef' }] })
  ok(anchored.plan.sections[1].wall === '#abcdef' && anchored.plan.sections[0].wall !== '#abcdef',
    '锚点覆盖落在对应时间段上（不按下标串段）', `sec1=${anchored.plan.sections[1].wall} sec0=${anchored.plan.sections[0].wall}`)
  ok(anchored.plan.sections[1].auto === false && anchored.plan.sections[0].auto !== false, '只有被覆盖的段标 auto:false')
  // 拖第二段首句 +1s，段起点跟着漂，覆盖仍跟着这一段走
  const moved = mk({ lineShifts: [0, 0, 0, 0, 1000], sectionEdits: [{ startSec: s1 + 0.3, wall: '#abcdef' }] })
  ok(moved.plan.sections[1].wall === '#abcdef', '段落起点漂移后覆盖仍跟随该段', `newStart=${moved.plan.sections[1].t}`)
  // 段落被合并（歌词变少）→ 锚点失效，不套到别的段上
  const mergedLines = lines.slice(0, 4)
  const merged = buildDropData({ title: 'x', durationMs: 12000, lines: mergedLines, rhythm, seed: 1, sectionEdits: [{ startSec: s1 + 0.3, wall: '#abcdef' }] })
  ok(merged.plan.sections.length === 1 && merged.plan.sections[0].wall !== '#abcdef' && merged.plan.sections[0].auto !== false,
    '段落被合并后锚点失效、不套到别的段', `sections=${merged.plan.sections.length} wall=${merged.plan.sections[0].wall}`)
  ok(lostSectionEdits(merged.plan.sections, [{ startSec: s1 + 0.3 }]).length === 1, '失效锚点可被识别（UI 提示用）')
  // 旧配置（v3.23 无 startSec）仍按下标对齐
  const legacy = mk({ sectionEdits: [{ wall: '#112233' }] })
  ok(legacy.plan.sections[0].wall === '#112233', '旧配置无锚点时仍按下标对齐（向后兼容）')
}

// ---------------- ⑧ 起音缓存载荷 + 低置信度 ----------------
{
  const onsets = [{ t: 0.5123, v: 1 }, { t: 1.2, v: 0.4 }, { t: 2.0, v: 1 }]
  const peaks = {
    cols: 4,
    min: Float32Array.from([-1, -0.5, 0, 1]),
    max: Float32Array.from([0, 0.5, 0.25, 0.75]),
    rms: Float32Array.from([0.1, 0.2, 0.3, 0.4]),
  }
  const payload = onsetsPayload(onsets, peaks)
  ok(payload && payload.version === ONSET_VERSION, '缓存载荷带算法版本号', `v${payload?.version}`)
  const back = onsetsFromPayload(payload)
  ok(back && back.onsets.length === 3 && near(back.onsets[0].t, 0.512, 0.001), '起音表往返一致', `${back?.onsets?.[0]?.t}`)
  ok(back?.peaks?.cols === 4 && near(back.peaks.min[0], -1, 0.02) && near(back.peaks.rms[3], 0.4, 0.02),
    '波形缩略 int8 量化往返误差 ≤ 0.02', `${back?.peaks?.min?.[0]} / ${back?.peaks?.rms?.[3]?.toFixed(3)}`)
  ok(onsetsFromPayload(JSON.stringify({ ...payload, version: ONSET_VERSION + 1 })) === null, '版本不匹配 → 判无效（回退现场分析）')
  ok(onsetsFromPayload('{bad json') === null, '坏 JSON → null')
  ok(onsetsPayload([], null) === null, '空起音表不入库')
  ok(onsetsFromPayload({ version: ONSET_VERSION, onsets: [{ t: 2, v: 1 }, { t: 1, v: 1 }] }) === null, '非递增起音表被拒')
  ok(onsetsFromPayload({ version: ONSET_VERSION, onsets: [{ t: 3000, v: 1 }] }) === null, '超出时长上限被拒')

  // 低置信度：弱起音（v 很小）吸上了但要被标出来，不静默算「对齐好了」
  const weak = snapUnits(
    [{ units: [{ c: '弱', t: 1.2 }] }],
    [{ t: 1.24, v: 0.05 }, { t: 1.4, v: 1 }],
    { maxShiftMs: 80 },
  )
  ok(weak.stats.snapped === 1 && weak.stats.lowConfidence === 1 && weak.lines[0].units[0].conf < LOW_CONF,
    '弱起音吸附被标低置信（不静默）', `conf=${weak.lines[0].units[0].conf} low=${weak.stats.lowConfidence}`)
  const strong = snapUnits(
    [{ units: [{ c: '强', t: 1.2 }] }],
    [{ t: 1.21, v: 1 }],
    { maxShiftMs: 80 },
  )
  ok(strong.stats.lowConfidence === 0 && strong.lines[0].units[0].conf >= LOW_CONF,
    '强起音吸附算高置信', `conf=${strong.lines[0].units[0].conf}`)
}

// ---------------- ⑨ 成片自检报告 ----------------
{
  const baseIn = {
    at: Date.parse('2026-12-22T13:04:11Z'),
    video: { id: 12, title: '月光落在旧窗台' },
    song: { id: 3, title: '霜玻风铃', artist: 'demo', durationMs: 33500 },
    exportInfo: { mime: 'video/mp4', ext: 'mp4', width: 1080, height: 1920, fps: 30, frames: 1005, durationMs: 33500, bytes: 25500000, encodeMs: 8600, pipeline: 'webcodecs' },
    alignment: {
      offsetMs: -16, snap: true, snapped: 35, total: 36, meanShiftMs: 19, maxShiftMs: 31, lowConfidence: 6,
      lowUnits: [{ t: 0.8, conf: 0.21, c: '月' }, { t: 2.4, conf: 0.3, c: '窗' }],
    },
    onsets: { count: 56, source: 'cache', analyzeMs: 0, peaks: 1400 },
    lyrics: { lines: 5, source: 'song' },
    sections: [
      { index: 0, startSec: 0, name: '起', wall: '#123456', prop: 'cloud', density: 'auto', auto: false },
      { index: 1, startSec: 12.38, name: '承', wall: '#654321', prop: 'star', density: 'beat', auto: true },
    ],
    sectionEdits: { manual: 1, lost: 0 },
    precheck: { ran: true, frames: 7, blank: 0, loopDiff: 3 },
    loop: true, safe: true, ambient: false,
  }
  const r = buildExportReport(baseIn)
  ok(r.verdict === 'ok' && r.issues.every((i) => i.level === 'info'), '干净输入 → 自检通过、无告警', `issues=${r.issues.map((i) => `${i.level}:${i.key}`).join(',')}`)
  ok(r.json.schema === REPORT_SCHEMA && r.json.export.frames === 1005 && r.json.alignment.offsetMs === -16,
    'JSON 结构合法（schema / 帧数 / 相位）', r.json.schema)
  ok(/35\/36 字/.test(r.markdown) && /-16ms/.test(r.markdown) && /1005 帧/.test(r.markdown),
    'markdown 写入关键数字（吸附/相位/帧数）')
  ok(r.markdown.includes('月') && r.markdown.includes('conf 0.21'), '低置信字列进报告（可复核）')
  ok(!/NaN|undefined|Infinity/.test(r.markdown) && !/NaN/.test(JSON.stringify(r.json)), '报告里没有 NaN / undefined')

  const blank = buildExportReport({ ...baseIn, precheck: { ran: true, frames: 7, blank: 2, loopDiff: 3 } })
  ok(blank.verdict === 'warn' && blank.issues.some((i) => i.key === 'blank-frames'), '有空白帧 → 告警', `issues=${blank.issues.map((i) => i.key).join(',')}`)

  const low = buildExportReport({ ...baseIn, alignment: { ...baseIn.alignment, lowConfidence: 18 } })
  ok(low.verdict === 'warn' && low.issues.some((i) => i.key === 'low-confidence'), '低置信占比 50% → 告警')

  const clamp = buildExportReport({ ...baseIn, alignment: { ...baseIn.alignment, offsetMs: 300 } })
  ok(clamp.verdict === 'warn' && clamp.issues.some((i) => i.key === 'offset-clamped'), '相位顶到 ±300ms 上限 → 告警')

  const rec = buildExportReport({
    ...baseIn,
    exportInfo: { ...baseIn.exportInfo, pipeline: 'recorder', frames: 0 },
    precheck: { ran: true, frames: 7, blank: 0, loopDiff: 40 },
    alignment: { ...baseIn.alignment, snapped: 34 },
  })
  ok(rec.verdict === 'ok' && rec.issues.some((i) => i.key === 'recorder-pipeline') && rec.issues.some((i) => i.key === 'loop-jump'),
    '回退通道 / 首尾跳只记 info，不误判成告警', `verdict=${rec.verdict}`)
  ok(rec.issues.some((i) => i.key === 'unsnapped') && rec.json.precheck.loopDiff === 40, '未吸附字与首尾差如实记录')

  const skipped = buildExportReport({ ...baseIn, precheck: { ran: false, frames: 0, blank: 0, loopDiff: null } })
  ok(skipped.verdict === 'ok' && skipped.issues.some((i) => i.key === 'precheck-skipped'), '跳过预检如实写「未验证」，不冒充通过')

  const lost = buildExportReport({ ...baseIn, sectionEdits: { manual: 2, lost: 1 } })
  ok(lost.verdict === 'warn' && lost.issues.some((i) => i.key === 'lost-section-edits'), '分段手调失效 → 告警')

  const empty = buildExportReport()
  ok(empty.json.video.id === null && empty.json.export.frames === 0 && !/NaN/.test(empty.markdown),
    '空输入也能出报告（不抛错、不写 NaN）')
  ok(empty.json.export.fps === 30 && LOOP_DIFF_WARN === 24, '缺省 fps / 循环阈值口径稳定')

  const fn = reportFileName({ title: '月光/窗台 01' }, 'md', Date.parse('2026-12-22T13:04:11Z'))
  ok(/^月光-窗台-01-\d{8}-\d{6}-report\.md$/.test(fn), '报告文件名清洗（去空格与路径符、带时间戳）', fn)
  ok(reportFileName({ title: '' }, 'json').endsWith('.json') && reportFileName({ title: '' }, 'json').startsWith('reel-'), '空标题回退 reel-*.json')
}

console.log(`\n${fails.length ? `✗ 失败 ${fails.length} 项：${fails.join(' / ')}` : `✓ 全部通过（${pass} 项）`}`)
process.exit(fails.length ? 1 : 0)
