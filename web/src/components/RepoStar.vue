<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const REPO_URL = 'https://github.com/adep-top/music-reel'
// 同源云函数代理（服务端 KV 缓存 6h），不再让每个访客浏览器直连 api.github.com（匿名限流 60 次/时/IP → 403 报错）
const REPO_API = '/api/repo'
const REPO_STARS_CACHE = 'musicreel.repo.stars.v1'
const REPO_STARS_TTL = 6 * 60 * 60 * 1000

const repoStars = ref(null)
const repoStarsText = computed(() => {
  const n = repoStars.value
  if (typeof n !== 'number') return ''
  if (n < 1000) return String(n)
  return `${(n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, '')}k`
})

async function loadRepoStars() {
  try {
    const cached = JSON.parse(localStorage.getItem(REPO_STARS_CACHE) || 'null')
    if (cached && typeof cached.count === 'number' && Date.now() - cached.at < REPO_STARS_TTL) {
      repoStars.value = cached.count
      return
    }
  } catch { /* 缓存坏了按未命中处理 */ }
  try {
    const resp = await fetch(REPO_API, { headers: { accept: 'application/vnd.github+json' } })
    if (!resp.ok) return
    const data = await resp.json()
    if (typeof data?.stars === 'number') {
      repoStars.value = data.stars
      try { localStorage.setItem(REPO_STARS_CACHE, JSON.stringify({ count: data.stars, at: Date.now() })) } catch { /* 忽略 */ }
    }
  } catch { /* 无网络 / 上游不可达：保持隐藏 */ }
}

// P2-65：触屏没有 hover，点胶囊展开浮层一次（不跳转）；浮层内「去 GitHub」链接才跳转。
// 桌面 hover / focus-within 出浮层的既有行为保留；点击外部收起，Escape 收起。
const expanded = ref(false)
const wrapEl = ref(null)

function onToggle(e) {
  expanded.value = !expanded.value
  // 收起时移出焦点：否则 :focus-within 会一直把浮层撑住（触屏第二次 tap 后仍可见）。
  if (!expanded.value) e.currentTarget.blur()
}
function onTriggerKeydown(e) {
  if (e.key === 'Escape') {
    expanded.value = false
    // 失焦后 focus-within 才释放浮层；否则按 Esc 后焦点仍在触发元素上，浮层不会收起。
    e.currentTarget.blur()
  }
}
function onDocPointerDown(e) {
  if (wrapEl.value && !wrapEl.value.contains(e.target)) expanded.value = false
}

onMounted(() => {
  loadRepoStars()
  document.addEventListener('pointerdown', onDocPointerDown, true)
})
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocPointerDown, true))
</script>

<template>
  <span class="repo-wrap" ref="wrapEl">
    <button
      type="button"
      class="repo-link"
      :aria-expanded="String(expanded)"
      aria-controls="repo-tip"
      aria-describedby="repo-tip"
      :aria-label="repoStarsText ? `GitHub 开源仓库（${repoStarsText} 个 Star）` : 'GitHub 开源仓库'"
      @click="onToggle"
      @keydown.esc="onTriggerKeydown"
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" /></svg>
      <span class="repo-link-text">开源</span>
      <span v-if="repoStarsText" class="repo-stars">
        <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path fill="currentColor" d="M8 1.6l1.9 3.85 4.25.62-3.08 3 .73 4.23L8 11.3l-3.8 2-.73-4.23-3.08-3 4.25-.62L8 1.6Z" /></svg>
        {{ repoStarsText }}
      </span>
    </button>
    <span class="repo-tip" :class="{ open: expanded }" id="repo-tip" role="tooltip">
      <strong>喜欢就点个 Star ⭐</strong>
      <span v-if="repoStars === 0">还没有人点 Star，欢迎你来做第一个。</span>
      <span v-else-if="repoStarsText">已有 {{ repoStarsText }} 个 Star。</span>
      <span>如果 Music Reel 帮到了你，去 GitHub 点一下 Star，给作者一点继续维护的动力。</span>
      <a class="repo-go" :href="REPO_URL" target="_blank" rel="noopener noreferrer">去 GitHub 点 Star</a>
    </span>
  </span>
</template>

<style scoped>
.repo-wrap { position: relative; display: inline-flex; align-items: center; }
.repo-link { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
  border-radius: 999px; border: 1px solid var(--line); background: var(--panel-2);
  color: #c9d4df; font-size: 12px; line-height: 1.4; white-space: nowrap;
  text-decoration: none; cursor: pointer; font: inherit;
  transition: color .15s, border-color .15s, background .15s; }
.repo-link:hover { color: #fff; border-color: #4f8cff; background: rgba(79,140,255,.14); text-decoration: none; }
.repo-stars { display: inline-flex; align-items: center; gap: 3px; margin-left: 5px;
  padding-left: 7px; border-left: 1px solid var(--line); color: #f0c674;
  font-variant-numeric: tabular-nums; }
.repo-tip { position: absolute; top: calc(100% + 8px); right: 0; z-index: 40;
  display: flex; flex-direction: column; gap: 3px; width: 230px; padding: 10px 12px;
  border-radius: 10px; border: 1px solid var(--line); background: #1e1a30;
  box-shadow: 0 12px 30px rgba(0,0,0,.45);
  font-size: 12px; line-height: 1.55; text-align: left;
  opacity: 0; pointer-events: none; transform: translateY(-4px);
  transition: opacity .15s, transform .15s; }
.repo-wrap:focus-within .repo-tip, .repo-tip.open { opacity: 1; transform: translateY(0); pointer-events: auto; }
.repo-tip strong { color: #f0c674; font-size: 12px; }
.repo-tip span { color: #ccd6e0; font-weight: 400; }
.repo-go { margin-top: 3px; color: #8fb8ff; text-decoration: underline; text-underline-offset: 3px; }
/* P2-65 残留收口：触屏第二次 tap 收起后，`:hover` 会在触摸目标上粘滞，导致浮层靠 hover 仍可见。
   hover 显隐只在真正有指针悬停能力的设备（桌面）生效；触屏走 expanded 状态 + focus-within。 */
@media (hover: hover) {
  .repo-wrap:hover .repo-tip { opacity: 1; transform: translateY(0); pointer-events: auto; }
}
@media (max-width: 560px) {
  .repo-link { padding: 5px; gap: 0; }
  .repo-link-text { display: none; }
}
</style>
