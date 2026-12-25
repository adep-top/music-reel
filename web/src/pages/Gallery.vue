<script setup>
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { api } from '../api.js'
import { fmtBytes, fmtDate, friendlyError, toast } from '../ui.js'
import Icon from '../components/Icon.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import DraftThumb from '../components/DraftThumb.vue'
import ShareDialog from '../components/ShareDialog.vue'
import { playableUrl, downloadMedia } from '../mediaSource.js'

const videos = ref([])
const error = ref('')
const loaded = ref(false)
const retrying = ref(false)
const filter = ref('all')
const keyword = ref('')
const pendingDelete = ref(null)
const shareFor = ref(null)
const shareOpen = ref(false)

function openShare(v) {
  shareFor.value = v
  shareOpen.value = true
}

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
  if (retrying.value) return
  retrying.value = true
  try {
    error.value = ''
    videos.value = (await api.videos.list()).videos || []
    // R5：直传单文件成片直接 <video src=resultUrl> 用平台存储直链流式播放（秒开，不拼 Blob、不预取字节）；
    // R4-02：旧分片成片（resultParts）不预取，只在悬停预览 / 点下载时按需组装，避免多条 28MB 成片一进作品库就并发拉整包
  } catch (err) {
    error.value = friendlyError(err)
  } finally {
    loaded.value = true
    retrying.value = false
  }
}

// ---------- 成片播放地址与下载进度（R4-02 / R4-05 / R5） ----------
// 直传单文件（无 resultParts）：<video src=直链> 直接流式播放；旧分片记录悬停时懒组装 Blob URL（期间显示「正在加载成片…」）
const srcMap = reactive({})
const loadingMap = reactive({}) // 悬停触发组装后卡片显示「正在加载成片…」，避免弱网下 80s+ 毫无反馈
const pending = new Map()
const hoverId = ref('')
const downloading = ref('')
const dlProgress = reactive({ id: '', pct: 0, parts: 0, totalParts: 0, bytes: 0 })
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
      .finally(() => pending.delete(v.id)))
  }
  return pending.get(v.id)
}
function downloadLabel(v) {
  if (downloading.value !== v.id) return '下载'
  return dlProgress.pct > 0 ? `下载中 ${dlProgress.pct}%` : '下载中…'
}
function downloadTitle(v) {
  if (downloading.value !== v.id) return '下载成片'
  if (dlProgress.totalParts > 1 && dlProgress.parts) return `已取回 ${dlProgress.parts}/${dlProgress.totalParts} 片 · ${fmtBytes(dlProgress.bytes)}`
  if (dlProgress.bytes) return `已下载 ${dlProgress.pct}% · ${fmtBytes(dlProgress.bytes)}`
  return '正在准备下载…'
}
// R5：单文件直链成片与分片成片统一走 downloadMedia —— 单文件 fetch(直链)（平台存储已带 CORS）→ Blob 保存；
// 旧分片记录按片组装 Blob。两者都回报进度（单文件按字节百分比，分片按已取回片数百分比）。
async function downloadVideo(v) {
  if (!v.resultUrl) return
  downloading.value = v.id
  Object.assign(dlProgress, { id: v.id, pct: 0, parts: 0, totalParts: v.resultParts?.urls?.length || 0, bytes: 0 })
  try {
    await downloadMedia(v.resultUrl, v.resultParts || null, downloadName(v), (prog) => {
      if (dlProgress.id !== v.id) return
      const total = Math.max(1, Number(prog?.total) || 1)
      const done = Math.min(total, Number(prog?.done) || 0)
      dlProgress.parts = dlProgress.totalParts > 1 ? done : 0
      dlProgress.bytes = Number(prog?.bytes) || 0
      if (prog?.complete) dlProgress.pct = 100
      else if (typeof prog?.pct === 'number' && Number.isFinite(prog.pct)) dlProgress.pct = Math.min(99, prog.pct)
      else dlProgress.pct = Math.min(99, Math.round((done / total) * 100))
    })
  } catch (err) {
    toast(`下载失败：${friendlyError(err)}`, 'error')
  } finally {
    downloading.value = ''
    dlProgress.id = ''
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
    toast(friendlyError(err), 'error')
  }
}

function downloadName(v) {
  const mime = v.resultParts?.mime || ''
  return /mp4/i.test(mime) || /\.mp4(\?|$)/i.test(v.resultUrl || '') ? 'reel.mp4' : 'reel.webm'
}

// R4-02：悬停卡片时才按需组装分片成片（loadingMap 显示「正在加载成片…」），离开暂停并回到开头
async function hoverPlay(e, v) {
  const vid = e.currentTarget.querySelector('video')
  if (!vid) return
  hoverId.value = v.id
  if (v?.resultParts && !vid.getAttribute('src')) {
    loadingMap[v.id] = true
    try {
      await ensurePlayable(v)
      await nextTick()
    } catch (err) {
      toast(`成片加载失败：${friendlyError(err)}`, 'error')
      return
    } finally {
      delete loadingMap[v.id]
    }
    // 组装耗时较长：鼠标已移开就不自动播放（字节已进缓存，下次悬停即播）
    if (hoverId.value !== v.id) return
  }
  vid.play().catch(() => {})
}
function hoverStop(e) {
  hoverId.value = ''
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
    <button
      class="btn ghost"
      style="margin-left:12px"
      :disabled="retrying"
      :aria-label="retrying ? '正在重新加载作品' : '重试加载作品'"
      @click="load"
    >{{ retrying ? '正在重试…' : '重试' }}</button>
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
          <!-- R4-02：悬停后才按需取回分片成片，期间给出轻量加载反馈 -->
          <span v-if="loadingMap[v.id]" class="thumb-loading" role="status"><i class="thumb-spin"></i>正在加载成片…</span>
          <RouterLink class="thumb-play" :to="`/drop/${v.id}`" aria-label="打开编排">
            <Icon name="play" :size="18" />
          </RouterLink>
        </div>
        <div class="body">
          <p class="title" :title="v.title">{{ v.title }}</p>
          <p class="meta"><Icon name="clock" :size="12" />{{ fmtDate(v.updatedAt) }}</p>
        </div>
        <div class="actions">
          <RouterLink class="btn" :to="`/drop/${v.id}`"><Icon name="edit" :size="13" />编排</RouterLink>
          <button
            v-if="v.resultUrl"
            class="btn"
            :disabled="downloading === v.id"
            :title="downloadTitle(v)"
            :aria-label="downloading === v.id ? downloadTitle(v) : '下载成片'"
            @click="downloadVideo(v)"
          ><Icon :name="downloading === v.id ? 'loader' : 'download'" :size="13" :class="{ spin: downloading === v.id }" />{{ downloadLabel(v) }}</button>
          <button
            v-if="v.resultUrl"
            class="btn"
            title="分享这支 MV"
            @click="openShare(v)"
          ><Icon name="share" :size="13" />分享</button>
          <button class="btn danger del" title="删除作品" @click="askRemove(v)"><Icon name="trash" :size="14" /></button>
        </div>
      </div>
    </div>
  </template>

  <ConfirmDialog
    :open="!!pendingDelete"
    title="删除这个作品？"
    :message="pendingDelete ? `「${pendingDelete.title}」删除后无法恢复，成片、封面与分享链接都会一并清除。` : ''"
    confirm-text="删除"
    danger
    @confirm="confirmRemove"
    @cancel="pendingDelete = null"
  />

  <ShareDialog :open="shareOpen" :video="shareFor" @close="shareOpen = false" />
  </div>
</template>