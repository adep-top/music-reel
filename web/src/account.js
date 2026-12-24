// PAY-09 账号登录共享状态：会话身份、登录跳转、退出轮换访客。
// 口径：
//  - 登录后所有数据请求由服务端按会话归属；前端不把 x-visitor-id 改成账号 ref；
//  - 退出即撤销会话、清 token、轮换本地访客 id 并刷新页面，积分中心 / 发票数据不得残留他人数据；
//  - 401 SESSION_INVALID 由 api.js 清 token，这里只复位 UI 状态，不回落信任旧访客。
import { reactive } from 'vue'
import { api, setAccountToken, clearAccountToken, rotateVisitorId, onSessionInvalid } from './api.js'

export const ACCOUNT_STATE_KEY = 'music-reel-auth-state'

export const accountState = reactive({
  loaded: false,
  loggedIn: false,
  account: null, // { id, externalUserRef, displayName, email }
  canOps: false,
  loginEnabled: false,
  visitor: null,
})

function applyMe(res) {
  accountState.loaded = true
  accountState.loggedIn = !!res?.loggedIn
  accountState.account = res?.account ?? null
  accountState.canOps = !!res?.canOps
  accountState.loginEnabled = !!res?.loginEnabled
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

function randomState() {
  const bytes = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** 回调页地址（hash 路由）：平台回跳会把 ?code=&state= 追加到 hash 之后。 */
export function callbackRedirectUri() {
  const origin = typeof location !== 'undefined' ? location.origin : 'https://music-reel.adep.top'
  return `${origin}/#/auth/callback`
}

/** 生成 state 存 sessionStorage，换取平台授权 URL 后跳转；Key 不下发前端。 */
export async function loginWithAdep() {
  const state = randomState()
  try { sessionStorage.setItem(ACCOUNT_STATE_KEY, state) } catch { /* 忽略隐私模式 */ }
  const res = await api.auth.start({ redirectUri: callbackRedirectUri(), state })
  if (res?.url && typeof location !== 'undefined') location.href = res.url
  return res
}

/** 退出：撤销会话 → 清 token → 复位账号 UI → 轮换访客 id → 刷新页面。 */
export async function logoutAndReset() {
  try { await api.auth.logout() } catch { /* 忽略：本地照样清理 */ }
  clearAccountToken()
  accountState.loggedIn = false
  accountState.account = null
  accountState.visitor = null
  rotateVisitorId()
  if (typeof location !== 'undefined') location.reload()
}

onSessionInvalid(() => {
  accountState.loggedIn = false
  accountState.account = null
  accountState.visitor = null
})

// 供回调页保存本次登录返回的 token（只在响应中出现一次）。
export { setAccountToken }
