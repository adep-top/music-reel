<script setup>
// 小球坠落（3D 纸墙）编排台：用参考项目同款渲染内核（内置 3D 引擎）把当前歌曲做成「小球沿墙弹跳下落」的卡点 MV。
// 数据全部来自本项目已有资产：入库歌词 + 入库节拍表；导出走 WebCodecs 精确帧通道（exporter.exportVideo）。
//
// 本轮对标 GordenSun/marble-drop-mv 补的四件事：
//   1）全局相位偏移 + 波形拖拽校准台（滑杆只改「渲染时刻」，不重建关卡，拖起来零延迟；逐句拖拽才重建）
//   2）人声门控的逐字吸附（中置声道 + 1–4kHz 强起音，±80ms 内吸到元音起音，不加任何模型）
//   3）歌词自动获取（lrclib 免 key）/ LRC · SRT · VTT 导入
//   4）分段方案可编辑（每段墙色 / 道具 / 节奏，改过的段标 auto:false）
//   5）渲染前抽帧预检 + 平台安全区叠加 + 首尾无缝循环 + butterchurn 氛围底
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { RouterLink, onBeforeRouteLeave, useRouter } from 'vue-router'
import { api } from '../api.js'
import { useDemoDuet } from '../demo.js'
import { trackFunnel } from '../funnel.js'
import { dropSaveQueue } from '../render/dropSave.js'
import { fmtTime, friendlyError, toast } from '../ui.js'
import { DropStage, asExportEngine, assertEnsembleStage } from '../render/marbleDrop.js'
import {
  buildDropData, loadStickerManifest, loadPicManifest, summarizeSections,
  DENSITY_OPTIONS, propOptions, propLabel, lostSectionEdits, dropTries, dropVariants,
  DROP_STYLES, normalizeDropStyle, dropStyle, normalizeSplit, resolveDropSplit, toDropBeats,
} from '../render/mdPlan.js'
// 经典 v1 效果：与多球版 mdPlan 隔离，沿用 v1 的拍点/分段/道具/歌词布局实现
import { buildDropData as buildClassicDropData } from '../render/mdPlanClassic.js'
import { RENDER_MODES, DEFAULT_RENDER_MODE, normalizeRenderMode } from '../render/renderMode.js'
import { analyzeBands, compactBandsResult, matchesBandCache } from '../render/analyzeBands.js'
import { pickBestSeed, getLevelVersion } from '../render/dropPick.js'
import EnsemblePanel from '../components/EnsemblePanel.vue'
import { ensemblePlan, ensembleIdentity, ensembleBeats } from '../render/ensemblePlan.js'
import { loadEnsemble } from '../render/ensembleClient.js'
import { ensembleSounds, strikePreview } from '../render/ensembleSound.js'
import { ensembleSignature, splitLayoutSignature, manifestSignature, layoutConfigHash, LAYOUT_CACHE_PREFIX, fpIdent, layoutCacheKey } from '../render/layoutCache.js'
import {
  analyzeVocal, decodeAudioBuffer, estimateGlobalOffset, peakEnvelope,
  onsetsPayload, onsetsFromPayload, LOW_CONF,
} from '../render/audioAlign.js'
import { parseLyricsAny, searchLrclib, linesFromResult } from '../lyricsSources.js'
import { startAmbient, stopAmbient, disposeAmbient, resizeAmbient } from '../render/ambient.js'
import { exportVideo, exportFormats, EXPORT_CANCELLED } from '../render/exporter.js'
import { buildExportReport, reportFileName } from '../render/exportReport.js'
import { pickCoverCandidates } from '../render/coverPick.js'
import { CAMERA_MODES, normalizeCameraMode } from '../render/directorPlan.js'
import { MARBLE_MATERIALS, normalizeMaterial } from '../render/marbleMaterials.js'
import { INSTRUMENT_MODES, INSTRUMENT_ROLES, INSTRUMENTS, normalizeInstrumentMode, normalizeInstrument, instrumentPlan } from '../render/instrumentPlan.js'
import { SCENE_WORLDS, normalizeScene, sceneInfo } from '../render/sceneWorlds.js'
import { normalizeChainMode } from '../render/sceneChain.js'
import { CHAIN_MODES, chainModeInfo } from '../render/sceneChain.js'
import { normalizeIntroOutroMode } from '../render/introOutro.js'
import { INTRO_OUTRO_MODES, introOutroModeInfo } from '../render/introOutro.js'
import { normalizeMusicAmbientMode } from '../render/musicAmbient.js'
import { MUSIC_AMBIENT_MODES, musicAmbientModeInfo } from '../render/musicAmbient.js'
import { BALL_TRAILS, normalizeBallTrail } from '../render/ballIdentity.js'
import { createVersionHistory, exportStatus, configFingerprint, readExportedSnapshot, writeExportedSnapshot, readVersionStore, saveVersionToStore, removeVersionFromStore, applyVersionSnapshot } from '../render/dropVersions.js'
import { PREVIEW_QUALITY_TIERS, detectPreviewQuality, normalizePreviewQuality, measurePreviewFps, previewQualityPlan } from '../render/previewQuality.js'
import { readPresets, savePreset, renamePreset, deletePreset, applyPreset } from '../render/dropPresets.js'
import { checkAnomalies, filterAnomalies } from '../render/anomalyCheck.js'
import { COMPARE_STYLE_LIMIT, pickCompareTime, styleCompareView } from '../render/styleCompare.js'
import { detectStructure, normalizeStructureSegment, STRUCTURE_LABELS } from '../render/structureDetect.js'
import { SCHEME_PRESETS, normalizeScheme, schemePreset } from '../render/schemePresets.js'
import { EXPORT_RATIOS, normalizeExportRatio, exportRatioInfo } from '../render/exportRatios.js'
import { postCheckBlob } from '../render/postCheck.js'
import { estimateExport, readExportEstimates, recordExportEstimate } from '../render/exportEstimate.js'
import { DIAGNOSTIC_ZOOMS, buildDiagnosticTimeline, problemTimes } from '../render/diagnosticTimeline.js'
import { fetchAudioBytes, playableUrl } from '../mediaSource.js'
import { resolveSongRhythm, decodeAndAnalyzeRhythm } from '../rhythm.js'
import { MARBLE_LIMITS, validateMarbleInput, guardVerdict, autoRepairLines, formatInputErrors } from '../render/marbleLimits.js'
import { buildAutoLyrics, normalizeAutoStyle, AUTO_LYRIC_STYLES } from '../autoLyrics.js'
import { fitLyricsToGuard, fitSummary } from '../lyricFit.js'
import Icon from '../components/Icon.vue'
import ShareDialog from '../components/ShareDialog.vue'
import QualityReport from '../components/drop/QualityReport.vue'
import PrecheckCard from '../components/drop/PrecheckCard.vue'
import CoverCard from '../components/drop/CoverCard.vue'
import SectionPanel from '../components/drop/SectionPanel.vue'
import DiagnosticTimeline from '../components/drop/DiagnosticTimeline.vue'
import StructureCard from '../components/drop/StructureCard.vue'
import VersionPanel from '../components/drop/VersionPanel.vue'
import LyricPanel from '../components/drop/LyricPanel.vue'
import PlaybackControls from '../components/drop/PlaybackControls.vue'
import LyricNotes from '../components/drop/LyricNotes.vue'
import CameraModePanel from '../components/drop/CameraModePanel.vue'
import SceneWorldPanel from '../components/drop/SceneWorldPanel.vue'
import ModePanel from '../components/drop/ModePanel.vue'
import BallIdentityPanel from '../components/drop/BallIdentityPanel.vue'
import MaterialPanel from '../components/drop/MaterialPanel.vue'
import InstrumentPanel from '../components/drop/InstrumentPanel.vue'
import FrostGuardCard from '../components/drop/FrostGuardCard.vue'
import StyleTemplatePanel from '../components/drop/StyleTemplatePanel.vue'
import StyleCompareCard from '../components/StyleCompareCard.vue'
import AlignmentPanel from '../components/drop/AlignmentPanel.vue'
import SplitPanel from '../components/drop/SplitPanel.vue'
import { DEFAULT_EXPORT_HD_COST, openPointsCenter, pointsState, refreshPoints } from '../points.js'

const props = defineProps({ id: { type: String, default: '' } })
const router = useRouter()

const PREVIEW = { w: 720, h: 1280, shadow: 1024 }
const EXPORT = { w: 1080, h: 1920, shadow: 3072 }
const MAX_SHIFT_MS = 300          // 全局相位滑杆范围：-300…+300ms（参考项目 click_track 的人工校准量级）
const SNAP_MS = 80                // 逐字吸附窗口：±80ms（只吸到元音起音，不硬拽整句）

const canvasEl = ref(null)
const waveEl = ref(null)
const ambientCanvas = ref(null)
// P2-10：移动端吸底导出条——实测条高写入 CSS 变量，页面底部预留等高空隙
const stickyEl = ref(null)
const pageEl = ref(null)
// v3.200：侧栏常驻播放坞 + 分组快捷导航，实测坞高写入 --dock-h 供分组锚点 scroll-margin-top
const sideDockEl = ref(null)
const panelGroups = [
  { id: 'visual', label: '画面' },
  { id: 'multi', label: '多球', multi: true },
  { id: 'align', label: '对位' },
  { id: 'lyrics', label: '歌词' },
  { id: 'sections', label: '分段' },
  { id: 'tools', label: '校验·版本' },
]
const collapsedGroups = reactive({})
const activeGroup = ref('visual')
function jumpToGroup(id) {
  collapsedGroups[id] = false
  activeGroup.value = id
  const side = pageEl.value?.querySelector('.drop-side')
  const el = side?.querySelector(`[data-group="${id}"]`)
  if (!el || !side) return
  // 只滚参数面板本身（桌面侧栏内层滚动 / 移动端页面滚动），不让预览画布跟着滚走
  const dockH = sideDockEl.value?.getBoundingClientRect().height || 0
  if (side.scrollHeight > side.clientHeight + 4) {
    const top = el.getBoundingClientRect().top - side.getBoundingClientRect().top + side.scrollTop - dockH - 8
    side.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  } else {
    const topbarH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h')) || 0
    const top = el.getBoundingClientRect().top + window.scrollY - dockH - topbarH - 8
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  }
}
function toggleGroup(id) { collapsedGroups[id] = !collapsedGroups[id] }
function syncDockHeight() {
  if (sideDockEl.value && pageEl.value) {
    pageEl.value.style.setProperty('--dock-h', `${Math.ceil(sideDockEl.value.getBoundingClientRect().height)}px`)
  }
}
const video = ref(null)
const song = ref(null)
const title = ref('')
const loading = ref(true)
const loadingText = ref('正在读取作品…')
// v3.117 / P0-1：后台对位重建（人声起音回来后）不再拉整屏遮罩：旧舞台继续可见可播，新舞台就绪后无缝切换
const silentBuilding = ref(false)
const errorText = ref('')
// P2-53 真实建台进度（版次/预算/单版耗时来自引擎逐版上报，N 取 plan.tries 真值，禁硬编码）
const progress = reactive({ active: false, version: 0, tries: 0, used: 0, locked: false, versionMs: [], startedAt: 0 })
const progressLog = []
const elapsedTick = ref(0)
// P2-53 建台失败可恢复：可读归因 + 重试建台 + 换纯音乐 + 折叠诊断
const stageError = reactive({ visible: false, title: '', reason: '', detail: '', kind: '', canRetry: true, pureMusicNote: '', elapsedSec: 0, version: 0, tries: 0 })
let elapsedTimer = 0
const webglOk = (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')) } catch { return false } })()
const stageT0 = ref(0)
const stageT1 = ref(1)
const sections = ref([])
const seed = ref(1)
const exporting = ref(false)
const exportPct = ref(0)
const exportPhase = ref('') // '' | render | upload | done | error | cancelled
const downloadUrl = ref('')
const shareOpen = ref(false)
function openShareDialog() {
  shareOpen.value = true
  trackFunnel('share_open', video.value?.id || '')
}
const downloadName = ref('reel.mp4')
// 成片自检报告（v3.26）：导出后随成片给 .md / .json 两份可追溯快照
const exportReport = ref(null)
const versionHistory = createVersionHistory()
// E-17 撤销修复：基线快照（「上次记录的」编排，watch 深监听在突变「后」触发，
// 入栈必须传它而不是当前快照）与「正在应用版本快照」抑制位（撤销/重做自身不污染历史）
let lastCfgSnap = null
let applyingVersion = false
const savedVersions = ref([])
const presetList = ref(readPresets())
const presetLabel = ref('')
const copying = ref(false)
// P2-58 导出可感知 + 可恢复：真实帧数 / 片数 / 通道 / 失败分类 / 观测计数
const exportFrames = reactive({ done: 0, total: 0 })
const exportParts = reactive({ done: 0, total: 0 })
const exportChannel = ref('') // webcodecs | recorder
const exportUploadMode = ref('') // direct | chunks | single（直传/单次不分片时 done/total 是百分比，不按片数显示）
const exportElapsed = ref(0)
const exportError = reactive({ visible: false, title: '', reason: '', detail: '', kind: '', retryUpload: false, refundable: false, refunded: false, heldAmount: 0 })
// 本次仍 held 的高清预扣分值（0 = 标准档/免费档/已结算/已退）；预扣归位后清空
const heldAmount = ref(0)
// 预扣 TTL 到期时间戳（ms，服务端 created_at + 30min）；用于面板提示「超时自动退还」
const heldExpiresAt = ref(null)
const leaving = ref(false) // 导出在途被路由守卫拦下时的「放弃并离开」确认态
// P2-65 编码 ETA：本会话逐帧进度采样（滑动窗口算平均帧率），样本不足 / 进度 <5% / ETA<1s 都不显 ETA。
const encodeSamples = [] // { t: number, frames: number }
const encodeEtaSec = computed(() => {
  if (!exporting.value || exportPhase.value !== 'render') return null
  if (exportFrames.total <= 0 || exportFrames.done < 1) return null
  if (encodeSamples.length < 3) return null
  const pct = exportFrames.done / exportFrames.total
  if (!Number.isFinite(pct) || pct < 0.05) return null
  const tail = encodeSamples.slice(-8)
  const first = tail[0]
  const last = tail[tail.length - 1]
  const dt = (last.t - first.t) / 1000
  const framesDelta = last.frames - first.frames
  if (!Number.isFinite(dt) || dt <= 0 || framesDelta <= 0) return null
  const fps = framesDelta / dt
  if (!Number.isFinite(fps) || fps <= 0) return null
  const remaining = Math.max(0, exportFrames.total - exportFrames.done)
  const raw = remaining / fps
  if (!Number.isFinite(raw) || raw < 1) return null
  return Math.round(raw)
})
const exportObs = reactive({ encodeRuns: 0, uploadRuns: 0, phase: '', frames: 0, framesTotal: 0, parts: 0, partsTotal: 0, lastError: '', cancelled: false })
let exportCtrl = null
let exportPromise = null // 在途导出/补上传 Promise：离开取消时等它落定再跳转，避免取消态未写回就卸载
let cachedBlob = null // { blob, ext, cover, pipe, totalMs }：编码产物留内存，重试只补上传、不重编码
let lastProgressAt = 0
let leavingTo = null
let currentHoldAttempt = ''
let exportElapsedTimer = 0

// 校准台 / 歌词 / 分段 / 预检状态
const originLines = ref([])        // 未平移的原始歌词行（与关卡里的行下标一一对应）
const onsets = ref([])             // 人声起音表（秒 + 强度）
const vocalStatus = ref('idle')    // idle | analyzing | ready | failed
const onsetsSource = ref('none')   // none | cache（songs.onsets_json 命中）| computed（现场分析）
const analyzeVocalMs = ref(0)      // 现场分析耗时（命中缓存为 0）
const audioFetches = ref(0)        // 整段音频下载次数（命中缓存应为 0）
// 节拍来源与计时（v3.36）：线上巡检要从默认路径（纸墙）直接读 R8 指标，
// 不能再用 bridgeLegacy 绕去旧版编排台。口径与 __editorTiming 对齐：setupAt → rhythmResolvedAt。
const rhythmFrom = ref('none')     // cache | analyzed | none
const beatsCount = ref(0)
const rhythmResolveMs = ref(0)     // 解析节拍耗时（命中缓存为个位数毫秒）
const setupAt = typeof performance !== 'undefined' ? performance.now() : 0
let rhythmResolvedAt = 0
const alignStats = ref(null)
const suggested = ref(null)        // 人声建议的全局相位（毫秒）
const precheck = reactive({ items: [], loopDiff: null, ok: true, at: 0, running: false })
const precheckAnomaly = ref(null)     // 视觉异常检测结果（只读关卡，不改排布）
const anomalyIgnored = ref([])        // 用户忽略的异常类别 key
const coverCandidates = ref([])      // 智能封面候选（真实碰撞帧）
const coverSelected = ref(null)       // 已选封面候选
const lyricPanel = reactive({ open: false, query: '', results: [], busy: false, text: '', err: '' })
// 一键自动对位：歌词 → 起音 → 相位 → 吸附 → 预检，跑完留一份报告给用户核对（并支持 A/B 试听）
const autoAlign = reactive({ running: false, report: null, prevOffsetMs: 0, ab: false, abRuns: 0 })
const lyricsSource = ref('song')   // song | lrclib | import | auto
// 歌词自动适配记录（v3.116）：超长歌词精简 / 按节拍自动生成后落一份可读说明，并随 drop 配置持久化
const lyricsFit = ref(null)
let wantAutoLyrics = false
const cfg = reactive({
  // 效果模式：默认 classic（v1 自然单球效果）；multi 为显式开启的多球增强实验特性
  renderMode: DEFAULT_RENDER_MODE,
  offsetMs: 0, lineShifts: [], snap: true, lyrics: null, lyricsOrig: null, sections: [],
  safe: true, loop: true, ambient: false, ignorePrecheck: false, lyricsOff: false,
  style: 'auto', autoStyle: 'default',
  // P2-78 多球分球：auto = 有 band 数据走按声部（默认 B 档），否则退按数量密度推荐
  ensemble: { enabled: false, relay: false, input: 'mix', maxTracks: 2, edits: {}, sound: false, gains: {} },
  split: 'auto', balls: null, disabledBands: [],
  camera: 'auto', material: 'auto', instrument: null, scene: 'none',
  chain: 'auto', ballIdentity: null, musicAmbient: 'auto', introOutro: 'off',
  structure: [],
  scheme: 'ensemble',
  ratio: '9:16',
})

// 效果模式：经典（v1）与多球各走各自的 mdPlan 与引擎；默认经典，多球由用户显式开启
const renderModeKey = computed(() => normalizeRenderMode(cfg.renderMode))
const isClassic = computed(() => renderModeKey.value === DEFAULT_RENDER_MODE)
const isMulti = computed(() => renderModeKey.value !== DEFAULT_RENDER_MODE)
const planBuilder = computed(() => (isClassic.value ? buildClassicDropData : buildDropData))
const renderModeInfo = (k) => RENDER_MODES.find((m) => m.key === normalizeRenderMode(k)) || RENDER_MODES[0]
const renderModeHint = '默认使用与 v1 一致的自然单球效果；多球增强为可选实验特性，开启后按声部/数量分球（碰撞目标与墙面统一原版风味）。'
function setRenderMode(mode) {
  const k = normalizeRenderMode(mode)
  if (k === renderModeKey.value) return
  cfg.renderMode = k
  if (k === DEFAULT_RENDER_MODE) {
    cfg.ensemble.enabled = false
    cfg.ensemble.relay = false
  }
  scheduleRebuild(0)
}

// 多球分球（P2-78）：声部归属紧凑结果来自 songs.bands_json 缓存或前端现算 analyzeBands
const bandInfo = ref(null)
const bandStatus = ref('none')   // none | cache | computed
const bandMs = ref(0)
const splitKey = computed(() => normalizeSplit(cfg.split))
const splitBeats = shallowRef(null)
const selection = computed(() => splitBeats.value && resolveDropSplit(splitBeats.value, {
  split: splitKey.value, balls: cfg.balls, disabledBands: cfg.disabledBands, bandInfo: bandInfo.value,
}))
const ballsAuto = computed(() => selection.value?.ballsAuto ?? 1)
const splitEffective = computed(() => selection.value?.split ?? 'count')
const ballsEffective = computed(() => selection.value?.count ?? 1)
const activeBands = computed(() => (bandInfo.value?.active || []).map(b => bandInfo.value.bands[b]))
const enabledBands = computed(() => activeBands.value.filter(b => !cfg.disabledBands.includes(b.id)))
const splitFallback = computed(() => {
  if (splitKey.value === 'count' || splitEffective.value === 'bands' || !splitBeats.value) return ''
  if (splitBeats.value.uniformFallback) return '有效起音不足 4 个，已用均匀节拍按数量分球。'
  if (bandInfo.value?.degraded) return '音频不足以判断声部，已按数量分球。'
  if (bandInfo.value) return '声部归属与有效拍点不匹配，已按数量分球。'
  return '暂时无法分析声部，已按数量分球。'
})
const ensemble = shallowRef(null)
const ensembleNote = ref('')
const audition = ref(null)
const strikes = strikePreview()
const analysisAbort = new AbortController()
let lastAnalysis = null
let ensembleTiming = null
let tailPlaying = false

const returnToEnsemble = ref(false)
function toggleDuet() {
  if (isClassic.value) return
  if (duet.value) {
    if (returnToEnsemble.value) changeEnsemble({})
    else setSplit(splitKey.value)
  } else {
    returnToEnsemble.value = cfg.ensemble.enabled
    changeEnsemble({ relay: true })
  }
}
const duet = computed(() => cfg.ensemble.enabled && cfg.ensemble.relay)
const canDuet = computed(() => splitBeats.value && !splitBeats.value.uniformFallback && splitBeats.value.grid.length >= 2)
const showDuet = computed(() => !isClassic.value && canDuet.value)
function changeEnsemble(patch) {
  if (loading.value || exporting.value) return
  pause()
  if (patch.input === 'score') patch.identity = ensembleIdentity(song.value, ensembleBeats(splitBeats.value, rhythmCache))
  Object.assign(cfg.ensemble, { relay: false }, patch, { enabled: true })
  scheduleRebuild(0)
}
function setSound(patch) {
  Object.assign(cfg.ensemble, patch)
  if (playing.value) startStrikes()
}
function startStrikes() {
  const notes = ensembleSounds(ensemble.value, cfg.ensemble)
  strikes.start(notes, () => playing.value ? stageTimeAt(previewTime()) * 1000 : NaN)
    .catch(() => toast('无法播放碰撞音色，请检查浏览器音频权限', 'error'))
}
function listenTo(ms) {
  pause()
  if (ms == null) return
  const start = Math.max(0, ms / 1000 - .65)
  seekTo(start + offSec())
  audition.value = { ms, start, end: Math.min(durationMs / 1000, ms / 1000 + 1) }
  play()
}
async function prepareEnsemble(lines, rhythm) {
  ensembleNote.value = ''
  ensembleTiming = null
  if (!cfg.ensemble.enabled) return null
  const settings = JSON.parse(JSON.stringify(cfg.ensemble))
  const start = performance.now()
  try {
    const beats = ensembleBeats(splitBeats.value, rhythm)
    const identity = ensembleIdentity(song.value, beats)
    let source = settings.relay ? 'relay' : 'score'
    if (!settings.relay && settings.input !== 'score') {
      if (!lastAnalysis || lastAnalysis.key !== JSON.stringify(identity)) {
        loadingText.value = '正在本地分析主旋律与伴奏…'
        const result = await loadEnsemble(song.value, identity, beats, analysisAbort.signal)
        lastAnalysis = { ...result, key: JSON.stringify(identity) }
        source = result.source
      } else source = 'memory'
    }
    const base = planBuilder.value({ lines, rhythm, durationMs, lineShifts: cfg.lineShifts,
      align: onsets.value.length && cfg.snap ? { onsets: onsets.value, maxShiftMs: SNAP_MS, snap: true } : null })
    const sections = base.plan.sections.map(s => ({ startMs: Math.round(s.t * 1000) }))
    const plan = ensemblePlan({ identity, settings, sections, durationMs, beats, analysis: lastAnalysis?.analysis })
    if (!import.meta.env.DEV && plan.tracks.filter(t => t.activeSpans.length).length > 2)
      throw Error('三至四轨仍在测试，请重新选择两轨')
    ensembleTiming = { source, ms: Math.round(performance.now() - start) }
    return plan
  } catch (err) {
    ensembleNote.value = (err.message || '合奏分析失败') + '，已回退到' + (splitEffective.value === 'bands' ? '按声部' : '按数量') + '分球。保留校对配置。'
    return null
  }
}

function setSplit(mode) {
  const k = normalizeSplit(mode)
  if (k === splitKey.value && !cfg.ensemble.enabled) return
  cfg.ensemble.enabled = false
  cfg.split = k
  scheduleRebuild(0)
}
function setBalls(n) {
  cfg.balls = n === null ? null : Math.max(1, Math.min(6, Math.round(Number(n))))
  scheduleRebuild(0)
}
function toggleBand(id) {
  const arr = Array.isArray(cfg.disabledBands) ? cfg.disabledBands.slice() : []
  const i = arr.indexOf(id)
  if (i >= 0) arr.splice(i, 1)
  else {
    // 至少保留一个可用声部（禁用后其音并入最近可用声部，不丢撞）
    if (enabledBands.value.length <= 1) return
    arr.push(id)
  }
  cfg.disabledBands = arr
  scheduleRebuild(0)
}

// 画风模板（v3.110 / P2-74）：auto 保持歌词驱动主题，其余锁定一套贴纸/道具/色板/氛围。
// 切换走整台重建（道具与贴纸都变了），但拍点与碰撞数不变。
const styleKey = computed(() => normalizeDropStyle(cfg.style))
const currentStyle = computed(() => dropStyle(cfg.style))
const selectedSchemeName = computed(() => schemePreset(cfg.scheme).name)
// 视觉扩展档位：运镜 / 材质 / 乐器机关 / 场景 / 连锁 / 片头片尾 / 音乐环境 / 弹珠个性化（只改视觉，不改拍点）
const currentCameraMode = computed(() => normalizeCameraMode(cfg.camera))
const currentMaterialMode = computed(() => normalizeMaterial(cfg.material))
const instrumentPlanData = computed(() => instrumentPlan(cfg.instrument, styleKey.value))
const instrumentLabel = computed(() => {
  const mode = instrumentPlanData.value.mode
  return INSTRUMENT_MODES.find((m) => m.key === mode)?.name || '关闭机关'
})
const sceneMode = computed(() => normalizeScene(cfg.scene))
const musicAmbientMode = computed(() => normalizeMusicAmbientMode(cfg.musicAmbient))
const introOutroMode = computed(() => normalizeIntroOutroMode(cfg.introOutro))
const chainMode = computed(() => normalizeChainMode(cfg.chain))
const musicAmbientInfo = computed(() => musicAmbientModeInfo(musicAmbientMode.value))
const introOutroInfo = computed(() => introOutroModeInfo(introOutroMode.value))
const chainInfo = computed(() => chainModeInfo(chainMode.value))
const musicAmbientHint = computed(() => musicAmbientInfo.value?.desc || '')
const introOutroHint = computed(() => introOutroInfo.value?.desc || '')
const chainHint = computed(() => chainInfo.value?.desc || '')
const AUTO_STYLE_MODES = MUSIC_AMBIENT_MODES
const ballTrailMode = computed(() => normalizeBallTrail(cfg.ballIdentity?.trail || 'auto'))
function setCameraMode(key) { cfg.camera = normalizeCameraMode(key); scheduleRebuild(0) }
function setMaterial(key) { cfg.material = normalizeMaterial(key); scheduleRebuild(0) }
function setInstrumentMode(key) { cfg.instrument = normalizeInstrumentMode(key); scheduleRebuild(0) }
function setInstrumentRole(role, insKey) { cfg.instrument = { ...(cfg.instrument || {}), map: { ...(cfg.instrument?.map || {}), [role]: insKey } }; scheduleRebuild(0) }
function setScene(key) { cfg.scene = normalizeScene(key); scheduleRebuild(0) }
function setMusicAmbient(key) { cfg.musicAmbient = normalizeMusicAmbientMode(key); scheduleRebuild(0) }
function setIntroOutro(key) { cfg.introOutro = normalizeIntroOutroMode(key); scheduleRebuild(0) }
function setChain(key) { cfg.chain = normalizeChainMode(key); scheduleRebuild(0) }
function setBallTrail(key) { cfg.ballIdentity = { ...(cfg.ballIdentity || {}), trail: normalizeBallTrail(key) }; scheduleRebuild(0) }
function styleSwatch(s) {
  const cols = s.palette?.length ? s.palette : ['#f7c6dd', '#d9c6f7', '#c6dcf7', '#f7e2c6']
  return `linear-gradient(135deg, ${cols[0]} 0%, ${cols[1] || cols[0]} 45%, ${cols[2] || cols[3] || cols[0]} 100%)`
}
function setStyle(key) {
  const k = normalizeDropStyle(key)
  if (k === styleKey.value) return
  cfg.style = k
  const s = dropStyle(k)
  toast(`已切换画风模板：${s.name}`, 'success')
  scheduleRebuild(0)
}

// E-25 同曲风格对比：用当前真实舞台同一时刻截图，不重建舞台、不改拍点。
const compareViews = ref([])
const compareBusy = ref(false)
const compareActive = ref('')
function refreshStyleCompare() {
  const lv = stage?.getLevel?.()
  if (!stage || !lv) return
  const views = styleCompareView({ T0: lv.T0, T1: lv.T1, ballCount: stage.host?.info?.ballCount || 1, hitTimes: (lv.hits || []).map((h) => ({ t: h.t, acc: h.acc })) }, DROP_STYLES)
  compareViews.value = views
}
async function makeComparePreview(item) {
  const c = document.createElement('canvas')
  c.width = 240
  c.height = 426
  const g = c.getContext('2d')
  stage.drawTo(g, item.t, 240, 426)
  return c.toDataURL('image/jpeg', 0.7)
}
async function previewAndApplyCompare(item) {
  if (!stage || compareBusy.value) return
  compareBusy.value = true
  try {
    pause()
    const views = compareViews.value.length ? compareViews.value : styleCompareView({ T0: stage.getLevel()?.T0 || 0, T1: stage.getLevel()?.T1 || 1, ballCount: 1, hitTimes: [] }, DROP_STYLES)
    const previews = []
    for (const item of views) previews.push(await makeComparePreview(item))
    compareViews.value = views.map((v, i) => ({ ...v, url: previews[i] }))
    compareActive.value = item.key
    setStyle(item.key)
  } finally { compareBusy.value = false }
}
let stage = null
let ctx = null
let audio = null
let disposed = false
const playing = ref(false)
let clockStart = 0
let clockT0 = 0
let audioStarted = false
let rafId = 0
let durationMs = 30000
let audioSrcUrl = ''
let rhythmCache = null
let picLib = null
let wavePeaks = null
let dragging = { idx: -1, active: false }
let rebuildTimer = 0
const saveState = ref('')
const cfgWrites = dropSaveQueue(
  config => api.videos.update(video.value.id, { config }, { timeoutMs: 30000 }),
  state => { saveState.value = state },
)
let cfgLoaded = false
const currentT = ref(0)
const fmtOptions = exportFormats()
// P2-62：默认 mp4 不被支持时自动落到第一个可用格式，不把禁用项当成当前值；全不可用态走可读降级面板
const supportedFmt = fmtOptions.find((f) => f.supported) || null
const exportFormat = ref(supportedFmt ? supportedFmt.key : 'mp4')
const exportDisabled = computed(() => !supportedFmt)
const unsupportedFmtNames = computed(() => fmtOptions.filter((f) => !f.supported).map((f) => f.key.toUpperCase()))
const fmtNote = computed(() => {
  if (exportDisabled.value || unsupportedFmtNames.value.length === 0) return ''
  return `当前浏览器不支持 ${unsupportedFmtNames.value.join(' / ')} 在网页内录制成片；可在桌面版 Chrome / Edge / Safari 浏览器打开本作品导出。`
})
// PAY-12：免费基础导出保持「标准」；高清档按次预扣积分（价格由 GET /api/points pricing.exportHdCost 下发）
const exportQuality = ref('standard')
// E-18 多比例智能导出：比例只进入导出画幅与重建尺寸，不改拍点 / 弹道 / 碰撞数量。
const exportRatio = ref('9:16')
const exportRatioInfoValue = computed(() => exportRatioInfo(exportRatio.value))
const exportSize = computed(() => ({ w: exportRatioInfoValue.value.w, h: exportRatioInfoValue.value.h }))
// E-21 预览画质：自动按设备能力定档，用户可覆盖；持续掉帧只提示切流畅，导出画质不受影响。
const previewQuality = ref('full')
const previewQualityManual = ref(false)
const previewQualitySuggest = ref(false)
const previewQualityFps = ref(null)
const previewQualityReason = ref(previewQualityPlan('full').label)
const previewFrameSamples = ref([])
function setPreviewQuality(tier) {
  previewQuality.value = normalizePreviewQuality(tier, previewQuality.value)
  previewQualityManual.value = true
  previewQualitySuggest.value = false
  previewQualityFps.value = null
  previewFrameSamples.value = []
  scheduleRebuild(0)
}
function applyPreviewQualityAuto() {
  if (previewQualityManual.value) return
  const info = detectPreviewQuality({})
  previewQuality.value = info.tier
  previewQualityReason.value = info.reason
}
const hdCost = computed(() => Math.max(0, Math.floor(Number(pointsState.pricing?.exportHdCost ?? DEFAULT_EXPORT_HD_COST) || 0)))
const hdLabel = computed(() => (hdCost.value > 0 ? `高清（${hdCost.value} 积分）` : '高清（免费）'))
// 预扣剩余 TTL 分钟数（面板提示「超时自动退还」；无到期时间不下发）
const heldTtlMinutes = computed(() => {
  if (!heldExpiresAt.value) return null
  const mins = Math.ceil((heldExpiresAt.value - Date.now()) / 60000)
  return Number.isFinite(mins) && mins > 0 ? mins : 0
})
let activeHoldAttempt = ''

function newExportAttemptId() {
  const bytes = new Uint8Array(10)
  const c = globalThis.crypto
  if (c?.getRandomValues) c.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  return 'ex_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function settleHdHold(videoId, attemptId) {
  for (let i = 0; i < 3; i++) {
    try {
      const res = await api.points.exportSettle(videoId, attemptId)
      if (res?.balance !== undefined) pointsState.balance = Number(res.balance)
      return true
    } catch (err) {
      console.warn('[drop] 高清导出结算失败，准备重试：', err?.code || err?.message || err)
      if (i < 2) await new Promise((r) => setTimeout(r, 800 * (i + 1)))
    }
  }
  return false
}

async function refundHdHold(videoId, attemptId) {
  try {
    const res = await api.points.exportRefund(videoId, attemptId)
    if (res?.balance !== undefined) pointsState.balance = Number(res.balance)
    return !!(res?.refunded || res?.already || res?.free || res?.found === false)
  } catch (err) {
    console.warn('[drop] 高清导出退款失败，将由服务端超时自动退回：', err?.code || err?.message || err)
    return false
  }
}

const offMs = () => Number(cfg.offsetMs) || 0
const offSec = () => offMs() / 1000
const stageTimeAt = (videoSec) => videoSec - offSec()

const totalSec = computed(() => Math.max(0.1, stageT1.value - stageT0.value))
const timeLabel = computed(() => `${fmtTime(Math.round(currentT.value * 1000))} / ${fmtTime(Math.round(totalSec.value * 1000))}`)
const pct = computed(() => Math.max(0, Math.min(100, ((currentT.value - stageT0.value) / totalSec.value) * 100)))
// E-09 超丝滑慢动作预览：只缩放预览画面时钟，音频仍按原速对轨；导出链路不受播放速度影响。
const playbackSpeed = ref(1)
function setPlaybackSpeed(rate) {
  const v = rate === .25 || rate === .5 ? rate : 1
  playbackSpeed.value = v
  if (playing.value) {
    clockT0 = currentT.value
    clockStart = performance.now()
  }
}
function normalizedSpeed(rate) { return rate === .25 || rate === .5 ? rate : 1 }
// E-20 导出前预估：只用本设备历史真实导出样本估算，不足时显式「暂无法估算」。
const exportEstimateText = computed(() => {
  if (exporting.value) return ''
  const estimate = estimateExport({
    durationMs: Math.round(totalSec.value * 1000),
    ext: /mp4/.test(exportFormat.value || '') ? 'mp4' : 'webm',
    pipeline: exportChannel.value || 'webcodecs',
    highQuality: exportQuality.value === 'hd',
    width: exportRatioInfoValue.value.w,
    height: exportRatioInfoValue.value.h,
    samples: readExportEstimates(),
  })
  if (!estimate) return '暂无法估算（本设备真实导出样本不足）'
  const mb = (v) => `${(v / 1048576).toFixed(1)}MB`
  return `约 ${mb(estimate.sizeBytes)} · ${Math.round(estimate.timeMs / 1000)} 秒`
})
const exportHint = computed(() => {
  if (!exporting.value) return ''
  if (exportPhase.value === 'cancelled') return '已取消，未生成成片'
  if (exportPhase.value === 'error') return '导出中断，可重试'
  if (exportPhase.value === 'done') return '成片已保存'
  if (exportPhase.value === 'precheck') return '正在预检画面…'
  if (exportPhase.value === 'prepare') return '正在准备高清渲染舞台…'
  if (exportPhase.value === 'upload') {
    if (exportUploadMode.value === 'chunks' && exportParts.total > 0) return `上传成片 ${exportParts.done}/${exportParts.total} 片`
    return `上传成片 ${Math.round(exportPct.value)}%`
  }
  // 编码阶段：精确帧通道有逐帧真值；实时录制通道无逐帧总数，只显百分比并标注通道，不编帧数
  if (exportFrames.total > 0) {
    const eta = encodeEtaSec.value
    return eta ? `编码 ${exportFrames.done}/${exportFrames.total} 帧 · 还需约 ${eta} 秒` : `编码 ${exportFrames.done}/${exportFrames.total} 帧`
  }
  const ch = exportChannel.value === 'recorder' ? '（实时录制通道）' : ''
  return `编码中… ${Math.round(exportPct.value)}%${ch}`
})
// v3.113 / P2-77：导出遮罩。原来逐帧渲染直接刷在可见预览 canvas 上，用户只看到画面「快速播放」、
// 控件又点不动，容易困惑。现在成片帧改画到离屏画布 + 预览区盖一张有动画的生成中遮罩：
// 进度/帧数/ETA 只取真值（无真值阶段用不确定态动画，不编百分比），并直接提供「取消生成」。
const EM_RING_CIRC = 2 * Math.PI * 52
const exportOverlayTitle = computed(() => {
  const ph = exportPhase.value
  if (ph === 'precheck') return '正在预检画面'
  if (ph === 'prepare') return '正在准备高清渲染舞台'
  if (ph === 'upload') return '正在上传成片'
  if (ph === 'done') return '成片已保存'
  if (ph === 'error') return '导出中断'
  if (ph === 'cancelled') return '已取消生成'
  return '正在逐帧渲染成片'
})
const exportOverlaySub = computed(() => {
  const ph = exportPhase.value
  if (ph === 'precheck') return '先抽几帧确认画面不是空白，随后开始逐帧渲染'
  if (ph === 'prepare') return '正在按 1080×1920 重建渲染舞台，稍等片刻'
  if (ph === 'upload') return '成片已编码完成，正在上传并保存到作品库'
  if (ph === 'render') return '逐帧绘制并编码，期间预览已锁定；完成后自动回到预览'
  return ''
})
const exportPctSafe = computed(() => {
  const ph = exportPhase.value
  let v = 0
  if (ph === 'upload') {
    if (exportUploadMode.value === 'chunks' && exportParts.total > 0) v = (exportParts.done / exportParts.total) * 100
    else v = Number(exportPct.value) || 0
  } else if (exportFrames.total > 0) {
    v = (exportFrames.done / exportFrames.total) * 100
  }
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(100, v))
})
const exportDeterminate = computed(() => {
  const ph = exportPhase.value
  if (ph === 'upload') {
    if (exportUploadMode.value === 'chunks') return exportParts.total > 0
    return true
  }
  if (ph === 'render') return exportFrames.total > 0
  return false
})
const exportIndeterminate = computed(() => !exportDeterminate.value && !['done', 'error', 'cancelled'].includes(exportPhase.value))
const exportRingDash = computed(() => (exportDeterminate.value ? EM_RING_CIRC : EM_RING_CIRC * 0.28))
const exportRingOffset = computed(() => (exportDeterminate.value ? EM_RING_CIRC * (1 - exportPctSafe.value / 100) : 0))
const alignLabel = computed(() => {
  const s = alignStats.value
  if (!s || !s.total) return ''
  const low = s.lowConfidence ? ` · 低置信 ${s.lowConfidence} 字` : ''
  return `吸附 ${s.snapped}/${s.total} 字 · 平均 ${s.meanShiftMs}ms · 最大 ${s.maxShiftMs}ms${low}`
})
const signed = (ms) => `${ms > 0 ? '+' : ''}${Math.round(Number(ms) || 0)}ms`
// 节拍来源标签（v3.36）：命中入库缓存时明确标「缓存 · 零下载」，现场分析标「本次分析」，
// 方便用户与巡检都一眼看出这首歌这次有没有重新下载整段音频（R8 的可视化入口）。
const rhythmLabel = computed(() => {
  const n = beatsCount.value
  if (!n) return rhythmFrom.value === 'none' ? '节拍待解析' : '节拍解析中…'
  const src = rhythmFrom.value === 'cache' ? '缓存 · 零下载' : (rhythmFrom.value === 'analyzed' ? '本次分析' : '无节拍')
  return `节拍 ${n} 拍 · ${src}`
})
// 手动覆盖按「时间锚点」存：段落被重切后锚点找不到归属的会进这里（不串段，只提示）
const lostEdits = computed(() => lostSectionEdits(sections.value, cfg.sections))
// P2-41 快歌长句守卫：与上传页共用同一份 MARBLE_LIMITS 阈值，同一输入同一结论；
// 超域给可读归因 + 建议 + 动作入口，技术码只进折叠诊断详情。
const frostGuard = computed(() => {
  if (cfg.lyricsOff) return { ok: true, verdict: null, errors: [] }
  const lines = originLines.value
  if (!lines.length) return { ok: true, verdict: null, errors: [] }
  const v = validateMarbleInput({ durationMs, lines, rhythm: rhythmCache })
  return { ok: v.ok, verdict: guardVerdict(v), errors: v.errors, stats: v.stats }
})

