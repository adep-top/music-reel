// 成片自检报告（v3.26）：导出后随成片给一份可追溯的 sidecar（Markdown + JSON）。
//
// 为什么要它：对位参数（相位 / 吸附 / 低置信字 / 分段手调）和预检结果原来只在页面里看一眼，
// 导出后就没了。同一支曲子隔几天想复查「当时到底对齐了多少、有没有空白帧」，只能靠记忆。
// 这里把导出那一刻的全部判据落成纯文本，谁拿到成片都能核对，也方便批量复盘。
//
// 纯函数、不碰 DOM / 网络：输入是导出时的快照，输出 markdown 与 json 两个可下载物。
import { ONSET_VERSION } from './audioAlign.js'
import { RHYTHM_VERSION } from './marbleRun.js'
import { schemePreset } from './schemePresets.js'
import { instrumentMapLabel, normalizeInstrument } from './instrumentPlan.js'

export const REPORT_SCHEMA = 'music-reel/drop-report@1'
export const REPORT_VERSION = 1
/** 低置信字占比超过这个值就提示复核（与 UI 的 LOW_CONF 单字阈值不同：这里看整体比例） */
export const LOW_CONF_SHARE_WARN = 0.25
/** 首尾帧差 ≥ 这个值算「循环位会跳」（与 UI 预检同口径） */
export const LOOP_DIFF_WARN = 24

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d)
const int = (v, d = 0) => Math.round(num(v, d))
const ms = (v) => `${num(v) >= 0 ? '+' : ''}${int(v)}ms`
const sec = (v, digits = 2) => `${num(v).toFixed(digits)}s`
const mib = (bytes) => `${(num(bytes) / 1048576).toFixed(2)}MiB`
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0)
const pad2 = (n) => String(n).padStart(2, '0')

