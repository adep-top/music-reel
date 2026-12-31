<script setup>
// E-26 创作者主页：集中展示当前访客主动公开的作品；服务端按访客隔离，只返回主动公开且成片可用的作品。
import { ref, onMounted } from 'vue'
import { api } from '../api.js'
import { toast } from '../ui.js'
import Icon from '../components/Icon.vue'
import { RouterLink } from 'vue-router'

const items = ref([])
const loading = ref(true)
const page = ref(1)
const total = ref(0)

async function load() {
  loading.value = true
  try {
    const limit = 12
    const r = await api.shares.publicWorks({ limit, offset: (page.value - 1) * limit })
    items.value = r.items || []
    total.value = r.total || 0
  } catch (err) {
    toast('加载公开作品失败', 'error')
    items.value = []
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="profile">
    <div class="head">
      <h1>我的公开作品</h1>
      <p class="dim">只展示你主动开启分享、且成片可用的作品；关闭分享或删除作品后立即不可见。</p>
      <RouterLink class="tpl-entry" to="/templates">
        <span class="tpl-entry-label">浏览模板市场</span>
        <span class="tpl-entry-sub">精选视觉模板 + 本机收藏，一键用模板创作新草稿</span>
      </RouterLink>
    </div>

    <div v-if="loading" class="state">加载中…</div>
    <div v-else-if="!items.length" class="state">还没有公开作品。导出成片后在纸墙点「分享」即可公开。</div>

    <div v-else class="grid">
      <RouterLink v-for="it in items" :key="it.code" :to="`/drop/${it.code}`" class="card">
        <img v-if="it.coverUrl" :src="it.coverUrl" :alt="it.title" loading="lazy" />
        <div v-else class="cover empty"><Icon name="image" :size="22" /></div>
        <div class="meta">
          <b>{{ it.title }}</b>
          <span class="dim">{{ it.durationMs ? Math.round(it.durationMs / 1000) + ' 秒' : '—' }}</span>
        </div>
      </RouterLink>
    </div>

    <div v-if="items.length && items.length >= 12" class="pager">
      <button class="btn ghost" :disabled="page <= 1" @click="page--; load()">上一页</button>
      <span class="dim">第 {{ page }} 页</span>
      <button class="btn ghost" :disabled="items.length < 12" @click="page++; load()">下一页</button>
    </div>
  </div>
</template>

<style scoped>
.profile { padding: 18px 16px 40px; }
.head h1 { font-size: 20px; margin-bottom: 6px; }
.head .dim { font-size: 12px; }
.state { padding: 40px 0; text-align: center; color: var(--muted); }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }
.card { display: block; border-radius: 14px; overflow: hidden; background: rgba(255,255,255,.05); text-decoration: none; color: inherit; }
.cover { aspect-ratio: 9 / 16; width: 100%; background: rgba(0,0,0,.25); display: grid; place-items: center; color: var(--muted); }
.cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.meta { padding: 10px 12px; display: flex; flex-direction: column; gap: 3px; }
.meta b { font-size: 13px; }
.meta .dim { font-size: 11px; }
.pager { margin-top: 22px; display: flex; align-items: center; justify-content: center; gap: 14px; }
.tpl-entry { display: inline-block; margin-top: 12px; padding: 8px 14px; border-radius: 999px; background: rgba(139,232,192,.12); border: 1px solid rgba(139,232,192,.4); color: var(--mint); text-decoration: none; }
.tpl-entry-label { font-size: 13px; font-weight: 600; margin-right: 8px; }
.tpl-entry-sub { font-size: 11px; color: var(--muted); }
</style>
