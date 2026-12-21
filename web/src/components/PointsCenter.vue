<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api } from '../api.js'
import { closePointsCenter, pointsState, pointsUi, refreshPoints } from '../points.js'

const PAY_ORIGIN = 'https://adep.top'
const PAY_CHANNELS = [
  { id: 'wechatpay', label: '微信支付', hint: '扫码即时到账' },
  { id: 'alipay', label: '支付宝', hint: '跳转收银台' },
]
const CHANNEL_STORAGE_KEY = 'music-reel:pay-channel'
function readSavedChannel() {
  try {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem(CHANNEL_STORAGE_KEY) : ''
    return saved === 'alipay' ? 'alipay' : 'wechatpay'
  } catch {
    return 'wechatpay'
  }
}
const payChannel = ref(readSavedChannel())
const creatingId = ref('')
const errorText = ref('')
const notice = ref('')
const pay = ref(null)
const syncing = ref(false)
const payStatusText = ref('')
const POLL_INTERVAL_MS = 2500
const MAX_POLLS = 240
let pollTimer = null
let pollCount = 0

const packages = computed(() => pointsState.packages)
const orders = computed(() => pointsState.orders)
const channelOptions = computed(() => {
  const enabled = Array.isArray(pointsState.channels) && pointsState.channels.length ? pointsState.channels : ['wechatpay']
  const matched = PAY_CHANNELS.filter((ch) => enabled.includes(ch.id))
  return matched.length ? matched : [PAY_CHANNELS[0]]
})
const activeChannel = computed(() => {
  const options = channelOptions.value
  return options.some((ch) => ch.id === payChannel.value) ? payChannel.value : options[0].id
})
const isAlipayRedirect = computed(() => {
  if (!pay.value || pay.value.channel !== 'alipay') return false
  try {
    return /(^|\.)alipay\.com$/i.test(new URL(pay.value.payUrl).hostname)
  } catch {
    return false
  }
})

function selectChannel(channel) {
  if (creatingId.value) return
  payChannel.value = channel === 'alipay' ? 'alipay' : 'wechatpay'
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(CHANNEL_STORAGE_KEY, payChannel.value)
  } catch {
    /* 本地存储不可用时只在本次会话生效 */
  }
}

function stopPoll() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

async function reload() {
  try {
    await refreshPoints()
  } catch {
    /* 静默：页面顶部仍显示上次余额 */
  }
}

function startPay(order) {
  if (!order?.payUrl) {
    errorText.value = '订单缺少收银台地址，请刷新订单状态后重试'
    return
  }
  errorText.value = ''
  notice.value = ''
  payStatusText.value = '等待支付…'
  pay.value = { id: order.id, payUrl: order.payUrl, points: order.points, channel: order.channel || activeChannel.value }
  pollCount = 0
  stopPoll()
  pollTimer = setInterval(() => {
    // 页面在后台时不轮询；回到前台由 visibilitychange 立即补查一次。
    if (typeof document !== 'undefined' && document.hidden) return
    pollCount += 1
    if (pollCount > MAX_POLLS) {
      stopPoll()
      payStatusText.value = '支付确认超时，可点击刷新订单状态'
      return
    }
    syncCurrent(true)
  }, POLL_INTERVAL_MS)
}

function onVisibilityChange() {
  if (typeof document !== 'undefined' && !document.hidden && pay.value) {
    syncCurrent(true)
  }
}

async function onPaid(res) {
  stopPoll()
  const pts = res?.order?.points ?? pay.value?.points ?? 0
  pay.value = null
  payStatusText.value = ''
  errorText.value = ''
  notice.value = `支付成功，已到账 ${pts} 积分`
  await reload()
}

async function onClosed() {
  stopPoll()
  pay.value = null
  payStatusText.value = ''
  notice.value = ''
  errorText.value = '订单已关闭，请重新下单'
  await reload()
}

async function syncCurrent(silent) {
  if (!pay.value || syncing.value) return
  syncing.value = true
  try {
    const res = await api.points.syncOrder(pay.value.id)
    if (res?.paid) {
      await onPaid(res)
      return
    }
    if (res?.closed) {
      await onClosed()
      return
    }
    if (!silent) payStatusText.value = '仍在等待支付…'
  } catch (e) {
    if (!silent) payStatusText.value = e?.message || '查询支付状态失败，请稍后重试'
  } finally {
    syncing.value = false
  }
}

