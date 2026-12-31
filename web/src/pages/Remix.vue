<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api.js'
import { friendlyError } from '../ui.js'

const props = defineProps({ code: { type: String, default: '' } })
const router = useRouter()

const source = ref(null)
const loaded = ref(false)
const loadError = ref('')
const pickedFile = ref(null)
const title = ref('')
const previewUrl = ref('')
const busy = ref(false)
const progress = ref(0)
const saving = ref(false)
const status = reactive({ text: '', kind: 'hint' })
let localUrl = ''

const summary = computed(() => {
  const info = source.value?.remix || {}
  const parts = []
  if (info.split === 'bands') parts.push(`${info.balls || '自动'} 颗球 · 按声部`)
  else if (info.split === 'count') parts.push(`${info.balls || '自动'} 颗球 · 按数量`)
  else if (info.ensembleEnabled) parts.push(info.ensembleRelay ? '双球轮流接拍' : '动态合奏')
  else parts.push('自动编排')
  if (info.soundEnabled) parts.push('碰撞音色')
  return parts.join(' · ')
})

function setStatus(text, kind = 'hint') {
  status.text = text
  status.kind = kind
}

function audioDuration(file) {
  return new Promise((resolve) => {
    const audio = new Audio()
    audio.preload = 'metadata'
    audio.onloadedmetadata = () => resolve(Math.round(audio.duration * 1000))
    audio.onerror = () => resolve(0)
    audio.src = URL.createObjectURL(file)
  })
}

async function pickAudio(event) {
  const file = event.target.files?.[0]
  if (!file) return
  pickedFile.value = file
  title.value = title.value || file.name.replace(/\.[^.]+$/, '') || '我的同款 MV'
  if (localUrl) URL.revokeObjectURL(localUrl)
  localUrl = URL.createObjectURL(file)
  previewUrl.value = localUrl
  progress.value = 0
  saving.value = false
  setStatus('音频已就绪，确认后开始创建同款草稿。')
}

async function createRemix() {
  if (!pickedFile.value || busy.value) return
  busy.value = true
  progress.value = 0
  saving.value = false
  setStatus('正在上传你的音乐… 0%')
  try {
    const durationMs = await audioDuration(pickedFile.value)
    const uploaded = await api.songs.uploadFile(
      pickedFile.value,
      { title: title.value, durationMs },
      (done, total, info) => {
        saving.value = info?.phase === 'direct' && info.saving === true
        const pct = Number(total) > 0 ? Math.round((done / total) * 100) : Number(done) || 0
        progress.value = Math.max(progress.value, Math.min(100, pct))
        setStatus(`正在上传你的音乐… ${progress.value}%`)
      },
    )
    setStatus('上传完成，正在复制公开画面参数…')
    saving.value = true
    const res = await api.shares.remix(props.code, {
      songId: uploaded.song.id,
      title: title.value,
    })
    router.push(`/drop/${res.videoId}`)
  } catch (err) {
    setStatus(friendlyError(err, '创建同款草稿失败，请稍后重试'), 'error')
  } finally {
    busy.value = false
    saving.value = false
  }
}

onMounted(async () => {
  try {
    const res = await api.shares.remixInfo(props.code)
    source.value = res
    loaded.value = true
  } catch (err) {
    loadError.value = friendlyError(err, '分享链接不存在或已停止分享')
  }
})

onBeforeUnmount(() => {
  if (localUrl) URL.revokeObjectURL(localUrl)
})
</script>

<template>
  <div class="page-root remix-page">
    <main class="panel" data-testid="remix-panel">
      <p class="kicker">做同款</p>
      <h1>用我的音乐做同款</h1>
      <template v-if="loaded">
        <p class="source">
          参考作品：<b>{{ source.title }}</b><span>{{ summary }}</span>
        </p>
        <label class="field" for="remix-audio">选择音频文件</label>
        <input id="remix-audio" type="file" accept="audio/*" @change="pickAudio" data-testid="remix-audio">
        <label class="field" for="remix-title">作品标题</label>
        <input id="remix-title" v-model="title" type="text" maxlength="60" placeholder="我的同款 MV">
        <audio v-if="previewUrl" :src="previewUrl" controls preload="metadata" data-testid="remix-preview"></audio>
        <p class="privacy">只复制公开画风与编排参数；原歌曲、歌词、私密校准和成片不会带入你的作品。</p>
        <button type="button" class="primary" :disabled="!pickedFile || busy" data-testid="remix-create" @click="createRemix">
          {{ saving ? '正在创建草稿…' : '创建同款草稿' }}
        </button>
        <p v-if="status.text" :class="['status', status.kind]" role="status" data-testid="remix-status">{{ status.text }}</p>
      </template>
      <p v-else-if="loadError" class="status error" role="alert">{{ loadError }}</p>
      <p v-else class="status hint">正在读取分享风格…</p>
      <RouterLink class="home" to="/">回到首页</RouterLink>
    </main>
  </div>
</template>

<style scoped>
.remix-page { min-height: calc(100vh - var(--topbar-h, 64px)); display: grid; place-items: center; padding: 32px 16px; }
.panel { width: min(560px, 100%); background: rgba(24, 22, 40, .82); border: 1px solid rgba(255,255,255,.12); border-radius: 20px; padding: 26px; box-shadow: 0 18px 50px rgba(0,0,0,.24); }
.kicker { margin: 0 0 8px; font-size: 12px; letter-spacing: .1em; opacity: .65; }
h1 { margin: 0 0 16px; font-size: 25px; line-height: 1.3; }
.source { margin: 0 0 20px; font-size: 14px; line-height: 1.7; color: #d8d6f2; }
.source b { display: block; font-size: 16px; color: #fff; }
.source span { display: block; opacity: .72; }
.field { display: block; margin: 16px 0 6px; font-size: 13px; opacity: .72; }
input[type=file], input[type=text] { width: 100%; color: #fff; background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.16); border-radius: 12px; padding: 12px; }
audio { width: 100%; margin-top: 16px; }
.privacy { margin: 16px 0; font-size: 12.5px; line-height: 1.7; opacity: .68; }
.primary { width: 100%; min-height: 48px; border: 0; border-radius: 14px; color: #fff; font-size: 15px; background: #6c5ce7; cursor: pointer; }
.primary:disabled { opacity: .45; cursor: not-allowed; }
.status { margin: 14px 0 0; font-size: 13px; line-height: 1.6; }
.status.error { color: #ffb4b4; }
.status.hint { opacity: .72; }
.home { display: inline-flex; min-height: 44px; align-items: center; margin-top: 16px; color: inherit; opacity: .65; }
@media (max-width: 480px) { .panel { padding: 22px 18px; } h1 { font-size: 22px; } }
</style>
