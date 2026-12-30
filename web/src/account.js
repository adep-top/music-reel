// PAY-09 账号登录共享状态：会话身份、登录跳转、退出轮换访客。
// 口径：
//  - 登录后所有数据请求由服务端按会话归属；前端不把 x-visitor-id 改成账号 ref；
//  - 退出即撤销会话、清 token、轮换本地访客 id 并刷新页面，积分中心 / 发票数据不得残留他人数据；
//  - 401 SESSION_INVALID 由 api.js 清 token，这里只复位 UI 状态，不回落信任旧访客。
//  - 微信登录：桌面端同步 window.open 弹窗（保留 window.opener），弹窗内完成平台授权与换票，
//    写同源 localStorage 后仅通过 postMessage 通知主页结果；移动端 / 微信内置浏览器 / 弹窗被拦走整页跳转。
import { reactive } from 'vue'
import { api, setAccountToken, clearAccountToken, rotateVisitorId, onSessionInvalid } from './api.js'
import { toast } from './ui.js'

export const ACCOUNT_STATE_KEY = 'music-reel-auth-state'
export const ACCOUNT_RETURN_KEY = 'music-reel-auth-return'
export const ACCOUNT_MODE_KEY = 'music-reel-auth-mode'
export const ACCOUNT_NOTICE_KEY = 'music-reel-auth-notice'
export const AUTH_POPUP_MESSAGE_SOURCE = 'music-reel-auth'

const AUTH_POPUP_NAME = 'music-reel-wechat-login'
const AUTH_POPUP_WIDTH = 460
const AUTH_POPUP_HEIGHT = 720
const AUTH_POPUP_POLL_MS = 500
const AUTH_POPUP_CANCEL_GRACE_MS = 1000
const AUTH_POPUP_TIMEOUT_MS = 10 * 60 * 1000

export const accountState = reactive({
  loaded: false,
  loggedIn: false,
  account: null, // { id, externalUserRef, displayName, email }
  canOps: false,
  loginEnabled: false,
  wechatLoginEnabled: false,
  visitor: null,
  loginBusy: false,
})

function applyMe(res) {
  accountState.loaded = true
  accountState.loggedIn = !!res?.loggedIn
  accountState.account = res?.account ?? null
  accountState.canOps = !!res?.canOps
  accountState.loginEnabled = !!res?.loginEnabled
  accountState.wechatLoginEnabled = !!res?.wechatLoginEnabled
  accountState.visitor = res?.visitor ?? null
}

/** 初始化拉取会话身份；失败保持未登录态，不阻断游客功能。 */
export async function initAccount() {
  try {
    applyMe(await api.auth.me())
  } catch {
    accountState.loaded = true
  }
}