// iframe 内 adep.top 收银台 postMessage → 外层页面校验来源与订单号后处理入账 / 关单。
function onMessage(ev) {
  if (ev.origin !== PAY_ORIGIN) return
  const data = ev.data
  if (!data || data.source !== 'adep-checkout' || data.type !== 'payment-status') return
  if (!pay.value || data.outTradeNo !== pay.value.id) return
  if (data.paid) syncCurrent(true)
  else if (data.closed) onClosed()
}

async function buy(pkg) {
  if (creatingId.value) return
  creatingId.value = pkg.id
  errorText.value = ''
  notice.value = ''
  try {
    const res = await api.points.createOrder(pkg.id, activeChannel.value)
    if (res?.order) startPay(res.order)
    await reload()
  } catch (e) {
    errorText.value = e?.message || '创建订单失败，请稍后重试'
  } finally {
    creatingId.value = ''
  }
}

async function refreshOrder(order) {
  errorText.value = ''
  syncing.value = true
  try {
    const res = await api.points.syncOrder(order.id)
    if (res?.paid) {
      notice.value = `支付成功，已到账 ${res.order?.points ?? order.points} 积分`
      await reload()
      return
    }
    if (res?.closed) {
      notice.value = '订单已关闭'
      await reload()
      return
    }
    if (res?.order?.payUrl) {
      startPay(res.order)
      return
    }
    notice.value = '订单仍待支付'
    await reload()
  } catch (e) {
    errorText.value = e?.message || '查询支付状态失败'
  } finally {
    syncing.value = false
  }
}

function closeIframe() {
  stopPoll()
  pay.value = null
  payStatusText.value = ''
  reload()
}

function closeModal() {
  if (creatingId.value) return
  stopPoll()
  pay.value = null
  errorText.value = ''
  notice.value = ''
  closePointsCenter()
  if (typeof window !== 'undefined' && window.location.hash.startsWith('#/points')) {
    window.location.hash = '#/'
  }
}

function fmtPrice(fen) {
  return '¥' + (Number(fen) / 100).toFixed(2).replace(/\.00$/, '')
}

function fmtTime(ms) {
  const d = new Date(Number(ms) || 0)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function statusLabel(status) {
  if (status === 'paid') return '已支付'
  if (status === 'closed') return '已关闭'
  return '待支付'
}

watch(
  () => pointsUi.open,
  (open) => {
    if (open) {
      errorText.value = ''
      notice.value = ''
      reload()
    } else {
      stopPoll()
      pay.value = null
    }
  }
)

onMounted(() => {
  window.addEventListener('message', onMessage)
  document.addEventListener('visibilitychange', onVisibilityChange)
  reload()
})

onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  stopPoll()
})
</script>

