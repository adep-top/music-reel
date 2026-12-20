// 通用格式化与全局轻提示（Toast 由 App.vue 里的 ToastHost 渲染）。
import { reactive } from 'vue'

export function fmtTime(ms) {
  if (!ms || ms < 0) return '0:00'
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** 毫秒时间戳 → `YYYY-MM-DD HH:mm`（用于作品更新时间，勿与时长格式化混用）。 */
export function fmtDate(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export const toastState = reactive({ message: '', visible: false })

let toastTimer
export function toast(msg) {
  toastState.message = msg
  toastState.visible = true
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastState.visible = false }, 2200)
}