// 歌词来源 / 自动适配说明（v3.116）：所有精简数字来自 fitLyricsToGuard 真值，不写笼统文案
const lyricsSourceLabel = computed(() => ({
  song: '歌曲自带歌词', lrclib: 'lrclib 同步歌词', import: '本地导入', auto: '自动生成（按节拍）',
}[lyricsSource.value] || '本地导入'))
const lyricsFitText = computed(() => {
  const m = lyricsFit.value
  if (!m) return ''
  if (m.auto) return `已按节拍生成 ${m.keptLines} 句 / ${m.keptChars} 字氛围歌词，可继续换歌词或切纯音乐。`
  const bits = [`原歌词 ${m.originalChars} 字`, `保留 ${m.keptChars} 字 / ${m.keptLines} 句`]
  if (m.droppedChars > 0) bits.push(`精简 ${m.droppedChars} 字`)
  if (m.splitCount > 0) bits.push(`句内分段 ${m.splitCount} 处`)
  bits.push('未改字序，保留原时间轴')
  if (m.coverage != null && m.coverage < 1) bits.push(`覆盖曲长约 ${Math.round(m.coverage * 100)}%`)
  return bits.join(' · ')
})
function setLyricsFitMeta(rep, { auto = false } = {}) {
  if (!rep) { lyricsFit.value = null; return }
  lyricsFit.value = {
    auto: !!auto,
    fitted: !!rep.changed,
    originalChars: rep.originalChars ?? rep.keptChars,
    keptChars: rep.keptChars,
    originalLines: rep.originalLines ?? rep.keptLines,
    keptLines: rep.keptLines,
    droppedChars: rep.droppedChars ?? 0,
    splitCount: rep.splitCount ?? 0,
    coverage: rep.coverage ?? 1,
  }
}
/** 一键缓解：把可拆句长句按拍点拆成 6–9 字短句（守字序、不丢字、不改文字），写回歌词并重建 */
function applyAutoSplitDrop() {
  const rep = autoRepairLines({ durationMs, lines: originLines.value, rhythm: rhythmCache })
  if (!rep.changed) { toast('当前歌词没有可自动拆分的长句', 'error'); return }
  cfg.lyricsOff = false
  cfg.lyrics = rep.lines
  cfg.lineShifts = []
  lyricsFit.value = null
  readOriginLines()
  toast(`已拆 ${rep.repairs.length} 句长句，正在重建舞台…`, 'success')
  scheduleRebuild(0)
}
function rememberOriginalLyrics(lines) {
  const raw = (Array.isArray(lines) && lines.length ? lines : originLines.value)
    .map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') }))
    .filter((l) => l.text.trim())
  if (raw.length) cfg.lyricsOrig = raw
}
/** 一键精简：优先按时间轴均匀选句 + 句内分段，守 ≤150 字 / ≤20 字 / 节奏门槛，绝不放宽校验 */
function applyAutoFitDrop() {
  const rep = fitLyricsToGuard({ durationMs, lines: originLines.value, rhythm: rhythmCache })
  if (!rep.changed) {
    toast(rep.ok ? '当前歌词无需精简' : '当前歌词无法自动精简，请换歌词或切纯音乐模式', rep.ok ? 'success' : 'error')
    return
  }
  rememberOriginalLyrics(originLines.value)
  cfg.lyrics = rep.lines.map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') }))
  cfg.lineShifts = []
  cfg.lyricsOff = false
  setLyricsFitMeta(rep)
  readOriginLines()
  if (rep.ok) toast(`已自动精简：${fitSummary(rep)}`, 'success')
  else toast(`已自动精简，但仍有超范围项：${formatInputErrors(rep.errors)}`, 'error')
  scheduleRebuild(0)
}
/** v3.117 / P2-7：精简可逆——把自动精简前的完整歌词原样放回（若仍超门槛会给守卫与再次自动精简入口） */
function restoreOriginalLyrics() {
  const orig = Array.isArray(cfg.lyricsOrig) ? cfg.lyricsOrig : []
  if (!orig.length) return
  cfg.lyrics = orig.map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') }))
  cfg.lyricsOrig = null
  cfg.lineShifts = []
  lyricsFit.value = null
  readOriginLines()
  toast(`已恢复完整歌词（${cfg.lyrics.length} 句），如仍超门槛可再次自动精简或手动修改`, 'success')
  scheduleRebuild(0)
}
function toPureMusicDrop() {
  cfg.lyricsOff = true
  cfg.lyrics = []
  cfg.lineShifts = []
  lyricsFit.value = null
  readOriginLines()
  toast('已切到纯音乐模式（不渲染歌词 / 拨片）', 'success')
  scheduleRebuild(0)
}
function applyAutoLyricsResult(rep) {
  cfg.lyrics = rep.lines.map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') }))
  cfg.lineShifts = []
  lyricsSource.value = 'auto'
  lyricsFit.value = { auto: true, fitted: false, originalChars: rep.chars, keptChars: rep.chars, originalLines: rep.lines.length, keptLines: rep.lines.length, droppedChars: 0, splitCount: 0, coverage: 1 }
  readOriginLines()
}
/** P2-9：切换自动歌词氛围词风格；仅对「自动生成」来源的歌词即时重建，导入/歌曲自带歌词不受影响。 */
function switchAutoStyle(key) {
  const k = normalizeAutoStyle(key)
  if (k === cfg.autoStyle) return
  const prev = cfg.autoStyle
  cfg.autoStyle = k
  if (lyricsSource.value !== 'auto') { scheduleRebuild(0); return }
  const rep = buildAutoLyrics({ durationMs, rhythm: rhythmCache, style: k })
  if (rep.ok && rep.lines?.length) {
    applyAutoLyricsResult(rep)
    const meta = AUTO_LYRIC_STYLES.find((s) => s.key === k)
    toast(`已切换氛围词「${meta?.name || k}」：${rep.lines.length} 句 / ${rep.chars} 字`, 'success')
    scheduleRebuild(0)
  } else {
    cfg.autoStyle = prev
    toast('这一套暂时排不下，已保留当前歌词', 'error')
  }
}
/** 从纯音乐模式切回歌词：有歌/已存歌词就恢复并自动适配；没有就按节拍生成氛围短句 */
function enableLyricsFromPure() {
  cfg.lyricsOff = false
  let cur = readOriginLines()
  if (!cur.length) {
    const rep = buildAutoLyrics({ durationMs, rhythm: rhythmCache, style: cfg.autoStyle })
    if (rep.ok && rep.lines?.length) {
      applyAutoLyricsResult(rep)
      toast(`已启用歌词并生成 ${rep.lines.length} 句氛围短句`, 'success')
      scheduleRebuild(0)
      return
    }
    toast('这首暂时生成不了歌词，可点「换歌词 / 自动获取」', 'error')
    return
  }
  const v = validateMarbleInput({ durationMs, lines: cur, rhythm: rhythmCache })
  if (!v.ok && v.errors.some((e) => e.code === 'E_TOTAL_CHARS')) {
    const rep = fitLyricsToGuard({ durationMs, lines: cur, rhythm: rhythmCache })
    if (rep.changed) {
      rememberOriginalLyrics(cur)
      cfg.lyrics = rep.lines.map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') }))
      setLyricsFitMeta(rep)
      readOriginLines()
    }
  }
  toast('已启用歌词渲染', 'success')
  scheduleRebuild(0)
}

// ── P2-53 建台进度（真实值，不依赖 ?profile=1）──────────────────────────
function applyProgress(p) {
  if (!p || typeof p !== 'object') return
  try {
    if (Number.isFinite(p.tries) && p.tries > progress.tries) progress.tries = p.tries
    if (p.locked) progress.locked = true
    // 引擎版号是 0-based，UI 显示 1-based；版次单调不减，晚到的旧消息不回退
    const v1 = Number.isFinite(p.version) ? p.version + 1 : 0
    if (v1 > progress.version) progress.version = v1
    if (p.phase === 'done') {
      if (Number.isFinite(p.used)) progress.used = p.used
      if (Number.isFinite(p.ms) && p.ms >= 0) progress.versionMs.push(p.ms)
    }
    progressLog.push({ ...p, at: Date.now() })
  } catch { /* 进度状态异常静默 */ }
}
const progressLine = computed(() => {
  if (!progress.active) return ''
  if (progress.locked) return '正在搭建 3D 舞台 · 第 1 / 1 版（复用上次排布）'
  const n = progress.version, N = progress.tries
  // 拿到真实版次前不接管：回落 loadingText（比选/重建/换道具等阶段性文案），不许被进度行吞掉
  if (!(Number.isFinite(n) && n > 0) || !(Number.isFinite(N) && N > 0)) return ''
  return `正在搭建 3D 舞台 · 第 ${n} / ${N} 版`
})
const etaLine = computed(() => {
  if (!progress.active) return ''
  // 布局缓存命中（locked）：只跑 1 版，剩余版数按 0 算，不显示 ETA；
  // 否则按 tries 全量扣剩余会得出「还要 4 秒」而实际 0.7s 建完的假 ETA。
  if (progress.locked) return ''
  const done = progress.versionMs.length
  if (done < 1) return '' // 样本不足：只显已用秒，不假 ETA
  const avg = progress.versionMs.reduce((a, b) => a + b, 0) / done
  const remaining = Math.max(0, progress.tries - progress.version)
  if (remaining <= 0) return ''
  const raw = (avg * remaining) / 1000
  if (!Number.isFinite(raw) || raw < 1) return '' // 不足 1 秒不显示 ETA，禁止「约还需 0 秒」
  const etaSec = Math.round(raw)
  if (!Number.isFinite(etaSec) || etaSec < 1) return ''
  return `约还需 ${etaSec} 秒`
})
const elapsedLine = computed(() => {
  if (!progress.active || !progress.startedAt) return ''
  void elapsedTick.value
  const ms = performance.now() - progress.startedAt
  if (!Number.isFinite(ms) || ms < 0) return ''
  return `已用 ${Math.floor(ms / 1000)} 秒`
})
function startElapsedTimer() { stopElapsedTimer(); elapsedTimer = setInterval(() => { elapsedTick.value = performance.now() }, 1000) }
function stopElapsedTimer() { if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = 0 } }

// ── P2-53 失败归因与可恢复动作 ──────────────────────────────────────
function classifyStageError(err, ctx) {
  const raw = String(err?.message || err || '')
  const code = String(err?.code || err?.name || '')
  const tail = ctx.version && ctx.tries ? `（第 ${ctx.version}/${ctx.tries} 版，已用 ${ctx.elapsedSec} 秒）` : ''
  if (code === 'ENSEMBLE_MISMATCH') {
    return { kind: 'ensemble', title: '合奏舞台需要重新加载', canRetry: true,
      reason: raw, pureMusicNote: '切换纯音乐也需要加载同一版本的引擎。' }
  }
  if (code === 'BUILD_TIMEOUT' || /建台超时/.test(raw)) {
    return { kind: 'build-timeout', title: '3D 引擎建台超时', canRetry: true,
      reason: `建台等待超过 120 秒仍未完成${tail}。网络较慢时首次打开可能需要多等一会。`,
      pureMusicNote: '纯音乐版同样要跑 3D 引擎，换纯音乐不能绕过超时。' }
  }
  if (/加载超时|引擎加载/.test(raw)) {
    return { kind: 'loader-timeout', title: '3D 引擎加载超时', canRetry: true,
      reason: '引擎页面或脚本在 60 秒内没有就绪（网络较慢，或引擎资源被浏览器/网络拦截）。',
      pureMusicNote: '纯音乐版同样需要 3D 引擎能力，换纯音乐不能绕过加载问题。' }
  }
  if (/webgl|gl context|drawing buffer|web gl/i.test(raw)) {
    return { kind: 'webgl', title: '当前设备无法启用 3D 渲染', canRetry: true,
      reason: '浏览器没有可用的 WebGL 图形环境，3D 舞台起不来。',
      pureMusicNote: '纯音乐版同样要跑 3D 引擎，不能绕过；建议换用支持 WebGL 的浏览器（最新 Chrome / Edge / Safari）或另一台设备后重试。' }
  }
  if (/404|403|405|failed to fetch|network|fetch failed|load failed|timed out|timeout/i.test(raw)) {
    return { kind: 'resource', title: '引擎资源加载失败', canRetry: true,
      reason: '3D 引擎脚本没有下载成功（可能是网络中断，或引擎资源缺失）。',
      pureMusicNote: '纯音乐版同样需要 3D 引擎能力。' }
  }
  return { kind: 'build', title: '3D 舞台搭建失败', canRetry: true, reason: friendlyError(err), pureMusicNote: '' }
}
function failStage(err, ctx = {}) {
  const c = classifyStageError(err, ctx)
  stageError.visible = true
  stageError.title = c.title
  stageError.reason = c.reason
  stageError.kind = c.kind
  stageError.canRetry = c.canRetry
  stageError.pureMusicNote = c.pureMusicNote
  stageError.elapsedSec = Number.isFinite(ctx.elapsedSec) ? ctx.elapsedSec : 0
  stageError.version = Number.isFinite(ctx.version) ? ctx.version : 0
  stageError.tries = Number.isFinite(ctx.tries) ? ctx.tries : 0
  stageError.detail = String(err?.stack || err?.message || err || '')
  errorText.value = ''
  loading.value = false
  progress.active = false
  stopElapsedTimer()
}
function failContext() {
  return {
    elapsedSec: Math.floor((performance.now() - progress.startedAt) / 1000),
    version: progress.version, tries: progress.tries,
  }
}
async function retryStage() {
  // 清掉一次性反证开关，避免重试时再次触发模拟失败
  try {
    const clean = window.location.hash.replace(/[?&]__dropFailOnce=1/, '')
    window.history.replaceState(null, '', `${window.location.pathname}${clean}`)
  } catch { /* 忽略 */ }
  stageError.visible = false
  errorText.value = ''
  loading.value = true
  try {
    await buildStage(PREVIEW, seed.value, { useCache: true, variants: 5 })
    loading.value = false
  } catch (err) {
    failStage(err, failContext())
  }
}
function retryAsPureMusic() {
  stageError.visible = false
  errorText.value = ''
  toPureMusicDrop()
}
const vocalLabel = computed(() => ({
  idle: '未分析人声',
  analyzing: '正在听人声…',
  ready: `人声起音 ${onsets.value.length} 个${onsetsSource.value === 'cache' ? '（缓存）' : ''}`,
  failed: '人声分析失败（不影响导出）',
}[vocalStatus.value] || ''))

function drawAt(t) {
  if (!stage || !ctx) return
  currentT.value = t
  // 起点是成片淡入的黑帧；静止预览展示淡入后的画面，播放与导出仍从真实起点开始。
  const previewT = !playing.value && Math.abs(t - stageT0.value) < 0.001
    ? Math.min(stageT1.value, t + 0.5) : t
  stage.drawTo(ctx, stageTimeAt(previewT), EXPORT.w, EXPORT.h)
  if (playing.value) scheduleWave()
}

// ── 播放 ──────────────────────────────────────────────────────────
function stopLoop() {
  if (rafId) cancelAnimationFrame(rafId)
  rafId = 0
}

// 播放到头（自然播完或到时间轴末尾）时回到第一帧继续播放，直到用户点暂停
function restartPreview() {
  if (disposed || !playing.value || !stage) return
  stopLoop()
  if (ensemble.value) {
    pause()
    drawAt(stageT0.value)
    play()
    return
  }
  const t0 = stageT0.value
  clockT0 = t0
  clockStart = performance.now()
  audioStarted = false
  drawAt(t0)
  if (audio) {
    const a = Math.max(0, stageTimeAt(t0))
    try { audio.currentTime = a } catch { /* 元数据未就绪 */ }
    // 音频没回到开头（seek 失败）就交给时钟驱动，避免停在原地不循环
    const after = audio.currentTime + offSec()
    if (Number.isFinite(after) && after < stageT1.value - 0.01) {
      audioStarted = true
      const p = audio.play()
      if (p && typeof p.catch === 'function') p.catch(() => { audioStarted = false })
    }
  }
  rafId = requestAnimationFrame(loop)
}

// 音频先于时间轴播完（T1 含尾奏，比音频长）也要回第一帧继续，不能停住
function onAudioEnded() {
  if (disposed || !playing.value || !stage) return
  if (ensemble.value) {
    if (audition.value) { listenTo(audition.value.ms); return }
    tailPlaying = true
    audioStarted = false
    clockT0 = audio.currentTime
    clockStart = performance.now()
    return
  }
  restartPreview()
}

