<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { api } from '../api.js'
import { closePointsCenter, DEFAULT_EXPORT_HD_COST, pointsState, pointsUi, refreshPoints } from '../points.js'
import { accountState, loginWithAdep, logoutAndReset, logoutAllAndReset, canUseWechatLogin, needsWechatBrowserGuide } from '../account.js'
import ConfirmDialog from './ConfirmDialog.vue'
import {
  POINT_REASON_LABELS,
  ORDER_STATUS_LABELS,
  BIZ_TYPE_LABELS,
  INVOICE_STATUS_LABELS,
  INVOICE_TITLE_TYPE_LABELS,
} from '../points.js'
import { friendlyError, base64ToBytes, downloadBlob, toast } from '../ui.js'
import { buildCsv, csvBlob, csvFilename } from '../pointsCsv.js'

// PAY-13：embedded=true 时作为 #/points 独立页面内容渲染（不再套固定遮罩浮层）；默认仍是兼容旧入口的模态浮层。
const props = defineProps({
  embedded: { type: Boolean, default: false },
  initialTab: { type: String, default: '' },
  initialOrder: { type: String, default: '' },
  initialInvoice: { type: String, default: '' },
})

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
const guestPaidCta = ref(false)
// 退出二次确认：普通退出 / 退出全部设备（后者撤销该账号所有会话）
const logoutConfirmOpen = ref(false)
const logoutAllConfirmOpen = ref(false)
function confirmLogout() {
  logoutConfirmOpen.value = false
  logoutAndReset()
}
function confirmLogoutAll() {
  logoutAllConfirmOpen.value = false
  logoutAllAndReset()
}
const pay = ref(null)
const syncing = ref(false)
const payStatusText = ref('')
// 支付成功确认弹窗（充值到账后醒目提示，用户点确认关闭）
const paySuccess = ref(null)
const paySuccessConfirm = ref(null)
const POLL_INTERVAL_MS = 2500
const MAX_POLLS = 240
const ALIPAY_WINDOW_NAME = 'music-reel-alipay'
let pollTimer = null
let pollCount = 0
let syncQueued = false

// ---------- 页签（PAY-03；后续 PAY-05 发票页签在此追加） ----------
const TABS = [
  { id: 'recharge', label: '购买积分', testid: 'tab-recharge' },
  { id: 'earn', label: '免费领积分', testid: 'tab-earn' },
  { id: 'orders', label: '充值记录', testid: 'tab-orders' },
  { id: 'ledger', label: '积分明细', testid: 'tab-ledger' },
  { id: 'invoices', label: '发票', testid: 'tab-invoices' },
  { id: 'redeem', label: '兑换码', testid: 'tab-redeem' },
]
const ORDER_FILTERS = [
  { id: '', label: '全部' },
  { id: 'pending', label: '待支付' },
  { id: 'paid', label: '已支付' },
  { id: 'closed', label: '已关闭' },
  { id: 'refunded', label: '已退款' },
]
const activeTab = ref('recharge')

const CHANNEL_LABELS = { wechatpay: '微信支付', alipay: '支付宝', sandbox: '沙盒测试' }

// PAY-12：积分用途 / 各档位消耗 / 当前积分预计可用次数（0=免费；单价以后端 pricing 为准）。
const aiMusicCost = computed(() => Math.max(0, Math.floor(Number(pointsState.pricing?.aiMusicCost ?? 10) || 0)))
const exportHdCost = computed(() => Math.max(0, Math.floor(Number(pointsState.pricing?.exportHdCost ?? DEFAULT_EXPORT_HD_COST) || 0)))
const usageGuide = computed(() => {
  const bal = Math.max(0, Number(pointsState.balance) || 0)
  const uses = (cost) => (cost <= 0 ? '免费不限' : `${Math.floor(bal / cost)} 次`)
  return [
    { id: 'ai-music', title: 'AI 音乐生成', desc: '站点统一 AI 音乐模型按首生成（自带 Key 不扣积分）', cost: aiMusicCost.value, uses: uses(aiMusicCost.value) },
    { id: 'export-hd', title: '高清视频导出', desc: '高码率成片（最高 12Mbps，标准导出仍免费）', cost: exportHdCost.value, uses: uses(exportHdCost.value) },
  ]
})
const hdShortfall = computed(() => Math.max(0, exportHdCost.value - (Number(pointsState.balance) || 0)))

const packages = computed(() => pointsState.packages)
// 渠道启停由 adep 平台统一控制：后端 /api/points 返回的 channels 即平台当前启用的渠道；
// 前端不再在空列表时回落 wechatpay（平台全关 ⇒ 如实展示「在线支付暂未开放」）。
const channelOptions = computed(() => {
  const enabled = Array.isArray(pointsState.channels) ? pointsState.channels : []
  return PAY_CHANNELS.filter((ch) => enabled.includes(ch.id))
})
const activeChannel = computed(() => {
  const options = channelOptions.value
  if (options.length === 0) return ''
  return options.some((ch) => ch.id === payChannel.value) ? payChannel.value : options[0].id
})
const isAlipayRedirect = computed(() => {
  // 支付宝跳转渠道一律走新窗口：payUrl 可能是平台托管收银页（adep.top/pay/:orderNo，默认）
  // 或历史的渠道直连地址；平台页会自动拉起支付宝并在支付后通知原标签、自动关闭自身。
  return !!pay.value && pay.value.channel === 'alipay'
})

// ---------- 充值记录（订单分页/筛选/隔离） ----------
const ordersState = reactive({ items: [], total: 0, limit: 20, offset: 0, loading: false, error: '', loaded: false })
const orderStatusFilter = ref('')
const detailOrder = ref(null)
const closingId = ref('')

// ---------- PAY-07 订单倒计时 / 兑换码 ----------
const nowTick = ref(Date.now())
let countdownTimer = null
const redeemCode = ref('')
const redeeming = ref(false)
const redeemError = ref('')
const redeemNotice = ref('')

/** 待支付订单剩余秒数；非 pending / 无过期时间 → null。到期返回 0。 */
function orderCountdownSec(order) {
  if (!order || order.status !== 'pending' || !order.expiresAt) return null
  const sec = Math.ceil((Number(order.expiresAt) - nowTick.value) / 1000)
  return sec > 0 ? sec : 0
}

function formatCountdown(sec) {
  if (sec == null) return ''
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** 临近过期积分提示：有 X 积分将在 Y 天内过期（后端已按提醒天数过滤）。 */
const expiryNotice = computed(() => {
  const e = pointsState.expiry
  if (!e.expireEnabled || !e.expiringSoonPoints || e.expiringSoonPoints <= 0) return null
  return { points: e.expiringSoonPoints, days: e.remindDays, earliest: e.earliestExpireAt }
})

// ---------- 积分明细（流水分页/筛选/汇总/导出） ----------
const ledgerState = reactive({
  items: [],
  total: 0,
  limit: 20,
  offset: 0,
  loading: false,
  error: '',
  loaded: false,
  summary: { balance: 0, recharge: 0, consume: 0, refund: 0, grant: 0, expire: 0, adminAdjust: 0, count: 0 },
})
const ledgerReason = ref('')
const ledgerFrom = ref('')
const ledgerTo = ref('')
const exporting = ref(false)

// ---------- 发票（PAY-05）：抬头管理 / 可开票订单多选 / 申请记录 / 下载 ----------
const INVOICE_ELIGIBLE_PAGE = 100
const INVOICE_NOTE_MAX = 200
const invoiceState = reactive({
  titles: [],
  eligible: [],
  eligibleTotal: 0,
  applications: [],
  appsTotal: 0,
  titlesLoading: false,
  eligibleLoading: false,
  eligibleLoadingMore: false,
  appsLoading: false,
  titlesError: '',
  eligibleError: '',
  appsError: '',
  titlesLoaded: false,
  eligibleLoaded: false,
  appsLoaded: false,
  selected: new Set(),
  note: '',
  submitting: false,
  submitError: '',
  submitOk: '',
  highlightAppId: '',
  downloadingId: '',
})
const activeTitleId = ref('')
const titleModalOpen = ref(false)
const titleFormError = ref('')
const confirmDeleteTitleId = ref('')
const preselectOrderNo = ref('')
const invoiceFocusId = ref('')
const invoiceKnownStatuses = new Map()
let invoicePollTimer = null
let invoicePolling = false
let invoiceInitialized = false
let deepLinkReady = false
const titleForm = reactive({
  id: '',
  titleType: 'personal',
  title: '',
  taxId: '',
  email: '',
  phone: '',
  address: '',
  bankName: '',
  bankAccount: '',
  isDefault: false,
})

const invoiceStatusLabel = (s) => INVOICE_STATUS_LABELS[s] || s || '—'
const invoiceTitleTypeLabel = (t) => INVOICE_TITLE_TYPE_LABELS[t] || t || '—'

const LEDGER_HEADERS = [
  { key: 'createdAt', label: '时间' },
  { key: 'reasonLabel', label: '类型' },
  { key: 'delta', label: '变动积分' },
  { key: 'balanceAfter', label: '变动后余额' },
  { key: 'memo', label: '用途' },
  { key: 'bizLabel', label: '业务类型' },
  { key: 'bizId', label: '业务单号' },
  { key: 'orderId', label: '关联订单' },
]

const reasonLabel = (r) => POINT_REASON_LABELS[r] || r || '—'
const statusLabel = (s) => ORDER_STATUS_LABELS[s] || s || '—'
const bizLabel = (b) => BIZ_TYPE_LABELS[b] || b || '—'
const channelLabel = (c) => CHANNEL_LABELS[c] || c || '—'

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
  syncQueued = false
}

async function reload() {
  try {
    await refreshPoints()
  } catch {
    /* 静默：页面顶部仍显示上次余额 */
  }
}

function markGuestPaidCta() {
  if (!accountState.loggedIn) guestPaidCta.value = true
}
watch(() => accountState.loggedIn, (loggedIn) => {
  if (loggedIn) guestPaidCta.value = false
})

