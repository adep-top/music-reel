<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { api } from '../api.js'
import { fmtBytes, fmtDate, friendlyError, toast } from '../ui.js'
import Icon from '../components/Icon.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import DraftThumb from '../components/DraftThumb.vue'
import ShareDialog from '../components/ShareDialog.vue'
import { playableUrl, downloadMedia } from '../mediaSource.js'
import { trackFunnel } from '../funnel.js'

const videos = ref([])
const error = ref('')
const loaded = ref(false)
const retrying = ref(false)
const filter = ref('all')
const keyword = ref('')
const pendingDelete = ref(null)
// P2-83 批量管理：选中项只覆盖当前已加载的作品，切换筛选/搜索时自动收敛，避免隐藏项被误删
const batchMode = ref(false)
const selectedIds = ref([])
const pendingBatchDelete = ref(false)
const batchDeleting = ref(false)
const batchProgress = ref(null) // { done, total }
const batchResult = ref(null) // { deleted, failed, warnings }
const BATCH_CHUNK = 10
const shareFor = ref(null)
const shareOpen = ref(false)
// P2-68：游标分页状态（total 为服务端真实总数，不受已加载条数影响；无参数第一页向后兼容旧接口）
// total 缺失时保留 null：宁可整块不显示条数，也不把「服务端没给」伪装成「这就是全部」
const total = ref(null)
const hasMore = ref(false)
const nextCursor = ref('')
const loadingMore = ref(false)
const moreError = ref('')
// 删除后非阻塞警告：级联清理部分失败时如实提示，不写「已彻底清除 / 已清理」
const deleteWarnings = ref([])

