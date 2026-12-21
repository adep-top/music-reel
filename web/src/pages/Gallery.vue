<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { api } from '../api.js'
import { fmtDate, toast } from '../ui.js'
import Icon from '../components/Icon.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import DraftThumb from '../components/DraftThumb.vue'
import { playableUrl, downloadMedia } from '../mediaSource.js'

const videos = ref([])
const error = ref('')
const loaded = ref(false)
const filter = ref('all')
const keyword = ref('')
const pendingDelete = ref(null)

const counts = computed(() => ({
  all: videos.value.length,
  exported: videos.value.filter((v) => v.status === 'exported').length,
  draft: videos.value.filter((v) => v.status !== 'exported').length,
}))

const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  return videos.value.filter((v) => {
    if (filter.value === 'exported' && v.status !== 'exported') return false
    if (filter.value === 'draft' && v.status === 'exported') return false
    if (kw && !String(v.title || '').toLowerCase().includes(kw)) return false
    return true
  })
})

async function load() {
  try {
    error.value = ''
    videos.value = (await api.videos.list()).videos || []
    // R3-01：分片上传的成片（resultParts）预先拼成 Blob URL 供悬停预览 / 下载
    for (const v of videos.value) if (v.resultParts) ensurePlayable(v)
  } catch (err) {
    error.value = err.message
  } finally {
    loaded.value = true
  }
}

// ---------- 分片成片：播放地址（Blob URL）与下载 ----------
const srcMap = reactive({})
const pending = new Map()
const downloading = ref('')
function videoSrc(v) {
  return v.resultParts ? (srcMap[v.id] || '') : (v.resultUrl || '')
}
async function ensurePlayable(v) {
  if (!v?.resultUrl) return ''
  if (!v.resultParts) return v.resultUrl
  if (srcMap[v.id]) return srcMap[v.id]
  if (!pending.has(v.id)) {
    pending.set(v.id, playableUrl(v.resultUrl, v.resultParts)
      .then((u) => { srcMap[v.id] = u; return u })
      .catch(() => '')
      .finally(() => pending.delete(v.id)))
  }
  return pending.get(v.id)
}
async function downloadVideo(v) {
  if (!v.resultParts) return
  downloading.value = v.id
  try {
    await downloadMedia(v.resultUrl, v.resultParts, downloadName(v))
  } catch (err) {
    toast(`下载失败：${err.message}`, 'error')
  } finally {
    downloading.value = ''
  }
}

function askRemove(v) {
  pendingDelete.value = v
}

async function confirmRemove() {
  const v = pendingDelete.value
  pendingDelete.value = null
  if (!v) return
  try {
    await api.videos.remove(v.id)
    toast('已删除作品', 'success')
    await load()
  } catch (err) {
    toast(err.message, 'error')
  }
}

function downloadName(v) {
  const mime = v.resultParts?.mime || ''
  return /mp4/i.test(mime) || /\.mp4(\?|$)/i.test(v.resultUrl || '') ? 'reel.mp4' : 'reel.webm'
}

// 悬停卡片时静音预播放成片，离开暂停并回到开头
async function hoverPlay(e, v) {
  const vid = e.currentTarget.querySelector('video')
  if (!vid) return
  if (v?.resultParts && !vid.getAttribute('src')) {
    const u = await ensurePlayable(v)
    if (u) vid.src = u
  }
  vid.play().catch(() => {})
}
function hoverStop(e) {
  const vid = e.currentTarget.querySelector('video')
  if (vid) { vid.pause(); try { vid.currentTime = 0 } catch { /* 忽略 */ } }
}

onMounted(load)
</script>

