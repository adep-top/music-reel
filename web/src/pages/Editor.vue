<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { api } from '../api.js'
import { fmtTime, toast } from '../ui.js'
import { ReelEngine } from '../render/engine.js'
import { exportVideo, exportFormats } from '../render/exporter.js'
import { playChime, resumeAudio, velocityFromSpeed } from '../render/pluck.js'
import { playVoice, preloadVoices, resumeVoice, normalizeVoicePrefs } from '../render/voice.js'
import { PALETTES, TEMPLATES, PARTICLE_KINDS } from '../render/themes.js'
import { analyzeRhythm, buildRunNodes } from '../render/marbleRun.js'
import { validateMarbleInput, formatInputErrors } from '../render/marbleLimits.js'
import RangeField from '../components/RangeField.vue'

const props = defineProps({
  id: { type: String, default: '' },
})

const DEFAULT_NESTED = {
  background: { kind: 'gradient', color: '#2b2740', mist: 0.55 },
  particles: { enabled: true, kind: 'leaf', count: 18, speed: 1 },
  card: { radius: 22, alpha: 0.28, rotate: 6, layout: 'stagger', swing: 5 },
  text: { size: 44, color: '#ffffff', stroke: true, scatter: true },
  ball: { enabled: true, size: 200 },
  physics: { gravity: 680, restitution: 0.56, springHz: 1.5, springZeta: 0.1 },
}

const ready = ref(false)
const errorText = ref('')
const title = ref('')
const config = reactive({})
const lines = reactive([])

const canvasRef = ref(null)
const bgFileRef = ref(null)
const mpBarRef = ref(null)
const bgFileName = ref('')

const exporting = ref(false)
const exportProgress = ref(0)
const downloadUrl = ref('')
const downloadName = ref('reel.webm')
const exportFormat = ref('webm')
const fmtOptions = exportFormats()
const playing = ref(false)
const timeLabel = ref('0:00 / 0:00')
const barPercent = ref(0)

let video = null
let song = null
let engine = null
let audio = null
let disposed = false
let saveTimer = 0
let rafId = 0
let durMs = 30000

// 空闲演示相位（碰撞事件由物理引擎逐个给出，不再靠时间窗 + 半径猜测）
let idleMs = 0
let lastNow = 0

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

function seek(e) {
  if (!audio?.duration || !mpBarRef.value) return
  const rect = mpBarRef.value.getBoundingClientRect()
  audio.currentTime = ((e.clientX - rect.left) / rect.width) * audio.duration
}

function onSeeked() {
  idleMs = 0
  engine?.takeHits()
  engine?.render(audio.currentTime * 1000)
}

// 重头播放：回到开头、物理模拟随渲染时间倒退自动重置，重新自动播放
function restart() {
  idleMs = 0
  audio.currentTime = 0
  engine?.takeHits()
  engine?.render(0)
  audio.play().catch(() => {})
}

// 自动播放被浏览器策略拦截时，首次交互只解锁 WebAudio 上下文；
// 不在这里调 audio.play()，避免与随后的按钮 click 切换竞态导致刚播放就被暂停。
const unlock = () => { resumeAudio(); resumeVoice() }

// 碰撞发声：消费物理引擎 begin-contact 产生的真实命中事件，逐声合成瓷片叮当
function playHitSounds() {
  const hits = engine.takeHits()
  const vs = normalizeVoicePrefs(config.voice)
  for (const h of hits) {
    playChime(h.index, { velocity: velocityFromSpeed(h.speed), pan: h.pan })
    // 弹一下、念一个字：与该拨片对应的歌词字在同一命中时刻播出（T7 开关/音量，T4 多音字纠正）
    if (h.text && vs.enabled) playVoice(h.text, { pan: h.pan, gain: vs.gain, overrides: vs.overrides })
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
    } else {
      idleMs = (idleMs + idleDelta) % durMs // 空闲演示相位循环在曲目时长内
      engine.render(idleMs)
      engine.takeHits() // 空闲演示不出声，丢弃累积的命中事件
      timeLabel.value = `${fmtTime(idleMs)} / ${fmtTime(durMs)}`
      barPercent.value = (idleMs / durMs) * 100
    }
  }
  rafId = requestAnimationFrame(loop)
}

