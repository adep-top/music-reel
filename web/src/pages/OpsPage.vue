<script setup>
// PAY-14 积分运营后台（#/ops）：管理入口必须鉴权（x-ops-secret，仅本标签页 sessionStorage 保存），
// 功能：积分看板 / 单归属查询 / 兑换码批量生成（仅存哈希，明文只显示一次）与启停 / 人工发放（幂等）/ 审计日志。
import { computed, onMounted, reactive, ref } from 'vue'
import { api } from '../api.js'
import { friendlyError, toast } from '../ui.js'

const SECRET_KEY = 'music-reel-ops-secret'
const ACTOR_KEY = 'music-reel-ops-actor'
const secret = ref('')
const actor = ref('ops-admin')
const authed = ref(false)
const loading = ref(false)
const errorText = ref('')
const authError = ref('')
const dash = ref(null)
const days = ref(30)
const ownerQuery = ref('')
const ownerResult = ref(null)
const ownerLoading = ref(false)
const creating = ref(false)
const createdBatch = ref(null)
const granting = ref(false)
const actingVoucherId = ref('')
const copying = ref(false)
const themes = ref([])
const themeForm = reactive({ title: '', description: '', scene: '', startAt: '', endAt: '', coverUrl: '' })
const themeBusy = ref(false)

async function loadThemes() {
  try {
    const r = await api.challenges.list()
    themes.value = r.recent || []
  } catch { themes.value = [] }
}

async function createTheme() {
  if (themeBusy.value) return
  const title = themeForm.title.trim()
  const start = Date.parse(themeForm.startAt)
  const end = Date.parse(themeForm.endAt)
  if (!title) { toast('请填写主题标题', 'error'); return }
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) { toast('请填写有效的起止时间（结束须晚于开始）', 'error'); return }
  themeBusy.value = true
  errorText.value = ''
  try {
    const res = await api.challengeOps.createTheme({
      title,
      description: themeForm.description.trim(),
      scene: themeForm.scene.trim(),
      startAt: start,
      endAt: end,
      coverUrl: themeForm.coverUrl.trim() || undefined,
    }, secret.value)
    toast('主题已发布', 'success')
    themeForm.title = ''
    themeForm.description = ''
    themeForm.scene = ''
    themeForm.startAt = ''
    themeForm.endAt = ''
    themeForm.coverUrl = ''
    await loadThemes()
  } catch (e) {
    errorText.value = friendlyError(e, '发布主题失败')
    toast(errorText.value, 'error')
  } finally {
    themeBusy.value = false
  }
}

async function endTheme(id) {
  if (themeBusy.value) return
  themeBusy.value = true
  try {
    await api.challengeOps.endTheme(id, secret.value)
    toast('主题已结束投稿', 'success')
    await loadThemes()
  } catch (e) {
    errorText.value = friendlyError(e, '结束主题失败')
    toast(errorText.value, 'error')
  } finally {
    themeBusy.value = false
  }
}

const voucherForm = reactive({ points: 20, count: 1, maxUses: 1, expiresAt: '', note: '' })
const grantForm = reactive({ owner: '', points: 10, requestId: '', note: '' })

