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

/** 字节数 → 人类可读（`1.2 MB` / `340 KB` / `12 B`），用于下载进度等提示。 */
export function fmtBytes(n) {
  const v = Number(n) || 0
  if (v >= 1048576) return `${(v / 1048576).toFixed(1)} MB`
  if (v >= 1024) return `${Math.round(v / 1024)} KB`
  return `${v} B`
}

// ---------- 统一错误文案（R4-01） ----------
// 底层英文 / 技术性错误（Failed to fetch、Load failed、HTTP 502…）不再原样弹给用户：
// 映射为中文可操作提示；带中文的业务 message（云函数校验 / 配额 / 引导文案）原样保留；技术原文只进 console.warn。
const ERR_NETWORK = /failed to fetch|networkerror|network error|load failed|fetch failed|err_network|err_internet|err_connection|err_name_not_resolved|err_timed_out|socket hang up|econnreset|econnrefused/i
const ERR_TIMEOUT = /timeout|timed out|aborted|^(TimeoutError|AbortError)$/i

/**
 * 把任意错误转成面向用户的中文文案。
 * @param {unknown} err 捕获到的错误（Error / 字符串 / 任意）
 * @param {string} [fallback] 纯英文未知错误的中文兜底
 */
/** base64 → Uint8Array（发票文件等二进制载荷解码）。 */
export function base64ToBytes(base64) {
  const binary = atob(String(base64 || ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** 触发浏览器下载：Blob + 临时 <a>，下载后回收 ObjectURL。 */
export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function friendlyError(err, fallback = '操作失败，请稍后重试') {
  const raw = typeof err === 'string' ? err : String(err?.message ?? err ?? '')
  const code = err && typeof err === 'object' ? String(err.code || err.name || '') : ''
  if (raw || code) console.warn('[friendlyError]', code || '-', raw || String(err))
  const text = raw.trim()
  // HTTP 状态码：'HTTP 502' / '音频获取失败（HTTP 503）' / '下载失败（500）' / '502'
  const st = text.match(/\bHTTP\s*(\d{3})\b/i) || text.match(/[（(]\s*(?:HTTP\s*)?([45]\d\d)\s*[）)]/) || text.match(/^([45]\d\d)$/)
  // 请求层已把 resp.status 挂到 err.status；5xx 服务端错误直接用该字段（4xx 业务文案保留，不据此降级）
  const fieldStatus = Number(err && typeof err === 'object' ? err.status : 0) || 0
  const status = st ? Number(st[1]) : (fieldStatus >= 500 ? fieldStatus : 0)
  if (status === 429) return '操作太频繁了，请稍后再试'
  if (status === 401 || status === 403) return '没有权限执行此操作，请刷新页面后重试'
  if (status === 404) return '内容不存在或已被删除'
  if (status === 413) return '文件太大了，暂时无法处理'
  if (status >= 500) return '服务暂时不可用，请稍后重试'
  if (status >= 400) return '请求没有成功，请稍后重试'
  // 带中文的业务 message 原样保留（例如「请先选择音频文件」「缺少第 2/5 片，请重新上传」）
  if (/[\u4e00-\u9fff]/.test(text)) return text
  if (code === 'NETWORK_ERROR' || ERR_NETWORK.test(text) || ERR_NETWORK.test(code)) return '网络开小差了，请检查网络后重试'
  if (ERR_TIMEOUT.test(text) || ERR_TIMEOUT.test(code)) return '请求超时了，请检查网络后重试'
  // 其余纯英文 / 未知技术错误统一兜底，不把英文原文抛给用户
  return fallback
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