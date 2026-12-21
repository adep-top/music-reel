<script setup>
// 弹珠吉祥物「小弹珠」：会眨眼、盯着鼠标看、跟着音乐开心、排不下时晕乎乎。
// 纯 SVG + CSS 动画，不占渲染预算（不进入 canvas / 导出）。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { mascotState, mascotSay, setMascotMood } from '../ui.js'

const rootRef = ref(null)
const route = useRoute()
const lookX = ref(0)
const lookY = ref(0)
const spinning = ref(false)
// R1-05：吉祥物不得遮挡可点击控件——与交互元素矩形相交时自动让位（缩小淡出），离开后恢复
const dodging = ref(false)
let raf = 0
let pending = null
let spinTimer = 0
let dodgeRaf = 0
let dodgeTimer = 0
const DODGE_SELECTOR = 'a, button, input, textarea, select, [role="button"], [role="slider"], [role="tab"], .entry-card, .g-card'

function computeDodge() {
  dodgeRaf = 0
  const wrap = rootRef.value?.closest('.mascot')
  if (!wrap) return
  const r = wrap.getBoundingClientRect()
  if (!r.width || !r.height) return
  const pad = 8
  const box = { l: r.left - pad, t: r.top - pad, r: r.right + pad, b: r.bottom + pad }
  let hit = false
  for (const node of document.querySelectorAll(DODGE_SELECTOR)) {
    if (wrap.contains(node)) continue
    const b = node.getBoundingClientRect()
    if (b.width < 2 || b.height < 2) continue
    if (b.bottom <= 0 || b.top >= window.innerHeight || b.right <= 0 || b.left >= window.innerWidth) continue
    const st = getComputedStyle(node)
    if (st.visibility === 'hidden' || st.display === 'none' || st.pointerEvents === 'none' || Number(st.opacity) === 0) continue
    if (b.left < box.r && b.right > box.l && b.top < box.b && b.bottom > box.t) { hit = true; break }
  }
  dodging.value = hit
}

function scheduleDodge() {
  if (dodgeRaf) return
  dodgeRaf = requestAnimationFrame(computeDodge)
}

// 路由切换：新页面会在 out-in 过渡后挂载，切后 60ms / 320ms 各检查一次
watch(() => route.fullPath, () => {
  setTimeout(scheduleDodge, 60)
  setTimeout(scheduleDodge, 320)
})

const LINES = [
  '嗨～我是小弹珠，每一片拨片我都会撞到哦！',
  '双击滑杆，可以恢复推荐值～',
  '按空格播放 / 暂停，按 R 重新开始。',
  '把歌词写长一点，我就多弹几下！',
  '片片必被撞，一个字都不会丢～',
  '喜欢的话，去 GitHub 点个 Star 吧 ⭐',
  '拖动时间轴上的小圆点，可以跳着听。',
  '换一换配色，说不定有惊喜～',
]

function onMove(e) {
  pending = e
  if (raf) return
  raf = requestAnimationFrame(() => {
    raf = 0
    if (!pending || !rootRef.value) return
    const rect = rootRef.value.getBoundingClientRect()
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.top / 2 + rect.height * 0.42
    const dx = pending.clientX - cx
    const dy = pending.clientY - cy
    const dist = Math.hypot(dx, dy) || 1
    const k = Math.min(1, dist / 220)
    lookX.value = (dx / dist) * k * 2.8
    lookY.value = (dy / dist) * k * 2.2
  })
}

function poke() {
  if (spinning.value) return
  spinning.value = true
  setMascotMood('happy', 1800)
  mascotSay(LINES[Math.floor(Math.random() * LINES.length)], 3000)
  clearTimeout(spinTimer)
  spinTimer = setTimeout(() => { spinning.value = false }, 700)
}

const mood = computed(() => mascotState.mood)
const bubbleOn = computed(() => !!mascotState.text)

onMounted(() => {
  window.addEventListener('pointermove', onMove, { passive: true })
  window.addEventListener('scroll', scheduleDodge, { passive: true, capture: true })
  window.addEventListener('resize', scheduleDodge, { passive: true })
  scheduleDodge()
  // 页面内容异步渲染（路由过渡 / 列表加载 / 编辑器就绪）：低频轮询兜底，开销可忽略
  dodgeTimer = setInterval(scheduleDodge, 450)
  setTimeout(scheduleDodge, 300)
})
onBeforeUnmount(() => {
  window.removeEventListener('pointermove', onMove)
  window.removeEventListener('scroll', scheduleDodge, { capture: true })
  window.removeEventListener('resize', scheduleDodge)
  cancelAnimationFrame(raf)
  cancelAnimationFrame(dodgeRaf)
  clearTimeout(spinTimer)
  clearInterval(dodgeTimer)
})
</script>

