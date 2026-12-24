<script setup>
// P2-59 分享弹层：复制链接 + 本地二维码（零第三方请求）。
// 复用入口：作品库卡片 / 纸墙导出完成面板。状态由服务端按作品归属回读，关闭二次确认。
import { ref, watch, nextTick } from 'vue'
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
const askClose = ref(false)

async function load() {
  if (!props.video?.id) return
  try {
    const r = await api.shares.byVideo(props.video.id)
    status.value = { shared: !!r.shared, code: r.code || '', url: r.url || '' }
  } catch {
    status.value = { shared: false, code: '', url: '' }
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
.modal-actions { flex-wrap: wrap; }
</style>
