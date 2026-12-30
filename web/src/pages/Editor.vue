<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { api, UPLOAD_CHUNK_SIZE, DIRECT_UPLOAD_LIMIT } from '../api.js'
import { fmtTime, friendlyError, toast, setMascotMood, mascotSay } from '../ui.js'
import { ReelEngine } from '../render/engine.js'
import { exportVideo, exportFormats, exportPipeline } from '../render/exporter.js'
import { playChime, resumeAudio, velocityFromSpeed } from '../render/pluck.js'
import { PALETTES, TEMPLATES, PARTICLE_KINDS, normalizeTemplate } from '../render/themes.js'
import { RHYTHM_VERSION, buildRunNodes } from '../render/marbleRun.js'
import { fetchAudioBytes, playableUrl, releaseSessionAudio } from '../mediaSource.js'
import { resolveSongRhythm, decodeAndAnalyzeRhythm, cachedRhythmForSong } from '../rhythm.js'
import { validateMarbleInput, formatInputErrors, MARBLE_LIMITS } from '../render/marbleLimits.js'
import { buildAutoLyrics } from '../autoLyrics.js'
import RangeField from '../components/RangeField.vue'
import ToggleSwitch from '../components/ToggleSwitch.vue'
import Icon from '../components/Icon.vue'

const props = defineProps({
  id: { type: String, default: '' },
})
const route = useRoute()

const DEFAULT_NESTED = {
  background: { kind: 'gradient', color: '#2b2740', mist: 0.55 },
  particles: { enabled: true, kind: 'leaf', count: 18, speed: 1 },
  card: { radius: 22, alpha: 0.28, rotate: 6, layout: 'stagger', swing: 5 },
  text: { size: 44, color: '#ffffff', stroke: true, scatter: true },
  ball: { enabled: true, size: 200 },
  physics: { gravity: 680, restitution: 0.56, springHz: 1.5, springZeta: 0.1 },
}

const TEMPLATE_ICONS = {
  marbleFrost: 'star', mist: 'layers', wind: 'music',
  neon: 'zap', film: 'film', stage: 'moon', clean: 'layout',
  aurora: 'sparkles', candy: 'heart', bloom: 'image',
}
const INSP_TABS = [
  { key: 'look', label: '风格', icon: 'palette' },
  { key: 'scene', label: '画面', icon: 'image' },
  { key: 'motion', label: '物理', icon: 'globe' },
  { key: 'sound', label: '声音', icon: 'volume' },
]
const CONFETTI_COLORS = ['#ff9bc8', '#b79aff', '#8fd4ff', '#8be8c0', '#ffd08a', '#ffffff']

const ready = ref(false)
const stageReady = ref(false)
const bootStep = ref(0)
const bootPhaseText = ref('正在读取作品与音频信息…')
const oneClickFlow = ref(!!route.query?.autoExport)
const errorText = ref('')
const title = ref('')
const bootMask = computed(() => !errorText.value && (!ready.value || !stageReady.value || oneClickFlow.value))
const bootTitle = computed(() => {
  if (oneClickFlow.value) {
    if (exporting.value) return exportPhase.value === 'upload' ? '正在保存并上传成片' : '正在生成你的 MV 成片'
    return '正在准备一键生成 MV'
  }
  if (!ready.value) return '正在读取作品'
  return '正在搭建霜玻风铃舞台'
})
const bootSub = computed(() => {
  if (oneClickFlow.value && exporting.value) {
    if (exportPhase.value === 'upload') return isChunkPhase.value ? `上传成片 ${Math.max(1, uploadDone.value)}/${uploadTotal.value}` : (uploadSaving.value ? '保存中…' : `上传成片 ${uploadPct.value}%`)
    return `逐帧渲染并离线混音 ${Math.round(exportProgress.value * 100)}% · 请稍候，完成后会自动保存到作品库`  }
  if (oneClickFlow.value) return '载入完成后将自动渲染成片，无需手动点击导出'
  return bootPhaseText.value
})
const bootPct = computed(() => {
  if (!(oneClickFlow.value && exporting.value)) return null
  return Math.min(100, Math.round(exportPhase.value === 'upload' ? exportBarPct.value : exportProgress.value * 100))
})
const config = reactive({})
const lines = reactive([])

const canvasRef = ref(null)
const titleRef = ref(null)
const lyricListRef = ref(null)
const tlRef = ref(null)
const bgFileRef = ref(null)
const bgFileName = ref('')

const exporting = ref(false)
const exportProgress = ref(0)
const exportPhase = ref('') // '' | 'render' | 'upload'（R4-03：导出阶段文案，避免 100% 后像卡死）
const uploadDone = ref(0)
const uploadTotal = ref(0)
const uploadPct = ref(0) // R5：直传字节百分比（「上传成片 x%」）
const uploadPhase = ref('') // '' | 'direct' | 'chunks' | 'single'（由 api.js onProgress info.phase 给出）
const uploadRetry = ref(null) // R6-01：直传 PUT 重试中 { attempt, max } → 「上传成片 44% · 网络波动重试 1/2」
const uploadFallback = ref(false) // R6-01：直传失败回退分片 → 「改用分片上传 1/n」（不静默跳变）
const uploadSaving = ref(false) // R7-01：PUT 完成后的登记阶段 → 「保存中… · 网络波动重试 i/2」
const isChunkPhase = computed(() => uploadPhase.value === 'chunks' && uploadTotal.value > 1)
const exportBtnText = computed(() => {
  if (!exporting.value) return '导出视频'
  if (exportPhase.value === 'upload') {
    if (isChunkPhase.value) {
      if (uploadFallback.value) return `改用分片上传 ${Math.max(1, uploadDone.value)}/${uploadTotal.value}`
      return `上传成片 ${uploadDone.value}/${uploadTotal.value}`
    }
    const retry = uploadRetry.value ? ` · 网络波动重试 ${uploadRetry.value.attempt}/${uploadRetry.value.max}` : ''
    if (uploadSaving.value) return `保存中…${retry}`
    return `上传成片 ${uploadPct.value}%${retry}`
  }
  return `${exportPipelineUsed.value === 'webcodecs' ? '编码中' : '渲染中'} ${Math.round(exportProgress.value * 100)}%`
})
// R9：导出通道（精确帧 WebCodecs / 回退实时录制）。精确帧按帧序号写时间戳，成片可精确 seek 且不丢帧。
const exportPipelineUsed = ref('')
const pipelineLabel = computed(() => exportPipeline(exportFormat.value).label)
const exportBarPct = computed(() => {
  if (exportPhase.value !== 'upload') return exportProgress.value * 100
  if (isChunkPhase.value) return Math.max(2, Math.min(100, (uploadDone.value / uploadTotal.value) * 100))
  return Math.max(2, Math.min(100, uploadPct.value || 0))
})
const downloadUrl = ref('')
const downloadName = ref('reel.webm')
const exportFormat = ref('webm')
const fmtOptions = exportFormats()
const playing = ref(false)
const timeLabel = ref('0:00 / 0:00')
const barPercent = ref(0)
const currentMs = ref(0)
const durationMs = ref(30000)
const saveState = ref('saved') // saved | saving
const inspTab = ref('look')
const immersive = ref(false)
const dragging = ref(false)
const confetti = ref([])

let video = null
let song = null
let engine = null
let audio = null
let disposed = false
let saveTimer = 0
let rafId = 0
let durMs = 30000
let confettiTimer = 0
let autoExportPending = false
let autoExportTimer = 0
let autoExportTries = 0

// 空闲演示相位（碰撞事件由物理引擎逐个给出，不再靠时间窗 + 半径猜测）
let idleMs = 0
let lastNow = 0

const isFrost = computed(() => config.template === 'marbleFrost')
const renderLyricsEnabled = computed(() => config.renderLyrics !== false)
const currentTemplateName = computed(() => TEMPLATES[config.template]?.name || '视觉模板')
const totalChars = computed(() => lines.reduce((a, l) => a + Array.from(String(l.text || '').replace(/\s/g, '')).length, 0))

function hexA(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''))
  if (!m) return `rgba(255, 143, 192, ${a})`
  const n = parseInt(m[1], 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}
const stageGlow = computed(() => hexA(PALETTES[config.palette]?.cardColors?.[0] || '#ff8fc0', 0.62))

// 当前播放到的歌词句（用于高亮与自动跟随）
const activeLine = computed(() => {
  const t = currentMs.value
  let idx = -1
  for (let i = 0; i < lines.length; i++) {
    if ((Number(lines[i].startMs) || 0) <= t) idx = i
    else break
  }
  return idx
})

// 时间轴上的节拍刻度（霜玻风铃：来自分析后的节拍表）
const beatMarks = computed(() => {
  if (!isFrost.value) return []
  const beats = config.rhythm?.beats || []
  const fast = config.rhythm?.fast || []
  const total = durationMs.value || 30000
  return beats.map((t, i) => ({ p: Math.max(0, Math.min(100, (t / total) * 100)), fast: !!fast[i] }))
})

function dataUrlToBlob(dataUrl) {
  const [head, base64] = dataUrl.split(',')
  const mime = /data:(.*?);/.exec(head)?.[1] || 'image/jpeg'
  const bin = atob(base64)
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type: mime })
}

// ---------- 播放控制 ----------
function refreshPlayer() {
  if (!audio) return
  playing.value = !audio.paused
  const d = audio.duration || (song?.durationMs || 0) / 1000 || 0
  timeLabel.value = `${fmtTime((audio.currentTime || 0) * 1000)} / ${fmtTime(d * 1000)}`
  barPercent.value = d ? (audio.currentTime / d) * 100 : 0
}

