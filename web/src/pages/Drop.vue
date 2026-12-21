<script setup>
// 小球坠落（3D 纸墙）编排台：用参考项目同款渲染内核（内置 3D 引擎）把当前歌曲做成「小球沿墙弹跳下落」的卡点 MV。
// 数据全部来自本项目已有资产：入库歌词 + 入库节拍表；导出走 WebCodecs 精确帧通道（exporter.exportVideo）。
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { api } from '../api.js'
import { fmtTime, friendlyError, toast } from '../ui.js'
import { DropStage, asExportEngine } from '../render/marbleDrop.js'
import { buildDropData, loadStickerManifest, loadPicManifest, summarizeSections } from '../render/mdPlan.js'
import { exportVideo, exportFormats } from '../render/exporter.js'
import { fetchAudioBytes, playableUrl } from '../mediaSource.js'
import { resolveSongRhythm, decodeAndAnalyzeRhythm } from '../rhythm.js'
import Icon from '../components/Icon.vue'

const props = defineProps({ id: { type: String, default: '' } })
const route = useRoute()

const PREVIEW = { w: 720, h: 1280, shadow: 1024 }
const EXPORT = { w: 1080, h: 1920, shadow: 3072 }

const canvasEl = ref(null)
const video = ref(null)
const song = ref(null)
const title = ref('')
const loading = ref(true)
const loadingText = ref('正在读取作品…')
const errorText = ref('')
const stageT0 = ref(0)
const stageT1 = ref(1)
const sections = ref([])
const seed = ref(1)
const exporting = ref(false)
const exportPct = ref(0)
const exportPhase = ref('')
const downloadUrl = ref('')
const downloadName = ref('reel.mp4')

let stage = null
let ctx = null
let audio = null
let disposed = false
let playing = false
let clockStart = 0
let clockT0 = 0
let audioStarted = false
let rafId = 0
let durationMs = 30000
let audioSrcUrl = ''
let rhythmCache = null
const currentT = ref(0)
const exportFormat = ref('mp4')
const fmtOptions = exportFormats()

const totalSec = computed(() => Math.max(0.1, stageT1.value - stageT0.value))
const timeLabel = computed(() => `${fmtTime(Math.round(currentT.value * 1000))} / ${fmtTime(Math.round(totalSec.value * 1000))}`)
const pct = computed(() => Math.max(0, Math.min(100, ((currentT.value - stageT0.value) / totalSec.value) * 100)))
const exportHint = computed(() => {
  if (!exporting.value) return ''
  if (exportPhase.value === 'upload') return `上传成片 ${Math.round(exportPct.value)}%`
  return `逐帧渲染 ${Math.round(exportPct.value)}%`
})

function drawAt(t) {
  if (!stage || !ctx) return
  currentT.value = t
  stage.drawTo(ctx, t, EXPORT.w, EXPORT.h)
}

function stopLoop() {
  if (rafId) cancelAnimationFrame(rafId)
  rafId = 0
}

function loop() {
  if (disposed || !playing || !stage) return
  const t = audioStarted && audio ? audio.currentTime : clockT0 + (performance.now() - clockStart) / 1000
  if (t >= stageT1.value) {
    pause()
    drawAt(stageT0.value)
    return
  }
  if (!audioStarted && t >= 0 && audio) {
    try { audio.currentTime = Math.max(0, t) } catch { /* 元数据未就绪 */ }
    audioStarted = true
    audio.play().catch(() => { audioStarted = false })
  }
  drawAt(t)
  rafId = requestAnimationFrame(loop)
}

function play() {
  if (!stage || playing) return
  if (currentT.value >= stageT1.value - 0.05) drawAt(stageT0.value)
  playing = true
  clockT0 = currentT.value
  clockStart = performance.now()
  audioStarted = false
  if (audio) {
    if (currentT.value >= 0) { try { audio.currentTime = currentT.value } catch { /* 忽略 */ } audioStarted = true }
    audio.play().catch(() => { audioStarted = false })
  }
  rafId = requestAnimationFrame(loop)
}

function pause() {
  playing = false
  stopLoop()
  if (audio) audio.pause()
}

function togglePlay() {
  if (playing) pause()
  else play()
}

function seekTo(value) {
  const t = Number(value)
  if (!Number.isFinite(t) || !stage) return
  const wasPlaying = playing
  pause()
  if (audio && t >= 0) { try { audio.currentTime = Math.min(t, audio.duration || t) } catch { /* 忽略 */ } }
  drawAt(t)
  if (wasPlaying) play()
}

async function destroyStage() {
  if (stage) { try { stage.dispose() } catch { /* 忽略 */ } stage = null }
}

