<script setup>
// PAY-13 积分中心独立页面（#/points）：支持 ?tab=recharge|earn|orders|ledger|invoices|redeem&order=<订单id> 深链。
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PointsCenter from '../components/PointsCenter.vue'
import { accountState } from '../account.js'

const route = useRoute()
const router = useRouter()
const q = (k) => (typeof route.query[k] === 'string' ? route.query[k] : '')
const initialTab = computed(() => q('tab'))
const initialOrder = computed(() => q('order'))
const initialInvoice = computed(() => q('invoice'))
</script>

<template>
  <div class="points-page" data-testid="points-page">
    <header class="points-page-head">
      <button type="button" class="btn ghost" data-testid="points-back" @click="router.push('/')">
        ← 返回首页
      </button>
      <div class="points-page-crumb">积分中心 · 账户与资产</div>
      <div class="points-page-identity" data-testid="points-page-identity">
        <template v-if="accountState.loggedIn">
          已登录：{{ accountState.account?.displayName || '平台账号' }} · 积分与订单已绑定账号
        </template>
        <template v-else>当前为游客资产 · 仅本浏览器保存 · 登录后自动归并</template>
      </div>
      <nav class="points-quick-nav" aria-label="积分中心快捷入口">
        <RouterLink to="/points?tab=recharge" data-testid="points-nav-recharge">购买积分</RouterLink>
        <RouterLink to="/points?tab=earn" data-testid="points-nav-earn">免费领积分</RouterLink>
        <RouterLink to="/points?tab=orders" data-testid="points-nav-orders">充值记录</RouterLink>
        <RouterLink to="/points?tab=ledger" data-testid="points-nav-ledger">积分明细</RouterLink>
        <RouterLink to="/points?tab=invoices" data-testid="points-nav-invoices">发票</RouterLink>
        <RouterLink to="/points?tab=redeem" data-testid="points-nav-redeem">兑换码</RouterLink>
      </nav>
    </header>
    <PointsCenter
      embedded
      :initial-tab="initialTab"
      :initial-order="initialOrder"
      :initial-invoice="initialInvoice"
    />
  </div>
</template>

<style scoped>
.points-page { max-width: 1120px; margin: 0 auto; padding: 18px 16px 48px; min-height: 60vh; }
.points-page-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
.points-page-crumb { font-size: 14px; font-weight: 700; color: var(--text); }
.points-page-identity { margin-left: auto; font-size: 12px; color: var(--text-2, #c3c8e6); }
.points-quick-nav { display: flex; gap: 8px; flex-wrap: wrap; width: 100%; }
.points-quick-nav a { padding: 6px 12px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.05); color: var(--text-2, #c3c8e6); font-size: 12px; text-decoration: none; }
.points-quick-nav a.router-link-active { border-color: rgba(255,215,138,0.55); background: rgba(255,215,138,0.14); color: #fff; }
@media (max-width: 640px) {
  .points-page { padding: 12px 10px 36px; }
  .points-page-identity { margin-left: 0; width: 100%; }
  .points-quick-nav { display: none; }
  .points-page-head { gap: 8px; margin-bottom: 8px; }
  .points-page-crumb { font-size: 13px; }
}
</style>