function startPay(order) {
  if (!order?.payUrl) {
    errorText.value = '订单缺少收银台地址，请刷新订单状态后重试'
    return
  }
  errorText.value = ''
  notice.value = ''
  guestPaidCta.value = false
  payStatusText.value = '等待支付…'
  pay.value = { id: order.id, payUrl: order.payUrl, points: order.points, channel: order.channel || activeChannel.value, expiresAt: order.expiresAt ?? null }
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

// 支付成功统一收口：刷新余额/订单后弹出醒目的充值成功确认弹窗（覆盖支付浮层 / 订单刷新 / 关单核验三条到账路径）。
async function announcePaid(res, fallback) {
  stopPoll()
  const order = res?.order ?? {}
  const points = Number(order.points ?? fallback?.points ?? pay.value?.points ?? 0)
  const amountFen = Number(order.amountFen ?? fallback?.amountFen ?? 0)
  const channel = String(order.channel ?? fallback?.channel ?? pay.value?.channel ?? '')
  const orderId = String(order.id ?? fallback?.id ?? pay.value?.id ?? '')
  payStatusText.value = ''
  errorText.value = ''
  notice.value = ''
  markGuestPaidCta()
  await reload()
  if (ordersState.loaded) await loadOrders(true)
  paySuccess.value = {
    orderId,
    points,
    amountFen,
    channel,
    balance: Number(pointsState.balance) || 0,
  }
  nextTick(() => {
    try {
      paySuccessConfirm.value?.focus?.()
    } catch {
      /* 忽略 */
    }
  })
}

function closePaySuccess() {
  paySuccess.value = null
}

function viewPaidOrders() {
  paySuccess.value = null
  setTab('orders')
}

async function onPaid(res) {
  const fallback = {
    id: pay.value?.id,
    points: res?.order?.points ?? pay.value?.points ?? 0,
    channel: pay.value?.channel ?? '',
  }
  pay.value = null
  await announcePaid(res, fallback)
}

async function onClosed() {
  stopPoll()
  pay.value = null
  payStatusText.value = ''
  notice.value = ''
  errorText.value = '订单已关闭，请重新下单'
  await reload()
  if (ordersState.loaded) await loadOrders(true)
}

async function syncCurrent(silent) {
  if (!pay.value) return
  // 支付成功 postMessage 与轮询可能同时到达：在途期间不丢触发，结束后立即补查一次。
  if (syncing.value) {
    syncQueued = true
    return
  }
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
    if (syncQueued) {
      syncQueued = false
      if (pay.value) syncCurrent(true)
    }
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

// 支付宝收银台在新窗口打开：必须用 window.open（保留脚本打开关系），回跳页才能 window.close() 自动关掉自己。
function openAlipay() {
  const url = pay.value?.payUrl
  if (!url) return
  if (typeof window === 'undefined') return
  const win = window.open(url, ALIPAY_WINDOW_NAME)
  if (!win) {
    errorText.value = '浏览器拦截了支付宝支付窗口，请允许本站弹出窗口后重试'
    return
  }
  errorText.value = ''
  try {
    win.focus?.()
  } catch {
    /* 忽略 */
  }
}

async function buy(pkg) {
  if (!activeChannel.value) {
    errorText.value = '在线支付暂未开放，请稍后再试'
    return
  }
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

// ---------- 兑换码兑换（同访客同码幂等；成功/重复/错误反馈并刷新余额与明细） ----------
async function submitRedeem() {
  if (redeeming.value) return
  const code = redeemCode.value.trim()
  if (!code) {
    redeemError.value = '请输入兑换码'
    return
  }
  redeeming.value = true
  redeemError.value = ''
  redeemNotice.value = ''
  try {
    const res = await api.points.redeem(code)
    redeemNotice.value = res?.already ? '该兑换码已兑换过，未重复发放' : `兑换成功，已到账 ${res?.points ?? ''} 积分`
    redeemCode.value = ''
    await reload()
    if (ordersState.loaded) await loadOrders(true)
    if (ledgerState.loaded) await loadLedger(true)
  } catch (e) {
    const code = e?.code || ''
    if (code === 'REDEEM_CODE_EXHAUSTED' || e?.status === 409) redeemError.value = '兑换码已被领完'
    else if (code === 'REDEEM_CODE_NOT_FOUND' || code === 'REDEEM_DISABLED' || e?.status === 404) redeemError.value = '兑换码无效或已禁用'
    else redeemError.value = friendlyError(e, '兑换失败，请稍后重试')
  } finally {
    redeeming.value = false
  }
}

// ---------- 免费领积分：公众号关注奖励 / 每日签到（仅登录账号可领，奖励绑定账号） ----------
const MP_POLL_INTERVAL_MS = 3000
const mpStatus = ref(null)
const mpLoading = ref(false)
const mpLoaded = ref(false)
const mpError = ref('')
const mpBusy = ref(false)
const mpQr = ref(null)
const mpQrExpired = ref(false)
const mpLoginBusy = ref(false)
let mpPollTimer = null
let mpUnmounted = false

function mpErrorText(e, fallback = '操作失败，请稍后重试') {
  return e?.message || fallback
}

function stopMpPoll() {
  if (mpPollTimer) {
    clearInterval(mpPollTimer)
    mpPollTimer = null
  }
}

function resetMpState() {
  stopMpPoll()
  mpStatus.value = null
  mpLoaded.value = false
  mpError.value = ''
  mpQr.value = null
  mpQrExpired.value = false
  mpBusy.value = false
  mpLoading.value = false
}

function applyMpResult(result) {
  const base = mpStatus.value
  if (!base || !result) return
  mpStatus.value = {
    ...base,
    bound: !!result.bound,
    followed: !!result.followed,
    followClaimed: !!result.followClaimed,
    checkedInToday: !!result.checkedInToday,
    followPoints: Number(result.followPoints ?? base.followPoints),
    checkinPoints: Number(result.checkinPoints ?? base.checkinPoints),
    balance: Number(result.balance ?? base.balance),
    dateKey: result.dateKey || base.dateKey,
  }
}

async function loadMpStatus(silent = false) {
  if (!accountState.loggedIn) {
    resetMpState()
    return
  }
  if (!silent) {
    mpLoading.value = true
    mpError.value = ''
  }
  try {
    const status = await api.points.mpStatus()
    if (mpUnmounted) return
    mpStatus.value = {
      account: status.account || { id: 'mp', name: '公众号', description: '' },
      bound: !!status.bound,
      followed: !!status.followed,
      followClaimed: !!status.followClaimed,
      checkedInToday: !!status.checkedInToday,
      followPoints: Number(status.followPoints ?? 25),
      checkinPoints: Number(status.checkinPoints ?? 2),
      balance: Number(status.balance ?? 0),
      dateKey: status.dateKey || '',
    }
    mpLoaded.value = true
    mpError.value = ''
    // 平台轮询发现已关注：停止轮询并自动领取一次性关注奖励
    if (mpStatus.value.followed) {
      stopMpPoll()
      mpQr.value = null
      mpQrExpired.value = false
      if (!mpStatus.value.followClaimed && !mpBusy.value) await doClaimFollow(true)
    }
  } catch (e) {
    if (mpUnmounted || silent) return
    mpError.value = mpErrorText(e, '免费领积分状态读取失败，请稍后重试')
    mpLoaded.value = true
  } finally {
    if (!silent) mpLoading.value = false
  }
}

function startMpPoll() {
  stopMpPoll()
  mpPollTimer = setInterval(() => {
    if (mpQr.value && Date.now() > Number(mpQr.value.expiresAt || 0)) {
      stopMpPoll()
      mpQrExpired.value = true
      return
    }
    void loadMpStatus(true)
  }, MP_POLL_INTERVAL_MS)
}

async function refreshMpStatusManually() {
  if (mpBusy.value) return
  await loadMpStatus(false)
  if (!mpUnmounted && mpStatus.value && !mpStatus.value.followed) {
    toast('还没检测到关注，请确认已关注公众号后稍等片刻再试', 'info')
  }
}

async function showMpQr() {
  if (mpBusy.value) return
  mpBusy.value = true
  mpError.value = ''
  try {
    const qr = await api.points.mpQrcode()
    if (mpUnmounted) return
    mpQr.value = {
      scene: qr.scene || '',
      qrImageUrl: qr.qrImageUrl || '',
      expiresAt: Number(qr.expiresAt || 0),
      account: qr.account || mpStatus.value?.account || { id: 'mp', name: '公众号' },
      followPoints: Number(qr.followPoints ?? mpStatus.value?.followPoints ?? 25),
      checkinPoints: Number(qr.checkinPoints ?? mpStatus.value?.checkinPoints ?? 2),
    }
    mpQrExpired.value = false
    startMpPoll()
  } catch (e) {
    if (mpUnmounted) return
    mpError.value = mpErrorText(e, '获取关注二维码失败，请稍后重试')
  } finally {
    if (!mpUnmounted) mpBusy.value = false
  }
}

async function doClaimFollow(silent = false) {
  if (mpBusy.value) return
  mpBusy.value = true
  try {
    const result = await api.points.mpClaimFollow()
    if (mpUnmounted) return
    applyMpResult(result)
    mpError.value = ''
    if (result.credited) {
      toast(`关注成功，+${result.points} 积分已到账`, 'success')
      await reload()
      if (ledgerState.loaded) await loadLedger(true)
    } else if (!silent) {
      toast('关注奖励已经领取过了', 'info')
    }
  } catch (e) {
    if (mpUnmounted) return
    const message = mpErrorText(e, '领取关注奖励失败，请稍后重试')
    mpError.value = message
    if (!silent) toast(message, 'error')
  } finally {
    if (!mpUnmounted) mpBusy.value = false
  }
}

async function doCheckin() {
  if (mpBusy.value || mpStatus.value?.checkedInToday) return
  mpBusy.value = true
  mpError.value = ''
  try {
    const result = await api.points.mpCheckin()
    if (mpUnmounted) return
    applyMpResult(result)
    if (result.credited) {
      toast(`签到成功，+${result.points} 积分已到账`, 'success')
      await reload()
      if (ledgerState.loaded) await loadLedger(true)
    } else {
      toast('今天已经签到过了，明天再来', 'info')
    }
  } catch (e) {
    if (mpUnmounted) return
    const message = mpErrorText(e, '签到失败，请稍后重试')
    mpError.value = message
    toast(message, 'error')
  } finally {
    if (!mpUnmounted) mpBusy.value = false
  }
}

// 微信入口可用时按钮文案切「微信登录」，统一走 account.js 的登录入口（桌面弹窗 / 移动整页）
const wechatEntry = computed(() => canUseWechatLogin())
// 普通手机浏览器且平台已开微信能力：给出到微信打开 / 电脑扫码的引导
const wechatGuide = computed(() => needsWechatBrowserGuide())

async function mpLogin() {
  if (mpLoginBusy.value) return
  mpLoginBusy.value = true
  try {
    const res = await loginWithAdep()
    // 桌面弹窗模式不会整页跳转，接口返回后复位忙碌态；整页跳转时页面即将卸载
    if (res && res.mode === 'popup') mpLoginBusy.value = false
  } catch (e) {
    mpLoginBusy.value = false
    toast(mpErrorText(e, '登录跳转失败，请稍后重试'), 'error')
  }
}

watch(
  () => accountState.loggedIn,
  () => {
    resetMpState()
    if (activeTab.value === 'earn') void loadMpStatus(false)
  }
)

/** 倒计时到点：当前收银台订单主动查单；列表里到期订单刷新状态（后端惰性归位，不误关已付订单）。 */
function syncExpiredOrders() {
  if (pay.value && orderCountdownSec(pay.value) === 0) {
    syncCurrent(true)
    return
  }
  const expired = ordersState.items.find((o) => o.status === 'pending' && orderCountdownSec(o) === 0)
  if (expired) refreshOrder(expired)
}

// ---------- 订单列表 / 详情 ----------
/** PAY-13：独立页面下把当前页签与订单写回地址栏（#/points?tab=orders&order=...），刷新 / 直达保持一致。 */
function syncEmbeddedUrl(tab = activeTab.value, orderId = '') {
  if (!props.embedded || typeof window === 'undefined') return
  const params = new URLSearchParams()
  if (tab) params.set('tab', tab)
  if (orderId) params.set('order', orderId)
  const qs = params.toString()
  try { window.history.replaceState(null, '', `#/points${qs ? `?${qs}` : ''}`) } catch { /* 忽略隐私模式/历史限制 */ }
}

function setTab(id) {
  if (!TABS.some((t) => t.id === id)) return
  activeTab.value = id
  syncEmbeddedUrl(id)
  if (id === 'earn') void loadMpStatus(false)
  if (id === 'orders' && !ordersState.loaded) loadOrders(true)
  if (id === 'ledger' && !ledgerState.loaded) loadLedger(true)
  if (id === 'invoices') loadInvoices()
}

async function loadOrders(reset = false) {
  if (ordersState.loading) return
  ordersState.loading = true
  ordersState.error = ''
  try {
    const offset = reset ? 0 : ordersState.items.length
    const res = await api.points.orders({
      limit: ordersState.limit,
      offset,
      ...(orderStatusFilter.value ? { status: orderStatusFilter.value } : {}),
    })
    const items = Array.isArray(res?.items) ? res.items : []
    ordersState.items = reset ? items : [...ordersState.items, ...items]
    ordersState.total = Number(res?.total ?? items.length)
    ordersState.offset = offset + items.length
    ordersState.loaded = true
  } catch (e) {
    ordersState.error = friendlyError(e, '订单加载失败，请稍后重试')
  } finally {
    ordersState.loading = false
  }
}

function applyOrderFilter(status) {
  orderStatusFilter.value = status
  loadOrders(true)
}

function openOrderDetail(order) {
  detailOrder.value = order
  syncEmbeddedUrl('orders', order?.id || '')
}

function closeOrderDetail() {
  detailOrder.value = null
  syncEmbeddedUrl(activeTab.value)
}

async function refreshOrder(order) {
  errorText.value = ''
  syncing.value = true
  try {
    const res = await api.points.syncOrder(order.id)
    if (res?.paid) {
      if (detailOrder.value?.id === order.id && res?.order) detailOrder.value = res.order
      await announcePaid(res, order)
      return
    }
    if (res?.closed) {
      notice.value = '订单已关闭'
      await reload()
      if (ordersState.loaded) await loadOrders(true)
      if (detailOrder.value?.id === order.id && res?.order) detailOrder.value = res.order
      return
    }
    if (res?.order?.payUrl) {
      startPay(res.order)
      return
    }
    notice.value = '订单仍待支付'
    await reload()
    if (ordersState.loaded) await loadOrders(true)
  } catch (e) {
    errorText.value = friendlyError(e, '查询支付状态失败')
  } finally {
    syncing.value = false
  }
}

async function closeOrder(order) {
  if (closingId.value) return
  closingId.value = order.id
  errorText.value = ''
  notice.value = ''
  try {
    const res = await api.points.closeOrder(order.id)
    if (res?.closed) notice.value = '订单已关闭'
    await reload()
    if (ordersState.loaded) await loadOrders(true)
    if (detailOrder.value?.id === order.id) {
      if (res?.order) detailOrder.value = res.order
      else closeOrderDetail()
    }
    if (res?.paid) await announcePaid(res, order)
  } catch (e) {
    errorText.value = friendlyError(e, '关闭订单失败，请稍后重试')
  } finally {
    closingId.value = ''
  }
}

// ---------- 明细列表 / 筛选 / 汇总 ----------
function ledgerQuery() {
  const q = {}
  if (ledgerReason.value) q.reason = ledgerReason.value
  if (ledgerFrom.value) q.from = new Date(ledgerFrom.value + 'T00:00:00').getTime()
  if (ledgerTo.value) q.to = new Date(ledgerTo.value + 'T23:59:59.999').getTime()
  return q
}

async function loadLedger(reset = false) {
  if (ledgerState.loading) return
  ledgerState.loading = true
  ledgerState.error = ''
  try {
    const offset = reset ? 0 : ledgerState.items.length
    const q = ledgerQuery()
    const [res, sum] = await Promise.all([
      api.points.ledger({ ...q, limit: ledgerState.limit, offset }),
      api.points.ledgerSummary(q),
    ])
    const items = Array.isArray(res?.items) ? res.items : []
    ledgerState.items = reset ? items : [...ledgerState.items, ...items]
    ledgerState.total = Number(res?.total ?? items.length)
    ledgerState.offset = offset + items.length
    ledgerState.summary = { ...ledgerState.summary, ...sum }
    ledgerState.loaded = true
  } catch (e) {
    ledgerState.error = friendlyError(e, '明细加载失败，请稍后重试')
  } finally {
    ledgerState.loading = false
  }
}

function applyLedgerFilter() {
  loadLedger(true)
}

function resetLedgerFilter() {
  ledgerReason.value = ''
  ledgerFrom.value = ''
  ledgerTo.value = ''
  loadLedger(true)
}

async function exportLedgerCsv() {
  if (exporting.value) return
  exporting.value = true
  errorText.value = ''
  try {
    const q = ledgerQuery()
    const all = []
    let offset = 0
    const limit = 100
    const MAX_ROWS = 1000
    while (all.length < MAX_ROWS) {
      const res = await api.points.ledger({ ...q, limit, offset })
      const items = Array.isArray(res?.items) ? res.items : []
      all.push(...items)
      const total = Number(res?.total ?? all.length)
      if (items.length < limit || all.length >= total) break
      offset += limit
    }
    const rows = all.map((r) => ({
      createdAt: fmtDateTime(r.createdAt),
      reasonLabel: reasonLabel(r.reason),
      delta: (r.delta > 0 ? '+' : '') + r.delta,
      balanceAfter: r.balanceAfter ?? '',
      memo: r.memo ?? '',
      bizLabel: bizLabel(r.bizType),
      bizId: r.bizId ?? '',
      orderId: r.orderId ?? '',
    }))
    const csv = buildCsv(rows, LEDGER_HEADERS)
    const blob = csvBlob(csv)
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = csvFilename('积分明细')
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (e) {
    errorText.value = friendlyError(e, '导出失败，请稍后重试')
  } finally {
    exporting.value = false
  }
}

// ---------- 发票：抬头 / 可开票订单 / 申请记录 ----------
async function loadTitles() {
  if (invoiceState.titlesLoading) return
  invoiceState.titlesLoading = true
  invoiceState.titlesError = ''
  try {
    const res = await api.invoices.titles()
    invoiceState.titles = Array.isArray(res?.titles) ? res.titles : []
    invoiceState.titlesLoaded = true
    const exists = invoiceState.titles.find((t) => t.id === activeTitleId.value)
    const def = invoiceState.titles.find((t) => t.isDefault)
    activeTitleId.value = exists ? activeTitleId.value : def?.id || invoiceState.titles[0]?.id || ''
  } catch (e) {
    invoiceState.titlesError = friendlyError(e, '发票抬头加载失败，请稍后重试')
  } finally {
    invoiceState.titlesLoading = false
  }
}

async function loadEligible(keepSelection = true) {
  if (invoiceState.eligibleLoading) return
  invoiceState.eligibleLoading = true
  invoiceState.eligibleError = ''
  try {
    const res = await api.invoices.eligibleOrders({ limit: INVOICE_ELIGIBLE_PAGE, offset: 0 })
    invoiceState.eligible = Array.isArray(res?.orders) ? res.orders : []
    invoiceState.eligibleTotal = Number(res?.total ?? invoiceState.eligible.length)
    invoiceState.eligibleLoaded = true
    // 刷新时剔除已失效（已开票/已退款）的勾选，避免继续提交不可开票订单。
    if (keepSelection) {
      const valid = new Set(invoiceState.eligible.map((o) => o.id))
      const next = new Set()
      for (const id of invoiceState.selected) if (valid.has(id)) next.add(id)
      invoiceState.selected = next
    }
    // 从充值记录带入的订单预选：在可开票列表里则勾选，否则提示不可开票。
    if (preselectOrderNo.value) {
      const want = preselectOrderNo.value
      preselectOrderNo.value = ''
      let target = invoiceState.eligible.find((o) => (o.outTradeNo || o.id) === want)
      // 目标可能不在第一页：按剩余页继续查找（最多 19 页，与后端分页上限同口径）。
      let offset = invoiceState.eligible.length
      for (let page = 0; !target && offset < invoiceState.eligibleTotal && page < 19; page += 1) {
        try {
          const moreRes = await api.invoices.eligibleOrders({ limit: INVOICE_ELIGIBLE_PAGE, offset })
          const more = Array.isArray(moreRes?.orders) ? moreRes.orders : []
          if (!more.length) break
          invoiceState.eligible = [...invoiceState.eligible, ...more]
          invoiceState.eligibleTotal = Number(moreRes?.total ?? invoiceState.eligibleTotal)
          offset += more.length
          target = more.find((o) => (o.outTradeNo || o.id) === want)
        } catch {
          break
        }
      }
      if (target) {
        const s = new Set(invoiceState.selected)
        s.add(target.id)
        invoiceState.selected = s
      } else {
        toast('该订单暂不可开票（可能已申请过开票、订单已退款或尚未支付成功）', 'info')
      }
    }
  } catch (e) {
    invoiceState.eligibleError = friendlyError(e, '可开票订单加载失败，请稍后重试')
  } finally {
    invoiceState.eligibleLoading = false
  }
}

/** 可开票订单分页「加载更多」（追加到列表，不丢已勾选）。 */
async function loadEligibleMore() {
  if (invoiceState.eligibleLoadingMore || invoiceState.eligible.length >= invoiceState.eligibleTotal) return
  invoiceState.eligibleLoadingMore = true
  invoiceState.eligibleError = ''
  try {
    const res = await api.invoices.eligibleOrders({ limit: INVOICE_ELIGIBLE_PAGE, offset: invoiceState.eligible.length })
    const more = Array.isArray(res?.orders) ? res.orders : []
    invoiceState.eligible = [...invoiceState.eligible, ...more]
    invoiceState.eligibleTotal = Number(res?.total ?? invoiceState.eligible.length)
  } catch (e) {
    invoiceState.eligibleError = friendlyError(e, '加载更多可开票订单失败，请稍后重试')
  } finally {
    invoiceState.eligibleLoadingMore = false
  }
}

function stopInvoicePoll() {
  if (invoicePollTimer) {
    clearInterval(invoicePollTimer)
    invoicePollTimer = null
  }
}

function startInvoicePoll() {
  if (!props.embedded || invoicePollTimer) return
  invoicePollTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return
    if (activeTab.value !== 'invoices' || pay.value) return
    loadApplications(true)
  }, 10000)
}

const INVOICE_STATUS_UPDATE_TEXT = {
  issuing: '正在处理',
  issued: '已开具，可下载电子发票',
  rejected: '已驳回，请查看驳回原因',
  pending: '待处理',
}

/** PAY-13：申请记录加载 + 状态变化提示；有处理中申请时每 10s 自动轮询（独立页/浮层共用）。 */
async function loadApplications(silent = false) {
  if (invoicePolling) return
  invoicePolling = true
  if (!silent) invoiceState.appsLoading = true
  if (!silent) invoiceState.appsError = ''
  try {
    const res = await api.invoices.applications({ limit: 100, offset: 0 })
    const list = Array.isArray(res?.applications) ? res.applications : []
    const updates = []
    if (invoiceInitialized) {
      for (const app of list) {
        const prev = invoiceKnownStatuses.get(app.id)
        if (prev && prev !== app.status) {
          updates.push(`${app.applyNo || app.id} 状态更新为「${invoiceStatusLabel(app.status)}」${INVOICE_STATUS_UPDATE_TEXT[app.status] ? `（${INVOICE_STATUS_UPDATE_TEXT[app.status]}）` : ''}`)
        }
      }
    }
    for (const app of list) invoiceKnownStatuses.set(app.id, app.status)
    invoiceInitialized = true
    invoiceState.applications = list
    invoiceState.appsTotal = Number(res?.total ?? list.length)
    invoiceState.appsLoaded = true
    if (updates.length) {
      notice.value = `发票状态更新：${updates.join('；')}`
      toast(`发票状态更新：${updates[0]}`, 'success')
    }
    if (props.embedded && list.some((a) => a.status === 'pending' || a.status === 'issuing')) startInvoicePoll()
    else if (props.embedded && !list.some((a) => a.status === 'pending' || a.status === 'issuing')) stopInvoicePoll()
  } catch (e) {
    if (!silent) invoiceState.appsError = friendlyError(e, '发票申请记录加载失败，请稍后重试')
  } finally {
    invoicePolling = false
    if (!silent) invoiceState.appsLoading = false
  }
}

function loadInvoices() {
  return Promise.all([loadTitles(), loadEligible(), loadApplications()])
}

async function refreshInvoices() {
  await loadInvoices()
  toast('发票状态已刷新', 'success')
}

/** PAY-13 深链初始化：#/points?tab=...&order=... / &invoice=...。 */
async function initDeepLink() {
  if (!props.embedded || deepLinkReady) return
  deepLinkReady = true
  const want = TABS.some((t) => t.id === props.initialTab) ? props.initialTab : 'recharge'
  activeTab.value = want
  if (want === 'earn') {
    await loadMpStatus(false)
  } else if (want === 'orders') {
    await loadOrders(true)
    if (props.initialOrder) {
      const key = props.initialOrder
      let found = ordersState.items.find((o) => o.id === key || o.orderNo === key || o.platformOrderNo === key)
      if (!found) {
        try {
          const res = await api.points.orders({ limit: 100, offset: 0 })
          const list = Array.isArray(res?.items) ? res.items : []
          found = list.find((o) => o.id === key || o.orderNo === key || o.platformOrderNo === key)
          if (found) {
            ordersState.items = list
            ordersState.total = Number(res?.total ?? list.length)
            ordersState.offset = list.length
            ordersState.loaded = true
          }
        } catch { /* 保持列表加载结果 */ }
      }
      if (found) {
        detailOrder.value = found
        syncEmbeddedUrl('orders', found.id)
      } else {
        notice.value = '未找到对应订单，可能不属于当前账号或已不存在'
      }
    }
  } else if (want === 'ledger') {
    await loadLedger(true)
  } else if (want === 'invoices') {
    await loadInvoices()
    if (props.initialInvoice) {
      invoiceFocusId.value = props.initialInvoice
      await nextTick()
      try {
        const el = document.querySelector(`[data-app-id="${CSS.escape(props.initialInvoice)}"]`)
        if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      } catch { /* 忽略选择器/滚动异常 */ }
    }
  }
}

const eligibleSelected = computed(() => invoiceState.eligible.filter((o) => invoiceState.selected.has(o.id)))
const allEligibleSelected = computed(() => invoiceState.eligible.length > 0 && eligibleSelected.value.length === invoiceState.eligible.length)
const selectedTotalMinor = computed(() => eligibleSelected.value.reduce((sum, o) => sum + Number(o.amountMinor || 0), 0))
const activeTitle = computed(() => invoiceState.titles.find((t) => t.id === activeTitleId.value) || null)
const hasProcessingInvoiceApps = computed(() => invoiceState.applications.some((a) => a.status === 'pending' || a.status === 'issuing'))

function toggleEligibleOrder(id) {
  const s = new Set(invoiceState.selected)
  if (s.has(id)) s.delete(id)
  else s.add(id)
  invoiceState.selected = s
  invoiceState.submitOk = ''
}

function toggleAllEligible() {
  const s = new Set()
  if (!allEligibleSelected.value) invoiceState.eligible.forEach((o) => s.add(o.id))
  invoiceState.selected = s
  invoiceState.submitOk = ''
}

function validateTitleForm() {
  if (!['personal', 'company'].includes(titleForm.titleType)) return '请选择抬头类型（个人 / 企业）'
  if (!titleForm.title.trim()) return '请填写抬头名称'
  if (titleForm.title.trim().length > 100) return '抬头名称不能超过 100 个字符'
  if (titleForm.titleType === 'company' && !titleForm.taxId.trim()) return '企业抬头必须填写纳税人识别号'
  const taxId = titleForm.taxId.trim().toUpperCase()
  if (taxId && !/^[0-9A-Z]{15,20}$/.test(taxId)) return '纳税人识别号需为 15~20 位大写字母或数字'
  if (!titleForm.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(titleForm.email.trim())) return '接收邮箱格式不正确'
  if (titleForm.phone.trim() && !/^[0-9+\-\s]{3,40}$/.test(titleForm.phone.trim())) return '联系电话格式不正确（3~40 位数字、+、- 或空格）'
  if (titleForm.address.trim().length > 200) return '地址不能超过 200 个字符'
  if (titleForm.bankName.trim().length > 100) return '开户行不能超过 100 个字符'
  if (titleForm.bankAccount.trim().length > 60) return '银行账号不能超过 60 个字符'
  return ''
}

function openTitleForm(title = null) {
  titleForm.id = title?.id || ''
  titleForm.titleType = title?.titleType || 'personal'
  titleForm.title = title?.title || ''
  titleForm.taxId = title?.taxId || ''
  titleForm.email = title?.email || ''
  titleForm.phone = title?.phone || ''
  titleForm.address = title?.address || ''
  titleForm.bankName = title?.bankName || ''
  titleForm.bankAccount = title?.bankAccount || ''
  titleForm.isDefault = !!title?.isDefault
  titleFormError.value = ''
  confirmDeleteTitleId.value = ''
  titleModalOpen.value = true
}

function closeTitleForm() {
  titleModalOpen.value = false
  titleFormError.value = ''
}

async function saveTitle() {
  const err = validateTitleForm()
  if (err) { titleFormError.value = err; return }
  titleFormError.value = ''
  const payload = {
    titleType: titleForm.titleType,
    title: titleForm.title.trim(),
    taxId: titleForm.taxId.trim().toUpperCase(),
    email: titleForm.email.trim(),
    phone: titleForm.phone.trim(),
    address: titleForm.address.trim(),
    bankName: titleForm.bankName.trim(),
    bankAccount: titleForm.bankAccount.trim(),
    isDefault: titleForm.isDefault,
  }
  try {
    if (titleForm.id) await api.invoices.updateTitle(titleForm.id, payload)
    else await api.invoices.createTitle(payload)
    closeTitleForm()
    await loadTitles()
    toast('发票抬头已保存', 'success')
  } catch (e) {
    titleFormError.value = friendlyError(e, '保存发票抬头失败，请稍后重试')
  }
}

async function removeTitle(title) {
  if (confirmDeleteTitleId.value !== title.id) {
    confirmDeleteTitleId.value = title.id
    return
  }
  try {
    await api.invoices.deleteTitle(title.id)
    confirmDeleteTitleId.value = ''
    if (activeTitleId.value === title.id) activeTitleId.value = ''
    await loadTitles()
    toast('发票抬头已删除', 'success')
  } catch (e) {
    confirmDeleteTitleId.value = ''
    toast(friendlyError(e, '删除发票抬头失败，请稍后重试'), 'error')
  }
}

async function setDefaultTitle(title) {
  try {
    await api.invoices.updateTitle(title.id, { ...title, isDefault: true })
    await loadTitles()
  } catch (e) {
    toast(friendlyError(e, '设置默认抬头失败，请稍后重试'), 'error')
  }
}

async function submitInvoice() {
  if (invoiceState.submitting) return
  invoiceState.submitError = ''
  invoiceState.submitOk = ''
  if (!activeTitle.value) { invoiceState.submitError = '请先添加并选择发票抬头'; return }
  if (invoiceState.selected.size === 0) { invoiceState.submitError = '请选择需要开票的订单'; return }
  invoiceState.submitting = true
  try {
    const note = String(invoiceState.note || '').trim().slice(0, INVOICE_NOTE_MAX)
    const res = await api.invoices.apply({ titleId: activeTitle.value.id, orderIds: [...invoiceState.selected], note })
    const app = res?.application || {}
    invoiceState.selected = new Set()
    invoiceState.note = ''
    invoiceState.highlightAppId = app.id || ''
    invoiceState.submitOk = `开票申请已提交${app.applyNo ? `（申请号 ${app.applyNo}）` : ''}，可在下方申请记录中查看进度。`
    await Promise.all([loadApplications(), loadEligible(false)])
    toast('开票申请已提交，开具完成后可在此下载电子发票', 'success')
  } catch (e) {
    const code = e?.code || ''
    if (code === 'INVOICE_ORDER_NOT_ELIGIBLE') {
      invoiceState.submitError = friendlyError(e, '所选订单已退款或当前状态不可开票，请刷新可开票列表后重试')
      await loadEligible(true)
    } else if (code === 'INVOICE_ORDER_ALREADY_APPLIED' || e?.status === 409) {
      invoiceState.submitError = '订单已申请开票，请查看申请记录'
      await Promise.all([loadEligible(true), loadApplications()])
    } else {
      invoiceState.submitError = friendlyError(e, '提交开票申请失败，请稍后重试')
    }
    toast(invoiceState.submitError, 'error')
  } finally {
    invoiceState.submitting = false
  }
}

async function downloadInvoice(app) {
  if (invoiceState.downloadingId) return
  invoiceState.downloadingId = app.id
  try {
    const res = await api.invoices.download(app.id)
    const bytes = base64ToBytes(res?.dataBase64)
    const blob = new Blob([bytes], { type: res?.fileContentType || 'application/pdf' })
    downloadBlob(blob, res?.fileName || `invoice-${app.applyNo || app.id}.pdf`)
    toast('电子发票已下载', 'success')
  } catch (e) {
    toast(friendlyError(e, '下载电子发票失败，请稍后重试'), 'error')
  } finally {
    invoiceState.downloadingId = ''
  }
}

function applyInvoiceFromOrder(order) {
  if (order?.status === 'refunded') {
    toast('已退款订单不可申请开票', 'info')
    return
  }
  preselectOrderNo.value = order.outTradeNo || order.id
  setTab('invoices')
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
  paySuccess.value = null
  detailOrder.value = null
  titleModalOpen.value = false
  confirmDeleteTitleId.value = ''
  errorText.value = ''
  notice.value = ''
  closePointsCenter()
  if (typeof window !== 'undefined' && window.location.hash.startsWith('#/points')) {
    window.location.hash = '#/'
  }
}

function onKeydown(ev) {
  if (ev.key !== 'Escape') return
  if (paySuccess.value) {
    closePaySuccess()
    ev.stopPropagation()
    return
  }
  if (titleModalOpen.value) {
    closeTitleForm()
    ev.stopPropagation()
    return
  }
  if (detailOrder.value) {
    closeOrderDetail()
    ev.stopPropagation()
    return
  }
  closeModal()
}

function fmtPrice(fen) {
  return '¥' + (Number(fen) / 100).toFixed(2).replace(/\.00$/, '')
}

function parseTimeMs(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string') {
    const n = Number(v)
    if (Number.isFinite(n) && n > 0) return n
    const t = Date.parse(v)
    if (Number.isFinite(t)) return t
  }
  return 0
}

function fmtTime(ms) {
  const d = new Date(parseTimeMs(ms))
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function fmtDateTime(ms) {
  const d = new Date(parseTimeMs(ms))
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

watch(
  () => pointsUi.open,
  (open) => {
    if (open) {
      errorText.value = ''
      notice.value = ''
      reload()
      if (activeTab.value === 'earn') void loadMpStatus(false)
    } else {
      stopPoll()
      stopMpPoll()
      pay.value = null
      paySuccess.value = null
      detailOrder.value = null
    }
  }
)

onMounted(() => {
  window.addEventListener('message', onMessage)
  document.addEventListener('visibilitychange', onVisibilityChange)
  document.addEventListener('keydown', onKeydown)
  reload()
  if (props.embedded) initDeepLink()
  countdownTimer = setInterval(() => {
    nowTick.value = Date.now()
    syncExpiredOrders()
  }, 1000)
})

onBeforeUnmount(() => {
  mpUnmounted = true
  window.removeEventListener('message', onMessage)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  document.removeEventListener('keydown', onKeydown)
  stopPoll()
  stopInvoicePoll()
  stopMpPoll()
  if (countdownTimer) {
    clearInterval(countdownTimer)
    countdownTimer = null
  }
})
</script>

<template>
  <div
    v-if="embedded || pointsUi.open"
    :class="[embedded ? 'points-page-wrap' : 'points-overlay', { 'is-pay': !!pay }]"
    :role="embedded ? 'region' : 'dialog'"
    :aria-modal="embedded ? undefined : 'true'"
    aria-label="积分中心"
    :data-testid="embedded ? 'points-embedded' : 'points-modal'"
    @click.self="!embedded && closeModal()"
  >
    <div class="points-panel" :class="{ 'is-pay': !!pay, embedded: embedded }">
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
        <button v-if="!embedded" type="button" class="points-close" aria-label="关闭积分中心" data-testid="points-close" @click="closeModal">✕</button>
      </header>

      <div v-if="accountState.loginEnabled" class="account-bar" data-testid="points-account-bar">
        <template v-if="accountState.loggedIn">
          <span class="account-bar-name">{{ accountState.account?.displayName || '已登录' }}</span>
          <span class="account-bar-tag">账号已绑定</span>
          <span class="account-bar-hint" data-testid="account-ownership-hint">资产归属：平台账号（跨设备同步；游客资产已归并）</span>
          <button type="button" class="account-bar-btn" @click="logoutConfirmOpen = true">退出登录</button>
          <button type="button" class="account-bar-btn" title="撤销该账号在所有设备上的登录态（含本机）" @click="logoutAllConfirmOpen = true">退出全部设备</button>
        </template>
        <template v-else>
          <p class="account-bar-hint" data-testid="account-ownership-hint">资产归属：当前游客（仅本浏览器保存）。清除浏览器数据或更换设备将无法找回；登录后积分 / 订单 / 发票跨设备同步，游客先充值 / 开票再登录会自动归并到账号。</p>
          <button type="button" class="account-bar-btn" @click="loginWithAdep">{{ wechatEntry ? '微信登录' : '登录账号' }}</button>
        </template>
        <p v-if="wechatGuide" class="account-bar-hint wechat-guide" data-testid="wechat-browser-guide">在微信中打开本站，或用电脑微信扫码，即可使用「微信登录」；当前浏览器将使用通用账号登录。</p>
      </div>

      <p v-if="notice" class="points-notice" data-testid="points-notice">{{ notice }}</p>
      <div v-if="guestPaidCta && !accountState.loggedIn" class="guest-paid-cta" data-testid="guest-paid-login-cta">
        <div class="guest-paid-copy">
          <b>请登录账号保存本次积分</b>
          <span>当前积分仅保存在本浏览器，清除浏览器数据或更换设备将无法找回；登录后自动归并到账号并跨设备同步。</span>
        </div>
        <div class="guest-paid-actions">
          <button type="button" class="btn-mini guest-paid-login-btn" data-testid="guest-paid-login-btn" @click="loginWithAdep">{{ wechatEntry ? '微信登录保存积分' : '登录账号保存积分' }}</button>
          <button type="button" class="btn-ghost" data-testid="guest-paid-dismiss" @click="guestPaidCta = false">暂不登录</button>
        </div>
      </div>
      <p v-if="errorText" class="points-error" data-testid="points-error">{{ errorText }}</p>

      <!-- 支付浮层：div 内嵌 adep.top 托管收银台 iframe，外层接收 postMessage -->
      <div v-if="pay" class="pay-stage" data-testid="pay-stage">
        <div class="pay-stage-head">
          <div class="pay-stage-title">
            <b>扫码支付</b>
            <span class="pay-order-no">订单 {{ pay.id }}</span>
          </div>
          <div class="pay-stage-actions">
            <span v-if="orderCountdownSec(pay) != null" class="pay-countdown" data-testid="pay-countdown">
              剩余 {{ formatCountdown(orderCountdownSec(pay)) }}
            </span>
            <span class="pay-status" data-testid="pay-status">{{ payStatusText }}</span>
            <button type="button" class="btn-ghost" data-testid="pay-sync" :disabled="syncing" @click="syncCurrent(false)">
              {{ syncing ? '查询中…' : '刷新支付状态' }}
            </button>
            <button type="button" class="btn-ghost" data-testid="pay-cancel" @click="closeIframe">取消支付</button>
            <button v-if="!embedded" type="button" class="points-close pay-close" aria-label="关闭积分中心" data-testid="points-close" @click="closeModal">✕</button>
          </div>
        </div>
        <div v-if="isAlipayRedirect" class="pay-alipay" data-testid="pay-alipay-panel">
          <span class="pay-alipay-mark" aria-hidden="true">支</span>
          <p class="pay-alipay-title">使用支付宝完成支付</p>
          <p class="pay-alipay-hint">点击下方按钮前往支付宝收银台；支付成功后支付宝标签会自动关闭并回到本页，积分自动到账。</p>
          <button type="button" class="pay-alipay-btn" data-testid="pay-alipay-link" @click="openAlipay">
            打开支付宝收银台
          </button>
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
        <nav class="points-tabs" role="tablist" aria-label="积分中心页签">
          <button
            v-for="tab in TABS"
            :key="tab.id"
            type="button"
            role="tab"
            class="points-tab"
            :aria-selected="activeTab === tab.id ? 'true' : 'false'"
            :data-testid="tab.testid"
            @click="setTab(tab.id)"
          >
            {{ tab.label }}
          </button>
        </nav>

        <!-- 临近过期积分提示（后端按提醒天数过滤；永不过期 / 无临近过期不显示） -->
        <div v-if="expiryNotice" class="expiry-banner" data-testid="expiry-notice">
          ⚠️ 有 {{ expiryNotice.points }} 积分将在 {{ expiryNotice.days }} 天内过期，请及时使用。
        </div>

        <!-- 充值：现有购买套餐 / 渠道 / 收银台流程 -->
        <section v-show="activeTab === 'recharge'" class="tab-pane" data-testid="tab-pane-recharge">
          <div class="usage-guide" data-testid="points-usage-guide">
            <div class="usage-guide-head">
              <b>积分能做什么</b>
              <span>当前余额 <strong data-testid="usage-balance">{{ pointsState.balance }}</strong> 积分</span>
            </div>
            <div class="usage-grid">
              <div v-for="u in usageGuide" :key="u.id" class="usage-card" :data-testid="'usage-' + u.id">
                <div class="usage-title">{{ u.title }}</div>
                <p class="usage-desc">{{ u.desc }}</p>
                <div class="usage-meta">
                  <span class="usage-cost">{{ u.cost > 0 ? `${u.cost} 积分 / 次` : '免费' }}</span>
                  <span class="usage-uses">当前预计可用 <b>{{ u.uses }}</b></span>
                </div>
              </div>
            </div>
            <p v-if="hdShortfall > 0" class="usage-hint" data-testid="usage-hd-shortfall">
              再充 <b>{{ hdShortfall }}</b> 积分即可解锁一次高清导出；也可继续使用免费标准导出。
            </p>
            <p v-else class="usage-hint good" data-testid="usage-hd-ready">
              当前积分可进行 <b>{{ Math.floor((Number(pointsState.balance) || 0) / Math.max(1, exportHdCost)) }} 次高清导出</b>（实际以扣费时余额为准）。
            </p>
          </div>
          <div class="pkg-section">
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
            <p v-if="channelOptions.length === 0" class="channel-note" data-testid="channel-none">
              在线支付暂未开放，请稍后再试，或使用兑换码充值积分。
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
                  :disabled="creatingId !== '' || channelOptions.length === 0"
                  :data-testid="'buy-' + pkg.id"
                  @click="buy(pkg)"
                >
                  {{ creatingId === pkg.id ? '创建订单中…' : '购买' }}
                </button>
              </article>
            </div>
          </div>
        </section>

        <!-- 兑换码：独立页签（PAY-13；PAY-14 后台生成兑换码后同一入口使用） -->
        <section v-show="activeTab === 'earn'" class="tab-pane earn-pane" data-testid="tab-pane-earn">
          <div class="earn-grid">
            <div class="earn-card mp-card" data-testid="mp-reward-card">
              <div class="earn-head">
                <div class="earn-title-wrap">
                  <span class="earn-ico mp" aria-hidden="true">关</span>
                  <div>
                    <h3>关注公众号领积分</h3>
                    <p class="earn-sub">首次关注领奖励，每天签到再领</p>
                  </div>
                </div>
                <span v-if="mpStatus?.followed" class="earn-badge ok">已关注</span>
                <span v-else-if="mpStatus" class="earn-badge">未关注</span>
              </div>

              <div v-if="!accountState.loggedIn" class="mp-login" data-testid="mp-login-required">
                <p class="hint">免费积分奖励绑定平台账号（跨设备同步），登录后即可参与；游客充值与订单不受影响。</p>
                <button type="button" class="btn-mini earn-action" :disabled="mpLoginBusy" data-testid="mp-login-btn" @click="mpLogin">
                  {{ mpLoginBusy ? '正在跳转…' : (wechatEntry ? '微信登录后领取' : '登录账号后领取') }}
                </button>
              </div>

              <p v-else-if="!mpLoaded && !mpError && !mpStatus" class="hint state-hint">
                {{ mpLoading ? '正在读取公众号任务…' : '正在读取…' }}
              </p>

              <template v-else-if="mpStatus">
                <p class="mp-lead">
                  关注「{{ mpStatus.account?.name || '公众号' }}」，首次关注立得
                  <strong>+{{ mpStatus.followPoints }}</strong> 积分，之后每天签到再领
                  <strong>+{{ mpStatus.checkinPoints }}</strong> 积分。
                </p>
                <p v-if="mpStatus.account?.description" class="hint fine">{{ mpStatus.account.description }}</p>

                <template v-if="!mpStatus.followed">
                  <p class="hint fine">已经关注过？直接扫码也能绑定并领取奖励。</p>
                  <div v-if="mpQr && !mpQrExpired" class="mp-qr-box">
                    <div class="qr-frame">
                      <img class="mp-qr-img" :src="mpQr.qrImageUrl" alt="公众号关注二维码" />
                    </div>
                    <p class="hint">请用微信扫一扫关注「{{ mpQr.account?.name || mpStatus.account?.name || '公众号' }}」，关注成功后自动到账。</p>
                    <button type="button" class="btn-ghost earn-action" :disabled="mpBusy" data-testid="mp-refresh-follow" @click="refreshMpStatusManually">
                      我已关注，刷新状态
                    </button>
                  </div>
                  <div v-else class="mp-actions">
                    <button type="button" class="btn-buy earn-action" :disabled="mpBusy" data-testid="mp-qrcode-btn" @click="showMpQr">
                      {{ mpBusy ? '获取中…' : mpQrExpired ? '二维码已过期，重新获取' : `获取关注二维码 · 领 ${mpStatus.followPoints} 分` }}
                    </button>
                  </div>
                </template>

                <template v-else-if="!mpStatus.followClaimed">
                  <p class="hint">公众号已关注，点击领取关注奖励。</p>
                  <div class="mp-actions">
                    <button type="button" class="btn-buy earn-action" :disabled="mpBusy" data-testid="mp-claim-follow-btn" @click="doClaimFollow(false)">
                      {{ mpBusy ? '领取中…' : `领取 ${mpStatus.followPoints} 积分` }}
                    </button>
                  </div>
                </template>

                <template v-else>
                  <p class="hint">
                    关注奖励 <strong>+{{ mpStatus.followPoints }}</strong> 已领取，每天签到还能领
                    <strong>+{{ mpStatus.checkinPoints }}</strong> 积分。
                  </p>
                  <div class="mp-actions">
                    <button
                      type="button"
                      class="btn-buy earn-action"
                      :disabled="mpBusy || mpStatus.checkedInToday"
                      data-testid="mp-checkin-btn"
                      @click="doCheckin"
                    >
                      {{
                        mpStatus.checkedInToday
                          ? '今日已签到 ✓'
                          : mpBusy
                            ? '签到中…'
                            : `每日签到 +${mpStatus.checkinPoints} 积分`
                      }}
                    </button>
                  </div>
                  <p v-if="mpStatus.checkedInToday" class="hint fine">明天再来签到还能继续领 {{ mpStatus.checkinPoints }} 分。</p>
                </template>

                <p v-if="mpError" class="points-error mp-error" data-testid="mp-error">{{ mpError }}</p>
              </template>

              <div v-else class="mp-unavailable" data-testid="mp-unavailable">
                <p class="hint">{{ mpError || '公众号任务暂时不可用' }}</p>
                <button type="button" class="btn-ghost earn-action" :disabled="mpLoading" @click="refreshMpStatusManually">
                  {{ mpLoading ? '读取中…' : '重试' }}
                </button>
              </div>
            </div>

            <div class="earn-card redeem-card" data-testid="earn-redeem-card">
              <div class="earn-head">
                <div class="earn-title-wrap">
                  <span class="earn-ico redeem" aria-hidden="true">券</span>
                  <div>
                    <h3>兑换码充值</h3>
                    <p class="earn-sub">一码一用，即时到账</p>
                  </div>
                </div>
              </div>
              <template v-if="pointsState.redeemEnabled">
                <p class="hint">输入运营发放的积分兑换码，兑换成功后积分立即到账并写入积分明细。</p>
                <div class="redeem-row">
                  <input
                    id="earn-redeem-code"
                    v-model="redeemCode"
                    type="text"
                    maxlength="64"
                    placeholder="输入兑换码"
                    :disabled="redeeming"
                    autocomplete="off"
                    data-testid="earn-redeem-input"
                    @keyup.enter="submitRedeem"
                  />
                  <button type="button" class="btn-buy earn-redeem-btn" :disabled="redeeming" data-testid="earn-redeem-submit" @click="submitRedeem">
                    {{ redeeming ? '兑换中…' : '兑换' }}
                  </button>
                </div>
                <p v-if="redeemNotice" class="redeem-notice" data-testid="earn-redeem-notice">{{ redeemNotice }}</p>
                <p v-if="redeemError" class="points-error" data-testid="earn-redeem-error">{{ redeemError }}</p>
              </template>
              <p v-else class="hint fine">当前暂未开启兑换码活动；如有活动兑换码，请稍后再试或联系运营。</p>
            </div>
          </div>

          <p class="hint rule-note">积分仅为本工具内的消费权益（AI 音乐生成 / 高清导出），不折现、不转让；每日签到按北京时间自然日一次。</p>
        </section>

        <section v-show="activeTab === 'redeem'" class="tab-pane" data-testid="tab-pane-redeem">
          <div v-if="pointsState.redeemEnabled" class="redeem-box" data-testid="redeem-box">
            <label class="redeem-label" for="redeem-code">兑换码</label>
            <div class="redeem-row">
              <input
                id="redeem-code"
                v-model="redeemCode"
                type="text"
                maxlength="64"
                placeholder="输入兑换码"
                :disabled="redeeming"
                autocomplete="off"
                data-testid="redeem-input"
                @keyup.enter="submitRedeem"
              />
              <button type="button" class="btn-buy" :disabled="redeeming" data-testid="redeem-submit" @click="submitRedeem">
                {{ redeeming ? '兑换中…' : '兑换' }}
              </button>
            </div>
            <p class="redeem-help">输入运营发放的积分兑换码，兑换成功后积分立即到账并写入积分明细。</p>
            <p v-if="redeemNotice" class="redeem-notice" data-testid="redeem-notice">{{ redeemNotice }}</p>
            <p v-if="redeemError" class="points-error" data-testid="redeem-error">{{ redeemError }}</p>
          </div>
          <div v-else class="orders-empty" data-testid="redeem-disabled">
            当前暂未开启兑换码活动；如有活动兑换码，请稍后再试或联系运营。
          </div>
        </section>

        <!-- 充值记录：订单分页 / 状态筛选 / 详情抽屉 -->
        <section v-show="activeTab === 'orders'" class="tab-pane" data-testid="tab-pane-orders">
          <div class="filter-row" role="group" aria-label="订单状态筛选">
            <button
              v-for="f in ORDER_FILTERS"
              :key="f.id || 'all'"
              type="button"
              class="filter-chip"
              :class="{ active: orderStatusFilter === f.id }"
              :aria-pressed="orderStatusFilter === f.id ? 'true' : 'false'"
              @click="applyOrderFilter(f.id)"
            >
              {{ f.label }}
            </button>
          </div>

          <p v-if="ordersState.error" class="points-error" data-testid="orders-error">{{ ordersState.error }}</p>
          <p v-else-if="!ordersState.loading && !ordersState.items.length" class="orders-empty" data-testid="orders-empty">
            还没有充值记录，购买积分后会在这里显示支付状态。
          </p>
          <ul v-else class="orders-list" data-testid="points-orders">
            <li v-for="o in ordersState.items" :key="o.id" class="order-row" :data-order-id="o.id">
              <button type="button" class="order-main" :aria-label="'查看订单 ' + o.id" @click="openOrderDetail(o)">
                <b>{{ o.points }} 积分</b>
                <span>{{ fmtPrice(o.amountFen) }} · {{ channelLabel(o.channel) }} · {{ fmtTime(o.createdAt) }}</span>
                <span class="order-id">{{ o.id }} · {{ o.platformOrderNo || '待平台生成单号' }}</span>
                <span v-if="orderCountdownSec(o) != null" class="order-countdown" :data-testid="'order-countdown-' + o.id">
                  剩余 {{ formatCountdown(orderCountdownSec(o)) }}
                </span>
              </button>
              <span class="order-status" :class="o.status">{{ statusLabel(o.status) }}</span>
              <div class="order-actions">
                <button v-if="o.status === 'pending' && o.payUrl" type="button" class="btn-mini" data-testid="order-pay" @click="startPay(o)">继续支付</button>
                <button v-if="o.status === 'pending'" type="button" class="btn-mini ghost" :disabled="syncing" @click="refreshOrder(o)">刷新状态</button>
                <button v-if="o.status === 'pending'" type="button" class="btn-mini danger" :disabled="closingId === o.id" data-testid="order-close" @click="closeOrder(o)">关闭订单</button>
                <button v-if="o.status === 'paid'" type="button" class="btn-mini" data-testid="order-invoice" @click="applyInvoiceFromOrder(o)">申请开票</button>
              </div>
            </li>
          </ul>
          <button
            v-if="ordersState.items.length < ordersState.total"
            type="button"
            class="btn-ghost load-more"
            :disabled="ordersState.loading"
            @click="loadOrders(false)"
          >
            {{ ordersState.loading ? '加载中…' : '加载更多' }}
          </button>
        </section>

        <!-- 积分明细：流水分页 / 类型与时间筛选 / 汇总卡片 / CSV 导出 -->
        <section v-show="activeTab === 'ledger'" class="tab-pane" data-testid="tab-pane-ledger">
          <div class="ledger-summary" aria-label="积分汇总">
            <div class="sum-card">
              <span>累计充值</span>
              <b>+{{ ledgerState.summary.recharge }}</b>
            </div>
            <div class="sum-card">
              <span>累计消费</span>
              <b>-{{ ledgerState.summary.consume }}</b>
            </div>
            <div class="sum-card">
              <span>当前余额</span>
              <b>{{ ledgerState.summary.balance }}</b>
            </div>
          </div>

          <div class="filter-row ledger-filters">
            <label class="filter-field">
              <span>类型</span>
              <select v-model="ledgerReason" aria-label="流水类型筛选" @change="applyLedgerFilter">
                <option value="">全部</option>
                <option v-for="(label, key) in POINT_REASON_LABELS" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <label class="filter-field">
              <span>开始日期</span>
              <input type="date" v-model="ledgerFrom" aria-label="开始日期" @change="applyLedgerFilter" />
            </label>
            <label class="filter-field">
              <span>结束日期</span>
              <input type="date" v-model="ledgerTo" aria-label="结束日期" @change="applyLedgerFilter" />
            </label>
            <button type="button" class="btn-ghost" :disabled="exporting" data-testid="ledger-export" @click="exportLedgerCsv">
              {{ exporting ? '导出中…' : '导出 CSV' }}
            </button>
            <button v-if="ledgerReason || ledgerFrom || ledgerTo" type="button" class="btn-mini ghost" @click="resetLedgerFilter">重置</button>
          </div>

          <p v-if="ledgerState.error" class="points-error" data-testid="ledger-error">{{ ledgerState.error }}</p>
          <p v-else-if="!ledgerState.loading && !ledgerState.items.length" class="orders-empty" data-testid="ledger-empty">
            暂无积分明细。
          </p>
          <ul v-else class="ledger-list" data-testid="points-ledger">
            <li v-for="r in ledgerState.items" :key="r.id" class="ledger-row">
              <div class="ledger-main">
                <b>{{ reasonLabel(r.reason) }}</b>
                <span>{{ r.memo || '—' }}</span>
                <span class="order-id">
                  {{ bizLabel(r.bizType) }}{{ r.bizId ? ' · ' + r.bizId : '' }}{{ r.orderId ? ' · 订单 ' + r.orderId : '' }}
                </span>
              </div>
              <div class="ledger-meta">
                <span class="ledger-delta" :class="r.delta >= 0 ? 'plus' : 'minus'">{{ r.delta >= 0 ? '+' : '' }}{{ r.delta }}</span>
                <span class="ledger-balance">余额 {{ r.balanceAfter ?? '—' }}</span>
                <span class="ledger-time">{{ fmtTime(r.createdAt) }}</span>
              </div>
            </li>
          </ul>
          <button
            v-if="ledgerState.items.length < ledgerState.total"
            type="button"
            class="btn-ghost load-more"
            :disabled="ledgerState.loading"
            @click="loadLedger(false)"
          >
            {{ ledgerState.loading ? '加载中…' : '加载更多' }}
          </button>
        </section>

        <!-- 发票：抬头管理 / 可开票订单多选 / 申请记录 / 下载 -->
        <section v-show="activeTab === 'invoices'" class="tab-pane" data-testid="tab-pane-invoices">
          <!-- 抬头管理 -->
          <div class="invoice-block">
            <div class="invoice-block-head">
              <b>发票抬头</b>
              <button type="button" class="btn-mini" data-testid="invoice-title-add" @click="openTitleForm()">新增抬头</button>
            </div>
            <p v-if="invoiceState.titlesError" class="points-error" data-testid="invoice-titles-error">{{ invoiceState.titlesError }}</p>
            <p v-else-if="!invoiceState.titlesLoading && !invoiceState.titles.length" class="orders-empty">还没有发票抬头，新增后即可为已支付订单申请开票。</p>
            <ul v-else class="invoice-title-list">
              <li v-for="t in invoiceState.titles" :key="t.id" class="invoice-title-row" :data-title-id="t.id">
                <div class="invoice-title-main">
                  <b>{{ t.title }}</b>
                  <span class="invoice-title-meta">
                    <span class="title-type">{{ invoiceTitleTypeLabel(t.titleType) }}</span>
                    <span v-if="t.isDefault" class="title-default">默认</span>
                  </span>
                  <span class="order-id">
                    <template v-if="t.taxId">税号：{{ t.taxId }} · </template>邮箱：{{ t.email }}
                    <template v-if="t.phone"> · 电话：{{ t.phone }}</template>
                    <template v-if="t.address"> · 地址：{{ t.address }}</template>
                    <template v-if="t.bankName"> · 开户行：{{ t.bankName }}</template>
                    <template v-if="t.bankAccount"> · 账号：{{ t.bankAccount }}</template>
                  </span>
                </div>
                <div class="order-actions">
                  <template v-if="confirmDeleteTitleId === t.id">
                    <span class="title-confirm">确认删除该抬头？</span>
                    <button type="button" class="btn-mini danger" @click="removeTitle(t)">确认删除</button>
                    <button type="button" class="btn-mini ghost" @click="confirmDeleteTitleId = ''">取消</button>
                  </template>
                  <template v-else>
                    <button v-if="!t.isDefault" type="button" class="btn-mini ghost" @click="setDefaultTitle(t)">设为默认</button>
                    <button type="button" class="btn-mini" @click="openTitleForm(t)">编辑</button>
                    <button type="button" class="btn-mini danger" @click="removeTitle(t)">删除</button>
                  </template>
                </div>
              </li>
            </ul>
          </div>

          <!-- 可开票订单 -->
          <div class="invoice-block">
            <div class="invoice-block-head">
              <b>可开票订单</b>
              <label v-if="invoiceState.eligible.length" class="invoice-select-all">
                <input type="checkbox" :checked="allEligibleSelected" @change="toggleAllEligible" aria-label="全选订单" />
                全选
              </label>
            </div>
            <p class="invoice-block-sub">仅显示已支付且未申请开票的充值订单（已退款订单不可开票）· 可合并多笔一起开票</p>
            <p v-if="invoiceState.eligibleError" class="points-error" data-testid="invoice-eligible-error">{{ invoiceState.eligibleError }}</p>
            <p v-else-if="!invoiceState.eligibleLoading && !invoiceState.eligible.length" class="orders-empty">暂无可开票订单：已支付且未退款、未开票的订单会在这里显示。</p>
            <ul v-else class="invoice-order-list">
              <li v-for="o in invoiceState.eligible" :key="o.id" class="invoice-order-row">
                <label class="invoice-order-pick">
                  <input
                    type="checkbox"
                    :checked="invoiceState.selected.has(o.id)"
                    @change="toggleEligibleOrder(o.id)"
                    :aria-label="'选择订单 ' + (o.orderNo || o.outTradeNo)"
                  />
                  <span class="invoice-order-info">
                    <b>{{ o.subject || '积分充值' }}</b>
                    <span class="order-id">{{ o.orderNo || o.outTradeNo }}<template v-if="o.outTradeNo && o.outTradeNo !== o.orderNo"> · {{ o.outTradeNo }}</template></span>
                    <span class="order-id">{{ fmtTime(o.paidAt || o.createdAt) }}</span>
                  </span>
                </label>
                <span class="invoice-order-amount">{{ fmtPrice(o.amountMinor) }}</span>
              </li>
            </ul>
            <button
              v-if="invoiceState.eligible.length && invoiceState.eligible.length < invoiceState.eligibleTotal"
              type="button"
              class="btn-ghost load-more"
              data-testid="invoice-eligible-more"
              :disabled="invoiceState.eligibleLoadingMore"
              @click="loadEligibleMore"
            >
              {{ invoiceState.eligibleLoadingMore ? '加载中…' : `加载更多（还有 ${invoiceState.eligibleTotal - invoiceState.eligible.length} 笔）` }}
            </button>

            <div class="invoice-submit-row">
              <label v-if="invoiceState.titles.length" class="invoice-title-pick">
                <span>开票抬头</span>
                <select v-model="activeTitleId" aria-label="选择发票抬头">
                  <option v-for="t in invoiceState.titles" :key="t.id" :value="t.id">{{ t.title }}{{ t.isDefault ? '（默认）' : '' }}</option>
                </select>
              </label>
              <span class="invoice-total">合计：{{ fmtPrice(selectedTotalMinor) }}</span>
            </div>
            <div class="invoice-note-row">
              <input
                v-model="invoiceState.note"
                class="invoice-note-input"
                type="text"
                data-testid="invoice-note"
                :maxlength="INVOICE_NOTE_MAX"
                placeholder="备注（选填）：如发票内容要求等，最多 200 字"
                aria-label="开票备注"
                @input="invoiceState.submitOk = ''"
              />
              <button
                type="button"
                class="btn-buy"
                data-testid="invoice-submit"
                :disabled="invoiceState.submitting || invoiceState.selected.size === 0 || !activeTitle"
                @click="submitInvoice"
              >
                {{ invoiceState.submitting ? '提交中…' : '提交开票申请' }}
              </button>
            </div>
            <p v-if="invoiceState.submitError" class="points-error" data-testid="invoice-submit-error">{{ invoiceState.submitError }}</p>
            <p v-if="invoiceState.submitOk" class="invoice-success" data-testid="invoice-submit-ok">{{ invoiceState.submitOk }}</p>
            <p class="invoice-submit-hint">提交后由平台审核开具电子发票，处理期间请留意本页状态；开具完成后可在此直接下载。</p>
          </div>

          <!-- 申请记录 -->
          <div class="invoice-block">
            <div class="invoice-block-head">
              <b>申请记录</b>
              <button type="button" class="btn-mini ghost" data-testid="invoice-refresh" :disabled="invoiceState.appsLoading" @click="refreshInvoices">
                {{ invoiceState.appsLoading ? '刷新中…' : '刷新状态' }}
              </button>
            </div>
            <p class="invoice-block-sub" data-testid="invoice-apps-total">
              共 {{ invoiceState.appsTotal }} 条申请{{ hasProcessingInvoiceApps ? ' · 有申请正在处理中，页面会自动刷新进度' : '' }}
            </p>
            <p v-if="invoiceState.appsError" class="points-error" data-testid="invoice-apps-error">{{ invoiceState.appsError }}</p>
            <p v-else-if="!invoiceState.appsLoading && !invoiceState.applications.length" class="orders-empty">暂无发票申请记录。</p>
            <ul v-else class="invoice-app-list">
              <li v-for="app in invoiceState.applications" :key="app.id" class="invoice-app-row" :class="{ 'is-focused': invoiceFocusId === app.id || invoiceState.highlightAppId === app.id }" :data-app-id="app.id">
                <div class="invoice-app-main">
                  <b>{{ app.title?.title || '—' }}</b>
                  <span class="order-id">单号：{{ app.applyNo }}</span>
                  <span class="order-id">订单：{{ app.orders.map((o) => o.orderNo || o.outTradeNo).filter(Boolean).join('、') || '—' }}</span>
                  <span v-if="app.rejectReason" class="invoice-reject">驳回原因：{{ app.rejectReason }}</span>
                  <span v-if="app.note" class="order-id">备注：{{ app.note }}</span>
                </div>
                <div class="invoice-app-meta">
                  <span class="invoice-app-amount">{{ fmtPrice(app.amountMinor) }}</span>
                  <span class="order-status" :class="app.status">{{ invoiceStatusLabel(app.status) }}</span>
                  <span class="invoice-app-time">{{ fmtDateTime(app.issuedAt || app.createdAt) }}</span>
                  <span v-if="app.invoiceNo" class="order-id">发票号：{{ app.invoiceNo }}</span>
                  <button
                    v-if="app.status === 'issued' && app.hasFile"
                    type="button"
                    class="btn-mini"
                    data-testid="invoice-download"
                    :disabled="invoiceState.downloadingId === app.id"
                    @click="downloadInvoice(app)"
                  >
                    {{ invoiceState.downloadingId === app.id ? '下载中…' : '下载电子发票' }}
                  </button>
                </div>
              </li>
            </ul>
          </div>
        </section>
      </template>

      <!-- 订单详情抽屉 -->
      <div v-if="detailOrder" class="order-drawer" role="dialog" aria-label="订单详情" data-testid="order-drawer">
        <div class="drawer-head">
          <b>订单详情</b>
          <button type="button" class="points-close" aria-label="关闭订单详情" data-testid="drawer-close" @click="closeOrderDetail">✕</button>
        </div>
        <dl class="drawer-body">
          <div><dt>状态</dt><dd><span class="order-status" :class="detailOrder.status">{{ statusLabel(detailOrder.status) }}</span></dd></div>
          <div><dt>套餐积分</dt><dd>{{ detailOrder.points }} 积分</dd></div>
          <div><dt>金额</dt><dd>{{ fmtPrice(detailOrder.amountFen) }}</dd></div>
          <div><dt>支付渠道</dt><dd>{{ channelLabel(detailOrder.channel) }}</dd></div>
          <div><dt>本地单号</dt><dd class="order-id">{{ detailOrder.id }}</dd></div>
          <div><dt>平台单号</dt><dd class="order-id">{{ detailOrder.platformOrderNo || '待平台生成' }}</dd></div>
          <div><dt>创建时间</dt><dd>{{ fmtDateTime(detailOrder.createdAt) }}</dd></div>
          <div><dt>支付时间</dt><dd>{{ detailOrder.paidAt ? fmtDateTime(detailOrder.paidAt) : '—' }}</dd></div>
          <div v-if="orderCountdownSec(detailOrder) != null">
            <dt>剩余支付时间</dt>
            <dd class="order-countdown" data-testid="drawer-countdown">{{ formatCountdown(orderCountdownSec(detailOrder)) }}</dd>
          </div>
        </dl>
        <p v-if="detailOrder.status === 'refunded'" class="drawer-refund-hint" data-testid="drawer-refunded-hint">
          该订单已退款，款项将按原支付渠道退回；已退款订单不可申请开票。
        </p>
        <div class="drawer-actions">
          <button
            v-if="detailOrder.status === 'pending' && detailOrder.payUrl"
            type="button"
            class="btn-buy"
            @click="startPay(detailOrder); closeOrderDetail()"
          >
            继续支付
          </button>
          <button
            v-if="detailOrder.status === 'pending'"
            type="button"
            class="btn-mini danger"
            :disabled="closingId === detailOrder.id"
            @click="closeOrder(detailOrder)"
          >
            关闭订单
          </button>
          <button
            v-if="detailOrder.status === 'paid'"
            type="button"
            class="btn-mini"
            @click="applyInvoiceFromOrder(detailOrder); closeOrderDetail()"
          >
            申请开票
          </button>
        </div>
      </div>

      <!-- 发票抬头表单弹窗 -->
      <div v-if="titleModalOpen" class="title-modal" role="dialog" aria-modal="true" aria-label="发票抬头编辑" data-testid="title-modal" @click.self="closeTitleForm">
        <div class="title-modal-card">
          <div class="drawer-head">
            <b>{{ titleForm.id ? '编辑发票抬头' : '新增发票抬头' }}</b>
            <button type="button" class="points-close" aria-label="关闭发票抬头编辑" data-testid="title-modal-close" @click="closeTitleForm">✕</button>
          </div>
          <div class="title-form">
            <div class="form-field type-row" role="radiogroup" aria-label="抬头类型">
              <button
                type="button"
                class="channel-option"
                :class="{ active: titleForm.titleType === 'personal' }"
                :aria-checked="titleForm.titleType === 'personal'"
                @click="titleForm.titleType = 'personal'"
              >
                个人
              </button>
              <button
                type="button"
                class="channel-option"
                :class="{ active: titleForm.titleType === 'company' }"
                :aria-checked="titleForm.titleType === 'company'"
                @click="titleForm.titleType = 'company'"
              >
                企业
              </button>
            </div>
            <label class="form-field">
              <span>{{ titleForm.titleType === 'company' ? '企业名称' : '抬头名称' }}<i>*</i></span>
              <input v-model="titleForm.title" type="text" maxlength="100" placeholder="请填写名称" aria-label="抬头名称" />
            </label>
            <label v-if="titleForm.titleType === 'company'" class="form-field">
              <span>纳税人识别号<i>*</i></span>
              <input v-model="titleForm.taxId" type="text" maxlength="20" placeholder="统一社会信用代码 / 税号" aria-label="纳税人识别号" />
            </label>
            <label class="form-field">
              <span>接收邮箱<i>*</i></span>
              <input v-model="titleForm.email" type="email" maxlength="254" placeholder="电子发票接收邮箱" aria-label="接收邮箱" />
            </label>
            <label class="form-field">
              <span>联系电话</span>
              <input v-model="titleForm.phone" type="text" maxlength="40" placeholder="选填" aria-label="联系电话" />
            </label>
            <label class="form-field">
              <span>地址</span>
              <input v-model="titleForm.address" type="text" maxlength="200" placeholder="选填" aria-label="地址" />
            </label>
            <label class="form-field">
              <span>开户行</span>
              <input v-model="titleForm.bankName" type="text" maxlength="100" placeholder="选填" aria-label="开户行" />
            </label>
            <label class="form-field">
              <span>银行账号</span>
              <input v-model="titleForm.bankAccount" type="text" maxlength="60" placeholder="选填" aria-label="银行账号" />
            </label>
            <label class="form-field checkbox-field">
              <input v-model="titleForm.isDefault" type="checkbox" aria-label="设为默认抬头" />
              <span>设为默认抬头</span>
            </label>
            <p v-if="titleFormError" class="points-error" data-testid="title-form-error">{{ titleFormError }}</p>
          </div>
          <div class="drawer-actions">
            <button type="button" class="btn-ghost" @click="closeTitleForm">取消</button>
            <button type="button" class="btn-buy" data-testid="title-form-save" @click="saveTitle">保存抬头</button>
          </div>
        </div>
      </div>
    </div>

    <!-- 充值成功确认弹窗：醒目展示到账积分，用户点确认后关闭 -->
    <div
      v-if="paySuccess"
      class="pay-success-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pay-success-title"
      data-testid="pay-success-modal"
      @click.self="closePaySuccess"
    >
      <div class="pay-success-card">
        <span class="pay-success-badge" aria-hidden="true">✓</span>
        <p class="pay-success-kicker">支付成功</p>
        <h3 id="pay-success-title" class="pay-success-title">充值成功</h3>
        <p class="pay-success-points" data-testid="pay-success-points">+{{ paySuccess.points }} <span>积分</span></p>
        <p class="pay-success-balance" data-testid="pay-success-balance">
          已到账 · 当前余额 {{ paySuccess.balance }} 积分
        </p>
        <div v-if="paySuccess.amountFen > 0 || paySuccess.channel || paySuccess.orderId" class="pay-success-meta">
          <span v-if="paySuccess.amountFen > 0">实付 {{ fmtPrice(paySuccess.amountFen) }}</span>
          <span v-if="paySuccess.channel">{{ channelLabel(paySuccess.channel) }}</span>
          <span v-if="paySuccess.orderId">订单 {{ paySuccess.orderId }}</span>
        </div>
        <div class="pay-success-actions">
          <button
            ref="paySuccessConfirm"
            type="button"
            class="pay-success-confirm"
            data-testid="pay-success-confirm"
            @click="closePaySuccess"
          >
            好的，知道了
          </button>
          <button type="button" class="pay-success-link" data-testid="pay-success-orders" @click="viewPaidOrders">
            查看充值记录
          </button>
        </div>
      </div>
    </div>
    <ConfirmDialog
      :open="logoutConfirmOpen"
      title="退出登录"
      message="退出后将回到游客状态，并轮换本机访客标识；其他设备上的登录不受影响。"
      confirm-text="退出登录"
      danger
      @confirm="confirmLogout"
      @cancel="logoutConfirmOpen = false"
    />
    <ConfirmDialog
      :open="logoutAllConfirmOpen"
      title="退出全部设备"
      message="将撤销该账号在所有设备上的登录态（含本机），之后每台设备都需要重新登录。"
      confirm-text="全部退出"
      danger
      @confirm="confirmLogoutAll"
      @cancel="logoutAllConfirmOpen = false"
    />
  </div>
</template>

<style scoped>
.account-bar {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 10px 14px; margin-bottom: 12px; border-radius: 14px;
  background: rgba(139, 232, 192, 0.06); border: 1px solid rgba(139, 232, 192, 0.18);
}
.account-bar-hint { flex: 1; min-width: 200px; margin: 0; color: var(--text-2); font-size: 12.5px; line-height: 1.6; }
.account-bar-name { font-size: 13px; font-weight: 600; color: var(--text); }
.account-bar-tag {
  padding: 2px 8px; border-radius: 999px; font-size: 11px; color: var(--mint);
  background: rgba(139, 232, 192, 0.12);
}
.account-bar-btn {
  margin-left: auto; padding: 6px 12px; border-radius: 999px;
  background: rgba(255, 255, 255, 0.07); border: 1px solid var(--line-2);
  color: var(--text-2); font-size: 12px; font-weight: 600; cursor: pointer;
}
.account-bar-btn:hover { color: var(--text); background: rgba(255, 255, 255, 0.12); }
.account-bar-btn + .account-bar-btn { margin-left: 0; }
.wechat-guide { flex-basis: 100%; }

.points-overlay {
  position: fixed; inset: 0; z-index: 4000;
  display: flex; align-items: center; justify-content: center;
  padding: 22px;
  background: rgba(7, 9, 18, 0.72);
  backdrop-filter: blur(10px);
}
.points-panel {
  position: relative;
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
.pay-success-modal {
  position: fixed; inset: 0; z-index: 6000;
  display: flex; align-items: center; justify-content: center;
  padding: 20px;
  background: rgba(5, 7, 16, 0.78);
  backdrop-filter: blur(8px);
}
.pay-success-card {
  width: min(400px, 94vw);
  display: flex; flex-direction: column; align-items: center;
  gap: 6px; padding: 30px 24px 22px;
  border-radius: 22px;
  background: linear-gradient(180deg, rgba(34, 38, 66, 0.99), rgba(18, 20, 36, 0.99));
  border: 1px solid rgba(139, 232, 192, 0.42);
  box-shadow: 0 30px 80px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(139, 232, 192, 0.08), 0 0 60px rgba(139, 232, 192, 0.16);
  text-align: center;
  animation: pay-success-pop 0.22s ease-out;
}
@keyframes pay-success-pop {
  from { opacity: 0; transform: translateY(10px) scale(0.94); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
.pay-success-badge {
  display: inline-flex; align-items: center; justify-content: center;
  width: 64px; height: 64px; border-radius: 50%;
  background: linear-gradient(135deg, #8be8c0, #4fc79b);
  color: #06251b; font-size: 34px; font-weight: 900; line-height: 1;
  box-shadow: 0 0 0 8px rgba(139, 232, 192, 0.14), 0 10px 28px rgba(79, 199, 155, 0.35);
}
.pay-success-kicker { margin: 10px 0 0; font-size: 11px; letter-spacing: 0.2em; font-weight: 700; color: #8be8c0; }
.pay-success-title { margin: 0; font-size: 24px; font-weight: 800; color: #fff; }
.pay-success-points { margin: 6px 0 0; font-size: 36px; font-weight: 900; color: #ffd78a; line-height: 1.1; }
.pay-success-points span { font-size: 15px; font-weight: 700; color: #ffe3a8; }
.pay-success-balance { margin: 2px 0 0; font-size: 13px; color: #c3c8e6; }
.pay-success-meta { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-top: 8px; }
.pay-success-meta span {
  padding: 3px 9px; border-radius: 999px; font-size: 11px;
  background: rgba(255, 255, 255, 0.07); border: 1px solid rgba(255, 255, 255, 0.12);
  color: #b7c0dd; word-break: break-all;
}
.pay-success-actions { display: flex; flex-direction: column; align-items: center; gap: 10px; width: 100%; margin-top: 16px; }
.pay-success-confirm {
  width: 100%; padding: 13px 18px; border: none; border-radius: 12px; cursor: pointer;
  font-family: inherit; font-size: 15px; font-weight: 800; color: #1b1830;
  background: linear-gradient(135deg, #ffc7e4, #b8a4ff 55%, #8fd2ff);
  box-shadow: 0 10px 24px rgba(143, 210, 255, 0.25);
}
.pay-success-confirm:hover { filter: brightness(1.05); }
.pay-success-confirm:focus-visible { outline: 2px solid #8be8c0; outline-offset: 2px; }
.pay-success-link {
  border: 0; background: transparent; color: #8fb8ff; font-family: inherit;
  font-size: 13px; cursor: pointer; text-decoration: underline;
}
.points-notice, .points-error { margin: 12px 0 0; padding: 9px 12px; border-radius: 10px; font-size: 13px; }
.points-notice { background: rgba(139, 232, 192, 0.12); border: 1px solid rgba(139, 232, 192, 0.32); color: #a9f0d0; }
.points-error { background: rgba(255, 120, 140, 0.12); border: 1px solid rgba(255, 120, 140, 0.32); color: #ffb3c0; }
.guest-paid-cta {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  margin-top: 12px; padding: 12px 14px; border-radius: 12px;
  background: rgba(255, 215, 138, 0.1); border: 1px solid rgba(255, 215, 138, 0.38);
}
.guest-paid-copy { display: flex; flex-direction: column; gap: 4px; flex: 1 1 280px; min-width: 0; }
.guest-paid-copy b { font-size: 13px; color: #ffe1a3; }
.guest-paid-copy span { font-size: 12.5px; line-height: 1.6; color: var(--text-2, #c3c8e6); }
.guest-paid-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.guest-paid-login-btn {
  color: #1b1608; font-weight: 700; border-color: rgba(255, 215, 138, 0.7);
  background: linear-gradient(135deg, #ffe0a0, #ffd078);
}
.guest-paid-login-btn:hover { filter: brightness(1.05); background: linear-gradient(135deg, #ffe7b3, #ffd98c); }

/* ---------- 页签 ---------- */
.points-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0 0; }
.points-tab {
  padding: 8px 16px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.14);
  background: rgba(255,255,255,0.05); color: var(--text-2, #c3c8e6); font-size: 13px; font-weight: 600; cursor: pointer;
}
.points-tab.active, .points-tab[aria-selected="true"] {
  border-color: rgba(255, 215, 138, 0.6); background: rgba(255, 215, 138, 0.14); color: #fff;
}
.tab-pane { margin-top: 16px; }

/* ---------- 充值套餐 ---------- */
.channel-row { display: flex; gap: 8px; flex-wrap: wrap; margin: 0 0 12px; }
.channel-option { display: inline-flex; align-items: baseline; gap: 6px; padding: 8px 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.05); color: var(--text-2, #c3c8e6); font-size: 12.5px; font-weight: 600; cursor: pointer; }
.channel-option small { font-size: 10.5px; font-weight: 500; color: var(--text-3, #99a0c0); }
.channel-option.active { border-color: rgba(255, 215, 138, 0.6); background: rgba(255, 215, 138, 0.14); color: #fff; }
.channel-option.active small { color: #ffd78a; }
.channel-option:disabled { opacity: 0.55; cursor: default; }
.channel-note { margin: -2px 0 12px; font-size: 11.5px; line-height: 1.6; color: var(--text-3, #99a0c0); }
.pkg-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.pkg-card { position: relative; padding: 16px 14px 14px; border-radius: 15px; background: rgba(255,255,255,0.045); border: 1px solid rgba(255,255,255,0.11); display: flex; flex-direction: column; gap: 4px; }
.pkg-label { align-self: flex-start; padding: 2px 8px; border-radius: 999px; background: rgba(255, 199, 228, 0.14); color: #ffc7e4; font-size: 11px; font-weight: 700; }
.pkg-points { margin: 8px 0 0; font-size: 13px; color: var(--text-2, #c3c8e6); }
.pkg-points b { font-size: 28px; color: var(--text, #fff); margin-right: 2px; }
.pkg-price { margin: 0; font-size: 18px; font-weight: 800; color: #ffd78a; }
.pkg-desc { margin: 2px 0 10px; font-size: 11.5px; color: var(--text-3, #99a0c0); min-height: 16px; }
.btn-buy { margin-top: auto; padding: 9px 12px; border: none; border-radius: 10px; cursor: pointer; font-weight: 700; font-size: 13px; color: #1b1830; background: linear-gradient(135deg, #ffc7e4, #b8a4ff 55%, #8fd2ff); }
.btn-buy:disabled { opacity: 0.6; cursor: default; }

/* ---------- 筛选行 ---------- */
.filter-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px; }
.filter-chip {
  padding: 6px 12px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.14);
  background: rgba(255,255,255,0.05); color: var(--text-2, #c3c8e6); font-size: 12px; cursor: pointer;
}
.filter-chip.active { border-color: rgba(255, 215, 138, 0.6); background: rgba(255, 215, 138, 0.14); color: #fff; }
.filter-field { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-2, #c3c8e6); }
.filter-field select, .filter-field input {
  padding: 6px 8px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.16);
  background: rgba(255,255,255,0.07); color: var(--text, #eef0ff); font-size: 12px;
}

/* ---------- 汇总卡片 ---------- */
.ledger-summary { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-bottom: 14px; }
.sum-card { padding: 12px 14px; border-radius: 14px; background: rgba(255,255,255,0.045); border: 1px solid rgba(255,255,255,0.11); display: flex; flex-direction: column; gap: 4px; }
.sum-card span { font-size: 11px; color: var(--text-3, #99a0c0); }
.sum-card b { font-size: 20px; color: #ffd78a; line-height: 1.1; }

.orders-empty { margin: 0; font-size: 12.5px; color: var(--text-3, #99a0c0); }
.orders-list, .ledger-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.order-row { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,0.035); border: 1px solid rgba(255,255,255,0.09); flex-wrap: wrap; }
.order-main { flex: 1 1 240px; min-width: 0; display: flex; flex-direction: column; gap: 2px; font-size: 12px; color: var(--text-2, #c3c8e6); background: none; border: none; padding: 0; cursor: pointer; text-align: left; }
.order-main b { font-size: 13.5px; color: var(--text, #fff); }
.order-id { font-size: 10.5px; color: var(--text-3, #8f96b8); word-break: break-all; }
.order-status { padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 700; background: rgba(255,255,255,0.1); color: var(--text-2, #c3c8e6); white-space: nowrap; }
.order-status.paid { background: rgba(139, 232, 192, 0.16); color: #8be8c0; }
.order-status.closed { background: rgba(255,255,255,0.08); color: #99a0c0; }
.order-status.refunded { background: rgba(255, 199, 228, 0.16); color: #ffc7e4; }
.order-status.pending { background: rgba(255, 208, 138, 0.14); color: #ffd08a; }
.order-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.order-countdown, .pay-countdown { font-size: 11px; font-weight: 700; color: #ffd08a; white-space: nowrap; }

.expiry-banner { margin: 0 0 12px; padding: 9px 12px; border-radius: 10px; background: rgba(255, 208, 138, 0.12); border: 1px solid rgba(255, 208, 138, 0.3); color: #ffdca8; font-size: 12.5px; }
.redeem-box { margin: 0 0 14px; padding: 12px; border-radius: 14px; background: rgba(255,255,255,0.035); border: 1px solid rgba(255,255,255,0.09); }
.redeem-label { display: block; font-size: 12px; color: var(--text-2, #c3c8e6); margin-bottom: 8px; }
.redeem-row { display: flex; gap: 8px; flex-wrap: wrap; }
.redeem-row input { flex: 1 1 180px; min-width: 0; padding: 9px 12px; border-radius: 10px; background: rgba(0,0,0,0.25); border: 1px solid rgba(255,255,255,0.12); color: var(--text, #fff); font-size: 13px; }
.redeem-notice { margin: 8px 0 0; font-size: 12px; color: #a9f0d0; }
.redeem-box .points-error { margin: 8px 0 0; }
.btn-mini, .btn-ghost { padding: 6px 10px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.16); background: rgba(255,255,255,0.07); color: var(--text, #eef0ff); font-size: 12px; cursor: pointer; }
.btn-mini:hover, .btn-ghost:hover { background: rgba(255,255,255,0.14); }
.btn-mini:disabled, .btn-ghost:disabled { opacity: 0.55; cursor: default; }
.btn-mini.ghost { background: transparent; }
.btn-mini.danger { border-color: rgba(255, 120, 140, 0.35); color: #ffb3c0; }

.ledger-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,0.035); border: 1px solid rgba(255,255,255,0.09); flex-wrap: wrap; }
.ledger-main { flex: 1 1 220px; min-width: 0; display: flex; flex-direction: column; gap: 2px; font-size: 12px; color: var(--text-2, #c3c8e6); }
.ledger-main b { font-size: 13px; color: var(--text, #fff); }
.ledger-meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.ledger-delta { font-size: 14px; font-weight: 800; }
.ledger-delta.plus { color: #8be8c0; }
.ledger-delta.minus { color: #ffb3c0; }
.ledger-balance { font-size: 11.5px; color: var(--text-2, #c3c8e6); }
.ledger-time { font-size: 11px; color: var(--text-3, #99a0c0); white-space: nowrap; }
.load-more { margin-top: 12px; width: 100%; }

/* ---------- 订单详情抽屉 ---------- */
.order-drawer {
  position: absolute; inset: 12px; z-index: 5;
  display: flex; flex-direction: column; gap: 14px;
  padding: 16px; border-radius: 16px; overflow: auto;
  background: linear-gradient(180deg, rgba(38, 42, 70, 0.99), rgba(22, 24, 42, 0.99));
  border: 1px solid rgba(255,255,255,0.16);
}
.drawer-head { display: flex; align-items: center; justify-content: space-between; }
.drawer-head b { font-size: 15px; }
.drawer-body { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 16px; }
.drawer-body div { display: flex; flex-direction: column; gap: 2px; }
.drawer-body dt { font-size: 11px; color: var(--text-3, #99a0c0); }
.drawer-body dd { margin: 0; font-size: 13px; color: var(--text, #fff); }
.drawer-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: auto; }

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
.pay-alipay-btn { display: inline-flex; align-items: center; justify-content: center; margin-top: 4px; padding: 12px 26px; border: 0; border-radius: 12px; background: #1677ff; color: #fff; font-family: inherit; font-size: 15px; font-weight: 700; text-decoration: none; cursor: pointer; box-shadow: 0 8px 22px rgba(22, 119, 255, 0.28); }
.pay-alipay-btn:hover { background: #0f65e0; }

/* ---------- 发票页签 ---------- */
.invoice-block { display: flex; flex-direction: column; gap: 10px; }
.invoice-block + .invoice-block { margin-top: 16px; }
.invoice-block-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.invoice-block-head b { font-size: 14px; }
.invoice-select-all { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-2, #c3c8e6); cursor: pointer; }
.invoice-title-list, .invoice-order-list, .invoice-app-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.invoice-title-row, .invoice-order-row, .invoice-app-row {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,0.035); border: 1px solid rgba(255,255,255,0.09);
}
.invoice-title-main, .invoice-app-main { flex: 1 1 220px; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.invoice-title-main b, .invoice-app-main b { font-size: 13px; color: var(--text, #fff); }
.invoice-title-meta { display: inline-flex; align-items: center; gap: 6px; }
.title-type { font-size: 10.5px; color: var(--text-3, #99a0c0); }
.title-default { font-size: 10.5px; padding: 2px 8px; border-radius: 999px; background: rgba(255, 215, 138, 0.16); color: #ffd78a; }
.title-confirm { font-size: 12px; color: #ffb3c0; }
.invoice-order-pick { display: flex; align-items: center; gap: 10px; flex: 1 1 220px; min-width: 0; cursor: pointer; }
.invoice-order-info { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.invoice-order-info b { font-size: 13px; color: var(--text, #fff); }
.invoice-order-amount, .invoice-app-amount { font-size: 13px; font-weight: 800; color: var(--text, #fff); white-space: nowrap; }
.invoice-app-meta { display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.invoice-app-time { font-size: 11px; color: var(--text-3, #99a0c0); white-space: nowrap; }
.invoice-reject { font-size: 11.5px; color: #ffb3c0; }
.invoice-submit-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-top: 4px; }
.invoice-block-sub { margin: -4px 0 2px; font-size: 11.5px; line-height: 1.6; color: var(--text-3, #99a0c0); }
.invoice-note-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.invoice-note-input {
  flex: 1 1 240px; min-width: 0; padding: 10px 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.16);
  background: rgba(255,255,255,0.06); color: var(--text, #fff); font-size: 13px; outline: none;
}
.invoice-note-input:focus { border-color: rgba(255, 215, 138, 0.55); }
.invoice-note-row .btn-buy { flex: 0 0 auto; }
.invoice-success { margin: 0; font-size: 12.5px; line-height: 1.6; color: #8be8c0; }
.invoice-submit-hint { margin: 0; font-size: 11.5px; line-height: 1.6; color: var(--text-3, #99a0c0); }
.drawer-refund-hint {
  margin: 0; padding: 10px 12px; border-radius: 10px; font-size: 12px; line-height: 1.6; color: #ffd5dd;
  background: rgba(255, 179, 192, 0.1); border: 1px solid rgba(255, 179, 192, 0.25);
}
.invoice-title-pick { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text-2, #c3c8e6); }
.invoice-title-pick select {
  padding: 7px 10px; border-radius: 9px; border: 1px solid rgba(255,255,255,0.16);
  background: rgba(255,255,255,0.07); color: var(--text, #fff); font-size: 12.5px; max-width: 220px;
}
.invoice-total { margin-left: auto; font-size: 13px; font-weight: 700; color: var(--text, #fff); }
.invoice-app-row .btn-mini { white-space: nowrap; }

.order-status.issuing { background: rgba(143, 166, 255, 0.16); color: #93a6ff; }
.order-status.issued { background: rgba(139, 232, 192, 0.16); color: #8be8c0; }
.order-status.rejected { background: rgba(255, 199, 228, 0.16); color: #ffc7e4; }

/* 抬头表单弹窗（面板内浮层） */
.title-modal { position: absolute; inset: 0; z-index: 6; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(10, 12, 24, 0.72); }
.title-modal-card {
  width: min(480px, 100%); max-height: 100%; overflow: auto; display: flex; flex-direction: column; gap: 14px;
  padding: 16px; border-radius: 16px; background: linear-gradient(180deg, rgba(38, 42, 70, 0.99), rgba(22, 24, 42, 0.99));
  border: 1px solid rgba(255,255,255,0.16);
}
.title-form { display: flex; flex-direction: column; gap: 12px; }
.form-field { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: var(--text-2, #c3c8e6); }
.form-field span i { color: #ffb3c0; font-style: normal; margin-left: 2px; }
.form-field input[type='text'], .form-field input[type='email'] {
  padding: 9px 11px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.16);
  background: rgba(255,255,255,0.06); color: var(--text, #fff); font-size: 13px; outline: none;
}
.form-field input:focus { border-color: rgba(255, 215, 138, 0.55); }
.type-row { flex-direction: row; gap: 8px; }
.checkbox-field { flex-direction: row; align-items: center; gap: 8px; }
.checkbox-field input { accent-color: #b8a4ff; }

.usage-guide { margin: 4px 0 14px; padding: 12px; border-radius: 14px; border: 1px solid rgba(255,255,255,0.12); background: rgba(255,255,255,0.045); }
.usage-guide-head { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; margin-bottom: 9px; font-size: 12px; color: var(--text-2, #c3c8e6); }
.usage-guide-head b { font-size: 13px; color: var(--text, #fff); }
.usage-guide-head strong { color: #ffe6b5; font-size: 15px; }
.usage-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px; }
.usage-card { padding: 10px; border-radius: 11px; background: rgba(255,255,255,0.055); border: 1px solid rgba(255,255,255,0.1); min-width: 0; }
.usage-title { font-weight: 700; font-size: 13px; color: var(--text, #fff); }
.usage-desc { margin: 4px 0 8px; font-size: 11.5px; line-height: 1.5; color: var(--text-2, #c3c8e6); }
.usage-meta { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 8px; font-size: 11.5px; }
.usage-cost { color: #ffd7ec; font-weight: 700; }
.usage-uses { color: var(--text-2, #c3c8e6); }
.usage-uses b { color: #b6f2d2; font-size: 13px; }
.usage-hint { margin: 9px 0 0; font-size: 11.5px; line-height: 1.5; color: #ffd08a; }
.usage-hint.good { color: #b6f2d2; }

.points-page-wrap { width: 100%; }
.points-page-wrap .points-panel.embedded { width: 100%; max-height: none; overflow: visible; padding: 20px; box-shadow: 0 18px 50px rgba(0,0,0,0.28); }
.redeem-help { margin: 8px 0 0; font-size: 11.5px; line-height: 1.6; color: var(--text-3, #99a0c0); }
.invoice-app-row.is-focused { border-color: rgba(255, 215, 138, 0.65); box-shadow: 0 0 0 2px rgba(255, 215, 138, 0.18); }

/* ---------- 免费领积分（公众号关注奖励 / 每日签到 + 兑换码） ---------- */
.earn-pane { display: flex; flex-direction: column; gap: 12px; }
.earn-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; align-items: start; }
.earn-card { padding: 14px; border-radius: 15px; background: rgba(255,255,255,0.045); border: 1px solid rgba(255,255,255,0.11); display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.earn-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.earn-title-wrap { display: flex; align-items: center; gap: 10px; min-width: 0; }
.earn-ico { width: 36px; height: 36px; border-radius: 11px; flex: none; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 800; }
.earn-ico.mp { background: rgba(139, 232, 192, 0.16); color: #8be8c0; }
.earn-ico.redeem { background: rgba(255, 199, 228, 0.16); color: #ffc7e4; }
.earn-head h3 { margin: 0; font-size: 14.5px; font-weight: 800; color: var(--text, #fff); }
.earn-sub { margin: 2px 0 0; font-size: 11.5px; color: var(--text-3, #99a0c0); }
.earn-badge { flex: none; font-size: 11px; font-weight: 700; border-radius: 999px; padding: 2px 10px; color: var(--text-3, #99a0c0); background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12); }
.earn-badge.ok { color: #8be8c0; background: rgba(139, 232, 192, 0.14); border-color: transparent; }
.earn-card .hint { font-size: 12.5px; color: var(--text-2, #c3c8e6); line-height: 1.65; margin: 8px 0 4px; }
.earn-card .hint strong { color: #ffd78a; }
.earn-card .hint.fine { font-size: 11.5px; color: var(--text-3, #99a0c0); opacity: 0.92; margin-top: 2px; }
.state-hint { margin-top: 10px !important; }
.mp-lead { font-size: 13px; line-height: 1.7; margin: 10px 0 4px; color: var(--text, #fff); }
.mp-lead strong { color: #ffd78a; }
.mp-actions { margin-top: 12px; display: flex; gap: 8px; flex-wrap: wrap; }
.earn-action { margin-top: 0; min-height: 38px; padding: 0 16px; border-radius: 10px; font-size: 12.5px; }
.mp-qr-box { display: flex; flex-direction: column; align-items: center; gap: 8px; margin-top: 12px; }
.qr-frame { padding: 7px; border-radius: 14px; background: #fff; border: 1px solid rgba(255,255,255,0.16); }
.mp-qr-img { width: 180px; height: 180px; object-fit: contain; display: block; border-radius: 8px; }
.mp-qr-box .hint { text-align: center; margin: 0; }
.mp-unavailable, .mp-login { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-top: 12px; }
.mp-unavailable .hint, .mp-login .hint { margin: 0; flex: 1 1 200px; }
.mp-error { margin: 10px 0 0; }
.earn-card .redeem-row { margin-top: 10px; }
.earn-redeem-btn { margin-top: 0; align-self: stretch; }
.rule-note { text-align: center; margin: 2px 0 0; font-size: 11.5px; line-height: 1.6; color: var(--text-3, #99a0c0); }
@media (max-width: 640px) {
  .earn-grid { grid-template-columns: 1fr; }
}

@media (max-width: 640px) {
  .points-tab { min-height: 40px; padding: 9px 14px; }

  .points-overlay { padding: 10px; }
  .points-page-wrap .points-panel.embedded { padding: 14px 12px 16px; border-radius: 16px; }
  .usage-grid { grid-template-columns: 1fr; }
  .points-panel { padding: 16px 14px 18px; border-radius: 16px; }
  .pkg-grid { grid-template-columns: 1fr; }
  .ledger-summary { grid-template-columns: 1fr; }
  .drawer-body { grid-template-columns: 1fr; }
  .points-panel.is-pay { width: 96vw; height: 96dvh; max-height: 96dvh; padding: 10px; }
  .pay-iframe { height: 58vh; }
  .points-panel.is-pay .pay-iframe { height: auto; }

  /* v3.108 手机积分中心：表单字号 ≥16px 防 iOS 聚焦缩放，可点区域加高 */
  .redeem-row input, .filter-field select, .filter-field input,
  .invoice-note-input, .invoice-title-pick select { font-size: 16px; min-height: 42px; }
  .filter-chip { min-height: 38px; padding: 8px 13px; font-size: 12.5px; }
  .btn-buy { min-height: 44px; font-size: 14px; }
  .btn-mini, .btn-ghost { min-height: 36px; padding: 8px 12px; font-size: 12.5px; }
  .invoice-select-all, .invoice-order-pick, .order-main { min-height: 40px; }
}
</style>