// ---------- 配置保存 ----------
function syncOverride() {
  config.overrideLines = lines
  preloadVoices(lines.flatMap((l) => Array.from(String(l.text || '').replace(/\s/g, ''))), normalizeVoicePrefs(config.voice).overrides)
}

function scheduleSave() {
  syncOverride()
  engine?.setConfig(config)
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveNow, 800)
}

async function saveNow() {
  try {
    await api.videos.update(video.id, { title: title.value, config })
    toast('已保存')
  } catch (err) {
    toast(err.message)
  }
}

function bindConfig(patch) {
  Object.assign(config, patch)
  engine?.setConfig(config)
  scheduleSave()
  if (config.template === 'marbleFrost') ensureRhythm()
  restart() // 改参数后自动从头重播
}

// ---------- 节奏分析（霜玻风铃：按字落片） ----------
// 加载歌曲后解码音频 → 提取节拍 onset 与快慢段 → 写入 config.rhythm，预览与导出共用同一份节拍表。
// 节拍表只与音频有关：用 sourceUrl 标记它属于哪首歌，换歌后旧表自动失效重算；
// 分析失败时解除 URL 锁，下次改参数/重进页面会重试（不再永久卡死在同一首歌）。
let rhythmTask = null
let rhythmForUrl = ''
const rhythmState = ref('idle') // idle | analyzing | ok | fallback | error
function needsRhythm() {
  return config.template === 'marbleFrost'
}
function rhythmMatchesSong() {
  const r = config.rhythm
  return !!(r?.beats?.length && r.sourceUrl && r.sourceUrl === song?.audioUrl)
}
async function ensureRhythm() {
  if (!song?.audioUrl || !needsRhythm()) return
  if (rhythmMatchesSong()) { rhythmState.value = 'ok'; return }
  if (rhythmTask || rhythmForUrl === song.audioUrl) return
  rhythmForUrl = song.audioUrl
  rhythmState.value = 'analyzing'
  rhythmTask = (async () => {
    try {
      // 同源代理路径（/api/*）直接相对请求，避免跨域 fetch 被拦
      let url = song.audioUrl
      try {
        const u = new URL(song.audioUrl, location.href)
        if (u.origin !== location.origin && u.pathname.startsWith('/api/')) url = u.pathname + u.search
      } catch { /* 保留原 URL */ }
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = await res.arrayBuffer()
      const AC = window.AudioContext || window.webkitAudioContext
      const ac = new AC()
      const audioBuf = await ac.decodeAudioData(buf)
      ac.close?.()
      const n = audioBuf.length
      const mono = new Float32Array(n)
      const chs = Math.min(audioBuf.numberOfChannels, 2)
      for (let c = 0; c < chs; c++) {
        const data = audioBuf.getChannelData(c)
        for (let i = 0; i < n; i++) mono[i] += data[i] / chs
      }
      const rhythm = analyzeRhythm(mono, audioBuf.sampleRate)
      if (disposed) return
      if (rhythm.beats.length) {
        config.rhythm = { ...rhythm, sourceUrl: song.audioUrl }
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

// ---------- 按字落片容量守卫（P0：排不下就拦截，绝不静默丢字） ----------
// 与引擎共用 buildRunNodes：统计「应排字数」与「实际放下的拨片数」，少一个就阻止预览与导出并提示。
const isFrost = computed(() => config.template === 'marbleFrost')
const frostGuard = reactive({ checked: false, expected: 0, placed: 0 })
const frostBlocked = computed(() => isFrost.value && frostGuard.checked && frostGuard.expected > 0 && frostGuard.placed < frostGuard.expected)

// P1-3 输入校验：超出承诺范围（曲长 / 字数 / 单句长度 / 繁密快慢段）先拦住，不进入排布与导出
const frostInput = computed(() => (isFrost.value
  ? validateMarbleInput({
      durationMs: durMs || song?.durationMs || 30000,
      lines: lines.map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') })),
      rhythm: config.rhythm || null,
    })
  : { ok: true, errors: [], warnings: [], stats: { totalChars: 0, maxLineChars: 0, lines: [] } }))
const frostInputBlocked = computed(() => isFrost.value && !frostInput.value.ok)
const frostInputSummary = computed(() => formatInputErrors(frostInput.value.errors))

let guardTimer = 0
const guardCache = { key: '' }
function checkFrostLayout() {
  if (config.template !== 'marbleFrost') {
    frostGuard.checked = false
    frostGuard.expected = 0
    frostGuard.placed = 0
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
const frostGuardKey = computed(() => (config.template === 'marbleFrost'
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
const bindVoice = (patch) => bindConfig({ voice: { ...(config.voice || {}), ...patch } })

// ---------- 歌词编辑 ----------
function onLineInput(i, e) {
  lines[i].text = e.target.value
  scheduleSave()
}

function removeLine(i) {
  lines.splice(i, 1)
  syncOverride()
  scheduleSave()
}

function addLine() {
  const last = lines[lines.length - 1]
  lines.push({ startMs: (last?.startMs ?? 0) + 4000, text: '新的一句' })
  syncOverride()
  scheduleSave()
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
    toast('背景图已应用')
  } catch (err) {
    toast(err.message)
  }
}

// ---------- 导出 ----------
async function onExport() {
  if (!song?.audioUrl) {
    toast('当前作品还没有关联音频')
    return
  }
  if (frostInputBlocked.value) {
    toast(`当前输入超出「霜玻风铃」支持范围，已拦截导出：${frostInputSummary.value}`)
    return
  }
  if (frostBlocked.value) {
    toast(`当前只能排下 ${frostGuard.placed} / ${frostGuard.expected} 个字，已拦截导出：请删减歌词或恢复推荐球径/重力`)
    return
  }
  exporting.value = true
  audio.pause()
  try {
    // 预跑整条时间轴的物理模拟，拿到全部命中事件，离线混入成片音轨
    const hits = engine.simulateAll(song.durationMs || durMs)
    const blob = await exportVideo({
      engine,
      audioUrl: song.audioUrl,
      durationMs: song.durationMs,
      onProgress: (p) => { exportProgress.value = p },
      hits,
      voice: normalizeVoicePrefs(config.voice),
      format: exportFormat.value,
    })
    const outExt = /mp4/.test(blob.type || '') ? 'mp4' : 'webm'
    downloadName.value = `reel.${outExt}`
    const cover = dataUrlToBlob(engine.snapshot())
    const fd = new FormData()
    fd.append('file', blob, `reel.${outExt}`)
    fd.append('cover', cover, 'cover.jpg')
    await api.videos.uploadResult(video.id, fd)
    if (downloadUrl.value) URL.revokeObjectURL(downloadUrl.value)
    downloadUrl.value = URL.createObjectURL(blob)
    toast('成片已导出并保存')
  } catch (err) {
    toast(`导出失败：${err.message}`)
  } finally {
    exporting.value = false
  }
}

// ---------- 初始化 / 清理 ----------
async function init() {
  durMs = song?.durationMs || 30000

  audio = new Audio()
  audio.preload = 'auto'
  audio.loop = true // 循环播放，播完自动回到开头继续碰撞
  if (song?.audioUrl) audio.src = song.audioUrl
  audio.addEventListener('play', refreshPlayer)
  audio.addEventListener('pause', refreshPlayer)
  audio.addEventListener('timeupdate', refreshPlayer)
  audio.addEventListener('loadedmetadata', refreshPlayer)
  audio.addEventListener('seeked', onSeeked)

  await nextTick()
  engine = new ReelEngine(canvasRef.value, { song, config })
  engine.setMarbleBlocked(frostInputBlocked.value)
  engine.render(0)
  checkFrostLayout()
  ensureRhythm()

  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)

  lastNow = performance.now()
  loop()
  restart() // 首次进入画布即自动从头播放
}

onMounted(async () => {
  if (!props.id) {
    errorText.value = '缺少作品 ID，请从音乐台或作品库进入。'
    return
  }
  try {
    const res = await api.videos.get(props.id)
    video = res.video
    if (video.songId) {
      try { song = (await api.songs.get(video.songId)).song } catch { /* 歌曲缺失 */ }
    }
  } catch (err) {
    errorText.value = `加载作品失败：${err.message}`
    return
  }

  const loaded = JSON.parse(JSON.stringify(video.config || {}))
  Object.assign(config, loaded)
  for (const [key, def] of Object.entries(DEFAULT_NESTED)) {
    config[key] = { ...def, ...(config[key] || {}) }
  }
  // T4/T7 单字念白偏好：旧作品缺省开启、音量 0.8、无多音字纠正
  config.voice = { enabled: true, gain: 0.8, overrides: '', ...(config.voice || {}) }
  const srcLines = (config.overrideLines?.length ? config.overrideLines : song?.lyrics?.lines ?? [])
  lines.splice(0, lines.length, ...srcLines.map((l) => ({ ...l })))
  title.value = video.title
  ready.value = true
  // 提前预取所有歌词单字的发音，首次命中即可即时念出
  preloadVoices(lines.flatMap((l) => Array.from(String(l.text || '').replace(/\s/g, ''))), normalizeVoicePrefs(config.voice).overrides)

  await init()
})

onBeforeUnmount(() => {
  disposed = true
  cancelAnimationFrame(rafId)
  clearTimeout(saveTimer)
  clearTimeout(guardTimer)
  window.removeEventListener('pointerdown', unlock)
  window.removeEventListener('keydown', unlock)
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
  <div v-if="errorText" class="panel error">{{ errorText }}</div>

  <template v-else-if="ready">
    <!-- 顶部操作 -->
    <div style="grid-column:1/-1;display:flex;gap:12px;align-items:center;flex-wrap:wrap">
      <input v-model="title" type="text" style="max-width:240px" @input="scheduleSave" />
      <button class="btn" @click="saveNow">💾 保存草稿</button>
      <select v-model="exportFormat" title="导出格式" style="width:auto;padding:8px 10px">
        <option
          v-for="f in fmtOptions"
          :key="f.key"
          :value="f.key"
          :disabled="!f.supported"
        >{{ f.key.toUpperCase() }}{{ f.supported ? '' : '（当前浏览器不支持）' }}</option>
      </select>
      <button class="btn primary" :disabled="exporting || frostBlocked || frostInputBlocked" @click="onExport">🎬 导出视频</button>
      <div class="progress" style="flex:1;max-width:260px">
        <i :style="{ width: `${exportProgress * 100}%` }"></i>
      </div>
      <a
        class="btn ghost"
        :href="downloadUrl || undefined"
        :download="downloadName"
        :style="{ display: downloadUrl ? 'inline-flex' : 'none' }"
      >⬇️ 下载成片</a>
    </div>

    <div
      v-if="frostInputBlocked"
      class="panel error"
      style="grid-column:1/-1"
    >
      <b>当前歌曲 / 歌词超出「弹珠落片 · 霜玻风铃」支持范围，未进入排布，已拦截预览与导出：</b>
      <ul style="margin:6px 0 0 18px;padding:0">
        <li v-for="(e, i) in frostInput.errors" :key="i">{{ e.message }}</li>
      </ul>
      <div class="hint" style="margin-top:6px">
        支持范围：曲长 30–180s、歌词 ≤150 字、单句 ≤20 字；节奏上慢段相邻字间隔 ≥0.5s（长句 ≥10 字需 ≥0.7s）、快段长句（≥10 字）≥0.8s。
        可删减 / 拆句、改用歌词时间更宽松的 LRC 后重试，或改用其它模板。
      </div>
    </div>

    <div
      v-else-if="frostBlocked"
      class="panel error"
      style="grid-column:1/-1;display:flex;gap:12px;align-items:center;flex-wrap:wrap"
    >
      <span>当前歌词与参数下只能排下 <b>{{ frostGuard.placed }} / {{ frostGuard.expected }}</b> 个字，已拦截预览与导出（不会静默丢字）。请删减歌词、恢复推荐球径/重力，或换用其它模板。</span>
      <button class="btn ghost sm" @click="resetFrostDefaults">恢复推荐值（球 160 / 重力 680）</button>
    </div>

    <div class="editor-layout">
      <!-- 左侧：歌词 -->
      <div class="panel">
        <h4 style="margin:0 0 10px">歌词编排</h4>
        <div class="lyric-list">
          <div v-for="(line, i) in lines" :key="i" class="lyric-item">
            <span class="t">{{ fmtTime(line.startMs) }}</span>
            <input type="text" :value="line.text" @input="onLineInput(i, $event)" />
            <button class="btn ghost" title="删除" @click="removeLine(i)">✕</button>
          </div>
        </div>
        <div style="margin-top:12px;display:flex;gap:8px">
          <button class="btn" @click="addLine">＋ 添加一句</button>
        </div>
        <p v-if="!lines.length" class="hint">无歌词：成片将只显示背景与粒子。</p>
      </div>

      <!-- 中部：舞台 -->
      <div class="stage-wrap">
        <div class="stage">
          <canvas ref="canvasRef"></canvas>
          <div v-if="frostInputBlocked" class="stage-block">
            输入超出支持范围
            <span>未进入排布：请查看上方提示</span>
          </div>
          <div v-else-if="frostBlocked" class="stage-block">
            排不下：{{ frostGuard.placed }} / {{ frostGuard.expected }} 字
            <span>请删减歌词，或恢复推荐球径 / 重力</span>
          </div>
        </div>
        <div class="mini-player">
          <button class="mp-btn" @click="togglePlay">{{ playing ? '⏸' : '▶' }}</button>
          <span class="mp-time">{{ timeLabel }}</span>
          <div ref="mpBarRef" class="mp-bar" @click="seek"><i :style="{ width: `${barPercent}%` }"></i></div>
        </div>
        <p v-if="isFrost && rhythmState === 'analyzing'" class="hint" style="margin:0">正在分析音频节拍…</p>
        <p v-else-if="isFrost && rhythmState === 'fallback'" class="hint" style="margin:0">未检测到节拍，已按歌词均分排片（命中时机可能偏差）</p>
        <p v-else-if="isFrost && rhythmState === 'error'" class="hint" style="margin:0">节拍分析失败：暂用已保存的节拍表或按歌词均分，修改参数后会重试</p>
        <p v-if="isFrost && !frostInputBlocked && frostInput.warnings.length" class="hint" style="margin:0">{{ frostInput.warnings.join('；') }}</p>
      </div>

      <!-- 右侧：视觉配置 -->
      <div class="panel">
        <div class="ctrl-group">
          <h4>模板</h4>
          <select :value="config.template" @change="bindConfig({ template: $event.target.value })">
            <option v-for="(tpl, key) in TEMPLATES" :key="key" :value="key">{{ tpl.name }}</option>
          </select>
        </div>

        <div class="ctrl-group">
          <h4>配色主题</h4>
          <div class="palette-dots">
            <div
              v-for="(p, key) in PALETTES"
              :key="key"
              class="dot"
              :class="{ active: config.palette === key }"
              :title="p.name"
              :style="{ background: p.cardColors[0] }"
              @click="bindConfig({ palette: key })"
            ></div>
          </div>
        </div>

        <div class="ctrl-group">
          <h4>背景</h4>
          <div class="field">
            <span class="field-label">背景类型</span>
            <select :value="config.background.kind" @change="bindBg({ kind: $event.target.value })">
              <option value="gradient">渐变底色</option>
              <option value="image">上传背景图</option>
            </select>
          </div>
          <div class="color-row">
            <span class="field-label">底色</span>
            <input type="color" :value="config.background.color || '#2b2740'" @input="bindBg({ color: $event.target.value })" />
          </div>
          <div class="file-row">
            <button class="btn ghost sm" @click="bgFileRef?.click()">上传背景图</button>
            <span class="file-name">{{ bgFileName || (config.background.kind === 'image' ? '已载入图片' : '未选择') }}</span>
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
          <RangeField label="雾感" :min="0" :max="1" :step="0.05" :model-value="config.background.mist" @update:model-value="bindBg({ mist: $event })" />
        </div>

        <div class="ctrl-group">
          <h4>装饰粒子</h4>
          <label class="check-row">
            <input type="checkbox" :checked="config.particles.enabled" @change="bindParticles({ enabled: $event.target.checked })" />
            <span>启用粒子</span>
          </label>
          <div class="field">
            <span class="field-label">粒子类型</span>
            <select :value="config.particles.kind" @change="bindParticles({ kind: $event.target.value })">
              <option v-for="(p, key) in PARTICLE_KINDS" :key="key" :value="key">{{ p.name }}</option>
            </select>
          </div>
          <RangeField label="数量" :min="0" :max="40" :step="1" :model-value="config.particles.count" @update:model-value="bindParticles({ count: $event })" />
          <RangeField label="速度" :min="0.3" :max="2" :step="0.1" :model-value="config.particles.speed" @update:model-value="bindParticles({ speed: $event })" />
        </div>

        <div class="ctrl-group">
          <h4>歌词卡片</h4>
          <RangeField
            label="圆角"
            :min="0"
            :max="isFrost ? 9 : 40"
            :step="1"
            :model-value="isFrost ? Math.min(config.card.radius ?? 22, 9) : config.card.radius"
            @update:model-value="bindCard({ radius: $event })"
          />
          <template v-if="!isFrost">
            <RangeField label="不透明度" :min="0" :max="0.6" :step="0.02" :model-value="config.card.alpha" @update:model-value="bindCard({ alpha: $event })" />
            <RangeField label="随机倾角" :min="0" :max="15" :step="1" :model-value="config.card.rotate" @update:model-value="bindCard({ rotate: $event })" />
            <RangeField label="摆动幅度" :min="0" :max="15" :step="1" :model-value="config.card.swing ?? 5" @update:model-value="bindCard({ swing: $event })" />
            <div class="field">
              <span class="field-label">排布</span>
              <select :value="config.card.layout" @change="bindCard({ layout: $event.target.value })">
                <option value="stagger">错落旋转</option>
                <option value="center">居中横排</option>
              </select>
            </div>
          </template>
          <p v-else class="hint" style="margin:6px 0 0">霜玻风铃的拨片圆角上限 9px；拨片位置 / 倾角 / 间距由排布算法决定，不透明度、倾角、摆动、排布不适用。</p>
        </div>

        <div class="ctrl-group">
          <h4>文字</h4>
          <RangeField label="字号" :min="28" :max="64" :step="1" :model-value="config.text.size" @update:model-value="bindText({ size: $event })" />
          <div class="color-row">
            <span class="field-label">文字颜色</span>
            <input type="color" :value="config.text.color || '#ffffff'" @input="bindText({ color: $event.target.value })" />
          </div>
          <label v-if="!isFrost" class="check-row">
            <input type="checkbox" :checked="config.text.stroke" @change="bindText({ stroke: $event.target.checked })" />
            <span>描边</span>
          </label>
          <label class="check-row">
            <input type="checkbox" :checked="config.text.scatter ?? true" @change="bindText({ scatter: $event.target.checked })" />
            <span>{{ isFrost ? '显示片心刻字' : '散落单字' }}</span>
          </label>
          <p v-if="isFrost" class="hint" style="margin:6px 0 0">霜玻风铃：每个拨片旁边浮一个白色衬线歌词字（不再刻在片面），文字颜色只在点亮后生效；描边不适用。</p>
        </div>

        <div class="ctrl-group">
          <h4>气泡球</h4>
          <label class="check-row">
            <input type="checkbox" :checked="config.ball.enabled !== false" @change="bindBall({ enabled: $event.target.checked })" />
            <span>显示气泡球</span>
          </label>
          <RangeField
            label="球大小"
            :min="80"
            :max="260"
            :step="5"
            :model-value="config.ball.size"
            @update:model-value="bindBall({ size: $event })"
          />
          <p v-if="isFrost" class="hint" style="margin:6px 0 0">霜玻风铃已开放球 80–260 全范围：拨片会按球径等比例缩放（球越大越占地方、越难排下）。排不下时下方会拦截并提示，调小「球大小」或调高「重力」通常就能恢复。</p>
        </div>

        <div v-if="config.template === 'marble' || config.template === 'marbleGlass' || config.template === 'marbleFrost'" class="ctrl-group">
          <h4>弹珠物理</h4>
          <template v-if="isFrost">
            <RangeField label="重力" :min="300" :max="1400" :step="20" :model-value="config.physics.gravity" @update:model-value="bindPhysics({ gravity: $event })" />
            <p class="hint" style="margin:6px 0 0">霜玻风铃（按字落片）：每片拨片由墙上的 F 形金属架（两道横臂 + 螺旋弹簧 + 螺丝锁紧）固定，被弹珠撞到会沿法线击退一下、再由弹簧回弹复位（不摆动、不旋转）；墙面还装有固定的金属轨道支架（改变弹珠轨迹、被撞不退不回弹），弹珠飞行带烟雾尾迹、撞片时背面迸发火花；每次命中同时念出该拨片对应的歌词字（单字念白）；弹珠弹性 / 回摆速度 / 回摆阻尼 / 摆动幅度不适用于此模板，已隐藏。重力已开放 300–1400（低重力弧线更平、更占横向空间，高重力下落更快更紧凑）；推荐档位为球 160 / 重力 680，排不下时可先点上方「恢复推荐值」。</p>
          </template>
          <template v-else>
            <RangeField label="重力" :min="300" :max="1400" :step="20" :model-value="config.physics.gravity" @update:model-value="bindPhysics({ gravity: $event })" />
            <RangeField label="弹珠弹性" :min="0" :max="0.9" :step="0.02" :model-value="config.physics.restitution" @update:model-value="bindPhysics({ restitution: $event })" />
            <RangeField label="拨片回摆速度" :min="0.6" :max="3" :step="0.1" :model-value="config.physics.springHz" @update:model-value="bindPhysics({ springHz: $event })" />
            <RangeField label="回摆阻尼（小=余摆久）" :min="0.03" :max="0.4" :step="0.01" :model-value="config.physics.springZeta" @update:model-value="bindPhysics({ springZeta: $event })" />
            <p class="hint" style="margin:6px 0 0">重力改抛物线弧度与下落轻重，弹性改落地回弹，回摆改拨片被击中后来回颤动的节奏；摆幅大小用上方「歌词卡片 · 摆动幅度」调。</p>
          </template>
        </div>

        <div v-if="isFrost" class="ctrl-group">
          <h4>单字念白</h4>
          <label class="check-row">
            <input type="checkbox" :checked="config.voice?.enabled !== false" @change="bindVoice({ enabled: $event.target.checked })" />
            <span>弹一下念一个字（关闭后仅保留瓷片叮当声）</span>
          </label>
          <RangeField label="念白音量" :min="0" :max="1.2" :step="0.05" :model-value="config.voice?.gain ?? 0.8" @update:model-value="bindVoice({ gain: $event })" />
          <div class="field">
            <span class="field-label">多音字发音纠正</span>
            <input
              type="text"
              placeholder="如：长=常 重=众 行=形（用空格分隔）"
              :value="config.voice?.overrides || ''"
              @change="bindVoice({ overrides: $event.target.value })"
            />
          </div>
          <p class="hint" style="margin:6px 0 0">单字念白直接按字取词典发音，多音字（长/重/行/了…）可能读错；填「原字=同音字」后，预览与导出都改用同音字发音，歌词显示仍是原字。</p>
        </div>

        <div class="ctrl-group">
          <h4>歌词显示</h4>
          <div class="field">
            <span class="field-label">显示方式</span>
            <select :value="config.lyricMode" @change="bindConfig({ lyricMode: $event.target.value })">
              <option value="cards">卡片歌词</option>
              <option value="plain">纯文字</option>
              <option value="none">隐藏歌词</option>
            </select>
          </div>
        </div>
      </div>
    </div>
  </template>
</template>