export function randomState() {
  const bytes = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** 回调页地址（hash 路由）：平台回跳会把 ?code=&state= 追加到 hash 之后。 */
export function callbackRedirectUri() {
  const origin = typeof location !== 'undefined' ? location.origin : 'https://music-reel.adep.top'
  return `${origin}/#/auth/callback`
}

// ---------- 登录环境与能力判定 ----------

export function isWechatBrowser() {
  if (typeof navigator === 'undefined') return false
  return /MicroMessenger/i.test(navigator.userAgent || '')
}

function isMobileBrowser() {
  if (typeof navigator === 'undefined') return false
  return /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(navigator.userAgent || '')
}

/** 普通手机浏览器（非微信内置）：微信入口不可用时提示用户到微信打开或电脑扫码。 */
export function needsWechatBrowserGuide() {
  return accountState.wechatLoginEnabled === true && !isWechatBrowser() && isMobileBrowser()
}

/** 当前环境是否走「微信登录」入口：平台已开微信能力，且是桌面浏览器或微信内置浏览器（普通手机浏览器降级为通用登录）。 */
export function canUseWechatLogin() {
  if (accountState.wechatLoginEnabled !== true) return false
  return isWechatBrowser() || !isMobileBrowser()
}

/** 记录本次登录方式（AuthPopup / 整页登录）并在回调页取出，用于审计与提示。 */
export function saveAuthMode(mode) {
  try { sessionStorage.setItem(ACCOUNT_MODE_KEY, mode || '') } catch { /* 忽略隐私模式 */ }
}

export function takeAuthMode() {
  let mode = ''
  try { mode = sessionStorage.getItem(ACCOUNT_MODE_KEY) || '' } catch { /* 忽略 */ }
  try { sessionStorage.removeItem(ACCOUNT_MODE_KEY) } catch { /* 忽略 */ }
  return mode === 'wechat' ? 'wechat' : ''
}

/** 跨刷新一次性提示（弹窗登录成功后主页 reload 会丢内存 toast，用 sessionStorage 落一条）。 */
export function markLoginNotice(message) {
  try { sessionStorage.setItem(ACCOUNT_NOTICE_KEY, message || '') } catch { /* 忽略隐私模式 */ }
}

export function consumeLoginNotice() {
  let message = ''
  try { message = sessionStorage.getItem(ACCOUNT_NOTICE_KEY) || '' } catch { /* 忽略 */ }
  try { sessionStorage.removeItem(ACCOUNT_NOTICE_KEY) } catch { /* 忽略 */ }
  return message
}

/** 是否处于弹窗上下文（由同源 window.open 打开的认证页）。 */
export function isAuthPopupContext() {
  return typeof window !== 'undefined' && !!window.opener && window.opener !== window
}

/** 回跳路径只接受站内 hash 路由（以 / 开头且非 //、非 /auth/* 自身），非法值回落 /。 */
export function sanitizeReturnPath(raw) {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/'
  if (value.startsWith('/auth/')) return '/'
  return value
}

function currentRoutePath() {
  if (typeof location === 'undefined') return '/'
  const hash = location.hash || ''
  if (hash.startsWith('#/')) return sanitizeReturnPath(hash.slice(1))
  return '/'
}

function rememberReturnPath(path) {
  try { sessionStorage.setItem(ACCOUNT_RETURN_KEY, sanitizeReturnPath(path)) } catch { /* 忽略隐私模式 */ }
}

/** 取出并清除登录前保存的回跳路径。 */
export function consumeReturnPath() {
  let raw = ''
  try { raw = sessionStorage.getItem(ACCOUNT_RETURN_KEY) || '' } catch { /* 忽略 */ }
  try { sessionStorage.removeItem(ACCOUNT_RETURN_KEY) } catch { /* 忽略 */ }
  return sanitizeReturnPath(raw)
}

// ---------- 弹窗流程 ----------

let popupRef = null
let popupPollTimer = null
let popupCancelTimer = null
let popupTimeoutTimer = null
let popupMessageHandler = null
let popupSettled = false

function clearPopupWatchers() {
  if (popupPollTimer) { clearInterval(popupPollTimer); popupPollTimer = null }
  if (popupCancelTimer) { clearTimeout(popupCancelTimer); popupCancelTimer = null }
  if (popupTimeoutTimer) { clearTimeout(popupTimeoutTimer); popupTimeoutTimer = null }
  if (popupMessageHandler && typeof window !== 'undefined') {
    window.removeEventListener('message', popupMessageHandler)
    popupMessageHandler = null
  }
}

function finishPopupFlow({ success }) {
  popupSettled = true
  clearPopupWatchers()
  accountState.loginBusy = false
  popupRef = null
  if (success && typeof location !== 'undefined') {
    // 弹窗已归并游客资产；主页 reload 会丢内存 toast，落一条一次性提示刷新后展示
    markLoginNotice('登录成功，游客资产已归并')
    location.reload()
  }
}

function startPopupWatchers(popup) {
  popupSettled = false

  popupMessageHandler = (event) => {
    if (popupSettled) return
    if (typeof location !== 'undefined' && event.origin !== location.origin) return
    if (event.source !== popup) return
    const data = event.data
    if (!data || data.source !== AUTH_POPUP_MESSAGE_SOURCE) return
    if (data.type === 'success') {
      // 成功消息发出前 token 已写入同源 localStorage；先停掉关窗/超时监视，避免刷新期间误判取消
      if (popupPollTimer) { clearInterval(popupPollTimer); popupPollTimer = null }
      if (popupCancelTimer) { clearTimeout(popupCancelTimer); popupCancelTimer = null }
      if (popupTimeoutTimer) { clearTimeout(popupTimeoutTimer); popupTimeoutTimer = null }
      // 主页刷新到已登录态（停在当前路由）
      void (async () => {
        try {
          await initAccount()
          const { refreshPoints } = await import('./points.js')
          await refreshPoints()
        } catch { /* 刷新失败不阻断 reload */ }
        finishPopupFlow({ success: true })
      })()
    } else if (data.type === 'error') {
      const message = typeof data.message === 'string' && data.message ? data.message : '登录失败，请稍后重试'
      finishPopupFlow({ success: false })
      toast(message, 'error')
    }
  }
  window.addEventListener('message', popupMessageHandler)

  // 用户手动关闭弹窗：延迟 1 秒再判取消，避免「成功消息刚发出、窗口已关」的竞态误报
  popupPollTimer = setInterval(() => {
    if (!popup || !popup.closed) return
    if (popupPollTimer) { clearInterval(popupPollTimer); popupPollTimer = null }
    if (popupSettled) return
    popupCancelTimer = setTimeout(() => {
      if (popupSettled) return
      finishPopupFlow({ success: false })
      toast('已取消登录', 'info')
    }, AUTH_POPUP_CANCEL_GRACE_MS)
  }, AUTH_POPUP_POLL_MS)

  popupTimeoutTimer = setTimeout(() => {
    if (popupSettled) return
    try { popup?.close() } catch { /* 忽略 */ }
    finishPopupFlow({ success: false })
    toast('登录超时，请重试', 'error')
  }, AUTH_POPUP_TIMEOUT_MS)
}

function popupFeatures() {
  let left = 0
  let top = 0
  try {
    const w = AUTH_POPUP_WIDTH
    const h = AUTH_POPUP_HEIGHT
    const screenW = window.screen?.width || 1280
    const screenH = window.screen?.height || 800
    left = Math.max(0, Math.round((screenW - w) / 2))
    top = Math.max(0, Math.round((screenH - h) / 2))
  } catch { /* 忽略 */ }
  return `popup=yes,width=${AUTH_POPUP_WIDTH},height=${AUTH_POPUP_HEIGHT},left=${left},top=${top}`
}

/** 同步打开弹窗（不先 await 接口，避免被浏览器拦截）；返回 null 表示被拦截，调用方回退整页。 */
function openWechatPopup(returnPath) {
  if (typeof window === 'undefined' || typeof location === 'undefined') return null
  const url = `${location.origin}/#/auth/popup?return=${encodeURIComponent(sanitizeReturnPath(returnPath))}`
  // 不传 noopener / noreferrer：弹窗需要保留 window.opener 通知登录结果
  const popup = window.open(url, AUTH_POPUP_NAME, popupFeatures())
  if (!popup) return null
  popupRef = popup
  accountState.loginBusy = true
  startPopupWatchers(popup)
  return popup
}

// ---------- 整页流程 ----------

/** 生成 state 存 sessionStorage，换取平台授权 URL 后整页跳转；Key 不下发前端。 */
async function startFullPageLogin(mode, returnPath) {
  const state = randomState()
  try { sessionStorage.setItem(ACCOUNT_STATE_KEY, state) } catch { /* 忽略隐私模式 */ }
  saveAuthMode(mode)
  rememberReturnPath(returnPath)
  const params = { redirectUri: callbackRedirectUri(), state }
  if (mode) params.mode = mode
  const res = await api.auth.start(params)
  if (res?.url && typeof location !== 'undefined') location.href = res.url
  return res
}

/**
 * 统一登录入口：
 *  - 平台已开微信能力且桌面浏览器 → 弹窗（mode=wechat），被拦回退整页；
 *  - 微信内置浏览器 → 整页（mode=wechat，平台登录页自动拉起微信授权）；
 *  - 其他情况（平台未开微信 / 普通手机浏览器）→ 原有整页通用登录。
 */
export async function loginWithAdep(options) {
  const returnPath = sanitizeReturnPath(
    options && typeof options === 'object' && typeof options.returnPath === 'string'
      ? options.returnPath
      : currentRoutePath(),
  )

  if (canUseWechatLogin() && !isWechatBrowser() && !isMobileBrowser()) {
    if (accountState.loginBusy && popupRef && !popupRef.closed) {
      try { popupRef.focus() } catch { /* 忽略 */ }
      return { mode: 'popup' }
    }
    const popup = openWechatPopup(returnPath)
    if (popup) return { mode: 'popup' }
    // 弹窗被拦截 → 提示后回退整页微信登录
    toast('弹窗被拦截，已改为在当前页面继续登录', 'info')
    return startFullPageLogin('wechat', returnPath)
  }

  if (canUseWechatLogin()) {
    return startFullPageLogin('wechat', returnPath)
  }

  return startFullPageLogin('', returnPath)
}

/** 语义别名：显式走微信入口（行为与统一入口一致）。 */
export function loginWithWechat(options) {
  return loginWithAdep(options)
}

async function clearSessionAndReload(logoutAll) {
  try { await api.auth.logout(logoutAll) } catch { /* 忽略：本地照样清理 */ }
  clearAccountToken()
  accountState.loggedIn = false
  accountState.account = null
  accountState.visitor = null
  rotateVisitorId()
  if (typeof location !== 'undefined') location.reload()
}

/** 退出：撤销当前会话 → 清 token → 复位账号 UI → 轮换访客 id → 刷新页面。 */
export async function logoutAndReset() {
  return clearSessionAndReload(false)
}

/** 退出全部设备：撤销该账号全部会话（含本机）后同上清理。 */
export async function logoutAllAndReset() {
  return clearSessionAndReload(true)
}

onSessionInvalid(() => {
  accountState.loggedIn = false
  accountState.account = null
  accountState.visitor = null
})

// 供回调页保存本次登录返回的 token（只在响应中出现一次）。
export { setAccountToken }
