<script setup>
import { onBeforeUnmount, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api.js'
import { toast } from '../ui.js'

const route = useRoute()
const router = useRouter()

const mode = ref(route.query.mode === 'upload' ? 'upload' : 'ai')
const song = ref(null)
const status = reactive({ text: '', kind: 'hint' })
const aiBusy = ref(false)
const uploadBusy = ref(false)

const ai = reactive({
  prompt: '',
  mood: '',
  style: '',
  vocal: 'vocal',
  duration: '',
  title: '',
  lyrics: '',
})
const up = reactive({ title: '', lyrics: '' })
const fileInput = ref(null)

let pollTimer = null

function setStatus(text, kind = 'hint') {
  status.text = text
  status.kind = kind
}

function switchMode(next) {
  if (mode.value === next) return
  mode.value = next
  song.value = null
  setStatus('')
}

function audioDuration(file) {
  return new Promise((resolve) => {
    const a = new Audio()
    a.preload = 'metadata'
    a.onloadedmetadata = () => resolve(Math.round(a.duration * 1000))
    a.onerror = () => resolve(0)
    a.src = URL.createObjectURL(file)
  })
}

async function generate() {
  aiBusy.value = true
  setStatus('正在提交生成任务…')
  try {
    const res = await api.songs.generate({
      prompt: ai.prompt,
      mood: ai.mood,
      style: ai.style,
      vocal: ai.vocal,
      durationSec: Number(ai.duration) || undefined,
      lyrics: ai.lyrics,
      title: ai.title,
    })
    if (res.code === 'PROVIDER_NONE') {
      setStatus(res.message, 'error')
      aiBusy.value = false
      return
    }
    if (res.song.status === 'running') poll(res.song.id)
    else showSong(res.song)
  } catch (err) {
    setStatus(err.message, 'error')
    aiBusy.value = false
  }
}

async function loadDemo() {
  try {
    setStatus('正在载入示例曲…')
    const { song: created } = await api.songs.create({
      title: '示例曲 · 雾感夜色',
      audioUrl: '/assets/audio/demo.m4a',
      durationMs: 30000,
      source: 'upload',
    })
    showSong(created)
  } catch (err) {
    setStatus(err.message, 'error')
  }
}

function poll(id) {
  clearInterval(pollTimer)
  pollTimer = setInterval(async () => {
    try {
      const { song: current } = await api.songs.get(id)
      if (current.status === 'succeeded') {
        stopPoll()
        showSong(current)
      } else if (current.status === 'failed') {
        stopPoll()
        setStatus(current.error || '生成失败', 'error')
        aiBusy.value = false
      }
    } catch { /* 轮询容错 */ }
  }, 2000)
}

function stopPoll() {
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = null
}

async function upload() {
  const file = fileInput.value?.files?.[0]
  if (!file) {
    setStatus('请先选择音频文件', 'error')
    return
  }
  uploadBusy.value = true
  setStatus('正在上传…')
  try {
    const durationMs = await audioDuration(file)
    const fd = new FormData()
    fd.append('file', file)
    fd.append('title', up.title)
    fd.append('lyrics', up.lyrics)
    fd.append('durationMs', String(durationMs))
    const { song: created } = await api.songs.upload(fd)
    showSong(created)
  } catch (err) {
    setStatus(err.message, 'error')
    uploadBusy.value = false
  }
}

function showSong(created) {
  song.value = created
  aiBusy.value = false
  uploadBusy.value = false
  setStatus(`已就绪：${created.title}`, 'success')
}

async function goEditor() {
  try {
    const res = await api.videos.create({ title: song.value.title, songId: song.value.id })
    router.push(`/editor/${res.video.id}`)
  } catch (err) {
    toast(err.message)
  }
}

onBeforeUnmount(stopPoll)
</script>

<template>
  <div class="tabs">
    <div class="tab" :class="{ active: mode === 'ai' }" @click="switchMode('ai')">✨ AI 生成</div>
    <div class="tab" :class="{ active: mode === 'upload' }" @click="switchMode('upload')">🎧 上传音乐</div>
  </div>

  <div class="panel">
    <template v-if="mode === 'ai'">
      <div>
        <label>主题 / 意象</label>
        <textarea v-model="ai.prompt" placeholder="想表达的主题或意象，例如：深夜街头一个人走，想念远方的人"></textarea>
        <div class="row">
          <div>
            <label>情绪</label>
            <input v-model="ai.mood" type="text" placeholder="情绪：忧伤 / 治愈 / 空灵 / 激昂" />
          </div>
          <div>
            <label>风格</label>
            <input v-model="ai.style" type="text" placeholder="风格：民谣 / 流行 / 电子 / 古典" />
          </div>
        </div>
        <div class="row">
          <div>
            <label>演唱</label>
            <select v-model="ai.vocal">
              <option value="vocal">人声</option>
              <option value="instrumental">纯音乐</option>
            </select>
          </div>
          <div>
            <label>时长（秒）</label>
            <input v-model="ai.duration" type="number" min="30" max="300" placeholder="时长（秒），可选" />
          </div>
        </div>
        <label>曲名</label>
        <input v-model="ai.title" type="text" placeholder="曲名（可选）" />
        <label>歌词（可选）</label>
        <textarea v-model="ai.lyrics" placeholder="歌词（可选，纯文本或 LRC）" style="min-height:70px"></textarea>
        <div style="margin-top:16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap">
          <button class="btn primary" :disabled="aiBusy" @click="generate">✨ 生成音乐</button>
          <div :class="status.kind">{{ status.text }}</div>
        </div>
        <div style="margin-top:10px">
          <button class="btn ghost" @click="loadDemo">🎵 没有配置 AI 服务？载入内置示例曲体验</button>
        </div>
      </div>
    </template>

    <template v-else>
      <div>
        <label>音频文件（mp3 / wav / m4a / ogg）</label>
        <input ref="fileInput" type="file" accept="audio/*" />
        <label>曲名</label>
        <input v-model="up.title" type="text" placeholder="曲名（可选）" />
        <label>歌词</label>
        <textarea v-model="up.lyrics" placeholder="粘贴歌词（纯文本或 LRC，可选）"></textarea>
        <div style="margin-top:16px;display:flex;gap:12px;align-items:center">
          <button class="btn primary" :disabled="uploadBusy" @click="upload">🎧 上传并继续</button>
          <div :class="status.kind">{{ status.text }}</div>
        </div>
      </div>
    </template>

    <div v-if="song" class="panel" style="margin-top:18px">
      <h3>{{ song.title }}</h3>
      <audio controls :src="song.audioUrl"></audio>
      <div style="margin-top:14px;display:flex;gap:12px">
        <button class="btn primary" @click="goEditor">🎬 去编排 MV →</button>
      </div>
    </div>
  </div>
</template>