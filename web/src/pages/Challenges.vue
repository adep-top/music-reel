<script setup>
// E-29 每周主题挑战：展示当前主题与近期主题；访客投稿一个主动公开作品参与（不自动公开草稿）。
import { ref, onMounted } from 'vue'
import { api } from '../api.js'
import { toast } from '../ui.js'
import Icon from '../components/Icon.vue'
import { RouterLink } from 'vue-router'

const current = ref(null)
const recent = ref([])
const submissions = ref([])
const loading = ref(true)
const myWorks = ref([])
const pickerOpen = ref(false)
const submitting = ref(false)

async function load() {
  loading.value = true
  try {
    const r = await api.challenges.list()
    current.value = r.current || null
    recent.value = r.recent || []
    if (current.value) await loadSubmissions(current.value.id)
  } catch (err) {
    toast('加载主题挑战失败', 'error')
  } finally {
    loading.value = false
  }
}

async function loadSubmissions(themeId) {
  try {
    const r = await api.challenges.submissions(themeId)
    submissions.value = r.items || []
  } catch {
    submissions.value = []
  }
}

async function openPicker() {
  pickerOpen.value = true
  try {
    const r = await api.shares.publicWorks({ limit: 24, offset: 0 })
    myWorks.value = r.items || []
    if (!myWorks.value.length) toast('还没有公开作品，导出成片后开启分享即可投稿', 'info')
  } catch {
    myWorks.value = []
  }
}

async function submit(code) {
  submitting.value = true
  try {
    await api.challenges.submit(current.value.id, code)
    toast('投稿成功，感谢参与', 'success')
    pickerOpen.value = false
    await loadSubmissions(current.value.id)
  } catch (err) {
    toast(err?.message || '投稿失败，请确认作品已公开分享', 'error')
  } finally {
    submitting.value = false
  }
}

function fmtWindow(t) {
  const d = (ts) => new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  return `${d(t.startAt)} – ${d(t.endAt)}`
}

onMounted(load)
</script>

<template>
  <div class="challenges">
    <div class="head">
      <h1>每周主题挑战</h1>
      <p class="dim">围绕同一种场景或材质创作；投稿基于你主动公开的作品，不自动公开任何草稿。</p>
    </div>

    <div v-if="loading" class="state">加载中…</div>

    <template v-else>
      <div v-if="current" class="theme-card">
        <div class="theme-cover" :style="current.coverUrl ? { backgroundImage: `url(${current.coverUrl})` } : {}">
          <span v-if="!current.coverUrl" class="cover-empty"><Icon name="image" :size="22" /></span>
          <span class="theme-badge">进行中</span>
        </div>
        <div class="theme-body">
          <div class="theme-tags">
            <span v-if="current.scene" class="tag">{{ current.scene }}</span>
            <span class="tag time">{{ fmtWindow(current) }}</span>
          </div>
          <h2>{{ current.title }}</h2>
          <p v-if="current.description" class="dim desc">{{ current.description }}</p>
          <div class="actions">
            <button class="btn primary" :disabled="submitting" @click="openPicker">投稿我的公开作品</button>
            <span class="dim count">已收到 {{ submissions.length }} 件投稿</span>
          </div>
        </div>
      </div>
      <div v-else class="state">当前没有进行中的主题挑战，敬请期待。</div>

      <div v-if="submissions.length" class="sub-list">
        <div class="sub-head">本届投稿</div>
        <div class="sub-grid">
          <RouterLink v-for="s in submissions" :key="s.code" :to="`/api/share/${s.code}`" target="_blank" class="sub-card">
            <img v-if="s.coverUrl" :src="s.coverUrl" :alt="s.title" loading="lazy" />
            <div v-else class="cover empty"><Icon name="image" :size="18" /></div>
            <div class="meta"><b>{{ s.title }}</b></div>
          </RouterLink>
        </div>
      </div>

      <div v-if="recent.length" class="recent">
        <div class="sub-head">往期主题</div>
        <div class="recent-list">
          <div v-for="t in recent.filter((x) => x.id !== current?.id)" :key="t.id" class="recent-item" :class="{ open: t.open }">
            <b>{{ t.title }}</b>
            <span class="dim">{{ t.open ? '进行中' : '已结束' }}{{ t.scene ? ' · ' + t.scene : '' }}</span>
          </div>
        </div>
      </div>
    </template>

    <div v-if="pickerOpen" class="picker-mask" @click.self="pickerOpen = false">
      <div class="picker">
        <div class="picker-head">
          <b>选择要投稿的公开作品</b>
          <button class="icon-btn" aria-label="关闭" @click="pickerOpen = false">✕</button>
        </div>
        <div v-if="!myWorks.length" class="state">还没有公开作品。先到「我的公开」导出成片并开启分享。</div>
        <div v-else class="picker-grid">
          <button v-for="w in myWorks" :key="w.code" class="picker-card" :disabled="submitting" @click="submit(w.code)">
            <img v-if="w.coverUrl" :src="w.coverUrl" :alt="w.title" loading="lazy" />
            <div v-else class="cover empty"><Icon name="image" :size="18" /></div>
            <div class="meta"><b>{{ w.title }}</b></div>
          </button>
        </div>
        <RouterLink class="btn ghost picker-link" to="/profile">去「我的公开」管理作品</RouterLink>
      </div>
    </div>
  </div>
