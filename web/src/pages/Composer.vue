<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, visitorId } from '../api.js'
import { friendlyError, toast } from '../ui.js'
import { MARBLE_LIMITS, parseLyricLines, validateMarbleInput, guardVerdict, autoRepairLines, GUARD_ACTION } from '../render/marbleLimits.js'
import { fitLyricsToGuard, fitSummary } from '../lyricFit.js'
import Icon from '../components/Icon.vue'
import AudioPlayer from '../components/AudioPlayer.vue'
import ToggleSwitch from '../components/ToggleSwitch.vue'
import { playableUrl } from '../mediaSource.js'
import { aiConfigState, hasUserAiConfig, openAiConfig, shortBase, toRequestConfig } from '../aiConfig.js'
import { DEFAULT_AI_MUSIC_COST, openPointsCenter, pointsState, refreshPoints } from '../points.js'
import { openDemoProject } from '../demo.js'
import { trackFunnel } from '../funnel.js'
import { preanalyzeAudioFile } from '../rhythm.js'
import { clipAudioToWavFile, pickHighlightClips, shiftRhythmForClip } from '../render/highlightClips.js'
import { SCHEME_PRESETS, applyScheme, normalizeScheme, schemePreset } from '../render/schemePresets.js'
import { prefetchStickerPacks } from '../enginePrefetch.js'

const route = useRoute()
const router = useRouter()

const mode = ref(route.query.mode === 'upload' ? 'upload' : 'ai')
const song = ref(null)
// 试听地址：分片上传的大歌曲（audioParts）需先拼成 Blob URL；普通单文件记录直接用直链
const songPlaySrc = ref('')
const status = reactive({ text: '', kind: 'hint' })
// AI 生成失败面板：归因正文 + 折叠诊断详情（原始错误只进折叠区）
const genFailure = ref({ text: '', detail: '' })
function markFailure(text, detail = '') {
  genFailure.value = { text, detail: String(detail || '') }
  setStatus(text, 'error')
}
function clearGenFailure() {
  genFailure.value = { text: '', detail: '' }
}
const aiBusy = ref(false)

