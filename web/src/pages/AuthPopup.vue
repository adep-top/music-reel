<script setup>
// 微信登录弹窗启动页：生成 state、保存回跳路径，向服务端换取平台授权 URL 后整页跳转。
// 无 window.opener（直接打开 / 弹窗关系丢失）时同样继续，回调页会按整页流程回到原页面。
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { api } from '../api.js'
import {
  ACCOUNT_STATE_KEY,
  ACCOUNT_RETURN_KEY,
  callbackRedirectUri,
  randomState,
  sanitizeReturnPath,
  saveAuthMode,
} from '../account.js'
import { friendlyError } from '../ui.js'

const route = useRoute()
const starter = ref(false)
const errorMsg = ref('')
const hasOpener = typeof window !== 'undefined' && !!window.opener

function rememberReturnPath() {
  const raw = typeof route.query.return === 'string' ? route.query.return : '/'
  const target = sanitizeReturnPath(raw)
  try { sessionStorage.setItem(ACCOUNT_RETURN_KEY, target) } catch { /* 忽略隐私模式 */ }
}

async function startAuth() {
  if (starter.value) return
  starter.value = true
  errorMsg.value = ''
  rememberReturnPath()
  saveAuthMode('wechat')
  const state = randomState()
  try { sessionStorage.setItem(ACCOUNT_STATE_KEY, state) } catch { /* 忽略隐私模式 */ }
  try {
    const res = await api.auth.start({ redirectUri: callbackRedirectUri(), state, mode: 'wechat' })
    if (res?.url && typeof location !== 'undefined') {
      location.replace(res.url)
      return
    }
    throw new Error('未获取到登录地址')
  } catch (err) {
    errorMsg.value = friendlyError(err, '登录跳转失败，请稍后重试')
    starter.value = false
  }
}

function closeWindow() {
  try { window.close() } catch { /* 忽略 */ }
}

onMounted(startAuth)
</script>

<template>
  <section class="auth-popup" aria-live="polite">
    <div class="auth-card">
      <h1 v-if="!errorMsg">正在打开微信登录…</h1>
      <h1 v-else>登录页未打开</h1>

      <p v-if="!errorMsg" class="auth-hint">正在跳转到平台微信登录页，请稍候。</p>

      <div v-if="errorMsg" class="auth-error">
        <span class="auth-error-icon" aria-hidden="true">!</span>
        <p>{{ errorMsg }}</p>
        <div class="auth-actions">
          <button type="button" class="auth-retry" @click="startAuth">重试</button>
          <button v-if="hasOpener" type="button" class="auth-close" @click="closeWindow">关闭窗口</button>
          <RouterLink v-else to="/" class="auth-back">返回首页</RouterLink>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.auth-popup {
  display: flex; justify-content: center; padding: 48px 20px;
}
.auth-card {
  width: min(420px, 100%);
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid var(--line-2);
  border-radius: 20px;
  padding: 32px 26px;
  text-align: center;
}
.auth-card h1 { font-size: 19px; margin: 0 0 12px; }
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
.auth-close,
.auth-back {
  display: inline-flex; padding: 8px 18px; border-radius: 999px;
  background: rgba(255, 208, 138, 0.12); border: 1px solid rgba(255, 208, 138, 0.34);
  color: #ffd78a; font-size: 13px; font-weight: 600; cursor: pointer;
}
.auth-close {
  background: rgba(255, 255, 255, 0.055); border-color: var(--line-2); color: var(--text-2);
}
</style>