function newRequestId() {
  const bytes = new Uint8Array(5)
  try { crypto.getRandomValues(bytes) } catch { for (let i = 0; i < 5; i++) bytes[i] = Math.floor(Math.random() * 256) }
  return 'gr_' + Date.now().toString(36) + '_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function fmtTime(ms) {
  if (!ms) return '—'
  const d = new Date(Number(ms))
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
function fmtYuan(fen) { return '¥' + (Number(fen || 0) / 100).toFixed(2) }
const ACTION_LABELS = {
  voucher_create: '批量生成兑换码',
  voucher_disable: '禁用兑换码',
  voucher_enable: '启用兑换码',
  manual_grant: '人工发放积分',
}
function actionLabel(a) { return ACTION_LABELS[a] || a }
const VOUCHER_STATUS = { active: '生效中', disabled: '已禁用', expired: '已过期' }
function voucherStatusText(v) { return VOUCHER_STATUS[v?.effectiveStatus || v?.status] || v?.status || '—' }
const dailyRecent = computed(() => (dash.value?.daily || []).slice(-14))
const maxDaily = computed(() => Math.max(1, ...dailyRecent.value.map((d) => Math.max(d.issued || 0, d.deducted || 0))))
function barWidth(v) { return Math.min(100, Math.round((Number(v || 0) / maxDaily.value) * 100)) + '%' }

async function loadDashboard(silent = false) {
  if (!secret.value) return false
  if (!silent) loading.value = true
  errorText.value = ''
  try {
    const res = await api.ops.dashboard({ days: days.value }, secret.value)
    dash.value = res
    authed.value = true
    authError.value = ''
    return true
  } catch (e) {
    if (e?.status === 401 || e?.code === 'OPS_UNAUTHORIZED') {
      authed.value = false
      authError.value = '管理密钥不正确或已失效，请重新输入'
      clearSession(false)
    } else if (e?.status === 503 || e?.code === 'OPS_NOT_CONFIGURED') {
      authed.value = false
      authError.value = '运营后台密钥尚未配置，请联系管理员在平台 env 设置 POINTS_OPS_SECRET'
    } else {
      errorText.value = friendlyError(e, '积分看板加载失败，请稍后重试')
      if (!silent) toast(errorText.value, 'error')
    }
    return false
  } finally {
    if (!silent) loading.value = false
  }
}

async function login() {
  authError.value = ''
  if (!secret.value.trim()) { authError.value = '请输入运营后台管理密钥'; return }
  secret.value = secret.value.trim()
  actor.value = (actor.value || 'ops-admin').trim().slice(0, 32) || 'ops-admin'
  try { sessionStorage.setItem(ACTOR_KEY, actor.value) } catch { /* 忽略 */ }
  const ok = await loadDashboard()
  if (ok) {
    try { sessionStorage.setItem(SECRET_KEY, secret.value) } catch { /* 忽略 */ }
    toast('已进入运营后台', 'success')
  }
}

function clearSession(clearInput = true) {
  try { sessionStorage.removeItem(SECRET_KEY) } catch { /* 忽略 */ }
  authed.value = false
  dash.value = null
  ownerResult.value = null
  createdBatch.value = null
  if (clearInput) secret.value = ''
}

function logout() {
  clearSession(true)
  authError.value = ''
}

async function changeDays() { await loadDashboard() }

async function searchOwner() {
  const q = ownerQuery.value.trim()
  if (!q) { ownerResult.value = null; return }
  ownerLoading.value = true
  errorText.value = ''
  try {
    const res = await api.ops.dashboard({ days: days.value, owner: q }, secret.value)
    ownerResult.value = res.owner
  } catch (e) {
    errorText.value = friendlyError(e, '归属查询失败，请检查标识格式')
    toast(errorText.value, 'error')
  } finally {
    ownerLoading.value = false
  }
}

async function submitVouchers() {
  if (creating.value) return
  creating.value = true
  errorText.value = ''
  try {
    const expiresAt = voucherForm.expiresAt ? new Date(voucherForm.expiresAt).getTime() : null
    const res = await api.ops.createVouchers({
      points: Number(voucherForm.points),
      count: Number(voucherForm.count),
      maxUses: Number(voucherForm.maxUses),
      expiresAt,
      note: voucherForm.note,
    }, secret.value, actor.value)
    createdBatch.value = res
    voucherForm.note = ''
    toast(`已生成 ${res.codes.length} 个兑换码（请立即复制，之后仅显示掩码）`, 'success')
    await loadDashboard(true)
  } catch (e) {
    errorText.value = friendlyError(e, '生成兑换码失败')
    toast(errorText.value, 'error')
  } finally {
    creating.value = false
  }
}

async function copyCodes() {
  const codes = createdBatch.value?.codes || []
  if (!codes.length) return
  copying.value = true
  try {
    await navigator.clipboard.writeText(codes.join('\n'))
    toast('兑换码已复制到剪贴板', 'success')
  } catch {
    toast('复制失败，请手动选中复制', 'error')
  } finally {
    copying.value = false
  }
}

async function toggleVoucher(v) {
  if (actingVoucherId.value) return
  actingVoucherId.value = v.id
  errorText.value = ''
  try {
    const next = v.status === 'active' ? 'disabled' : 'active'
    const res = await api.ops.setVoucherStatus(v.id, next, secret.value, actor.value)
    toast(res.changed ? (next === 'disabled' ? '兑换码已禁用' : '兑换码已启用') : '状态未变化', 'success')
    await loadDashboard(true)
  } catch (e) {
    errorText.value = friendlyError(e, '兑换码状态更新失败')
    toast(errorText.value, 'error')
  } finally {
    actingVoucherId.value = ''
  }
}

async function submitGrant() {
  if (granting.value) return
  if (!grantForm.requestId.trim()) grantForm.requestId = newRequestId()
  granting.value = true
  errorText.value = ''
  try {
    const res = await api.ops.grant({
      owner: grantForm.owner.trim(),
      points: Number(grantForm.points),
      requestId: grantForm.requestId.trim(),
      note: grantForm.note,
    }, secret.value, actor.value)
    toast(res.already ? `幂等命中：该请求号已发放过（当前余额 ${res.balance}）` : `已发放 ${res.points} 积分，当前余额 ${res.balance}`, 'success')
    grantForm.requestId = newRequestId()
    grantForm.note = ''
    await loadDashboard(true)
    if (ownerQuery.value.trim() === grantForm.owner.trim()) await searchOwner()
  } catch (e) {
    errorText.value = friendlyError(e, '人工发放失败')
    toast(errorText.value, 'error')
  } finally {
    granting.value = false
  }
}

onMounted(async () => {
  try {
    secret.value = sessionStorage.getItem(SECRET_KEY) || ''
    actor.value = sessionStorage.getItem(ACTOR_KEY) || 'ops-admin'
  } catch { /* 忽略隐私模式 */ }
  if (!grantForm.requestId) grantForm.requestId = newRequestId()
  if (secret.value) await loadDashboard()
  await loadThemes()
})
</script>

<template>
  <div class="ops-page" data-testid="ops-page">
    <!-- 登录门禁：未通过密钥校验前不请求/不渲染任何运营数据 -->
    <section v-if="!authed" class="ops-lock" data-testid="ops-lock">
      <p class="ops-kicker">MUSIC REEL · OPERATIONS</p>
      <h1>积分运营后台</h1>
      <p class="ops-lock-hint">管理入口需要运营密钥鉴权；所有操作（生成/禁用兑换码、人工发放）都会写入审计日志。</p>
      <form class="ops-lock-form" @submit.prevent="login">
        <label>
          <span>运营密钥</span>
          <input v-model="secret" type="password" autocomplete="off" placeholder="x-ops-secret（仅保存在本标签页）" data-testid="ops-secret-input" />
        </label>
        <label>
          <span>操作人（写入审计）</span>
          <input v-model="actor" type="text" maxlength="32" placeholder="如：小王" data-testid="ops-actor-input" />
        </label>
        <p v-if="authError" class="ops-error" data-testid="ops-auth-error">{{ authError }}</p>
        <button type="submit" class="btn-buy" :disabled="loading" data-testid="ops-login">{{ loading ? '验证中…' : '进入运营后台' }}</button>
      </form>
      <p class="ops-lock-note">密钥只通过请求头 x-ops-secret 发送到服务端常量时间校验，不写入前端构建产物、不落 localStorage；关闭标签页自动清除。</p>
    </section>

    <template v-else>
      <header class="ops-head">
        <div>
          <p class="ops-kicker">MUSIC REEL · OPERATIONS</p>
          <h1>积分运营后台</h1>
        </div>
        <div class="ops-head-actions">
          <span class="ops-actor" data-testid="ops-current-actor">操作人：{{ actor }}</span>
          <select v-model.number="days" aria-label="统计周期" data-testid="ops-days" @change="changeDays">
            <option :value="7">近 7 天</option>
            <option :value="30">近 30 天</option>
            <option :value="90">近 90 天</option>
          </select>
          <button type="button" class="btn-mini ghost" :disabled="loading" data-testid="ops-refresh" @click="loadDashboard()">{{ loading ? '刷新中…' : '刷新看板' }}</button>
          <button type="button" class="btn-mini danger" data-testid="ops-logout" @click="logout">退出后台</button>
        </div>
      </header>

      <p v-if="errorText" class="ops-error" data-testid="ops-error">{{ errorText }}</p>

      <!-- 积分看板 -->
      <section v-if="dash" class="ops-section" data-testid="ops-dashboard">
        <h2>积分看板</h2>
        <div class="ops-cards">
          <article class="ops-card"><span>账户数</span><b data-testid="ops-stat-accounts">{{ dash.summary.accounts }}</b></article>
          <article class="ops-card"><span>总积分余额</span><b data-testid="ops-stat-balance">{{ dash.summary.totalBalance }}</b></article>
          <article class="ops-card"><span>期间发放</span><b data-testid="ops-stat-issued">{{ dash.summary.issuedPoints }}</b></article>
          <article class="ops-card"><span>期间扣减</span><b data-testid="ops-stat-deducted">{{ dash.summary.deductedPoints }}</b></article>
          <article class="ops-card"><span>净增</span><b data-testid="ops-stat-net">{{ dash.summary.netPoints }}</b></article>
          <article class="ops-card"><span>已支付订单</span><b data-testid="ops-stat-orders">{{ dash.summary.ordersPaidCount }} 笔</b><small>{{ fmtYuan(dash.summary.ordersPaidAmountFen) }}</small></article>
          <article class="ops-card"><span>付费账号 / 客单价</span><b data-testid="ops-stat-paid-accounts">{{ dash.summary.paidAccounts }} / {{ fmtYuan(dash.summary.avgOrderAmountFen) }}</b></article>
          <article class="ops-card"><span>期间支付</span><b data-testid="ops-stat-period-orders">{{ dash.summary.periodPaidCount }} 笔</b><small>{{ fmtYuan(dash.summary.periodPaidAmountFen) }}</small></article>
          <article class="ops-card"><span>待支付订单</span><b data-testid="ops-stat-pending-orders">{{ dash.summary.pendingOrders }} 笔</b></article>
          <article class="ops-card"><span>期间过期积分</span><b data-testid="ops-stat-expired">{{ dash.summary.expiredPoints }}</b></article>
          <article class="ops-card"><span>生效兑换码 / 已核销</span><b data-testid="ops-stat-vouchers">{{ dash.summary.activeVouchers }} / {{ dash.summary.redeemedUses }}</b></article>
          <article class="ops-card"><span>最近对账</span><b data-testid="ops-stat-reconcile">{{ dash.summary.latestReconcile ? dash.summary.latestReconcile.status : '暂无' }}</b><small v-if="dash.summary.latestReconcile">差异 {{ dash.summary.latestReconcile.diffCount }} · {{ fmtTime(dash.summary.latestReconcile.startedAt) }}</small></article>
        </div>

        <div class="ops-daily" data-testid="ops-daily">
          <h3>近 {{ Math.min(14, days) }} 天走势（发放 / 扣减）</h3>
          <div v-for="d in dailyRecent" :key="d.date" class="ops-day-row">
            <span class="ops-day-date">{{ d.date.slice(5) }}</span>
            <div class="ops-bar-track"><i class="ops-bar in" :style="{ width: barWidth(d.issued) }" title="发放"></i><i class="ops-bar out" :style="{ width: barWidth(d.deducted) }" title="扣减"></i></div>
            <span class="ops-day-num">+{{ d.issued }} / -{{ d.deducted }}</span>
          </div>
        </div>
      </section>

      <!-- 单归属查询 -->
      <section class="ops-section" data-testid="ops-owner-section">
        <h2>归属查询</h2>
        <div class="ops-inline-form">
          <input v-model="ownerQuery" type="text" placeholder="访客 v_... 或账号 adep_user_..." data-testid="ops-owner-input" @keyup.enter="searchOwner" />
          <button type="button" class="btn-mini" :disabled="ownerLoading" data-testid="ops-owner-search" @click="searchOwner">{{ ownerLoading ? '查询中…' : '查询' }}</button>
        </div>
        <div v-if="ownerResult" class="ops-owner-result" data-testid="ops-owner-result">
          <p><b>{{ ownerResult.owner }}</b> · 当前余额 <strong data-testid="ops-owner-balance">{{ ownerResult.balance }}</strong> 积分</p>
          <div class="ops-two-col">
            <div>
              <h3>最近积分明细</h3>
              <ul class="ops-list">
                <li v-for="l in ownerResult.ledger" :key="l.id"><span>{{ fmtTime(l.createdAt) }} · {{ l.memo || l.reason }}</span><b :class="{ neg: l.delta < 0 }">{{ l.delta > 0 ? '+' : '' }}{{ l.delta }}</b></li>
                <li v-if="!ownerResult.ledger.length" class="muted">暂无流水</li>
              </ul>
            </div>
            <div>
              <h3>最近订单 / 兑换码</h3>
              <ul class="ops-list">
                <li v-for="o in ownerResult.orders" :key="o.id"><span>{{ fmtTime(o.createdAt) }} · {{ o.points }} 积分 · {{ o.status }}</span><b>{{ fmtYuan(o.amountFen) }}</b></li>
                <li v-for="v in ownerResult.voucherRedemptions" :key="v.id"><span>{{ fmtTime(v.createdAt) }} · {{ v.memo }}</span><b class="pos">+{{ v.delta }}</b></li>
                <li v-if="!ownerResult.orders.length && !ownerResult.voucherRedemptions.length" class="muted">暂无记录</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <!-- 兑换码生成 -->
      <section class="ops-section" data-testid="ops-voucher-section">
        <h2>兑换码批量生成</h2>
        <form class="ops-grid-form" data-testid="ops-voucher-form" @submit.prevent="submitVouchers">
          <label><span>每张积分</span><input v-model.number="voucherForm.points" type="number" min="1" max="100000" required data-testid="ops-voucher-points" /></label>
          <label><span>数量（1~50）</span><input v-model.number="voucherForm.count" type="number" min="1" max="50" required data-testid="ops-voucher-count" /></label>
          <label><span>每码可用次数（0=不限）</span><input v-model.number="voucherForm.maxUses" type="number" min="0" max="1000" required data-testid="ops-voucher-maxuses" /></label>
          <label><span>过期时间（可选）</span><input v-model="voucherForm.expiresAt" type="datetime-local" data-testid="ops-voucher-expires" /></label>
          <label class="wide"><span>备注（可选）</span><input v-model="voucherForm.note" type="text" maxlength="200" placeholder="如：圣诞活动 / 客诉补偿" data-testid="ops-voucher-note" /></label>
          <button type="submit" class="btn-buy" :disabled="creating" data-testid="ops-voucher-submit">{{ creating ? '生成中…' : '生成兑换码' }}</button>
        </form>
        <div v-if="createdBatch" class="ops-created" data-testid="ops-created-codes">
          <div class="ops-created-head">
            <b>本批兑换码（仅本次显示，请立即复制保存）</b>
            <button type="button" class="btn-mini" :disabled="copying" data-testid="ops-copy-codes" @click="copyCodes">{{ copying ? '复制中…' : '复制全部' }}</button>
          </div>
          <p class="ops-created-meta">批次 {{ createdBatch.batchId }} · {{ createdBatch.points }} 积分/张 · 每码 {{ createdBatch.maxUses === 0 ? '不限' : createdBatch.maxUses + ' 次' }} · 共 {{ createdBatch.count }} 张</p>
          <code v-for="c in createdBatch.codes" :key="c" class="ops-code" data-testid="ops-created-code">{{ c }}</code>
          <p class="ops-warn">服务端只保存兑换码哈希与末 4 位掩码，关闭/刷新后无法再次查看明文。</p>
        </div>

        <h3>兑换码列表（仅显示掩码）</h3>
        <div class="ops-table-wrap">
          <table class="ops-table" data-testid="ops-vouchers">
            <thead><tr><th>掩码</th><th>积分</th><th>已用 / 上限</th><th>状态</th><th>过期时间</th><th>备注</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-for="v in dash.vouchers" :key="v.id" :data-voucher-id="v.id">
                <td><code>{{ v.codeMask }}</code></td>
                <td>{{ v.points }}</td>
                <td>{{ v.usedCount }} / {{ v.maxUses === 0 ? '不限' : v.maxUses }}</td>
                <td><span class="ops-status" :class="v.effectiveStatus">{{ voucherStatusText(v) }}</span></td>
                <td>{{ v.expiresAt ? fmtTime(v.expiresAt) : '不过期' }}</td>
                <td>{{ v.note || '—' }}</td>
                <td>
                  <button type="button" class="btn-mini" :class="v.status === 'active' ? 'danger' : ''" :disabled="actingVoucherId === v.id || v.effectiveStatus === 'expired'" :data-testid="'ops-voucher-toggle-' + v.id" @click="toggleVoucher(v)">
                    {{ actingVoucherId === v.id ? '处理中…' : (v.status === 'active' ? '禁用' : '启用') }}
                  </button>
                </td>
              </tr>
              <tr v-if="!dash.vouchers.length"><td colspan="7" class="muted">暂无兑换码，先在上方批量生成。</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- 人工发放 -->
      <section class="ops-section" data-testid="ops-grant-section">
        <h2>人工发放积分</h2>
        <p class="ops-sub">按归属（访客 v_... 或账号 adep_user_...）直接发放；同一请求号重复提交幂等不重复加分，所有发放写入审计。</p>
        <form class="ops-grid-form" data-testid="ops-grant-form" @submit.prevent="submitGrant">
          <label><span>归属（v_... / adep_user_...）</span><input v-model="grantForm.owner" type="text" required placeholder="v_... 或 adep_user_123" data-testid="ops-grant-owner" /></label>
          <label><span>发放积分</span><input v-model.number="grantForm.points" type="number" min="1" max="100000" required data-testid="ops-grant-points" /></label>
          <label><span>幂等请求号（自动生成）</span><input v-model="grantForm.requestId" type="text" maxlength="64" required data-testid="ops-grant-requestid" /></label>
          <label class="wide"><span>备注（可选）</span><input v-model="grantForm.note" type="text" maxlength="200" placeholder="如：客诉补偿 / 活动奖励" data-testid="ops-grant-note" /></label>
          <button type="submit" class="btn-buy" :disabled="granting" data-testid="ops-grant-submit">{{ granting ? '发放中…' : '确认发放' }}</button>
        </form>
      </section>

      <!-- 每周主题挑战发布（E-29） -->
      <section class="ops-section" data-testid="ops-theme-section">
        <h2>每周主题挑战</h2>
        <p class="ops-sub">发布当前主题（起止时间窗内接受投稿）；结束主题即不再接受新投稿，历史保留。</p>
        <form class="ops-grid-form" data-testid="ops-theme-form" @submit.prevent="createTheme">
          <label><span>主题标题</span><input v-model="themeForm.title" type="text" maxlength="60" required placeholder="如：云端音乐盒" data-testid="ops-theme-title" /></label>
          <label><span>场景标签（可选）</span><input v-model="themeForm.scene" type="text" maxlength="40" placeholder="云端音乐盒 / 赛博都市 …" data-testid="ops-theme-scene" /></label>
          <label><span>开始时间</span><input v-model="themeForm.startAt" type="datetime-local" required data-testid="ops-theme-start" /></label>
          <label><span>结束时间</span><input v-model="themeForm.endAt" type="datetime-local" required data-testid="ops-theme-end" /></label>
          <label class="wide"><span>主题描述（可选）</span><input v-model="themeForm.description" type="text" maxlength="500" placeholder="围绕哪一种场景或材质创作" data-testid="ops-theme-desc" /></label>
          <label class="wide"><span>封面地址（可选）</span><input v-model="themeForm.coverUrl" type="text" maxlength="512" placeholder="https://…" data-testid="ops-theme-cover" /></label>
          <button type="submit" class="btn-buy" :disabled="themeBusy" data-testid="ops-theme-submit">{{ themeBusy ? '发布中…' : '发布主题' }}</button>
        </form>

        <div v-if="themes.length" class="ops-theme-list">
          <div v-for="t in themes" :key="t.id" class="ops-theme-item" :class="{ open: t.open }">
            <div class="ops-theme-main">
              <b>{{ t.title }}</b>
              <span class="muted">{{ t.open ? '进行中 · ' : '已结束 · ' }}{{ t.scene || '未标注场景' }}</span>
            </div>
            <button v-if="t.open" type="button" class="btn-mini danger" :disabled="themeBusy" data-testid="ops-theme-end" @click="endTheme(t.id)">结束投稿</button>
          </div>
        </div>
      </section>

      <!-- 审计日志 -->
      <section v-if="dash" class="ops-section" data-testid="ops-audit-section">
        <h2>最近审计日志</h2>
        <div class="ops-table-wrap">
          <table class="ops-table" data-testid="ops-audit">
            <thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>对象</th><th>摘要</th></tr></thead>
            <tbody>
              <tr v-for="a in dash.audit" :key="a.id">
                <td>{{ fmtTime(a.createdAt) }}</td>
                <td>{{ a.actor }}</td>
                <td>{{ actionLabel(a.action) }}</td>
                <td><code>{{ a.target }}</code></td>
                <td class="ops-detail">{{ JSON.stringify(a.detail) }}</td>
              </tr>
              <tr v-if="!dash.audit.length"><td colspan="5" class="muted">暂无审计记录</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- 最近流水 -->
      <section v-if="dash" class="ops-section" data-testid="ops-recent-ledger-section">
        <h2>最近积分流水</h2>
        <div class="ops-table-wrap">
          <table class="ops-table" data-testid="ops-recent-ledger">
            <thead><tr><th>时间</th><th>归属</th><th>变动</th><th>原因</th><th>备注</th><th>余额</th></tr></thead>
            <tbody>
              <tr v-for="l in dash.recentLedger" :key="l.id">
                <td>{{ fmtTime(l.createdAt) }}</td>
                <td><code>{{ l.owner }}</code></td>
                <td :class="l.delta < 0 ? 'neg' : 'pos'">{{ l.delta > 0 ? '+' : '' }}{{ l.delta }}</td>
                <td>{{ l.reason }}</td>
                <td>{{ l.memo || '—' }}</td>
                <td>{{ l.balanceAfter }}</td>
              </tr>
              <tr v-if="!dash.recentLedger.length"><td colspan="6" class="muted">暂无流水</td></tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.ops-page { max-width: 1180px; margin: 0 auto; padding: 20px 16px 60px; color: var(--text, #eef0ff); }
.ops-kicker { margin: 0 0 4px; font-size: 10px; letter-spacing: 0.22em; color: var(--text-3, #99a0c0); font-weight: 700; }
.ops-page h1 { margin: 0; font-size: 24px; }
.ops-page h2 { margin: 0 0 12px; font-size: 17px; }
.ops-page h3 { margin: 14px 0 8px; font-size: 13.5px; color: var(--text-2, #c3c8e6); }
.ops-lock { max-width: 460px; margin: 40px auto; padding: 24px; border-radius: 20px; background: linear-gradient(180deg, rgba(30,33,58,0.98), rgba(18,20,36,0.98)); border: 1px solid rgba(255,255,255,0.14); box-shadow: 0 24px 70px rgba(0,0,0,0.4); }
.ops-lock-hint { margin: 10px 0 16px; font-size: 13px; line-height: 1.6; color: var(--text-2, #c3c8e6); }
.ops-lock-form { display: grid; gap: 12px; }
.ops-lock-form .btn-buy, .ops-grid-form .btn-buy { min-height: 42px; padding: 10px 14px; border: none; border-radius: 10px; cursor: pointer; font-weight: 700; font-size: 13.5px; color: #1b1830; background: linear-gradient(135deg, #ffc7e4, #b8a4ff 55%, #8fd2ff); }
.ops-lock-form .btn-buy:disabled, .ops-grid-form .btn-buy:disabled { opacity: 0.6; cursor: default; }
.ops-lock-form label, .ops-grid-form label { display: grid; gap: 5px; font-size: 12px; color: var(--text-2, #c3c8e6); }
.ops-lock-form input, .ops-grid-form input, .ops-inline-form input, .ops-head select { width: 100%; padding: 9px 11px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.16); background: rgba(255,255,255,0.06); color: var(--text, #fff); font-size: 13px; }
.ops-lock-note { margin: 14px 0 0; font-size: 11.5px; line-height: 1.6; color: var(--text-3, #99a0c0); }
.ops-error { margin: 10px 0; padding: 9px 12px; border-radius: 10px; background: rgba(255,120,140,0.12); border: 1px solid rgba(255,120,140,0.32); color: #ffb3c0; font-size: 12.5px; }
.ops-head { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; align-items: center; margin-bottom: 16px; }
.ops-head-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.ops-head select { width: auto; }
.ops-actor { font-size: 12px; color: var(--text-2, #c3c8e6); }
.ops-section { margin: 16px 0; padding: 16px; border-radius: 16px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1); }
.ops-sub { margin: -4px 0 12px; font-size: 12px; line-height: 1.6; color: var(--text-3, #99a0c0); }
.ops-cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.ops-card { padding: 12px; border-radius: 12px; background: rgba(255,255,255,0.055); border: 1px solid rgba(255,255,255,0.1); display: grid; gap: 4px; }
.ops-card span { font-size: 11.5px; color: var(--text-3, #99a0c0); }
.ops-card b { font-size: 22px; color: #ffd78a; line-height: 1.2; }
.ops-card small { font-size: 11.5px; color: var(--text-2, #c3c8e6); }
.ops-day-row { display: grid; grid-template-columns: 46px 1fr 96px; align-items: center; gap: 8px; margin: 5px 0; font-size: 11.5px; color: var(--text-2, #c3c8e6); }
.ops-day-num { text-align: right; }
.ops-bar-track { position: relative; height: 10px; border-radius: 999px; background: rgba(255,255,255,0.07); overflow: hidden; }
.ops-bar { position: absolute; inset: 0 auto 0 0; border-radius: 999px; }
.ops-bar.in { background: rgba(139,232,192,0.75); }
.ops-bar.out { background: rgba(255,145,165,0.8); top: 6px; height: 4px; }
.ops-inline-form { display: flex; gap: 8px; flex-wrap: wrap; }
.ops-inline-form input { flex: 1 1 260px; }
.ops-grid-form { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; align-items: end; }
.ops-grid-form .wide { grid-column: span 2; }
.ops-grid-form .btn-buy { grid-column: span 2; }
.ops-created { margin: 14px 0; padding: 12px; border-radius: 12px; background: rgba(139,232,192,0.08); border: 1px solid rgba(139,232,192,0.28); }
.ops-created-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.ops-created-meta { margin: 6px 0; font-size: 11.5px; color: var(--text-2, #c3c8e6); }
.ops-code { display: inline-block; margin: 4px 6px 0 0; padding: 5px 8px; border-radius: 8px; background: rgba(0,0,0,0.3); color: #b6f2d2; font-size: 12.5px; user-select: all; }
.ops-warn { margin: 8px 0 0; font-size: 11.5px; color: #ffd08a; }
.ops-table-wrap { overflow-x: auto; }
.ops-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.ops-table th, .ops-table td { text-align: left; padding: 8px 8px; border-bottom: 1px solid rgba(255,255,255,0.08); vertical-align: top; }
.ops-table th { color: var(--text-3, #99a0c0); font-weight: 600; white-space: nowrap; }
.ops-table code, .ops-owner-result code { font-size: 11.5px; color: #c7d4ff; word-break: break-all; }
.ops-detail { max-width: 360px; word-break: break-all; color: var(--text-3, #99a0c0); }
.ops-status { padding: 2px 8px; border-radius: 999px; font-size: 11px; }
.ops-status.active { color: #a9f0d0; background: rgba(139,232,192,0.14); }
.ops-status.disabled { color: #ffb3c0; background: rgba(255,120,140,0.14); }
.ops-status.expired { color: #ffd08a; background: rgba(255,208,138,0.14); }
.ops-owner-result { margin-top: 12px; padding: 12px; border-radius: 12px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1); }
.ops-two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.ops-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 5px; font-size: 12px; }
.ops-list li { display: flex; justify-content: space-between; gap: 8px; color: var(--text-2, #c3c8e6); }
.pos { color: #b6f2d2; }
.neg { color: #ffb3c0; }
.muted { color: var(--text-3, #99a0c0); }
@media (max-width: 760px) {
  .ops-page { padding: 14px 10px 44px; }
  .ops-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ops-grid-form { grid-template-columns: 1fr 1fr; }
  .ops-grid-form .wide, .ops-grid-form .btn-buy { grid-column: span 2; }
  .ops-two-col { grid-template-columns: 1fr; }
}
@media (max-width: 440px) {
  .ops-lock { margin: 12px auto; padding: 18px 16px; }
  .ops-cards { grid-template-columns: 1fr 1fr; }
  .ops-grid-form { grid-template-columns: 1fr; }
  .ops-grid-form .wide, .ops-grid-form .btn-buy { grid-column: span 1; }
  .ops-head-actions { width: 100%; }
}
</style>