function togglePlay() {
  resumeAudio()
  if (audio.paused) {
    engine?.takeHits()
    audio.play().catch(() => {})
  } else {
    audio.pause()
  }
}

// 重头播放：回到开头、物理模拟随渲染时间倒退自动重置，重新自动播放
function restart() {
  idleMs = 0
  currentMs.value = 0
  audio.currentTime = 0
  engine?.takeHits()
  engine?.render(0)
  audio.play().catch(() => {})
}

// 自动播放被浏览器策略拦截时，首次交互只解锁 WebAudio 上下文；
// 不在这里调 audio.play()，避免与随后的按钮 click 切换竞态导致刚播放就被暂停。
const unlock = () => { resumeAudio() }

// 碰撞发声：消费物理引擎 begin-contact 产生的真实命中事件，逐声合成瓷片叮当
function playHitSounds() {
  const hits = engine.takeHits()
  for (const h of hits) {
    playChime(h.index, { velocity: velocityFromSpeed(h.speed), pan: h.pan })
  }
}

function loop() {
  if (disposed) return
  const now = performance.now()
  const idleDelta = now - lastNow
  lastNow = now
  // 导出期间由 exporter 独占帧渲染，预览循环让位，避免两路 render 抢画布
  if (!exporting.value && engine) {
    if (audio.src && !audio.paused) {
      const t = audio.currentTime * 1000
      // 音频循环回绕 / 拖动进度：render 内检测到时间倒退会自动重置物理模拟并重放
      engine.render(t)
      playHitSounds()
      if (Math.abs(t - currentMs.value) > 120) currentMs.value = t
    } else {
      idleMs = (idleMs + idleDelta) % durMs // 空闲演示相位循环在曲目时长内
      engine.render(idleMs)
      engine.takeHits() // 空闲演示不出声，丢弃累积的命中事件
      timeLabel.value = `${fmtTime(idleMs)} / ${fmtTime(durMs)}`
      barPercent.value = (idleMs / durMs) * 100
      if (Math.abs(idleMs - currentMs.value) > 120) currentMs.value = idleMs
    }
  }
  rafId = requestAnimationFrame(loop)
}

// ---------- 时间轴拖动 ----------
function tlSeek(e) {
  const el = tlRef.value
  if (!el || !audio) return
  const r = el.getBoundingClientRect()
  const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
  const d = audio.duration || durationMs.value / 1000 || 1
  audio.currentTime = ratio * d
  currentMs.value = ratio * d * 1000
  barPercent.value = ratio * 100
}
function onTlDown(e) {
  dragging.value = true
  try { tlRef.value?.setPointerCapture?.(e.pointerId) } catch { /* 忽略 */ }
  tlSeek(e)
}
function onTlMove(e) { if (dragging.value) tlSeek(e) }
function onTlUp() { dragging.value = false }

function onSeeked() {
  idleMs = 0
  engine?.takeHits()
  if (audio) currentMs.value = audio.currentTime * 1000
  engine?.render(audio.currentTime * 1000)
}

// ---------- 沉浸预览 / 键盘快捷键 ----------
function toggleImmersive() { immersive.value = !immersive.value }

function onKeydown(e) {
  if (!ready.value) return
  const t = e.target
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (e.key === 'Escape' && immersive.value) { immersive.value = false; return }
  if (e.code === 'Space') {
    e.preventDefault()
    if (!exporting.value) togglePlay()
    return
  }
  if (e.key === 'r' || e.key === 'R') { restart(); return }
  if (e.key === 'f' || e.key === 'F') toggleImmersive()
}

// 歌词当前句自动滚入可视区（仅在播放时跟随，且只滚动歌词列表容器，不带动整页滚动，B2/R1-03）
watch(activeLine, async (idx) => {
  if (!playing.value || idx < 0) return
  await nextTick()
  const list = lyricListRef.value
  const el = list?.querySelector(`[data-idx="${idx}"]`)
  if (!list || !el) return
  const lr = list.getBoundingClientRect()
  const er = el.getBoundingClientRect()
  if (er.top < lr.top) list.scrollTo({ top: list.scrollTop + (er.top - lr.top) - 6, behavior: 'smooth' })
  else if (er.bottom > lr.bottom) list.scrollTo({ top: list.scrollTop + (er.bottom - lr.bottom) + 6, behavior: 'smooth' })
})

// ---------- 配置保存 ----------
function syncOverride() {
  config.overrideLines = lines
}

