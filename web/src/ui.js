// 通用格式化、全局轻提示（堆叠 Toast，由 App.vue 里的 ToastHost 渲染）与弹珠吉祥物状态。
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

// ---------- Toast（可叠加，带类型图标 + 自动退场） ----------
export const toastState = reactive({ items: [] })
let toastSeq = 0

/**
 * 弹出轻提示。
 * @param {string} msg 文案
 * @param {'info'|'success'|'error'} kind 类型（默认 info；旧调用 toast(msg) 完全兼容）
 */
export function toast(msg, kind = 'info') {
  const id = ++toastSeq
  // 同文案去重：连续触发（如拖动滑杆保存）不刷屏
  const dup = toastState.items.find((t) => t.message === msg && !t.leaving)
  if (dup) {
    dup.kind = kind
    clearTimeout(dup.timer)
    dup.timer = setTimeout(() => dismissToast(dup.id), 2600)
    return
  }
  const item = { id, message: String(msg || ''), kind, leaving: false, timer: 0 }
  toastState.items.push(item)
  if (toastState.items.length > 4) dismissToast(toastState.items[0].id)
  item.timer = setTimeout(() => dismissToast(id), 2600)
}

function dismissToast(id) {
  const item = toastState.items.find((t) => t.id === id)
  if (!item || item.leaving) return
  item.leaving = true
  setTimeout(() => {
    const i = toastState.items.findIndex((t) => t.id === id)
    if (i >= 0) toastState.items.splice(i, 1)
  }, 220)
}

/** 立即清空所有轻提示并取消它们的定时器（路由切换时调用，避免上一页的 toast 残留到新页面，R1-11）。 */
export function clearToasts() {
  for (const t of toastState.items) clearTimeout(t.timer)
  toastState.items.splice(0, toastState.items.length)
}

// ---------- 弹珠吉祥物（全局状态，由 MarbleMascot.vue 消费） ----------
export const mascotState = reactive({
  mood: 'idle', // idle | excited | happy | dizzy
  text: '',
  textUntil: 0,
})
let moodTimer = 0
let textTimer = 0

/** 设置吉祥物情绪，持续 ms 后回到 idle（显式传 idle 立即恢复）。 */
export function setMascotMood(mood, ms = 2600) {
  clearTimeout(moodTimer)
  mascotState.mood = mood
  if (mood !== 'idle' && ms > 0) moodTimer = setTimeout(() => { mascotState.mood = 'idle' }, ms)
}

/** 吉祥物说一句话（气泡展示 ms 毫秒）。 */
export function mascotSay(text, ms = 2800) {
  clearTimeout(textTimer)
  mascotState.text = text
  mascotState.textUntil = Date.now() + ms
  textTimer = setTimeout(() => { mascotState.text = '' }, ms)
}