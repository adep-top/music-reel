// 积分中心共享状态：顶栏余额、购买套餐、订单列表、浮层开关。
import { reactive } from 'vue'
import { api } from './api.js'

export const pointsState = reactive({
  balance: 0,
  packages: [],
  orders: [],
  channels: [],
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
      pointsState.loaded = true
    }
    return res
  } finally {
    if (seq === refreshSeq) pointsState.loading = false
  }
}
