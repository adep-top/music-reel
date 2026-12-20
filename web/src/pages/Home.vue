<script setup>
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { api } from '../api.js'
import { fmtDate } from '../ui.js'

const recent = ref([])

onMounted(async () => {
  try {
    const { videos } = await api.videos.list()
    if (videos?.length) recent.value = videos.slice(0, 4)
  } catch { /* 离线时静默 */ }
})
</script>

<template>
  <div class="hero">
    <h1>把音乐变成一支情绪卡片 MV</h1>
    <p>AI 生成或上传一段音乐，自动配上雾感毛玻璃歌词卡片与飘落粒子，导出竖屏成片。</p>
  </div>
  <div class="entry-grid">
    <RouterLink class="entry-card" :to="{ path: '/composer', query: { mode: 'ai' } }">
      <div class="icon">✨</div>
      <h3>提示词生成音乐</h3>
      <p>描述情绪与风格，AI 谱曲后再编排成片</p>
    </RouterLink>
    <RouterLink class="entry-card" :to="{ path: '/composer', query: { mode: 'upload' } }">
      <div class="icon">🎧</div>
      <h3>上传音乐成片</h3>
      <p>上传已有曲目与歌词，直接进入编排台</p>
    </RouterLink>
  </div>

  <template v-if="recent.length">
    <h3 style="margin:10px 0 14px">最近作品</h3>
    <div class="gallery-grid">
      <RouterLink v-for="v in recent" :key="v.id" class="g-card" :to="`/editor/${v.id}`">
        <div class="thumb">
          <img v-if="v.coverUrl" :src="v.coverUrl" :alt="v.title" />
          <div v-else style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:34px">🎵</div>
        </div>
        <div class="body">
          <p class="title">{{ v.title }}</p>
          <p class="meta">{{ v.status === 'exported' ? '已导出' : '草稿' }} · {{ fmtDate(v.updatedAt) }}</p>
        </div>
      </RouterLink>
    </div>
  </template>
</template>