</template>

<style scoped>
.challenges { padding: 18px 16px 40px; }
.head h1 { font-size: 20px; margin-bottom: 6px; }
.head .dim { font-size: 12px; }
.state { padding: 40px 0; text-align: center; color: var(--muted); }
.theme-card { display: grid; grid-template-columns: 168px 1fr; gap: 16px; border-radius: 16px; overflow: hidden; background: rgba(255,255,255,.05); border: 1px solid var(--line); margin-bottom: 24px; }
.theme-cover { position: relative; aspect-ratio: 9 / 16; background: rgba(0,0,0,.3) center/cover no-repeat; display: grid; place-items: center; color: var(--muted); }
.cover-empty { font-size: 22px; }
.theme-badge { position: absolute; top: 10px; left: 10px; font-size: 11px; padding: 3px 8px; border-radius: 999px; background: rgba(139,232,192,.16); color: var(--mint); border: 1px solid rgba(139,232,192,.4); }
.theme-body { padding: 16px 16px 16px 0; }
.theme-tags { display: flex; gap: 8px; margin-bottom: 8px; }
.tag { font-size: 11px; padding: 3px 9px; border-radius: 999px; background: rgba(255,255,255,.07); color: var(--text-2); }
.tag.time { color: var(--muted); }
.theme-body h2 { font-size: 18px; margin-bottom: 6px; }
.desc { font-size: 12.5px; line-height: 1.6; margin-bottom: 14px; }
.actions { display: flex; align-items: center; gap: 14px; }
.count { font-size: 12px; }
.sub-list { margin-bottom: 26px; }
.sub-head { font-size: 13px; color: var(--text-2); margin-bottom: 10px; }
.sub-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 10px; }
.sub-card { display: block; border-radius: 12px; overflow: hidden; background: rgba(255,255,255,.05); text-decoration: none; color: inherit; }
.cover { aspect-ratio: 9 / 16; width: 100%; background: rgba(0,0,0,.25); display: grid; place-items: center; color: var(--muted); }
.cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.meta { padding: 8px 10px; }
.meta b { font-size: 12px; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.recent-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; }
.recent-item { padding: 12px 14px; border-radius: 12px; background: rgba(255,255,255,.04); border: 1px solid var(--line); display: flex; flex-direction: column; gap: 4px; }
.recent-item.open { border-color: rgba(139,232,192,.4); }
.recent-item b { font-size: 13px; }
.recent-item .dim { font-size: 11px; }
.picker-mask { position: fixed; inset: 0; background: rgba(0,0,0,.55); display: grid; place-items: center; padding: 20px; z-index: 60; }
.picker { width: min(680px, 100%); max-height: 82vh; overflow: auto; border-radius: 16px; background: var(--panel, #1a1524); border: 1px solid var(--line); padding: 16px; }
.picker-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.icon-btn { background: none; border: 0; color: var(--muted); font-size: 16px; cursor: pointer; padding: 4px 8px; }
.picker-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 10px; }
.picker-card { border-radius: 12px; overflow: hidden; background: rgba(255,255,255,.05); border: 1px solid var(--line); cursor: pointer; padding: 0; color: inherit; text-align: left; }
.picker-card:disabled { opacity: .6; }
.picker-link { display: block; text-align: center; margin-top: 14px; }
@media (max-width: 560px) { .theme-card { grid-template-columns: 1fr; } .theme-body { padding: 14px; } }
</style>
