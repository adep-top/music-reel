<script setup>
// 支付宝回跳桥接页（#/pay-return/:orderId?…）：
// 支付宝支付成功后会把「新开的支付标签」同步跳回 return_url，本页落在那个标签里。
// 职责：①通知原积分中心标签立即查单；②尝试关闭自身回到原标签；③浏览器不允许自动关闭时给出明确出口，不白屏卡住。
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api.js'

const PAY_RETURN_CHANNEL = 'music-reel-pay-return'
const PAY_RETURN_STORAGE_KEY = 'music-reel:pay-return'

const route = useRoute()
const router = useRouter()
const orderId = typeof route.params.orderId === 'string' ? route.params.orderId : ''
const closeBlocked = ref(false)
const closing = ref(false)
let revealTimer = null
let bc = null

function notifyOriginalTab() {
  const payload = { type: 'pay-return', orderId, ts: Date.now() }
  try {
    bc = new BroadcastChannel(PAY_RETURN_CHANNEL)
    bc.postMessage(payload)
    bc.close()
    bc = null
  } catch {
    /* 不支持 BroadcastChannel 时靠 storage / opener / 原页轮询兜底 */
  }
  try {
    window.localStorage.setItem(PAY_RETURN_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    /* 隐私模式忽略 */
  }
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage({ source: 'music-reel-pay-return', ...payload }, window.location.origin)
      window.opener.focus()
    }
  } catch {
    /* 跨域 / 已关闭忽略 */
  }
}

function tryClose() {
  closing.value = true
  try {
    window.close()
  } catch {
    /* 忽略 */
  }
  // window.close() 只对脚本打开的窗口生效：关不掉时展示兜底出口。
  revealTimer = setTimeout(() => {
    closing.value = false
    closeBlocked.value = true
  }, 500)
}

function goPoints() {
  router.replace({ path: '/points', query: { tab: 'recharge' } })
}

onMounted(() => {
  notifyOriginalTab()
  if (orderId) {
    // 原标签可能已关闭：顺手触发一次服务端查单入账（幂等；失败静默，由轮询 / 平台回调兜底）。
    api.points.syncOrder(orderId).catch(() => undefined)
  }
  // 等首帧画完再关，避免关窗失败时看到空白页。
  requestAnimationFrame(() => tryClose())
})

onBeforeUnmount(() => {
  if (revealTimer) clearTimeout(revealTimer)
  if (bc) {
    try {
      bc.close()
    } catch {
      /* 忽略 */
    }
  }
})
</script>

<template>
  <div class="pay-return-page" data-testid="pay-return-page">
    <div class="pay-return-card">
      <span class="pay-return-mark" aria-hidden="true">✓</span>
      <h1>支付已完成</h1>
      <p class="pay-return-hint">正在关闭支付宝支付标签并返回积分中心…</p>
      <div v-if="closeBlocked" class="pay-return-actions" data-testid="pay-return-fallback">
        <p class="pay-return-fallback-text">
          浏览器没有自动关闭本页。若已完成支付，请手动关闭本页回到原积分中心标签，积分会自动到账。
        </p>
        <button
          type="button"
          class="pay-return-btn"
          data-testid="pay-return-close"
          :disabled="closing"
          @click="tryClose"
        >
          关闭本页
        </button>
        <button type="button" class="pay-return-link" data-testid="pay-return-go" @click="goPoints">
          前往积分中心查看余额
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pay-return-page {
  min-height: 70vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
  background: #0b0f1e;
  color: #f4f6ff;
}
.pay-return-card {
  width: min(440px, 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 32px 26px;
  border-radius: 18px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.04);
  text-align: center;
}
.pay-return-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 54px;
  height: 54px;
  border-radius: 50%;
  background: #1677ff;
  color: #fff;
  font-size: 28px;
  font-weight: 800;
  line-height: 1;
}
.pay-return-card h1 {
  margin: 4px 0 0;
  font-size: 20px;
  font-weight: 800;
}
.pay-return-hint {
  margin: 0;
  font-size: 13px;
  line-height: 1.7;
  color: #b7c0dd;
}
.pay-return-actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  margin-top: 6px;
}
.pay-return-fallback-text {
  margin: 0;
  font-size: 13px;
  line-height: 1.7;
  color: #b7c0dd;
}
.pay-return-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 11px 26px;
  border: 0;
  border-radius: 12px;
  background: #1677ff;
  color: #fff;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
}
.pay-return-btn:hover {
  background: #0f65e0;
}
.pay-return-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.pay-return-link {
  border: 0;
  background: transparent;
  color: #8fb8ff;
  font-size: 13px;
  text-decoration: underline;
  cursor: pointer;
}
</style>