<script setup>
import { onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, setAccountToken } from '../api.js'
import {
  initAccount,
  ACCOUNT_STATE_KEY,
  AUTH_POPUP_MESSAGE_SOURCE,
  consumeReturnPath,
  isAuthPopupContext,
  takeAuthMode,
} from '../account.js'
import { refreshPoints } from '../points.js'
import { friendlyError, toast } from '../ui.js'

const route = useRoute()
const router = useRouter()

const inPopup = isAuthPopupContext()
const submitting = ref(false)
const errorMsg = ref('')
const merged = ref(null)
const popupDone = ref(false)

/** 通知打开本窗口的主页：只传成功 / 失败与已友好化的中文提示，不携带 token / code / 邮箱。 */
function notifyOpener(type, message = '') {
  if (!inPopup) return
  try {
    const payload = { source: AUTH_POPUP_MESSAGE_SOURCE, type }
    if (message) payload.message = message
    window.opener.postMessage(payload, location.origin)
  } catch { /* 忽略跨窗口通知失败（如弹窗被手动关闭） */ }
}

function finishPopupSuccess() {
  notifyOpener('success')
  popupDone.value = true
  try { window.close() } catch { /* 忽略 */ }
}

async function handleCallback() {
  if (submitting.value) return
  const code = typeof route.query.code === 'string' ? route.query.code : ''
  const state = typeof route.query.state === 'string' ? route.query.state : ''
  let savedState = ''
  try { savedState = sessionStorage.getItem(ACCOUNT_STATE_KEY) || '' } catch { /* 忽略 */ }

  if (!code || !state || !savedState || state !== savedState) {
    errorMsg.value = '登录状态校验失败，请重新登录'
    notifyOpener('error', errorMsg.value)
    return
  }

  submitting.value = true
  errorMsg.value = ''
  try {
    const mode = takeAuthMode()
    const res = await api.auth.callback(code, mode)
    if (res?.token) setAccountToken(res.token)
    merged.value = res?.merged ?? null
    // 刷新账号身份与积分 / 订单 / 发票数据；登录后归属由服务端会话决定
    await Promise.all([initAccount(), refreshPoints()])
    try { sessionStorage.removeItem(ACCOUNT_STATE_KEY) } catch { /* 忽略 */ }
    if (inPopup) {
      // 弹窗模式：token 已写入同源 localStorage，通知主页刷新并尝试关闭弹窗
      finishPopupSuccess()
      return
    }
    toast('登录成功，游客资产已归并', 'success')
    // 整页模式：回到登录前所在页面（仅接受站内路由），没保存则回首页
    const returnPath = consumeReturnPath()
    router.replace(returnPath || '/')
  } catch (err) {
    errorMsg.value = friendlyError(err, '登录失败，请稍后重试')
    notifyOpener('error', errorMsg.value)
  } finally {
    submitting.value = false
  }
}

onMounted(handleCallback)
</script>

<template>
  <section class="auth-callback" aria-live="polite">
    <div class="auth-card">
      <h1 v-if="popupDone">登录成功</h1>
      <h1 v-else-if="!errorMsg">正在完成登录…</h1>
      <h1 v-else>登录未完成</h1>

      <p v-if="popupDone" class="auth-hint">登录成功，请关闭此窗口；若窗口未自动关闭，可手动关闭后回到原页面继续操作。</p>
      <p v-else-if="submitting && !errorMsg" class="auth-hint">正在绑定账号并归并游客资产，请稍候。</p>

      <div v-if="errorMsg" class="auth-error">
        <span class="auth-error-icon" aria-hidden="true">!</span>
        <p>{{ errorMsg }}</p>
        <div class="auth-actions">
          <button v-if="inPopup" type="button" class="auth-retry" :disabled="submitting" @click="handleCallback">重试</button>
          <RouterLink to="/" class="auth-back">返回首页</RouterLink>
        </div>
      </div>

      <div v-if="merged" class="auth-merged">
        游客名下的歌曲、视频、素材、订单与积分余额已归并到当前账号。
      </div>
    </div>
  </section>
</template>

<style scoped>
.auth-callback {
  display: flex; justify-content: center; padding: 48px 20px;
}
.auth-card {
  width: min(520px, 100%);
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid var(--line-2);
  border-radius: 20px;
  padding: 32px 28px;
  text-align: center;
}
.auth-card h1 { font-size: 20px; margin: 0 0 12px; }
.auth-hint { color: var(--text-2); font-size: 13.5px; }
.auth-error { margin-top: 16px; }
.auth-error-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; border-radius: 50%;
  background: rgba(255, 120, 120, 0.16); color: #ff9d9d; font-weight: 700;
}
.auth-error p { margin: 10px 0 16px; color: var(--text-2); font-size: 13.5px; }
.auth-actions { display: flex; justify-content: center; gap: 10px; flex-wrap: wrap; }
.auth-retry,
.auth-back {
  display: inline-flex; padding: 8px 18px; border-radius: 999px;
  background: rgba(255, 208, 138, 0.12); border: 1px solid rgba(255, 208, 138, 0.34);
  color: #ffd78a; font-size: 13px; font-weight: 600; cursor: pointer;
}
.auth-retry:disabled { opacity: 0.6; cursor: default; }
.auth-merged {
  margin-top: 16px; padding: 12px 14px; border-radius: 12px;
  background: rgba(139, 232, 192, 0.08); color: var(--mint); font-size: 13px;
}
</style>