// 标题输入框自适应高度（窄屏换行显示全称，不再截断，R1-06）
function autoGrowTitle() {
  const el = titleRef.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 72)}px`
}
function onTitleInput() {
  autoGrowTitle()
  scheduleSave()
}

function scheduleSave() {
  syncOverride()
  engine?.setConfig(config)
  saveState.value = 'saving'
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveNow, 800)
}

async function saveNow() {
  try {
    await api.videos.update(video.id, { title: title.value, config })
    saveState.value = 'saved'
    toast('草稿已保存', 'success')
  } catch (err) {
    saveState.value = 'saved'
    toast(`保存失败：${friendlyError(err)}`, 'error')
  }
}

function bindConfig(patch) {
  Object.assign(config, patch)
  engine?.setConfig(config)
  scheduleSave()
  if (config.template === 'marbleFrost') ensureRhythm()
  restart() // 改参数后自动从头重播
}

// 随机换一套配色 + 粒子（不触碰排布与物理，霜玻风铃容量守卫不受影响）
function shuffleStyle() {
  const pkeys = Object.keys(PALETTES)
  const kkeys = Object.keys(PARTICLE_KINDS)
  const p = pkeys[Math.floor(Math.random() * pkeys.length)]
  const k = kkeys[Math.floor(Math.random() * kkeys.length)]
  bindConfig({ palette: p, particles: { ...config.particles, kind: k } })
  setMascotMood('happy', 1600)
  toast(`换好啦：${PALETTES[p].name}配色 · ${PARTICLE_KINDS[k].name}粒子`, 'success')
}

// ---------- 节奏分析（霜玻风铃：按字落片） ----------
// 加载歌曲后获取节拍 onset 与快慢段 → 写入 config.rhythm，预览与导出共用同一份节拍表。
// R8：优先使用随歌入库的节拍缓存（上传前本地预分析，song.rhythm + 算法版本匹配）→ 零整段音频下载、秒出「节拍已对齐 · N 拍」；
// 无缓存 / 版本不匹配 / 重新分析 → 回退「下载整段音频 → 解码 → analyzeRhythm」，成功后尽力 POST /api/songs/rhythm 回写缓存（失败静默）。
// 节拍表只与音频有关：用 sourceUrl 标记它属于哪首歌，换歌后旧表自动失效重算；
// 分析失败时解除 URL 锁，下次改参数/重进页面会重试（不再永久卡死在同一首歌）。
let rhythmTask = null
let rhythmForUrl = ''
let rhythmForce = false
const rhythmState = ref('idle') // idle | analyzing | ok | fallback | error
const rhythmSource = ref('') // cache | analyzed（仅诊断/实测用）
// R8 性能观测：记录编辑器初始化各阶段耗时（供 prod-e2e / 线上实测读取；不影响功能）
const __setupAt = typeof performance !== 'undefined' ? performance.now() : 0
if (typeof window !== 'undefined') window.__editorTiming = { setupAt: __setupAt }
function needsRhythm() {
  return config.template === 'marbleFrost'
}
function rhythmMatchesSong() {
  const r = config.rhythm
  return !!(r?.beats?.length && r.version === RHYTHM_VERSION && r.sourceUrl && r.sourceUrl === song?.audioUrl)
}
async function ensureRhythm() {
  if (!song?.audioUrl || !needsRhythm()) return
  if (!rhythmForce && rhythmMatchesSong()) { rhythmState.value = 'ok'; return }
  if (rhythmTask || (!rhythmForce && rhythmForUrl === song.audioUrl)) return
  const force = rhythmForce
  rhythmForce = false
  rhythmForUrl = song.audioUrl
  rhythmState.value = 'analyzing'
  const __rhythmStartAt = typeof performance !== 'undefined' ? performance.now() : 0
  rhythmTask = (async () => {
    try {
      const res = await resolveSongRhythm(song, {
        force,
        fetchBytes: fetchAudioBytes,
        decodeAndAnalyze: decodeAndAnalyzeRhythm,
        writeBack: (id, rhythm) => api.songs.rhythm(id, rhythm),
      })
      if (disposed) return
      if (res?.rhythm?.beats?.length) {
        if (typeof window !== 'undefined') {
          const now = performance.now()
          window.__editorTiming = { ...(window.__editorTiming || {}), rhythmSource: res.from, rhythmStartAt: __rhythmStartAt, rhythmResolvedAt: now, rhythmResolveMs: Math.round(now - __rhythmStartAt), beats: res.rhythm.beats.length }
        }
        rhythmSource.value = res.from === 'cache' ? 'cache' : 'analyzed'
        if (res.from === 'cache') console.info(`[rhythm] 命中入库节拍缓存（version=${res.rhythm.version}，${res.rhythm.beats.length} 拍），零音频下载`)
        else console.info(`[rhythm] 音频节拍分析完成（${res.rhythm.beats.length} 拍，回写缓存=${res.wroteBack ? '成功' : '未回写'}）`)
        config.rhythm = { ...res.rhythm, sourceUrl: song.audioUrl }
        rhythmState.value = 'ok'
        engine?.setConfig(config)
        scheduleSave()
        restart()
      } else {
        // 未检测到节拍：丢弃别首歌遗留的节拍表，按歌词均分兜底，并在界面明示
        if (config.rhythm && config.rhythm.sourceUrl !== song.audioUrl) {
          delete config.rhythm
          engine?.setConfig(config)
          scheduleSave()
        }
        rhythmState.value = 'fallback'
      }
    } catch (err) {
      console.warn('[rhythm] 节奏分析失败，按歌词均分：', err)
      rhythmForUrl = '' // 允许之后重试
      rhythmState.value = 'error'
    } finally {
      rhythmTask = null
    }
  })()
  return rhythmTask
}

function reanalyzeRhythm() {
  if (!song?.audioUrl) { toast('当前作品还没有关联音频', 'error'); return }
  if (rhythmTask) { toast('节拍正在分析中，请稍候…'); return }
  rhythmForUrl = ''
  rhythmForce = true
  if (config.rhythm) {
    delete config.rhythm
    engine?.setConfig(config)
    scheduleSave()
  }
  rhythmState.value = 'idle'
  ensureRhythm()
  toast('正在重新分析音频节拍…')
}

const rhythmChip = computed(() => {
  if (rhythmState.value === 'analyzing') return { cls: 'warn', text: '分析节拍中…', spin: true }
  if (rhythmState.value === 'ok') return { cls: 'ok', text: `节拍已对齐 · ${config.rhythm?.beats?.length || 0} 拍` }
  if (rhythmState.value === 'fallback') return { cls: 'warn', text: '未检测到节拍 · 按歌词均分' }
  if (rhythmState.value === 'error') return { cls: 'bad', text: '节拍分析失败' }
  return { cls: '', text: '节拍待分析' }
})

// ---------- 按字落片容量守卫（P0：排不下就拦截，绝不静默丢字） ----------
// 与引擎共用 buildRunNodes：统计「应排字数」与「实际放下的拨片数」，少一个就阻止预览与导出并提示。
const frostGuard = reactive({ checked: false, expected: 0, placed: 0 })
const frostBlocked = computed(() => isFrost.value && renderLyricsEnabled.value && frostGuard.checked && frostGuard.expected > 0 && frostGuard.placed < frostGuard.expected)

// P1-3 输入校验：超出承诺范围（曲长 / 字数 / 单句长度 / 繁密快慢段）先拦住，不进入排布与导出
const frostInput = computed(() => (isFrost.value && renderLyricsEnabled.value
  ? validateMarbleInput({
      durationMs: durMs || song?.durationMs || 30000,
      lines: lines.map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') })),
      rhythm: config.rhythm || null,
    })
  : { ok: true, errors: [], warnings: [], stats: { totalChars: 0, maxLineChars: 0, lines: [] } }))
const frostInputBlocked = computed(() => isFrost.value && renderLyricsEnabled.value && !frostInput.value.ok)
const frostInputSummary = computed(() => formatInputErrors(frostInput.value.errors))

const layoutChip = computed(() => {
  if (!isFrost.value) {
    if (config.renderLyrics === false) return { cls: 'ok', text: `${currentTemplateName.value} · 纯音乐（不渲染歌词）` }
    return { cls: 'ok', text: `${currentTemplateName.value} · 已就绪` }
  }
  if (!renderLyricsEnabled.value) return { cls: 'ok', text: '纯音乐 · 不渲染歌词' }
  if (!lines.length) return { cls: 'ok', text: '纯音乐 · 暂无歌词' }
  if (frostInputBlocked.value) return { cls: 'bad', text: '超出支持范围 · 未排布' }
  if (frostBlocked.value) return { cls: 'bad', text: `只能排下 ${frostGuard.placed} / ${frostGuard.expected} 字` }
  if (frostGuard.checked) return { cls: 'ok', text: `拨片 ${frostGuard.placed} / ${frostGuard.expected} 片已就位` }
  return { cls: '', text: '正在校验排布…' }
})

let guardTimer = 0
const guardCache = { key: '' }
function checkFrostLayout() {
  if (config.template !== 'marbleFrost' || config.renderLyrics === false) {
    // 纯音乐模式 / 非霜玻模板不渲染歌词（也不建拨片），不参与排布守卫，直接允许导出
    frostGuard.checked = true
    frostGuard.expected = 0
    frostGuard.placed = 0
    guardCache.key = ''
    return
  }
  if (frostInputBlocked.value) {
    // 输入本身超出支持范围：不进入排布，由上方输入校验横幅说明原因
    frostGuard.checked = false
    frostGuard.expected = 0
    frostGuard.placed = 0
    return
  }
  const key = frostGuardKey.value
  // 同一组输入只算一次（布局纯函数 + 与引擎共用 buildRunNodes 内部缓存，滑杆连续拖动时不重复构建）
  if (guardCache.key === key && frostGuard.checked) return
  const ln = lines.map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') }))
  const expected = ln.reduce((a, l) => a + Array.from(l.text.replace(/\s/g, '')).length, 0)
  const ballRadius = ((config.ball?.size || 200) / 2) * 0.62
  const gravity = Number(config.physics?.gravity) || 680
  const nodes = buildRunNodes(ln, durMs || song?.durationMs || 30000, config.rhythm || null, { ballRadius, gravity })
  guardCache.key = key
  frostGuard.expected = expected
  frostGuard.placed = nodes.length
  frostGuard.checked = true
}
const frostGuardKey = computed(() => (config.template === 'marbleFrost' && config.renderLyrics !== false
  ? JSON.stringify([
      config.ball?.size, config.physics?.gravity, durMs || song?.durationMs || 30000,
      config.rhythm?.beats?.length || 0, config.rhythm?.beatPeriod || 0, config.rhythm?.sourceUrl || '',
      (config.rhythm?.beats || []).reduce((h, b) => (h * 31 + Math.round(b)) | 0, 0),
      (config.rhythm?.fast || []).reduce((h, f) => (h * 31 + (f ? 1 : 0)) | 0, 0),
      lines.map((l) => [l.startMs, l.text]),
    ])
  : ''))
watch(frostGuardKey, () => {
  if (!ready.value) return
  clearTimeout(guardTimer)
  guardTimer = setTimeout(checkFrostLayout, 180)
})
watch(frostBlocked, (blocked) => {
  if (blocked) {
    audio?.pause()
    refreshPlayer()
  }
})
// 输入超出范围时引擎不建节点、不跑物理（背景与粒子照常展示），恢复合法后自动重建
watch(frostInputBlocked, (blocked) => {
  engine?.setMarbleBlocked(blocked)
  if (blocked) {
    audio?.pause()
    refreshPlayer()
  }
})
// 吉祥物情绪：排不下时晕乎乎
watch([frostBlocked, frostInputBlocked], ([b1, b2]) => {
  if (b1 || b2) {
    setMascotMood('dizzy', 0)
    mascotSay('哎哟，排不下啦～删几个字，或者恢复推荐值试试！', 3200)
  } else {
    setMascotMood(playing.value ? 'excited' : 'idle', 0)
  }
})
watch(playing, (p) => {
  if (p) setMascotMood('excited', 0)
  else if (!exporting.value && !frostBlocked.value && !frostInputBlocked.value) setMascotMood('idle', 0)
})

// ---------- 无歌词自动氛围歌词（傻瓜式一键生成 / 纯音乐兜底）----------
// 没有粘贴歌词时，marbleFrost 的按字落片会得到 0 个拨片、弹珠静止在初始位置（看起来像卡在空中）。
// 这里在节拍就绪后按真实节拍 + 真实排布自动生成一版能完整排下的短句，写入 overrideLines 并保存；
// 用户随时可以在左侧把它改成自己的歌词（改字后自动标记不再是自动生成）。
function maybeAutoFillLyrics() {
  if (disposed || !isFrost.value || lines.length || rhythmState.value === 'analyzing') return false
  // v3.17：默认不生成歌词，只有用户明确开启「自动生成歌词」才兜底生成（旧 v3.16 作品 autoLyrics=true 视为已开启）
  if (!config.genLyrics) return false
  // 老歌 / 无缓存歌曲：等节拍分析结束（ok / fallback / error）再生成，避免先按均分生成后又被真实节拍打乱
  const rhythmPending = needsRhythm() && !!song?.audioUrl && !rhythmMatchesSong() && !cachedRhythmForSong(song)
    && !(rhythmState.value === 'ok' || rhythmState.value === 'fallback' || rhythmState.value === 'error')
  if (rhythmPending) return false
  const sourceLines = (config.overrideLines?.length ? config.overrideLines : song?.lyrics?.lines ?? [])
  if (sourceLines.length) return false
  const res = buildAutoLyrics({
    durationMs: durMs || song?.durationMs || 30000,
    rhythm: config.rhythm || null,
    ballRadius: ((config.ball?.size || 200) / 2) * 0.62,
    gravity: Number(config.physics?.gravity) || 680,
  })
  if (!res?.lines?.length) return false
  lines.splice(0, lines.length, ...res.lines.map((l) => ({ startMs: l.startMs, text: l.text })))
  config.autoLyrics = true
  config.renderLyrics = true
  syncOverride()
  engine?.setConfig(config)
  scheduleSave()
  checkFrostLayout()
  if (engine) restart()
  if (res.ok) toast(`未提供歌词：已自动填入 ${lines.length} 句氛围短句（${res.chars} 字），可随时改成你的歌词`, 'success')
  return true
}
watch(rhythmState, (s) => {
  if (!isFrost.value || lines.length) return
  if (s === 'ok' || s === 'fallback' || s === 'error') maybeAutoFillLyrics()
})

// v3.17 歌词设置（用户可随时开关）：渲染歌词 = 是否在预览/成片中显示歌词（霜玻模板即是否启用按字落片）；
// 自动生成歌词 = 没歌词时是否按节拍生成氛围短句（开启时自动打开渲染歌词并立即生成）。
function bindRenderLyrics(v) {
  config.renderLyrics = !!v
  if (config.renderLyrics && config.genLyrics && !lines.length) maybeAutoFillLyrics()
  engine?.setConfig(config)
  checkFrostLayout()
  scheduleSave()
  restart()
}
function bindGenLyrics(v) {
  const on = !!v
  const wasAuto = !!config.autoLyrics
  config.genLyrics = on
  if (on) {
    config.renderLyrics = true
    if (!lines.length) {
      if (maybeAutoFillLyrics()) return
    }
  } else if (wasAuto) {
    // 关闭自动生成且当前歌词仍是未经编辑的自动句：清空，恢复纯音乐画面
    lines.splice(0, lines.length)
    config.autoLyrics = false
    syncOverride()
  }
  engine?.setConfig(config)
  checkFrostLayout()
  scheduleSave()
  restart()
}

// 一键生成（Composer「一键生成 MV 视频」带 ?autoExport=1 进入）：等自动歌词 / 排布守卫就绪后直接开始导出，
// 成功后编辑器右上角出现「下载成片」并已存入作品库；若输入确实超出支持范围则给出明确中文提示并停止。
function scheduleAutoExport() {
  if (autoExportPending) return
  autoExportPending = true
  autoExportTries = 0
  const tick = () => {
    if (disposed || !autoExportPending) return
    if (rhythmState.value === 'analyzing' && !lines.length && autoExportTries < 200) {
      autoExportTries++
      autoExportTimer = setTimeout(tick, 150)
      return
    }
    if (isFrost.value && config.genLyrics && !lines.length && rhythmState.value !== 'analyzing' && maybeAutoFillLyrics()) {
      autoExportTries = 0
      autoExportTimer = setTimeout(tick, 250)
      return
    }
    if (config.template === 'marbleFrost' && renderLyricsEnabled.value && !frostGuard.checked && autoExportTries < 80) {
      autoExportTries++
      autoExportTimer = setTimeout(tick, 150)
      return
    }
    autoExportPending = false
    if (renderLyricsEnabled.value && frostInputBlocked.value) {
      oneClickFlow.value = false
      toast(`未能自动生成：${frostInputSummary.value}`, 'error')
      return
    }
    if (renderLyricsEnabled.value && frostBlocked.value) {
      oneClickFlow.value = false
      toast(`未能自动生成：只能排下 ${frostGuard.placed} / ${frostGuard.expected} 字，请删减歌词或恢复推荐值`, 'error')
      return
    }
    if (exporting.value) { oneClickFlow.value = false; return }
    toast('已载入作品，正在自动生成 MV 成片…')
    onExport()
  }
  autoExportTimer = setTimeout(tick, 500)
}

function resetFrostDefaults() {
  config.ball = { ...config.ball, size: 160 }
  config.physics = { ...config.physics, gravity: 680 }
  engine?.setConfig(config)
  scheduleSave()
  restart()
}

const bindBg = (patch) => bindConfig({ background: { ...config.background, ...patch } })
const bindParticles = (patch) => bindConfig({ particles: { ...config.particles, ...patch } })
const bindCard = (patch) => bindConfig({ card: { ...config.card, ...patch } })
const bindText = (patch) => bindConfig({ text: { ...config.text, ...patch } })
const bindBall = (patch) => bindConfig({ ball: { ...config.ball, ...patch } })
const bindPhysics = (patch) => bindConfig({ physics: { ...config.physics, ...patch } })

// ---------- 歌词编辑 ----------
function onLineInput(i, e) {
  lines[i].text = e.target.value
  config.autoLyrics = false
  scheduleSave()
}

function removeLine(i) {
  lines.splice(i, 1)
  config.autoLyrics = false
  syncOverride()
  scheduleSave()
}

function addLine() {
  const last = lines[lines.length - 1]
  lines.push({ startMs: (last?.startMs ?? 0) + 4000, text: '新的一句' })
  config.autoLyrics = false
  syncOverride()
  scheduleSave()
}

// 把这一句的起点对齐到当前播放时间（点一下即可卡点）
function setLineStart(i) {
  const ms = Math.max(0, Math.min(durMs, Math.round(currentMs.value)))
  lines[i].startMs = ms
  syncOverride()
  scheduleSave()
  toast(`第 ${i + 1} 句起点已设为 ${fmtTime(ms)}`, 'success')
}

// ---------- 背景图上传 ----------
async function onBgUpload(e) {
  const f = e.target.files?.[0]
  if (!f) return
  try {
    const fd = new FormData()
    fd.append('file', f)
    const { asset } = await api.assets.upload(fd)
    bgFileName.value = f.name
    bindBg({ kind: 'image', imageUrl: asset.url })
    toast('背景图已应用', 'success')
  } catch (err) {
    toast(`背景图上传失败：${friendlyError(err)}`, 'error')
  }
}

// ---------- 导出 ----------
function burstConfetti() {
  const arr = []
  for (let i = 0; i < 30; i++) {
    arr.push({
      id: i,
      left: Math.random() * 100,
      delay: Math.random() * 0.4,
      dur: 1.5 + Math.random() * 1.2,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      size: 6 + Math.random() * 7,
      rot: Math.random() * 360,
    })
  }
  confetti.value = arr
  clearTimeout(confettiTimer)
  confettiTimer = setTimeout(() => { confetti.value = [] }, 3200)
}

async function onExport() {
  if (!song?.audioUrl) {
    toast('当前作品还没有关联音频', 'error')
    return
  }
  if (frostInputBlocked.value) {
    toast(`当前输入超出「霜玻风铃」支持范围，已拦截导出：${frostInputSummary.value}`, 'error')
    return
  }
  if (frostBlocked.value) {
    toast(`当前只能排下 ${frostGuard.placed} / ${frostGuard.expected} 个字，已拦截导出：请删减歌词或恢复推荐球径/重力`, 'error')
    return
  }
  exporting.value = true
  exportProgress.value = 0
  exportPhase.value = 'render'
  exportPipelineUsed.value = exportPipeline(exportFormat.value).engine
  uploadDone.value = 0
  uploadTotal.value = 0
  uploadPct.value = 0
  uploadPhase.value = ''
  uploadRetry.value = null
  uploadFallback.value = false
  uploadSaving.value = false
  audio.pause()
  try {
    // 预跑整条时间轴的物理模拟，拿到全部命中事件，离线混入成片音轨
    const hits = engine.simulateAll(song.durationMs || durMs)
    const blob = await exportVideo({
      engine,
      audioUrl: song.audioUrl,
      audioParts: song.audioParts || null,
      durationMs: song.durationMs,
      onProgress: (p) => { exportProgress.value = p },
      hits,
      format: exportFormat.value,
      onPipeline: (info) => { if (info?.pipeline) exportPipelineUsed.value = info.pipeline },
    })
    const outExt = /mp4/.test(blob.type || '') ? 'mp4' : 'webm'
    downloadName.value = `reel.${outExt}`
    const cover = dataUrlToBlob(engine.snapshot())
    // R5/R7：渲染完成后切到上传阶段 —— ≤49MiB 成片走 XHR PUT 直传存储（按钮 / 进度条显示「上传成片 x%」，登记阶段显示「保存中…」）；
    // 直传不可用自动回退旧路径（>49MiB 走 3MB 分片并发，显示「上传成片 i/n」）
    exportPhase.value = 'upload'
    uploadPhase.value = blob.size > DIRECT_UPLOAD_LIMIT ? 'chunks' : ''
    uploadTotal.value = blob.size > DIRECT_UPLOAD_LIMIT ? Math.ceil(blob.size / UPLOAD_CHUNK_SIZE) : 1
    await api.videos.uploadResultFile(video.id, { blob, ext: outExt, cover }, (done, total, info) => {
      uploadDone.value = done
      uploadTotal.value = Math.max(1, Number(total) || 1)
      if (info?.phase) uploadPhase.value = info.phase
      if (info?.fallback) uploadFallback.value = true
      if (info?.retry) uploadRetry.value = { attempt: Number(info.retry.attempt) || 1, max: Number(info.retry.max) || 2 }
      else if (info?.phase === 'direct' || info?.phase === 'single') uploadRetry.value = null
      if (info?.phase === 'direct') uploadSaving.value = !!info.saving
      else if (info?.phase === 'chunks' || info?.phase === 'single') uploadSaving.value = false
      if (typeof info?.pct === 'number' && Number.isFinite(info.pct)) uploadPct.value = Math.max(uploadPct.value, Math.max(0, Math.min(100, info.pct)))
      else if (total > 0) uploadPct.value = Math.max(0, Math.min(100, Math.round((done / total) * 100)))
    })
    if (downloadUrl.value) URL.revokeObjectURL(downloadUrl.value)
    downloadUrl.value = URL.createObjectURL(blob)
    toast('成片已导出并保存', 'success')
    burstConfetti()
    setMascotMood('happy', 3600)
    mascotSay(`成片出炉啦！${outExt.toUpperCase()} 已就绪，点右上角下载吧～`, 3600)
  } catch (err) {
    toast(`导出失败：${friendlyError(err)}`, 'error')
  } finally {
    exporting.value = false
    exportPhase.value = ''
    if (oneClickFlow.value) {
      // 一键生成完成/失败后撤掉 loading 遮罩，露出编辑器（成功时右上角已有「下载成片」）
      await nextPaint()
      oneClickFlow.value = false
    }
  }
}

// ---------- 初始化 / 清理 ----------
function nextPaint() {
  if (typeof requestAnimationFrame !== 'function') return new Promise((r) => setTimeout(r, 0))
  return new Promise((resolve) => {
    let done = false
    const fin = () => { if (!done) { done = true; resolve() } }
    requestAnimationFrame(() => setTimeout(fin, 0))
    setTimeout(fin, 160)
  })
}

async function init() {
  durMs = song?.durationMs || 30000
  durationMs.value = durMs
  timeLabel.value = `0:00 / ${fmtTime(durMs)}`

  audio = new Audio()
  audio.preload = 'auto'
  audio.loop = true // 循环播放，播完自动回到开头继续碰撞
  if (song?.audioUrl) {
    // 分片上传的大歌曲（audioParts）先拼 Blob URL 再作为音源；单文件直链原样使用
    playableUrl(song.audioUrl, song.audioParts)
      .then((src) => { if (!disposed) { audio.src = src; audio.load() } })
      .catch(() => { if (!disposed) audio.src = song.audioUrl })
  }
  audio.addEventListener('play', refreshPlayer)
  audio.addEventListener('pause', refreshPlayer)
  audio.addEventListener('timeupdate', refreshPlayer)
  audio.addEventListener('loadedmetadata', refreshPlayer)
  audio.addEventListener('seeked', onSeeked)

  await nextTick()
  // R8：入库节拍缓存命中（或 config 已带当前版本节拍）→ 先把节拍就绪并让出一帧，让「节拍已对齐 · N 拍」立即绘制出来，
  // 再进行耗时的排布/物理初始化（节拍来自 song.rhythm，零整段音频下载）；无缓存的老歌 / AI 歌仍在引擎就绪后异步分析（旧链路不变）。
  if (needsRhythm()) {
    const hasCache = !!cachedRhythmForSong(song)
    if (rhythmMatchesSong() || hasCache) {
      await ensureRhythm()
      if (hasCache && typeof requestAnimationFrame === 'function') {
        // 让出首帧让「节拍已对齐 · N 拍」先绘制；后台标签页 rAF 暂停时最多等 120ms 兜底
        await Promise.race([
          new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))),
          new Promise((r) => setTimeout(r, 120)),
        ])
      }
      if (disposed) return
      if (typeof window !== 'undefined') window.__editorTiming = { ...(window.__editorTiming || {}), beforeEngineAt: performance.now() }
    }
  }
  // 无歌词歌曲（纯音乐 / 未粘贴歌词）：在引擎创建前先自动生成一版可完整排下的氛围歌词
  maybeAutoFillLyrics()
  // v3.19：先把「正在搭建舞台」的 loading 画面绘制出来，再执行引擎初始化 / 首帧渲染，避免白屏直面卡顿
  bootStep.value = 2
  bootPhaseText.value = '正在搭建霜玻风铃舞台与首帧画面…'
  await nextTick()
  await nextPaint()
  if (disposed) return
  const __engineStart = typeof performance !== 'undefined' ? performance.now() : 0
  engine = new ReelEngine(canvasRef.value, { song, config })
  engine.setMarbleBlocked(frostInputBlocked.value)
  engine.render(0)
  if (typeof window !== 'undefined') window.__editorTiming = { ...(window.__editorTiming || {}), engineMs: Math.round(performance.now() - __engineStart), engineDoneAt: performance.now() }
  checkFrostLayout()
  ensureRhythm()
  if (typeof window !== 'undefined') window.__editorTiming = { ...(window.__editorTiming || {}), initDoneAt: performance.now() }

  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', autoGrowTitle)

  lastNow = performance.now()
  loop()
  restart() // 首次进入画布即自动从头播放
  // 等首帧真正上屏后再撤掉 loading，避免用户看到未绘制的空画布
  await nextTick()
  await nextPaint()
  if (disposed) return
  window.__editorTiming = { ...(window.__editorTiming || {}), stageReadyAt: performance.now() }
  window.__editorProbe = () => ({
    stageReady: stageReady.value,
    bootMask: bootMask.value,
    renderLyrics: config.renderLyrics !== false,
    lines: lines.length,
    paddles: engine?.lastMarble?.paddles?.length || 0,
    ball: engine?.lastMarble ? { x: Math.round(engine.lastMarble.bx), y: Math.round(engine.lastMarble.by) } : null,
  })
  stageReady.value = true
  // 一键生成：去掉地址里的 autoExport 标记（刷新不重复触发），并等待排布就绪后自动开始导出
  if (oneClickFlow.value) {
    try { window.history.replaceState(null, '', `#/editor-legacy/${props.id}`) } catch { /* 忽略 */ }
    scheduleAutoExport()
  }
}