/**
 * 建舞台。`variants` 里依次试几个 seed，取「片头镜头横向摆动最小」的那一版——
 * 标题写在墙上、按预卷时刻的镜头位置定位，镜头一开始就大幅右移会把标题推出画面。
 */
async function buildStage(size = PREVIEW, nextSeed = seed.value, variants = 3) {
  loadingText.value = '正在搭建 3D 舞台…'
  const lines = song.value?.lyrics?.lines || []
  const rhythm = rhythmCache
  let best = null
  let bestData = null
  const seeds = Array.from({ length: Math.max(1, variants) }, (_, i) => ((nextSeed - 1 + i) % 5) + 1)
  // 墙上的贴纸：只取这一套方案用到的主题（每组 16 张，懒加载，模块内缓存索引）
  const manifest = await loadStickerManifest()
  const picLib = await loadPicManifest()
  for (const sd of seeds) {
    const data = buildDropData({
      title: title.value,
      artist: song.value?.artist || '',
      durationMs, lines, rhythm, seed: sd, pics: picLib,
    })
    loadingText.value = `正在搭建 3D 舞台${seeds.length > 1 ? `（第 ${seeds.indexOf(sd) + 1}/${seeds.length} 版）` : ''}…`
    await destroyStage()
    const s = await DropStage.create({
      plan: data.plan, beats: data.beats, lyrics: data.lyrics, manifest, pics: data.pics,
      w: size.w, h: size.h, shadowSize: size.shadow,
    })
    if (disposed) { s.dispose(); return }
    if (!best || s.camShift < best.camShift - 0.05) {
      if (best) best.dispose()
      best = s
      bestData = data
    } else {
      s.dispose()
    }
    if (best.camShift <= 1.2) break
  }
  if (!best) return
  stage = best
  seed.value = bestData.plan.seed
  sections.value = summarizeSections(bestData.plan)
  stageT0.value = best.T0
  stageT1.value = best.T1
  if (canvasEl.value && !ctx) ctx = canvasEl.value.getContext('2d')
  if (canvasEl.value) { canvasEl.value.width = EXPORT.w; canvasEl.value.height = EXPORT.h }
  drawAt(best.T0)
  // 诊断/巡检用（与 __editorTiming 同口径）：visitor 可在控制台核对关卡统计
  if (typeof window !== 'undefined') {
    window.__dropData = import.meta.env.DEV ? bestData : undefined
    window.__dropTiming = {
      seed: bestData.plan.seed, beats: bestData.beats.beats.length, grid: bestData.beats.grid.length,
      bpm: Math.round(bestData.beats.bpm * 10) / 10, hits: best.hits, secs: best.secs,
      T0: best.T0, T1: best.T1, camShift: Math.round(best.camShift * 100) / 100,
      sections: bestData.plan.sections.length, lyrics: bestData.lyrics?.lines?.length || 0,
      size: `${size.w}x${size.h}`,
    }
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
    document.title = `${title.value} · 小球坠落`
    loadingText.value = '正在对齐音乐节拍…'
    if (song.value) {
      rhythmCache = await resolveSongRhythm(song.value, {
        fetchBytes: fetchAudioBytes,
        decodeAndAnalyze: decodeAndAnalyzeRhythm,
        writeBack: (id, rhythm) => api.songs.rhythm(id, rhythm),
      }).then((r) => r.rhythm).catch(() => null)
    }
    await buildStage(PREVIEW, 1)
    audio = new Audio()
    audio.preload = 'auto'
    if (song.value?.audioUrl) {
      audioSrcUrl = await playableUrl(song.value.audioUrl, song.value.audioParts).catch(() => song.value.audioUrl)
      audio.src = audioSrcUrl
      audio.load()
    }
    loading.value = false
  } catch (err) {
    loading.value = false
    errorText.value = err?.code === 'NOT_FOUND' || /NOT_FOUND|404/.test(String(err?.message || ''))
      ? '作品不存在，或已被删除（每个浏览器访客只能打开自己的作品）。'
      : `加载作品失败：${friendlyError(err)}`
  }
}

async function rebuild() {
  if (exporting.value) return
  pause()
  loading.value = true
  loadingText.value = '正在换一套道具与墙面…'
  downloadUrl.value = ''
  try {
    await buildStage(PREVIEW, (seed.value % 5) + 1, 1)
  } catch (err) {
    toast(`重建失败：${friendlyError(err)}`, 'error')
  } finally {
    loading.value = false
  }
}

