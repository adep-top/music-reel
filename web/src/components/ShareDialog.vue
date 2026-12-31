<script setup>
// P2-59 分享弹层：复制链接 + 本地二维码（零第三方请求）。
// 复用入口：作品库卡片 / 纸墙导出完成面板。状态由服务端按作品归属回读，关闭二次确认。
import { ref, watch, nextTick, computed } from 'vue'
import { api } from '../api.js'
import { toast, friendlyError } from '../ui.js'
import Icon from './Icon.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import { drawQrToCanvas } from '../lib/qr.js'

const props = defineProps({ open: { type: Boolean, default: false }, video: { type: Object, default: null } })
const emit = defineEmits(['close', 'changed'])

const busy = ref(false)
const status = ref({ shared: false, code: '', url: '' })
const qrCanvas = ref(null)
const coverFile = ref(null)
const coverBusy = ref(false)
const posterBusy = ref(false)
const askClose = ref(false)

async function load() {
  if (!props.video?.id) return
  try {
    const r = await api.shares.byVideo(props.video.id)
    status.value = { shared: !!r.shared, code: r.code || '', url: r.url || '', coverUrl: r.coverUrl || '' }
  } catch {
    status.value = { shared: false, code: '', url: '', coverUrl: '' }
  }
}

watch(() => [props.open, props.video?.id], async () => {
  if (props.open) {
    await load()
    await nextTick()
    drawQr()
  }
})

function drawQr() {
  if (!qrCanvas.value || !status.value.url) return
  drawQrToCanvas(qrCanvas.value, status.value.url, { size: 200 })
}

async function openShare() {
  if (!props.video?.id || busy.value) return
  busy.value = true
  try {
    const r = await api.shares.open(props.video.id)
    status.value = { shared: true, code: r.code, url: r.url }
    await nextTick()
    drawQr()
    emit('changed')
  } catch (err) {
    toast(friendlyError(err), 'error')
  } finally {
    busy.value = false
  }
}

async function copyLink() {
  const url = status.value.url
  if (!url) return
  try {
    await navigator.clipboard.writeText(url)
    toast('链接已复制', 'success')
  } catch {
    const ta = document.createElement('textarea')
    ta.value = url
    document.body.appendChild(ta)
    ta.select()
    try { document.execCommand('copy'); toast('链接已复制', 'success') } catch { toast('复制失败，请手动复制', 'error') }
    ta.remove()
  }
}

async function uploadCover(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file || !status.value.code || coverBusy.value) return
  if (!/^image\//.test(file.type || '')) {
    toast('请选择一张图片作为分享封面', 'error')
    return
  }
  coverBusy.value = true
  try {
    const form = new FormData()
    form.append('cover', file, 'cover.jpg')
    const r = await api.shares.cover(status.value.code, form)
    status.value = { ...status.value, coverUrl: r.coverUrl || status.value.coverUrl }
    toast('分享封面已更新', 'success')
    emit('changed')
  } catch (err) {
    toast(friendlyError(err), 'error')
  } finally {
    coverBusy.value = false
  }
}

const embedCode = computed(() => {
  if (!status.value.url) return ''
  const embedUrl = status.value.parts && status.value.parts.length > 1
    ? `${status.value.url}${status.value.url.includes('?') ? '&' : '?'}embed=1`
    : status.value.url
  return `<iframe src="${embedUrl}" width="390" height="844" style="border:0;border-radius:16px" allow="autoplay; encrypted-media" loading="lazy" title="音乐可视化分享页"></iframe>`
})

async function copyEmbed() {
  const code = embedCode.value
  if (!code) return
  try {
    await navigator.clipboard.writeText(code)
    toast('嵌入代码已复制', 'success')
  } catch {
    toast('复制失败，请手动选择代码复制', 'error')
  }
}

async function confirmClose() {
  askClose.value = false
  if (!status.value.code) return
  try {
    await api.shares.close(status.value.code)
    status.value = { shared: false, code: '', url: '' }
    toast('已关闭分享，旧链接将显示「已停止分享」', 'success')
    emit('changed')
  } catch (err) {
    toast(friendlyError(err), 'error')
  }
}

