<script setup>
import { RouterLink, RouterView } from 'vue-router'
import ToastHost from './components/ToastHost.vue'
</script>

<template>
  <header class="topbar">
    <RouterLink class="brand" to="/">🎵 Music Reel</RouterLink>
    <nav class="nav">
      <RouterLink to="/">首页</RouterLink>
      <RouterLink to="/composer">音乐台</RouterLink>
      <RouterLink to="/gallery">作品库</RouterLink>
    </nav>
  </header>
  <main class="page">
    <!-- 以完整路径为 key：同一页面间切换参数（如 /editor/A → /editor/B）时重建组件，等价旧版 hashchange 整页重挂载 -->
    <RouterView :key="$route.fullPath" />
  </main>
  <footer class="footer">
    <span>© 2026 云驿柯站</span>
    <span>由 adep 驱动 · 源码已开源</span>
  </footer>
  <ToastHost />
</template>