async function onExport() {
  if (!stage || exporting.value) return
  exporting.value = true
  exportPct.value = 0
  exportPhase.value = 'render'
  downloadUrl.value = ''
  pause()
  try {
    // 导出用满分辨率重建一次，保证成片 1080×1920（预览用小尺寸换帧率）
    await buildStage(EXPORT, seed.value, 1)
    const totalMs = Math.max(1000, Math.round((stageT1.value - stageT0.value) * 1000))
    const adapter = asExportEngine(stage, ctx, EXPORT.w, EXPORT.h)
    const blob = await exportVideo({
      engine: adapter,
      audioUrl: song.value?.audioUrl,
      audioParts: song.value?.audioParts || null,
      durationMs: totalMs,
      audioPadMs: Math.max(0, -stageT0.value * 1000),
      hits: [],
      format: exportFormat.value,
      onProgress: (p) => { exportPct.value = p * 100 },
    })
    exportPhase.value = 'upload'
    exportPct.value = 0
    const ext = /mp4/.test(blob.type || '') ? 'mp4' : 'webm'
    downloadName.value = `reel.${ext}`
    const cover = await snapshotCover()
    await api.videos.uploadResultFile(video.value.id, { blob, ext, cover }, (done, total, info) => {
      exportPct.value = total > 0 ? (done / total) * 100 : 0
      if (info?.pct) exportPct.value = info.pct
    })
    if (downloadUrl.value) URL.revokeObjectURL(downloadUrl.value)
    downloadUrl.value = URL.createObjectURL(blob)
    toast('成片已导出并保存到作品库', 'success')
  } catch (err) {
    console.error('[drop] 导出失败', err)
    toast(`导出失败：${friendlyError(err)}`, 'error')
  } finally {
    exporting.value = false
    exportPhase.value = ''
    try { await buildStage(PREVIEW, seed.value, 1) } catch { /* 忽略 */ }
  }
}

/** 封面 = 第一帧（参考项目同款口径）。 */
async function snapshotCover() {
  try {
    const c = document.createElement('canvas')
    c.width = EXPORT.w
    c.height = EXPORT.h
    const g = c.getContext('2d')
    stage.drawTo(g, stageT0.value, EXPORT.w, EXPORT.h)
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92))
    return blob
  } catch { return null }
}

function onKey(e) {
  if (e.target && /input|textarea|select/i.test(e.target.tagName || '')) return
  if (e.code === 'Space') { e.preventDefault(); togglePlay() }
}

onMounted(() => {
  init()
  window.addEventListener('keydown', onKey)
})

onBeforeUnmount(() => {
  disposed = true
  pause()
  window.removeEventListener('keydown', onKey)
  if (downloadUrl.value) URL.revokeObjectURL(downloadUrl.value)
  if (audio) { audio.pause(); audio.src = '' }
  destroyStage()
})
</script>

<template>
  <div class="drop-page">
    <header class="drop-head">
      <RouterLink class="btn ghost" :to="video ? `/editor/${video.id}` : '/gallery'">
        <Icon name="chevron-left" :size="16" />{{ video ? '回到编排台' : '作品库' }}
      </RouterLink>
      <div class="drop-title">
        <h1>{{ title || '小球坠落' }}</h1>
        <span class="tag">3D 纸墙 · 小球坠落</span>
      </div>
      <div class="drop-actions">
        <select v-model="exportFormat" class="fmt" :disabled="exporting">
          <option v-for="f in fmtOptions" :key="f.key" :value="f.key" :disabled="!f.supported">
            {{ f.key.toUpperCase() }}{{ f.supported ? '' : '（不支持）' }}
          </option>
        </select>
        <a v-if="downloadUrl" class="btn ghost" :href="downloadUrl" :download="downloadName">
          <Icon name="download" :size="16" />下载成片
        </a>
        <button class="btn primary" :disabled="exporting || loading || !stage" @click="onExport">
          <Icon :name="exporting ? 'loader' : 'film'" :size="16" :class="{ spin: exporting }" />
          {{ exporting ? exportHint : '导出并保存' }}
        </button>
      </div>
    </header>

    <main class="drop-main">
      <div class="stage-box">
        <canvas ref="canvasEl" class="stage-canvas" />
        <div v-if="loading || errorText" class="stage-mask">
          <template v-if="errorText">
            <p class="err">{{ errorText }}</p>
            <RouterLink class="btn ghost" to="/gallery">回作品库</RouterLink>
          </template>
          <template v-else>
            <span class="spin-ring"></span>
            <p>{{ loadingText }}</p>
          </template>
        </div>
        <div v-if="exporting" class="export-strip"><i :style="{ width: `${exportPct}%` }"></i></div>
      </div>

      <aside class="drop-side">
        <div class="card">
          <div class="row">
            <button class="btn primary wide" :disabled="loading || !stage" @click="togglePlay">
              <Icon :name="playing ? 'pause' : 'play'" :size="16" />{{ playing ? '暂停' : '播放' }}
            </button>
            <button class="btn ghost" :disabled="loading || exporting" @click="rebuild">换一套</button>
          </div>
          <input
            class="seek" type="range" min="0" max="1000" step="1"
            :value="pct * 10" :disabled="loading || !stage"
            @input="seekTo(stageT0 + (Number($event.target.value) / 1000) * totalSec)"
          >
          <div class="meta">{{ timeLabel }} · {{ sections.length }} 段</div>
        </div>

        <div class="card">
          <h2>分段方案</h2>
          <ul class="secs">
            <li v-for="(s, i) in sections" :key="i" :class="{ off: stageT0 + (s.t - stageT0) > currentT }">
              <span class="dot" :style="{ background: s.wall }"></span>
              <span class="t">{{ fmtTime(Math.round(s.t * 1000)) }}</span>
              <span class="n">{{ s.name }}</span>
              <span class="p">{{ s.prop }}</span>
            </li>
          </ul>
          <p class="hint">道具/墙色/氛围由歌词关键词自动搭配；点「换一套」换另一套轮换与墙面。</p>
        </div>
      </aside>
    </main>
  </div>