function openShare(v) {
  shareFor.value = v
  shareOpen.value = true
  trackFunnel('share_open', v?.id || '')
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

// P2-83：批量选择与弹窗口径（选集始终按当前筛选可见项收敛）
const selectedInFilter = computed(() => (batchMode.value ? filtered.value.filter((v) => selectedIds.value.includes(v.id)) : []))
const allSelected = computed(() => filtered.value.length > 0 && filtered.value.every((v) => selectedIds.value.includes(v.id)))
const dialogOpen = computed(() => !!pendingDelete.value || pendingBatchDelete.value)
const dialogTitle = computed(() => (pendingBatchDelete.value ? `删除这 ${selectedInFilter.value.length} 个作品？` : '删除这个作品？'))
const dialogMessage = computed(() => {
  if (pendingBatchDelete.value) {
    const n = selectedInFilter.value.length
    return `已选 ${n} 个作品，删除后无法恢复，成片、封面与分享链接都会一并清除。`
  }
  return pendingDelete.value ? `「${pendingDelete.value.title}」删除后无法恢复，成片、封面与分享链接都会一并清除。` : ''
})
const batchProgressPct = computed(() => {
  const p = batchProgress.value
  return p && p.total > 0 ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0
})

function toggleSelect(id) {
  if (batchDeleting.value) return
  const i = selectedIds.value.indexOf(id)
  if (i >= 0) selectedIds.value.splice(i, 1)
  else selectedIds.value.push(id)
}
function toggleSelectAll() {
  if (batchDeleting.value) return
  if (allSelected.value) {
    const visible = new Set(filtered.value.map((v) => v.id))
    selectedIds.value = selectedIds.value.filter((id) => !visible.has(id))
  } else {
    selectedIds.value = [...new Set([...selectedIds.value, ...filtered.value.map((v) => v.id)])]
  }
}
function toggleBatchMode() {
  if (batchDeleting.value) return
  batchMode.value = !batchMode.value
  selectedIds.value = []
  batchResult.value = null
}
watch([filter, keyword], () => {
  if (!batchMode.value) return
  const visible = new Set(filtered.value.map((v) => v.id))
  selectedIds.value = selectedIds.value.filter((id) => visible.has(id))
})

function applyPage(res) {
  const list = res?.videos || []
  videos.value = list
  total.value = Number.isFinite(Number(res?.total)) ? Number(res.total) : null
  hasMore.value = !!res?.hasMore
  nextCursor.value = res?.nextCursor || ''
  if (batchMode.value) {
    const visible = new Set(list.map((v) => v.id))
    selectedIds.value = selectedIds.value.filter((id) => visible.has(id))
  }
}

// P2-68：条数 chip 语义——无筛选报服务端真实总数；筛选/搜索时同时给出命中数与总数，避免「1 张卡 + 共 32 个作品」的误导
const filterActive = computed(() => filter.value !== 'all' || !!keyword.value.trim())
// 未加载出来的条数（用于「还有 N 个没加载出来」的诚实提示）；total 缺失时为 null，不编数字
const remainingCount = computed(() => (total.value === null ? null : Math.max(0, total.value - videos.value.length)))
const countLabel = computed(() => {
  const n = total.value
  if (filterActive.value) {
    return n === null ? `筛选 ${filtered.value.length} 个` : `筛选 ${filtered.value.length} 个（共 ${n}）`
  }
  return n === null ? '' : `共 ${n} 个作品`
})

async function load() {
  if (retrying.value) return
  retrying.value = true
  moreError.value = ''
  try {
    error.value = ''
    const res = await api.videos.list()
    applyPage(res)
    // R5：直传单文件成片直接 <video src=resultUrl> 用平台存储直链流式播放（秒开，不拼 Blob、不预取字节）；
    // R4-02：旧分片成片（resultParts）不预取，只在悬停预览 / 点下载时按需组装，避免多条 28MB 成片一进作品库就并发拉整包
  } catch (err) {
    error.value = friendlyError(err)
  } finally {
    loaded.value = true
    retrying.value = false
  }
}

// P2-68：加载下一页（游标，禁 offset）；追加时按 id 去重。失败明确提示「还有未加载」并给重试，不把残缺列表当成全部。
async function loadMore() {
  if (loadingMore.value || !hasMore.value) return
  loadingMore.value = true
  moreError.value = ''
  try {
    const res = await api.videos.list({ cursor: nextCursor.value, limit: 50 })
    const incoming = res?.videos || []
    const seen = new Set(videos.value.map((v) => v.id))
    for (const v of incoming) {
      if (!seen.has(v.id)) videos.value.push(v)
    }
    total.value = Number.isFinite(Number(res?.total)) ? Number(res.total) : null
    hasMore.value = !!res?.hasMore
    nextCursor.value = res?.nextCursor || ''
  } catch (err) {
    moreError.value = friendlyError(err)
  } finally {
    loadingMore.value = false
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
function askBatchRemove() {
  if (!selectedInFilter.value.length || batchDeleting.value) return
  pendingBatchDelete.value = true
}
function onDialogCancel() {
  pendingDelete.value = null
  pendingBatchDelete.value = false
}
function onDialogConfirm() {
  if (pendingBatchDelete.value) {
    pendingBatchDelete.value = false
    confirmBatchRemove()
  } else {
    confirmRemove()
  }
}

async function confirmRemove() {
  const v = pendingDelete.value
  pendingDelete.value = null
  if (!v) return
  deleteWarnings.value = [] // 新一轮删除覆盖上一轮提示，避免旧 scope 残留
  try {
    const res = await api.videos.remove(v.id)
    const ws = Array.isArray(res?.warnings) ? res.warnings : []
    if (ws.length) {
      deleteWarnings.value = ws
      toast('作品已删除，部分关联数据清理失败，将在后台定期回收时处理', 'error')
    } else {
      toast('已删除作品', 'success')
    }
    await load()
  } catch (err) {
    toast(friendlyError(err), 'error')
  }
}

// P2-83 批量删除：10 条一批串行调用后端，逐批汇总真实 deleted / failed / warnings；
// 整批请求失败时该批全部记入 failed，绝不从 UI 移除（不假装删成功），末尾 load() 对齐服务端 total。
async function confirmBatchRemove() {
  const ids = selectedInFilter.value.map((v) => v.id)
  if (!ids.length || batchDeleting.value) return
  batchDeleting.value = true
  batchResult.value = null
  deleteWarnings.value = []
  const agg = { deleted: [], failed: [], warnings: [] }
  batchProgress.value = { done: 0, total: ids.length }
  try {
    for (let i = 0; i < ids.length; i += BATCH_CHUNK) {
      const chunk = ids.slice(i, i + BATCH_CHUNK)
      try {
        const res = await api.videos.batchDelete(chunk)
        agg.deleted.push(...(Array.isArray(res?.deleted) ? res.deleted : []))
        agg.failed.push(...(Array.isArray(res?.failed) ? res.failed : []))
        agg.warnings.push(...(Array.isArray(res?.warnings) ? res.warnings : []))
      } catch (err) {
        const msg = friendlyError(err)
        for (const id of chunk) agg.failed.push({ id, code: err?.code || 'BATCH_FAILED', message: msg })
      }
      batchProgress.value = { done: Math.min(ids.length, i + chunk.length), total: ids.length }
    }
    const removed = new Set(agg.deleted)
    if (removed.size) {
      videos.value = videos.value.filter((v) => !removed.has(v.id))
      if (total.value !== null) total.value = Math.max(0, total.value - removed.size)
      for (const id of removed) { delete srcMap[id]; delete loadingMap[id] }
      selectedIds.value = selectedIds.value.filter((id) => !removed.has(id))
    }
    batchResult.value = agg
    deleteWarnings.value = agg.warnings
    // 全部成功时与汇总卡同一步退出批量模式，避免「汇总已出、批量条仍在」的中间态
    if (!agg.failed.length) batchMode.value = false
    if (agg.failed.length) {
      toast(`已删除 ${agg.deleted.length} 个，${agg.failed.length} 个删除失败`, 'error')
    } else if (agg.warnings.length) {
      toast(`已删除 ${agg.deleted.length} 个作品，部分关联数据清理失败，将在后台定期回收时处理`, 'error')
    } else {
      toast(`已删除 ${agg.deleted.length} 个作品`, 'success')
    }
    await load()
  } finally {
    batchDeleting.value = false
    batchProgress.value = null
    if (batchResult.value && !batchResult.value.failed.length) batchMode.value = false
  }
}

const WARNING_SCOPE_LABEL = { layout: '布局缓存', share: '分享记录', storage: '存储文件' }
const deleteWarningText = computed(() => {
  const scopes = [...new Set(deleteWarnings.value.map((w) => WARNING_SCOPE_LABEL[w.scope] || w.scope))]
  return `作品已删除，部分关联数据（${scopes.join('、')}）清理失败，将在后台定期回收时处理。`
})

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
    <!-- P2-68：级联清理部分失败时如实告知（非阻塞、可关闭）；必须挂在 loaded 分支内，不能插在 error 与 loaded 之间打断 v-if/v-else-if 链 -->
    <div v-if="deleteWarnings.length" class="panel warn" style="padding:14px;margin-bottom:14px" role="status">
      <Icon name="alert" :size="16" style="vertical-align:-3px;margin-right:6px" />{{ deleteWarningText }}
      <button class="btn ghost" style="margin-left:12px" @click="deleteWarnings = []">知道了</button>
    </div>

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
      <span class="toolbar-count">{{ countLabel }}</span>
      <button
        class="btn sm"
        data-testid="batch-toggle"
        :class="{ active: batchMode }"
        :disabled="batchDeleting"
        @click="toggleBatchMode"
      ><Icon :name="batchMode ? 'x' : 'check'" :size="14" />{{ batchMode ? '退出批量' : '批量管理' }}</button>
    </div>

    <!-- P2-83 批量操作条：全选仅覆盖当前筛选已加载项，不静默扩大范围 -->
    <div v-if="batchMode" class="batch-bar" data-testid="batch-bar">
      <label class="batch-check">
        <input
          type="checkbox"
          data-testid="batch-select-all"
          :checked="allSelected"
          :disabled="batchDeleting || !filtered.length"
          @change="toggleSelectAll"
        />
        <span>全选当前筛选（{{ filtered.length }} 个）</span>
      </label>
      <span class="batch-count" data-testid="batch-selected-count">已选 {{ selectedInFilter.length }} 个</span>
      <span v-if="remainingCount" class="batch-hint">另有 {{ remainingCount }} 个未加载，可点「加载更多」后一并勾选</span>
      <div class="batch-actions">
        <button class="btn ghost sm" :disabled="batchDeleting || !selectedInFilter.length" @click="selectedIds = []">取消选择</button>
        <button
          class="btn danger-solid sm"
          data-testid="batch-delete-btn"
          :disabled="batchDeleting || !selectedInFilter.length"
          @click="askBatchRemove"
        >
          <Icon :name="batchDeleting ? 'loader' : 'trash'" :size="14" :class="{ spin: batchDeleting }" />
          {{ batchDeleting ? `正在删除 ${batchProgress?.done || 0}/${batchProgress?.total || 0}` : `删除所选${selectedInFilter.length ? ` (${selectedInFilter.length})` : ''}` }}
        </button>
      </div>
      <div v-if="batchDeleting" class="batch-progress" role="status">
        <i :style="{ width: batchProgressPct + '%' }"></i>
      </div>
    </div>

    <div
      v-if="batchResult && (batchResult.failed.length || batchResult.deleted.length)"
      class="panel batch-summary"
      :data-kind="batchResult.failed.length ? 'failed' : 'done'"
      role="status"
      data-testid="batch-summary"
    >
      <Icon :name="batchResult.failed.length ? 'alert' : 'check'" :size="15" style="vertical-align:-3px;margin-right:6px" />
      <template v-if="batchResult.failed.length">
        已删除 {{ batchResult.deleted.length }} 个作品，{{ batchResult.failed.length }} 个删除失败（可能已被移除或不属于当前账号），失败项仍保留在列表中，可重试。
      </template>
      <template v-else>已删除 {{ batchResult.deleted.length }} 个作品。</template>
      <button class="btn ghost sm" style="margin-left:12px" @click="batchResult = null">知道了</button>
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
      <div
        v-for="v in filtered"
        :key="v.id"
        class="g-card"
        :class="{ selecting: batchMode, selected: batchMode && selectedIds.includes(v.id) }"
        :data-testid="batchMode ? 'batch-card' : undefined"
        @click="batchMode && toggleSelect(v.id)"
      >
        <label v-if="batchMode" class="g-check" @click.stop>
          <input
            type="checkbox"
            :checked="selectedIds.includes(v.id)"
            :aria-label="`选择作品 ${v.title}`"
            @change="toggleSelect(v.id)"
          />
        </label>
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

    <div v-if="hasMore || moreError" class="gallery-more">
      <div v-if="moreError" class="panel error" style="padding:12px;margin-bottom:10px" role="alert">
        <Icon name="alert" :size="15" style="vertical-align:-3px;margin-right:6px" />{{ moreError }}<template v-if="remainingCount !== null">（还有 {{ remainingCount }} 个作品没加载出来）</template>
        <button class="btn ghost" style="margin-left:12px" @click="loadMore">重试加载剩余作品</button>
      </div>
      <button v-if="hasMore" class="btn ghost" :disabled="loadingMore" :aria-label="loadingMore ? '正在加载更多作品' : '加载更多作品'" @click="loadMore">
        {{ loadingMore ? '正在加载…' : '加载更多' }}
      </button>
    </div>
  </template>

  <ConfirmDialog
    :open="dialogOpen"
    :title="dialogTitle"
    :message="dialogMessage"
    confirm-text="删除"
    danger
    @confirm="onDialogConfirm"
    @cancel="onDialogCancel"
  />

  <ShareDialog :open="shareOpen" :video="shareFor" @close="shareOpen = false" />
  </div>
</template>

<style scoped>
.btn.active { border-color: rgba(255, 155, 200, 0.5); background: rgba(255, 155, 200, 0.14); color: #ffd5e8; }
.batch-bar {
  position: relative; display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  padding: 12px 14px; margin-bottom: 16px; overflow: hidden;
  border: 1px solid rgba(255, 155, 200, 0.28); border-radius: 16px;
  background: rgba(255, 155, 200, 0.06);
}
.batch-check { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; cursor: pointer; }
.batch-check input, .g-check input { width: 16px; height: 16px; accent-color: #ff8fbf; cursor: pointer; }
.batch-count { font-size: 13px; font-weight: 600; color: #ffd5e8; font-variant-numeric: tabular-nums; }
.batch-hint { font-size: 11.5px; color: var(--muted); }
.batch-actions { margin-left: auto; display: flex; gap: 8px; }
.batch-progress { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: rgba(255, 255, 255, 0.08); }
.batch-progress i { display: block; height: 100%; background: linear-gradient(90deg, #ff8fbf, #ffc19a); transition: width 0.25s ease; }
.batch-summary { padding: 12px 14px; margin-bottom: 14px; }
.batch-summary[data-kind="failed"] { border-color: rgba(255, 130, 150, 0.38); background: rgba(255, 130, 150, 0.08); color: #ffd0d8; }
.batch-summary[data-kind="done"] { border-color: rgba(155, 231, 196, 0.3); background: rgba(155, 231, 196, 0.07); color: #c8f3dd; }
.g-card.selecting { cursor: pointer; }
.g-card.selecting .thumb, .g-card.selecting .actions { pointer-events: none; }
.g-card.selecting .actions { opacity: 0.42; }
.g-card.selected { border-color: rgba(255, 155, 200, 0.65); box-shadow: 0 0 0 2px rgba(255, 155, 200, 0.18), var(--shadow); transform: translateY(-3px); }
.g-check {
  position: absolute; top: 10px; right: 10px; z-index: 4; width: 28px; height: 28px;
  display: grid; place-items: center; border-radius: 9px; cursor: pointer;
  background: rgba(10, 8, 22, 0.76); border: 1px solid var(--line-2);
}
@media (max-width: 760px) {
  .batch-actions { margin-left: 0; width: 100%; }
  .batch-actions .btn { flex: 1; }
}
</style>