// E-28 音乐可视化海报：用封面帧 + 标题 + 主题色 + 二维码本地拼一张竖版分享海报，可下载。
function composePoster(canvas, coverOk) {
  const ctx = canvas.getContext('2d')
  if (coverOk) {
    const grad = ctx.createLinearGradient(0, 1500, 0, 1920)
    grad.addColorStop(0, 'rgba(23,20,36,0)')
    grad.addColorStop(1, 'rgba(23,20,36,0.92)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 1500, 1080, 420)
  } else {
    ctx.fillStyle = '#171424'
    ctx.fillRect(0, 0, 1080, 1920)
  }
  ctx.fillStyle = '#ffffff'
  ctx.font = 'bold 64px "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.fillText(props.video?.title || '未命名 MV', 56, 1640)
  ctx.font = '28px sans-serif'
  ctx.fillStyle = 'rgba(245,243,255,0.78)'
  ctx.fillText('把一首歌，变成一场会演奏的弹珠音乐会', 56, 1698)
  drawQrToCanvas(canvas, status.value.url, { size: 240, margin: 4 })
}

async function downloadPoster() {
  if (!status.value.url || posterBusy.value) return
  posterBusy.value = true
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 1080
    canvas.height = 1920
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('海报画布初始化失败')
    const cover = status.value.coverUrl || props.video?.coverUrl || ''
    if (cover && !cover.startsWith('data:')) {
      await new Promise((resolve, reject) => {
        const img = new Image()
        img.crossOrigin = 'anonymous'
        img.onload = () => { ctx.drawImage(img, 0, 0, 1080, 1920); resolve() }
        img.onerror = () => { ctx.fillStyle = '#171424'; ctx.fillRect(0, 0, 1080, 1920); resolve() }
        img.src = cover
      })
    } else {
      ctx.fillStyle = '#171424'
      ctx.fillRect(0, 0, 1080, 1920)
    }
    composePoster(canvas, !!cover)
    canvas.toBlob((blob) => {
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${props.video?.title || '分享海报'}.jpg`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    }, 'image/jpeg', 0.92)
  } finally {
    posterBusy.value = false
  }
}

</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div v-if="open" class="modal-mask" @click.self="emit('close')">
        <div class="modal-card share-card" role="dialog" aria-modal="true" aria-label="分享作品">
          <div class="modal-ico"><Icon name="share" :size="20" /></div>
          <h3>分享这支 MV</h3>
          <p v-if="!status.shared">开启后，任何人打开链接都能看到这支成片；分享码不含你的账号或访客标识。</p>
          <p v-else>链接已开启，扫码或复制链接即可分享。</p>

          <div v-if="status.shared" class="share-body">
            <canvas ref="qrCanvas" class="qr" aria-label="分享链接二维码"></canvas>
            <div class="link-row">
              <span class="link-text" :title="status.url">{{ status.url }}</span>
              <button class="btn ghost sm" @click="copyLink"><Icon name="link" :size="13" />复制链接</button>
            </div>
            <div class="cover-row">
              <img v-if="status.coverUrl" class="cover-thumb" :src="status.coverUrl" alt="分享封面" loading="lazy" />
              <div v-else class="cover-thumb empty">未自定义</div>
              <label class="btn ghost sm cover-btn" :class="{ busy: coverBusy }">
                <Icon :name="coverBusy ? 'loader' : 'image'" :size="13" :class="{ spin: coverBusy }" />
                {{ coverBusy ? '上传中…' : '更换封面' }}
                <input ref="coverFile" class="sr-input" type="file" accept="image/*" @change="uploadCover">
              </label>
            </div>
            <p class="cover-note">封面仅用于分享卡片；上传后旧链接立即跟随新封面。</p>
            <p class="cover-note">嵌入代码复用分享页媒体口径；关闭分享或删除作品后嵌入即不可播。</p>
            <div class="embed-box">
              <span class="embed-label">作品嵌入（博客 / 个人网站）</span>
              <code class="embed-code" data-testid="share-embed-code">{{ embedCode }}</code>
              <button class="btn ghost sm embed-btn" @click="copyEmbed"><Icon name="copy" :size="13" />复制嵌入代码</button>
            </div>
            <button class="btn ghost sm poster-btn" :disabled="posterBusy" @click="downloadPoster">
              <Icon name="download" :size="13" :class="{ spin: posterBusy }" />
              {{ posterBusy ? '生成中…' : '下载分享海报' }}
            </button>
          </div>

          <div class="modal-actions">
            <button v-if="!status.shared" class="btn ghost" @click="emit('close')">取消</button>
            <button v-if="status.shared" class="btn ghost" @click="askClose = true">关闭分享</button>
            <button v-if="!status.shared" class="btn primary" :disabled="busy" @click="openShare">
              <Icon :name="busy ? 'loader' : 'share'" :size="14" :class="{ spin: busy }" />开启分享
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>

  <ConfirmDialog
    :open="askClose"
    title="关闭这条分享？"
    message="关闭后旧链接会显示「作者已停止分享」，任何人都不能再通过原链接查看。"
    confirm-text="关闭分享"
    danger
    @confirm="confirmClose"
    @cancel="askClose = false"
  />
</template>

<style scoped>
.share-body { margin: 16px 0 4px; display: flex; flex-direction: column; align-items: center; gap: 14px; }
.qr { width: 200px; height: 200px; border-radius: 12px; background: #fff; }
.link-row { display: flex; align-items: center; gap: 10px; width: 100%; }
.link-text { flex: 1; min-width: 0; font-size: 12px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cover-row { display: flex; align-items: center; gap: 12px; width: 100%; }
.cover-thumb { width: 54px; height: 96px; border-radius: 10px; object-fit: cover; background: rgba(255,255,255,.06); display: grid; place-items: center; color: var(--muted); font-size: 11px; }
.cover-btn { position: relative; cursor: pointer; }
.cover-btn.busy { opacity: .72; pointer-events: none; }
.sr-input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.cover-note { margin: 0; font-size: 11px; color: var(--muted); text-align: left; }
.poster-btn { width: 100%; justify-content: center; }
.embed-box { width: 100%; display: flex; flex-direction: column; gap: 8px; }
.embed-label { font-size: 11px; color: var(--muted); }
.embed-code { display: block; width: 100%; padding: 10px 12px; border-radius: 10px; background: rgba(255,255,255,.06); color: var(--muted); font-size: 11px; line-height: 1.5; white-space: pre-wrap; word-break: break-all; }
.embed-btn { align-self: flex-start; }
.modal-actions { flex-wrap: wrap; }
</style>