</template>

<style scoped>
.drop-page { min-height: 100vh; padding: 18px clamp(14px, 3vw, 40px) 40px; color: var(--fg, #f4f1ff); }
.drop-head { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-bottom: 16px; }
.drop-title { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
.drop-title h1 { font-size: 20px; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tag { font-size: 11px; padding: 3px 8px; border-radius: 999px; background: rgba(255,255,255,.1); color: #d8d2ff; }
.drop-actions { margin-left: auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.fmt { background: rgba(255,255,255,.08); color: inherit; border: 1px solid rgba(255,255,255,.16); border-radius: 9px; padding: 7px 9px; font-size: 12px; }
.drop-main { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 18px; align-items: start; }
@media (max-width: 900px) { .drop-main { grid-template-columns: minmax(0, 1fr); } }
.stage-box { position: relative; justify-self: center; width: min(100%, 380px); aspect-ratio: 9 / 16; border-radius: 20px; overflow: hidden; background: #14121c; box-shadow: 0 24px 60px rgba(0,0,0,.45); }
.stage-canvas { display: block; width: 100%; height: 100%; }
.stage-mask { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; background: rgba(12,10,20,.72); backdrop-filter: blur(6px); text-align: center; padding: 24px; font-size: 13px; }
.stage-mask .err { color: #ffb3b3; line-height: 1.6; }
.spin-ring { width: 30px; height: 30px; border-radius: 50%; border: 3px solid rgba(255,255,255,.2); border-top-color: #b79aff; animation: spin 900ms linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.export-strip { position: absolute; left: 0; right: 0; bottom: 0; height: 5px; background: rgba(255,255,255,.12); }
.export-strip i { display: block; height: 100%; background: linear-gradient(90deg, #8fd4ff, #b79aff); transition: width .2s; }
.drop-side { display: flex; flex-direction: column; gap: 14px; }
.card { background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.1); border-radius: 16px; padding: 14px; }
.row { display: flex; gap: 8px; }
.btn { display: inline-flex; align-items: center; gap: 6px; border-radius: 10px; border: 1px solid transparent; padding: 8px 12px; font-size: 13px; cursor: pointer; text-decoration: none; color: inherit; background: rgba(255,255,255,.08); }
.btn.primary { background: linear-gradient(135deg, #8f7bff, #59c2ff); color: #0d0a18; font-weight: 600; }
.btn.ghost { background: rgba(255,255,255,.06); border-color: rgba(255,255,255,.14); }
.btn:disabled { opacity: .5; cursor: not-allowed; }
.btn.wide { flex: 1; justify-content: center; }
.seek { width: 100%; margin-top: 12px; accent-color: #b79aff; }
.meta { margin-top: 6px; font-size: 12px; opacity: .72; }
h2 { margin: 0 0 10px; font-size: 13px; font-weight: 600; opacity: .9; }
.secs { list-style: none; margin: 0; padding: 0; max-height: 320px; overflow: auto; display: flex; flex-direction: column; gap: 6px; }
.secs li { display: grid; grid-template-columns: 10px 42px minmax(0, 1fr) auto; gap: 8px; align-items: center; font-size: 12px; opacity: .9; }
.secs li.off { opacity: .45; }
.secs .dot { width: 10px; height: 10px; border-radius: 50%; box-shadow: inset 0 0 0 1px rgba(0,0,0,.15); }
.secs .t { opacity: .65; font-variant-numeric: tabular-nums; }
.secs .n { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.secs .p { font-size: 11px; padding: 2px 6px; border-radius: 6px; background: rgba(255,255,255,.08); }
.hint { margin: 10px 0 0; font-size: 11px; line-height: 1.6; opacity: .6; }
.spin { animation: spin 1s linear infinite; }
</style>