// P2-82：AI 生成进度 / 预计剩余时间。服务端 songs.progress 为真值时优先采用，
// 否则按真实已等待时间走与 functions/_shared/aiProgress.ts 同口径的单调渐近曲线，
// 并明确标注「预计」，绝不把估算伪装成服务商实时百分比。
const AI_GEN_TARGET_SEC = 95
const PENDING_KEY = `mr-ai-pending:${visitorId}`
const gen = reactive({
  active: false,
  startedAt: 0,
  pct: 0,
  etaSec: null,
  elapsedSec: 0,
  estimated: true,
  stage: 'idle', // idle | submitting | composing | finalizing | ready | failed
  polls: 0,
  providerPct: null,
})
let genTicker = null
const GEN_RING_CIRC = 2 * Math.PI * 52
const genRingDash = computed(() => `${GEN_RING_CIRC.toFixed(1)} ${GEN_RING_CIRC.toFixed(1)}`)
const genRingOffset = computed(() => GEN_RING_CIRC * (1 - Math.max(0, Math.min(100, gen.pct)) / 100))
const genIndeterminate = computed(() => gen.active && gen.stage === 'submitting')
const genStageLabel = computed(() => ({
  idle: '待开始',
  submitting: '提交中',
  composing: '谱曲中',
  finalizing: '回存中',
  ready: '已就绪',
  failed: '未完成',
}[gen.stage] || '待开始'))
const genEtaText = computed(() => {
  if (gen.stage === 'idle') return '1–3 分钟'
  if (gen.stage === 'failed') return '—'
  if (!gen.active && gen.stage === 'ready') return '已完成'
  if (gen.active && gen.etaSec === null) return '计算中…'
  const s = Number(gen.etaSec) || 0
  if (s < 60) return `约 ${Math.max(1, s)} 秒`
  return `约 ${Math.floor(s / 60)} 分 ${s % 60} 秒`
})
const genElapsedText = computed(() => {
  if (gen.stage === 'idle') return '—'
  const s = Math.max(0, Number(gen.elapsedSec) || 0)
  if (s < 60) return `${s} 秒`
  return `${Math.floor(s / 60)} 分 ${s % 60} 秒`
})
const genStageList = computed(() => {
  const order = ['submitting', 'composing', 'finalizing', 'ready']
  const cur = order.indexOf(gen.stage)
  const labels = [
    { key: 'submitting', label: '提交谱曲任务', sub: '创建任务并预扣积分' },
    { key: 'composing', label: 'AI 谱曲中', sub: '生成旋律与人声 / 伴奏' },
    { key: 'finalizing', label: '下载与校验音频', sub: '回存歌曲并实测时长' },
    { key: 'ready', label: '歌曲就绪', sub: '可以试听并进入编排台' },
  ]
  return labels.map((item, i) => ({
    ...item,
    state: cur < 0 ? 'pending' : i < cur || (gen.stage === 'ready' && i === cur) ? 'done' : i === cur ? 'active' : 'pending',
  }))
})
function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)) }
function applyServerProgress(p, song) {
  if (!p) return
  if (song?.createdAt) {
    const t = Number(song.createdAt)
    if (Number.isFinite(t) && t > 0) gen.startedAt = t
  }
  gen.pct = Math.max(gen.pct, clamp(Number(p.pct) || 0, 0, 92))
  gen.etaSec = p.etaSec === null || p.etaSec === undefined ? null : Math.max(1, Number(p.etaSec) || 1)
  gen.elapsedSec = Math.max(0, Number(p.elapsedSec) || 0)
  gen.estimated = p.estimated !== false
  gen.providerPct = p.providerPct ?? null
  if (p.stage) gen.stage = p.stage
}
function tickGen() {
  if (!gen.active) return
  const elapsed = Math.max(0, Math.floor((Date.now() - (gen.startedAt || Date.now())) / 1000))
  gen.elapsedSec = elapsed
  if (gen.estimated) {
    // 与 functions/_shared/aiProgress.ts 同源曲线
    gen.pct = Math.max(gen.pct, Math.round(clamp(6 + 84 * (1 - Math.exp(-elapsed / 60)), 6, 90)))
    gen.etaSec = elapsed < AI_GEN_TARGET_SEC
      ? Math.max(5, Math.round(AI_GEN_TARGET_SEC - elapsed))
      : clamp(Math.round(elapsed * 0.15), 5, 60)
  } else if (gen.etaSec !== null) {
    gen.etaSec = Math.max(1, gen.etaSec - 1)
  }
  setStatus(`AI 正在谱曲 · ${gen.estimated ? '预计' : ''}还需${genEtaText.value}（已用 ${genElapsedText.value}）`)
}
function startGenTicker() {
  stopGenTicker()
  genTicker = setInterval(tickGen, 1000)
}
function stopGenTicker() {
  if (genTicker) clearInterval(genTicker)
  genTicker = null
}
function startGenSubmitting() {
  gen.active = true
  gen.startedAt = Date.now()
  gen.pct = 6
  gen.etaSec = AI_GEN_TARGET_SEC
  gen.elapsedSec = 0
  gen.estimated = true
  gen.stage = 'submitting'
  gen.polls = 0
  gen.providerPct = null
  aiBusy.value = true
  startGenTicker()
}
function beginGen(songId, startedAt, progress) {
  gen.active = true
  gen.startedAt = Number(startedAt) || Date.now()
  gen.pct = 0
  gen.etaSec = AI_GEN_TARGET_SEC
  gen.elapsedSec = 0
  gen.estimated = true
  gen.stage = 'submitting'
  gen.polls = 0
  gen.providerPct = null
  aiBusy.value = true
  applyServerProgress(progress)
  startGenTicker()
  savePendingSong(songId, gen.startedAt)
}
function endGen(okDone) {
  gen.active = false
  gen.stage = okDone ? 'ready' : 'failed'
  gen.pct = okDone ? 100 : gen.pct
  gen.etaSec = okDone ? 0 : null
  aiBusy.value = false
  stopGenTicker()
  clearPendingSong()
}
function savePendingSong(songId, startedAt) {
  try { localStorage.setItem(PENDING_KEY, JSON.stringify({ songId, startedAt })) } catch { /* 忽略隐私模式 */ }
}
function clearPendingSong() {
  try { localStorage.removeItem(PENDING_KEY) } catch { /* 忽略 */ }
}
async function resumePendingSong() {
  let saved = null
  try { saved = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null') } catch { /* 忽略 */ }
  if (!saved?.songId) return
  pendingAiConfig = toRequestConfig(aiConfigState.config)
  try {
    const { song } = await api.songs.poll(saved.songId, pendingAiConfig || undefined)
    if (song?.status === 'succeeded') { showSong(song); return }
    if (song?.status === 'failed') {
      endGen(false)
      markFailure(song.error || '生成失败，请稍后重试', song.error || '')
      return
    }
    if (song?.status === 'running') {
      beginGen(song.id, saved.startedAt || song.createdAt || Date.now(), song.progress)
      setStatus('已恢复上次的 AI 生成任务，继续等待…')
      poll(song.id)
      return
    }
  } catch { /* 续查失败不阻断页面；下次刷新再试 */ }
  clearPendingSong()
}

const uploadBusy = ref(false)
const uploadPct = ref(0) // R5：直传上传字节百分比（按钮显示「上传中 x%」）
const uploadDone = ref(0) // R6-01：分片已完成片数
const uploadTotal = ref(0)
const uploadRetry = ref(null) // R6-01：直传 PUT 重试中 { attempt, max } → 「上传中 44% · 网络波动重试 1/2」
const uploadFallback = ref(false) // R6-01：直传失败回退分片 → 「改用分片上传 1/n」（不静默跳变）
const uploadSaving = ref(false) // R7-01：PUT 成功后的登记阶段 → 「保存中… · 网络波动重试 i/2」
const uploadRepacking = ref(false) // R7-04：超大 .wav 正在客户端 16-bit 重打包 → 「转换中…」
const uploadNotice = ref('') // R7-04：重打包 / 回退提示（「无损大文件已转为 16-bit WAV 直传（34.6 MB）」/「大文件改用分片上传」）
// R8：选音频后本地并行预分析节拍（随上传入库，编辑器打开秒出节拍、零整段下载）；失败 / 超时静默，不阻断上传
const preRhythmState = ref('idle') // idle | analyzing | ok | failed
const preRhythmBeats = ref(0)
const preRhythm = ref(null) // 预分析成功后的节拍表：上传页的自动精简也按真实节奏校验，避免到纸墙再被拦
let preRhythmPromise = null
let preRhythmToken = 0
const preRhythmLabel = computed(() => {
  if (preRhythmState.value === 'analyzing') return '分析节拍中…'
  if (preRhythmState.value === 'ok') return `节拍已预分析 · ${preRhythmBeats.value} 拍（随歌曲入库，编排台秒出节拍）`
  return ''
})

// E-14：完整歌曲智能片段。候选在节拍预分析后生成；用户确认后客户端裁成独立 WAV，再上传建草稿。
const highlights = ref([])
const highlightBusy = ref(false)
const highlightClipKey = ref('')
const highlightClipProgress = ref(0)
const highlightPreviewUrl = ref('')
const highlightPreviewEl = ref(null)
let highlightUrl = ''

function startPreRhythm(f) {
  const token = ++preRhythmToken
  preRhythmState.value = 'analyzing'
  preRhythmBeats.value = 0
  preRhythm.value = null
  const p = preanalyzeAudioFile(f).then((r) => {
    if (token === preRhythmToken) {
      if (r?.beats?.length) {
        preRhythmState.value = 'ok'
        preRhythmBeats.value = r.beats.length
        preRhythm.value = r
      } else {
        preRhythmState.value = 'failed' // 失败 / 超时 / 无节拍：静默，编辑器回退旧链路
      }
    }
    return r || null
  }).catch(() => {
    if (token === preRhythmToken) preRhythmState.value = 'failed'
    return null
  })
  preRhythmPromise = p
  return p
}

function highlightCandidates() {
  if (preRhythmState.value !== 'ok' || !preRhythm.value || !fileDurMs.value) return []
  return pickHighlightClips({ rhythm: preRhythm.value, durationMs: fileDurMs.value })
}

function previewHighlight(item) {
  const audio = highlightPreviewEl.value
  if (!audio) return
  audio.currentTime = Math.max(0, Number(item.startMs) / 1000)
  audio.play().catch(() => {})
}

async function makeHighlightClip(item) {
  const file = pickedFile.value
  if (!file || highlightBusy.value) return
  highlightBusy.value = true
  highlightClipKey.value = item.key
  highlightClipProgress.value = 0
  uploadBusy.value = true
  uploadPct.value = 0
  setStatus(`正在裁剪${item.label}…`)
  try {
    const clipRhythm = shiftRhythmForClip(preRhythm.value, item.startMs, item.endMs)
    const clipped = await clipAudioToWavFile(file, item.startMs, item.endMs, {
      title: up.title || pickedFile.value?.name || item.label,
    })
    const durationMs = await audioDuration(clipped)
    const { song: created } = await api.songs.uploadFile(clipped, { title: up.title, durationMs, rhythm: clipRhythm }, (done, total, info) => {
      if (info?.phase === 'repack') return
      const pct = Number(total) > 0 ? Math.round((done / total) * 100) : Number(done) || 0
      highlightClipProgress.value = Math.max(highlightClipProgress.value, Math.min(100, pct))
      uploadPct.value = highlightClipProgress.value
      setStatus(`${item.label}上传中 ${highlightClipProgress.value}%`)
    })
    pendingVideoConfig = applyScheme({
      renderLyrics: !!up.renderLyrics || !!up.genLyrics,
      genLyrics: !!up.genLyrics,
      autoLyrics: false,
      stage: 'drop',
      highlight: {
        source: 'upload',
        startMs: Math.round(Number(item.startMs) || 0),
        endMs: Math.round(Number(item.endMs) || 0),
        hits: Math.max(0, Math.round(Number(item.hits) || 0)),
        label: item.label,
      },
    }, selectedScheme.value)
    setStatus(`${item.label}草稿已创建，正在进入编排台…`, 'success')
    const res = await api.videos.create({ title: created.title, songId: created.id, config: pendingVideoConfig })
    router.push({ path: `/drop/${res.video.id}` })
  } catch (err) {
    setStatus(friendlyError(err, '精彩片段创建失败，请稍后重试'), 'error')
  } finally {
    highlightBusy.value = false
    highlightClipKey.value = ''
    uploadBusy.value = false
  }
}
const demoBusy = ref(false)
// R6-01 / R7-01 / R7-04 上传按钮/状态文案：
//   上传中 x% [· 网络波动重试 i/2] ／ 保存中… [· 网络波动重试 i/2] ／ 改用分片上传 i/n（x%）／ 转换中…
const uploadLabel = computed(() => {
  const retry = uploadRetry.value
  const suffix = retry ? ` · 网络波动重试 ${retry.attempt}/${retry.max}` : ''
  if (uploadRepacking.value) return '转换中…'
  if (uploadSaving.value) return `保存中…${suffix}`
  if (uploadFallback.value) return `改用分片上传 ${Math.max(1, uploadDone.value)}/${uploadTotal.value || 1}（${uploadPct.value}%）`
  if (uploadPct.value > 0) return `上传中 ${uploadPct.value}%${suffix}`
  return retry ? `上传中${suffix}` : '上传中…'
})

const aiConfigured = computed(() => hasUserAiConfig(aiConfigState.config))
const siteAiReady = computed(() => !!pointsState.pricing?.siteConfigured)
const aiStatusOn = computed(() => aiConfigured.value || siteAiReady.value)
const aiBaseHint = computed(() => shortBase(aiConfigState.config))

// PAY-02：本次生成的幂等键（同一次提交重试复用，直到任务终态；服务端保证不再次扣费）。
let pendingRequestId = ''
function newRequestId() {
  const bytes = new Uint8Array(12)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
  return 'r_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

// 站点统一生成单价（0=免费）；BYOK 路径不扣积分；站点未配置走既有引导。
const aiMusicCost = computed(() => Number(pointsState.pricing?.aiMusicCost ?? DEFAULT_AI_MUSIC_COST))
const pricingHint = computed(() => {
  if (aiConfigured.value) return { kind: 'byok', text: '自带 Key 生成 · 不扣积分' }
  if (!pointsState.pricing?.siteConfigured) return { kind: 'none', text: '' }
  if (aiMusicCost.value <= 0) return { kind: 'free', text: '站点统一生成 · 免费' }
  return { kind: 'charge', text: `本次消耗 ${aiMusicCost.value} 积分 · 当前余额 ${pointsState.balance}` }
})

const MOODS = ['治愈', '忧伤', '空灵', '激昂', '浪漫', '怀旧']
const STYLES = ['民谣', '流行', '电子', '古典', '国风', '爵士', 'R&B']
const DURATIONS = [30, 60, 120]

const ai = reactive({
  prompt: '',
  mood: '',
  style: '',
  vocal: 'vocal',
  duration: '',
  title: '',
  lyrics: '',
})
// 上传后的歌词默认策略（v3.17）：纯音乐默认「不自动生成歌词、不渲染歌词」，除非用户明确开启；
// 用户自己填了歌词时自动打开「渲染歌词」（仍可手动关掉）。
const up = reactive({ title: '', lyrics: '', genLyrics: false, renderLyrics: false })
const selectedScheme = ref('ensemble')
// 两个开关联动（v3.116）：打开「自动生成歌词」必然要渲染歌词；关掉「渲染歌词」则自动生成也失去意义。
// 避免出现「生成开了、渲染没开」的互相矛盾配置（旧版进入纸墙后只看 renderLyrics，会静默不显示歌词）。
watch(() => up.genLyrics, (v) => { if (v) up.renderLyrics = true })
watch(() => up.renderLyrics, (v) => { if (!v) up.genLyrics = false })
let pendingVideoConfig = null
watch(() => up.lyrics, (v, old) => {
  const has = !!String(v || '').trim()
  const had = !!String(old || '').trim()
  if (has && !had) up.renderLyrics = true
  else if (!has && had) up.renderLyrics = false
})
watch(() => up.genLyrics, (v) => {
  if (v) up.renderLyrics = true
})
const fileInput = ref(null)
const pickedFile = ref(null)
const fileDurMs = ref(0)
const dragOver = ref(false)
const fileDurText = computed(() => (fileDurMs.value ? `${(fileDurMs.value / 1000).toFixed(1)}s` : ''))
const fileSizeText = computed(() => {
  const s = pickedFile.value?.size || 0
  if (!s) return ''
  return s > 1048576 ? `${(s / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(s / 1024))} KB`
})

// 上传前只做静态范围提示（曲长 / 总字数 / 单句长度）与无节拍下的字距预估；
// 真正的节奏校验在编辑器拿到节拍表后由 validateMarbleInput 负责，两处共用同一份规则。
const frostInput = computed(() => {
  if (mode.value !== 'upload' || !fileDurMs.value) return null
  return validateMarbleInput({
    durationMs: fileDurMs.value,
    lines: parseLyricLines(up.lyrics, fileDurMs.value),
    rhythm: null,
  })
})
const frostVerdict = computed(() => (frostInput.value ? guardVerdict(frostInput.value) : null))

// 一键缓解：把可拆句的长句按拍点拆成 6–9 字短句（守字序、不丢字、不改文字），写回歌词框
function applyAutoSplit() {
  const rep = autoRepairLines({
    durationMs: fileDurMs.value,
    lines: parseLyricLines(up.lyrics, fileDurMs.value),
    rhythm: null,
  })
  if (!rep.changed) { toast('当前歌词没有可自动拆分的长句', 'error'); return }
  up.lyrics = rep.lines.map((l) => l.text).join('\n')
  toast(`已把 ${rep.repairs.length} 句长句拆成短句，可再检查一遍`, 'success')
}
// 一键精简（v3.116）：超 150 字时按时间轴均匀选句 + 句内分段，写回歌词框；原 LRC 保持 LRC 形态
async function applyAutoFit() {
  // 预分析还在跑就等它落定（通常 <1s），用真实节拍算精简结果，避免精选完到纸墙又被节奏校验拦下
  if (preRhythmState.value === 'analyzing' && preRhythmPromise) {
    try { await preRhythmPromise } catch { /* 预分析失败则按无节拍规则保守精简 */ }
  }
  const rep = fitLyricsToGuard({
    durationMs: fileDurMs.value,
    lines: parseLyricLines(up.lyrics, fileDurMs.value),
    rhythm: preRhythm.value,
  })
  if (!rep.ok || !rep.changed) {
    toast(rep.ok ? '当前歌词无需精简' : '当前歌词无法自动精简，请手动删减或切纯音乐模式', rep.ok ? 'success' : 'error')
    return
  }
  const hasStamp = /\[\d+:\d+/.test(up.lyrics)
  up.lyrics = rep.lines.map((l) => {
    if (!hasStamp) return l.text
    const total = Math.max(0, Math.round(Number(l.startMs) || 0))
    const mm = String(Math.floor(total / 60000)).padStart(2, '0')
    const ss = String(Math.floor((total % 60000) / 1000)).padStart(2, '0')
    const cs = String(Math.floor((total % 1000) / 10)).padStart(2, '0')
    return `[${mm}:${ss}.${cs}]${l.text}`
  }).join('\n')
  toast(`已自动精简：${fitSummary(rep)}`, 'success')
}
function toPureMusic() {
  up.genLyrics = false
  up.renderLyrics = false
  toast('已切到纯音乐模式（不渲染歌词 / 拨片）', 'success')
}
function focusLyrics() {
  nextTick(() => document.getElementById('up-lyrics')?.focus())
}

// 歌词实时统计（纯文本 / LRC 均可解析）
const lyricStats = computed(() => {
  const text = (mode.value === 'upload' ? up.lyrics : ai.lyrics) || ''
  if (!text.trim()) return null
  const parsed = parseLyricLines(text, fileDurMs.value || 30000)
  const chars = parsed.reduce((a, l) => a + Array.from(String(l.text || '').replace(/\s/g, '')).length, 0)
  return { lines: parsed.length, chars }
})

function toggleChip(field, value) {
  ai[field] = ai[field] === value ? '' : value
}

function setDuration(sec) {
  ai.duration = String(ai.duration) === String(sec) ? '' : String(sec)
}

let pollTimer = null
let pollToken = 0
// 生成时快照一份用户 AI 配置给轮询续查用（避免轮询途中用户改配置导致前后不一致）
let pendingAiConfig = null

function setStatus(text, kind = 'hint') {
  status.text = text
  status.kind = kind
}

function switchMode(next) {
  if (mode.value === next) return
  mode.value = next
  song.value = null
  clearGenFailure()
  setStatus('')
}

function audioDuration(file) {
  return new Promise((resolve) => {
    const a = new Audio()
    a.preload = 'metadata'
    a.onloadedmetadata = () => resolve(Math.round(a.duration * 1000))
    a.onerror = () => resolve(0)
    a.src = URL.createObjectURL(file)
  })
}

function highlightRange(item) {
  const fmt = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`
  return `${fmt(item.startMs)}–${fmt(item.endMs)}`
}

async function pickFile(f) {
  if (!f) return
  pickedFile.value = f
  uploadNotice.value = ''
  if (highlightUrl) URL.revokeObjectURL(highlightUrl)
  highlightUrl = URL.createObjectURL(f)
  highlightPreviewUrl.value = highlightUrl
  highlights.value = []
  fileDurMs.value = await audioDuration(f)
  // R8：解码本地 File + 节拍分析在后台并行开始（不等待、不阻塞选文件 / 上传按钮）
  startPreRhythm(f).then((rhythm) => {
    if (rhythm?.beats?.length) highlights.value = highlightCandidates()
  })
  setStatus('')
}

async function onPickFile(e) {
  await pickFile(e.target.files?.[0])
}

async function onDrop(e) {
  dragOver.value = false
  await pickFile(e.dataTransfer?.files?.[0])
}

function clearFile() {
  pickedFile.value = null
  fileDurMs.value = 0
  pendingVideoConfig = null
  uploadNotice.value = ''
  preRhythmToken++
  preRhythmPromise = null
  preRhythmState.value = 'idle'
  preRhythmBeats.value = 0
  preRhythm.value = null
  highlights.value = []
  highlightPreviewUrl.value = ''
  if (highlightUrl) URL.revokeObjectURL(highlightUrl)
  highlightUrl = ''
  if (fileInput.value) fileInput.value.value = ''
}

async function generate() {
  // 本机配置了 AI 服务但地址不合法（例如手动改坏了 localStorage）：先弹配置窗修正
  const rawCfg = aiConfigState.config
  if (rawCfg?.base && String(rawCfg.base).trim() && !hasUserAiConfig(rawCfg)) {
    setStatus('AI 配置里的 API 地址格式不正确，请在弹窗里修正（需以 http:// 或 https:// 开头）', 'error')
    openAiConfig()
    return
  }
  pendingAiConfig = toRequestConfig(rawCfg)
  if (!pendingRequestId) pendingRequestId = newRequestId()
  clearGenFailure()
  startGenSubmitting()
  setStatus('正在提交生成任务…')
  try {
    const res = await api.songs.generate({
      prompt: ai.prompt,
      mood: ai.mood,
      style: ai.style,
      vocal: ai.vocal,
      durationSec: Number(ai.duration) || undefined,
      lyrics: ai.lyrics,
      title: ai.title,
      aiConfig: pendingAiConfig || undefined,
      requestId: pendingRequestId,
    })
    pendingRequestId = ''
    // 提交后刷新积分余额（本次扣费 / 免费口径以服务端返回为准）。
    await refreshPoints()
    applyServerProgress(res.song?.progress, res.song)
    if (res.song.status === 'running') {
      savePendingSong(res.song.id, gen.startedAt)
      poll(res.song.id)
    } else if (res.song.status === 'failed') {
      // 服务端同步落终态失败（校验/魔数/时长下限/服务商失败）：直接出失败面板，不套成功卡片。
      endGen(false)
      markFailure(res.song.error || '生成失败，请稍后重试', res.song.error || '')
    } else showSong(res.song)
  } catch (err) {
    endGen(false)
    aiBusy.value = false
    pendingRequestId = ''
    if (err.code === 'INSUFFICIENT_POINTS') {
      const needed = Number(err.needed ?? aiMusicCost.value)
      setStatus(`积分余额不足：本次需要 ${needed} 积分，当前余额 ${err.balance ?? pointsState.balance}，请充值后再生成`, 'error')
      openPointsCenter()
      return
    }
    if (err.code === 'PROVIDER_NONE' || err.code === 'AI_CONFIG_INVALID') {
      setStatus(friendlyError(err), 'error')
      openAiConfig()
      return
    }
    setStatus(friendlyError(err), 'error')
    markFailure(friendlyError(err), err?.message || friendlyError(err))
  }
}

async function loadDemo() {
  if (demoBusy.value) return
  demoBusy.value = true
  setStatus('正在载入示例作品…')
  try {
    const videoId = await openDemoProject()
    trackFunnel('demo_open', videoId)
    router.push(`/drop/${videoId}`)
  } catch (err) {
    setStatus(`载入示例作品失败：${friendlyError(err)}`, 'error')
  } finally {
    demoBusy.value = false
  }
}

function poll(id) {
  stopPoll()
  if (!gen.active) beginGen(id, Date.now())
  const token = ++pollToken
  let rounds = 0
  setStatus(`AI 正在谱曲 · 预计还需${genEtaText.value}（已用 ${genElapsedText.value}）`)
  // 串行轮询：上一次请求返回（含超时）后再排下一次，绝不重叠发射。
  // 生成/回存音频的单个请求可能持续数十秒，并发轮询会堆积请求拖垮函数容器。
  const run = async () => {
    pollTimer = null
    if (token !== pollToken) return
    rounds++
    try {
      const { song: current } = await api.songs.poll(id, pendingAiConfig || undefined)
      if (token !== pollToken) return
      gen.polls++
      applyServerProgress(current.progress, current)
      if (current.status === 'succeeded') {
        stopPoll()
        gen.stage = 'finalizing'
        gen.pct = Math.max(gen.pct, 95)
        setStatus('音频已就绪，正在回存与校验…')
        await refreshPoints()
        showSong(current)
        return
      }
      if (current.status === 'failed') {
        stopPoll()
        // 失败由服务端幂等退款（含失败终态自愈）；刷新余额展示退回的积分。
        await refreshPoints()
        endGen(false)
        markFailure(current.error || '生成失败，请稍后重试', current.error || '')
        aiBusy.value = false
        return
      }
    } catch { /* 轮询容错：下一轮重试 */ }
    if (token !== pollToken) return
    const delay = rounds < 10 ? 3000 : rounds < 30 ? 5000 : 8000
    pollTimer = setTimeout(run, delay)
  }
  pollTimer = setTimeout(run, 1500)
}

function stopPoll() {
  pollToken++
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = null
}

async function upload(autoGenerate = false) {
  const file = pickedFile.value
  if (!file) {
    setStatus('请先选择音频文件', 'error')
    return
  }
  uploadBusy.value = true
  uploadPct.value = 0
  uploadDone.value = 0
  uploadTotal.value = 0
  uploadRetry.value = null
  uploadFallback.value = false
  uploadSaving.value = false
  uploadRepacking.value = false
  uploadNotice.value = ''
  setStatus('正在上传… 0%')
  try {
    const durationMs = fileDurMs.value || await audioDuration(file)
    // R8：本地预分析 Promise（可能仍在进行 / 失败 → api 有界等待并静默忽略；不阻塞上传字节与进度）
    const rhythmPromise = preRhythmPromise || startPreRhythm(file)
    // R5/R7：≤49MiB 优先直传存储（XHR PUT，带百分比进度），失败自动回退；>49MiB 的 .wav 先 16-bit 重打包（R7-04），其余走 3MB 分片上传
    const { song: created } = await api.songs.uploadFile(
      file,
      { title: up.title, lyrics: up.lyrics, durationMs, rhythm: rhythmPromise },
      (done, total, info) => {
        if (Number(total) > 0) uploadTotal.value = Number(total)
        if (Number(done) > 0) uploadDone.value = Number(done)
        if (info?.phase === 'repack') {
          uploadRepacking.value = true
          uploadSaving.value = false
          setStatus('正在把无损大文件转为 16-bit WAV…')
          return
        }
        uploadRepacking.value = false
        if (info?.repack?.toMB) uploadNotice.value = `无损大文件已转为 16-bit WAV 直传（${info.repack.toMB}）`
        else if (info?.repackNotice) uploadNotice.value = info.repackNotice
        if (info?.fallback) uploadFallback.value = true
        if (info?.retry) uploadRetry.value = { attempt: Number(info.retry.attempt) || 1, max: Number(info.retry.max) || 2 }
        else if (info?.phase === 'direct' || info?.phase === 'single') uploadRetry.value = null
        if (info?.phase === 'direct') {
          uploadSaving.value = !!info.saving
          uploadPct.value = Math.max(uploadPct.value, Math.max(0, Math.min(100, Number(info.pct) || 0)))
          setStatus(uploadLabel.value)
        } else if (info?.phase === 'single') {
          uploadSaving.value = false
          uploadPct.value = 100
          setStatus(uploadLabel.value)
        } else if (info?.phase === 'chunks') {
          uploadSaving.value = false
          uploadPct.value = Math.max(0, Math.min(100, Number(info?.pct) || 0))
          setStatus(uploadLabel.value)
        }
      },
    )
    // 上传页的歌词开关随作品配置入库：默认两项都关（纯音乐：不生成歌词、不渲染歌词）
    pendingVideoConfig = applyScheme({
      renderLyrics: !!up.renderLyrics || !!up.genLyrics,
      genLyrics: !!up.genLyrics,
      autoLyrics: false,
      stage: 'drop',
    }, selectedScheme.value)
    showSong(created)
    if (autoGenerate) {
      // 一键生成：上传完成直接新建作品并进入编排台生成实时预览；不再自动导出/自动上传，用户确认效果后自己点「导出并保存」
      uploadBusy.value = true
      setStatus('上传完成，正在进入编排台生成预览…', 'success')
      const res = await api.videos.create({ title: created.title, songId: created.id, config: pendingVideoConfig })
      router.push({ path: `/drop/${res.video.id}` })
    }
  } catch (err) {
    setStatus(friendlyError(err), 'error')
    uploadBusy.value = false
  }
}

function showSong(created) {
  song.value = created
  clearGenFailure()
  if (!pendingVideoConfig) {
    pendingVideoConfig = applyScheme({
      renderLyrics: true,
      genLyrics: false,
      autoLyrics: false,
      stage: 'drop',
    }, selectedScheme.value)
  }
  endGen(true)
  aiBusy.value = false
  uploadBusy.value = false
  const durText = created?.durationMs ? `（实际 ${(created.durationMs / 1000).toFixed(1)} 秒）` : ''
  setStatus(`已就绪：${created.title}${durText}`, 'success')
  songPlaySrc.value = ''
  // v3.53：节拍/歌词就位、用户仍在音乐台时，按预测主题空闲预取贴纸整包（失败静默、不阻塞）
  // 时长口径对齐 Drop.vue：只信入库的 song.durationMs，缺省落 30000；不用本地 fileDurMs 估算顶替
  // （Drop 侧没有这个本地估算，两边取值优先级不一致会让段边界/主题集合错位）。
  const lines = created?.lyrics?.lines || []
  const rhythm = created?.rhythm || null
  prefetchStickerPacks({ lines, rhythm, durationMs: created?.durationMs || 30000, songId: created?.id || null })
  if (created?.audioUrl) {
    playableUrl(created.audioUrl, created.audioParts)
      .then((url) => { if (song.value?.id === created.id) songPlaySrc.value = url })
      .catch(() => { if (song.value?.id === created.id) songPlaySrc.value = created.audioUrl })
  }
}

async function goEditor() {
  try {
    const config = pendingVideoConfig || applyScheme({
      renderLyrics: true,
      genLyrics: false,
      autoLyrics: false,
      stage: 'drop',
    }, selectedScheme.value)
    const res = await api.videos.create({ title: song.value.title, songId: song.value.id, config })
    router.push(`/drop/${res.video.id}`)
  } catch (err) {
    toast(friendlyError(err), 'error')
  }
}

onMounted(() => {
  // 拉取站点统一生成定价与当前余额（BYOK 路径不扣积分）。
  refreshPoints().catch(() => undefined)
  // 刷新页面后自动续查未完成的 AI 生成任务（进度与剩余时间按原始开始时间续算）
  resumePendingSong()
})

onBeforeUnmount(() => {
  stopPoll()
  stopGenTicker()
})
</script>

<template>
  <div class="page-root">
  <div class="page-head composer-head">
    <div>
      <h1>音乐台</h1>
      <p>写一段情绪让 AI 谱曲，或者带来你自己的歌——下一步进入编排台做成 MV。</p>
    </div>
    <div class="head-pill"><Icon name="sparkles" :size="13" />AI 谱曲 · 预计 1–3 分钟</div>
  </div>

  <div class="composer-layout">
    <div class="panel composer-main">
      <div class="seg composer-tabs" role="tablist">
        <button :class="{ active: mode === 'ai' }" role="tab" @click="switchMode('ai')">
          <Icon name="sparkles" :size="15" />AI 生成
        </button>
        <button :class="{ active: mode === 'upload' }" role="tab" @click="switchMode('upload')">
          <Icon name="upload" :size="15" />上传音乐
        </button>
      </div>

      <!-- E-15：一首歌三种方案。卡片只是风格示意，选中后才创建唯一 WebGL 舞台。 -->
      <div class="field-block scheme-block" data-testid="scheme-panel">
        <span class="f-label">创作方案<small>三选一，进编排台后仍可调整</small></span>
        <div class="scheme-grid" role="radiogroup" aria-label="创作方案">
          <button
            v-for="item in SCHEME_PRESETS"
            :key="item.key"
            type="button"
            class="scheme-card"
            :class="{ active: selectedScheme === item.key }"
            :aria-checked="selectedScheme === item.key"
            role="radio"
            :data-testid="`scheme-${item.key}`"
            @click="selectedScheme = normalizeScheme(item.key)"
          >
            <span class="scheme-preview" aria-hidden="true">
              <i v-for="(color, index) in item.swatches" :key="color" :style="{ background: color, left: `${12 + index * 22}%` }"></i>
            </span>
            <b>{{ item.name }}</b>
            <small>{{ item.desc }}</small>
          </button>
        </div>
        <p class="hint">三个方案共用同一首歌、同一套歌词分词和真实拍点；只改画风与分球策略，不会创建多个预览舞台。</p>
      </div>

      <!-- AI 生成 -->
      <template v-if="mode === 'ai'">
        <!-- AI 服务状态条：未配置时直接引导打开配置弹窗；已配置时展示当前指向并允许修改 -->
        <div class="ai-status-bar" :class="{ on: aiStatusOn }">
          <span class="ai-status-ico"><Icon :name="aiStatusOn ? 'check' : 'key'" :size="15" /></span>
          <div class="ai-status-text">
            <b v-if="aiConfigured">AI 服务已配置 · {{ aiConfigState.config.model || '默认模型' }}</b>
            <b v-else-if="siteAiReady">站点统一 AI 音乐服务已启用</b>
            <b v-else>尚未配置 AI 音乐服务</b>
            <span v-if="aiConfigured">{{ aiBaseHint }} · 配置仅保存在本机浏览器</span>
            <span v-else-if="siteAiReady">无需填写 Key · 每次生成消耗 {{ aiMusicCost }} 积分；也可使用自己的 Key 免费生成</span>
            <span v-else>点右侧填入你自己的 AI API 地址与密钥，或直接载入示例作品体验完整流程</span>
          </div>
          <button type="button" class="btn sm ai-status-btn" @click="openAiConfig">
            <Icon name="gear" :size="13" />{{ aiConfigured ? '修改配置' : siteAiReady ? '使用自带 Key' : '配置 AI 服务' }}
          </button>
        </div>

        <p v-if="pricingHint.text" class="points-pricing-hint" :data-kind="pricingHint.kind">
          <Icon name="sparkles" :size="12" />{{ pricingHint.text }}
        </p>

        <!-- 双栏紧凑表单：提示词、歌词、情绪、风格、演唱、时长、曲名一屏可见 -->
        <div class="ai-form-grid">
          <div class="ai-form-col">
            <div class="field-block prompt-block">
              <label class="f-label" for="ai-prompt">主题 / 意象<small v-if="ai.prompt">{{ ai.prompt.length }} 字</small></label>
              <textarea
                id="ai-prompt"
                v-model="ai.prompt"
                placeholder="想表达的主题或意象，例如：深夜街头一个人走，想念远方的人"
              ></textarea>
            </div>

            <div class="field-block lyrics-block">
              <label class="f-label" for="ai-lyrics">
                歌词<small v-if="lyricStats">{{ lyricStats.lines }} 句 · {{ lyricStats.chars }} 字</small>
              </label>
              <textarea id="ai-lyrics" v-model="ai.lyrics" class="compact-tall" placeholder="歌词（可选，纯文本或 LRC）"></textarea>
              <p class="hint">填写歌词通常会得到更完整的一首；纯音乐一般更短，可能不足建台所需的 30 秒。</p>
            </div>
          </div>

          <div class="ai-form-col">
            <div class="field-block">
              <span class="f-label">情绪<small>点选或直接填写</small></span>
              <input v-model="ai.mood" type="text" placeholder="例如：忧伤 / 治愈 / 空灵 / 激昂" />
              <div class="chips-row">
                <button
                  v-for="m in MOODS"
                  :key="m"
                  type="button"
                  class="chip"
                  :class="{ active: ai.mood === m }"
                  @click="toggleChip('mood', m)"
                >{{ m }}</button>
              </div>
            </div>

            <div class="field-block">
              <span class="f-label">风格<small>点选或直接填写</small></span>
              <input v-model="ai.style" type="text" placeholder="例如：民谣 / 流行 / 电子 / 古典" />
              <div class="chips-row">
                <button
                  v-for="s in STYLES"
                  :key="s"
                  type="button"
                  class="chip"
                  :class="{ active: ai.style === s }"
                  @click="toggleChip('style', s)"
                >{{ s }}</button>
              </div>
            </div>

            <div class="ai-pair-row">
              <div class="field-block">
                <span class="f-label">演唱</span>
                <div class="seg block">
                  <button type="button" :class="{ active: ai.vocal === 'vocal' }" @click="ai.vocal = 'vocal'">
                    <Icon name="mic" :size="14" />人声
                  </button>
                  <button type="button" :class="{ active: ai.vocal === 'instrumental' }" @click="ai.vocal = 'instrumental'">
                    <Icon name="volume" :size="14" />纯音乐
                  </button>
                </div>
              </div>
              <div class="field-block">
                <label class="f-label" for="ai-dur">时长（秒，可选）</label>
                <input id="ai-dur" v-model="ai.duration" type="number" min="5" max="120" placeholder="5 – 120" />
                <div class="chips-row dur-chips">
                  <button
                    v-for="d in DURATIONS"
                    :key="d"
                    type="button"
                    class="chip"
                    :class="{ active: String(ai.duration) === String(d) }"
                    @click="setDuration(d)"
                  >{{ d }}s</button>
                </div>
              </div>
            </div>

            <div class="field-block title-block">
              <label class="f-label" for="ai-title">曲名<small>可选</small></label>
              <input id="ai-title" v-model="ai.title" type="text" placeholder="给这首歌起个名字" />
            </div>
          </div>
        </div>

        <!-- 常驻操作栏：吸顶跟随，生成按钮与提示词/进度始终同屏可见 -->
        <div class="gen-dock" :class="{ busy: aiBusy }" data-testid="ai-gen-dock">
          <button class="btn primary gen-submit" :disabled="aiBusy" data-testid="ai-generate-btn" @click="generate">
            <span v-if="aiBusy" class="btn-fill" :style="{ width: `${gen.pct}%` }" aria-hidden="true"></span>
            <Icon :name="aiBusy ? 'loader' : 'sparkles'" :size="16" :class="{ spin: aiBusy }" />
            <span class="btn-label">{{ aiBusy ? `生成中 ${gen.pct}%` : '生成音乐' }}</span>
          </button>
          <div class="gen-dock-meta">
            <div v-show="status.text" class="status-line" :class="status.kind">
              <Icon v-if="aiBusy" name="loader" :size="14" class="spin" />
              <Icon v-else-if="status.kind === 'success'" name="check" :size="14" />
              <Icon v-else-if="status.kind === 'error'" name="alert" :size="14" />
              {{ status.text }}
            </div>
            <div v-if="aiBusy" class="dock-eta" data-testid="ai-gen-eta">
              <Icon name="clock" :size="13" />
              <b>{{ gen.estimated ? '预计' : '' }}还需{{ genEtaText }}</b>
              <span>· 已用 {{ genElapsedText }}</span>
            </div>
            <span v-else class="dock-hint"><Icon name="clock" :size="13" />通常需要 1–3 分钟，提交后可在此查看实时进度</span>
          </div>
        </div>

        <div v-if="genFailure.text" class="note-card gen-failure" role="alert">
          <div class="guard-reason">{{ genFailure.text }}</div>
          <div class="guard-actions">
            <button type="button" class="btn sm primary" :disabled="aiBusy" @click="generate">重试生成</button>
            <button type="button" class="btn sm" @click="switchMode('upload')">换自己上传的音频</button>
            <button type="button" class="btn sm ghost" @click="ai.vocal = 'instrumental'">切纯音乐模式</button>
          </div>
          <details class="guard-detail">
            <summary>诊断详情</summary>
            <span>{{ genFailure.detail }}</span>
          </details>
        </div>

        <div class="demo-link">
          <button class="btn ghost sm" :disabled="demoBusy" @click="loadDemo">
            <Icon :name="demoBusy ? 'loader' : 'play'" :size="14" :class="{ spin: demoBusy }" />{{ demoBusy ? '正在载入示例作品…' : '没有配置 AI 服务？一键载入示例作品，体验完整流程' }}
          </button>
        </div>
      </template>

      <!-- 上传音乐 -->
      <template v-else>
        <div class="field-block">
          <span class="f-label">音频文件<small>mp3 / wav / m4a / ogg</small></span>
          <div
            class="dropzone"
            :class="{ drag: dragOver, 'has-file': !!pickedFile }"
            @click="!pickedFile && fileInput?.click()"
            @dragover.prevent="dragOver = true"
            @dragleave.prevent="dragOver = false"
            @drop.prevent="onDrop"
          >
            <template v-if="pickedFile">
              <div class="dz-file">
                <span class="dz-ico"><Icon name="wave" :size="24" /></span>
                <div class="dz-file-info">
                  <div class="dz-file-name">{{ pickedFile.name }}</div>
                  <div class="dz-file-meta">
                    {{ fileDurText || '读取时长…' }}<template v-if="fileSizeText"> · {{ fileSizeText }}</template>
                  </div>
                </div>
                <span class="wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>
                <button class="icon-btn" title="重新选择" @click.stop="clearFile">
                  <Icon name="x" :size="15" />
                </button>
              </div>
            </template>
            <template v-else>
              <span class="dz-ico"><Icon name="upload" :size="24" /></span>
              <div class="dz-title">点击选择，或把音频拖到这里</div>
              <div class="dz-sub">支持 mp3 / wav / m4a / ogg，单个文件</div>
            </template>
            <input
              ref="fileInput"
              type="file"
              accept="audio/*"
              class="visually-hidden"
              tabindex="-1"
              aria-hidden="true"
              @change="onPickFile"
            />
          </div>
          <p class="hint">
            霜玻风铃模板支持：曲长 {{ MARBLE_LIMITS.minDurationMs / 1000 }}–{{ MARBLE_LIMITS.maxDurationMs / 1000 }}s、歌词 ≤{{ MARBLE_LIMITS.maxChars }} 字、单句 ≤{{ MARBLE_LIMITS.maxLineChars }} 字；节奏需慢段相邻字间隔 ≥0.5s（长句 ≥0.7s）、快段长句（≥10 字）≥0.8s。
            纯音乐默认不生成歌词、不渲染歌词（可在上方「歌词设置」按需开启）；打开自动生成后会按节拍填入氛围短句，进编排台后可随时改成你的歌词。
            <template v-if="fileDurText">当前文件时长 {{ fileDurText }}。</template>
          </p>
          <p v-if="preRhythmLabel" class="hint pre-rhythm-hint" :data-state="preRhythmState" :style="preRhythmState === 'ok' ? 'color:#9be7c4' : 'color:#ffd9a8'">{{ preRhythmLabel }}</p>
          <div v-if="highlights.length" class="note-card highlight-card" data-testid="highlight-panel">
            <div class="guard-title">推荐精彩片段</div>
            <p class="hint">先试听再确认；片段会裁成独立音频并创建草稿，不会自动导出。</p>
            <audio
              v-if="highlightPreviewUrl"
              ref="highlightPreviewEl"
              class="highlight-player"
              :src="highlightPreviewUrl"
              controls
              preload="metadata"
              data-testid="highlight-preview"
            ></audio>
            <div v-for="item in highlights" :key="item.key" class="highlight-row" data-testid="highlight-candidate">
              <div class="highlight-main">
                <b>{{ item.label }}</b>
                <span>{{ highlightRange(item) }}</span>
                <span>{{ item.hits }} 拍 · 强度 {{ Math.round(item.strength * 100) }}%</span>
              </div>
              <p class="hint tight">{{ item.reason }}</p>
              <div class="highlight-actions">
                <button type="button" class="btn sm" data-testid="highlight-preview-btn" @click="previewHighlight(item)">试听</button>
                <button type="button" class="btn sm primary" :disabled="highlightBusy" data-testid="highlight-create" @click="makeHighlightClip(item)">
                  {{ highlightClipKey === item.key ? `上传 ${highlightClipProgress}%` : '创建草稿' }}
                </button>
              </div>
            </div>
          </div>
          <p v-if="uploadNotice" class="hint" style="color:#9be7c4">{{ uploadNotice }}</p>
          <div v-if="frostVerdict && !frostVerdict.ok" class="note-card frost-guard" style="margin-top:10px;border-color:rgba(255,120,140,.32);color:#ffc9d0">
            <div class="guard-title">「弹珠落片 · 霜玻风铃」{{ frostVerdict.headline }}</div>
            <div class="guard-reason">{{ frostVerdict.reason }}</div>
            <div class="guard-suggest">{{ frostVerdict.suggestion }}</div>
            <div class="guard-actions">
              <button v-if="frostVerdict.action === 'split-lines'" type="button" class="btn sm primary" @click="applyAutoSplit">
                <Icon name="wand" :size="14" /> 自动拆成短句
              </button>
              <button v-if="frostVerdict.action === 'fit-lines'" type="button" class="btn sm primary" data-testid="composer-auto-fit" @click="applyAutoFit">
                <Icon name="wand" :size="14" /> 自动精简到 {{ MARBLE_LIMITS.maxChars }} 字
              </button>
              <button type="button" class="btn sm" @click="focusLyrics">去改歌词</button>
              <button type="button" class="btn sm ghost" @click="toPureMusic">切纯音乐模式</button>
            </div>
            <details class="guard-detail">
              <summary>诊断详情</summary>
              <span v-if="frostVerdict.detail">码：{{ frostVerdict.detail.code }}<template v-if="frostVerdict.detail.chars"> · 句长 {{ frostVerdict.detail.chars }} 字</template><template v-if="frostVerdict.detail.gapMs"> · 字间隔 {{ (frostVerdict.detail.gapMs / 1000).toFixed(2) }}s</template></span>
            </details>
            <p class="hint" style="margin-top:6px">
              <template v-if="frostVerdict.action === 'fit-lines'">仍可一键生成：进入编排台后会自动精简到 {{ MARBLE_LIMITS.maxChars }} 字以内并展示精简说明；也可先在这里点「自动精简」。</template>
              <template v-else>仍可上传用于其它模板；霜玻风铃不会进入排布。节拍就绪后还会在编排台再核一次。</template>
            </p>
          </div>
        </div>

        <div class="field-block">
          <label class="f-label" for="up-title">曲名<small>可选</small></label>
          <input id="up-title" v-model="up.title" type="text" placeholder="给这首歌起个名字" />
        </div>

        <div class="field-block">
          <label class="f-label" for="up-lyrics">
            歌词<small v-if="lyricStats">{{ lyricStats.lines }} 句 · {{ lyricStats.chars }} 字</small>
          </label>
          <textarea id="up-lyrics" v-model="up.lyrics" class="tall" placeholder="粘贴歌词（纯文本或 LRC，可选；纯音乐可留空）"></textarea>
        </div>

        <div class="field-block lyric-options" data-testid="upload-lyric-options">
          <label class="f-label">歌词设置<small>纯音乐默认都不开启</small></label>
          <div class="lyric-option-row">
            <ToggleSwitch v-model="up.genLyrics" label="自动生成歌词（没填歌词时按节拍生成氛围短句）" />
            <ToggleSwitch v-model="up.renderLyrics" label="渲染歌词（在预览与成片中显示歌词/弹珠拨片）" />
          </div>
          <p class="hint">
            纯音乐 / 无人声歌曲：默认 <b>不生成歌词、不渲染歌词</b>，只输出纯音乐氛围画面；需要歌词时再打开上面开关，进入编排台后也可以随时切换，自动生成的氛围词在纸墙内还能换一套风格。
          </p>
        </div>

        <div class="form-actions upload-actions">
          <button class="btn primary" :disabled="uploadBusy" data-testid="one-click-mv" @click="upload(true)">
            <Icon :name="uploadBusy ? 'loader' : 'sparkles'" :size="16" :class="{ spin: uploadBusy }" />
            {{ uploadBusy ? uploadLabel : '一键生成 MV 视频' }}
          </button>
          <button class="btn ghost" :disabled="uploadBusy" @click="upload(false)">
            <Icon :name="uploadBusy ? 'loader' : 'upload'" :size="16" :class="{ spin: uploadBusy }" />
            {{ uploadBusy ? uploadLabel : '上传并继续' }}
          </button>
          <div v-show="status.text" class="status-line" :class="status.kind">
            <Icon v-if="uploadBusy" name="loader" :size="14" class="spin" />
            <Icon v-else-if="status.kind === 'success'" name="check" :size="14" />
            <Icon v-else-if="status.kind === 'error'" name="alert" :size="14" />
            {{ status.text }}
          </div>
        </div>
        <p class="hint oneclick-hint" data-testid="oneclick-hint">
          「一键生成 MV 视频」会先进入编排台实时预览，<b>不会自动上传</b>；试听、调整满意后点右上角「导出并保存」，成片才会保存到作品库。
        </p>
      </template>
    </div>

    <!-- 侧栏：实时生成控制台 + 步骤与提示 -->
    <aside class="composer-side">
      <div class="gen-console" :class="`is-${gen.stage}`" data-testid="ai-gen-console">
        <div class="gc-head">
          <span class="gc-title"><Icon name="wave" :size="15" />生成控制台</span>
          <span class="gc-pill" :data-stage="gen.stage">{{ genStageLabel }}</span>
        </div>
        <div class="gc-visual" aria-hidden="true">
          <div class="gc-orbit" :class="{ indet: genIndeterminate, active: gen.active, done: gen.stage === 'ready' }">
            <svg class="gc-ring" viewBox="0 0 120 120">
              <defs>
                <linearGradient id="gcGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stop-color="#ff9bc8" />
                  <stop offset="0.5" stop-color="#b79aff" />
                  <stop offset="1" stop-color="#8fd4ff" />
                </linearGradient>
              </defs>
              <circle class="gc-track" cx="60" cy="60" r="52" />
              <circle
                class="gc-arc" cx="60" cy="60" r="52"
                :stroke-dasharray="genRingDash" :stroke-dashoffset="genRingOffset"
              />
            </svg>
            <div class="gc-core">
              <b v-if="gen.active || gen.stage === 'ready'">{{ gen.pct }}<small>%</small></b>
              <Icon v-else name="music" :size="26" />
            </div>
            <i class="gc-eq"><i></i><i></i><i></i><i></i><i></i></i>
          </div>
        </div>
        <div class="gc-numbers">
          <div class="gc-eta">
            <span class="gc-num-label">{{ gen.stage === 'idle' ? '预计耗时' : gen.estimated ? '预计剩余' : '剩余时间' }}</span>
            <b data-testid="ai-eta">{{ genEtaText }}</b>
          </div>
          <div class="gc-elapsed">
            <span class="gc-num-label">已等待</span>
            <b data-testid="ai-elapsed">{{ genElapsedText }}</b>
          </div>
        </div>
        <div class="gc-bar" :class="{ indet: genIndeterminate }">
          <i :style="genIndeterminate ? undefined : { width: `${gen.pct}%` }"></i>
        </div>
        <p class="gc-note">
          <template v-if="gen.active && gen.estimated">进度与剩余时间按已用时间估算（服务商不提供精确百分比），完成后自动校正。</template>
          <template v-else-if="gen.active">进度由音乐服务商实时回传。</template>
          <template v-else-if="gen.stage === 'ready'">歌曲已就绪，试听满意后点「去编排 MV」。</template>
          <template v-else-if="gen.stage === 'failed'">本次生成未完成，可在下方重试或换自己上传的音频。</template>
          <template v-else>提交后这里会显示实时进度、阶段与预计剩余时间；刷新页面会自动续查。</template>
        </p>
        <ol class="gc-steps">
          <li v-for="(s, i) in genStageList" :key="s.key" :data-state="s.state">
            <span class="gc-step-ico"><Icon v-if="s.state === 'done'" name="check" :size="12" /><template v-else>{{ i + 1 }}</template></span>
            <div><b>{{ s.label }}</b><span>{{ s.sub }}</span></div>
          </li>
        </ol>
      </div>

      <div class="guide-panel">
        <h4><Icon name="wand" :size="16" style="color:#ff9bc8" />创作只需三步</h4>
        <ol class="step-list">
          <li>
            <span class="step-no">1</span>
            <div><b>准备一首歌</b><span>AI 生成，或上传自己的音频与歌词</span></div>
          </li>
          <li>
            <span class="step-no">2</span>
            <div><b>进编排台调教</b><span>挑模板、配色、弹珠物理，实时预览节拍</span></div>
          </li>
          <li>
            <span class="step-no">3</span>
            <div><b>一键导出成片</b><span>1080×1920 竖屏，WebM / MP4 任选</span></div>
          </li>
        </ol>
      </div>
      <div class="side-tip">
        <b>小贴士：</b>「弹珠落片 · 霜玻风铃」会按歌词逐字排片，上传前可以先确认曲长与字数在支持范围内；不确定的话，直接上传也行，编排台会给出具体提示。
      </div>
    </aside>

    <!-- 歌曲就绪卡 -->
    <div v-if="song" class="song-card">
      <div class="song-cover"><Icon name="music" :size="30" /></div>
      <div class="song-info">
        <h3>{{ song.title }}</h3>
        <p class="hint">歌曲已就绪，试听一下，满意就进编排台。</p>
        <AudioPlayer :src="songPlaySrc" label="试听" />
      </div>
      <button class="btn primary" style="padding:12px 22px" @click="goEditor">
        <Icon name="film" :size="17" />去编排 MV<Icon name="arrowRight" :size="16" />
      </button>
    </div>
  </div>
  </div>
</template>

<style scoped>
/* ============================================================
   P2-82 音乐台重设计：一屏双栏表单 + 吸顶常驻操作栏 + 生成控制台
   ============================================================ */
.composer-head { align-items: center; }
.head-pill {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px;
  font-size: 12px; font-weight: 600; color: var(--mint);
  background: rgba(139, 232, 192, 0.08); border: 1px solid rgba(139, 232, 192, 0.24);
}
.composer-tabs { margin-bottom: 14px; }
.composer-main .ai-status-bar { margin-bottom: 10px; padding: 9px 12px; }
.composer-main .points-pricing-hint { margin: 0 0 12px; }
.ai-form-grid { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: 0 22px; }
.ai-form-col { display: flex; flex-direction: column; min-width: 0; }
.composer-main .field-block { margin-bottom: 13px; }
.composer-main .f-label { margin-bottom: 6px; }
.composer-main .field-block textarea { min-height: 86px; }
.composer-main .field-block textarea.compact-tall { min-height: 96px; }
.composer-main .field-block .hint { margin: 5px 0 0; font-size: 11.5px; line-height: 1.45; }
.scheme-block { margin-bottom: 14px; }
.scheme-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 9px; margin-top: 7px; }
.scheme-card {
  position: relative; min-height: 108px; padding: 10px; text-align: left; color: #f5f3ff;
  background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.14); border-radius: 14px;
  cursor: pointer; overflow: hidden; transition: border-color .18s ease, transform .18s ease, background .18s ease;
}
.scheme-card:hover { transform: translateY(-2px); background: rgba(255,255,255,.09); }
.scheme-card.active { border-color: rgba(143,212,255,.72); background: rgba(143,212,255,.13); }
.scheme-preview { position: relative; display: block; height: 36px; border-radius: 9px; margin-bottom: 8px; background: rgba(0,0,0,.22); overflow: hidden; }
.scheme-preview i { position: absolute; top: 38%; width: 13px; height: 13px; border-radius: 50%; box-shadow: 0 0 10px rgba(255,255,255,.24); }
.scheme-card b { display: block; font-size: 13px; }
.scheme-card small { display: block; margin-top: 3px; font-size: 11px; line-height: 1.4; color: rgba(255,255,255,.64); }
.scheme-block .hint { margin-top: 8px; }
.composer-main .chips-row { gap: 6px; margin-top: 7px; }
.composer-main .chip { padding: 5px 11px; font-size: 12px; }
.ai-pair-row { display: flex; gap: 12px; }
.ai-pair-row > .field-block { flex: 1; min-width: 0; margin-bottom: 13px; }
.composer-main .seg.block button { padding: 8px 6px; font-size: 12.5px; }
.composer-main .dur-chips { gap: 5px; margin-top: 6px; }
.composer-main .dur-chips .chip { padding: 4px 9px; }
.composer-main .title-block { margin-bottom: 0; }

/* 吸顶常驻操作栏：按钮与提示词同屏，滚动后也不会找不到生成入口 */
.gen-dock {
  position: sticky; top: calc(var(--topbar-h, 62px) + 10px); z-index: 22;
  display: flex; align-items: center; gap: 14px; flex-wrap: wrap;
  margin-top: 16px; padding: 12px 14px; border-radius: 18px;
  background: rgba(20, 15, 38, 0.92); border: 1px solid rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(20px) saturate(140%);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.08);
}
.gen-dock.busy { border-color: rgba(183, 154, 255, 0.36); }
.gen-submit { position: relative; overflow: hidden; min-width: 168px; justify-content: center; }
.gen-submit .btn-fill {
  position: absolute; left: 0; top: 0; bottom: 0; z-index: 0;
  background: linear-gradient(90deg, rgba(143, 212, 255, 0.25), rgba(183, 154, 255, 0.38));
  transition: width 0.35s ease;
}
.gen-submit > :not(.btn-fill) { position: relative; z-index: 1; }
.gen-dock-meta { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 180px; }
.gen-dock .status-line { padding: 0; background: none; border-radius: 0; font-size: 12.5px; }
.gen-dock .status-line.success { color: var(--mint); }
.gen-dock .status-line.error { color: #ffb3be; }
.dock-eta { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: #d9d4ff; font-variant-numeric: tabular-nums; }
.dock-eta b { color: #fff; font-weight: 650; }
.dock-hint { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); }
.upload-actions {
  position: sticky; top: calc(var(--topbar-h, 62px) + 10px); z-index: 22;
  padding: 12px 14px; border-radius: 18px;
  background: rgba(20, 15, 38, 0.92); border: 1px solid rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(20px) saturate(140%);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.38);
}

.highlight-card { margin-top: 12px; border-color: rgba(143, 212, 255, .28); }
.highlight-player { width: 100%; margin-top: 8px; }
.highlight-row { margin-top: 12px; padding-top: 12px; border-top: 1px solid rgba(255,255,255,.08); }
.highlight-main { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; font-size: 13px; }
.highlight-main b { font-size: 14px; }
.highlight-main span { color: #d9d4ff; font-variant-numeric: tabular-nums; }
.highlight-actions { display: flex; gap: 8px; margin-top: 8px; }
.highlight-actions .btn { min-height: 38px; }

/* 生成控制台：环形进度动画 + 阶段时间线 + 预计剩余时间 */
.gen-console {
  padding: 18px 16px; border-radius: 20px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.07), rgba(255, 255, 255, 0.03));
  border: 1px solid var(--line-2); backdrop-filter: blur(16px);
}
.gc-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.gc-title { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 650; color: var(--text); }
.gc-title .ui-icon { color: var(--accent-2); }
.gc-pill { font-size: 11px; padding: 3px 9px; border-radius: 999px; color: var(--muted); background: rgba(255, 255, 255, 0.08); border: 1px solid var(--line); }
.gc-pill[data-stage='composing'], .gc-pill[data-stage='submitting'], .gc-pill[data-stage='finalizing'] { color: #e5dcff; border-color: rgba(183, 154, 255, 0.42); background: rgba(183, 154, 255, 0.16); }
.gc-pill[data-stage='ready'] { color: var(--mint); border-color: rgba(139, 232, 192, 0.35); background: rgba(139, 232, 192, 0.12); }
.gc-pill[data-stage='failed'] { color: #ffb3be; border-color: rgba(255, 138, 154, 0.35); background: rgba(255, 138, 154, 0.12); }
.gc-visual { display: grid; place-items: center; padding: 14px 0 6px; }
.gc-orbit { position: relative; width: 136px; height: 136px; }
.gc-ring { width: 100%; height: 100%; transform: rotate(-90deg); filter: drop-shadow(0 0 12px rgba(183, 154, 255, 0.32)); }
.gc-ring .gc-track { fill: none; stroke: rgba(255, 255, 255, 0.1); stroke-width: 7; }
.gc-ring .gc-arc { fill: none; stroke: url(#gcGrad); stroke-width: 7; stroke-linecap: round; transition: stroke-dashoffset 0.35s ease; }
.gc-orbit.indet .gc-ring { animation: gcSpin 2.4s linear infinite; }
.gc-core {
  position: absolute; inset: 24px; border-radius: 50%; display: grid; place-items: center; color: #f0ebff;
  background: radial-gradient(circle at 32% 28%, rgba(183, 154, 255, 0.32), rgba(143, 212, 255, 0.1) 65%, rgba(255, 255, 255, 0.03));
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.16), 0 10px 26px rgba(0, 0, 0, 0.32);
}
.gc-orbit.active .gc-core { animation: gcPulse 2s ease-in-out infinite; }
.gc-core b { font-size: 26px; font-weight: 750; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
.gc-core small { font-size: 12px; font-weight: 600; opacity: 0.7; margin-left: 1px; }
.gc-eq { position: absolute; left: 50%; bottom: -2px; transform: translateX(-50%); display: flex; align-items: flex-end; gap: 3px; height: 12px; opacity: 0.3; }
.gc-eq i { width: 3px; height: 30%; border-radius: 3px; background: var(--grad); }
.gc-orbit.active .gc-eq { opacity: 0.95; }
.gc-orbit.active .gc-eq i { animation: eqBounce 1s ease-in-out infinite; }
.gc-orbit.active .gc-eq i:nth-child(2) { animation-delay: -0.8s; }
.gc-orbit.active .gc-eq i:nth-child(3) { animation-delay: -0.6s; }
.gc-orbit.active .gc-eq i:nth-child(4) { animation-delay: -0.4s; }
.gc-orbit.active .gc-eq i:nth-child(5) { animation-delay: -0.2s; }
.gc-numbers { display: flex; justify-content: space-around; gap: 8px; padding: 8px 0 10px; text-align: center; }
.gc-eta b, .gc-elapsed b { display: block; font-size: 15px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--text); margin-top: 2px; }
.gc-num-label { font-size: 11px; color: var(--muted); }
.gc-bar { height: 6px; border-radius: 999px; background: rgba(255, 255, 255, 0.1); overflow: hidden; position: relative; }
.gc-bar i { display: block; height: 100%; border-radius: inherit; background: var(--grad); transition: width 0.35s ease; }
.gc-bar.indet i { width: 42%; animation: gcSlide 1.4s ease-in-out infinite; }
.gc-note { margin: 9px 0 0; font-size: 11px; line-height: 1.55; color: var(--muted); }
.gc-steps { list-style: none; margin: 14px 0 0; padding: 12px 0 0; border-top: 1px dashed var(--line); display: flex; flex-direction: column; gap: 10px; }
.gc-steps li { display: flex; align-items: flex-start; gap: 9px; opacity: 0.45; transition: opacity 0.2s; }
.gc-steps li[data-state='active'], .gc-steps li[data-state='done'] { opacity: 1; }
.gc-step-ico { width: 20px; height: 20px; flex: none; border-radius: 50%; display: grid; place-items: center; font-size: 10.5px; font-weight: 700; color: var(--muted); background: rgba(255, 255, 255, 0.08); border: 1px solid var(--line); }
.gc-steps li[data-state='active'] .gc-step-ico { color: #1f1130; background: var(--grad); border-color: transparent; box-shadow: 0 0 0 4px rgba(183, 154, 255, 0.16); animation: gcPulse 1.8s ease-in-out infinite; }
.gc-steps li[data-state='done'] .gc-step-ico { color: var(--mint); background: rgba(139, 232, 192, 0.16); border-color: rgba(139, 232, 192, 0.35); }
.gc-steps b { display: block; font-size: 12px; font-weight: 600; }
.gc-steps span { display: block; font-size: 11px; color: var(--muted); margin-top: 1px; }
@keyframes gcSpin { from { transform: rotate(-90deg); } to { transform: rotate(270deg); } }
@keyframes gcPulse { 0%, 100% { opacity: 0.9; transform: scale(1); } 50% { opacity: 1; transform: scale(1.045); } }
@keyframes gcSlide { 0% { transform: translateX(-110%); } 100% { transform: translateX(280%); } }
@media (prefers-reduced-motion: reduce) {
  .gc-orbit.indet .gc-ring, .gc-orbit.active .gc-core, .gc-bar.indet i, .gc-steps li[data-state='active'] .gc-step-ico { animation-duration: 6s; }
}
@media (max-width: 980px) {
  .ai-form-grid { grid-template-columns: minmax(0, 1fr); gap: 0; }
}
@media (max-width: 760px) {
  .scheme-grid { grid-template-columns: 1fr; }
  .scheme-card { min-height: 92px; }
  .composer-layout { grid-template-columns: minmax(0, 1fr); }
  .head-pill { display: none; }
  /* 移动端表单较高：操作栏改为吸底常驻，首屏即可看到生成按钮与进度 */
  .gen-dock, .upload-actions { position: sticky; top: auto; bottom: 10px; padding: 10px 12px; }
  .gen-submit { min-width: 150px; }
}

.ai-status-bar {
  display: flex; align-items: center; gap: 11px; flex-wrap: wrap;
  padding: 11px 13px; margin-bottom: 18px; border-radius: 16px;
  background: rgba(255, 208, 138, 0.06); border: 1px solid rgba(255, 208, 138, 0.24);
}
.ai-status-bar.on { background: rgba(139, 232, 192, 0.06); border-color: rgba(139, 232, 192, 0.26); }
.ai-status-ico {
  width: 30px; height: 30px; flex: none; border-radius: 10px; display: grid; place-items: center;
  background: rgba(255, 208, 138, 0.14); color: var(--gold);
}
.ai-status-bar.on .ai-status-ico { background: rgba(139, 232, 192, 0.14); color: var(--mint); }
.ai-status-text { flex: 1; min-width: 170px; display: flex; flex-direction: column; gap: 2px; }
.ai-status-text b { font-size: 12.5px; font-weight: 650; color: var(--text); }
.ai-status-text span { font-size: 11.5px; line-height: 1.5; color: var(--muted); word-break: break-all; }
.ai-status-btn { flex: none; }
.points-pricing-hint {
  display: flex; align-items: center; gap: 6px;
  margin: -6px 0 16px; padding: 7px 11px; border-radius: 12px;
  font-size: 12px; line-height: 1.5; color: var(--muted);
  background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.09);
}
.points-pricing-hint[data-kind='charge'] { color: var(--gold); border-color: rgba(255, 208, 138, 0.28); background: rgba(255, 208, 138, 0.07); }
.points-pricing-hint[data-kind='byok'], .points-pricing-hint[data-kind='free'] { color: var(--mint); border-color: rgba(139, 232, 192, 0.26); background: rgba(139, 232, 192, 0.06); }
@media (max-width: 560px) {
  .ai-status-btn { width: 100%; justify-content: center; }
}
.frost-guard { border-radius: 14px; padding: 12px 14px; }
.guard-title { font-weight: 650; font-size: 13px; margin-bottom: 6px; }
.guard-reason { font-size: 12.5px; line-height: 1.55; }
.guard-suggest { font-size: 12px; line-height: 1.55; margin-top: 4px; opacity: .92; }
.guard-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.guard-detail { margin-top: 8px; font-size: 11.5px; color: var(--muted); }
.guard-detail summary { cursor: pointer; }
</style>
