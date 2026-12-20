<script setup>
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { api } from '../api.js'
import { fmtDate, toast } from '../ui.js'

const videos = ref([])
const error = ref('')
const loaded = ref(false)

async function load() {
  try {
    error.value = ''
    videos.value = (await api.videos.list()).videos || []
  } catch (err) {
    error.value = err.message
  } finally {
    loaded.value = true
  }
}

async function remove(v) {
  if (!confirm(`确定删除「${v.title}」？`)) return
  try {
    await api.videos.remove(v.id)
    toast('已删除')
    await load()
  } catch (err) {
    toast(err.message)
  }
}

onMounted(load)
</script>

<template>
  <h2 style="margin:0 0 18px">作品库</h2>

  <div v-if="error" class="panel error">{{ error }}</div>

  <template v-else-if="loaded">
    <div v-if="!videos.length" class="panel" style="text-align:center;color:var(--muted)">
      还没有作品，<RouterLink to="/composer" style="color:var(--accent)">去音乐台创作 →</RouterLink>
    </div>

    <div v-else class="gallery-grid">
      <div v-for="v in videos" :key="v.id" class="g-card">
        <div class="thumb">
          <video v-if="v.resultUrl" :src="v.resultUrl" controls :muted="true" loop></video>
          <img v-else-if="v.coverUrl" :src="v.coverUrl" :alt="v.title" />
          <div v-else style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:34px">🎵</div>
        </div>
        <div class="body">
          <p class="title">{{ v.title }}</p>
          <p class="meta">
            <span class="badge" :class="{ exported: v.status === 'exported' }">{{ v.status === 'exported' ? '已导出' : '草稿' }}</span>
            · {{ fmtDate(v.updatedAt) }}
          </p>
        </div>
        <div class="actions">
          <RouterLink class="btn" :to="`/editor/${v.id}`">✏️ 编辑</RouterLink>
          <a v-if="v.resultUrl" class="btn" :href="v.resultUrl" download="reel.webm" target="_blank">⬇️ 下载</a>
          <button class="btn danger" @click="remove(v)">🗑 删除</button>
        </div>
      </div>
    </div>
  </template>
</template>