// The ensemble's original audio stays anchored at video time zero.
// Only the visual stage and its collision cues follow the phase slider.
function songTimeAt(t) { return ensemble.value ? t : stageTimeAt(t) }
function previewTime() {
  if (audioStarted && audio) return ensemble.value ? audio.currentTime : audio.currentTime + offSec()
  return clockT0 + ((performance.now() - clockStart) / 1000) * playbackSpeed.value
}
function loop() {
  if (disposed || !playing.value || !stage) return
  const t = previewTime()
  if (audition.value && stageTimeAt(t) >= audition.value.end) {
    const range = audition.value
    seekTo(range.start + offSec())
    audition.value = range
    return
  }
  if (t >= stageT1.value) {
    restartPreview()
    return
  }
  if (!audioStarted && audio && !tailPlaying) {
    const a = songTimeAt(t)
    if (a >= 0) {
      try { audio.currentTime = a } catch { /* 元数据未就绪 */ }
      audioStarted = true
      audio.play().catch(() => { audioStarted = false })
    }
  }
  drawAt(t)
  const now = performance.now()
  const last = previewFrameSamples.value[previewFrameSamples.value.length - 1]
  if (last === undefined || now - last.t >= 250) {
    const gap = last ? now - last.at : 16.7
    previewFrameSamples.value = [...previewFrameSamples.value, { t: now, at: gap }].slice(-240)
    const measured = measurePreviewFps(previewFrameSamples)
    previewQualityFps.value = measured.fps === null ? null : `${measured.fps} fps`
    if (measured.suggest) previewQualitySuggest.value = true
  }
  rafId = requestAnimationFrame(loop)
}

function exportCancelledError() {
  const err = new Error('导出已取消')
  err.code = EXPORT_CANCELLED
  return err
}

function play() {
  if (!stage || playing.value || exporting.value) return
  if (currentT.value >= stageT1.value - 0.05) drawAt(stageT0.value)
  playing.value = true
  clockT0 = currentT.value
  clockStart = performance.now()
  audioStarted = false
  tailPlaying = !!ensemble.value && currentT.value >= durationMs / 1000
  if (audio && !tailPlaying && (!ensemble.value || currentT.value >= 0)) {
    const a = Math.max(0, songTimeAt(currentT.value))
    try { audio.currentTime = a } catch { /* 忽略 */ }
    audioStarted = true
    audio.play().catch(() => { audioStarted = false })
  }
  startStrikes()
  rafId = requestAnimationFrame(loop)
}

function pause() {
  audition.value = null
  strikes.stop()
  playing.value = false
  stopLoop()
  if (audio) audio.pause()
}

function togglePlay() {
  if (exporting.value || loading.value) return
  if (playing.value) pause()
  else { play(); trackFunnel('play', video.value?.id || '') }
}

function seekTo(value) {
  const t = Number(value)
  if (!Number.isFinite(t) || !stage || exporting.value) return
  const wasPlaying = playing.value
  pause()
  if (audio) {
    const a = Math.max(0, songTimeAt(t))
    try { audio.currentTime = Math.min(a, audio.duration || a) } catch { /* 忽略 */ }
  }
  drawAt(t)
  drawWave()
  if (wasPlaying) play()
}

async function destroyStage() {
  if (stage) { try { stage.dispose() } catch { /* 忽略 */ } stage = null }
}

/** 原始歌词行（过滤空行 + 按时间排序）：行下标要和关卡里的歌词行一一对应，拖拽才有意义 */
function readOriginLines() {
  if (cfg.lyricsOff) { originLines.value = []; return [] }
  const src = (cfg.lyrics?.length ? cfg.lyrics : (song.value?.lyrics?.lines || []))
    .map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') }))
    .filter((l) => l.text.trim())
    .sort((a, b) => a.startMs - b.startMs)
  originLines.value = src
  return src
}

/**
 * 建舞台。先「算」再「建」：
 * 1) 用纯 JS 关卡模块（public/marble-drop/js/level.js，无 three/WebGL）把候选 seed 的「片头镜头横向摆动」算出来
 *    （camShift —— 标题按预卷时刻的镜头位置写在墙上，镜头一开场大幅右移就会把标题推出画面，所以取最小的一版）；
 * 2) 只真建 **1 个** iframe 舞台。
 * 旧做法是每个候选 seed 都真建一次舞台再销毁（每版都要重下 three + 1.5MB 手写体 + 16 张贴纸），线上冷启动 3 版串行 16s；
 * 现在候选放宽到 5 版反而更快，冷启动≈单版耗时。选中的 seed 按「作品 + 歌词句数 + 段落数」记在 localStorage，
 * 复访/重进连比选都跳过。全局相位不在这里做：关卡只按 lineShifts 建一次，相位改在渲染时刻（拖滑杆零延迟）。
 */
const SEED_CACHE_PREFIX = 'mr-drop-seed:'

function readSeedCache(key) {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return 0
    const sd = Number(JSON.parse(raw)?.seed)
    return sd >= 1 && sd <= 5 ? sd : 0
  } catch { return 0 }
}

function writeSeedCache(key, sd, camShift) {
  try { localStorage.setItem(key, JSON.stringify({ seed: sd, camShift: Math.round(camShift * 100) / 100 })) } catch { /* 忽略 */ }
}

// P2-49 布局缓存（跨会话复用，第二收益；确定性是第一收益，不靠缓存兜底）：
// 键同时含「作品 id（无 id 退歌词/时长指纹）+ 句数 + 段数 + 拍数 + 时长 + LEVEL_VERSION + 配置哈希」。
// 配置哈希并入贴纸/立牌清单签名（见 layoutCache.js）：改图只递增 CACHE_VERSION 而 LEVEL_VERSION
// 不变时，清单签名变化会让旧缓存自动失效，不会把旧版号套到新几何上。
// 命中时跳过候选 seed 多版比选，把缓存的入选版号经 plan.lockVersion 传给 buildLevel（只跑那一版，
// generate 的 seed/方向与全量搜索完全一致），保证像素级同布局。换歌词/换作品/改段落/引擎改版立刻失效。
// 键口径单一真相源在 render/layoutCache.js（本地 localStorage 与服务端 drop_layouts 同源）。

function layoutFingerprint(lines, beatN, manifest, pics) {
  const lineText = lines.map((l) => l.text).join('|')
  const shifts = (cfg.lineShifts || []).map((v) => (v ? Math.round(v) : 0)).join(',')
  const edits = (cfg.sections || [])
    .map((e) => (e && e.startSec !== undefined ? `${Math.round(e.startSec)}:${e.wall || ''}:${e.prop || ''}:${e.fx || ''}:${e.rail ?? ''}:${e.density || ''}` : ''))
    .join('|')
  const align = onsets.value.length && cfg.snap ? `a${onsets.value.length}` : ''
  const sig = manifestSignature(manifest, pics)
  // 画风模板会换掉整组道具（外形占位不同）→ 必须进布局缓存键，否则会拿旧模板的入选版号套新道具
  // P2-78：分球策略/球数/禁用声部也改变排布 → 追加进 edits（split/balls 不进键必须红）
  const style = styleKey.value
  const splitPart = splitLayoutSignature(splitBeats.value, selection.value, cfg.disabledBands)
  return { lineCount: lines.length, secCount: (cfg.sections || []).length, beatN, durMs: durationMs, lineText, shifts, edits: `${edits}|style:${style}${splitPart}|camera:${currentCameraMode.value}|material:${currentMaterialMode.value}|instrument:${normalizeInstrument(cfg.instrument)}`, align, sig, style }
}

function readLayoutCache(key) {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const e = JSON.parse(raw)
    return Number.isInteger(e.seed) && Number.isInteger(e.version) ? e : null
  } catch { return null }
}

// 失效原因区分：engine-version（同作品旧引擎版条目）/ song-mismatch（同引擎、歌词或配置变了）/ none（无条目）
function layoutMissReason(ident, levelVer) {
  let sawOtherEngine = false
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (!k || !k.startsWith(`${LAYOUT_CACHE_PREFIX}${ident}:`)) continue
      if (k.includes(`:v${levelVer}:`)) return 'song-mismatch'
      sawOtherEngine = true
    }
  } catch { return 'unavailable' } // 禁用本地存储时仍可建台。
  return sawOtherEngine ? 'engine-version' : 'none'
}

function writeLayoutCache(key, seed, version) {
  try { localStorage.setItem(key, JSON.stringify({ seed, version, at: Date.now() })) } catch { /* 忽略 */ }
}

// P2-53 串行闸：建台（含异步比选/引擎）禁止并发交错——两次 build 交错会出现 stage A + level B 错配。
// 前一次未结束时，后来的意图只记为 pending（取最新一次参数），结束后补跑一次；不丢最后一次重建意图；
// 闸内异常照样在 finally 里释放，不会把后续建台卡死。
let _building = false
let _pendingBuild = false
let _pendingArgs = null

async function buildStage(...args) {
  if (_building) {
    _pendingBuild = true
    _pendingArgs = args
    while (_building) await new Promise((r) => setTimeout(r, 0))
    if (_pendingBuild) {
      _pendingBuild = false
      const pendingArgs = _pendingArgs
      _pendingArgs = null
      return buildStage(...pendingArgs)
    }
    return
  }
  _building = true
  try {
    return await buildStageImpl(...args)
  } finally {
    _building = false
  }
}