onMounted(async () => {
  if (!props.id) {
    errorText.value = '缺少作品 ID，请从音乐台或作品库进入。'
    return
  }
  bootStep.value = 0
  bootPhaseText.value = '正在读取作品与音频信息…'
  try {
    const res = await api.videos.get(props.id)
    video = res.video
    if (video.songId) {
      try { song = (await api.songs.get(video.songId)).song } catch { /* 歌曲缺失 */ }
    }
    if (typeof window !== 'undefined') window.__editorTiming = { ...(window.__editorTiming || {}), fetchedAt: performance.now() }
  } catch (err) {
    // 跨访客 / 已删除 / 无主历史作品统一按 404 处理（R1-01）：给出可操作的友好提示
    if (err.code === 'NOT_FOUND' || /NOT_FOUND|404/.test(String(err.message || ''))) {
      errorText.value = '作品不存在，或已被删除（每个浏览器访客只能打开自己的作品）。'
    } else {
      errorText.value = `加载作品失败：${friendlyError(err)}`
    }
    return
  }

  const loaded = JSON.parse(JSON.stringify(video.config || {}))
  Object.assign(config, loaded)
  for (const [key, def] of Object.entries(DEFAULT_NESTED)) {
    config[key] = { ...def, ...(config[key] || {}) }
  }
  // v3.18：单字念白（TTS 念歌词）已移除；清理旧作品残留的 config.voice，成片只用原曲 + 瓷片叮当声
  delete config.voice
  // v3.20：旧版 marble / marbleGlass 已并入 marbleFrost，加载旧作品时自动迁移并回写保存
  const migratedTpl = normalizeTemplate(config.template)
  config.template = migratedTpl
  if (loaded.template && migratedTpl !== loaded.template) {
    setTimeout(() => { if (!disposed) scheduleSave() }, 1200)
  }
  const srcLines = (config.overrideLines?.length ? config.overrideLines : song?.lyrics?.lines ?? [])
  // v3.17 歌词设置向后兼容：
  // · 旧作品未写 renderLyrics：有歌词就渲染、无歌词即纯音乐（保持旧行为）；新上传默认两项都关由 Composer 写入 config。
  // · 旧 v3.16 自动生成的作品只有 autoLyrics=true → 视为用户开启过「自动生成歌词」。
  if (config.renderLyrics == null) config.renderLyrics = srcLines.length > 0
  if (config.genLyrics == null) config.genLyrics = !!config.autoLyrics
  if (config.autoLyrics == null) config.autoLyrics = false
  lines.splice(0, lines.length, ...srcLines.map((l) => ({ ...l })))
  title.value = video.title
  bootStep.value = 1
  bootPhaseText.value = '正在对齐音乐节拍…'
  ready.value = true
  await nextTick()
  autoGrowTitle()
  // 让 loading 动画先画出至少一帧，再进行后续节拍/引擎初始化（主线程重活不会让页面看起来像卡死）
  await nextPaint()
  if (disposed) return

  await init()
})

