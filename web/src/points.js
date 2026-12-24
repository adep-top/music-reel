// 积分中心共享状态：顶栏余额、购买套餐、订单列表、浮层开关。
import { reactive } from 'vue'
import { api } from './api.js'

// 站点统一 AI 音乐生成定价的前端兜底（与服务端 DEFAULT_AI_MUSIC_COST 一致；真实口径以 GET /api/points 的 pricing 为准）。
export const DEFAULT_AI_MUSIC_COST = 10
export const DEFAULT_EXPORT_HD_COST = 6

// 流水 reason 中文标签（与服务端 LEDGER_REASONS 对齐；CSV / 明细列表共用）。
export const POINT_REASON_LABELS = {
  pay: '充值入账',
  consume: '消费',
  refund: '退款回补',
  grant: '赠送发放',
  expire: '过期扣减',
  admin_adjust: '管理员调整',
  mp_follow: '关注公众号奖励',
  mp_checkin: '每日签到奖励',
}

// 充值订单状态中文标签（refunded 为平台退款后落本地口径）。
export const ORDER_STATUS_LABELS = {
  pending: '待支付',
  paid: '已支付',
  closed: '已关闭',
  refunded: '已退款',
}

// 流水业务类型中文标签。
export const BIZ_TYPE_LABELS = {
  order: '充值订单',
  ai_music: 'AI 音乐生成',
  video_export: '高清视频导出',
  manual: '手工记录',
  admin: '管理调整',
  mp_reward: '免费领积分',
}

// PAY-05 发票申请状态中文标签（pending 待处理 / issuing 处理中 / issued 已开具 / rejected 已驳回）。
export const INVOICE_STATUS_LABELS = {
  pending: '待处理',
  issuing: '处理中',
  issued: '已开具',
  rejected: '已驳回',
}

// 发票抬头类别中文标签（company 企业 / personal 个人）。
export const INVOICE_TITLE_TYPE_LABELS = {
  personal: '个人',
  company: '企业',
}

export const pointsState = reactive({
  balance: 0,
  packages: [],
  orders: [],
  channels: [],
  // PAY-02：站点统一生成单价（0=免费）+ 站点音乐服务是否已配置；BYOK 路径不扣积分。
  pricing: { aiMusicCost: DEFAULT_AI_MUSIC_COST, siteConfigured: false, exportHdCost: DEFAULT_EXPORT_HD_COST },
  // PAY-07：过期提醒读数 { expiringSoonPoints, earliestExpireAt, expireDays, remindDays, expireEnabled }；兑换码是否启用。
  expiry: { expiringSoonPoints: 0, earliestExpireAt: null, expireDays: 365, remindDays: 7, expireEnabled: true },
  redeemEnabled: false,
  // P2-58：当前仍 held 的高清导出预扣（服务端 TTL 清扫后为 null）；{ amount, expiresAt, attemptId } | null
  hold: null,
  loaded: false,
  loading: false,
})

export const pointsUi = reactive({ open: false })

export function openPointsCenter() {
  pointsUi.open = true
}

export function closePointsCenter() {
  pointsUi.open = false
}

let refreshSeq = 0

export async function refreshPoints() {
  const seq = ++refreshSeq
  pointsState.loading = true
  try {
    const res = await api.points.me()
    if (seq === refreshSeq) {
      pointsState.balance = Number(res?.balance ?? 0)
      pointsState.packages = Array.isArray(res?.packages) ? res.packages : []
      pointsState.orders = Array.isArray(res?.orders) ? res.orders : []
      pointsState.channels = Array.isArray(res?.channels) ? res.channels : []
      const pricing = res?.pricing
      pointsState.pricing = {
        aiMusicCost: Number(pricing?.aiMusicCost ?? DEFAULT_AI_MUSIC_COST),
        siteConfigured: !!pricing?.siteConfigured,
        exportHdCost: Number(pricing?.exportHdCost ?? DEFAULT_EXPORT_HD_COST),
      }
      const expiry = res?.expiry
      pointsState.expiry = {
        expiringSoonPoints: Number(expiry?.expiringSoonPoints ?? 0),
        earliestExpireAt: expiry?.earliestExpireAt ? Number(expiry.earliestExpireAt) : null,
        expireDays: Number(expiry?.expireDays ?? 365),
        remindDays: Number(expiry?.remindDays ?? 7),
        expireEnabled: expiry?.expireEnabled !== false,
      }
      pointsState.redeemEnabled = !!res?.redeemEnabled
      const h = res?.exportHold
      pointsState.hold = h && Number(h.amount) > 0
        ? { amount: Number(h.amount), expiresAt: h.expiresAt ? Number(h.expiresAt) : null, attemptId: h.attemptId || '' }
        : null
      pointsState.loaded = true
    }
    return res
  } finally {
    if (seq === refreshSeq) pointsState.loading = false
  }
}
