<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api.js'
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
import { preanalyzeAudioFile } from '../rhythm.js'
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

async function pickFile(f) {
  if (!f) return
  pickedFile.value = f
  uploadNotice.value = ''
  // R8：解码本地 File + 节拍分析在后台并行开始（不等待、不阻塞选文件 / 上传按钮）
  startPreRhythm(f)
  fileDurMs.value = await audioDuration(f)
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
  aiBusy.value = true
  clearGenFailure()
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
    if (res.song.status === 'running') poll(res.song.id)
    else if (res.song.status === 'failed') {
      // 服务端同步落终态失败（校验/魔数/时长下限/服务商失败）：直接出失败面板，不套成功卡片。
      aiBusy.value = false
      markFailure(res.song.error || '生成失败，请稍后重试', res.song.error || '')
    } else showSong(res.song)
  } catch (err) {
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
    router.push(`/drop/${videoId}`)
  } catch (err) {
    setStatus(`载入示例作品失败：${friendlyError(err)}`, 'error')
  } finally {
    demoBusy.value = false
  }
}

function poll(id) {
  stopPoll()
  const token = ++pollToken
  let rounds = 0
  setStatus('AI 正在谱曲，通常需要 1–3 分钟，请稍候…')
  // 串行轮询：上一次请求返回（含超时）后再排下一次，绝不重叠发射。
  // 生成/回存音频的单个请求可能持续数十秒，并发轮询会堆积请求拖垮函数容器。
  const run = async () => {
    pollTimer = null
    if (token !== pollToken) return
    rounds++
    try {
      const { song: current } = await api.songs.poll(id, pendingAiConfig || undefined)
      if (token !== pollToken) return
      if (current.status === 'succeeded') {
        stopPoll()
        await refreshPoints()
        showSong(current)
        return
      }
      if (current.status === 'failed') {
        stopPoll()
        // 失败由服务端幂等退款（含失败终态自愈）；刷新余额展示退回的积分。
        await refreshPoints()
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
    pendingVideoConfig = { renderLyrics: !!up.renderLyrics || !!up.genLyrics, genLyrics: !!up.genLyrics, autoLyrics: false, stage: 'drop' }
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
  if (!pendingVideoConfig) pendingVideoConfig = { renderLyrics: true, genLyrics: false, autoLyrics: false, stage: 'drop' }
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
    const config = pendingVideoConfig || { renderLyrics: true, genLyrics: false, autoLyrics: false, stage: 'drop' }
    const res = await api.videos.create({ title: song.value.title, songId: song.value.id, config })
    router.push(`/drop/${res.video.id}`)
  } catch (err) {
    toast(friendlyError(err), 'error')
  }
}

onMounted(() => {
  // 拉取站点统一生成定价与当前余额（BYOK 路径不扣积分）。
  refreshPoints().catch(() => undefined)
})

onBeforeUnmount(stopPoll)
</script>

<template>
  <div class="page-root">
  <div class="page-head">
    <div>
      <h1>音乐台</h1>
      <p>写一段情绪让 AI 谱曲，或者带来你自己的歌——下一步进入编排台做成 MV。</p>
    </div>
  </div>

  <div class="composer-layout">
    <div class="panel composer-main">
      <div class="seg" role="tablist" style="margin-bottom:22px">
        <button :class="{ active: mode === 'ai' }" role="tab" @click="switchMode('ai')">
          <Icon name="sparkles" :size="15" />AI 生成
        </button>
        <button :class="{ active: mode === 'upload' }" role="tab" @click="switchMode('upload')">
          <Icon name="upload" :size="15" />上传音乐
        </button>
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

        <div class="field-block">
          <label class="f-label" for="ai-prompt">主题 / 意象<small v-if="ai.prompt">{{ ai.prompt.length }} 字</small></label>
          <textarea
            id="ai-prompt"
            v-model="ai.prompt"
            placeholder="想表达的主题或意象，例如：深夜街头一个人走，想念远方的人"
          ></textarea>
        </div>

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
          <div class="chips-row grid-chips">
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

        <div class="row">
          <div class="field-block" style="flex:1">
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
          <div class="field-block" style="flex:1">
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

        <div class="field-block">
          <label class="f-label" for="ai-title">曲名<small>可选</small></label>
          <input id="ai-title" v-model="ai.title" type="text" placeholder="给这首歌起个名字" />
        </div>

        <div class="field-block">
          <label class="f-label" for="ai-lyrics">
            歌词<small v-if="lyricStats">{{ lyricStats.lines }} 句 · {{ lyricStats.chars }} 字</small>
          </label>
          <textarea id="ai-lyrics" v-model="ai.lyrics" class="tall" placeholder="歌词（可选，纯文本或 LRC）"></textarea>
          <p class="hint">填写歌词通常会得到更完整的一首；纯音乐一般更短，可能不足建台所需的 30 秒。</p>
        </div>

        <div class="form-actions">
          <button class="btn primary" :disabled="aiBusy" @click="generate">
            <Icon :name="aiBusy ? 'loader' : 'sparkles'" :size="16" :class="{ spin: aiBusy }" />
            {{ aiBusy ? '生成中…' : '生成音乐' }}
          </button>
          <div v-show="status.text" class="status-line" :class="status.kind">
            <Icon v-if="aiBusy" name="loader" :size="14" class="spin" />
            <Icon v-else-if="status.kind === 'success'" name="check" :size="14" />
            <Icon v-else-if="status.kind === 'error'" name="alert" :size="14" />
            {{ status.text }}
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

        <div class="form-actions">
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

    <!-- 侧栏：步骤与提示 -->
    <aside class="composer-side">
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