async function buildStageImpl(size = PREVIEW, nextSeed = seed.value, { variants = 3, adoptSeed = true, useCache = false, keepVisible = false } = {}) {
  const buildT0 = performance.now()
  const __dropPhase = (window.__dropPhase = [])
  const mark = (label) => __dropPhase.push({ label, at: Math.round(performance.now() - buildT0) })
  mark('start')
  if (!keepVisible) loadingText.value = '正在搭建 3D 舞台…'
  // P2-53 进度状态复位（版次单调不减由 applyProgress 守）
  progress.active = true
  progress.version = 0
  progress.tries = 0
  progress.used = 0
  progress.locked = false
  progress.versionMs = []
  progress.startedAt = performance.now()
  progressLog.length = 0
  startElapsedTimer()
  // 反证开关（默认关闭、零开销）：`?__dropFailOnce=1` 时下一次建台抛一次模拟失败；
  // 仅用于 verify 反证①（失败可恢复 + 重试救回），不进生产路径。
  if (/[?&]__dropFailOnce=1/.test(window.location.search + window.location.hash)) {
    const e = new Error('模拟建台失败（反证开关）')
    e.code = 'MOCK_BUILD_FAIL'
    throw e
  }
  const lines = readOriginLines()
  const rhythm = rhythmCache
  if (!picLib) picLib = await loadPicManifest()
  const manifest = await loadStickerManifest()
  // 长曲（312 拍）一版关卡就上秒，候选 seed 从 5 收到 2–3（v3.39，见 mdPlan.dropVariants）
  // 导出沿用本次预览的分轨，包括分析失败时已展示的普通分球，避免二次分析改变撞点。
  const ensemblePlanData = isClassic.value ? null : (size === EXPORT ? ensemble.value : await prepareEnsemble(lines, rhythm))
  const beatN = ensemblePlanData?.events.length || rhythm?.beats?.length || 0
  // P2-49 布局缓存：先取引擎版本号与指纹键；命中则复用 seed + 入选版号，跳过比选
  const levelVer = await getLevelVersion(renderModeKey.value)
  if (disposed) return
  const fp = layoutFingerprint(lines, beatN, manifest, picLib)
  fp.edits += ensembleSignature(ensemblePlanData, cfg.ensemble.edits)
  const layoutIdent = props.id || song.value?.id || ''
  const layoutKey = layoutCacheKey(fp, levelVer, layoutIdent)
  // 旧 seed 缓存兜底（布局缓存未命中时沿用）：键带「歌词句数 + 段落数」，改歌词/重切段落不套用
  const cacheKey = `${SEED_CACHE_PREFIX}${props.id || ''}:${lines.length}:${(cfg.sections || []).length}:${styleKey.value}:v${levelVer}:${layoutConfigHash(fp, fp.sig)}`
  let layoutEntry = null
  let layoutSource = 'build'
  let layoutMiss = 'none'
  // P2-57 服务端布局缓存读写状态：read/write 独立成败；任何失败都静默回落本地 + 重建，不阻断建台。
  // read 总超时 ≤1200ms（api.layouts.get 自带）；write 超时 ≤2500ms（fire-and-forget）。
  const layoutServer = { read: 'skip', readMs: 0, write: 'skip', writeMs: 0 }
  if (useCache && variants > 1) {
    const localEntry = readLayoutCache(layoutKey)
    if (localEntry) {
      layoutEntry = localEntry
      layoutSource = 'local-cache'
    } else {
      layoutMiss = layoutMissReason(fpIdent(fp, layoutIdent), levelVer)
    }
    // 本地未命中 → 服务端读：命中锁版；失败/超时/非 2xx 一律当未命中，继续原比选流程。
    if (!layoutEntry) {
      const srvT0 = performance.now()
      try {
        const res = await api.layouts.get(layoutKey, layoutIdent)
        layoutServer.readMs = Math.round(performance.now() - srvT0)
        if (res?.ok && res?.hit && res.entry) {
          layoutEntry = res.entry
          layoutSource = 'server-cache'
          layoutServer.read = 'hit'
        } else {
          layoutServer.read = 'miss'
        }
      } catch (err) {
        layoutServer.read = 'fail'
        layoutServer.readMs = Math.round(performance.now() - srvT0)
        console.warn('[layout] 服务端布局缓存读取失败（回落本地重建）：', err?.message || err)
      }
    }
  }
  const cached = !layoutEntry && useCache && variants > 1 ? readSeedCache(cacheKey) : 0
  const startSeed = layoutEntry ? layoutEntry.seed : cached || nextSeed
  const count = layoutEntry || cached ? 1 : dropVariants(beatN, Math.max(1, Math.min(variants, 5)))
  const cands = Array.from({ length: count }, (_, i) => ((startSeed - 1 + i) % 5) + 1)
  const makeData = (sd) => planBuilder.value({
    ensemble: ensemblePlanData,
    title: title.value,
    artist: song.value?.artist || '',
    durationMs, lines, rhythm, seed: sd, pics: picLib,
    offsetMs: 0,
    lineShifts: cfg.lineShifts,
    align: onsets.value.length && cfg.snap ? { onsets: onsets.value, maxShiftMs: SNAP_MS, snap: true } : null,
    sectionEdits: cfg.sections,
    style: styleKey.value,
    camera: cfg.camera, material: cfg.material, instrument: cfg.instrument, scene: cfg.scene,
    chain: cfg.chain, musicAmbient: cfg.musicAmbient, introOutro: cfg.introOutro,
    ballIdentity: cfg.ballIdentity,
    split: splitEffective.value, balls: cfg.balls,
    bandInfo: bandInfo.value, disabledBands: cfg.disabledBands,
  })
  // 纯数学比选（短曲几毫秒级、长曲用粗预算几秒）；失败（老浏览器/取不到模块）就退化成直接建第一版
  let picked = null
  let pickMs = 0
  if (count > 1) {
    loadingText.value = '正在比选镜头最稳的一版…'
    const pickT0 = performance.now()
    mark('pick-start')
    picked = await pickBestSeed({ makeData, seeds: cands, manifest, budget: dropTries(beatN, { pick: true }), renderMode: renderModeKey.value })
    pickMs = Math.round(performance.now() - pickT0)
    mark('pick-done')
    if (disposed) return
  }
  const data = picked?.data || makeData(picked?.seed || cands[0])
  // 布局缓存命中（本地 / 服务端）：锁定缓存的入选版号（generate  seed/方向与全量搜索一致），只跑那一版
  if (layoutEntry) {
    data.plan.lockVersion = layoutEntry.version
  }
  if (!keepVisible) loadingText.value = '正在搭建 3D 舞台…'
  // v3.117 / P0-1：后台对位重建时保留旧舞台继续可见/可播，新舞台就绪后再原子切换，避免整屏遮罩闪第二次
  if (!keepVisible) await destroyStage()
  const stageClock = performance.now()
  mark('stage-start')
  const s = await DropStage.create({
    plan: data.plan, beats: data.beats, lyrics: data.lyrics, manifest, pics: data.pics,
    w: size.w, h: size.h, shadowSize: size.shadow,
    // A/B 诊断：#/drop/:id?stickerAll=1 强制旧行为（贴纸全解后才首帧），用于同帧像素对比
    stickerAll: /[?&]stickerAll=1(?:&|$)/.test(window.location.hash),
    // P2-39 剖析：?profile=1 打开引擎内分段计时（默认关闭）
    profile: /[?&]profile=1(?:&|$)/.test(window.location.search + window.location.hash),
    // P2-53 逐版进度回调（引擎真值；通道异常静默降级）
    onProgress: applyProgress,
    // E-21 预览画质：只改预览开销，导出重建仍用满档。
    quality: previewQualityPlan(previewQuality.value),
    // 效果模式：classic 走 v1 经典引擎，multi 走多球引擎
    renderMode: renderModeKey.value,
  })
  const stageMs = Math.round(performance.now() - stageClock)
  mark('stage-done')
  if (disposed) { s.dispose(); return }
  if (!isClassic.value) {
    try {
      assertEnsembleStage(data.plan, s.host.info, levelVer)
    } catch (err) {
      s.dispose()
      throw err
    }
  }
  const best = s
  const bestData = data
  if (count > 1) writeSeedCache(cacheKey, bestData.plan.seed, best.camShift)
  // 首建（非命中）把 seed + 入选版号写入布局缓存；命中条目不回写（避免覆盖已锁定结论）
  const layoutVersion = best.levelBuild?.version ?? null
  if (layoutSource === 'build' && Number.isInteger(layoutVersion)) {
    writeLayoutCache(layoutKey, bestData.plan.seed, layoutVersion)
    // P2-57 服务端落盘：fire-and-forget（超时 ≤2500ms）；失败只记 write='fail'，不冒泡到建台/进度条/导出
    const srvWt0 = performance.now()
    api.layouts.put({
      key: layoutKey, videoId: layoutIdent,
      seed: bestData.plan.seed, version: layoutVersion, levelVersion: levelVer,
      configHash: layoutConfigHash(fp, fp.sig), hits: best.hits,
      violations: best.violations ?? null, buildMs: Math.round(performance.now() - buildT0),
    }).then(() => { layoutServer.write = 'ok' })
      .catch((err) => { layoutServer.write = 'fail'; console.warn('[layout] 服务端布局缓存写入失败（已忽略）：', err?.message || err) })
      .finally(() => { layoutServer.writeMs = Math.round(performance.now() - srvWt0) })
  }
  const prevStage = stage
  stage = best
  ensemble.value = bestData.plan.ensemble || null
  if (keepVisible && playing.value) startStrikes()
  if (keepVisible && prevStage && prevStage !== best) { try { prevStage.dispose() } catch { /* 忽略 */ } }
  progress.active = false
  stopElapsedTimer()
  if (adoptSeed) seed.value = bestData.plan.seed
  sections.value = summarizeSections(bestData.plan)
  beatsCount.value = bestData.beats?.beats?.length || 0
  alignStats.value = bestData.alignStats
  // 旧配置（v3.23 按数组下标存）升级成时间锚点：之后段落被重切也不会把手调好的墙色串到别的段
  if (cfg.sections.some((e) => e && e.startSec === undefined)) {
    cfg.sections = cfg.sections.map((e, i) => {
      const sec = sections.value[i]
      if (!e || e.startSec !== undefined || !sec) return e
      return { ...e, startSec: sec.t }
    })
  }
  stageT0.value = best.T0
  stageT1.value = best.T1
  applyStructureDetection()
  applyDiagnosticTimeline()
  applyPreviewQualityAuto()
  if (canvasEl.value && !ctx) ctx = canvasEl.value.getContext('2d')
  if (canvasEl.value) { canvasEl.value.width = EXPORT.w; canvasEl.value.height = EXPORT.h }
  const resumeT = keepVisible ? Math.max(best.T0, Math.min(best.T1 - 0.05, currentT.value)) : best.T0
  drawAt(resumeT)
  drawWave()
  // 诊断/巡检用（与 __editorTiming 同口径）：visitor 可在控制台核对关卡统计
  if (typeof window !== 'undefined') {
    window.__dropBuildSeq = (window.__dropBuildSeq || 0) + 1
    window.__dropData = import.meta.env.DEV ? bestData : undefined
    // v3.53 贴纸预取对照：预测主题 vs 实际主题，浪费主题与字节进 __dropTiming.prefetch
    const preRec = window.__prefetchStickers || null
    // 实际集合 A = 引擎真正落位贴纸归属的主题（与 scene.js 整包分组同口径：file 路径 icons/<theme>/…）
    const preActual = [...new Set(best.stickerFiles.map((f) => (f.match(/^icons\/([^/]+)\//) || [])[1]).filter(Boolean))]
    // 身份 key 对齐 enginePrefetch.recordKey：先 song id，缺 id 退歌词句数 + 总长 + 时长指纹；
    // key 不匹配说明是上一首的残留记录，不得采纳（predicted/bytes 归错，wastedBytes 统计就脏了）
    const preLines = bestData.lyrics?.lines || []
    const preFp = `fp:${preLines.length}:${preLines.map((l) => l?.text || '').join('').length}:${durationMs}`
    const preKey = song.value?.id ? `song:${song.value.id}` : preFp
    const preMatched = !!(preRec && preRec.key === preKey)
    const prePredicted = preMatched ? (preRec?.predicted || []) : []
    const preHit = prePredicted.filter((t) => preActual.includes(t))
    const preWasted = prePredicted.filter((t) => !preActual.includes(t))
    const preWastedBytes = preWasted.reduce((a, t) => a + (preRec?.bytes?.[t] || 0), 0)
    const preRecordStatus = !preRec ? 'none' : preMatched ? 'matched' : 'stale'
    window.__dropTiming = {
      seed: bestData.plan.seed, beats: bestData.beats.beats.length, grid: bestData.beats.grid.length,
      bpm: Math.round(bestData.beats.bpm * 10) / 10, hits: best.hits, secs: best.secs,
      T0: best.T0, T1: best.T1, camShift: Math.round(best.camShift * 100) / 100,
      sections: bestData.plan.sections.length, lyrics: bestData.lyrics?.lines?.length || 0,
      lyricTexts: (bestData.lyrics?.lines || []).map((l) => String(l?.text || '')),
      lyricsSource: lyricsSource.value, lyricsOff: cfg.lyricsOff, lyricsFit: lyricsFit.value ? { ...lyricsFit.value } : null,
      lyricsStyle: cfg.autoStyle,
      size: `${size.w}x${size.h}`, buildSeq: window.__dropBuildSeq,
      renderMode: renderModeKey.value, levelVersion: levelVer,
      offsetMs: offMs(), snapped: bestData.alignStats?.snapped || 0,
      onsets: onsets.value.length, lineShifts: (cfg.lineShifts || []).filter((v) => v).length,
      snap: cfg.snap, lowConfidence: bestData.alignStats?.lowConfidence || 0,
      onsetsSource: onsetsSource.value, analyzeVocalMs: analyzeVocalMs.value,
      audioFetches: audioFetches.value, peaks: wavePeaks?.cols || 0,
      sectionEdits: (cfg.sections || []).filter((e) => e && e.startSec !== undefined).length,
      lostEdits: lostEdits.value.length,
      buildMs: Math.round(performance.now() - buildT0),
      // 建台耗时拆开：pickMs = 候选 seed 比选（纯数学），stageMs = iframe 真建（three + 关卡 tries）
      // 长曲慢时先看这两项，别再把「比选」和「真建」混成一个数（v3.39）
      pickMs, stageMs,
      // 关卡内部：版本预算 / 实际跑了几版 / 单版耗时 / 违规数（长曲排得下排不下看 violations）
      levelBuild: best.levelBuild || null, violations: best.violations ?? null,
      // P2-39 分段剖析（?profile=1）：buildLevel / Stage 构造 / setLevel 几何·字体·贴纸等待
      profile: best.profile || null,
      // v3.58 默认轻量埋点：stageMs 拆 iframeBoot/libParse/glInit/levelBuild/setLevel/other（残差落 other）
      stage: best.stage || null,
      // 贴纸两级解码诊断（v3.50）：awaitedDecodes/deferred/firstFrameMs/allMs
      stickers: best.stickersTiming || null,
      seedFromCache: !!cached,
      // P2-49 布局缓存诊断：命中来源 / 键 / 缓存版号 / 未命中原因（engine-version|song-mismatch|none）
      // P2-57 layoutSource: build | local-cache | server-cache；layoutServer 记录服务端读写成败与耗时
      layoutSource, layoutCacheKey: layoutSource === 'build' ? null : layoutKey,
      layoutVersion, layoutUsed: layoutSource === 'local-cache' || layoutSource === 'server-cache' ? 'hit' : layoutMiss,
      layoutMissReason: layoutMiss,
      layoutServer, // P2-57 观测：放同一对象引用，PUT promise 后续 then/finally 的写状态能被巡检读到（避免永远快照成 skip）
      pick: picked?.all || null,
      // R8 迁移（v3.36）：节拍缓存命中与就位耗时就写在默认路径上，巡检不必再绕旧版编排台
      rhythmSource: rhythmFrom.value,
      rhythmResolveMs: rhythmResolveMs.value,
      setupAt: Math.round(setupAt),
      rhythmResolvedAt: rhythmResolvedAt ? Math.round(rhythmResolvedAt) : 0,
      // v3.53 贴纸整包预取诊断：predicted/actual/hit/wasted/wastedBytes/fetchedAt/record/predictedDurationMs
      prefetch: { record: preRecordStatus, predicted: prePredicted, actual: preActual, hitThemes: preHit, wastedThemes: preWasted, wastedBytes: preWastedBytes, fetchedAt: preRec?.at || 0, predictedDurationMs: preRec?.predictedDurationMs || 0 },
      // P2-78 多球分球观测（既有字段不动）：balls/ballsAuto/split/bandsShare/bandFlipRate/perBall[]
      ensemble: best.ensemble, ensembleAnalysis: ensembleTiming,
      balls: best.ballCount || 1,
      ballsAuto: ballsAuto.value,
      split: bestData.plan.split || 'count',
      bandsSource: bandStatus.value,
      uniformFallback: bestData.beats.uniformFallback,
      splitFallback: splitFallback.value,
      bandsMs: bandMs.value,
      bandsShare: (best.balls || []).map((b) => {
        const m = bestData.plan.split === 'bands' ? bandInfo.value?.bands[b.band] : null
        return { band: b.band, name: b.name, share: m?.share ?? null, melody: !!b.melody }
      }),
      bandFlipRate: bandInfo.value?.flipRate ?? null,
      perBall: (best.balls || []).map((b) => ({
        id: b.id, band: b.band, name: b.name, color: b.color, radius: b.radius,
        melody: !!b.melody, hits: b.hits,
      })),
    }
    window.__dropAuto = () => ({ report: autoAlign.report, ab: autoAlign.ab, abRuns: autoAlign.abRuns })
    // DEV 探针钩子：并发反证用，直接走串行闸（生产产物里此分支按 DEV 裁剪）
    if (import.meta.env.DEV) window.__dropBuildStage = (...a) => buildStage(...a)
    // P2-53 进度序列（verify:drop 核对版次单调不减 / N 真值 / 无 NaN）
    window.__dropProgress = () => ({ log: progressLog.map(x => ({ ...x })), tries: progress.tries, version: progress.version, locked: progress.locked })
    window.__dropReport = () => (exportReport.value ? JSON.parse(JSON.stringify({
      verdict: exportReport.value.verdict, issues: exportReport.value.issues,
      json: exportReport.value.json, markdown: exportReport.value.markdown,
    })) : null)
    // P2-58 导出观测：证明编码/上传各跑了几次（重试只补上传时 encodeRuns 不变）
    window.__dropExport = () => JSON.parse(JSON.stringify({
      ...exportObs, elapsedSec: exportElapsed.value, uploadMode: exportUploadMode.value,
      error: { title: exportError.title, reason: exportError.reason, kind: exportError.kind, retryUpload: exportError.retryUpload, refundable: exportError.refundable, refunded: exportError.refunded, heldAmount: exportError.heldAmount },
      hold: { amount: heldAmount.value, attemptId: activeHoldAttempt || null },
    }))
    // DEV 诊断：导出按钮禁用归因（排障 / 质量回归用，不进构建产物）
    if (import.meta.env.DEV) window.__dropBtnState = () => JSON.parse(JSON.stringify({
      hasStage: !!stage,
      loading: loading.value,
      exporting: exporting.value,
      silentBuilding: silentBuilding.value,
      _building,
      frostOk: frostGuard.value.ok,
      frostReason: frostGuard.value.ok ? null : (frostGuard.value.verdict?.reason || frostGuard.value.verdict?.suggestion || null),
      exportDisabled: exportDisabled.value,
      vocalStatus: vocalStatus.value,
      buildSeq: window.__dropTiming?.buildSeq ?? null,
    }))
    // DEV 诊断：导出状态三态输入（审计 E-17 撤销回归定位：改前/改后/撤销/重建完成四次指纹比对）
    if (import.meta.env.DEV) window.__dropFp = () => ({
      exported: video.value?.config?.exportFingerprint || '',
      current: exportFingerprint.value,
      state: exportState.value.key,
    })
    // DEV 诊断：当前编排快照（与 snapshotDrop 同口径，供 Node 侧重算指纹视图 diff）
    if (import.meta.env.DEV) window.__dropSnap = () => JSON.parse(JSON.stringify(snapshotDrop()))
    // DEV 诊断：当前编辑配置快照（排障 / 测试用，不进构建产物）
    if (import.meta.env.DEV) window.__dropCfg = () => JSON.parse(JSON.stringify({
      offsetMs: cfg.offsetMs, snap: cfg.snap, lineShifts: cfg.lineShifts,
      lyricsCount: cfg.lyrics ? cfg.lyrics.length : null, sections: cfg.sections, style: cfg.style,
      split: cfg.split, balls: cfg.balls, disabledBands: cfg.disabledBands, ensemble: cfg.ensemble,
      onsetsSource: onsetsSource.value,
    }))
  }
}

/** 校准类的改动（逐句拖拽 / 分段编辑 / 吸附开关）要重建关卡：合并成一次，避免连点连建 */
let rebuildOpts = {}
function scheduleRebuild(delay = 260, opts = {}) {
  if (rebuildTimer) clearTimeout(rebuildTimer)
  rebuildOpts = opts || {}
  rebuildTimer = setTimeout(() => { rebuildTimer = 0; rebuildLevel(rebuildOpts) }, delay)
}

async function rebuildLevel({ silent = false } = {}) {
  if (exporting.value || !stage) return
  const wasPlaying = playing.value
  const before = currentT.value
  if (!silent) {
    pause()
    loading.value = true
    loadingText.value = '正在按新的对位重建…'
  } else {
    silentBuilding.value = true
  }
  try {
    // silent：不拉遮罩、不暂停音频；旧舞台保持可见可播，新舞台就绪后原子替换（v3.117 / P0-1）
    await buildStage(PREVIEW, seed.value, { variants: 1, adoptSeed: false, keepVisible: silent })
    if (!silent && ensemble.value) drawAt(Math.max(stageT0.value, Math.min(before, stageT1.value)))
    precheck.at = 0
  } catch (err) {
    progress.active = false
    stopElapsedTimer()
    if (!stage) failStage(err, failContext())
    else if (silent) console.warn('[drop] 后台对位重建失败（保留旧舞台）', err)
    else toast(`重建失败：${friendlyError(err)}`, 'error')
  } finally {
    if (!silent) {
      loading.value = false
      if (wasPlaying && stage) play()
    } else {
      silentBuilding.value = false
    }
  }
}

// ── 人声分析（中置声道 + 1–4kHz 强起音）──────────────────────────
// v3.117 / P0-1：首建前先同步装入缓存起音表（songs.onsets_json，零网络/零 FFT），
// 让第一次建台就带吸附，后台分析命中缓存后不再触发第二次整屏重建遮罩。
function primeCachedOnsets() {
  const cached = onsetsFromPayload(song.value?.onsets)
  if (!cached?.onsets?.length) return false
  onsets.value = cached.onsets
  if (cached.peaks?.cols) wavePeaks = cached.peaks
  onsetsSource.value = 'cache'
  analyzeVocalMs.value = 0
  vocalStatus.value = 'ready'
  return true
}
let vocalTask = null
function analyzeVocalTrack() {
  if (!vocalTask) vocalTask = runVocalAnalysis().finally(() => { vocalTask = null })
  return vocalTask
}

async function runVocalAnalysis() {
  if (vocalStatus.value === 'analyzing') return onsets.value
  // ① 缓存优先：songs.onsets_json（起音表 + 量化波形缩略）命中就直接用，既不下载整段音频也不跑 FFT
  const cached = onsetsFromPayload(song.value?.onsets)
  if (cached?.onsets?.length) {
    applyOnsets(cached.onsets, cached.peaks, 'cache', 0)
    return onsets.value
  }
  if (!song.value?.audioUrl) return onsets.value
  vocalStatus.value = 'analyzing'
  const t0 = performance.now()
  try {
    audioFetches.value++
    const bytes = await fetchAudioBytes(song.value)
    const buf = await decodeAudioBuffer(bytes)
    const peaks = peakEnvelope(buf, 1400)
    const res = analyzeVocal(buf)
    if (!res.onsets?.length) { vocalStatus.value = 'failed'; return onsets.value }
    applyOnsets(res.onsets, peaks, 'computed', Math.round(performance.now() - t0))
    // 尽力回写缓存（下次打开免分析、跨设备一致；失败静默，不影响当前会话）
    const payload = onsetsPayload(res.onsets, peaks)
    if (payload && song.value?.id) api.songs.onsets(song.value.id, payload).catch(() => { /* 忽略 */ })
  } catch (err) {
    console.warn('[drop] 人声分析失败', err)
    vocalStatus.value = 'failed'
  }
  return onsets.value
}

/** 拿到起音表后的收尾：波形缩略、建议相位（用未吸附的时间轴估）、必要时按吸附重建一次 */
function applyOnsets(list, peaks, source, ms) {
  onsets.value = list
  onsetsSource.value = source
  analyzeVocalMs.value = ms
  if (peaks?.cols) wavePeaks = peaks
  vocalStatus.value = list.length ? 'ready' : 'failed'
  // 注意要拿「没吸附过」的时间轴来估：吸附已经把每个字拽到起音上了，再估就是 0，
  // 而真正要修的是「整句系统性偏早/偏晚」这件事（超过 ±80ms 的那部分吸附管不到）。
  const built = planBuilder.value({
    title: title.value, artist: song.value?.artist || '', durationMs,
    lines: originLines.value, rhythm: rhythmCache, seed: seed.value, pics: picLib,
    offsetMs: 0, lineShifts: cfg.lineShifts, align: null, sectionEdits: cfg.sections, style: styleKey.value,
    split: splitEffective.value, balls: cfg.balls, bandInfo: bandInfo.value, disabledBands: cfg.disabledBands,
  })
  const est = estimateGlobalOffset(built.lyrics?.lines || [], onsets.value, { maxMs: MAX_SHIFT_MS })
  suggested.value = est.offsetMs
  drawWave()
  // 首次拿到起音：如果用户开着吸附、还没手动调过，就按人声吸附重建一次
  if (cfg.snap && onsets.value.length && !alignStats.value) scheduleRebuild(80, { silent: true })
}

// ── 波形校准台 ────────────────────────────────────────────────────
let waveRaf = 0
function scheduleWave() {
  if (waveRaf) return
  waveRaf = requestAnimationFrame(() => { waveRaf = 0; drawWave() })
}

/** 每句的当前落点（秒，视频时间）：原时间 + 逐句微调 + 全局相位 */
function lineTimes() {
  return originLines.value.map((l, i) => (l.startMs + (Number(cfg.lineShifts[i]) || 0)) / 1000 + offSec())
}

function drawWave() {
  const c = waveEl.value
  if (!c || !c.clientWidth) return
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const w = Math.max(200, Math.round(c.clientWidth))
  const h = Math.max(64, Math.round(c.clientHeight || 92))
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr)
    c.height = Math.round(h * dpr)
  }
  const g = c.getContext('2d')
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.clearRect(0, 0, w, h)
  const t0 = stageT0.value
  const span = Math.max(0.001, stageT1.value - t0)
  const xOf = (t) => ((t - t0) / span) * w
  const mid = h / 2

  // 底：卡片色
  g.fillStyle = 'rgba(255,255,255,.04)'
  g.fillRect(0, 0, w, h)

  // 段落分界（编辑过的段标一条亮线）
  for (const s of sections.value) {
    const x = xOf(s.t + offSec())
    if (x < 0 || x > w) continue
    g.strokeStyle = s.auto ? 'rgba(255,255,255,.12)' : 'rgba(143,212,255,.45)'
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke()
  }

  // 波形（中置声道峰值）
  if (wavePeaks?.cols) {
    const dur = Math.max(0.001, durationMs / 1000)
    g.fillStyle = 'rgba(183,154,255,.55)'
    for (let px = 0; px < w; px++) {
      const t = t0 + (px / w) * span + (ensemble.value ? 0 : offSec())
      if (t < 0 || t > dur) continue
      const ci = Math.min(wavePeaks.cols - 1, Math.floor((t / dur) * wavePeaks.cols))
      const lo = wavePeaks.min[ci]
      const hi = wavePeaks.max[ci]
      const y0 = mid - hi * (mid * 0.92)
      const y1 = mid - lo * (mid * 0.92)
      g.fillRect(px, y0, 1, Math.max(1, y1 - y0))
    }
  } else {
    g.strokeStyle = 'rgba(255,255,255,.18)'
    g.beginPath(); g.moveTo(0, mid); g.lineTo(w, mid); g.stroke()
  }

  // 人声起音（细刻度）：看得出「字该落在哪」
  if (onsets.value.length) {
    g.strokeStyle = 'rgba(255,214,138,.30)'
    for (const o of onsets.value) {
      const x = xOf(o.t + (ensemble.value ? 0 : offSec()))
      if (x < 0 || x > w) continue
      g.beginPath(); g.moveTo(x, mid + mid * 0.5); g.lineTo(x, mid + mid * 0.62); g.stroke()
    }
  }

  // 低置信度吸附：弱起音 / 贴着窗口边缘吸上的字，用琥珀点标出来（可能吸偏，值得肉眼复核）
  const lows = alignStats.value?.lowUnits || []
  if (lows.length) {
    g.fillStyle = 'rgba(255,176,102,.9)'
    for (const u of lows) {
      const x = xOf(u.t + offSec())
      if (x < 0 || x > w) continue
      g.beginPath(); g.arc(x, mid - 6, 2.4, 0, Math.PI * 2); g.fill()
    }
  }

  // 逐句标记（可拖）
  const times = lineTimes()
  times.forEach((t, i) => {
    const x = xOf(t)
    if (x < -2 || x > w + 2) return
    const active = dragging.idx === i
    g.strokeStyle = active ? '#8fd4ff' : 'rgba(255,255,255,.62)'
    g.lineWidth = active ? 2 : 1
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke()
    g.fillStyle = active ? '#8fd4ff' : 'rgba(255,255,255,.75)'
    g.beginPath(); g.arc(x, 7, active ? 4 : 3, 0, Math.PI * 2); g.fill()
    g.fillStyle = 'rgba(255,255,255,.5)'
    g.font = '9px ui-sans-serif, system-ui'
    g.fillText(String(i + 1), x + 3, h - 4)
  })
  g.lineWidth = 1

  // 播放头
  const px = xOf(currentT.value)
  g.strokeStyle = '#ffd68a'
  g.beginPath(); g.moveTo(px, 0); g.lineTo(px, h); g.stroke()
}

function canvasX(ev) {
  const r = waveEl.value.getBoundingClientRect()
  return Math.max(0, Math.min(1, (ev.clientX - r.left) / Math.max(1, r.width)))
}
function timeAtX(ev) {
  return stageT0.value + canvasX(ev) * Math.max(0.001, stageT1.value - stageT0.value)
}

function onWaveDown(ev) {
  if (!stage || loading.value || exporting.value) return
  const x = canvasX(ev)
  const times = lineTimes()
  let best = -1
  let bd = 10 / Math.max(1, waveEl.value.clientWidth)
  times.forEach((t, i) => {
    const d = Math.abs((t - stageT0.value) / Math.max(0.001, stageT1.value - stageT0.value) - x)
    if (d < bd) { bd = d; best = i }
  })
  try { waveEl.value.setPointerCapture(ev.pointerId) } catch { /* 忽略 */ }
  if (best >= 0) {
    pause()
    dragging = { idx: best, active: true }
    drawWave()
  } else {
    dragging = { idx: -1, active: false }
    seekTo(timeAtX(ev))
  }
}

function onWaveMove(ev) {
  if (!dragging.active) return
  const i = dragging.idx
  const origin = originLines.value[i]
  if (!origin) return
  const t = timeAtX(ev)
  cfg.lineShifts[i] = Math.round(t * 1000 - origin.startMs - offMs())
  drawWave()
}

function onWaveUp() {
  if (dragging.active) {
    dragging = { idx: -1, active: false }
    scheduleRebuild(120)
  }
}

function resetLineShifts() {
  cfg.lineShifts = []
  scheduleRebuild(0)
}

watch(() => cfg.offsetMs, () => {
  if (ensemble.value && playing.value) startStrikes()
})

function applySuggested() {
  if (suggested.value === null) return
  cfg.offsetMs = Math.max(-MAX_SHIFT_MS, Math.min(MAX_SHIFT_MS, suggested.value))
  drawWave()
}

function onOffsetChange(ev) {
  if (exporting.value) return
  const v = Number(ev.target.value) || 0
  cfg.offsetMs = v
  if (typeof window !== 'undefined' && window.__dropTiming) window.__dropTiming.offsetMs = v
  if (stage) drawAt(currentT.value)
  drawWave()
}

function onOffsetChangeValue(v) {
  if (exporting.value) return
  cfg.offsetMs = Number(v) || 0
  if (typeof window !== 'undefined' && window.__dropTiming) window.__dropTiming.offsetMs = cfg.offsetMs
  if (stage) drawAt(currentT.value)
  drawWave()
}

function onSnapToggle(v) {
  cfg.snap = !!v
  scheduleRebuild(0)
}

function bindWaveEl(el) {
  waveEl.value = el
}
// ── 一键自动对位（歌词 → 起音 → 相位 → 吸附 → 预检）+ A/B 试听 ──────
/**
 * 把原来要手动点五步的流程收成一个按钮：
 *   ① 没有逐句同步歌词 → lrclib 找一条带时间轴的（找不到就沿用现有歌词，不打断）
 *   ② 没有起音表 → 现场分析（或命中 songs.onsets_json 缓存）
 *   ③ 用「未吸附」的时间轴估全局相位并套用（超过 ±80ms 的系统性偏差只能靠相位修）
 *   ④ 打开逐字吸附并重建关卡
 *   ⑤ 跑一遍抽帧预检，把「相位 / 吸附 / 低置信 / 空白帧 / 首尾差 / 用时」写进报告
 */
async function runAutoAlign() {
  if (autoAlign.running || !stage || exporting.value) return
  autoAlign.running = true
  autoAlign.report = null
  autoAlign.prevOffsetMs = offMs()
  const t0 = performance.now()
  const notes = []
  try {
    if (!cfg.lyrics?.length) {
      try {
        const list = await searchLrclib({ title: title.value, artist: song.value?.artist || '', durationMs })
        const best = list.find((r) => r.synced)
        if (best) {
          const { lines } = linesFromResult(best)
          const raw = (lines || []).map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') })).filter((l) => l.text.trim())
          if (raw.length) {
            const fitted = fitLyricsToGuard({ durationMs, lines: raw, rhythm: rhythmCache })
            cfg.lyrics = fitted.ok && fitted.changed ? fitted.lines : raw
            cfg.lineShifts = []
            cfg.lyricsOff = false
            lyricsSource.value = 'lrclib'
            if (fitted.ok && fitted.changed) {
              setLyricsFitMeta(fitted)
              notes.push(`lrclib 取到 ${raw.length} 句，自动精简为 ${fitted.lines.length} 句 / ${fitted.keptChars} 字`)
            } else {
              lyricsFit.value = null
              notes.push(`lrclib 取到 ${cfg.lyrics.length} 句同步歌词`)
            }
            readOriginLines()
          }
        } else notes.push('lrclib 没有同步歌词，沿用现有歌词')
      } catch { notes.push('lrclib 不可用，沿用现有歌词') }
    }
    if (!onsets.value.length) {
      await analyzeVocalTrack()
      notes.push(onsetsSource.value === 'cache' ? '起音命中缓存' : '起音现场分析')
    }
    const target = suggested.value === null ? 0 : suggested.value
    cfg.offsetMs = Math.max(-MAX_SHIFT_MS, Math.min(MAX_SHIFT_MS, target))
    cfg.snap = true
    await rebuildLevel()
    const pc = await runPrecheck({ quiet: true })
    autoAlign.report = {
      at: Date.now(),
      offsetMs: offMs(), prevOffsetMs: autoAlign.prevOffsetMs,
      snapped: alignStats.value?.snapped || 0, total: alignStats.value?.total || 0,
      meanShiftMs: alignStats.value?.meanShiftMs || 0, maxShiftMs: alignStats.value?.maxShiftMs || 0,
      lowConfidence: alignStats.value?.lowConfidence || 0,
      blank: pc ? pc.items.filter((i) => i.blank).length : 0,
      loopDiff: pc?.loopDiff ?? null,
      onsetsSource: onsetsSource.value, analyzeVocalMs: analyzeVocalMs.value,
      tookMs: Math.round(performance.now() - t0), notes,
    }
    toast(`自动对位完成：相位 ${signed(offMs())} · 吸附 ${autoAlign.report.snapped}/${autoAlign.report.total} 字`, 'success')
  } catch (err) {
    toast(`自动对位失败：${friendlyError(err)}`, 'error')
  } finally {
    autoAlign.running = false
  }
}

/** A/B 试听：同一段先按「原相位」播一遍、再按「对齐后相位」播一遍，人耳判断有没有变准。
 *  相位只改渲染时刻、不重建关卡，所以这里可以边播边切，几乎零开销。 */
async function playAB() {
  const r = autoAlign.report
  if (!r || autoAlign.ab || !stage) return
  autoAlign.ab = true
  const start = Math.max(stageT0.value + 0.05, lineTimes()[0] ?? stageT0.value + 0.05)
  const seg = 1.8
  try {
    for (const ms of [r.prevOffsetMs, r.offsetMs]) {
      cfg.offsetMs = ms
      drawWave()
      seekTo(start)
      play()
      await new Promise((res) => setTimeout(res, seg * 1000))
      pause()
    }
  } finally {
    cfg.offsetMs = r.offsetMs
    autoAlign.abRuns++
    autoAlign.ab = false
    drawWave()
  }
}

// ── 歌词导入 ──────────────────────────────────────────────────────
async function openLyrics() {
  lyricPanel.open = !lyricPanel.open
  if (lyricPanel.open && !lyricPanel.query) lyricPanel.query = title.value || song.value?.title || ''
}

async function doSearch() {
  const q = lyricPanel.query.trim()
  if (!q) return
  lyricPanel.busy = true
  lyricPanel.err = ''
  lyricPanel.results = []
  try {
    const list = await searchLrclib({
      title: q, artist: song.value?.artist || '', durationMs,
    })
    lyricPanel.results = list
    if (!list.length) lyricPanel.err = 'lrclib 没找到这首歌的歌词，可以试试只留歌名，或直接粘贴 LRC。'
  } catch (err) {
    lyricPanel.err = `检索失败：${friendlyError(err)}（可直接粘贴 LRC/SRT/VTT）`
  } finally {
    lyricPanel.busy = false
  }
}

async function applyResult(item) {
  const { lines } = linesFromResult(item)
  if (!lines?.length) { toast('这首歌没有可用歌词', 'error'); return }
  applyImported(lines, 'lrclib')
}

async function applyImported(lines, from = 'import') {
  const raw = lines.map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') })).filter((l) => l.text.trim())
  const fitted = fitLyricsToGuard({ durationMs, lines: raw, rhythm: rhythmCache })
  // 曲长等硬范围救不回时仍套用原文（由守卫卡说明原因）；字数/句长/节奏可修时自动适配，不让用户卡在 E_TOTAL_CHARS
  cfg.lyrics = fitted.ok && fitted.changed ? fitted.lines.map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') })) : raw
  cfg.lineShifts = []
  cfg.lyricsOff = false
  lyricsSource.value = from
  if (fitted.ok && fitted.changed) {
    rememberOriginalLyrics(raw)
    setLyricsFitMeta(fitted)
  } else lyricsFit.value = null
  lyricPanel.open = false
  lyricPanel.text = ''
  readOriginLines()
  const fromLabel = from === 'lrclib' ? 'lrclib 同步歌词' : from === 'auto' ? '自动生成歌词' : '本地导入'
  if (fitted.ok && fitted.changed) toast(`已套用 ${fromLabel}并自动精简：${fitSummary(fitted)}`, 'success')
  else toast(`已套用 ${cfg.lyrics.length} 句歌词（${fromLabel}）`, 'success')
  await rebuildLevel()
}

function importPasted() {
  const text = lyricPanel.text.trim()
  if (!text) return
  try {
    const r = parseLyricsAny(text)
    if (!r.lines?.length) throw new Error('没有解析出歌词行')
    applyImported(r.lines, 'import')
  } catch (err) {
    lyricPanel.err = `解析失败：${friendlyError(err)}`
  }
}

function onLyricFile(ev) {
  const file = ev.target.files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    lyricPanel.text = String(reader.result || '')
    importPasted()
  }
  reader.readAsText(file, 'utf-8')
  ev.target.value = ''
}

async function clearLyrics() {
  cfg.lyrics = null
  cfg.lineShifts = []
  cfg.lyricsOff = false
  lyricsSource.value = 'song'
  lyricsFit.value = null
  lyricPanel.open = false
  readOriginLines()
  await rebuildLevel()
}

// ── 分段编辑 ──────────────────────────────────────────────────────
function themeOfSection(s) {
  // 显式画风模板：所有段锁定到模板主题（段名括号里写的是模板名，不是主题键）
  if (styleKey.value !== 'auto') return dropStyle(styleKey.value).theme
  const m = /（([a-z]+)）\s*$/.exec(String(s?.name || ''))
  return m ? m[1] : 'music'
}

// 手动覆盖按「段时间锚点」存（startSec = 该段起点秒数）：段落切分随句间隔/句数变化，
// 用数组下标寻址会在逐句拖拽或换歌词后串到别的段上；锚点找不到归属就原地失效（UI 提示，不乱套）。
function editSection(i, patch) {
  if (exporting.value) return
  const sec = sections.value[i]
  if (!sec) return
  const anchor = Number(sec.t) || 0
  const at = cfg.sections.findIndex((e) => e && Number(e.startSec) === anchor)
  const cur = at >= 0 ? { ...cfg.sections[at] } : { startSec: anchor }
  const next = { ...cur, ...patch, startSec: anchor }
  if (at >= 0) cfg.sections.splice(at, 1, next)
  else cfg.sections.push(next)
  scheduleRebuild(300)
}

function resetSection(i) {
  if (exporting.value) return
  const sec = sections.value[i]
  const anchor = Number(sec?.t) || 0
  cfg.sections = cfg.sections.filter((e) => !(e && Number(e.startSec) === anchor))
  scheduleRebuild(200)
}

function clearLostEdits() {
  const lost = new Set(lostEdits.value.map((e) => e.index))
  cfg.sections = cfg.sections.filter((_, i) => !lost.has(i))
}

// ── 渲染前预检 + 安全区 + 循环衔接 ────────────────────────────────
function lumaStats(g, w, h) {
  const d = g.getImageData(0, 0, w, h).data
  let sum = 0, sum2 = 0
  const n = w * h
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
    sum += y
    sum2 += y * y
  }
  const mean = sum / n
  return { mean, sd: Math.sqrt(Math.max(0, sum2 / n - mean * mean)) }
}

async function runPrecheck({ quiet = false, signal } = {}) {
  if (!stage) return null
  precheck.running = true
  precheck.items = []
  precheck.loopDiff = null
  const throwIfAborted = () => { if (signal?.aborted) throw exportCancelledError() }
  // v3.50：贴纸二级后台解码，抽帧前先等全解完，否则预检帧会缺贴纸
  await stage.ensureStickers()
  throwIfAborted()
  const tmp = document.createElement('canvas')
  tmp.width = 320
  tmp.height = 568
  const g = tmp.getContext('2d')
  const ratios = [0.01, 0.14, 0.3, 0.46, 0.62, 0.8, 0.97]
  const items = []
  try {
    for (const r of ratios) {
      throwIfAborted()
      const vt = stageT0.value + totalSec.value * r
      stage.drawTo(g, stageTimeAt(vt), 320, 568)
      const st = lumaStats(g, 320, 568)
      items.push({
        r, t: vt, sd: Math.round(st.sd * 10) / 10,
        blank: st.sd < 3.5,
        url: tmp.toDataURL('image/jpeg', 0.7),
      })
    }
    // 首尾衔接：第一帧 vs 最后一帧（循环位是否「跳一下」）
    throwIfAborted()
    const a = document.createElement('canvas'); a.width = 160; a.height = 284
    const b = document.createElement('canvas'); b.width = 160; b.height = 284
    const ga = a.getContext('2d'); const gb = b.getContext('2d')
    stage.drawTo(ga, stageTimeAt(stageT0.value), 160, 284)
    stage.drawTo(gb, stageTimeAt(stageT1.value - 1 / 30), 160, 284)
    const da = ga.getImageData(0, 0, 160, 284).data
    const db = gb.getImageData(0, 0, 160, 284).data
    let diff = 0
    for (let i = 0; i < da.length; i += 4) {
      diff += Math.abs((da[i] + da[i + 1] + da[i + 2]) - (db[i] + db[i + 1] + db[i + 2])) / 3
    }
    precheck.loopDiff = Math.round(diff / (160 * 284))
    precheck.items = items
    precheck.ok = !items.some((i) => i.blank)
    precheck.at = Date.now()
    // 视觉异常检测：只读同源 iframe 关卡，纯提示不阻断空白帧判定
    precheck.anomaly = runStageAnomaly()
    if (!quiet) {
      if (precheck.ok) toast('预检通过：7 帧都有画面', 'success')
      else toast('预检发现问题：有帧几乎是空白，先检查道具/主题再导出', 'error')
    }
  } finally {
    precheck.running = false
    drawAt(currentT.value)
  }
  return precheck
}

function runStageAnomaly() {
  const lv = stage?.getLevel?.()
  if (!lv) return null
  try { return checkAnomalies(lv) } catch { return null }
}

/** E-10 音乐结构候选：真实起音 + 波形能量包络估计段落，只作展示与人工修正，不改拍点。 */
const structureInfo = ref(null)
function applyStructureDetection() {
  const lv = stage?.getLevel?.()
  const info = detectStructure({ durationSec: (lv?.T1 || 0) - (lv?.T0 || 0), onsets: lv?.hits?.map((h) => ({ t: h.t, v: h.acc })) || [], peaks: null })
  structureInfo.value = info ? { ...info, segments: info.segments.map((s) => normalizeStructureSegment(s, info.segments[info.segments.length - 1]?.endSec || 0)) } : null
}

function structureLabelFor(startSec) {
  const label = (cfg.structure || []).find((s) => Math.abs(s.startSec - startSec) <= 0.001)
  return label ? STRUCTURE_LABELS[label.label] || label.label : ''
}

function setStructureLabel(segment, label) {
  const list = (cfg.structure || []).filter((s) => Math.abs(s.startSec - segment.startSec) > 0.001)
  cfg.structure = [...list, { startSec: segment.startSec, endSec: segment.endSec, label }]
}

/** E-12 诊断时间线：真实起音 / 结构 / 分段 / 歌词 / 异常 / 低置信 / 吸附偏差汇成一条可缩放事件带。 */
const diagnosticTimeline = ref(null)
const diagnosticZoom = ref('full')
const diagnosticLoop = ref(null)
function applyDiagnosticTimeline() {
  const lv = stage?.getLevel?.()
  const total = (lv?.T1 || 0) - (lv?.T0 || 0)
  const anomaly = precheck.anomaly
  const lowConfidence = (alignStats.value?.lowUnits || []).map((u) => ({ t: u.t, confidence: u.confidence }))
  const snapDrift = (alignStats.value?.drifts || []).map((d) => ({ t: d.t, driftMs: d.driftMs }))
  diagnosticTimeline.value = buildDiagnosticTimeline({
    durationSec: total,
    onsets: lv?.hits?.map((h) => ({ t: h.t, v: h.acc })) || [],
    structure: structureInfo.value?.segments || [],
    sections: sections.value,
    lines: originLines.value,
    anomalies: anomaly?.issues?.map((i) => ({ at: i.at ?? i.t, label: i.label, text: i.text, level: i.level, key: i.key })) || [],
    lowConfidence, snapDrift,
  })
}

function setDiagnosticZoom(key) {
  diagnosticZoom.value = key
  if (diagnosticLoop.value) diagnosticLoop.value = null
}

function jumpToProblem() {
  const problems = problemTimes(diagnosticTimeline.value)
  if (!problems.length) return
  const t = problems[0].t
  seekTo(stageT0.value + t - offSec())
}

function clearDiagnosticLoop() {
  diagnosticLoop.value = null
}

function diagnosticCenterSec() {
  const spanMap = { full: 1, verse: .5, chorus: .4, tight: .2 }
  const total = (stageT1.value || 0) - (stageT0.value || 0)
  const span = (spanMap[diagnosticZoom.value] || 1) * total
  return Math.max(0, Math.min(total, currentT.value - span / 2))
}

function ignorePrecheckIssue(key) {
  if (!anomalyIgnored.value.includes(key)) anomalyIgnored.value = [...anomalyIgnored.value, key]
  precheck.anomaly = runStageAnomaly()
}

function restorePrecheckIssue(key) {
  anomalyIgnored.value = anomalyIgnored.value.filter((k) => k !== key)
  precheck.anomaly = runStageAnomaly()
}

// ── 氛围底 ────────────────────────────────────────────────────────
async function toggleAmbient() {
  if (cfg.ambient) {
    stopAmbient()
    cfg.ambient = false
    return
  }
  try {
    await startAmbient(ambientCanvas.value, audio)
    cfg.ambient = true
  } catch (err) {
    console.warn('[drop] 氛围底启动失败', err)
    toast('氛围底启动失败（浏览器不支持 WebGL2 时不可用）', 'error')
  }
}

// ── 初始化 ────────────────────────────────────────────────────────
function loadCfgFrom(videoRow) {
  const d = videoRow?.config?.drop || {}
  const top = videoRow?.config || {}
  if (Number.isFinite(Number(d.offsetMs))) cfg.offsetMs = Math.max(-MAX_SHIFT_MS, Math.min(MAX_SHIFT_MS, Number(d.offsetMs)))
  if (Array.isArray(d.lineShifts)) cfg.lineShifts = d.lineShifts.map((v) => Number(v) || 0)
  if (typeof d.snap === 'boolean') cfg.snap = d.snap
  if (Array.isArray(d.lyrics) && d.lyrics.length) {
    cfg.lyrics = d.lyrics.map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') }))
    lyricsSource.value = d.lyricsSource || 'import'
  }
  if (d.lyricsFit && typeof d.lyricsFit === 'object') lyricsFit.value = { ...d.lyricsFit }
  if (Array.isArray(d.lyricsOrig) && d.lyricsOrig.length) cfg.lyricsOrig = d.lyricsOrig.map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') }))
  if (Array.isArray(d.sections)) cfg.sections = d.sections.map((s) => ({ ...s }))
  if (typeof d.safe === 'boolean') cfg.safe = d.safe
  if (typeof d.loop === 'boolean') cfg.loop = d.loop
  if (typeof d.ambient === 'boolean') cfg.ambient = d.ambient
  if (typeof d.ignorePrecheck === 'boolean') cfg.ignorePrecheck = d.ignorePrecheck
  // v3.116：上传页写入的是顶层 config.renderLyrics / genLyrics（不是 drop 里的），此前 Drop 完全没读：
  // 纯音乐默认关被忽略 → 照样渲染歌词并可能撞 E_TOTAL_CHARS；自动生成歌词开关被忽略 → 0 句。
  wantAutoLyrics = top.genLyrics === true || top.autoLyrics === true
  if (typeof d.lyricsOff === 'boolean') cfg.lyricsOff = d.lyricsOff
  else if (typeof top.renderLyrics === 'boolean') cfg.lyricsOff = !top.renderLyrics && !wantAutoLyrics
  cfg.style = normalizeDropStyle(d.style)
  cfg.scheme = normalizeScheme(d.scheme)
  cfg.ratio = normalizeExportRatio(d.ratio)
  if (Array.isArray(d.structure)) cfg.structure = d.structure.map((s) => ({ startSec: Number(s.startSec) || 0, endSec: Number(s.endSec) || 0, label: String(s.label || 'verse') }))
  cfg.autoStyle = normalizeAutoStyle(d.autoStyle)
  cfg.renderMode = normalizeRenderMode(d.renderMode)
  // P2-78 多球：老作品缺 split/balls 按 auto（不回写），有 band 数据默认 B 档按声部
  if (useDemoDuet(videoRow)) Object.assign(cfg.ensemble, { enabled: true, relay: true })
  if (d.ensemble && typeof d.ensemble === 'object') {
    const e = d.ensemble
    Object.assign(cfg.ensemble, { enabled: e.enabled === true, relay: e.relay === true, input: e.input === 'score' ? 'score' : 'mix',
      maxTracks: e.maxTracks === 4 || e.maxTracks === 3 ? e.maxTracks : 2,
      edits: e.edits || {}, identity: e.identity, score: e.score, gains: e.gains || {}, sound: e.sound === true })
  }
  cfg.split = normalizeSplit(d.split)
  cfg.balls = Number.isInteger(d.balls) && d.balls >= 1 && d.balls <= 6 ? d.balls : null
  // v3.208：乐器机关档位随作品保存（此前漏读，重开作品后机关配置丢失）；缺省走 normalizeInstrument → 默认关闭机关
  if (d.instrument !== undefined && d.instrument !== null) cfg.instrument = normalizeInstrument(d.instrument)
  // 经典模式下不让示例合奏作品自动打开多球（v1 效果必须单球）
  if (isClassic.value) {
    cfg.ensemble.enabled = false
    cfg.ensemble.relay = false
  }
  // 只在内容变化时才赋新数组：否则 mount 时即触发 deep watch → 白跑一次 PUT 保存（无改动也写库）
  const db = Array.isArray(d.disabledBands) ? d.disabledBands.filter((b) => Number.isInteger(b) && b >= 0 && b < 4) : []
  if (db.join(',') !== (cfg.disabledBands || []).join(',')) cfg.disabledBands = db
  cfgLoaded = true
  // E-17：载入完成即记基线快照——之后第一次改动才有「改动前」可入栈（cfgLoaded 非响应式，不能用 watch）
  lastCfgSnap = snapshotDrop()
}

function snapshotDrop() {
  return {
    renderMode: renderModeKey.value,
    offsetMs: offMs(), lineShifts: cfg.lineShifts, snap: cfg.snap,
    lyrics: cfg.lyrics, lyricsOrig: cfg.lyricsOrig, lyricsSource: lyricsSource.value, lyricsFit: lyricsFit.value,
    sections: cfg.sections, safe: cfg.safe, loop: cfg.loop,
    ambient: cfg.ambient, ignorePrecheck: cfg.ignorePrecheck, lyricsOff: cfg.lyricsOff,
    style: styleKey.value, autoStyle: cfg.autoStyle,
    scheme: cfg.scheme,
    ratio: normalizeExportRatio(cfg.ratio),
    split: cfg.split, balls: cfg.balls, disabledBands: cfg.disabledBands, ensemble: cfg.ensemble,
    camera: currentCameraMode.value, material: currentMaterialMode.value, instrument: normalizeInstrument(cfg.instrument), scene: cfg.scene,
    chain: cfg.chain, ballIdentity: cfg.ballIdentity, musicAmbient: cfg.musicAmbient, introOutro: cfg.introOutro,
    structure: (cfg.structure || []).map((s) => ({ startSec: s.startSec, endSec: s.endSec, label: s.label })),
  }
}

// Avoid writing the hydrated config back as an edit. Later mutations
// coalesce for 700ms, including changes to nested gains and manual edits.
watch(cfg, () => {
  if (cfgLoaded && video.value?.id) {
    cfgWrites.schedule(snapshotDrop)
    // E-17 修复：深监听在突变「后」触发——入栈必须是「改动前」快照（上次记录的值），
    // 否则撤销回放到改动后状态，等于空操作（审计 E-17 撤销回归根因）。
    // 应用撤销/重做快照期间产生的 cfg 变更不重复入栈（避免撤销本身污染历史）。
    if (applyingVersion) { lastCfgSnap = snapshotDrop(); return }
    recordVersionChange(lastCfgSnap)
    lastCfgSnap = snapshotDrop()
  }
}, { deep: true, flush: 'sync' })

// 载入完成后记一次基线快照（之后的第一次改动才有「改动前」可入栈）——
// 实际在 hydration 收尾处直接赋值（cfgLoaded 为普通变量，watch 不会触发）。

// ── 作品版本管理（E-17）──────────────────────────────────────────────
const exportFingerprint = computed(() => configFingerprint(snapshotDrop()))
const exportState = computed(() => exportStatus({
  status: video.value?.status,
  exportedFingerprint: video.value?.config?.exportFingerprint || '',
  currentFingerprint: exportFingerprint.value,
}))
async function persistExportFingerprint(videoId, fingerprint) {
  if (!videoId || !fingerprint) return
  try {
    await api.videos.update(videoId, { config: { ...(video.value?.config || {}), exportFingerprint: fingerprint } })
    if (video.value) video.value.config = { ...(video.value.config || {}), exportFingerprint: fingerprint }
  } catch { /* 指纹写失败不阻断导出 */ }
}

/** 改动前把编排压进撤销栈（去重）。@param {object|null} before 改动前快照（深监听回调里传上次记录值；缺省回退当前快照）。 */
function recordVersionChange(before) {
  if (!video.value?.id) return
  versionHistory.push(before ?? snapshotDrop())
}

function undoVersion() {
  const snap = versionHistory.undo(snapshotDrop())
  if (!snap) return
  applyingVersion = true
  try { applyVersionSnapshot(cfg, snap) } finally { applyingVersion = false }
  lastCfgSnap = snapshotDrop()
  scheduleRebuild(0)
}

function redoVersion() {
  const snap = versionHistory.redo(snapshotDrop())
  if (!snap) return
  applyingVersion = true
  try { applyVersionSnapshot(cfg, snap) } finally { applyingVersion = false }
  lastCfgSnap = snapshotDrop()
  scheduleRebuild(0)
}

async function copyVersion() {
  if (!video.value?.id) return
  copying.value = true
  try {
    const base = JSON.parse(JSON.stringify(snapshotDrop()))
    delete base.exportDurationMs
    delete base.exportFingerprint
    const res = await api.videos.create({
      title: `${title.value}（副本）`,
      songId: song.value?.id,
      config: { ...base, template: 'marbleFrost' },
    })
    if (res?.video?.id) router.push(`#/drop/${res.video.id}`)
  } catch { toast('另存副本失败，请检查网络', 'error') }
  finally { copying.value = false }
}

function saveCurrentVersion() {
  if (!video.value?.id) return
  const snap = { ...snapshotDrop(), at: Date.now() }
  const v = saveVersionToStore(video.value.id, snap, '手动保存')
  if (v) { savedVersions.value = readVersionStore(video.value.id); toast('版本已保存', 'success') }
}

function restoreVersion(id) {
  const store = readVersionStore(video.value.id)
  const v = store.find((x) => x.id === id)
  if (!v) return
  applyVersionSnapshot(cfg, v.snapshot)
  scheduleRebuild(0)
}

function deleteVersion(id) {
  removeVersionFromStore(video.value.id, id)
  savedVersions.value = readVersionStore(video.value.id)
}

function restoreExportConfig() {
  const ex = readExportedSnapshot(video.value.id)
  if (!ex) return
  applyVersionSnapshot(cfg, ex.snapshot)
  scheduleRebuild(0)
}

function saveCurrentPreset() {
  const label = (presetLabel.value || '').trim() || `模板 ${new Date().toLocaleString('zh-CN', { hour12: false })}`
  const snap = { ...snapshotDrop(), at: Date.now() }
  const p = savePreset(snap, label)
  if (p) { presetList.value = readPresets(); presetLabel.value = ''; toast('模板已保存', 'success') }
}

function applySavedPreset(id) {
  const p = presetList.value.find((x) => x.id === id)
  if (!p) return
  applyPreset(cfg, p.snapshot)
  scheduleRebuild(0)
}

function renameSavedPreset(id) {
  const p = presetList.value.find((x) => x.id === id)
  if (!p) return
  const label = window.prompt('新模板名称', p.label)
  if (label == null) return
  renamePreset(id, label.trim() || p.label)
  presetList.value = readPresets()
}

function deleteSavedPreset(id) {
  deletePreset(id)
  presetList.value = readPresets()
}
// 初始化歌词（v3.116 / v3.210）：在拿到节拍后、建台前统一处理：
// 1) 上传页开了「自动生成歌词」→ 按真实节拍生成合法氛围短句（不再 0 句）；
// 2) 已存/歌曲自带/导入歌词落在当前支持域外（超 150 字 / 超 20 字 / 快段字距护栏等）→ 自动 fitLyricsToGuard 精简或句内分段，
//    只要适配结果通过校验就自动套用并落说明（原文保存在 lyricsOrig，可一键恢复完整歌词）；
// 3) 纯音乐模式（renderLyrics=false 且未存 drop.lyricsOff）→ 不读歌词、不进守卫。
function prepareLyricsOnInit() {
  if (cfg.lyricsOff) { readOriginLines(); return null }
  const top = video.value?.config || {}
  const wantAuto = top.genLyrics === true || top.autoLyrics === true || wantAutoLyrics
  const hasCfg = Array.isArray(cfg.lyrics) && cfg.lyrics.length > 0
  const songLines = (song.value?.lyrics?.lines || []).filter((l) => String(l?.text || '').trim())
  if (!hasCfg && !songLines.length && wantAuto) {
    const rep = buildAutoLyrics({ durationMs, rhythm: rhythmCache, style: cfg.autoStyle })
    if (rep.ok && rep.lines?.length) {
      applyAutoLyricsResult(rep)
      return { kind: 'auto', lines: rep.lines.length, chars: rep.chars }
    }
    return null
  }
  const cur = readOriginLines()
  if (!cur.length) return null
  const v = validateMarbleInput({ durationMs, lines: cur, rhythm: rhythmCache })
  if (v.ok) return null
  const hasTotal = v.errors.some((e) => e.code === 'E_TOTAL_CHARS')
  const autoOrigin = lyricsSource.value === 'lrclib' || lyricsSource.value === 'auto' || (!hasCfg && song.value?.source === 'ai')
  const rep = fitLyricsToGuard({ durationMs, lines: cur, rhythm: rhythmCache })
  // v3.210（RS-01）：导入歌词/旧作品配置里被快段字距护栏拦下（E_FAST_LONG_DENSE / E_FAST_SHORT_DENSE 等）时，
  // 只要 fitLyricsToGuard 能修成通过校验的结果就自动套用，不再让用户停在「建台成功但导出禁用」。
  const timingRepairable = rep.ok && rep.changed && v.errors.some((e) => ['E_FAST_LONG_DENSE', 'E_FAST_SHORT_DENSE', 'E_SLOW_LONG_DENSE', 'E_SLOW_DENSE'].includes(e.code))
  if (!(hasTotal || autoOrigin || timingRepairable)) return null
  if (!rep.changed) return null
  rememberOriginalLyrics(cur)
  cfg.lyrics = rep.lines.map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') }))
  cfg.lineShifts = []
  setLyricsFitMeta(rep)
  readOriginLines()
  return { kind: 'fit', ok: rep.ok, originalChars: rep.originalChars, keptChars: rep.keptChars, keptLines: rep.keptLines, droppedChars: rep.droppedChars, splitCount: rep.splitCount }
}

// P2-78 声部分球数据来源：songs.bands_json 缓存优先（零下载）；缺省时前端现算 analyzeBands 并尽力回写。
// 任何失败都静默退化为 A 档按数量轮转（不阻断建台、不丢音）。
let bandsTask = null
function loadBands() {
  if (!bandsTask) bandsTask = runLoadBands().finally(() => { bandsTask = null })
  return bandsTask
}
async function runLoadBands() {
  const cached = song.value?.bands
  const beatsMs = rhythmCache?.beats || []
  if (splitBeats.value.uniformFallback) return null
  if (matchesBandCache(cached, beatsMs)) {
    bandInfo.value = cached
    bandStatus.value = 'cache'
    bandMs.value = 0
    return cached
  }
  const onsets = beatsMs.map(v => v / 1000)
  if (!song.value?.audioUrl || !onsets.length) return null
  try {
    const t0 = performance.now()
    const bytes = await fetchAudioBytes(song.value)
    const buf = await decodeAudioBuffer(bytes)
    const ch = buf.numberOfChannels || 1
    const mono = new Float32Array(buf.length)
    for (let c = 0; c < ch; c++) {
      const d = buf.getChannelData(c)
      for (let i = 0; i < mono.length; i++) mono[i] += d[i] / ch
    }
    const res = analyzeBands(mono, buf.sampleRate, { onsets })
    const compact = compactBandsResult(res, beatsMs)
    bandInfo.value = compact
    bandStatus.value = 'computed'
    bandMs.value = Math.round(performance.now() - t0)
    if (compact && !compact.degraded && song.value.id) api.songs.bands(song.value.id, compact).catch(() => { /* 忽略 */ })
    return compact
  } catch (err) {
    console.warn('[drop] 声部分球分析失败（退按数量轮转）：', err?.message || err)
    bandInfo.value = null
    bandStatus.value = 'none'
    return null
  }
}

async function init() {
  try {
    const res = await api.videos.get(props.id)
    video.value = res.video || res
    if (!video.value || video.value.id === undefined) throw new Error('NOT_FOUND')
    if (video.value.songId) {
      try { song.value = (await api.songs.get(video.value.songId)).song } catch { /* 歌曲缺失 */ }
    }
    title.value = video.value.title || '未命名作品'
    durationMs = Number(song.value?.durationMs) || Number(video.value?.durationMs) || 30000
    document.title = `${title.value} · 3D 纸墙`
    loadCfgFrom(video.value)
    loadingText.value = '正在对齐音乐节拍…'
    if (song.value) {
      const rhythmT0 = performance.now()
      rhythmCache = await resolveSongRhythm(song.value, {
        fetchBytes: fetchAudioBytes,
        decodeAndAnalyze: decodeAndAnalyzeRhythm,
        writeBack: (id, rhythm) => api.songs.rhythm(id, rhythm),
      }).then((r) => {
        rhythmFrom.value = r.from || 'none'
        return r.rhythm
      }).catch(() => null)
      // 无论命中缓存还是现场分析，都在这里落一个「节拍就绪」时刻（R8 的 mountToRhythmResolvedMs 口径）
      rhythmResolveMs.value = Math.round(performance.now() - rhythmT0)
      rhythmResolvedAt = performance.now()
    }
    primeCachedOnsets()
    prepareLyricsOnInit()
    // P2-78：节拍就绪后算声部归属（命中 bands_json 零下载；放在「正在对齐音乐节拍」阶段）
    splitBeats.value = toDropBeats(rhythmCache, durationMs)
    if (!canDuet.value && duet.value) {
      cfg.ensemble.enabled = false
      cfg.ensemble.relay = false
    }
    await loadBands()
    // 旧配置的禁用列表可能覆盖重算后的全部活跃带，确保界面和计划都至少保留一带。
    if (activeBands.value.length && !enabledBands.value.length) {
      cfg.disabledBands = cfg.disabledBands.filter(id => id !== activeBands.value[0].id)
    }
    await buildStage(PREVIEW, 1, { useCache: true, variants: 5 })
    audio = new Audio()
    audio.preload = 'auto'
    audio.addEventListener('ended', onAudioEnded)
    if (song.value?.audioUrl) {
      audioSrcUrl = await playableUrl(song.value.audioUrl, song.value.audioParts).catch(() => song.value.audioUrl)
      audio.src = audioSrcUrl
      audio.load()
    }
    loading.value = false
    requestAnimationFrame(drawWave)
    // 人声分析放后台，别挡首屏
    analyzeVocalTrack()
    if (cfg.ambient) startAmbient(ambientCanvas.value, audio).catch(() => { cfg.ambient = false })
  } catch (err) {
    const notFound = err?.code === 'NOT_FOUND' || /NOT_FOUND|404/.test(String(err?.message || ''))
    if (notFound) {
      loading.value = false
      errorText.value = '作品不存在，或已被删除（每个浏览器访客只能打开自己的作品）。'
      return
    }
    failStage(err, failContext())
  }
}

async function rebuild() {
  if (exporting.value || loading.value) return
  trackFunnel('rebuild', video.value?.id || '')
  pause()
  loading.value = true
  loadingText.value = '正在换一套道具与墙面…'
  downloadUrl.value = ''
  try {
    await buildStage(PREVIEW, (seed.value % 5) + 1, { variants: 1 })
    precheck.at = 0
  } catch (err) {
    progress.active = false
    stopElapsedTimer()
    if (!stage) failStage(err, failContext())
    else toast(`重建失败：${friendlyError(err)}`, 'error')
  } finally {
    loading.value = false
  }
}

// P2-58 失败分类：取消 / 编码 / 配额 / 网络超时 / 服务端 5xx（技术码只进折叠诊断）
function classifyExportError(err) {
  const code = String(err?.code || '')
  const status = Number(err?.status) || 0
  if (code === EXPORT_CANCELLED || code === 'ABORTED') return 'cancelled'
  if (code === 'STORAGE_QUOTA_EXCEEDED' || status === 413 || status === 507 || /quota.?exceeded|storage quota/i.test(String(err?.message || ''))) return 'quota'
  if (code === 'NETWORK_ERROR' || code === 'TIMEOUT' || status === 408 || status === 429) return 'network'
  if (status >= 500) return 'server'
  return 'encode'
}

const EXPORT_ERROR_TEXT = {
  encode: { title: '编码失败', reason: '当前浏览器可能缺少所需的视频编码器，或渲染中途出错。可重新编码，或换一种导出格式再试。' },
  quota: { title: '存储空间不足', reason: '成片超过服务端存储配额，建议降低码率或缩短时长后重试。' },
  network: { title: '网络超时或中断', reason: '上传连接在单片 45 秒 / 合片 120 秒内未完成，或网络被断开；恢复网络后可只重试上传，已编码的成片仍在本机。' },
  server: { title: '服务暂时不可用', reason: '服务端返回 5xx，稍后可只重试上传。' },
  cancelled: { title: '已取消', reason: '已取消，未生成成片；已上传的临时分片不会合成成片、也不登记作品，属于服务端临时对象，当前无即时删除接口，随服务端定期清理回收。本次高清导出积分已退回。' },
}

function resetExportProgress() {
  exportFrames.done = 0; exportFrames.total = 0
  exportParts.done = 0; exportParts.total = 0
  exportChannel.value = ''
  exportUploadMode.value = ''
  exportPct.value = 0
  exportObs.phase = ''
  exportObs.frames = 0; exportObs.framesTotal = 0
  exportObs.parts = 0; exportObs.partsTotal = 0
  exportObs.lastError = ''; exportObs.cancelled = false
  exportError.visible = false; exportError.title = ''; exportError.reason = ''
  exportError.detail = ''; exportError.kind = ''; exportError.retryUpload = false
  encodeSamples.length = 0
  exportError.refundable = false; exportError.refunded = false; exportError.heldAmount = 0
  heldAmount.value = 0
  heldExpiresAt.value = null
}

function startExportElapsedTimer() {
  stopExportElapsedTimer()
  exportElapsed.value = 0
  const t0 = performance.now()
  exportElapsedTimer = setInterval(() => { exportElapsed.value = Math.floor((performance.now() - t0) / 1000) }, 1000)
}
function stopExportElapsedTimer() {
  if (exportElapsedTimer) { clearInterval(exportElapsedTimer); exportElapsedTimer = 0 }
}
/** 预检未通过 / 预扣被拒 / 预检阶段取消：尚未进入 runExport，直接把状态归还空闲。 */
function finishExportIdle() {
  exporting.value = false
  exportPhase.value = ''
  exportObs.phase = ''
  exportCtrl = null
  stopExportElapsedTimer()
  exportElapsed.value = 0
}

async function onExport() {
  if (rebuildTimer) {
    toast('正在更新编排，请等预览完成后再导出。')
    return
  }
  if (!stage || exporting.value || exportDisabled.value || silentBuilding.value || _building) return
  // P2-41：超域（快歌长句 / 字数 / 曲长）先拦住导出，给可读归因与缓解入口，不产出破片成片
  if (!frostGuard.value.ok) {
    const v = frostGuard.value.verdict
    toast(`${v.reason} ${v.suggestion}`, 'error')
    return
  }
  pause()
  // v3.113 / P2-77：点下导出到结束保持同一个「生成中」状态——
  // 预检/预扣不再把 exporting 回落成 false，避免遮罩闪一下、控件短暂解锁又锁上的困惑。
  resetExportProgress()
  exporting.value = true
  trackFunnel('export_start', video.value?.id || '')
  exportCtrl = typeof AbortController === 'function' ? new AbortController() : null
  exportPhase.value = 'precheck'
  exportObs.phase = 'render'
  startExportElapsedTimer()
  const aborted = () => !!exportCtrl?.signal?.aborted
  // 渲染前抽帧预检：先确认每一段都有画面，别把空帧渲染成 30 秒成片
  let pcInfo = { ran: false, frames: 0, blank: 0, loopDiff: null }
  let heldAttempt = ''
  const isHd = exportQuality.value === 'hd'
  try {
    if (!cfg.ignorePrecheck) {
      const pc = await runPrecheck({ quiet: true, signal: exportCtrl?.signal })
      if (aborted()) { finishExportIdle(); toast('已取消生成，未产出成片', 'success'); return }
      if (pc && !pc.ok) {
        finishExportIdle()
        toast('预检未通过：有帧几乎是空白。可以看预检缩略图排查，或勾选「忽略预检」再导出。', 'error')
        return
      }
      pcInfo = {
        ran: true,
        frames: (pc?.items || []).length,
        blank: (pc?.items || []).filter((i) => i.blank).length,
        loopDiff: pc?.loopDiff ?? null,
      }
    }
    // PAY-12：高清档先预扣（余额不足 402 直接拦截，不进入渲染/上传，不产出成品）；失败/取消在下方自动退款。
    if (isHd && hdCost.value > 0) {
      if (pointsState.balance < hdCost.value) {
        finishExportIdle()
        openPointsCenter()
        toast(`积分不足：高清导出需要 ${hdCost.value} 积分，当前余额 ${pointsState.balance}`, 'error')
        return
      }
      const attemptId = newExportAttemptId()
      try {
        const hold = await api.points.exportHold(video.value.id, attemptId)
        heldAttempt = attemptId
        activeHoldAttempt = attemptId
        heldAmount.value = Number(hold?.amount ?? hdCost.value)
        heldExpiresAt.value = hold?.expiresAt ? Number(hold.expiresAt) : null
        if (hold?.balance !== undefined) pointsState.balance = Number(hold.balance)
      } catch (err) {
        finishExportIdle()
        if (err?.code === 'INSUFFICIENT_POINTS' || err?.status === 402) {
          if (err?.data?.balance !== undefined) pointsState.balance = Number(err.data.balance)
          openPointsCenter()
          toast(`积分不足：高清导出需要 ${hdCost.value} 积分，请先充值`, 'error')
        } else {
          toast(`高清导出预扣失败：${friendlyError(err)}`, 'error')
        }
        return
      }
      // 预扣期间用户点了取消：立即退预扣，不留悬挂占用
      if (aborted()) {
        const refunded = await refundHdHold(video.value.id, heldAttempt)
        activeHoldAttempt = ''
        heldAmount.value = 0
        heldExpiresAt.value = null
        void refunded
        finishExportIdle()
        toast('已取消生成，未产出成片', 'success')
        return
      }
    }
    const p = runExport(pcInfo, heldAttempt, isHd)
    exportPromise = p
    p.finally(() => { if (exportPromise === p) exportPromise = null })
  } catch (err) {
    const cancelled = String(err?.code || '') === EXPORT_CANCELLED || String(err?.code || '') === 'ABORTED'
    finishExportIdle()
    if (!cancelled) {
      console.error('[drop] 导出准备失败', err)
      toast(`导出失败：${friendlyError(err)}`, 'error')
    } else {
      toast('已取消生成，未产出成片', 'success')
    }
  }
}

/** 上传已编码好的本地 blob（重试只走这里，不重编码）。 */
async function uploadCachedBlob() {
  if (!cachedBlob) return null
  exportObs.uploadRuns += 1
  exportObs.phase = 'upload'
  exportPhase.value = 'upload'
  const { blob, ext, cover } = cachedBlob
  const res = await api.videos.uploadResultFile(video.value.id, { blob, ext, cover }, (done, total, info) => {
    exportParts.done = done; exportParts.total = total
    exportObs.parts = done; exportObs.partsTotal = total
    if (info?.phase) exportUploadMode.value = info.phase
    exportPct.value = total > 0 ? (done / total) * 100 : 0
    if (info?.pct) exportPct.value = info.pct
    lastProgressAt = Date.now()
  }, exportCtrl?.signal)
  return res
}

// P2-65：成片时长落进作品 config_json（exportDurationMs）；分享页时长优先取它，取不到才回落歌曲时长并标「约」。
// await 到登记成功后再放报告/分享入口，避免分享快照先于时长回写落库（竞态 → 误回落歌曲时长）。
async function persistExportDuration(ms) {
  if (!video.value?.id || !Number.isFinite(ms) || ms <= 0) return
  try {
    await cfgWrites.flush()
    const res = await cfgWrites.write({ exportDurationMs: Math.round(ms) })
    if (res?.video) video.value = { ...video.value, ...res.video }
  } catch { /* 时长回写失败不阻断导出；分享页回落歌曲时长并标「约」 */ }
}

async function runExport(pcInfo, heldAttempt, isHd) {
  // v3.113 / P2-77：进入 runExport 时 exporting 已由 onExport 置 true（预检/预扣不回落），
  // 这里只推进阶段：prepare（重建 1080×1920 舞台）→ render（逐帧编码）→ upload（上传登记）。
  exportPhase.value = 'prepare'
  exportObs.phase = 'render'
  downloadUrl.value = ''
  exportReport.value = null
  cachedBlob = null
  currentHoldAttempt = heldAttempt
  if (!exportCtrl) exportCtrl = typeof AbortController === 'function' ? new AbortController() : null
  exportObs.encodeRuns += 1
  try {
    // 导出用满分辨率重建一次，保证成片 1080×1920（预览用小尺寸换帧率）
    // E-18：按所选比例重建导出舞台（只改画幅，拍点 / 弹道 / 碰撞不变）。
    const ratio = exportRatioInfoValue.value
    await buildStage({ w: ratio.w, h: ratio.h, shadow: 3072 }, seed.value, { variants: 1, adoptSeed: false })
    if (exportCtrl?.signal?.aborted) throw exportCancelledError()
    // v3.50：等贴纸全解完再抽帧，否则前几帧会缺贴纸（预检也走这里）
    await stage.ensureStickers()
    if (exportCtrl?.signal?.aborted) throw exportCancelledError()
    const totalMs = Math.max(1000, Math.round(totalSec.value * 1000))
    const startSec = stageT0.value - offSec()
    // v3.113 / P2-77：成片逐帧渲染到离屏画布，不再往可见预览 canvas 上快速刷帧。
    // 之前导出帧直接画在预览 canvas 上，用户会看到预览「快速播放」又控制不了，以为页面失控；
    // 离屏画布同时保留静态预览帧与真实输出分辨率，精确/实时录制两条通道都用它。
    const exportCanvas = document.createElement('canvas')
    exportCanvas.width = ratio.w
    exportCanvas.height = ratio.h
    const exportCtx = exportCanvas.getContext('2d')
    if (!exportCtx) throw new Error('导出画布初始化失败')
    const adapter = asExportEngine(stage, exportCtx, ratio.w, ratio.h, startSec, {
      loopFadeMs: !ensemble.value && cfg.loop ? 500 : 0,
      durationMs: totalMs,
    })
    exportPhase.value = 'render'
    // 精确帧通道会回报真实帧数与编码耗时：报告里写实际值，而不是「按 30fps 估算」
    const pipe = { pipeline: '', frames: 0, encodeMs: 0 }
    const blob = await exportVideo({
      engine: adapter,
      audioUrl: song.value?.audioUrl,
      audioParts: song.value?.audioParts || null,
      durationMs: totalMs,
      audioPadMs: Math.max(0, -(ensemble.value ? stageT0.value : startSec) * 1000),
      ensemble: !!ensemble.value,
      hitPadMs: Math.max(0, -startSec * 1000),
      hits: ensembleSounds(ensemble.value, cfg.ensemble),
      format: exportFormat.value,
      highQuality: isHd,
      signal: exportCtrl?.signal,
      onProgress: (p, info) => {
        if (info?.total > 0) {
          exportFrames.done = info.frames; exportFrames.total = info.total
          exportObs.frames = info.frames; exportObs.framesTotal = info.total
          encodeSamples.push({ t: Date.now(), frames: info.frames })
          if (encodeSamples.length > 24) encodeSamples.shift()
        }
        exportPct.value = Math.max(exportPct.value, Math.min(100, p * 100))
        lastProgressAt = Date.now()
      },
      onPipeline: (info) => {
        pipe.pipeline = info.pipeline
        pipe.frames = info.frames || 0
        pipe.encodeMs = info.ms || 0
        exportChannel.value = info.pipeline
        exportObs.phase = 'render'
      },
    })
    const ext = /mp4/.test(blob.type || '') ? 'mp4' : 'webm'
    downloadName.value = `reel.${ext}`
    const cover = await snapshotCover()
    cachedBlob = { blob, ext, cover, pipe, totalMs }
    // E-20：只有真实成功导出的产物才落样本（ext / pipeline / 画质 / 画幅 / 体积 / 耗时）。
    recordExportEstimate({ at: Date.now(), ext, pipeline: pipe.pipeline, highQuality: isHd, width: exportRatioInfoValue.value.w, height: exportRatioInfoValue.value.h, durationMs: totalMs, bytes: blob.size, encodeMs: pipe.encodeMs })
    // 报告与成片一一对应：编码产物在此生成一次；后续重试只补上传，不重算报告、不挂两份
    exportReport.value = makeExportReport({ blob, ext, pipe, totalMs, startSec, pc: pcInfo })
    // E-19 编码后复核：解码已编码产物，区分「渲染提交帧数」与「媒体实际帧数」，只进报告不阻断导出。
    const postCheck = await runPostCheck(blob, pipe, totalMs)
    if (postCheck) exportReport.value = { ...exportReport.value, json: { ...exportReport.value.json, postCheck: postCheck.json }, markdown: postCheck.markdown, issues: postCheck.issues, verdict: postCheck.verdict }
    // 成片先挂上：后面上传失败也至少能下载
    if (downloadUrl.value) URL.revokeObjectURL(downloadUrl.value)
    downloadUrl.value = URL.createObjectURL(blob)
    const uploaded = await uploadCachedBlob()
    // P2-64：登记响应里带最新作品行（resultUrl/coverUrl/status=exported），合并回本地，
    // 否则当前会话报告卡/顶栏的「分享」入口一直按旧的空 resultUrl 判隐藏，作者出片后要刷新才能分享。
    if (uploaded?.video) video.value = { ...video.value, ...uploaded.video }
    await persistExportDuration(totalMs)
    // E-17：导出成功落编排指纹，使状态判定「已导出 / 有未导出的修改」可工作；存上次导出配置供一键恢复。
    if (video.value?.id) {
      const fingerprint = exportFingerprint.value
      persistExportFingerprint(video.value.id, fingerprint)
      writeExportedSnapshot(video.value.id, snapshotDrop())
    }
    // 成片已登记成功 → 结算预扣；结算失败重试，仍失败不重复扣费（预扣单保留由后续对账/人工处理）
    if (heldAttempt) {
      const settled = await settleHdHold(video.value.id, heldAttempt)
      if (settled) { activeHoldAttempt = ''; heldAmount.value = 0; heldExpiresAt.value = null }
      else toast('成片已保存，但高清导出积分结算延迟，请稍后在积分明细核对', 'error')
    }
    toast(isHd ? '高清成片已导出并保存到作品库（附自检报告）' : '成片已导出并保存到作品库（附自检报告）', 'success')
    // 登记成功：编码产物句柄释放（下载链接继续保留供本地下载），新一轮导出 / 取消 / 卸载再回收
    cachedBlob = null
    // 观测终态不能停在 upload/render（v3.83 口径）：成功也要落到 done，
    // 否则只看 __dropExport 的巡检分不清「已上传完成」和「还在上传」。
    exportObs.phase = 'done'
    exportPhase.value = 'done'
    trackFunnel('export_done', video.value?.id || '')
  } catch (err) {
    console.error('[drop] 导出失败', err)
    const kind = classifyExportError(err)
    exportObs.lastError = String(err?.code || err?.message || err || '').slice(0, 120)
    exportObs.cancelled = kind === 'cancelled'
    // 本地还留着编码产物、且非取消 → 重试只补上传，blob 保留在内存；其余情况清掉半成品，不留孤儿
    const canRetryUpload = kind !== 'cancelled' && !!cachedBlob
    let holdStillHeld = false
    if (!canRetryUpload) {
      if (cachedBlob) { URL.revokeObjectURL(cachedBlob.blob); cachedBlob = null }
      if (kind === 'cancelled') { URL.revokeObjectURL(downloadUrl.value); downloadUrl.value = ''; exportReport.value = null }
      if (heldAttempt) {
        const refunded = await refundHdHold(video.value.id, heldAttempt)
        activeHoldAttempt = ''
        heldAmount.value = 0
        heldExpiresAt.value = null
        void refunded
      }
    } else if (heldAttempt) {
      // 非取消且产物保留：预扣暂保留（成功结算、放弃退款、取消/卸载再退），面板可见暂扣分值与「放弃并退款」入口
      holdStillHeld = true
    }
    if (kind !== 'cancelled' && !heldAttempt) {
      toast(`导出失败：${friendlyError(err)}`, 'error')
    } else if (kind !== 'cancelled' && heldAttempt && !canRetryUpload) {
      toast(`导出失败：${friendlyError(err)}（积分将自动退回）`, 'error')
    } else if (kind !== 'cancelled' && heldAttempt && canRetryUpload) {
      toast(`导出失败：${friendlyError(err)}（高清积分已预扣，重试成功后结算）`, 'error')
    }
    const meta = EXPORT_ERROR_TEXT[kind] || EXPORT_ERROR_TEXT.encode
    exportError.visible = true
    exportError.title = meta.title
    exportError.reason = meta.reason
    exportError.kind = kind
    exportError.detail = `${err?.code || err?.name || ''} ${err?.message || ''}`.trim()
    exportError.retryUpload = canRetryUpload
    exportError.refundable = holdStillHeld
    exportError.refunded = false
    exportError.heldAmount = heldAmount.value
    exportObs.phase = kind === 'cancelled' ? 'cancelled' : 'error'
    exportPhase.value = kind === 'cancelled' ? 'cancelled' : 'error'
  } finally {
    stopExportElapsedTimer()
    exportCtrl = null
    // 导出/失败/取消结束都要重建预览舞台；重建前先切回建台遮罩（loading），
    // 否则导出遮罩一消失控件看着可用，但 stage 正在销毁重建、点了没反应。
    exporting.value = false
    loading.value = true
    loadingText.value = '正在恢复预览舞台…'
    try {
      await buildStage(PREVIEW, seed.value, { variants: 1, adoptSeed: false })
    } catch (err) {
      failStage(err, failContext())
    }
    loading.value = false
  }
}

/** 失败后重试：本地有编码产物只补上传；否则重新编码。 */
function retryExport() {
  if (exporting.value) return
  if (cachedBlob) {
    exportError.visible = false
    exportPhase.value = 'upload'
    exporting.value = true
    startExportElapsedTimer()
    exportCtrl = typeof AbortController === 'function' ? new AbortController() : null
    const p = uploadCachedBlob().then(async (uploaded) => {
      if (uploaded?.video) video.value = { ...video.value, ...uploaded.video }
      await persistExportDuration(cachedBlob?.totalMs)
      if (currentHoldAttempt) {
        const settled = await settleHdHold(video.value.id, currentHoldAttempt)
        if (settled) { activeHoldAttempt = ''; heldAmount.value = 0; heldExpiresAt.value = null }
      }
      toast('成片已导出并保存到作品库（附自检报告）', 'success')
      // 登记成功：编码产物句柄释放（下载链接继续保留供本地下载）
      cachedBlob = null
      exportObs.phase = 'done'
      exportPhase.value = 'done'
      trackFunnel('export_done', video.value?.id || '')
    }).catch(async (err) => {
      console.error('[drop] 补上传失败', err)
      const kind = classifyExportError(err)
      exportObs.lastError = String(err?.code || err?.message || err || '').slice(0, 120)
      // 补上传失败（非取消）：编码产物 blob 与本地下载链接都保留，可继续「只补上传」；
      // 不靠丢产物省内存——同一 blob 只留一份，新一轮导出 / 取消 / 卸载页面才释放。预扣暂保留，成功结算、取消或卸载再退。
      const cancelled = kind === 'cancelled'
      if (cancelled) {
        // 取消：释放编码产物与本地下载链接，退预扣
        if (cachedBlob) { URL.revokeObjectURL(cachedBlob.blob); cachedBlob = null }
        if (downloadUrl.value) { URL.revokeObjectURL(downloadUrl.value); downloadUrl.value = '' }
        if (currentHoldAttempt) {
          const refunded = await refundHdHold(video.value.id, currentHoldAttempt)
          activeHoldAttempt = ''
          heldAmount.value = 0
          heldExpiresAt.value = null
          void refunded
        }
      }
      const meta = EXPORT_ERROR_TEXT[kind] || EXPORT_ERROR_TEXT.encode
      exportError.visible = true
      exportError.title = meta.title; exportError.reason = meta.reason
      exportError.kind = kind
      exportError.detail = `${err?.code || err?.name || ''} ${err?.message || ''}`.trim()
      exportError.retryUpload = !cancelled && !!cachedBlob
      exportError.refundable = !cancelled && !!currentHoldAttempt
      exportError.refunded = false
      exportError.heldAmount = heldAmount.value
      exportObs.phase = cancelled ? 'cancelled' : 'error'
      exportPhase.value = cancelled ? 'cancelled' : 'error'
    }).finally(() => {
      stopExportElapsedTimer(); exportCtrl = null; exporting.value = false
      if (exportPromise === p) exportPromise = null
    })
    exportPromise = p
    return
  }
  // 无编码产物：整链路重跑（预检由 onExport 重走）
  exportError.visible = false
  onExport()
}

/** 放弃本次高清导出并退还预扣：走幂等退款接口 → 释放本地产物/报告 → 已退款态；不登记成片、不生成第二份报告。 */
async function refundAndAbort() {
  const vid = video.value?.id
  const aid = activeHoldAttempt
  if (!vid || !aid) return
  try {
    await api.points.exportRefund(vid, aid)
  } catch (err) {
    // 退款请求失败不阻塞放弃动作：服务端 TTL 超时兜底会归位；此处如实留痕。
    console.warn('[drop] 放弃退款请求失败，将由服务端 TTL 兜底：', err?.code || err?.message || err)
  }
  activeHoldAttempt = ''
  // 释放编码产物与本地下载链接（不登记成片、不留半成品）
  if (cachedBlob) { URL.revokeObjectURL(cachedBlob.blob); cachedBlob = null }
  if (downloadUrl.value) { URL.revokeObjectURL(downloadUrl.value); downloadUrl.value = '' }
  exportReport.value = null
  const refundedAmount = heldAmount.value
  heldAmount.value = 0
  heldExpiresAt.value = null
  exportError.refundable = false
  exportError.refunded = true
  exportError.kind = 'refunded'
  exportError.title = '已退款'
  exportError.reason = `高清导出积分已退还${refundedAmount > 0 ? `（${refundedAmount} 分）` : ''}，本次成片未保存到作品库。`
  exportError.retryUpload = false
  exportError.detail = ''
  exportObs.phase = 'cancelled'
  exportObs.cancelled = false
  exportObs.lastError = ''
  refreshPoints().catch(() => undefined)
}

/** 取消当前导出/上传：中止信号，不注册成片、不留半成品。 */
function cancelExport() {
  if (exportCtrl) { try { exportCtrl.abort() } catch { /* 已中止 */ } }
}

// E-19 编码后复核：解码已编码产物，区分「渲染提交帧数」与「媒体实际帧数」，只进报告不阻断导出。
async function runPostCheck(blob, pipe, totalMs) {
  const result = await postCheckBlob(blob, { durationMs: totalMs, fps: 30, expectedFrames: pipe.frames })
  if (!result) return null
  return buildExportReport({
    at: Date.now(),
    exportInfo: { frames: pipe.frames, fps: 30, durationMs: totalMs, pipeline: pipe.pipeline },
    postCheck: { ran: true, ms: 0, stats: result.stats, issues: result.issues },
  })
}

/** 导出那一刻的全部判据 → 一份可下载的自检报告（纯文案生成在 exportReport.js 里，这里只取快照）。 */
function makeExportReport({ blob, ext, pipe, totalMs, startSec, pc }) {
  const st = alignStats.value || {}
  const anomaly = precheck.anomaly
  const anomalyInfo = filterAnomalies(anomaly, anomalyIgnored.value)
  const rep = buildExportReport({
    at: Date.now(),
    video: { id: video.value?.id, title: title.value },
    song: { id: song.value?.id, title: song.value?.title, artist: song.value?.artist, durationMs },
    ensemble: stage?.ensemble ? { ...stage.ensemble, sound: cfg.ensemble.sound } : null,
    exportInfo: {
      mime: blob.type, ext, width: exportRatioInfoValue.value.w, height: exportRatioInfoValue.value.h, fps: 30,
      frames: pipe.frames || 0,
      durationMs: totalMs, bytes: blob.size, encodeMs: pipe.encodeMs, pipeline: pipe.pipeline,
    },
    alignment: {
      offsetMs: offMs(), snap: cfg.snap,
      snapped: st.snapped || 0, total: st.total || 0,
      meanShiftMs: st.meanShiftMs || 0, maxShiftMs: st.maxShiftMs || 0,
      lowConfidence: st.lowConfidence || 0, lowUnits: st.lowUnits || [],
    },
    onsets: { count: onsets.value.length, source: onsetsSource.value, analyzeMs: analyzeVocalMs.value, peaks: wavePeaks?.cols || 0 },
    lyrics: { lines: originLines.value.length, source: lyricsSource.value },
    sections: sections.value,
    sectionEdits: {
      manual: (cfg.sections || []).filter((e) => e && e.startSec !== undefined).length,
      lost: lostEdits.value.length,
    },
    precheck: pc,
    loop: !ensemble.value && cfg.loop, safe: cfg.safe, ambient: cfg.ambient,
    anomaly: anomalyInfo,
    previewQuality: { tier: previewQuality.value, label: previewQualityPlan(previewQuality.value).label, fps: previewQualityFps.value },
    composition: {
      scheme: cfg.scheme,
      style: styleKey.value,
      split: splitEffective.value,
      balls: ballsEffective.value,
      ensembleEnabled: cfg.ensemble.enabled,
      soundEnabled: cfg.ensemble.sound,
      instrument: instrumentPlanData.value,
      introOutro: cfg.introOutro,
    },
  })
  return { ...rep, at: rep.json.generatedAt ? Date.parse(rep.json.generatedAt) : Date.now(), startSec }
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

/** 下载自检报告：md 给人看，json 给脚本批量核对（同一份数据） */
function downloadReport(kind = 'md') {
  const rep = exportReport.value
  if (!rep) return
  const at = Number(rep.at) || Date.now()
  const video = rep.json?.video || { title: title.value }
  if (kind === 'json') {
    downloadBlob(new Blob([`${JSON.stringify(rep.json, null, 2)}\n`], { type: 'application/json' }), reportFileName(video, 'json', at))
  } else {
    downloadBlob(new Blob([rep.markdown], { type: 'text/markdown;charset=utf-8' }), reportFileName(video, 'md', at))
  }
}

/** 复制报告正文：发到群里 / 贴进工单，比截图好检索 */
async function copyReport() {
  const rep = exportReport.value
  if (!rep) return
  try {
    await navigator.clipboard.writeText(rep.markdown)
    toast('自检报告已复制（Markdown）', 'success')
  } catch { toast('复制失败，请用「下载 .md」', 'error') }
}

/** 封面 = 第一帧（参考项目同款口径）。 */
async function snapshotCover() {
  try {
    const lv = stage?.getLevel?.()
    const candidates = buildCoverCandidates()
    const chosen = coverSelected.value || candidates[0]
    if (!chosen) return snapshotCoverFallback()
    const c = document.createElement('canvas')
    c.width = exportSize.value.w
    c.height = exportSize.value.h
    const g = c.getContext('2d')
    stage.drawTo(g, chosen.t, exportSize.value.w, exportSize.value.h)
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92))
    return blob
  } catch { return null }
}