<template>
  <div v-if="pointsUi.open" class="points-overlay" :class="{ 'is-pay': !!pay }" role="dialog" aria-modal="true" aria-label="积分中心" data-testid="points-modal" @click.self="closeModal">
    <div class="points-panel" :class="{ 'is-pay': !!pay }">
      <header v-if="!pay" class="points-head">
        <div class="points-title">
          <p class="points-kicker">MUSIC REEL</p>
          <h2>积分中心</h2>
        </div>
        <div class="points-balance-big">
          <span>当前余额</span>
          <b data-testid="points-balance">{{ pointsState.balance }}</b>
          <span>积分</span>
        </div>
        <button type="button" class="points-close" aria-label="关闭积分中心" data-testid="points-close" @click="closeModal">✕</button>
      </header>

      <p v-if="notice" class="points-notice" data-testid="points-notice">{{ notice }}</p>
      <p v-if="errorText" class="points-error" data-testid="points-error">{{ errorText }}</p>

      <!-- 支付浮层：div 内嵌 adep.top 托管收银台 iframe，外层接收 postMessage -->
      <div v-if="pay" class="pay-stage" data-testid="pay-stage">
        <div class="pay-stage-head">
          <div class="pay-stage-title">
            <b>扫码支付</b>
            <span class="pay-order-no">订单 {{ pay.id }}</span>
          </div>
          <div class="pay-stage-actions">
            <span class="pay-status" data-testid="pay-status">{{ payStatusText }}</span>
            <button type="button" class="btn-ghost" data-testid="pay-sync" :disabled="syncing" @click="syncCurrent(false)">
              {{ syncing ? '查询中…' : '刷新支付状态' }}
            </button>
            <button type="button" class="btn-ghost" data-testid="pay-cancel" @click="closeIframe">取消支付</button>
            <button type="button" class="points-close pay-close" aria-label="关闭积分中心" data-testid="points-close" @click="closeModal">✕</button>
          </div>
        </div>
        <div v-if="isAlipayRedirect" class="pay-alipay" data-testid="pay-alipay-panel">
          <span class="pay-alipay-mark" aria-hidden="true">支</span>
          <p class="pay-alipay-title">使用支付宝完成支付</p>
          <p class="pay-alipay-hint">点击下方按钮前往支付宝收银台；支付成功后返回本页即可看到积分到账，当前弹窗也会自动确认入账。</p>
          <a
            class="pay-alipay-btn"
            :href="pay.payUrl"
            target="_blank"
            rel="noopener"
            data-testid="pay-alipay-link"
          >
            打开支付宝收银台
          </a>
        </div>
        <iframe
          v-else
          :src="pay.payUrl"
          class="pay-iframe"
          title="adep 平台收银台"
          data-testid="pay-iframe"
          allow="clipboard-write"
        ></iframe>
      </div>

      <template v-else>
        <section class="pkg-section">
          <h3>购买积分</h3>
          <div v-if="channelOptions.length > 1" class="channel-row" role="radiogroup" aria-label="支付方式">
            <button
              v-for="ch in channelOptions"
              :key="ch.id"
              type="button"
              role="radio"
              class="channel-option"
              :class="{ active: activeChannel === ch.id }"
              :aria-checked="activeChannel === ch.id ? 'true' : 'false'"
              :data-testid="'channel-' + ch.id"
              :disabled="creatingId !== ''"
              @click="selectChannel(ch.id)"
            >
              {{ ch.label }}<small>{{ ch.hint }}</small>
            </button>
          </div>
          <p v-if="channelOptions.length > 1 && activeChannel === 'alipay'" class="channel-note" data-testid="channel-note">
            支付宝会打开平台收银台后跳转支付宝完成支付，支付结果仍会自动核验入账。
          </p>
          <div class="pkg-grid">
            <article v-for="pkg in packages" :key="pkg.id" class="pkg-card" :data-testid="'pkg-' + pkg.id">
              <span class="pkg-label">{{ pkg.label }}</span>
              <p class="pkg-points"><b>{{ pkg.points }}</b> 积分</p>
              <p class="pkg-price">{{ fmtPrice(pkg.amountFen) }}</p>
              <p class="pkg-desc">{{ pkg.desc }}</p>
              <button
                type="button"
                class="btn-buy"
                :disabled="creatingId !== ''"
                :data-testid="'buy-' + pkg.id"
                @click="buy(pkg)"
              >
                {{ creatingId === pkg.id ? '创建订单中…' : '购买' }}
              </button>
            </article>
          </div>
        </section>

        <section class="orders-section">
          <h3>我的订单 <span class="orders-sub">共 {{ orders.length }} 笔</span></h3>
          <p v-if="!orders.length" class="orders-empty">还没有订单，购买积分后会在这里显示支付状态。</p>
          <ul v-else class="orders-list" data-testid="points-orders">
            <li v-for="o in orders" :key="o.id" class="order-row" :data-order-id="o.id">
              <div class="order-main">
                <b>{{ o.points }} 积分</b>
                <span>{{ fmtPrice(o.amountFen) }} · {{ fmtTime(o.createdAt) }}</span>
                <span class="order-id">{{ o.id }} · {{ o.platformOrderNo || '待平台生成单号' }}</span>
              </div>
              <span class="order-status" :class="o.status">{{ statusLabel(o.status) }}</span>
              <div class="order-actions">
                <button v-if="o.status === 'pending' && o.payUrl" type="button" class="btn-mini" data-testid="order-pay" @click="startPay(o)">继续支付</button>
                <button v-if="o.status === 'pending'" type="button" class="btn-mini ghost" :disabled="syncing" @click="refreshOrder(o)">刷新状态</button>
              </div>
            </li>
          </ul>
        </section>
      </template>
    </div>
  </div>
