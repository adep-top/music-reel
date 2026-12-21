// 积分中心共享状态：顶栏余额、购买套餐、订单列表、浮层开关。
import { reactive } from 'vue'
import { api } from './api.js'

// 站点统一 AI 音乐生成定价的前端兜底（与服务端 DEFAULT_AI_MUSIC_COST 一致；真实口径以 GET /api/points 的 pricing 为准）。
export const DEFAULT_AI_MUSIC_COST = 10

export const pointsState = reactive({
  balance: 0,
  packages: [],
  orders: [],
  channels: [],
  // PAY-02：站点统一生成单价（0=免费）+ 站点音乐服务是否已配置；BYOK 路径不扣积分。
  pricing: { aiMusicCost: DEFAULT_AI_MUSIC_COST, siteConfigured: false },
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
      }
      pointsState.loaded = true
    }
    return res
  } finally {
    if (seq === refreshSeq) pointsState.loading = false
  }
}