function buildCoverCandidates() {
  const lv = stage?.getLevel?.()
  if (!lv || !lv.hits?.length) return []
  const hits = lv.hits.map((h) => ({ t: h.t, s: h.s, acc: h.acc, ball: h.ball, vocal: h.vocal, sec: h.sec }))
  const picked = pickCoverCandidates(hits, { t0: lv.T0, t1: lv.T1, count: 6 })
  coverCandidates.value = picked.map((p) => ({ ...p, url: coverDataUrl(p.t) }))
  return coverCandidates.value
}

function coverDataUrl(t) {
  try {
    const c = document.createElement('canvas')
    c.width = 240
    c.height = 426
    const g = c.getContext('2d')
    stage.drawTo(g, t, 240, 426)
    return c.toDataURL('image/jpeg', 0.7)
  } catch { return '' }
}

function snapshotCoverFallback() {
  try {
    const c = document.createElement('canvas')
    c.width = EXPORT.w
    c.height = EXPORT.h
    const g = c.getContext('2d')
    stage.drawTo(g, stageTimeAt(stageT0.value), EXPORT.w, EXPORT.h)
    return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92))
  } catch { return null }
}

function chooseCover(c) {
  coverSelected.value = c || null
}

function clearCover() {
  coverSelected.value = null
}