onBeforeUnmount(() => {
  disposed = true
  if (typeof window !== 'undefined') delete window.__editorProbe
  // R8-04：离开编辑器释放同会话原始音频交接缓存（切换 / 导出完成后的单条 Blob 引用）
  if (song?.audioUrl) releaseSessionAudio(song.audioUrl)
  cancelAnimationFrame(rafId)
  clearTimeout(saveTimer)
  clearTimeout(guardTimer)
  clearTimeout(confettiTimer)
  clearTimeout(autoExportTimer)
  autoExportPending = false
  window.removeEventListener('pointerdown', unlock)
  window.removeEventListener('keydown', unlock)
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', autoGrowTitle)
  if (audio) {
    audio.removeEventListener('play', refreshPlayer)
    audio.removeEventListener('pause', refreshPlayer)
    audio.removeEventListener('timeupdate', refreshPlayer)
    audio.removeEventListener('loadedmetadata', refreshPlayer)
    audio.removeEventListener('seeked', onSeeked)
    audio.pause()
    audio.src = ''
    audio = null
  }
  if (downloadUrl.value) URL.revokeObjectURL(downloadUrl.value)
})
</script>

<template>
  <div class="page-root">
  <!-- v3.28：默认方案已换成 3D 纸墙，这里只保留旧版编排台做兼容与回归 -->
  <div class="legacy-bar">
    <span><b>旧版编排台（已停用）</b>：新作品请用 3D 纸墙编排台。预览下方可开启「双球合奏」，两颗球沿弧线轮流接拍，随挡板倾角改变方向。</span>
    <RouterLink v-if="id" class="btn ghost sm" :to="`/drop/${id}`">打开 3D 纸墙编排台</RouterLink>
  </div>
  <div v-if="errorText" class="panel error editor-error">
    <span class="ee-ico"><Icon name="layers" :size="22" /></span>
    <div class="ee-main">
      <strong>无法打开这个作品</strong>
      <p>{{ errorText }}</p>
    </div>
    <div class="ee-actions">
      <RouterLink to="/gallery" class="btn primary">返回作品库</RouterLink>
      <RouterLink to="/" class="btn">回到首页</RouterLink>
    </div>
  </div>

  <template v-else-if="ready">
    <!-- 顶部工作条 -->
    <div class="studio-bar">
      <RouterLink to="/gallery" class="icon-btn" title="返回作品库" aria-label="返回作品库">
        <Icon name="arrowLeft" :size="17" />
      </RouterLink>
      <textarea
        ref="titleRef"
        v-model="title"
        class="title-input"
        rows="1"
        aria-label="作品标题"
        :title="title"
        @input="onTitleInput"
        @keydown.enter.prevent="$event.target.blur()"
      ></textarea>
      <button
        class="save-state"
        :class="{ saving: saveState === 'saving' }"
        type="button"
        title="点击立即保存"
        @click="saveNow"
      >
        <i class="sdot"></i>{{ saveState === 'saving' ? '保存中…' : '已保存' }}
      </button>

      <div class="studio-actions">
        <RouterLink
          class="btn drop-link"
          :to="`/drop/${id}`"
          title="换成小球坠落（3D 纸墙）风格：玻璃球沿墙弹跳下落、歌词手写在墙上"
        ><Icon name="film" :size="16" />3D 纸墙版</RouterLink>
        <select v-model="exportFormat" :title="`导出格式 · 当前通道：${pipelineLabel}`" class="fmt-select">
          <option
            v-for="f in fmtOptions"
            :key="f.key"
            :value="f.key"
            :disabled="!f.supported"
          >{{ f.key.toUpperCase() }}{{ f.supported ? '' : '（当前浏览器不支持）' }}</option>
        </select>
        <button
          class="btn primary export-btn"
          :disabled="exporting || frostBlocked || frostInputBlocked"
          @click="onExport"
        >
          <Icon :name="exporting ? 'loader' : 'film'" :size="16" :class="{ spin: exporting }" />
          {{ exportBtnText }}
        </button>
        <a
          class="btn download-btn"
          :href="downloadUrl || undefined"
          :download="downloadName"
          v-show="downloadUrl"
        ><Icon name="download" :size="16" />下载成片</a>
      </div>
      <div v-if="exporting" class="export-strip"><i :style="{ width: `${exportBarPct}%` }"></i></div>
    </div>

    <!-- 输入超出支持范围 -->
    <div v-if="frostInputBlocked" class="alert-banner">
      <span class="ab-ico"><Icon name="alert" :size="17" /></span>
      <div class="ab-body">
        <b>当前歌曲 / 歌词超出「弹珠落片 · 霜玻风铃」支持范围，未进入排布，已拦截预览与导出：</b>
        <ul>
          <li v-for="(e, i) in frostInput.errors" :key="i">{{ e.message }}</li>
        </ul>
        <div class="hint" style="margin-top:6px">
          支持范围：曲长 30–180s、歌词 ≤150 字、单句 ≤20 字；节奏上慢段相邻字间隔 ≥0.5s（长句 ≥10 字需 ≥0.7s）、快段长句（≥10 字）≥0.8s。
          可删减 / 拆句、改用歌词时间更宽松的 LRC 后重试，或改用其它模板。
        </div>
      </div>
    </div>

    <!-- 排不下 -->
    <div v-else-if="frostBlocked" class="alert-banner">
      <span class="ab-ico"><Icon name="alert" :size="17" /></span>
      <div class="ab-body">
        <b>当前歌词与参数下只能排下 {{ frostGuard.placed }} / {{ frostGuard.expected }} 个字</b>，已拦截预览与导出（不会静默丢字）。请删减歌词、恢复推荐球径/重力，或换用其它模板。
      </div>
      <div class="ab-actions">
        <button class="btn ghost sm" @click="resetFrostDefaults">恢复推荐值（球 160 / 重力 680）</button>
      </div>
    </div>

    <div class="editor-layout">
      <!-- 左：歌词编排 -->
      <div class="panel lyrics-panel">
        <div class="panel-head">
          <h3><Icon name="edit" :size="15" />歌词编排</h3>
          <span class="count-pill">{{ lines.length }} 句 · {{ totalChars }} 字</span>
        </div>
        <div class="lyric-options" data-testid="editor-lyric-options">
          <ToggleSwitch :model-value="renderLyricsEnabled" label="渲染歌词" @update:model-value="bindRenderLyrics($event)" />
          <ToggleSwitch :model-value="config.genLyrics === true" label="自动生成歌词（无歌词时）" @update:model-value="bindGenLyrics($event)" />
        </div>
        <p v-if="!renderLyricsEnabled" class="hint lyric-pure-note" style="margin:2px 12px 6px">
          已关闭歌词渲染：当前为纯音乐氛围画面（不显示歌词，保留玻璃球与钢琴拨片弹跳），成片导出同样不渲染歌词。打开「渲染歌词」即可恢复。
        </p>
        <p v-else-if="!lines.length" class="hint lyric-pure-note" style="margin:2px 12px 6px">
          暂无歌词：当前为纯音乐氛围画面（保留玻璃球与钢琴拨片弹跳）。可打开「自动生成歌词」按节拍生成氛围短句，或在下方直接填写歌词。
        </p>
        <div ref="lyricListRef" class="lyric-list">
          <div
            v-for="(line, i) in lines"
            :key="i"
            class="lyric-item"
            :class="{ active: activeLine === i }"
            :data-idx="i"
          >
            <span class="lyric-idx">
              <span v-if="activeLine === i && playing" class="eq" aria-hidden="true"><i></i><i></i><i></i></span>
              <template v-else>{{ i + 1 }}</template>
            </span>
            <input
              type="text"
              :value="line.text"
              :aria-label="`第 ${i + 1} 句歌词`"
              @input="onLineInput(i, $event)"
            />
            <button
              class="time-chip"
              type="button"
              :title="`点击设为当前播放时间（${fmtTime(currentMs)}）`"
              @click="setLineStart(i)"
            ><Icon name="clock" :size="11" />{{ fmtTime(line.startMs) }}</button>
            <button class="del-btn" type="button" title="删除这一句" aria-label="删除这一句" @click="removeLine(i)">
              <Icon name="x" :size="13" />
            </button>
          </div>
        </div>
        <p v-if="!lines.length" class="hint" style="margin:6px 0 0">无歌词：{{ renderLyricsEnabled ? '成片将只显示纯音乐氛围画面。' : '已关闭歌词渲染，成片为纯音乐氛围画面。' }}</p>
        <p v-else-if="config.autoLyrics" class="hint auto-lyrics-note" style="margin:6px 0 0;color:#9be7c4">未提供歌词：已按节拍自动填入氛围短句，可直接修改或替换成你的歌词。</p>
        <button class="btn ghost sm add-line-btn" @click="addLine"><Icon name="plus" :size="14" />添加一句</button>
        <div class="lyrics-foot">
          <span>点时间可卡到当前进度</span>
          <span :class="{ over: isFrost && totalChars > MARBLE_LIMITS.maxChars }">
            {{ isFrost ? `${totalChars} / ${MARBLE_LIMITS.maxChars} 字` : `${totalChars} 字` }}
          </span>
        </div>
      </div>

      <!-- 中：舞台 -->
      <div class="stage-col" :class="{ immersive }">
        <div class="stage-frame" :style="{ '--stage-glow': stageGlow }">
          <div class="stage">
            <canvas ref="canvasRef"></canvas>
            <div class="stage-top">
              <span class="stage-chip"><i class="live-dot"></i>{{ currentTemplateName }} · 9:16</span>
              <button
                class="stage-expand"
                :title="immersive ? '退出沉浸预览 (Esc)' : '沉浸预览 (F)'"
                :aria-label="immersive ? '退出沉浸预览' : '沉浸预览'"
                @click="toggleImmersive"
              ><Icon :name="immersive ? 'minimize' : 'expand'" :size="15" /></button>
            </div>
            <div v-if="frostInputBlocked" class="stage-block">
              <span class="sb-ico"><Icon name="alert" :size="21" /></span>
              输入超出支持范围
              <span>未进入排布：请查看上方提示</span>
            </div>
            <div v-else-if="frostBlocked" class="stage-block">
              <span class="sb-ico"><Icon name="alert" :size="21" /></span>
              排不下：{{ frostGuard.placed }} / {{ frostGuard.expected }} 字
              <span>请删减歌词，或恢复推荐球径 / 重力</span>
            </div>
          </div>
        </div>

        <div class="transport">
          <button class="icon-btn" title="从头重播 (R)" aria-label="从头重播" @click="restart">
            <Icon name="restart" :size="17" />
          </button>
          <button
            class="play-btn"
            :class="{ playing }"
            :title="playing ? '暂停 (空格)' : '播放 (空格)'"
            :aria-label="playing ? '暂停' : '播放'"
            @click="togglePlay"
          ><Icon :name="playing ? 'pause' : 'play'" :size="22" /></button>
          <button
            class="icon-btn"
            :title="immersive ? '退出沉浸预览 (Esc)' : '沉浸预览 (F)'"
            aria-label="沉浸预览"
            @click="toggleImmersive"
          ><Icon :name="immersive ? 'minimize' : 'expand'" :size="16" /></button>
          <span class="transport-time">{{ timeLabel }}</span>
        </div>

        <div class="timeline">
          <div
            ref="tlRef"
            class="timeline-track"
            role="slider"
            aria-label="播放进度"
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-valuenow="Math.round(barPercent)"
            @pointerdown="onTlDown"
            @pointermove="onTlMove"
            @pointerup="onTlUp"
            @pointercancel="onTlUp"
          >
            <div class="tl-rail"><div class="tl-fill" :style="{ width: `${barPercent}%` }"></div></div>
            <div class="tl-beats" aria-hidden="true">
              <i v-for="(m, k) in beatMarks" :key="k" :class="{ fast: m.fast }" :style="{ left: `${m.p}%` }"></i>
            </div>
            <span class="tl-thumb" :style="{ left: `${barPercent}%` }"></span>
          </div>
          <div class="timeline-meta">
            <span>{{ fmtTime(currentMs) }}</span>
            <span v-if="beatMarks.length" class="tl-tip"><Icon name="wave" :size="12" />{{ beatMarks.length }} 个节拍标记</span>
            <span>{{ fmtTime(durationMs) }}</span>
          </div>
        </div>

        <div class="stage-status">
          <span class="status-chip" :class="layoutChip.cls">
            <Icon :name="layoutChip.cls === 'ok' ? 'check' : layoutChip.cls === 'bad' ? 'alert' : 'loader'" :size="12" :class="{ spin: !layoutChip.cls }" />
            {{ layoutChip.text }}
          </span>
          <span v-if="isFrost" class="status-chip" :class="rhythmChip.cls" :data-rhythm-source="rhythmSource">
            <Icon :name="rhythmChip.spin ? 'loader' : rhythmChip.cls === 'ok' ? 'wave' : 'alert'" :size="12" :class="{ spin: rhythmChip.spin }" />
            {{ rhythmChip.text }}
          </span>
        </div>

        <p v-if="isFrost && rhythmState === 'fallback'" class="stage-note warn">未检测到节拍，已按歌词均分排片（命中时机可能偏差），可在右侧「声音」里重新分析节拍。</p>
        <p v-else-if="isFrost && rhythmState === 'error'" class="stage-note warn">节拍分析失败：暂用已保存的节拍表或按歌词均分，修改参数后会重试，也可在右侧「声音」里重新分析。</p>
        <p v-if="isFrost && !frostInputBlocked && frostInput.warnings.length" class="stage-note">{{ frostInput.warnings.join('；') }}</p>

        <div class="kbd-hints">
          <span><kbd>空格</kbd>播放 / 暂停</span>
          <span><kbd>R</kbd>从头重播</span>
          <span><kbd>F</kbd>沉浸预览</span>
          <span><kbd>Esc</kbd>退出</span>
        </div>
      </div>

      <!-- 右：视觉配置（分类标签 + 分组控件） -->
      <div class="panel inspector">
        <div class="insp-tabs" role="tablist">
          <button
            v-for="tab in INSP_TABS"
            :key="tab.key"
            type="button"
            class="insp-tab"
            :class="{ active: inspTab === tab.key }"
            role="tab"
            :aria-selected="inspTab === tab.key"
            @click="inspTab = tab.key"
          >
            <Icon :name="tab.icon" :size="17" />{{ tab.label }}
          </button>
        </div>

        <div class="insp-body">
          <!-- 风格 -->
          <template v-if="inspTab === 'look'">
            <div class="group">
              <div class="group-head"><h4>模板</h4></div>
              <div class="template-grid">
                <button
                  v-for="(tpl, key) in TEMPLATES"
                  :key="key"
                  type="button"
                  class="tpl-card"
                  :class="{ active: config.template === key, featured: !!tpl.featured }"
                  :title="tpl.name"
                  @click="bindConfig({ template: key })"
                >
                  <span class="tpl-ico"><Icon :name="TEMPLATE_ICONS[key] || 'layers'" :size="14" /></span>
                  <span class="tpl-label"><span class="tpl-name">{{ tpl.name }}</span><span v-if="tpl.featured" class="rec">推荐</span></span>
                </button>
              </div>
              <p class="insp-note">{{ TEMPLATES[config.template]?.desc || '' }}</p>
            </div>

            <div class="group">
              <div class="group-head">
                <h4>配色主题</h4>
                <button class="mini-btn" type="button" title="随机换一套配色与粒子" @click="shuffleStyle">
                  <Icon name="shuffle" :size="13" />换一换
                </button>
              </div>
              <div class="palette-grid">
                <button
                  v-for="(p, key) in PALETTES"
                  :key="key"
                  type="button"
                  class="pal-card"
                  :class="{ active: config.palette === key }"
                  @click="bindConfig({ palette: key })"
                >
                  <span class="pal-swatch" :style="{ '--bg1': p.bg[0], '--bg2': p.bg[1] }">
                    <span class="pal-dots">
                      <i v-for="(c, ci) in p.cardColors" :key="ci" :style="{ background: c }"></i>
                    </span>
                  </span>
                  <span class="pal-name">{{ p.name }}</span>
                </button>
              </div>
            </div>

            <div class="group">
              <div class="group-head"><h4>歌词显示</h4></div>
              <div class="seg block sm">
                <button type="button" :class="{ active: (config.lyricMode || 'cards') === 'cards' }" @click="bindConfig({ lyricMode: 'cards' })">卡片歌词</button>
                <button type="button" :class="{ active: config.lyricMode === 'plain' }" @click="bindConfig({ lyricMode: 'plain' })">纯文字</button>
                <button type="button" :class="{ active: config.lyricMode === 'none' }" @click="bindConfig({ lyricMode: 'none' })">隐藏歌词</button>
              </div>
            </div>
          </template>

          <!-- 画面 -->
          <template v-else-if="inspTab === 'scene'">
            <div class="group">
              <div class="group-head"><h4>背景</h4></div>
              <div class="seg block sm">
                <button type="button" :class="{ active: config.background.kind === 'gradient' }" @click="bindBg({ kind: 'gradient' })">渐变底色</button>
                <button type="button" :class="{ active: config.background.kind === 'image' }" @click="bindBg({ kind: 'image' })">上传背景图</button>
              </div>
              <div class="color-row">
                <span class="field-label">底色</span>
                <input type="color" :value="config.background.color || '#2b2740'" aria-label="背景底色" @input="bindBg({ color: $event.target.value })" />
              </div>
              <!-- R3-06：仅「上传背景图」模式显示选图行；渐变底色模式下不再重复出现一行「上传背景图 未选择」 -->
              <div v-if="config.background.kind === 'image'" class="file-row">
                <button class="btn ghost sm" @click="bgFileRef?.click()"><Icon name="image" :size="13" />选择背景图</button>
                <span class="file-name">{{ bgFileName || '已载入图片' }}</span>
              </div>
              <input
                ref="bgFileRef"
                type="file"
                accept="image/*"
                class="visually-hidden"
                tabindex="-1"
                aria-hidden="true"
                @change="onBgUpload"
              />
              <RangeField label="雾感" :min="0" :max="1" :step="0.05" :reset-value="0.55" :model-value="config.background.mist" @update:model-value="bindBg({ mist: $event })" />
            </div>

            <div class="group">
              <div class="group-head"><h4>装饰粒子</h4></div>
              <ToggleSwitch :model-value="config.particles.enabled" label="启用粒子" @update:model-value="bindParticles({ enabled: $event })" />
              <div class="seg block sm" style="margin-top:6px">
                <button
                  v-for="(p, key) in PARTICLE_KINDS"
                  :key="key"
                  type="button"
                  :class="{ active: config.particles.kind === key }"
                  @click="bindParticles({ kind: key })"
                >{{ p.name }}</button>
              </div>
              <RangeField label="数量" :min="0" :max="40" :step="1" :reset-value="18" :model-value="config.particles.count" @update:model-value="bindParticles({ count: $event })" />
              <RangeField label="速度" :min="0.3" :max="2" :step="0.1" :reset-value="1" :model-value="config.particles.speed" @update:model-value="bindParticles({ speed: $event })" />
            </div>

            <div class="group">
              <div class="group-head"><h4>歌词卡片</h4></div>
              <RangeField
                label="圆角"
                :min="0"
                :max="isFrost ? 9 : 40"
                :step="1"
                :reset-value="isFrost ? 9 : 22"
                :model-value="isFrost ? Math.min(config.card.radius ?? 22, 9) : config.card.radius"
                @update:model-value="bindCard({ radius: $event })"
              />
              <template v-if="!isFrost">
                <RangeField label="不透明度" :min="0" :max="0.6" :step="0.02" :reset-value="0.28" :model-value="config.card.alpha" @update:model-value="bindCard({ alpha: $event })" />
                <RangeField label="随机倾角" :min="0" :max="15" :step="1" :reset-value="6" :model-value="config.card.rotate" @update:model-value="bindCard({ rotate: $event })" />
                <RangeField label="摆动幅度" :min="0" :max="15" :step="1" :reset-value="5" :model-value="config.card.swing ?? 5" @update:model-value="bindCard({ swing: $event })" />
                <div class="field">
                  <span class="field-label">排布</span>
                  <div class="seg block sm">
                    <button type="button" :class="{ active: config.card.layout === 'stagger' }" @click="bindCard({ layout: 'stagger' })">错落旋转</button>
                    <button type="button" :class="{ active: config.card.layout === 'center' }" @click="bindCard({ layout: 'center' })">居中横排</button>
                  </div>
                </div>
              </template>
              <p v-else class="insp-note">霜玻风铃的拨片圆角上限 9px；拨片位置 / 倾角 / 间距由排布算法决定，不透明度、倾角、摆动、排布不适用。</p>
            </div>

            <div class="group">
              <div class="group-head"><h4>文字</h4></div>
              <RangeField label="字号" :min="28" :max="64" :step="1" :reset-value="44" :model-value="config.text.size" @update:model-value="bindText({ size: $event })" />
              <div class="color-row">
                <span class="field-label">文字颜色</span>
                <input type="color" :value="config.text.color || '#ffffff'" aria-label="文字颜色" @input="bindText({ color: $event.target.value })" />
              </div>
              <ToggleSwitch v-if="!isFrost" :model-value="config.text.stroke" label="描边" @update:model-value="bindText({ stroke: $event })" />
              <ToggleSwitch :model-value="config.text.scatter ?? true" :label="isFrost ? '显示片心刻字' : '散落单字'" @update:model-value="bindText({ scatter: $event })" />
              <p v-if="isFrost" class="insp-note">霜玻风铃：每个拨片旁边浮一个白色衬线歌词字（不再刻在片面），文字颜色只在点亮后生效；描边不适用。</p>
            </div>
          </template>

          <!-- 物理 -->
          <template v-else-if="inspTab === 'motion'">
            <div class="group">
              <div class="group-head"><h4>气泡球</h4></div>
              <ToggleSwitch :model-value="config.ball.enabled !== false" label="显示气泡球" @update:model-value="bindBall({ enabled: $event })" />
              <RangeField
                label="球大小"
                :min="80"
                :max="260"
                :step="5"
                :reset-value="160"
                :model-value="config.ball.size"
                @update:model-value="bindBall({ size: $event })"
              />
              <p v-if="isFrost" class="insp-note">球越大越占地方、越难排下；排不下时调小球或调高重力即可恢复。</p>
            </div>

            <div v-if="isFrost" class="group">
              <div class="group-head">
                <h4>弹珠物理</h4>
                <button v-if="isFrost" class="mini-btn" type="button" @click="resetFrostDefaults">
                  <Icon name="restart" :size="13" />恢复推荐值
                </button>
              </div>
              <RangeField label="重力" :min="300" :max="1400" :step="20" :reset-value="680" :model-value="config.physics.gravity" @update:model-value="bindPhysics({ gravity: $event })" />
              <template v-if="isFrost">
                <p class="insp-note">被弹珠撞到会轻弹一下再回位；重力越大下落越快、越省地方。排不下时先点「恢复推荐值」（球 160 / 重力 680）。</p>
                <details class="insp-more">
                  <summary>了解更多</summary>
                  <div>每片拨片由墙上的 F 形金属架（两道横臂 + 螺旋弹簧 + 螺丝锁紧）固定，被弹珠撞到会沿法线击退一下、再由弹簧回弹复位（不摆动、不旋转）；墙面还装有固定的金属轨道支架（改变弹珠轨迹、被撞不退不回弹），弹珠飞行带烟雾尾迹、撞片时背面迸发火花；每次命中只响起瓷片叮当声（不再朗读歌词）；弹珠弹性 / 回摆速度 / 回摆阻尼 / 摆动幅度不适用于此模板，已隐藏。重力开放 300–1400：低重力弧线更平、更占横向空间，高重力下落更快更紧凑。</div>
                </details>
              </template>
              <template v-else>
                <RangeField label="弹珠弹性" :min="0" :max="0.9" :step="0.02" :reset-value="0.56" :model-value="config.physics.restitution" @update:model-value="bindPhysics({ restitution: $event })" />
                <RangeField label="拨片回摆速度" :min="0.6" :max="3" :step="0.1" :reset-value="1.5" :model-value="config.physics.springHz" @update:model-value="bindPhysics({ springHz: $event })" />
                <RangeField label="回摆阻尼（小=余摆久）" :min="0.03" :max="0.4" :step="0.01" :reset-value="0.1" :model-value="config.physics.springZeta" @update:model-value="bindPhysics({ springZeta: $event })" />
                <p class="insp-note">重力改抛物线弧度与下落轻重，弹性改落地回弹，回摆改拨片被击中后来回颤动的节奏；摆幅大小用「画面 · 歌词卡片 · 摆动幅度」调。</p>
              </template>
            </div>
          </template>

          <!-- 声音 -->
          <template v-else>
            <template v-if="isFrost">
              <div class="group">
                <div class="group-head"><h4>声音</h4></div>
                <div class="note-card">
                  成片音轨 = <b>歌曲原声 + 拨片命中的瓷片叮当声</b>；已移除 TTS 朗读歌词，不再自动念字（除非歌曲本身有人声演唱）。预览与导出一致。
                </div>
              </div>

              <div class="group">
                <div class="group-head">
                  <h4>节奏分析</h4>
                  <button class="mini-btn" type="button" @click="reanalyzeRhythm">
                    <Icon name="restart" :size="13" />重新分析
                  </button>
                </div>
                <div class="note-card">
                  <template v-if="rhythmState === 'analyzing'">正在解码音频并提取节拍…</template>
                  <template v-else-if="rhythmState === 'ok'">
                    已对齐 <b>{{ config.rhythm?.beats?.length || 0 }}</b> 拍（快段 <b>{{ (config.rhythm?.fast || []).filter(Boolean).length }}</b> 拍），平均拍距 <b>{{ Math.round(config.rhythm?.beatPeriod || 0) }}ms</b>。拨片会按节拍逐字落下。
                  </template>
                  <template v-else-if="rhythmState === 'fallback'">未检测到明显节拍，已按歌词时间均分排片（命中时机可能偏差）。可以换一首节奏更清晰的曲目。</template>
                  <template v-else-if="rhythmState === 'error'">节拍分析失败：暂用已保存的节拍表或按歌词均分。请检查网络后点「重新分析」重试。</template>
                  <template v-else>尚未分析节拍。</template>
                </div>
              </div>

              <div class="group">
                <div class="group-head"><h4>支持范围</h4></div>
                <div class="note-card">
                  曲长 <b>30–180s</b> · 歌词 ≤<b>150</b> 字 · 单句 ≤<b>20</b> 字；慢段相邻字间隔 ≥0.5s（长句 ≥0.7s），快段长句（≥10 字）≥0.8s。超出范围会在顶部拦截并说明原因，不会静默丢字。
                </div>
              </div>
            </template>
            <template v-else>
              <div class="group">
                <div class="group-head"><h4>声音</h4></div>
                <div class="note-card">
                  节拍分析仅用于「弹珠落片 · 霜玻风铃」模板。当前模板「{{ currentTemplateName }}」沿用歌曲原声（不朗读歌词），没有额外的声音选项。
                </div>
              </div>
            </template>
          </template>
        </div>
      </div>
    </div>

    <!-- 导出成功礼花 -->
    <div v-if="confetti.length" class="confetti-layer" aria-hidden="true">
      <i
        v-for="c in confetti"
        :key="c.id"
        :style="{
          left: c.left + '%',
          width: c.size + 'px',
          height: c.size * 1.6 + 'px',
          background: c.color,
          animationDelay: c.delay + 's',
          animationDuration: c.dur + 's',
          transform: `rotate(${c.rot}deg)`,
        }"
      ></i>
    </div>
  </template>

  <!-- v3.19 进入编排台 / 一键生成时的 loading 过渡：先展示数据分析 SVG 动画，避免直面初始化与渲染卡顿 -->
  <Transition name="boot-fade">
    <div v-if="bootMask" class="boot-overlay" role="status" aria-live="polite" data-testid="editor-boot-loading">
      <div class="boot-card">
        <div class="boot-anim" aria-hidden="true">
          <svg viewBox="0 0 260 150" width="260" height="150">
            <defs>
              <radialGradient id="bootBall" cx="35%" cy="30%" r="75%">
                <stop offset="0%" stop-color="#ffffff" stop-opacity="0.98" />
                <stop offset="45%" stop-color="#cfe8ff" stop-opacity="0.88" />
                <stop offset="100%" stop-color="#7fb6ff" stop-opacity="0.55" />
              </radialGradient>
              <linearGradient id="bootKey" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#eaf6ff" stop-opacity="0.95" />
                <stop offset="100%" stop-color="#8fc3ff" stop-opacity="0.35" />
              </linearGradient>
              <filter id="bootGlow" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="4" result="b" />
                <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
              </filter>
            </defs>
            <g class="boot-wave" fill="none" stroke="#9fd2ff" stroke-width="2.2" stroke-linecap="round" opacity="0.65">
              <path d="M18 124 C 52 102, 70 144, 100 122 S 148 102, 178 124 S 222 142, 244 120" />
              <path d="M28 138 C 60 122, 82 150, 112 134 S 158 122, 188 138 S 224 148, 240 136" opacity="0.45" />
            </g>
            <g class="boot-paddles">
              <rect x="46" y="82" width="46" height="16" rx="8" fill="url(#bootKey)" transform="rotate(-12 69 90)" />
              <rect x="106" y="96" width="52" height="17" rx="8" fill="url(#bootKey)" transform="rotate(9 132 104)" />
              <rect x="170" y="78" width="48" height="16" rx="8" fill="url(#bootKey)" transform="rotate(-7 194 86)" />
              <circle cx="69" cy="80" r="3" fill="#e6f4ff" opacity="0.8" />
              <circle cx="132" cy="94" r="3" fill="#e6f4ff" opacity="0.8" />
              <circle cx="194" cy="76" r="3" fill="#e6f4ff" opacity="0.8" />
            </g>
            <circle class="boot-ball-svg" cx="16" cy="30" r="15" fill="url(#bootBall)" filter="url(#bootGlow)" />
            <g class="boot-nodes" fill="#bfe0ff">
              <circle cx="34" cy="60" r="2.4" opacity="0.8" />
              <circle cx="92" cy="42" r="2.2" opacity="0.55" />
              <circle cx="152" cy="58" r="2.6" opacity="0.7" />
              <circle cx="220" cy="44" r="2.2" opacity="0.5" />
            </g>
          </svg>
        </div>
        <h3 class="boot-title">{{ bootTitle }}</h3>
        <p class="boot-sub">{{ bootSub }}</p>
        <div v-if="bootPct != null" class="boot-bar"><i :style="{ width: `${Math.max(2, bootPct)}%` }"></i></div>
        <div v-if="!oneClickFlow" class="boot-steps" aria-hidden="true">
          <span :class="{ active: bootStep === 0, done: bootStep > 0 }"><i>1</i>读取作品</span>
          <span :class="{ active: bootStep === 1, done: bootStep > 1 }"><i>2</i>对齐节拍</span>
          <span :class="{ active: bootStep === 2 }"><i>3</i>搭建霜玻舞台</span>
        </div>
        <p v-else-if="bootPct != null" class="boot-tip">生成期间请保持本页在前台，完成后会自动保存并展示下载入口</p>
      </div>
    </div>
  </Transition>
  </div>
</template>