<template>
  <div class="page-root">
  <div class="page-head">
    <div>
      <h1>作品库</h1>
      <p>所有草稿与成片都在这里，点开任意一张卡片继续编排。</p>
    </div>
    <RouterLink class="btn primary" to="/composer"><Icon name="plus" :size="16" />新建作品</RouterLink>
  </div>

  <div v-if="error" class="panel error" style="padding:18px">
    <Icon name="alert" :size="16" style="vertical-align:-3px;margin-right:6px" />{{ error }}
  </div>

  <template v-else-if="loaded">
    <div v-if="videos.length" class="toolbar">
      <div class="seg sm">
        <button :class="{ active: filter === 'all' }" @click="filter = 'all'">全部 <span style="opacity:.6">{{ counts.all }}</span></button>
        <button :class="{ active: filter === 'exported' }" @click="filter = 'exported'">已导出 <span style="opacity:.6">{{ counts.exported }}</span></button>
        <button :class="{ active: filter === 'draft' }" @click="filter = 'draft'">草稿 <span style="opacity:.6">{{ counts.draft }}</span></button>
      </div>
      <div class="search-box">
        <Icon name="search" :size="15" />
        <input v-model="keyword" type="search" placeholder="搜索作品标题…" aria-label="搜索作品标题" />
      </div>
      <span class="toolbar-count">共 {{ filtered.length }} 个作品</span>
    </div>

    <!-- 空仓 -->
    <div v-if="!videos.length" class="panel empty-state">
      <div class="empty-ico"><Icon name="music" :size="30" /></div>
      <h3>还没有作品</h3>
      <p>去音乐台生成或上传一首歌，几分钟就能做出一支竖屏 MV。</p>
      <RouterLink class="btn primary" to="/composer"><Icon name="sparkles" :size="16" />去音乐台创作</RouterLink>
    </div>

    <!-- 搜索无结果 -->
    <div v-else-if="!filtered.length" class="panel empty-state">
      <div class="empty-ico"><Icon name="search" :size="28" /></div>
      <h3>没有匹配的作品</h3>
      <p>换个关键词，或者切回「全部」看看。</p>
      <button class="btn ghost" @click="keyword = ''; filter = 'all'">清除筛选</button>
    </div>

    <div v-else class="gallery-grid">
      <div v-for="v in filtered" :key="v.id" class="g-card">
        <div class="thumb" @mouseenter="hoverPlay($event, v)" @mouseleave="hoverStop">
          <video
            v-if="v.resultUrl"
            :src="videoSrc(v) || undefined"
            :poster="v.coverUrl || undefined"
            muted
            loop
            playsinline
            preload="metadata"
          ></video>
          <img v-else-if="v.coverUrl" :src="v.coverUrl" :alt="v.title" loading="lazy" />
          <DraftThumb v-else :video="v" />
          <span class="thumb-tag">
            <span class="badge" :class="{ exported: v.status === 'exported' }">{{ v.status === 'exported' ? '已导出' : '草稿' }}</span>
          </span>
          <span class="thumb-shade"></span>
          <RouterLink class="thumb-play" :to="`/editor/${v.id}`" aria-label="打开编排">
            <Icon name="play" :size="18" />
          </RouterLink>
        </div>
        <div class="body">
          <p class="title" :title="v.title">{{ v.title }}</p>
          <p class="meta"><Icon name="clock" :size="12" />{{ fmtDate(v.updatedAt) }}</p>
        </div>
        <div class="actions">
          <RouterLink class="btn" :to="`/editor/${v.id}`"><Icon name="edit" :size="13" />编辑</RouterLink>
          <button
            v-if="v.resultUrl && v.resultParts"
            class="btn"
            :disabled="downloading === v.id"
            @click="downloadVideo(v)"
          ><Icon name="download" :size="13" />{{ downloading === v.id ? '下载中…' : '下载' }}</button>
          <a
            v-else-if="v.resultUrl"
            class="btn"
            :href="v.resultUrl"
            :download="downloadName(v)"
            target="_blank"
          ><Icon name="download" :size="13" />下载</a>
          <button class="btn danger del" title="删除作品" @click="askRemove(v)"><Icon name="trash" :size="14" /></button>
        </div>
      </div>
    </div>
  </template>

  <ConfirmDialog
    :open="!!pendingDelete"
    title="删除这个作品？"
    :message="pendingDelete ? `「${pendingDelete.title}」删除后无法恢复。` : ''"
    confirm-text="删除"
    danger
    @confirm="confirmRemove"
    @cancel="pendingDelete = null"
  />
  </div>
</template>