async function downloadCover() {
  const lv = stage?.getLevel?.()
  if (!lv || !lv.hits?.length) return toast('当前关卡没有真实碰撞帧，无法选封面', 'error')
  buildCoverCandidates()
  const chosen = coverSelected.value || coverCandidates.value[0]
  if (!chosen) return
  try {
    const c = document.createElement('canvas')
    c.width = exportSize.value.w
    c.height = exportSize.value.h
    const g = c.getContext('2d')
    stage.drawTo(g, candidate.t, exportSize.value.w, exportSize.value.h)
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92))
    if (blob) downloadBlob(blob, `${title.value || '封面'}.jpg`)
  } catch { toast('封面生成失败', 'error') }
}


function onKey(e) {
  if (e.target && /input|textarea|select/i.test(e.target.tagName || '')) return
  if (e.code === 'Space') { e.preventDefault(); togglePlay() }
}

function onResize() {
  drawWave()
  if (cfg.ambient) resizeAmbient()
  syncStickyHeight()
}

// P2-10：移动端吸底导出条——实测条高写入页面 CSS 变量，页面底部预留等高空隙；桌面端变量不生效。
let stickyRO = null
function syncStickyHeight() {
  const bar = stickyEl.value
  const page = pageEl.value
  if (!bar || !page) return
  const h = Math.round(bar.getBoundingClientRect().height)
  if (h > 0) page.style.setProperty('--sticky-export-h', `${h}px`)
}

// P2-58 离开保护：导出/上传在途时拦路由切换与关标签页；完成/失败/取消后解除。
// 预扣兜底：关页瞬间用 keepalive fetch 发退款（身份走自定义 header，sendBeacon 带不了 header），
// 浏览器确认离开后请求仍可完成；服务端另有 TTL 超时自动退还兜底（30 分钟，随本人下一次积分请求清扫）。
function onBeforeUnload(e) {
  if (!exporting.value) {
    if (saveState.value === 'pending' || saveState.value === 'failed') {
      void cfgWrites.flush()
      e.preventDefault()
      e.returnValue = ''
    }
    return
  }
  if (activeHoldAttempt && video.value?.id) {
    api.exportRefundBeacon(video.value.id, activeHoldAttempt)
  }
  e.preventDefault(); e.returnValue = ''
}
onBeforeRouteLeave(async (to) => {
  if (!exporting.value) {
    await cfgWrites.flush()
    return saveState.value !== 'failed' || window.confirm('设置尚未保存，离开会丢失本次修改。仍要离开吗？')
  }
  leaving.value = true
  leavingTo = to
  return false
})
async function leaveExport() {
  cancelExport()
  leaving.value = false
  const to = leavingTo; leavingTo = null
  // 等在途导出/补上传落定：取消态、退预扣、清半成品都写回后再跳转，避免先卸载导致观测/清理被中断
  try { await exportPromise?.catch(() => undefined) } catch { /* 忽略 */ }
  if (to) router.push(to)
}

onMounted(() => {
  init()
  refreshPoints().catch(() => undefined)
  window.addEventListener('keydown', onKey)
  window.addEventListener('resize', onResize)
  window.addEventListener('beforeunload', onBeforeUnload)
  if (typeof ResizeObserver !== 'undefined') {
    stickyRO = new ResizeObserver(() => { syncStickyHeight(); syncDockHeight() })
    if (stickyEl.value) stickyRO.observe(stickyEl.value)
    if (sideDockEl.value) stickyRO.observe(sideDockEl.value)
  }
  syncStickyHeight()
  syncDockHeight()
})

onBeforeUnmount(() => {
  analysisAbort.abort()
  strikes.close()
  // 卸载兜底：预扣仍 held 时用 keepalive beacon 退款（普通 fetch 卸载时会被浏览器掐断）；幂等，与运行中退款不重复加积分。
  if (activeHoldAttempt && video.value?.id) {
    api.exportRefundBeacon(video.value.id, activeHoldAttempt)
    activeHoldAttempt = ''
    heldAmount.value = 0
    heldExpiresAt.value = null
  }
  disposed = true
  stickyRO?.disconnect()
  pause()
  stopElapsedTimer()
  stopExportElapsedTimer()
  if (rebuildTimer) clearTimeout(rebuildTimer)
  if (saveState.value === 'pending') void cfgWrites.flush()
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('resize', onResize)
  window.removeEventListener('beforeunload', onBeforeUnload)
  if (downloadUrl.value) URL.revokeObjectURL(downloadUrl.value)
  if (cachedBlob) { cachedBlob.blob?.close?.(); cachedBlob = null }
  if (audio) { audio.removeEventListener('ended', onAudioEnded); audio.pause(); audio.src = '' }
  disposeAmbient()
  destroyStage()
})
</script>