<template>
  <div class="mascot" :class="[mood, { spinning, dodge: dodging }]" :aria-hidden="dodging ? 'true' : undefined" aria-live="off">
    <Transition name="bubble">
      <div v-if="bubbleOn" class="mascot-bubble">{{ mascotState.text }}</div>
    </Transition>
    <button
      ref="rootRef"
      type="button"
      class="mascot-btn"
      aria-label="小弹珠：点我一下"
      title="点我一下"
      @click="poke"
    >
      <svg viewBox="0 0 96 104" width="76" height="82" aria-hidden="true">
        <defs>
          <radialGradient id="mascotBody" cx="34%" cy="28%" r="78%">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95" />
            <stop offset="34%" stop-color="#ffd3ec" stop-opacity="0.92" />
            <stop offset="68%" stop-color="#c3b2ff" stop-opacity="0.92" />
            <stop offset="100%" stop-color="#7f9dff" stop-opacity="0.95" />
          </radialGradient>
          <radialGradient id="mascotGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#ff8fc0" stop-opacity="0.45" />
            <stop offset="100%" stop-color="#ff8fc0" stop-opacity="0" />
          </radialGradient>
        </defs>
        <ellipse class="mascot-shadow" cx="48" cy="95" rx="22" ry="5" fill="rgba(6,4,16,0.42)" />
        <circle cx="48" cy="48" r="46" fill="url(#mascotGlow)" />
        <g class="mascot-ball">
          <circle cx="48" cy="46" r="33" fill="url(#mascotBody)" stroke="rgba(255,255,255,0.7)" stroke-width="1.6" />
          <path class="mascot-swirl" d="M25 56 C33 44 43 60 54 49 C61 42 68 45 72 39" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="2.4" stroke-linecap="round" />
          <ellipse cx="35" cy="28" rx="10.5" ry="5.6" fill="#ffffff" opacity="0.85" transform="rotate(-26 35 28)" />
          <circle cx="67" cy="33" r="3" fill="#ffffff" opacity="0.7" />

          <!-- 晕乎乎：蚊香眼 + 波浪嘴 -->
          <g v-if="mood === 'dizzy'" class="mascot-face">
            <path d="M33 44 a4 4 0 1 1 4 4 l-4 0 M59 44 a4 4 0 1 1 4 4 l-4 0" fill="none" stroke="#2a1f4d" stroke-width="2.6" stroke-linecap="round" />
            <path d="M41 63 q3.5 -3.5 7 0 t7 0" fill="none" stroke="#2a1f4d" stroke-width="2.6" stroke-linecap="round" />
          </g>
          <!-- 开心 / 兴奋：弯弯笑眼 -->
          <g v-else-if="mood === 'happy' || mood === 'excited'" class="mascot-face">
            <path d="M34 49 q5 -6 10 0 M54 49 q5 -6 10 0" fill="none" stroke="#2a1f4d" stroke-width="2.8" stroke-linecap="round" />
            <path d="M42 59 q6 8 12 0 z" fill="#2a1f4d" />
          </g>
          <!-- 平常：晶晶亮眼睛 + 微笑 -->
          <g v-else class="mascot-face">
            <g class="mascot-eyes" :transform="`translate(${lookX} ${lookY})`">
              <g class="eye left">
                <ellipse class="eye-open" cx="39" cy="47" rx="4.2" ry="5.6" fill="#2a1f4d" />
                <circle class="eye-glint" cx="37.6" cy="45" r="1.5" fill="#ffffff" />
              </g>
              <g class="eye right">
                <ellipse class="eye-open" cx="57" cy="47" rx="4.2" ry="5.6" fill="#2a1f4d" />
                <circle class="eye-glint" cx="55.6" cy="45" r="1.5" fill="#ffffff" />
              </g>
            </g>
            <path d="M43 59 q5 4.6 10 0" fill="none" stroke="#2a1f4d" stroke-width="2.6" stroke-linecap="round" />
          </g>
          <ellipse cx="29.5" cy="56" rx="4.6" ry="2.8" fill="#ff7eb6" opacity="0.55" />
          <ellipse cx="66.5" cy="56" rx="4.6" ry="2.8" fill="#ff7eb6" opacity="0.55" />
        </g>
      </svg>
    </button>
  </div>
</template>