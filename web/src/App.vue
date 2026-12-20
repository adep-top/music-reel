<script setup>
import { RouterLink, RouterView } from 'vue-router'
import ToastHost from './components/ToastHost.vue'
import RepoStar from './components/RepoStar.vue'
import MarbleMascot from './components/MarbleMascot.vue'
</script>

<template>
  <!-- 极光背景：缓慢漂浮的柔光球 + 细微星点，纯 CSS 动画，不占主线程 -->
  <div class="bg-scene" aria-hidden="true">
    <i class="orb orb-a"></i>
    <i class="orb orb-b"></i>
    <i class="orb orb-c"></i>
    <i class="stars"></i>
    <i class="grain"></i>
  </div>

  <header class="topbar">
    <RouterLink class="brand" to="/">
      <span class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 40 40" width="34" height="34">
          <defs>
            <radialGradient id="brandMarble" cx="34%" cy="28%" r="76%">
              <stop offset="0%" stop-color="#fff" stop-opacity="0.95" />
              <stop offset="38%" stop-color="#ffc7e4" />
              <stop offset="72%" stop-color="#b8a4ff" />
              <stop offset="100%" stop-color="#7fc4ff" />
            </radialGradient>
          </defs>
          <circle cx="20" cy="20" r="13.5" fill="url(#brandMarble)" />
          <ellipse cx="15" cy="14.5" rx="4.2" ry="2.4" fill="#fff" opacity="0.85" transform="rotate(-28 15 14.5)" />
          <path d="M7 27 C13 21 20 33 28 24 C31 21 34 22 36 20" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="1.8" stroke-linecap="round" />
          <circle cx="30" cy="10" r="2.2" fill="#ffd7ec" />
        </svg>
      </span>
      <span class="brand-text">
        <span class="brand-name">Music Reel</span>
        <span class="brand-sub">音乐情绪卡片 MV</span>
      </span>
    </RouterLink>

    <div class="topbar-right">
      <nav class="nav" aria-label="主导航">
        <RouterLink to="/" exact-active-class="active">
          <span class="nav-dot"></span>首页
        </RouterLink>
        <RouterLink to="/composer" active-class="active">
          <span class="nav-dot"></span>音乐台
        </RouterLink>
        <RouterLink to="/gallery" active-class="active">
          <span class="nav-dot"></span>作品库
        </RouterLink>
      </nav>
      <RepoStar />
    </div>
  </header>

  <main class="page">
    <!-- 以完整路径为 key：同一页面间切换参数（如 /editor/A → /editor/B）时重建组件，等价旧版 hashchange 整页重挂载 -->
    <RouterView v-slot="{ Component, route }">
      <Transition name="page" mode="out-in">
        <component :is="Component" v-bind="route.params" :key="route.fullPath" />
      </Transition>
    </RouterView>
  </main>

  <footer class="footer">
    <span class="footer-brand">Music Reel</span>
    <span>© 2026 云驿柯站</span>
    <span>由 adep 驱动 · <a href="https://github.com/adep-top/music-reel" target="_blank" rel="noopener noreferrer">源码已开源</a></span>
  </footer>

  <ToastHost />
  <MarbleMascot />
</template>