<template>
  <div class="drop-page" ref="pageEl">
    <canvas ref="ambientCanvas" class="ambient" :class="{ on: cfg.ambient }" />
    <header class="drop-head">
      <RouterLink class="btn ghost" to="/gallery">
        <Icon name="chevron-left" :size="16" />作品库
      </RouterLink>
      <div class="drop-title">
        <h1>{{ title || '小球坠落' }}</h1>
        <span class="tag">默认方案 · 3D 纸墙</span>
        <span
          class="tag rhythm" :class="{ cache: rhythmFrom === 'cache' }"
          :data-rhythm-source="rhythmFrom" :title="`节拍表来源：${rhythmFrom === 'cache' ? '歌曲入库缓存（未下载整段音频）' : '本次现场解码分析'} · 解析耗时 ${rhythmResolveMs}ms`"
        >{{ rhythmLabel }}</span>
      </div>
      <div class="drop-actions">
        <div class="sticky-export" ref="stickyEl" data-testid="sticky-export">
          <div class="export-bar">
          <button
            class="amb" :class="{ on: cfg.ambient }" :disabled="loading || exporting"
            :title="cfg.ambient ? '关闭氛围底（只铺页面，不进成片）' : '打开氛围底（只铺页面，不进成片）'"
            @click="toggleAmbient"
          >
            <i class="dot" /><Icon name="sparkles" :size="14" />氛围底
          </button>
          <span class="vsep" />
          <label class="fmt-field ratio-field">
            <span class="lab">比例</span>
            <select v-model="exportRatio" class="ratio" aria-label="导出比例" :disabled="exporting || loading" data-testid="export-ratio" :title="`${exportRatioInfoValue.label} · ${exportRatioInfoValue.safe}`">
              <option v-for="r in Object.keys(EXPORT_RATIOS)" :key="r" :value="r">{{ EXPORT_RATIOS[r].label }}</option>
            </select>
          </label>
          <label class="fmt-field quality-field">
            <span class="lab">画质</span>
            <select v-model="exportQuality" class="quality" aria-label="画质" :disabled="exporting" data-testid="export-quality" title="标准导出免费；高清档更高码率（最高 12Mbps），按次消耗积分">
              <option value="standard">标准（免费）</option>
              <option value="hd">{{ hdLabel }}</option>
            </select>
          </label>
          <label class="fmt-field format-field">
            <span class="lab">格式</span>
            <select v-model="exportFormat" class="fmt" aria-label="格式" :disabled="exporting || exportDisabled">
              <option v-for="f in fmtOptions" :key="f.key" :value="f.key" :disabled="!f.supported">
                {{ f.key.toUpperCase() }}{{ f.supported ? '' : '（不支持）' }}
              </option>
            </select>
          </label>
          <a v-if="downloadUrl" class="btn ghost dl download-btn" data-testid="download-btn" :href="downloadUrl" :download="downloadName" title="下载成片">
            <Icon name="download" :size="15" />下载
          </a>
          <button v-if="exporting" class="btn ghost cancel-export" data-testid="cancel-export-btn" @click="cancelExport">
            <Icon name="x" :size="15" />取消导出
          </button>
          <button v-if="!exporting && exportError.visible && exportError.kind !== 'cancelled'" class="btn primary retry-export" data-testid="retry-export-btn" @click="retryExport">
            <Icon :name="exportError.retryUpload ? 'upload' : 'film'" :size="15" />{{ exportError.retryUpload ? '只重试上传' : '重新编码' }}
          </button>
          <span v-if="!exporting" class="export-estimate" data-testid="export-estimate" :title="exportEstimateText">{{ exportEstimateText }}</span>
          <button class="btn primary go export-btn" data-testid="export-btn" :disabled="exporting || loading || silentBuilding || !stage || !frostGuard.ok || exportDisabled" @click="onExport">
            <Icon :name="exporting ? 'loader' : 'film'" :size="15" :class="{ spin: exporting }" />
            {{ exporting ? exportHint : '导出并保存' }}
          </button>
          </div>
        </div>
        <p v-if="fmtNote" class="fmt-note" data-testid="fmt-note">{{ fmtNote }}</p>
        <div v-if="exportDisabled" class="fmt-unsupported" data-testid="export-unsupported">
          <p class="err-title">当前浏览器不支持在本站录制 MP4 / WebM 成片</p>
          <p class="err">请在桌面版 Chrome / Edge / Safari 浏览器打开本作品后再导出。</p>
          <div class="err-actions">
            <!-- 已有成片出口：本会话刚导出的走 blob，历史成片走作品行的 result_url（不能只绑 blob，否则老作品在降级态下拿不到下载） -->
            <a v-if="downloadUrl || video?.resultUrl" class="btn ghost dl download-btn" data-testid="fmt-download" :href="downloadUrl || video.resultUrl" :download="downloadName">下载已有成片</a>
            <button v-if="video?.resultUrl" type="button" class="btn ghost" data-testid="fmt-share" @click="openShareDialog">复制分享链接</button>
            <a class="btn ghost" data-testid="fmt-gallery" href="#/gallery">去作品库查看</a>
          </div>
        </div>
      </div>
    </header>

    <main class="drop-main">
      <div class="stage-col">
        <div class="stage-box">
          <canvas ref="canvasEl" class="stage-canvas" />
          <template v-if="cfg.safe">
            <div class="safe top"><span>上 8% 安全区（平台状态栏/标题）</span></div>
            <div class="safe bottom"><span>下 20% 安全区（平台按钮/文案）</span></div>
          </template>
          <div v-if="loading || stageError.visible || errorText" class="stage-mask">
            <template v-if="stageError.visible">
              <p class="err-title">{{ stageError.title }}</p>
              <p class="err">{{ stageError.reason }}</p>
              <p v-if="stageError.pureMusicNote" class="err-note">{{ stageError.pureMusicNote }}</p>
              <div class="err-actions">
                <button v-if="stageError.canRetry" type="button" class="btn primary" @click="retryStage">
                  <Icon name="loader" :size="14" />重试建台
                </button>
                <button type="button" class="btn ghost" @click="retryAsPureMusic">换成纯音乐</button>
                <RouterLink class="btn ghost" to="/gallery">回作品库</RouterLink>
              </div>
              <details class="err-detail">
                <summary>诊断详情</summary>
                <span>阶段：{{ stageError.kind }}</span>
                <span v-if="stageError.tries">版次：第 {{ stageError.version }} / {{ stageError.tries }} 版 · 已用 {{ stageError.elapsedSec }} 秒</span>
                <span>WebGL：{{ webglOk ? '可用' : '不可用' }}</span>
                <code>{{ stageError.detail }}</code>
              </details>
            </template>
            <template v-else-if="errorText">
              <p class="err">{{ errorText }}</p>
              <RouterLink class="btn ghost" to="/gallery">回作品库</RouterLink>
            </template>
            <template v-else>
              <span class="spin-ring"></span>
              <p>{{ progressLine || loadingText }}</p>
              <p v-if="etaLine" class="err-note">{{ etaLine }}</p>
              <p v-if="elapsedLine" class="err-note">{{ elapsedLine }}</p>
            </template>
          </div>
          <!-- v3.113 / P2-77：生成中遮罩。覆盖预览画布（成片帧已改画离屏画布），提供动画 + 真值进度 + 取消入口 -->
          <div v-else-if="exporting" class="export-mask" data-testid="export-mask" role="status" aria-live="polite">
            <div class="em-visual" :class="{ indet: exportIndeterminate }" aria-hidden="true">
              <svg class="em-ring" viewBox="0 0 120 120">
                <defs>
                  <linearGradient id="emGrad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stop-color="#8fd4ff" />
                    <stop offset="1" stop-color="#b79aff" />
                  </linearGradient>
                </defs>
                <circle class="em-track" cx="60" cy="60" r="52" />
                <circle
                  class="em-arc" cx="60" cy="60" r="52"
                  :stroke-dasharray="exportRingDash" :stroke-dashoffset="exportRingOffset"
                />
              </svg>
              <div class="em-emblem">
                <b v-if="exportDeterminate" class="em-pct">{{ Math.round(exportPctSafe) }}<small>%</small></b>
                <Icon v-else name="film" :size="26" />
              </div>
            </div>
            <p class="em-title">{{ exportOverlayTitle }}</p>
            <p v-if="exportOverlaySub" class="em-sub">{{ exportOverlaySub }}</p>
            <div class="em-bar" :class="{ indet: exportIndeterminate }">
              <i :style="exportIndeterminate ? undefined : { width: `${exportPctSafe}%` }"></i>
            </div>
            <p class="export-elapsed"><span class="em-nowrap">{{ exportHint }}</span><span v-if="exportElapsed > 0" class="em-nowrap">· 已用 {{ exportElapsed }} 秒</span></p>
            <button type="button" class="btn ghost em-cancel" data-testid="cancel-export-overlay" @click="cancelExport">
              <Icon name="x" :size="13" />取消生成
            </button>
          </div>
          <div v-if="exporting" class="export-strip"><i :style="{ width: `${exportPct}%` }"></i></div>
          <div v-if="exportError.visible" class="export-error" data-testid="export-error">
            <p class="err-title">{{ exportError.title }}</p>
            <p class="err">{{ exportError.reason }}</p>
            <p v-if="exportError.refundable" class="err-note">高清导出积分已暂扣 {{ exportError.heldAmount }} 分：重试成功才结算；放弃则退还；若{{ heldTtlMinutes != null ? ` ${heldTtlMinutes} 分钟内` : '' }}未完成将自动退还。</p>
            <div class="err-actions">
              <button v-if="!exportError.refunded && exportError.kind !== 'cancelled'" class="btn primary retry-export" data-testid="retry-export-btn" @click="retryExport">
                {{ exportError.retryUpload ? '只重试上传' : '重新编码' }}
              </button>
              <button v-if="exportError.refundable" class="btn ghost refund-export" data-testid="refund-export-btn" @click="refundAndAbort">
                放弃并退款{{ exportError.heldAmount > 0 ? `（退 ${exportError.heldAmount} 分）` : '' }}
              </button>
            </div>
            <details v-if="!exportError.refunded" class="err-detail">
              <summary>诊断详情</summary>
              <code>{{ exportError.detail }}</code>
            </details>
          </div>
        </div>
        <div v-if="leaving" class="leave-mask" data-testid="leave-mask">
          <div class="leave-box">
            <p class="err-title">导出 / 上传还在进行中</p>
            <p class="err">现在离开会取消本次成片，已编码的临时文件不会登记到作品库。</p>
            <div class="err-actions">
              <button class="btn primary" @click="leaving = false">继续导出</button>
              <button class="btn ghost" @click="leaveExport">放弃并离开</button>
            </div>
          </div>
        </div>
        <div v-if="canDuet && stage && !loading && !exporting" class="wall-controls">
          <button type="button" class="btn ghost sm" data-testid="wall-play" @click="togglePlay">
            <Icon :name="playing ? 'pause' : 'play'" :size="14" />{{ playing ? '暂停' : '播放' }}
          </button>
          <template v-if="showDuet">
            <button type="button" class="btn ghost sm" :aria-pressed="duet" data-testid="wall-duet"
              @click="toggleDuet">
              <i class="duet-pair" aria-hidden="true"></i>双球合奏
            </button>
            <span>{{ ensemble?.input === 'relay' ? '斜板弹跳 · 轮流接拍' : ensemble ? '动态合奏' : '按原编排' }}</span>
          </template>
        </div>
        <p v-if="stage && !loading && !exporting && !video?.resultUrl" class="stage-hint preview-first" data-testid="preview-first-hint">
          <b>先预览，满意再保存：</b>点播放 / 拖动进度条 / 换一套都可以；确认效果后点右上角「导出并保存」，才会开始编码并保存到作品库。
        </p>
        <p class="stage-hint">
          安全区只是叠加提示，不进成片；氛围底也只铺在页面上，成片仍是纯代码渲染的纸墙画面。
        </p>

        <QualityReport :report="exportReport" :has-result="!!video?.resultUrl"
          @download-md="downloadReport('md')" @download-json="downloadReport('json')"
          @copy="copyReport" @share="openShareDialog" />
      </div>

      <aside class="drop-side" :class="{ locked: exporting }" :inert="exporting" :aria-disabled="exporting ? 'true' : undefined">
        <!-- v3.200 常驻播放坞：播放/进度/速度/画质与分组导航一起吸顶，调节任意参数都不必滚回顶部 -->
        <div class="side-dock" ref="sideDockEl" data-testid="side-dock">
          <PlaybackControls :playing="playing" :loading="loading" :exporting="exporting" :stage-ready="!!stage"
            :playback-speed="playbackSpeed" :preview-quality="previewQuality" :preview-quality-reason="previewQualityReason"
            :preview-quality-suggest="previewQualitySuggest" :preview-quality-fps="previewQualityFps"
            :pct="pct" :time-label="timeLabel" :section-count="sections.length" :line-count="originLines.length"
            @play="togglePlay" @rebuild="rebuild" @speed="setPlaybackSpeed" @quality="setPreviewQuality"
            @seek="seekTo(stageT0 + (Number($event.target.value) / 1000) * totalSec)" />
          <nav class="side-nav" aria-label="参数分组">
            <button v-for="g in panelGroups" :key="g.id" v-show="!g.multi || !isClassic" type="button"
              class="nav-chip" :class="{ active: activeGroup === g.id }"
              :data-testid="`panel-nav-${g.id}`" @click="jumpToGroup(g.id)">{{ g.label }}</button>
          </nav>
        </div>

        <div class="workflow-guide" data-testid="workflow-guide" aria-label="出片流程">
          <div class="wg-head">
            <strong>三步出片</strong>
            <span class="wg-mode" :class="{ experimental: !isClassic }" data-testid="workflow-mode">
              {{ isClassic ? '经典模式 · 默认' : '多球增强 · 实验' }}
            </span>
          </div>
          <ol class="wg-steps">
            <li><b>1</b><span>选画风</span></li>
            <li><b>2</b><span>试听 / 换一套</span></li>
            <li><b>3</b><span>导出并保存</span></li>
          </ol>
        </div>

        <section class="drop-group" data-group="visual">
          <div class="group-head">
            <h2>画面与风格</h2>
            <button type="button" class="mini" @click="toggleGroup('visual')">{{ collapsedGroups.visual ? '展开' : '收起' }}</button>
          </div>
          <div v-show="!collapsedGroups.visual" class="group-body">
            <StyleTemplatePanel :style="styleKey" :scheme-name="currentStyle.name" :styles="DROP_STYLES"
              :current="currentStyle" :swatch="styleSwatch" :loading="loading" :exporting="exporting"
              @change="setStyle" />
            <ModePanel title="效果模式" testid="render-mode" :current="renderModeKey" :modes="RENDER_MODES"
              :info="renderModeInfo" aria-label="效果模式" :hint="renderModeHint"
              :loading="loading" :exporting="exporting" :silent-building="silentBuilding"
              @change="setRenderMode" />
            <StyleCompareCard :items="compareViews" :busy="compareBusy" :active-key="compareActive"
              @refresh="refreshStyleCompare" @preview="refreshStyleCompare" @apply="previewAndApplyCompare" />
          </div>
        </section>

        <section v-if="!isClassic" class="drop-group" data-group="multi">
          <div class="group-head">
            <h2>多球与机关</h2>
            <button type="button" class="mini" @click="toggleGroup('multi')">{{ collapsedGroups.multi ? '展开' : '收起' }}</button>
          </div>
          <div v-show="!collapsedGroups.multi" class="group-body">
            <SplitPanel :duet="duet" :can-duet="canDuet" :ensemble-enabled="cfg.ensemble.enabled"
              :ensemble-events="ensemble?.events.length || 0" :ensemble-plan="ensemble" :settings="cfg.ensemble"
              :split-key="splitKey" :split-effective="splitEffective" :balls-effective="ballsEffective"
              :split-fallback="splitFallback" :save-state="saveState"
              :active-bands="activeBands" :enabled-bands="enabledBands" :band-info="bandInfo"
              :disabled-bands="cfg.disabledBands || []" :balls="cfg.balls" :sections="sections"
              :duration-ms="durationMs" :time="Math.round(stageTimeAt(currentT) * 1000)"
              :looping="!!audition" :ensemble-note="ensembleNote"
              :loading="loading" :exporting="exporting" :silent-building="silentBuilding"
              @split="setSplit" @toggle-duet="toggleDuet" @ensemble="changeEnsemble"
              @listen="listenTo" @sound="setSound" @toggle-band="toggleBand" @balls="setBalls"
              @flush-save="cfgWrites.flush()" />
            <CameraModePanel :current="currentCameraMode" :loading="loading" :exporting="exporting" :silent-building="silentBuilding"
              @change="setCameraMode" />
            <SceneWorldPanel :current="sceneMode" :loading="loading" :exporting="exporting" :silent-building="silentBuilding"
              @change="setScene" />
            <MaterialPanel :current="currentMaterialMode" :loading="loading" :exporting="exporting" :silent-building="silentBuilding"
              @change="setMaterial" />
            <InstrumentPanel :plan="instrumentPlanData" :label="instrumentLabel" :loading="loading" :exporting="exporting" :silent-building="silentBuilding"
              @mode="setInstrumentMode" @role="setInstrumentRole" />
            <BallIdentityPanel :current="ballTrailMode" :loading="loading" :exporting="exporting" :silent-building="silentBuilding"
              @change="setBallTrail" />
            <ModePanel title="音乐驱动环境" testid="music-ambient" :current="musicAmbientMode" :modes="AUTO_STYLE_MODES" :info="musicAmbientModeInfo"
              :aria-label="`音乐驱动环境`" :hint="musicAmbientHint" :loading="loading" :exporting="exporting" :silent-building="silentBuilding"
              @change="setMusicAmbient" />
            <ModePanel title="创意片头片尾" testid="intro-outro" :current="introOutroMode" :modes="INTRO_OUTRO_MODES" :info="introOutroModeInfo"
              :aria-label="`创意片头片尾`" :hint="introOutroHint" :loading="loading" :exporting="exporting" :silent-building="silentBuilding"
              @change="setIntroOutro" />
            <ModePanel title="机关连锁" testid="chain" :current="chainMode" :modes="CHAIN_MODES" :info="chainModeInfo"
              :aria-label="`机关连锁`" :hint="chainHint" :loading="loading" :exporting="exporting" :silent-building="silentBuilding"
              @change="setChain" />
          </div>
        </section>

        <section class="drop-group" data-group="align">
          <div class="group-head">
            <h2>节拍与对位</h2>
            <button type="button" class="mini" @click="toggleGroup('align')">{{ collapsedGroups.align ? '展开' : '收起' }}</button>
          </div>
          <div v-show="!collapsedGroups.align" class="group-body">
            <AlignmentPanel :running="autoAlign.running" :ab="autoAlign.ab" :report="autoAlign.report"
              :disabled="loading || exporting || !stage" :slider-disabled="loading || !stage"
              :offset-ms="offMs()" :max-shift="MAX_SHIFT_MS" :suggested="suggested"
              :snap="cfg.snap" :snap-ms="SNAP_MS" :low-conf="LOW_CONF"
              :has-line-shifts="!!cfg.lineShifts.length" :vocal-label="vocalLabel" :align-label="alignLabel"
              @auto-align="runAutoAlign" @ab="playAB" @offset="onOffsetChangeValue"
              @apply-suggested="applySuggested" @zero="cfg.offsetMs = 0; drawAt(currentT)"
              @reset-shifts="resetLineShifts" @update:snap="onSnapToggle"
              @wave-down="onWaveDown" @wave-move="onWaveMove" @wave-up="onWaveUp" @canvas-ready="bindWaveEl" />
          </div>
        </section>

        <section class="drop-group" data-group="lyrics">
          <div class="group-head">
            <h2>歌词与适配</h2>
            <button type="button" class="mini" @click="toggleGroup('lyrics')">{{ collapsedGroups.lyrics ? '展开' : '收起' }}</button>
          </div>
          <div v-show="!collapsedGroups.lyrics" class="group-body">
            <FrostGuardCard :verdict="frostGuard.verdict" :show="!!(frostGuard.verdict && !frostGuard.ok)" :max-chars="MARBLE_LIMITS.maxChars"
              @split-lines="applyAutoSplitDrop" @fit-lines="applyAutoFitDrop" @open-lyrics="openLyrics" @pure-music="toPureMusicDrop" />
            <LyricNotes :lyrics-off="cfg.lyricsOff" :fit="lyricsFit" :fit-text="lyricsFitText"
              :auto-style="cfg.autoStyle" :lyrics-orig="cfg.lyricsOrig"
              @enable-lyrics="enableLyricsFromPure" @open-lyrics="openLyrics" @pure="toPureMusicDrop"
              @switch-style="switchAutoStyle" @restore-original="restoreOriginalLyrics" />
            <LyricPanel :panel="lyricPanel" :source="lyricsSource" :source-label="lyricsSourceLabel"
              :line-count="originLines.length" :lyrics-off="cfg.lyricsOff"
              @toggle="openLyrics" @search="doSearch" @apply="applyResult"
              @import="importPasted" @file="onLyricFile" @clear="clearLyrics" />
          </div>
        </section>

        <section class="drop-group" data-group="sections">
          <div class="group-head">
            <h2>分段与墙色</h2>
            <button type="button" class="mini" @click="toggleGroup('sections')">{{ collapsedGroups.sections ? '展开' : '收起' }}</button>
          </div>
          <div v-show="!collapsedGroups.sections" class="group-body">
            <StructureCard v-if="structureInfo" :info="structureInfo" :label-for="structureLabelFor" @change-label="setStructureLabel" />
            <SectionPanel :sections="sections" :structure-label-for="structureLabelFor" :theme-of-section="themeOfSection"
              :prop-options="propOptions" :prop-label="propLabel" :off-sec="offSec" :current-t="currentT"
              :lost-edits="lostEdits" :exporting="exporting" :busy="loading"
              @edit="editSection" @reset="resetSection" @clear-lost="clearLostEdits" />
          </div>
        </section>

        <section class="drop-group" data-group="tools">
          <div class="group-head">
            <h2>校验与作品</h2>
            <button type="button" class="mini" @click="toggleGroup('tools')">{{ collapsedGroups.tools ? '展开' : '收起' }}</button>
          </div>
          <div v-show="!collapsedGroups.tools" class="group-body">
            <PrecheckCard :precheck="precheck" :precheck-anomaly="precheck.anomaly" :ensemble="!!ensemble"
              :loop="cfg.loop" :safe="cfg.safe" :ignore-precheck="cfg.ignorePrecheck"
              :busy="loading || exporting" :stage-ready="!!stage"
              @run="runPrecheck()" @ignore="ignorePrecheckIssue" @restore="restorePrecheckIssue"
              @update:loop="cfg.loop = $event" @update:safe="cfg.safe = $event"
              @update:ignore-precheck="cfg.ignorePrecheck = $event" />
            <DiagnosticTimeline v-if="diagnosticTimeline" :timeline="diagnosticTimeline" :zoom="diagnosticZoom"
              :center-sec="diagnosticCenterSec()" :loop="diagnosticLoop" :problems="problemTimes(diagnosticTimeline)"
              :off-sec="offSec"
              @zoom="setDiagnosticZoom" @jump="jumpToProblem" @clear-loop="clearDiagnosticLoop"
              @seek="seekTo(stageT0 + $event - offSec())" />
            <CoverCard :items="coverCandidates" :selected="coverSelected" :busy="loading || exporting"
              :stage-ready="!!stage" :stage-t0="stageT0" :fmt-time="fmtTime"
              @refresh="buildCoverCandidates" @choose="chooseCover" @clear="clearCover"
              @download="downloadCover" />
            <VersionPanel :export-state="exportState" :can-undo="versionHistory.canUndo" :can-redo="versionHistory.canRedo"
              :has-exported="!!video?.resultUrl" :versions="savedVersions" :presets="presetList" :preset-label="presetLabel"
              :loading="loading" :exporting="exporting" :copying="copying"
              @undo="undoVersion" @redo="redoVersion" @copy="copyVersion" @restore-export="restoreExportConfig"
              @save-version="saveCurrentVersion" @restore-version="restoreVersion" @delete-version="deleteVersion"
              @save-preset="saveCurrentPreset" @apply-preset="applySavedPreset" @rename-preset="renameSavedPreset"
              @delete-preset="deleteSavedPreset" @update:preset-label="presetLabel = $event" />
          </div>
        </section>
      </aside>
    </main>
    <ShareDialog :open="shareOpen" :video="video" @close="shareOpen = false" />
  </div>
</template>

