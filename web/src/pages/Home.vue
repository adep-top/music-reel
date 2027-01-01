<script setup>
import { onMounted, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { api } from '../api.js'
import { fmtDate, friendlyError, toast } from '../ui.js'
import { openDemoProject } from '../demo.js'
import { trackFunnel } from '../funnel.js'
import Icon from '../components/Icon.vue'
import DraftThumb from '../components/DraftThumb.vue'

const router = useRouter()
const recent = ref([])
const demoBusy = ref(false)
const TILES = ['月', '光', '落', '下', '旧', '窗', '台']

// 一键体验：创建（或复用）内置「弹珠落片 · 霜玻风铃」示例作品，直接进入编排台跑通全流程
async function tryDemo() {
  if (demoBusy.value) return
  demoBusy.value = true
  try {
    const id = await openDemoProject()
    trackFunnel('demo_open', id)
    router.push(`/drop/${id}`)
  } catch (err) {
    toast(`载入示例作品失败：${friendlyError(err)}`, 'error')
  } finally {
    demoBusy.value = false
  }
}

// 卡片跟随鼠标的柔光高光（纯视觉，不触发重排）
function onCardMove(e) {
  const el = e.currentTarget
  const r = el.getBoundingClientRect()
  el.style.setProperty('--mx', `${e.clientX - r.left}px`)
  el.style.setProperty('--my', `${e.clientY - r.top}px`)
}

onMounted(async () => {
  try {
    const { videos } = await api.videos.list()
    if (videos?.length) recent.value = videos.slice(0, 4)
  } catch { /* 离线时静默 */ }
})
</script>

<template>
  <div class="page-root">
  <section class="hero-wrap">
    <div class="hero-copy">
      <span class="eyebrow"><i class="pulse-dot"></i>全新模板 <b>弹珠落片 · 霜玻风铃</b> 已上线</span>
      <h1>把音乐，变成一支<br /><em>有情绪的</em>卡片 MV</h1>
      <p>上传一首歌，让弹珠逐字撞响墙上的玻璃拨片——每个字都被撞到，原声之外只有瓷片叮当。或者用提示词生成音乐，再编排成竖屏成片。</p>
      <div class="hero-cta">
        <button type="button" class="btn primary" :disabled="demoBusy" @click="tryDemo">
          <Icon :name="demoBusy ? 'loader' : 'play'" :size="17" :class="{ spin: demoBusy }" />{{ demoBusy ? '正在准备示例…' : '一键体验示例作品' }}
        </button>
        <RouterLink class="btn ghost" :to="{ path: '/composer', query: { mode: 'upload' } }">
          <Icon name="upload" :size="17" />上传音乐，开始创作
        </RouterLink>
        <RouterLink class="btn ghost" :to="{ path: '/composer', query: { mode: 'ai' } }">
          <Icon name="sparkles" :size="17" />用提示词生成音乐
        </RouterLink>
      </div>
      <div class="hero-meta">
        <span><Icon name="layers" :size="14" />10 种视觉模板</span>
        <span><Icon name="palette" :size="14" />4 套配色主题</span>
        <span><Icon name="film" :size="14" />1080×1920 竖屏导出</span>
      </div>
    </div>

    <div class="hero-visual" aria-hidden="true">
      <div class="phone-mock">
        <div class="phone-screen">
          <div class="mock-tiles">
            <span
              v-for="(ch, i) in TILES"
              :key="i"
              class="mock-tile"
              :class="{ lit: i === 1 || i === 4, c2: i === 4 }"
            >{{ ch }}</span>
          </div>
          <span class="mock-marble"></span>
          <i class="mock-spark s1"></i>
          <i class="mock-spark s2"></i>
          <i class="mock-spark s3"></i>
          <div class="mock-caption">月光落在旧窗台</div>
          <div class="mock-sub">MUSIC REEL · 09:16</div>
        </div>
      </div>
      <div class="float-chip c1"><i class="dot" style="background:#8be8c0;box-shadow:0 0 8px #8be8c0"></i>36 / 36 片全命中</div>
      <div class="float-chip c2"><Icon name="music" :size="14" style="color:#ff9bc8" />原声 + 瓷片叮当</div>
      <div class="float-chip c3"><Icon name="sparkles" :size="14" style="color:#ffd08a" />弹簧击退回弹</div>
    </div>
  </section>

  <div class="entry-grid">
    <RouterLink
      class="entry-card"
      :to="{ path: '/composer', query: { mode: 'ai' } }"
      @mousemove="onCardMove"
    >
      <div class="entry-left">
        <span class="entry-icon ai"><Icon name="sparkles" :size="24" /></span>
        <div>
          <h3>提示词生成音乐</h3>
          <p>描述情绪与风格，AI 谱曲后再编排成片</p>
        </div>
      </div>
      <span class="entry-arrow"><Icon name="arrowRight" :size="17" /></span>
    </RouterLink>
    <RouterLink
      class="entry-card"
      :to="{ path: '/composer', query: { mode: 'upload' } }"
      @mousemove="onCardMove"
    >
      <div class="entry-left">
        <span class="entry-icon up"><Icon name="upload" :size="23" /></span>
        <div>
          <h3>上传音乐成片</h3>
          <p>上传已有曲目与歌词，直接进入编排台</p>
        </div>
      </div>
      <span class="entry-arrow"><Icon name="arrowRight" :size="17" /></span>
    </RouterLink>
  </div>

  <div class="feature-strip">
    <div class="feature-item">
      <span class="fi-ico"><Icon name="layers" :size="18" /></span>
      <div>
        <h4>一字一片，片片必被撞</h4>
        <p>按歌词逐字排布玻璃拨片，排不下会在编排台提前拦截，绝不静默丢字。</p>
      </div>
    </div>
    <div class="feature-item">
      <span class="fi-ico"><Icon name="music" :size="18" /></span>
      <div>
        <h4>纯音乐也能一键成片</h4>
        <p>默认纯音乐氛围画面，不强制生成或渲染歌词；需要时再手动打开歌词开关。</p>
      </div>
    </div>
    <div class="feature-item">
      <span class="fi-ico"><Icon name="film" :size="18" /></span>
      <div>
        <h4>纯代码渲染导出</h4>
        <p>浏览器内离线混音与逐帧渲染，导出 WebM / MP4 竖屏成片，无需排队。</p>
      </div>
    </div>
  </div>

  <template v-if="recent.length">
    <div class="sec-head">
      <h2>最近作品</h2>
      <RouterLink class="more" to="/gallery">查看全部<Icon name="arrowRight" :size="15" /></RouterLink>
    </div>
    <div class="gallery-grid">
      <RouterLink v-for="v in recent" :key="v.id" class="g-card" :to="`/drop/${v.id}`">
        <div class="thumb">
          <img v-if="v.coverUrl" :src="v.coverUrl" :alt="v.title" loading="lazy" />
          <DraftThumb v-else :video="v" />
          <span class="thumb-tag">
            <span class="badge" :class="{ exported: v.status === 'exported' }">{{ v.status === 'exported' ? '已导出' : '草稿' }}</span>
          </span>
          <span class="thumb-shade"></span>
          <span class="thumb-play"><Icon name="play" :size="18" /></span>
        </div>
        <div class="body">
          <p class="title">{{ v.title }}</p>
          <p class="meta">{{ fmtDate(v.updatedAt) }}</p>
        </div>
      </RouterLink>
    </div>
  </template>
  </div>
</template>
