<script setup>
// 深色主题试听播放器（R1-07）：替换浏览器原生白色 audio 控件，与 Aurora Glass 深色界面统一。
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { fmtTime } from '../ui.js'
import Icon from './Icon.vue'

const props = defineProps({
  src: { type: String, default: '' },
  label: { type: String, default: '试听' },
})

const audioRef = ref(null)
const playing = ref(false)
const current = ref(0)
const duration = ref(0)
const dragging = ref(false)
const barRef = ref(null)

const percent = computed(() => {
  const d = duration.value || 0
  return d > 0 ? Math.max(0, Math.min(100, (current.value / d) * 100)) : 0
})

function toggle() {
  const a = audioRef.value
  if (!a) return
  if (a.paused) a.play().catch(() => {})
  else a.pause()
}

function seekTo(e) {
  const el = barRef.value
  const a = audioRef.value
  if (!el || !a) return
  const d = a.duration || duration.value || 0
  if (!(d > 0)) return
  const r = el.getBoundingClientRect()
  const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
  a.currentTime = ratio * d
  current.value = ratio * d
}

function onDown(e) {
  dragging.value = true
  try { barRef.value?.setPointerCapture?.(e.pointerId) } catch { /* 忽略 */ }
  seekTo(e)
}
function onMove(e) { if (dragging.value) seekTo(e) }
function onUp() { dragging.value = false }

function onMeta() {
  const a = audioRef.value
  if (!a) return
  if (Number.isFinite(a.duration) && a.duration > 0) duration.value = a.duration
}
function onTime() {
  const a = audioRef.value
  if (!a || dragging.value) return
  current.value = a.currentTime || 0
  if (Number.isFinite(a.duration) && a.duration > 0) duration.value = a.duration
}
function onEnded() {
  playing.value = false
  current.value = 0
}

function reset() {
  playing.value = false
  current.value = 0
  duration.value = 0
}

watch(() => props.src, () => {
  reset()
  const a = audioRef.value
  if (a) { try { a.pause() } catch { /* 忽略 */ }; a.load?.() }
})

onBeforeUnmount(() => {
  const a = audioRef.value
  if (a) { try { a.pause() } catch { /* 忽略 */ } }
})
</script>

<template>
  <div class="audio-player" :class="{ playing }">
    <audio
      ref="audioRef"
      class="ap-audio"
      :src="src"
      preload="metadata"
      @play="playing = true"
      @pause="playing = false"
      @ended="onEnded"
      @timeupdate="onTime"
      @loadedmetadata="onMeta"
      @durationchange="onMeta"
    ></audio>
    <button type="button" class="ap-btn" :aria-label="playing ? `暂停${label}` : `播放${label}`" :title="playing ? '暂停' : '播放'" @click="toggle">
      <Icon :name="playing ? 'pause' : 'play'" :size="15" />
    </button>
    <div class="ap-main">
      <div
        ref="barRef"
        class="ap-bar"
        role="slider"
        aria-label="试听进度"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="Math.round(percent)"
        @pointerdown="onDown"
        @pointermove="onMove"
        @pointerup="onUp"
        @pointercancel="onUp"
      >
        <span class="ap-rail"><i class="ap-fill" :style="{ width: `${percent}%` }"></i></span>
        <span class="ap-thumb" :style="{ left: `${percent}%` }"></span>
      </div>
      <div class="ap-meta">
        <span class="ap-state"><i class="ap-dot"></i>{{ playing ? '正在播放' : '点击试听' }}</span>
        <span class="ap-time">{{ fmtTime(current * 1000) }} / {{ fmtTime(duration * 1000) }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.audio-player {
  display: flex; align-items: center; gap: 12px;
  padding: 9px 14px 9px 10px; border-radius: 16px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.07), rgba(255, 255, 255, 0.03));
  border: 1px solid var(--line-2, rgba(255, 255, 255, 0.14));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
}
.ap-audio { display: none; }
.ap-btn {
  width: 36px; height: 36px; flex: none; border-radius: 50%; border: none; cursor: pointer;
  display: grid; place-items: center; color: #1a0f2e;
  background: linear-gradient(120deg, #ff9bc8, #b79aff 55%, #8fd4ff);
  box-shadow: 0 6px 16px rgba(255, 143, 192, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.5);
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}
.ap-btn:hover { transform: scale(1.06); box-shadow: 0 8px 20px rgba(255, 143, 192, 0.48); }
.ap-btn:active { transform: scale(0.95); }
.ap-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.ap-bar { position: relative; height: 20px; cursor: pointer; touch-action: none; }
.ap-rail {
  position: absolute; left: 0; right: 0; top: 50%; height: 4px; transform: translateY(-50%);
  border-radius: 99px; background: rgba(255, 255, 255, 0.12); overflow: hidden;
}
.ap-fill {
  position: absolute; left: 0; top: 0; bottom: 0;
  background: linear-gradient(90deg, #ff9bc8, #b79aff, #8fd4ff); border-radius: 99px;
}
.ap-thumb {
  position: absolute; top: 50%; width: 12px; height: 12px; margin-left: -6px; transform: translateY(-50%);
  border-radius: 50%; background: #fff; pointer-events: none;
  box-shadow: 0 0 0 3px rgba(255, 143, 192, 0.32), 0 2px 6px rgba(0, 0, 0, 0.45);
}
.ap-meta { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 11px; color: var(--muted, #b7b0d4); font-variant-numeric: tabular-nums; }
.ap-state { display: inline-flex; align-items: center; gap: 5px; }
.ap-dot { width: 5px; height: 5px; border-radius: 50%; background: rgba(255, 255, 255, 0.3); }
.audio-player.playing .ap-dot { background: #8be8c0; box-shadow: 0 0 8px #8be8c0; animation: apPulse 1.2s ease-in-out infinite alternate; }
@keyframes apPulse { from { opacity: 0.5; } to { opacity: 1; } }
</style>