<style>
/* 页面级命名空间：侧栏拆分为子组件后仍共享工作台样式。 */
.drop-page { position: relative; min-height: 100vh; padding: 18px clamp(14px, 3vw, 40px) 40px; color: var(--fg, #f4f1ff); }
.drop-page .ambient { position: fixed; inset: 0; width: 100vw; height: 100vh; opacity: 0; pointer-events: none; z-index: 0; transition: opacity .6s; filter: saturate(.9) blur(2px); }
.drop-page .ambient.on { opacity: .5; }
.drop-page .drop-head, .drop-page .drop-main { position: relative; z-index: 1; }
.drop-page .drop-head { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-bottom: 16px; }
.drop-page .drop-title { display: flex; align-items: center; gap: 10px; min-width: 0; flex: 0 1 auto; }
.drop-page .drop-title h1 { font-size: 20px; margin: 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drop-page .tag { font-size: 11px; padding: 3px 8px; border-radius: 999px; background: rgba(255,255,255,.1); color: #d8d2ff; white-space: nowrap; }
/* 节拍来源标签（v3.36）：命中入库缓存给绿色底，提醒这次没有重下整段音频 */
.drop-page .tag.rhythm { color: #cfd6ff; border: 1px solid rgba(255,255,255,.14); background: rgba(255,255,255,.055); font-variant-numeric: tabular-nums; }
.drop-page .tag.rhythm.cache { color: #b9f2d8; border-color: rgba(139,232,192,.42); background: rgba(139,232,192,.1); }
/* 导出工具条：一条胶囊装下「氛围底 / 格式 / 下载 / 导出」，避免全局 select{width:100%} 把按钮挤成三行 */
.drop-page .drop-actions { margin-left: auto; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; min-width: 0; }
/* P2-10：吸底条外层。桌面端是普通流式容器；移动端由 @media(max-width:760px) 改为 fixed 吸底常驻 */
.drop-page .sticky-export { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; min-width: 0; }
.drop-page .export-bar {
  display: flex; align-items: center; gap: 6px; padding: 5px;
  border-radius: 14px; background: rgba(255,255,255,.045);
  border: 1px solid rgba(255,255,255,.09); backdrop-filter: blur(6px);
}
.drop-page .export-bar .btn { height: 34px; padding: 0 13px; border-radius: 10px; font-size: 12.5px; white-space: nowrap; }
.drop-page .export-bar .go { min-width: 122px; justify-content: center; }
.drop-page .export-bar .dl { color: #b9f3d8; border-color: rgba(139,232,192,.4); background: rgba(139,232,192,.08); }
.drop-page .export-bar .vsep { width: 1px; height: 18px; background: rgba(255,255,255,.1); margin: 0 2px; }
.drop-page .export-bar .amb {
  height: 34px; display: inline-flex; align-items: center; gap: 6px; padding: 0 11px;
  border-radius: 10px; border: 1px solid transparent; background: transparent;
  color: #b9b2d6; font: inherit; font-size: 12.5px; cursor: pointer; white-space: nowrap;
  transition: background .16s, color .16s, border-color .16s;
}
.drop-page .export-bar .amb:hover:not(:disabled) { background: rgba(255,255,255,.06); color: #fff; }
.drop-page .export-bar .amb.on { background: rgba(160,140,255,.16); border-color: rgba(160,140,255,.45); color: #ded8ff; }
.drop-page .export-bar .amb:disabled { opacity: .5; cursor: not-allowed; }
.drop-page .export-bar .amb .dot { width: 6px; height: 6px; border-radius: 50%; background: #6b657f; }
.drop-page .export-bar .amb.on .dot { background: #b9a6ff; box-shadow: 0 0 6px rgba(185,166,255,.85); }
.drop-page .export-bar .fmt-field { display: inline-flex; align-items: center; gap: 6px; padding-left: 6px; margin: 0; }
.drop-page .export-bar .fmt-field .lab { font-size: 11px; color: #8f88ad; white-space: nowrap; }
/* P2-62：能力不足时的可读降级——格式受限说明 + 全不可用面板，禁止静默置灰 */
.drop-page .fmt-note { margin: 0; font-size: 11.5px; color: #e6c9a6; text-align: right; max-width: 420px; }
.drop-page .fmt-unsupported {
  max-width: 420px; padding: 12px 14px; border-radius: 14px;
  background: rgba(255, 190, 120, .08); border: 1px solid rgba(255, 190, 120, .28);
  display: flex; flex-direction: column; gap: 6px;
}
.drop-page .fmt-unsupported .err-title { margin: 0; font-size: 13px; font-weight: 600; color: #f3d7b2; }
.drop-page .fmt-unsupported .err { margin: 0; font-size: 12px; color: #d9c9b6; }
.drop-page .fmt-unsupported .err-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.drop-page .fmt-unsupported .btn { height: 32px; padding: 0 12px; border-radius: 10px; font-size: 12px; }
.drop-page .export-bar .fmt, .drop-page .export-bar .quality {
  width: auto; min-width: 86px; height: 34px; padding: 0 30px 0 10px;
  border-radius: 10px; font-size: 12px; font-weight: 600;
  background-color: rgba(255,255,255,.05); border-color: rgba(255,255,255,.14);
}
@media (max-width: 760px) {
  .drop-page .drop-title { flex: 1 1 0; }
  .drop-page .drop-title h1 { font-size: 17px; }
  .drop-page .tag { display: none; }            /* 窄屏省掉「默认方案」标签，把宽度让给标题，避免横向溢出 */
  .drop-page .drop-actions { width: 100%; }
  /* P2-10：头部层级高于主内容区，否则吸底条被压在 main 子元素之下、按钮点不透 */
  .drop-page .drop-head { z-index: 31; }
  /* P2-10：导出操作条吸底常驻（fixed + 安全区 + 毛玻璃 + 上边分隔）；z-index 低于 leave-mask(60)/toast-host(130) */
  .drop-page .sticky-export {
    position: fixed; left: 0; right: 0; bottom: 0; z-index: 30;
    align-items: stretch;
    padding: 10px 12px calc(10px + env(safe-area-inset-bottom));
    background: rgba(17, 14, 26, .88);
    backdrop-filter: blur(14px) saturate(.92);
    -webkit-backdrop-filter: blur(14px) saturate(.92);
    border-top: 1px solid rgba(255, 255, 255, .1);
    box-shadow: 0 -10px 30px rgba(0, 0, 0, .3);
  }
  .drop-page .export-bar { width: 100%; flex-wrap: wrap; }
  .drop-page .export-bar .fmt-field { flex: 1 1 auto; }
  .drop-page .export-bar .go { flex: 1 1 130px; }
}
.drop-page .drop-main { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 18px; align-items: start; }
@media (max-width: 980px) { .drop-page .drop-main { grid-template-columns: minmax(0, 1fr); } }
.drop-page .stage-col { display: flex; flex-direction: column; align-items: center; gap: 10px; position: sticky; top: 12px; }
@media (max-width: 980px) { .drop-page .stage-col { position: static; } }
.drop-page .stage-box { position: relative; justify-self: center; width: min(100%, 360px); aspect-ratio: 9 / 16; border-radius: 20px; overflow: hidden; background: #14121c; box-shadow: 0 24px 60px rgba(0,0,0,.45); }
.drop-page .wall-controls { display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap; font-size: 11px; color: #afaabb; }
.drop-page .wall-controls button[aria-pressed="true"] { background: #342c48; border-color: #9f86dc; color: #f3eeff; }
.drop-page .duet-pair { width: 10px; height: 10px; border-radius: 50%; background: #ffc94f; box-shadow: 8px 0 #579bf7; margin-right: 9px; }
.drop-page .stage-canvas { display: block; width: 100%; height: 100%; }
.drop-page .stage-hint { max-width: 380px; margin: 0; font-size: 11px; line-height: 1.6; opacity: .55; text-align: center; }
.drop-page .stage-hint.preview-first { max-width: 460px; opacity: .9; color: #ffe2a8; padding: 7px 12px; border-radius: 10px; background: rgba(255,208,138,.08); border: 1px solid rgba(255,208,138,.22); }
.drop-page .stage-hint.preview-first b { color: #ffd18a; font-weight: 650; }
.drop-page .safe { position: absolute; left: 0; right: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; border: 1px dashed rgba(255,120,120,.6); background: rgba(255,80,80,.10); }
.drop-page .safe span { font-size: 10px; color: #ffd9d9; background: rgba(0,0,0,.35); padding: 2px 6px; border-radius: 6px; }
.drop-page .safe.top { top: 0; height: 8%; align-items: flex-start; padding-top: 4px; }
.drop-page .safe.bottom { bottom: 0; height: 20%; align-items: flex-end; padding-bottom: 6px; }
.drop-page .stage-mask { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; background: rgba(12,10,20,.72); backdrop-filter: blur(6px); text-align: center; padding: 24px; font-size: 13px; }
.drop-page .stage-mask .err { color: #ffb3b3; line-height: 1.6; }
.drop-page .stage-mask .err-title { color: #fff; font-weight: 700; font-size: 15px; line-height: 1.5; }
.drop-page .stage-mask .err-note { color: rgba(255,255,255,.62); font-size: 12px; line-height: 1.5; }
.drop-page .stage-mask .err-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
.drop-page .stage-mask .err-detail { font-size: 12px; color: rgba(255,255,255,.7); max-width: 100%; }
.drop-page .stage-mask .err-detail summary { cursor: pointer; color: #b9a6ff; }
.drop-page .stage-mask .err-detail span { display: block; margin-top: 6px; line-height: 1.5; word-break: break-all; }
.drop-page .stage-mask .err-detail code { display: block; margin-top: 6px; padding: 8px; border-radius: 8px; background: rgba(255,255,255,.06); color: rgba(255,255,255,.75); white-space: pre-wrap; word-break: break-all; max-height: 96px; overflow: auto; }
.drop-page .spin-ring { width: 30px; height: 30px; border-radius: 50%; border: 3px solid rgba(255,255,255,.2); border-top-color: #b79aff; animation: spin 900ms linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.drop-page .report-card {
  margin-top: 10px; padding: 12px 14px; border-radius: 12px;
  background: rgba(255,255,255,.045); border: 1px solid rgba(255,255,255,.09);
}
.drop-page .report-card .rc-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.drop-page .report-card .rc-head b { font-size: 13px; }
.drop-page .report-card .rc-head b.good { color: #8ef0b6; }
.drop-page .report-card .rc-head b.warn { color: #ffb066; }
.drop-page .report-card .rc-line { margin: 6px 0 0; font-size: 12px; color: rgba(255,255,255,.62); }
.drop-page .report-card .rc-issues { margin: 8px 0 0; padding-left: 16px; font-size: 12px; color: rgba(255,255,255,.7); }
.drop-page .report-card .rc-issues li.warn { color: #ffb066; }
.drop-page .report-card .rc-issues li.info { color: rgba(255,255,255,.55); }
.drop-page .report-card .rc-actions { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }

.drop-page .export-strip { position: absolute; left: 0; right: 0; bottom: 0; z-index: 4; height: 5px; background: rgba(255,255,255,.12); }
.drop-page .export-strip i { display: block; height: 100%; background: linear-gradient(90deg, #8fd4ff, #b79aff); transition: width .2s; }
/* v3.113 / P2-77：导出/生成中遮罩（覆盖预览画布 + 动画 + 真值进度 + 取消） */
.drop-page .export-mask {
  position: absolute; inset: 0; z-index: 3;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 9px;
  padding: 20px 22px 34px;
  background: radial-gradient(120% 80% at 50% 30%, rgba(40,34,70,.82), rgba(10,9,18,.94) 70%);
  backdrop-filter: blur(14px) saturate(.9);
  text-align: center;
}
.drop-page .em-visual { position: relative; width: 112px; height: 112px; margin-bottom: 4px; }
.drop-page .em-ring { width: 100%; height: 100%; transform: rotate(-90deg); filter: drop-shadow(0 0 12px rgba(160,140,255,.35)); }
.drop-page .em-ring .em-track { fill: none; stroke: rgba(255,255,255,.12); stroke-width: 7; }
.drop-page .em-ring .em-arc { fill: none; stroke: url(#emGrad); stroke-width: 7; stroke-linecap: round; transition: stroke-dashoffset .28s linear; }
.drop-page .em-visual.indet .em-ring { animation: emSpin 1.5s linear infinite; }
.drop-page .em-visual.indet .em-ring .em-arc { transition: none; }
.drop-page .em-emblem {
  position: absolute; inset: 21px; border-radius: 50%;
  display: grid; place-items: center; color: #e9e4ff;
  background: radial-gradient(circle at 34% 28%, rgba(183,154,255,.38), rgba(143,212,255,.12) 62%, rgba(255,255,255,.04));
  box-shadow: inset 0 0 0 1px rgba(255,255,255,.16), 0 8px 22px rgba(0,0,0,.35);
}
.drop-page .em-visual.indet .em-emblem { animation: emPulse 1.9s ease-in-out infinite; }
.drop-page .em-pct { font-size: 22px; font-weight: 750; font-variant-numeric: tabular-nums; letter-spacing: -.01em; line-height: 1; }
.drop-page .em-pct small { font-size: 11px; font-weight: 600; opacity: .75; margin-left: 1px; }
.drop-page .em-title { margin: 0; font-size: 15px; font-weight: 700; color: #fff; letter-spacing: .02em; }
.drop-page .em-sub { margin: 0; font-size: 11.5px; line-height: 1.55; color: rgba(255,255,255,.64); max-width: 252px; }
.drop-page .em-bar { width: 100%; max-width: 224px; height: 6px; border-radius: 999px; background: rgba(255,255,255,.12); overflow: hidden; }
.drop-page .em-bar i { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #8fd4ff, #b79aff); transition: width .18s linear; }
.drop-page .em-bar.indet i { width: 42%; animation: emSlide 1.25s ease-in-out infinite; }
.drop-page .export-mask .export-elapsed { margin: 0; max-width: 100%; display: flex; flex-wrap: wrap; justify-content: center; gap: 2px 5px; font-size: 12px; line-height: 1.5; color: #d9d4ff; font-variant-numeric: tabular-nums; min-height: 18px; }
.drop-page .export-mask .export-elapsed .em-nowrap { white-space: nowrap; }
.drop-page .export-mask .em-cancel { margin-top: 6px; height: 34px; padding: 0 15px; border-radius: 999px; font-size: 12.5px; }
.drop-page .export-mask .em-cancel:hover { background: rgba(255,255,255,.12); }
@keyframes emSpin { from { transform: rotate(-90deg); } to { transform: rotate(270deg); } }
@keyframes emPulse { 0%, 100% { transform: scale(1); opacity: .92; } 50% { transform: scale(1.05); opacity: 1; } }
@keyframes emSlide { 0% { transform: translateX(-110%); } 100% { transform: translateX(280%); } }
@media (prefers-reduced-motion: reduce) {
  .drop-page .em-visual.indet .em-ring, .drop-page .em-visual.indet .em-emblem, .drop-page .em-bar.indet i { animation-duration: 6s; }
}
.drop-page .export-elapsed { margin: 6px 2px 0; font-size: 12px; color: rgba(255,255,255,.7); }
.drop-page .export-error { margin-top: 10px; padding: 12px 14px; border-radius: 12px; background: rgba(255,120,120,.08); border: 1px solid rgba(255,120,120,.22); }
.drop-page .export-error .err-title { margin: 0 0 4px; font-size: 14px; color: #ff9e9e; }
.drop-page .export-error .err { margin: 0 0 8px; font-size: 12px; color: rgba(255,255,255,.72); }
.drop-page .export-error .err-detail { margin-top: 8px; font-size: 11px; color: rgba(255,255,255,.5); }
.drop-page .leave-mask { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; background: rgba(0,0,0,.55); }
.drop-page .leave-box { max-width: 320px; padding: 18px 20px; border-radius: 14px; background: #1c2130; border: 1px solid rgba(255,255,255,.12); }
.drop-page .leave-box p { margin: 0 0 10px; font-size: 13px; }
.drop-page .drop-side { display: flex; flex-direction: column; gap: 8px; max-height: calc(100vh - 110px); overflow: auto; padding-right: 2px; transition: opacity .2s; }
/* v3.113：导出/生成中锁定侧栏交互（避免点「播放 / 换一套 / 改分段」没反应或改到正在导出的配置） */
.drop-page .drop-side.locked { opacity: .5; pointer-events: none; user-select: none; }
.drop-page .card { background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.1); border-radius: 16px; padding: 14px; }
.drop-page .frost-guard { border-color: rgba(255,120,140,.32); color: #ffc9d0; }
.drop-page .lyric-fit-note { border-color: rgba(120,220,170,.28); background: rgba(80,190,140,.06); }
.drop-page .lyric-pure-note { border-color: rgba(160,180,220,.28); background: rgba(130,150,200,.06); }
.drop-page .lyric-pure-note .fit-title { color: #d5dff2; }
.drop-page .fit-ico.pure { background: rgba(150,170,220,.2); color: #c7d4f0; }
.drop-page .fit-title { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: #c9f3dc; }
.drop-page .fit-ico { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 50%; background: rgba(100,220,160,.2); color: #9be7c4; flex: none; }
.drop-page .fit-text { margin: 6px 0 0; font-size: 11.5px; line-height: 1.55; color: #b7d8c7; }
.drop-page .fit-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.drop-page .orig-lyrics { margin-top: 8px; font-size: 11.5px; color: #b7d8c7; }
.drop-page .orig-lyrics summary { cursor: pointer; color: #cfe9db; user-select: none; }
.drop-page .orig-lyrics ol { margin: 6px 0 0; padding: 8px 8px 8px 26px; max-height: 168px; overflow: auto; border-radius: 8px; background: rgba(0,0,0,.18); line-height: 1.7; }
.drop-page .lyric-pure-box { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 8px; padding: 8px 10px; border: 1px dashed rgba(160,180,220,.28); border-radius: 10px; font-size: 11.5px; line-height: 1.5; color: #b9c6dd; }
.drop-page .lyric-pure-box .btn { flex: none; }
.drop-page .guard-title { font-weight: 650; font-size: 13px; margin-bottom: 6px; }
.drop-page .guard-reason { font-size: 12.5px; line-height: 1.55; }
.drop-page .guard-suggest { font-size: 12px; line-height: 1.55; margin-top: 4px; opacity: .92; }
.drop-page .guard-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.drop-page .guard-detail { margin-top: 8px; font-size: 11.5px; color: var(--muted, #9aa); }
.drop-page .guard-detail summary { cursor: pointer; }
.drop-page .row { display: flex; gap: 8px; align-items: center; }
.drop-page .row.wrap { flex-wrap: wrap; margin-top: 8px; }
.drop-page .row.between { justify-content: space-between; }
.drop-page .btn { display: inline-flex; align-items: center; gap: 6px; border-radius: 10px; border: 1px solid transparent; padding: 8px 12px; font-size: 13px; cursor: pointer; text-decoration: none; color: inherit; background: rgba(255,255,255,.08); }
.drop-page .btn.primary { background: linear-gradient(135deg, #8f7bff, #59c2ff); color: #0d0a18; font-weight: 600; }
.drop-page .btn.ghost { background: rgba(255,255,255,.06); border-color: rgba(255,255,255,.14); }
.drop-page .btn.sm { padding: 5px 9px; font-size: 12px; }
.drop-page .btn.on { border-color: #8fd4ff; color: #bfeaff; }
.drop-page .btn:disabled { opacity: .5; cursor: not-allowed; }
.drop-page .btn.wide { flex: 1; justify-content: center; }
.drop-page .btn.file { position: relative; overflow: hidden; }
.drop-page .btn.file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.drop-page .seek { width: 100%; margin-top: 10px; accent-color: #b79aff; }
.drop-page .meta { margin-top: 6px; font-size: 12px; opacity: .72; line-height: 1.6; }
.drop-page h2 { margin: 0 0 8px; font-size: 13px; font-weight: 600; opacity: .9; }
.drop-page .wave { display: block; width: 100%; height: 92px; border-radius: 10px; background: rgba(0,0,0,.22); cursor: crosshair; touch-action: none; }
.drop-page .slider-row { display: flex; justify-content: space-between; align-items: baseline; margin-top: 10px; font-size: 12px; }
.drop-page .slider-row b { font-variant-numeric: tabular-nums; }
.drop-page .slider-row b.warn { color: #ffd68a; }
.drop-page .check { display: flex; align-items: center; gap: 7px; margin-top: 8px; font-size: 12px; opacity: .86; cursor: pointer; }
.drop-page .check input { accent-color: #b79aff; }
.drop-page .hint { margin: 8px 0 0; font-size: 11px; line-height: 1.6; opacity: .6; }
.drop-page .hint.tight { margin-top: 6px; }
.drop-page .hint.warn { color: #ffcf9a; opacity: .9; }
.drop-page .row.tight { margin-top: 2px; }
.drop-page .report { margin-top: 8px; padding: 8px 10px; border-radius: 10px; background: rgba(143,212,255,.08); border: 1px solid rgba(143,212,255,.22); font-size: 11.5px; line-height: 1.7; }
.drop-page .report .dim { opacity: .6; }
.drop-page .err { color: #ffb3b3; }
.drop-page .err.small { font-size: 11px; margin: 6px 0 0; }
.drop-page .lyric-panel { margin-top: 10px; display: flex; flex-direction: column; gap: 8px; }
.drop-page .txt { flex: 1; min-width: 0; background: rgba(0,0,0,.28); border: 1px solid rgba(255,255,255,.14); border-radius: 9px; color: inherit; padding: 7px 9px; font-size: 12px; }
.drop-page .txt.area { min-height: 92px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; line-height: 1.5; }
.drop-page .results { list-style: none; margin: 0; padding: 0; max-height: 190px; overflow: auto; display: flex; flex-direction: column; gap: 4px; }
.drop-page .results .link { width: 100%; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 8px; text-align: left; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.1); border-radius: 9px; padding: 7px 9px; color: inherit; cursor: pointer; font-size: 12px; }
.drop-page .results .link b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drop-page .results .link span { grid-column: 1; font-size: 11px; opacity: .6; }
.drop-page .results .link i { grid-row: 1 / span 2; grid-column: 2; align-self: center; font-style: normal; font-size: 10px; padding: 2px 6px; border-radius: 6px; background: rgba(255,255,255,.08); opacity: .7; }
.drop-page .results .link i.good { background: rgba(120,220,170,.18); color: #b6f2d2; opacity: 1; }
.drop-page .secs { list-style: none; margin: 0; padding: 0; max-height: 360px; overflow: auto; display: flex; flex-direction: column; gap: 8px; }
.drop-page .secs li { font-size: 12px; opacity: .92; padding: 7px 8px; border-radius: 10px; background: rgba(255,255,255,.04); border: 1px solid transparent; }
.drop-page .secs li.off { opacity: .5; }
.drop-page .secs li.manual { border-color: rgba(143,212,255,.35); }
.drop-page .secs .head { display: grid; grid-template-columns: 10px 42px minmax(0, 1fr) auto auto; gap: 7px; align-items: center; }
.drop-page .secs .dot { width: 10px; height: 10px; border-radius: 50%; box-shadow: inset 0 0 0 1px rgba(0,0,0,.15); }
.drop-page .secs .t { opacity: .65; font-variant-numeric: tabular-nums; }
.drop-page .secs .n { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drop-page .badge { font-size: 10px; padding: 1px 5px; border-radius: 6px; background: rgba(143,212,255,.2); color: #bfeaff; }
.drop-page .mini { background: none; border: 0; color: #bfeaff; cursor: pointer; font-size: 12px; padding: 0 2px; }
.drop-page .edits { display: grid; grid-template-columns: 30px minmax(0, 1fr) minmax(0, 1fr); gap: 6px; margin-top: 6px; }
.drop-page .color { width: 100%; height: 24px; padding: 0; border: 1px solid rgba(255,255,255,.16); border-radius: 6px; background: none; }
.drop-page .sel { background: rgba(0,0,0,.28); color: inherit; border: 1px solid rgba(255,255,255,.14); border-radius: 7px; padding: 4px 6px; font-size: 11px; min-width: 0; }
.drop-page .thumbs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin: 4px 0 8px; }
.drop-page .thumbs figure { margin: 0; }
.drop-page .thumbs img { display: block; width: 100%; border-radius: 6px; border: 1px solid rgba(255,255,255,.12); }
.drop-page .thumbs figure.bad img { border-color: #ff8f8f; box-shadow: 0 0 0 1px rgba(255,120,120,.5); }

/* 画风模板（v3.110 / P2-74）：2 列小卡，色板做主视觉，手机上单手可点 */
.drop-page .style-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 8px 0 6px; }
.drop-page .style-chip {
  display: flex; align-items: center; gap: 8px; min-height: 42px; padding: 6px 8px;
  border-radius: 12px; border: 1px solid rgba(255,255,255,.12); background: rgba(255,255,255,.04);
  color: inherit; font: inherit; text-align: left; cursor: pointer; transition: border-color .16s, background .16s, transform .12s;
}
.drop-page .style-chip:active { transform: scale(.98); }
.drop-page .style-chip b { font-size: 12.5px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drop-page .style-chip .sw {
  flex: 0 0 26px; width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center;
  background: linear-gradient(135deg, rgba(255,255,255,.24), rgba(255,255,255,.08));
  box-shadow: inset 0 0 0 1px rgba(255,255,255,.22);
}
.drop-page .style-chip.active { border-color: rgba(143,212,255,.65); background: rgba(143,212,255,.14); box-shadow: 0 0 0 1px rgba(143,212,255,.25); }
.drop-page .style-chip:disabled { opacity: .55; cursor: default; }
.drop-page .speed-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 8px; }
.drop-page .speed-chip { min-height: 30px; padding: 3px 8px; border-radius: 9px; }
/* P2-9 自动歌词氛围词小 chips（复用画风模板 chip 配色，更矮、横排换行） */
.drop-page .auto-style-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 6px 0 2px; }
.drop-page .auto-style-row .dim { font-size: 12px; opacity: .7; margin-right: 2px; }
.drop-page .auto-style-row .style-chip { min-height: 34px; padding: 4px 10px; border-radius: 10px; }
.drop-page .auto-style-row .style-chip b { font-size: 12px; }

/* P2-78 多球分球：分球方式 / 球数步进 / 声部说明行（触控目标 ≥44px） */
.drop-page .split-box { margin-top: 14px; padding-top: 12px; border-top: 1px solid rgba(255,255,255,.1); }
.drop-page .split-box h3 { margin: 0; font-size: 13px; font-weight: 650; }
.drop-page .split-modes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 8px 0 6px; }
.drop-page .split-chip, .drop-page .ball-num, .drop-page .band-seg {
  min-height: 44px; border-radius: 12px; border: 1px solid rgba(255,255,255,.14);
  background: rgba(255,255,255,.05); color: inherit; font: inherit; font-size: 12.5px;
  cursor: pointer; transition: border-color .16s, background .16s, opacity .16s;
}
.drop-page .split-chip.active, .drop-page .ball-num.active { border-color: rgba(143,212,255,.7); background: rgba(143,212,255,.16); font-weight: 650; }
.drop-page .split-chip .mode-badge {
  display: inline-flex; align-items: center; margin-left: 5px; padding: 1px 5px; border-radius: 999px;
  background: rgba(255,208,138,.14); color: #ffd89a; font-size: 9.5px; font-weight: 650; line-height: 1.35;
  vertical-align: 1px;
}
.drop-page .split-chip.active .mode-badge { background: rgba(255,208,138,.22); color: #ffe3b8; }
.drop-page .balls-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 8px; }
.drop-page .balls-row .dim { font-size: 12px; margin-right: 4px; }
.drop-page .ball-num { min-width: 44px; padding: 0 8px; }
.drop-page .band-row { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 4px; }
.drop-page .band-seg { display: inline-flex; align-items: center; gap: 6px; padding: 0 10px; }
.drop-page .band-seg .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--band-color, #8fd4ff); flex: 0 0 auto; }
.drop-page .band-seg em { font-style: normal; opacity: .65; font-size: 11.5px; }
.drop-page .band-seg.disabled { opacity: .42; text-decoration: line-through; }
.drop-page .split-chip:disabled, .drop-page .ball-num:disabled, .drop-page .band-seg:disabled { opacity: .5; cursor: default; }
.drop-page .thumbs figcaption { font-size: 9px; opacity: .6; margin-top: 2px; text-align: center; }
.drop-page .good { color: #b6f2d2; }
.drop-page .spin { animation: spin 1s linear infinite; }

/* ============================================================
   v3.108 手机编排台：预览按屏高收紧（不再一屏装不下预览+操作）、
   去掉侧栏内层滚动（手机上嵌套滚动很难受）、触控控件加高加大
   ============================================================ */
@media (max-width: 760px) {
  /* P2-10：底部预留吸底条等高空隙（条高由 JS 实测写入 --sticky-export-h），末尾内容不被压住 */
  .drop-page { min-height: 100dvh; padding: 12px 12px calc(20px + var(--sticky-export-h, 0px) + env(safe-area-inset-bottom)); }
  .drop-page .drop-head { gap: 10px; margin-bottom: 12px; }
  /* 9:16 预览按屏高收紧：844 高约 265×472，568 矮屏保底 210 宽，先把操作区带回首屏附近 */
  .drop-page .stage-box { width: min(100%, 340px); width: clamp(210px, calc(56dvh * 9 / 16), 340px); }
  .drop-page .stage-hint { font-size: 12px; max-width: 100%; opacity: .62; }
  .drop-page .stage-mask { padding: 18px; }
  .drop-page .drop-side { max-height: none; overflow: visible; padding-right: 0; gap: 12px; }
  .drop-page .card { padding: 16px; }
  .drop-page h2 { font-size: 14px; }
  .drop-page .meta, .drop-page .slider-row, .drop-page .check, .drop-page .secs li, .drop-page .results .link { font-size: 13px; }
  .drop-page .report { font-size: 12.5px; }
  .drop-page .hint { font-size: 12px; opacity: .68; }
  .drop-page .btn { min-height: 40px; padding: 9px 12px; font-size: 13px; }
  .drop-page .btn.sm { min-height: 38px; padding: 8px 10px; font-size: 12.5px; }
  .drop-page .sel { height: 40px; font-size: 16px; }
  .drop-page .color { height: 40px; }
  .drop-page .seek { height: 34px; margin-top: 6px; }
  .drop-page .wave { height: 110px; }
  .drop-page .txt { min-height: 40px; font-size: 16px; padding: 9px 10px; }
  .drop-page .check input { width: 20px; height: 20px; }
  .drop-page .results .link { padding: 10px; }
  .drop-page .results .link b { font-size: 13.5px; }
  .drop-page .results .link span { font-size: 12px; }
  .drop-page .export-bar { padding: 6px; gap: 6px; }
  .drop-page .export-bar .btn, .drop-page .export-bar .amb { height: 42px; }
  .drop-page .export-bar .fmt, .drop-page .export-bar .quality { height: 42px; font-size: 16px; }
  .drop-page .export-bar .amb { font-size: 13px; }
  .drop-page .export-bar .lab { font-size: 12px; }
  .drop-page .fmt-note, .drop-page .fmt-unsupported { max-width: 100%; }
}

/* 360–430：给导出栏留出「画质 + 格式」两行空间，靠 select 自身取值（标准（免费）/ MP4）表达含义，
   标签做视觉隐藏（aria-label 保留），避免 16px 字号把「画质」挤成竖排、下拉值被裁切。 */
@media (min-width: 360px) and (max-width: 430px) {
  .drop-page .export-bar .fmt-field { min-width: 0; }
  .drop-page .export-bar .fmt-field .lab {
    position: absolute; width: 1px; height: 1px; overflow: hidden;
    clip-path: inset(50%); white-space: nowrap;
  }
  .drop-page .export-bar .fmt, .drop-page .export-bar .quality { min-width: 0; }
}

/* ≤359：同样隐藏字段标签，再把间距收紧 2px，320 宽也能保持「氛围底 + 画质」同一行 */
@media (max-width: 359.98px) {
  .drop-page .export-bar { gap: 4px; }
  .drop-page .export-bar .vsep { display: none; }
  .drop-page .export-bar .fmt-field { min-width: 0; }
  .drop-page .export-bar .fmt-field .lab {
    position: absolute; width: 1px; height: 1px; overflow: hidden;
    clip-path: inset(50%); white-space: nowrap;
  }
  .drop-page .export-bar .fmt, .drop-page .export-bar .quality { min-width: 0; }
}

/* ============================================================
   v3.200 编排台控制面板重设计：
   ① 常驻播放坞（播放/进度/速度/画质 + 分组导航吸顶，调参数随时能播）
   ② 补齐 E-31 组件拆分漏迁的容器样式，消除竖排/无边框的混乱排版
   ③ 分组信息架构 + 卡片化统一 + 紧凑间距，默认全展开兼容既有门禁
   ============================================================ */
.drop-page .side-dock {
  position: sticky; top: 0; z-index: 15;
  display: flex; flex-direction: column; gap: 7px;
  margin: -4px -4px 0; padding: 6px 4px 8px;
  background: rgba(16, 13, 26, .94);
  backdrop-filter: blur(14px) saturate(.9);
  -webkit-backdrop-filter: blur(14px) saturate(.9);
  border-bottom: 1px solid rgba(255, 255, 255, .08);
  box-shadow: 0 8px 20px rgba(0, 0, 0, .22);
}
.drop-page .side-dock .playbar { padding: 9px 10px; border-radius: 12px; }
.drop-page .pb-top { display: flex; align-items: center; flex-wrap: nowrap; gap: 6px; }
/* 覆盖全局 .row > * { flex:1; min-width:140px }，否则「换一套」被撑宽把速度档挤成第二行 */
.drop-page .pb-top > * { flex: 0 0 auto; min-width: 0; }
.drop-page .pb-top .btn { height: 32px; padding: 0 9px; font-size: 12px; border-radius: 9px; flex: 0 0 auto; }
.drop-page .pb-top .play-btn { min-width: 72px; }
.drop-page .pb-top .speed-row { display: flex; flex-wrap: nowrap; gap: 3px; margin: 0 0 0 auto; }
.drop-page .speed-chip, .drop-page .quality-chip {
  min-height: 28px; padding: 2px 7px; border-radius: 8px; font-size: 11px; white-space: nowrap;
}
.drop-page .quality-row { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
.drop-page .quality-row .lab { font-size: 11px; color: #8f88ad; margin-right: 1px; }
.drop-page .quality-row .hint { margin: 0 0 0 auto; font-size: 10.5px; opacity: .62; }
.drop-page .pb-seek .seek { margin-top: 5px; height: 12px; }
.drop-page .pb-seek .meta { margin-top: 0; font-size: 10px; opacity: .55; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.drop-page .side-nav { display: flex; flex-wrap: wrap; gap: 4px; }
.drop-page .workflow-guide {
  padding: 9px 11px; border-radius: 12px; border: 1px solid rgba(143,212,255,.16);
  background: linear-gradient(135deg, rgba(143,212,255,.07), rgba(143,123,255,.05));
}
.drop-page .wg-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.drop-page .wg-head strong { font-size: 11.5px; color: #d7ecff; letter-spacing: .04em; }
.drop-page .wg-mode {
  font-size: 10px; padding: 2px 7px; border-radius: 999px;
  background: rgba(120,220,170,.14); color: #b6f2d2; white-space: nowrap;
}
.drop-page .wg-mode.experimental { background: rgba(255,208,138,.14); color: #ffd89a; }
.drop-page .wg-steps {
  list-style: none; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px;
  margin: 7px 0 0; padding: 0;
}
.drop-page .wg-steps li { display: flex; align-items: center; gap: 5px; min-width: 0; font-size: 10.5px; color: #c9c5df; }
.drop-page .wg-steps b {
  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 17px; width: 17px; height: 17px;
  border-radius: 50%; background: rgba(143,212,255,.16); color: #d6f2ff; font-size: 10px;
}
.drop-page .wg-steps span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drop-page .nav-chip {
  min-height: 26px; padding: 2px 9px; border-radius: 8px;
  border: 1px solid rgba(255,255,255,.1); background: rgba(255,255,255,.045);
  color: #a9a3c2; font: inherit; font-size: 11px; cursor: pointer; white-space: nowrap;
  transition: background .14s, color .14s, border-color .14s;
}
.drop-page .nav-chip:hover { background: rgba(255,255,255,.09); color: #f3eeff; }
.drop-page .nav-chip.active { border-color: rgba(143,212,255,.5); background: rgba(143,212,255,.14); color: #d6f2ff; font-weight: 650; }

/* 分组：锚点跳转避开常驻坞；组标题轻量化，与卡片拉开层级 */
.drop-page .drop-group { display: flex; flex-direction: column; gap: 7px; scroll-margin-top: calc(var(--dock-h, 152px) + 8px); }
.drop-page .group-head { display: flex; align-items: center; justify-content: space-between; padding: 3px 2px 0; }
.drop-page .group-head h2 { margin: 0; font-size: 11.5px; font-weight: 700; letter-spacing: .06em; color: #b9a6ff; opacity: .95; }
.drop-page .group-head .mini { font-size: 11px; opacity: .7; }
.drop-page .group-body { display: flex; flex-direction: column; gap: 7px; }
.drop-page .drop-side .card { padding: 11px 12px; border-radius: 13px; }
.drop-page .group-body > .split-box {
  margin-top: 0; padding: 11px 12px; border-radius: 13px; border: 1px solid rgba(255,255,255,.1);
  background: rgba(255,255,255,.05);
}
.drop-page .group-body > .split-box + .split-box { margin-top: 0; }
.drop-page .split-box h3 { font-size: 12.5px; }
.drop-page .split-box .hint { font-size: 10.5px; line-height: 1.45; }
.drop-page .hint { margin-top: 6px; font-size: 10.5px; line-height: 1.45; opacity: .58; }
.drop-page .hint.tight { margin-top: 5px; }
.drop-page .meta { font-size: 11.5px; line-height: 1.5; }
.drop-page .seek { margin-top: 7px; }
.drop-page .wave { height: 72px; }
.drop-page .secs { max-height: 240px; gap: 6px; }
.drop-page .check { margin-top: 6px; }
.drop-page .style-grid { gap: 6px; margin: 7px 0 4px; }
.drop-page .style-chip { min-height: 36px; padding: 5px 8px; font-size: 11.5px; }
.drop-page .style-chip .sw { flex-basis: 22px; width: 22px; height: 22px; border-radius: 7px; }
.drop-page .speed-row { margin-top: 6px; }
.drop-page .split-modes { gap: 6px; margin: 7px 0 4px; }
.drop-page .split-chip, .drop-page .ball-num, .drop-page .band-seg { min-height: 34px; border-radius: 9px; font-size: 11.5px; }
.drop-page .ball-num { min-width: 34px; }

/* E-31 漏迁样式补齐：避免 style-chip / diag-lane 等块级竖排撑出几千像素侧栏 */
.drop-page .camera-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin: 7px 0 4px; }
.drop-page .camera-chip { min-height: 34px; padding: 5px 8px; justify-content: center; }
.drop-page .diag-lanes {
  display: flex; flex-wrap: wrap; gap: 4px; max-height: 180px; overflow: auto;
  margin: 7px 0; padding: 6px; border-radius: 9px; background: rgba(0,0,0,.22);
}
.drop-page .diag-lane {
  display: inline-flex; align-items: center; gap: 5px; padding: 3px 7px;
  border-radius: 7px; background: rgba(255,255,255,.06); font-size: 11px; cursor: pointer;
  border: 1px solid transparent;
}
.drop-page .diag-lane:hover { border-color: rgba(143,212,255,.45); }
.drop-page .diag-lane.warn { background: rgba(255,190,120,.14); color: #ffd9a8; }
.drop-page .diag-lane.problem { background: rgba(255,120,120,.16); color: #ffc0c0; }
.drop-page .diag-t { font-variant-numeric: tabular-nums; opacity: .65; }
.drop-page .diag-kind { font-weight: 600; }
.drop-page .cover-thumbs { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.drop-page .cover-candidate {
  padding: 0; border: 1px solid rgba(255,255,255,.12); border-radius: 8px;
  background: rgba(255,255,255,.04); color: inherit; cursor: pointer; overflow: hidden; text-align: left;
}
.drop-page .cover-candidate img { display: block; width: 100%; aspect-ratio: 9 / 16; object-fit: cover; }
.drop-page .cover-candidate .cap { display: block; padding: 3px 4px; font-size: 9.5px; opacity: .72; }
.drop-page .cover-candidate.active { border-color: #8fd4ff; box-shadow: 0 0 0 1px rgba(143,212,255,.6); }
.drop-page .instrument-modes { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.drop-page .instrument-role-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin-top: 7px; }
.drop-page .instrument-role-grid label { display: flex; flex-direction: column; gap: 3px; font-size: 11px; opacity: .85; }
.drop-page .structure-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 5px; }
.drop-page .structure-list li { display: grid; grid-template-columns: auto minmax(0,1fr) auto minmax(0,1fr); gap: 6px; align-items: center; font-size: 11.5px; }
.drop-page .structure-list .t { opacity: .65; font-variant-numeric: tabular-nums; }
.drop-page .structure-list .conf { opacity: .55; font-size: 10.5px; }
.drop-page .version-list { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.drop-page .version-list li { display: flex; align-items: center; gap: 6px; padding: 4px 6px; border-radius: 7px; background: rgba(255,255,255,.04); font-size: 11.5px; }
.drop-page .version-list .v-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drop-page .version-list .dim { opacity: .55; font-size: 10.5px; white-space: nowrap; }
.drop-page .version-state { background: rgba(143,212,255,.18); color: #bfeaff; }
.drop-page .preset-box { margin-top: 9px; padding-top: 9px; border-top: 1px solid rgba(255,255,255,.1); }
.drop-page .preset-input {
  flex: 1 1 140px; min-width: 0; height: 32px; padding: 0 8px; border-radius: 8px;
  background: rgba(0,0,0,.28); border: 1px solid rgba(255,255,255,.14); color: inherit; font-size: 11.5px;
}
.drop-page .anomaly-box { margin-top: 8px; }
.drop-page .anomaly-list { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.drop-page .anomaly-list li { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 5px 7px; border-radius: 7px; background: rgba(255,255,255,.05); font-size: 11px; }
.drop-page .anomaly-list li.warn { background: rgba(255,190,120,.1); color: #ffd9a8; }
.drop-page .anomaly-ignored-list { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; }

/* 移动端保留触控友好尺寸，同时把常驻坞压到一屏可用高度 */
@media (max-width: 760px) {
  .drop-page .side-dock {
    top: var(--topbar-h, 51px); z-index: 29;
    margin: -8px -8px 0; padding: 6px 8px 8px;
  }
  .drop-page .side-dock .playbar { padding: 8px 10px; }
  .drop-page .pb-top .btn { height: 40px; font-size: 13px; }
  .drop-page .pb-top .speed-row { flex-wrap: wrap; }
  .drop-page .speed-chip, .drop-page .quality-chip { min-height: 36px; padding: 4px 9px; font-size: 12px; }
  .drop-page .quality-row .lab { display: none; }
  .drop-page .quality-row .hint { font-size: 11px; }
  .drop-page .pb-seek .meta { display: none; }
  .drop-page .nav-chip { min-height: 34px; padding: 5px 10px; font-size: 12px; }
  .drop-page .style-chip, .drop-page .split-chip, .drop-page .ball-num, .drop-page .band-seg, .drop-page .camera-chip { min-height: 44px; }
  .drop-page .drop-group { scroll-margin-top: calc(var(--topbar-h, 51px) + var(--dock-h, 190px) + 8px); }
  .drop-page .drop-side .card, .drop-page .group-body > .split-box { padding: 14px; }
  .drop-page .hint { font-size: 12px; line-height: 1.55; opacity: .68; }
  .drop-page .diag-lanes { max-height: 240px; }
}
</style>