function stamp(at) {
  const d = new Date(num(at, Date.now()))
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

function escCell(v) {
  return String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

/**
 * 判定项：每条都写清「看到什么 → 为什么要注意」，而不是只丢一个红点。
 * 只有 warn 会影响最终结论；info 是「知道就行」的上下文。
 */
function collectIssues({ exportInfo, alignment, precheck, sectionEdits, sections, loop, postCheck, anomaly, previewQuality }) {
  const out = []
  const frames = int(precheck?.frames)
  const blank = int(precheck?.blank)
  const total = int(alignment?.total)
  const snapped = int(alignment?.snapped)
  const low = int(alignment?.lowConfidence)

  if (!precheck?.ran) out.push({ level: 'info', key: 'precheck-skipped', text: '导出时跳过了抽帧预检（勾了「忽略预检」或未跑），空白帧风险未验证' })
  else if (blank > 0) out.push({ level: 'warn', key: 'blank-frames', text: `预检有 ${blank}/${frames} 帧几乎空白，成片可能有过场空墙` })

  if (total > 0 && low / total >= LOW_CONF_SHARE_WARN) {
    out.push({ level: 'warn', key: 'low-confidence', text: `低置信字 ${low}/${total}（${pct(low, total)}%）超过 ${Math.round(LOW_CONF_SHARE_WARN * 100)}%，建议 A/B 试听复核` })
  }
  if (total > 0 && snapped < total) {
    const miss = total - snapped
    out.push({
      level: miss / total > 0.1 ? 'warn' : 'info',
      key: 'unsnapped',
      text: `${miss}/${total} 字没吸到起音（±80ms 内无强起音），保持原时间轴落点`,
    })
  }
  const off = Math.abs(int(alignment?.offsetMs))
  if (off >= 300) out.push({ level: 'warn', key: 'offset-clamped', text: `全局相位 ${ms(alignment?.offsetMs)} 顶到 ±300ms 上限，可能歌词整体错位不止一处` })

  if (loop && precheck?.loopDiff !== null && precheck?.loopDiff !== undefined) {
    const d = int(precheck.loopDiff)
    if (d >= LOOP_DIFF_WARN) out.push({ level: 'info', key: 'loop-jump', text: `首尾帧差 ${d}/255 ≥ ${LOOP_DIFF_WARN}，循环播放时接缝会跳` })
  }
  if (int(sectionEdits?.lost) > 0) {
    out.push({ level: 'warn', key: 'lost-section-edits', text: `${int(sectionEdits.lost)} 段手调设置因段落重切已失效（未套用到任何段）` })
  }
  if (exportInfo?.pipeline === 'recorder') {
    out.push({ level: 'info', key: 'recorder-pipeline', text: '走的是实时录制回退通道，帧数不是精确值（浏览器不支持 WebCodecs 或混音失败）' })
  }
  if (!sections.length) out.push({ level: 'info', key: 'no-sections', text: '没有分段方案（单段到底）' })
  if (postCheck?.ran) {
    for (const issue of postCheck.issues || []) {
      out.push({ level: issue.level === 'warn' ? 'warn' : 'info', key: `post-${issue.key}`, text: issue.text })
    }
  } else {
    out.push({ level: 'info', key: 'post-check-skipped', text: '编码后媒体解码复核未执行（环境不支持或解码失败），实际帧数与音视频偏差未验证' })
  }
  const anomalyIssues = Array.isArray(anomaly?.issues) ? anomaly.issues : []
  const anomalyIgnored = Array.isArray(anomaly?.ignored) ? anomaly.ignored : []
  if (previewQuality && previewQuality.fps !== null && previewQuality.fps !== undefined && Number(previewQuality.fps) > 0 && Number(previewQuality.fps) < 45) {
    out.push({ level: 'info', key: 'preview-fps-low', text: `预览实测 ${Math.round(Number(previewQuality.fps))} fps（预览画质档 ${String(previewQuality.tier || 'full')}，导出画质不受预览档影响）` })
  }
  if (anomaly?.ran) {
    for (const issue of anomalyIssues) {
      out.push({ level: issue.level === 'warn' ? 'warn' : 'info', key: `anomaly-${issue.key}`, text: String(issue.text || issue.label || issue.key || '') })
    }
    if (anomalyIgnored.length) {
      out.push({
        level: 'info',
        key: 'anomaly-ignored',
        text: `已忽略 ${anomalyIgnored.length} 项视觉异常提示（${anomalyIgnored.map((item) => item.label || item.key).join('、')}），忽略记录随报告保留`,
      })
    }
  } else {
    out.push({ level: 'info', key: 'anomaly-skipped', text: '视觉异常检测未执行（关卡不可读或环境不支持），悬空停滞 / 遮挡 / 丢球风险未验证' })
  }
  return out
}

function compositionLine({ scheme, style, split, balls, ensembleEnabled, soundEnabled }) {
  const parts = [schemePreset(scheme).name]
  parts.push(style === 'auto' ? '自动画风' : `画风 ${style}`)
  parts.push(split === 'bands' ? '按声部分球' : split === 'auto' ? '自动分球' : '按数量分球')
  parts.push(`${int(balls, 1)} 颗球`)
  if (ensembleEnabled) parts.push('动态合奏')
  if (soundEnabled) parts.push('碰撞音色')
  return parts.join(' · ')
}

/**
 * 生成成片自检报告。
 * @param {object} input 导出那一刻的快照（字段见下方解构；全部可缺省，缺省按 0/空处理）
 * @returns {{verdict:'ok'|'warn', issues:Array, markdown:string, json:object}}
 */
export function buildExportReport(input = {}) {
  const {
    at = Date.now(),
    video = {},
    song = {},
    exportInfo = {},
    alignment = {},
    onsets = {},
    lyrics = {},
    sections = [],
    sectionEdits = {},
    precheck = {},
    postCheck = {},
    anomaly = {},
    previewQuality = {},
    loop = false,
    safe = true,
    ambient = false,
    composition = {},
  } = input || {}

  const frames = int(exportInfo.frames)
  const width = int(exportInfo.width)
  const height = int(exportInfo.height)
  const fps = int(exportInfo.fps, 30) || 30
  const durationMs = int(exportInfo.durationMs)
  const bytes = int(exportInfo.bytes)
  const issues = collectIssues({ exportInfo, alignment, precheck, sectionEdits, sections, loop, postCheck, anomaly, previewQuality })
  const verdict = issues.some((i) => i.level === 'warn') ? 'warn' : 'ok'
  const compositionInstrument = composition.instrument && typeof composition.instrument === 'object'
    ? composition.instrument
    : normalizeInstrument(composition.instrument)
  const instrument = {
    enabled: compositionInstrument.enabled !== false && compositionInstrument.mode !== 'off',
    mode: String(compositionInstrument.mode || 'auto'),
    map: compositionInstrument.map && typeof compositionInstrument.map === 'object' ? { ...compositionInstrument.map } : {},
  }

  const json = {
    ...(input?.ensemble ? { ensemble: input.ensemble } : {}),
    schema: REPORT_SCHEMA,
    reportVersion: REPORT_VERSION,
    generatedAt: new Date(num(at, Date.now())).toISOString(),
    verdict,
    issues,
    video: { id: video.id ?? null, title: String(video.title || '') },
    song: {
      id: song.id ?? null,
      title: String(song.title || ''),
      artist: String(song.artist || ''),
      durationMs: int(song.durationMs),
    },
    export: {
      mime: String(exportInfo.mime || ''),
      ext: String(exportInfo.ext || ''),
      width, height, fps, frames, durationMs, bytes,
      encodeMs: int(exportInfo.encodeMs),
      pipeline: String(exportInfo.pipeline || ''),
    },
    alignment: {
      offsetMs: int(alignment.offsetMs),
      snap: !!alignment.snap,
      snapped: int(alignment.snapped),
      total: int(alignment.total),
      meanShiftMs: int(alignment.meanShiftMs),
      maxShiftMs: int(alignment.maxShiftMs),
      lowConfidence: int(alignment.lowConfidence),
      lowUnits: (alignment.lowUnits || []).slice(0, 40).map((u) => ({ t: num(u.t), conf: num(u.conf), c: String(u.c || '') })),
    },
    onsets: {
      count: int(onsets.count),
      source: String(onsets.source || 'none'),
      analyzeMs: int(onsets.analyzeMs),
      wavePeaks: int(onsets.peaks),
    },
    lyrics: { lines: int(lyrics.lines), source: String(lyrics.source || 'none') },
    sections: (sections || []).map((s) => ({
      index: int(s.index), startSec: num(s.startSec ?? s.t), name: s.name || '',
      wall: s.wall || '', prop: s.prop || '', density: s.density || 'auto', auto: s.auto !== false,
    })),
    sectionEdits: { manual: int(sectionEdits.manual), lost: int(sectionEdits.lost) },
    precheck: {
      ran: !!precheck.ran,
      frames: int(precheck.frames),
      blank: int(precheck.blank),
      loopDiff: precheck.loopDiff === null || precheck.loopDiff === undefined ? null : int(precheck.loopDiff),
      previewQuality: {
        tier: String(previewQuality.tier || 'full'),
        manual: !!previewQuality.manual,
        fps: previewQuality.fps === null || previewQuality.fps === undefined ? null : num(previewQuality.fps),
      },
    },
    postCheck: {
      ran: !!postCheck.ran,
      ms: int(postCheck.ms),
      frames: int(postCheck.stats?.frames),
      expectedFrames: int(postCheck.stats?.expectedFrames),
      durationSec: num(postCheck.stats?.durationSec),
      fpsDetected: num(postCheck.stats?.fpsDetected),
      black: int(postCheck.stats?.black),
      frozen: int(postCheck.stats?.frozen),
      truncated: !!postCheck.stats?.truncated,
      audioFrames: int(postCheck.stats?.audioFrames),
      audioDurationSec: num(postCheck.stats?.audioDurationSec),
      avGapMs: postCheck.stats?.avGapMs === null || postCheck.stats?.avGapMs === undefined ? null : int(postCheck.stats.avGapMs),
      clipPeak: num(postCheck.stats?.clipPeak),
      clippedSamples: int(postCheck.stats?.clippedSamples),
      clipSampledValid: !!postCheck.stats?.clipSampledValid,
      issues: (postCheck.issues || []).map((i) => ({ level: i.level === 'warn' ? 'warn' : 'info', key: String(i.key || ''), text: String(i.text || '') })),
    },
    anomaly: {
      ran: !!anomaly.ran,
      issues: (anomaly.issues || []).map((i) => ({
        level: i.level === 'warn' ? 'warn' : 'info', key: String(i.key || ''),
        label: String(i.label || ''), text: String(i.text || ''), count: int(i.count, 1),
        at: i.at === undefined || i.at === null ? null : num(i.at),
        samples: (i.samples || []).slice(0, 3).map((s) => ({
          t: num(s.t), ...(s.ball === undefined ? {} : { ball: int(s.ball) }),
          ...(s.span === undefined ? {} : { span: num(s.span) }),
          ...(s.stepPx === undefined ? {} : { stepPx: num(s.stepPx) }),
          ...(s.reason === undefined ? {} : { reason: String(s.reason) }),
        })),
      })),
      ignored: (anomaly.ignored || []).map((i) => ({
        key: String(i.key || ''), label: String(i.label || ''), text: String(i.text || ''),
        count: int(i.count, 1), at: i.at === undefined || i.at === null ? null : num(i.at),
      })),
      stats: {
        durationSec: num(anomaly.stats?.durationSec),
        samples: int(anomaly.stats?.samples),
        balls: int(anomaly.stats?.balls),
        hits: int(anomaly.stats?.hits),
        stallEvents: int(anomaly.stats?.stallEvents),
        overlapEvents: int(anomaly.stats?.overlapEvents),
        offscreenHits: int(anomaly.stats?.offscreenHits),
        crowdEvents: int(anomaly.stats?.crowdEvents),
        cameraJumps: int(anomaly.stats?.cameraJumps),
        trajectoryEvents: int(anomaly.stats?.trajectoryEvents),
        total: int(anomaly.stats?.total),
      },
    },
    flags: { loop: !!loop, safe: !!safe, ambient: !!ambient },
    composition: {
      scheme: String(composition.scheme || 'ensemble'),
      style: String(composition.style || 'auto'),
      introOutro: String(composition.introOutro || 'off'),
      split: String(composition.split || 'auto'),
      balls: int(composition.balls, 1),
      ensembleEnabled: !!composition.ensembleEnabled,
      soundEnabled: !!composition.soundEnabled,
      instrument,
    },
    versions: { report: REPORT_VERSION, rhythm: RHYTHM_VERSION, onsets: ONSET_VERSION },
  }

  // ── Markdown：给人看的版本，数字全带单位，结论放在最前面 ──
  const L = []
  L.push(`# 成片自检报告 · 《${json.video.title || '未命名作品'}》`, '')
  L.push(`- 结论：${verdict === 'ok' ? '✅ 可交付（对位与画面自检均无告警）' : `⚠️ 有 ${issues.filter((i) => i.level === 'warn').length} 项需要看一眼`}`)
  L.push(`- 生成时间：${stamp(at)}`)
  L.push(`- 报告格式：${REPORT_SCHEMA}（report v${REPORT_VERSION}）`)
  if (json.ensemble) {
    const e = json.ensemble
    L.push(`- 动态合奏：${e.tracks} 个声部，${e.lives} 次出场，${e.events} 撞，${e.unisons} 组齐奏，碰撞音色${e.sound ? '开启' : '关闭'}`)
  }
  L.push(`- 创作方案：${compositionLine(json.composition)}`)
  L.push(`- 乐器机关：${instrumentMapLabel(compositionInstrument)}`)
  L.push(`- 创意片头片尾：${json.composition.introOutro === 'off' ? '关闭' : json.composition.introOutro === 'on' ? '开启（音乐盒出发 / 收藏杯汇聚）' : '柔和'}`)
  L.push(`- 作品：id=${json.video.id ?? '—'} · 歌曲《${json.song.title || '—'}》${json.song.artist ? `— ${json.song.artist}` : ''}（${sec(json.song.durationMs / 1000, 1)}）`)
  L.push(`- 成片：${json.export.ext || '—'} · ${width || '—'}×${height || '—'} · ${fps}fps · ${frames || '—'} 帧 · ${sec(durationMs / 1000)} · ${mib(bytes)} · ${json.export.pipeline || '—'}${json.export.encodeMs ? ` · 编码 ${sec(json.export.encodeMs / 1000, 1)}` : ''}`)
  L.push('')
  L.push('## 对位', '')
  L.push('| 项 | 值 |', '| --- | --- |')
  L.push(`| 全局相位 | ${ms(json.alignment.offsetMs)} |`)
  L.push(`| 逐字吸附 | ${json.alignment.snap ? '开' : '关'} · ${json.alignment.snapped}/${json.alignment.total} 字 · 平均 ${json.alignment.meanShiftMs}ms · 最大 ${json.alignment.maxShiftMs}ms |`)
  L.push(`| 低置信字 | ${json.alignment.lowConfidence} 个（conf < 0.35，波形上标琥珀点） |`)
  L.push(`| 人声起音 | ${json.onsets.count} 个 · ${json.onsets.source === 'cache' ? '入库缓存' : json.onsets.source === 'computed' ? `现场分析 ${json.onsets.analyzeMs}ms` : '未分析'} · 波形缩略 ${json.onsets.wavePeaks} 列 |`)
  L.push(`| 歌词 | ${json.lyrics.lines} 句 · 来源 ${json.lyrics.source} |`)
  L.push(`| 分段 | ${json.sections.length} 段 · 手调 ${json.sectionEdits.manual} 段 · 失效 ${json.sectionEdits.lost} 段 |`)
  L.push(`| 版本 | rhythm v${json.versions.rhythm} · onsets v${json.versions.onsets} |`)
  L.push('')
  L.push('## 渲染前预检', '')
  L.push('| 项 | 值 |', '| --- | --- |')
  L.push(`| 是否跑过 | ${json.precheck.ran ? '是' : '否（已忽略）'} |`)
  L.push(`| 空白帧 | ${json.precheck.blank}/${json.precheck.frames} |`)
  L.push(`| 首尾帧差 | ${json.precheck.loopDiff === null ? '—' : `${json.precheck.loopDiff}/255${json.precheck.loopDiff < LOOP_DIFF_WARN ? ' · 衔接顺滑' : ' · 循环位会跳'}`} |`)
  L.push(`| 画面保护 | 安全区 ${json.flags.safe ? '开（上 8% / 下 20%）' : '关'} · 首尾循环 ${json.flags.loop ? '开' : '关'} · 氛围底 ${json.flags.ambient ? '开' : '关'} |`)
  L.push('')
  L.push('## 视觉异常提示', '')
  L.push('| 项 | 值 |', '| --- | --- |')
  if (json.anomaly.ran) {
    const a = json.anomaly
    L.push(`| 是否跑过 | 是（只读关卡，${a.stats.samples} 采样 · ${a.stats.balls} 球 · ${a.stats.hits} 次撞击） |`)
    L.push(`| 检测结果 | ${a.issues.length ? `${a.issues.length} 项提示（不阻断导出）` : '未发现异常'} |`)
    L.push(`| 悬空停滞 / 球体遮挡 / 镜头丢球 | ${a.stats.stallEvents} / ${a.stats.overlapEvents} / ${a.stats.offscreenHits} |`)
    L.push(`| 视觉拥挤 / 镜头突跳 / 异常弹道 | ${a.stats.crowdEvents} / ${a.stats.cameraJumps} / ${a.stats.trajectoryEvents} |`)
    L.push(`| 已忽略 | ${a.ignored.length ? a.ignored.map((i) => `${escCell(i.label || i.key)}（${escCell(i.key)}）`).join('、') : '无'} |`)
  } else {
    L.push('| 是否跑过 | 否（关卡不可读或环境不支持） |')
  }
  L.push('')
  if (json.precheck.previewQuality) {
    L.push(`| 预览画质 | ${escCell(json.precheck.previewQuality.tier)}${json.precheck.previewQuality.manual ? '（手动）' : ''}${json.precheck.previewQuality.fps !== null ? ` · 实测 ${Math.round(json.precheck.previewQuality.fps)} fps` : ''} |`)
  }
  if (json.anomaly.issues.length) {
    for (const issue of json.anomaly.issues) L.push(`- ${issue.level === 'warn' ? '⚠️' : 'ℹ️'} ${escCell(issue.text || issue.label)}`)
    L.push('')
  }
  L.push('## 编码后媒体复核', '')
  L.push('| 项 | 值 |', '| --- | --- |')
  if (json.postCheck.ran) {
    L.push(`| 是否跑过 | 是（${json.postCheck.ms}ms） |`)
    L.push(`| 实际帧数 | ${json.postCheck.frames}${json.postCheck.expectedFrames ? ` / 预期 ${json.postCheck.expectedFrames}` : ''} |`)
    L.push(`| 实际视频时长 | ${json.postCheck.durationSec.toFixed(2)}s · 识别帧率 ${json.postCheck.fpsDetected.toFixed(2)}fps |`)
    L.push(`| 音频 | ${json.postCheck.audioFrames} 帧 · ${json.postCheck.audioDurationSec.toFixed(2)}s · 音视频偏差 ${json.postCheck.avGapMs === null ? '—' : `${json.postCheck.avGapMs > 0 ? '+' : ''}${json.postCheck.avGapMs}ms`} |`)
    L.push(`| 黑帧 / 冻结帧 | ${json.postCheck.black} / ${json.postCheck.frozen}${json.postCheck.truncated ? ' · 达到安全上限截断' : ''} |`)
    if (json.postCheck.clipSampledValid) {
      L.push(`| 音频削波 | 峰值 ${json.postCheck.clipPeak.toFixed(3)} · 硬削波 ${json.postCheck.clippedSamples} 采样${json.postCheck.clippedSamples > 0 ? '（可能爆音）' : ''} |`)
    }
  } else {
    L.push('| 是否跑过 | 否（环境不支持或解码失败） |')
  }
  L.push('')

  if (json.sections.length) {
    L.push('## 分段明细', '')
    L.push('| # | 起点 | 段名 | 墙色 | 道具 | 节奏 | 来源 |', '| --- | --- | --- | --- | --- | --- | --- |')
    for (const s of json.sections) {
      L.push(`| ${s.index + 1} | ${sec(s.startSec)} | ${escCell(s.name || '—')} | ${escCell(s.wall || '—')} | ${escCell(s.prop || '—')} | ${escCell(s.density)} | ${s.auto ? '自动' : '手调'} |`)
    }
    L.push('')
  }

  if (json.alignment.lowUnits.length) {
    L.push(`## 低置信字（前 ${json.alignment.lowUnits.length} 个，可能吸偏）`, '')
    for (const u of json.alignment.lowUnits) {
      L.push(`- ${sec(u.t, 3)}「${u.c || '?'}」conf ${u.conf.toFixed(2)}`)
    }
    L.push('')
  }

  L.push('## 判定依据', '')
  if (!issues.length) L.push('- 无告警：相位在限内、吸附覆盖完整、预检无空白帧、分段设置未失效。')
  else for (const i of issues) L.push(`- ${i.level === 'warn' ? '⚠️' : 'ℹ️'} ${i.text}`)
  L.push('')
  L.push('---', '', '由 music-reel 导出流程自动生成；同一份数据也以 JSON 提供，便于脚本批量核对。', '')

  return { verdict, issues, markdown: L.join('\n'), json }
}

/** 报告文件名：带作品标题与时间戳，落盘后一眼能对上是哪支片子 */
export function reportFileName(video = {}, ext = 'md', at = Date.now()) {
  const d = new Date(num(at, Date.now()))
  const t = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`
  const raw = String(video.title || 'reel').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'reel'
  return `${raw}-${t}-report.${ext}`
}