</template>

<style scoped>
.points-overlay {
  position: fixed; inset: 0; z-index: 4000;
  display: flex; align-items: center; justify-content: center;
  padding: 22px;
  background: rgba(7, 9, 18, 0.72);
  backdrop-filter: blur(10px);
}
.points-panel {
  width: min(880px, 96vw); max-height: 90vh; overflow: auto;
  padding: 22px 22px 24px;
  border-radius: 20px;
  background: linear-gradient(180deg, rgba(30, 33, 58, 0.98), rgba(18, 20, 36, 0.98));
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 30px 90px rgba(0, 0, 0, 0.55);
  color: var(--text, #eef0ff);
}
.points-head { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
.points-title { flex: 1 1 auto; min-width: 140px; }
.points-kicker { margin: 0 0 2px; font-size: 10px; letter-spacing: 0.22em; color: var(--text-3, #99a0c0); font-weight: 700; }
.points-title h2 { margin: 0; font-size: 21px; }
.points-balance-big { display: flex; align-items: baseline; gap: 6px; padding: 8px 14px; border-radius: 12px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12); font-size: 12px; color: var(--text-2, #c3c8e6); }
.points-balance-big b { font-size: 24px; color: #ffd78a; line-height: 1; }
.points-close { width: 34px; height: 34px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.16); background: rgba(255,255,255,0.06); color: var(--text, #eef0ff); cursor: pointer; font-size: 14px; }
.points-close:hover { background: rgba(255,255,255,0.14); }
.points-notice, .points-error { margin: 12px 0 0; padding: 9px 12px; border-radius: 10px; font-size: 13px; }
.points-notice { background: rgba(139, 232, 192, 0.12); border: 1px solid rgba(139, 232, 192, 0.32); color: #a9f0d0; }
.points-error { background: rgba(255, 120, 140, 0.12); border: 1px solid rgba(255, 120, 140, 0.32); color: #ffb3c0; }
.pkg-section, .orders-section { margin-top: 18px; }
.pkg-section h3, .orders-section h3 { margin: 0 0 10px; font-size: 14px; font-weight: 700; color: var(--text, #eef0ff); }
.channel-row { display: flex; gap: 8px; flex-wrap: wrap; margin: 0 0 12px; }
.channel-option { display: inline-flex; align-items: baseline; gap: 6px; padding: 8px 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.05); color: var(--text-2, #c3c8e6); font-size: 12.5px; font-weight: 600; cursor: pointer; }
.channel-option small { font-size: 10.5px; font-weight: 500; color: var(--text-3, #99a0c0); }
.channel-option.active { border-color: rgba(255, 215, 138, 0.6); background: rgba(255, 215, 138, 0.14); color: #fff; }
.channel-option.active small { color: #ffd78a; }
.channel-option:disabled { opacity: 0.55; cursor: default; }
.channel-note { margin: -2px 0 12px; font-size: 11.5px; line-height: 1.6; color: var(--text-3, #99a0c0); }
.orders-sub { margin-left: 6px; font-size: 11px; font-weight: 500; color: var(--text-3, #99a0c0); }
.pkg-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.pkg-card { position: relative; padding: 16px 14px 14px; border-radius: 15px; background: rgba(255,255,255,0.045); border: 1px solid rgba(255,255,255,0.11); display: flex; flex-direction: column; gap: 4px; }
.pkg-label { align-self: flex-start; padding: 2px 8px; border-radius: 999px; background: rgba(255, 199, 228, 0.14); color: #ffc7e4; font-size: 11px; font-weight: 700; }
.pkg-points { margin: 8px 0 0; font-size: 13px; color: var(--text-2, #c3c8e6); }
.pkg-points b { font-size: 28px; color: var(--text, #fff); margin-right: 2px; }
.pkg-price { margin: 0; font-size: 18px; font-weight: 800; color: #ffd78a; }
.pkg-desc { margin: 2px 0 10px; font-size: 11.5px; color: var(--text-3, #99a0c0); min-height: 16px; }
.btn-buy { margin-top: auto; padding: 9px 12px; border: none; border-radius: 10px; cursor: pointer; font-weight: 700; font-size: 13px; color: #1b1830; background: linear-gradient(135deg, #ffc7e4, #b8a4ff 55%, #8fd2ff); }
.btn-buy:disabled { opacity: 0.6; cursor: default; }
.orders-empty { margin: 0; font-size: 12.5px; color: var(--text-3, #99a0c0); }
.orders-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.order-row { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,0.035); border: 1px solid rgba(255,255,255,0.09); flex-wrap: wrap; }
.order-main { flex: 1 1 240px; min-width: 0; display: flex; flex-direction: column; gap: 2px; font-size: 12px; color: var(--text-2, #c3c8e6); }
.order-main b { font-size: 13.5px; color: var(--text, #fff); }
.order-id { font-size: 10.5px; color: var(--text-3, #8f96b8); word-break: break-all; }
.order-status { padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; background: rgba(255,255,255,0.1); color: var(--text-2, #c3c8e6); }
.order-status.paid { background: rgba(139, 232, 192, 0.16); color: #8be8c0; }
.order-status.closed { background: rgba(255,255,255,0.08); color: #99a0c0; }
.order-status.pending { background: rgba(255, 208, 138, 0.14); color: #ffd08a; }
.order-actions { display: flex; gap: 6px; }
.btn-mini, .btn-ghost { padding: 6px 10px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.16); background: rgba(255,255,255,0.07); color: var(--text, #eef0ff); font-size: 12px; cursor: pointer; }
.btn-mini:hover, .btn-ghost:hover { background: rgba(255,255,255,0.14); }
.btn-mini:disabled, .btn-ghost:disabled { opacity: 0.55; cursor: default; }
.btn-mini.ghost { background: transparent; }
.points-overlay.is-pay { padding: 10px; }
.points-panel.is-pay {
  width: min(720px, 96vw);
  height: min(96vh, 860px);
  max-height: 96vh;
  padding: 14px 16px;
  display: flex; flex-direction: column; overflow: hidden;
}
.pay-stage { margin-top: 16px; padding: 12px; border-radius: 15px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.12); }
.points-panel.is-pay .pay-stage {
  margin-top: 0; padding: 10px;
  display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0;
}
.pay-stage-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.pay-stage-title { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.pay-order-no { font-size: 11px; color: var(--text-3, #99a0c0); word-break: break-all; }
.pay-stage-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pay-status { font-size: 12px; color: #ffd08a; }
.pay-close { width: 30px; height: 30px; font-size: 12px; flex: 0 0 auto; }
.pay-iframe { width: 100%; height: 500px; border: 0; border-radius: 12px; background: #fff; display: block; }
.points-panel.is-pay .pay-iframe { flex: 1 1 0; height: auto; min-height: 0; }
.pay-alipay {
  flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 12px; padding: 24px; border-radius: 12px; background: #fff; color: #0f172a; text-align: center;
}
.pay-alipay-mark { display: inline-flex; align-items: center; justify-content: center; width: 54px; height: 54px; border-radius: 15px; background: #1677ff; color: #fff; font-size: 28px; font-weight: 800; line-height: 1; }
.pay-alipay-title { margin: 4px 0 0; font-size: 19px; font-weight: 800; }
.pay-alipay-hint { margin: 0; max-width: 390px; font-size: 13px; line-height: 1.7; color: #64748b; }
.pay-alipay-btn { display: inline-flex; align-items: center; justify-content: center; margin-top: 4px; padding: 12px 26px; border-radius: 12px; background: #1677ff; color: #fff; font-size: 15px; font-weight: 700; text-decoration: none; box-shadow: 0 8px 22px rgba(22, 119, 255, 0.28); }
.pay-alipay-btn:hover { background: #0f65e0; }
@media (max-width: 640px) {
  .points-overlay { padding: 10px; }
  .points-panel { padding: 16px 14px 18px; border-radius: 16px; }
  .pkg-grid { grid-template-columns: 1fr; }
  .points-panel.is-pay { width: 96vw; height: 96dvh; max-height: 96dvh; padding: 10px; }
  .pay-iframe { height: 58vh; }
  .points-panel.is-pay .pay-iframe { height: auto; }
}
</style>
