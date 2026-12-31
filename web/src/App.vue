<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watchEffect } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import ToastHost from './components/ToastHost.vue'
import RepoStar from './components/RepoStar.vue'
import MarbleMascot from './components/MarbleMascot.vue'
import AiConfigDialog from './components/AiConfigDialog.vue'
import PointsCenter from './components/PointsCenter.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import Icon from './components/Icon.vue'
import { aiConfigState, hasUserAiConfig, openAiConfig } from './aiConfig.js'
import { pointsState } from './points.js'
import { accountState, initAccount, loginWithAdep, logoutAndReset, canUseWechatLogin, isAuthPopupContext, consumeLoginNotice } from './account.js'
import { friendlyError, toast } from './ui.js'
import { resetScrollTopInstant } from './router.js'

const aiConfigured = computed(() => hasUserAiConfig(aiConfigState.config))

// 编排台是「一屏工作台」：桌面端由 body.app-editor 切换为固定视口高度布局（R1-04）
const route = useRoute()
const router = useRouter()
function goPoints() { if (route.path !== '/points') router.push('/points') }
// 新页入场过渡结束（已挂载）后立即回顶：不依赖 afterEach 里的平滑滚动动画跑完（B1 慢机停在中段）
function onPageEntered() {
  if (route.hash) return
  resetScrollTopInstant()
}
const isEditor = computed(() => route.path.startsWith('/editor'))
// 微信登录弹窗（/auth/popup 或弹窗内回调页）不渲染站点头尾与浮层，保持干净登录窗口
const isAuthStandalone = computed(() =>
  route.path === '/auth/popup' || (route.path === '/auth/callback' && isAuthPopupContext()),
)
const wechatEntry = computed(() => canUseWechatLogin())
const loginLabel = computed(() => (wechatEntry.value ? '微信登录' : '登录'))
const loginTitle = computed(() => {
  const base = '登录后积分/订单/发票跨设备同步；游客先充值/开票再登录会自动归并到账号'
  return wechatEntry.value ? `微信扫码${base}` : base
})
function handleLogin() {
  Promise.resolve(loginWithAdep()).catch((err) => {
    toast(friendlyError(err, '登录跳转失败，请稍后重试'), 'error')
  })
}
const logoutConfirmOpen = ref(false)
function confirmLogout() {
  logoutConfirmOpen.value = false
  logoutAndReset()
}
// v3.117 / P0-3：纸墙详情页桌面端也把 toast 收进顶栏下方空白带，避免导出成功提示压在底部/安全区
const isDrop = computed(() => route.path.startsWith('/drop/'))
watchEffect(() => {
  if (typeof document === 'undefined') return
  document.body.classList.toggle('app-editor', isEditor.value)
  document.body.classList.toggle('app-drop', isDrop.value)
})

// 顶栏实际高度写入 CSS 变量，编排台可用高度按它扣减（顶栏折行/字号变化也准确）
const topbarRef = ref(null)
let topbarRO = null
onMounted(() => {
  initAccount()
  // 弹窗登录成功后主页 reload：取一次性提示补展示（内存 toast 不跨刷新）
  const notice = consumeLoginNotice()
  if (notice) toast(notice, 'success')
  const el = topbarRef.value
  if (!el) return
  const setH = () => document.documentElement.style.setProperty('--topbar-h', `${Math.round(el.getBoundingClientRect().height)}px`)
  setH()
  if (typeof ResizeObserver !== 'undefined') {
    topbarRO = new ResizeObserver(setH)
    topbarRO.observe(el)
  }
  window.addEventListener('resize', setH)
})
onBeforeUnmount(() => {
  topbarRO?.disconnect()
  document.body.classList.remove('app-editor')
  document.body.classList.remove('app-drop')
})

</script>

<template>
  <!-- 极光背景：缓慢漂浮的柔光球 + 细微星点，纯 CSS 动画，不占主线程 -->
  <div class="bg-scene" aria-hidden="true">
    <i class="orb orb-a"></i>
    <i class="orb orb-b"></i>
    <i class="orb orb-c"></i>
    <i class="stars"></i>
    <i class="grain"></i>
  </div>

  <header v-if="!isAuthStandalone" ref="topbarRef" class="topbar">
    <RouterLink class="brand" to="/">
      <span class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 40 40" width="34" height="34">
          <defs>
            <radialGradient id="brandMarble" cx="34%" cy="28%" r="76%">
              <stop offset="0%" stop-color="#fff" stop-opacity="0.95" />
              <stop offset="38%" stop-color="#ffc7e4" />
              <stop offset="72%" stop-color="#b8a4ff" />
              <stop offset="100%" stop-color="#7fc4ff" />
            </radialGradient>
          </defs>
          <circle cx="20" cy="20" r="13.5" fill="url(#brandMarble)" />
          <ellipse cx="15" cy="14.5" rx="4.2" ry="2.4" fill="#fff" opacity="0.85" transform="rotate(-28 15 14.5)" />
          <path d="M7 27 C13 21 20 33 28 24 C31 21 34 22 36 20" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="1.8" stroke-linecap="round" />
          <circle cx="30" cy="10" r="2.2" fill="#ffd7ec" />
        </svg>
      </span>
      <span class="brand-text">
        <span class="brand-name">Music Reel</span>
        <span class="brand-sub">音乐情绪卡片 MV</span>
      </span>
    </RouterLink>

    <div class="topbar-right">
      <nav class="nav" aria-label="主导航">
        <RouterLink to="/" exact-active-class="active">
          <span class="nav-dot"></span>首页
        </RouterLink>
        <RouterLink to="/composer" active-class="active">
          <span class="nav-dot"></span>音乐台
        </RouterLink>
        <RouterLink to="/gallery" active-class="active">
          <span class="nav-dot"></span>作品库
        </RouterLink>
        <RouterLink to="/profile" active-class="active">
          <span class="nav-dot"></span>我的公开
        </RouterLink>
        <RouterLink to="/challenges" active-class="active">
          <span class="nav-dot"></span>主题挑战
        </RouterLink>
        <RouterLink to="/templates" active-class="active" class="nav-templates">
          <span class="nav-dot"></span>模板市场
        </RouterLink>
      </nav>
      <button
        type="button"
        class="points-entry-btn"
        aria-label="打开积分中心"
        title="积分中心 · 购买积分与查看订单"
        data-testid="points-entry"
        @click="goPoints"
      >
        <span class="points-glyph" aria-hidden="true">✦</span>
        <span class="points-entry-label">积分</span>
        <b class="points-entry-balance">{{ pointsState.balance }}</b>
      </button>

      <div v-if="accountState.loginEnabled" class="account-entry" data-testid="account-entry">
        <template v-if="accountState.loggedIn">
          <span class="account-name" :title="accountState.account?.externalUserRef || ''">
            {{ accountState.account?.displayName || '已登录' }}
          </span>
          <button type="button" class="account-logout-btn" aria-label="退出登录" @click="logoutConfirmOpen = true">退出</button>
        </template>
        <button
          v-else
          type="button"
          class="account-login-btn"
          :class="{ wechat: wechatEntry }"
          :aria-label="loginLabel"
          :title="loginTitle"
          :disabled="accountState.loginBusy"
          @click="handleLogin"
        >
          <Icon :name="wechatEntry ? 'wechat' : 'user'" :size="15" />
          <span class="account-login-text">{{ accountState.loginBusy ? '等待登录…' : loginLabel }}</span>
        </button>
      </div>
      <button
        type="button"
        class="ai-cfg-btn"
        :class="{ on: aiConfigured }"
        :aria-label="aiConfigured ? '修改 AI 服务配置' : '配置 AI 服务'"
        :title="aiConfigured ? 'AI 服务已配置（保存在本机浏览器）· 点击修改' : '在前端配置你自己的 AI API 地址与密钥'"
        @click="openAiConfig"
      >
        <Icon name="gear" :size="15" />
        <span class="ai-cfg-label"><span class="ai-cfg-long">AI 配置</span><span class="ai-cfg-short">AI</span></span>
        <i class="ai-cfg-dot" :class="{ on: aiConfigured }" aria-hidden="true"></i>
      </button>
      <RepoStar />
    </div>
  </header>

  <main class="page">
    <!-- 以完整路径为 key：同一页面间切换参数（如 /editor/A → /editor/B）时重建组件，等价旧版 hashchange 整页重挂载 -->
    <RouterView v-slot="{ Component, route }">
      <Transition name="page" mode="out-in" @after-enter="onPageEntered">
        <component :is="Component" v-bind="route.params" :key="route.fullPath" />
      </Transition>
    </RouterView>
  </main>

  <footer v-if="!isAuthStandalone" class="footer">
    <span class="footer-brand">Music Reel</span>
    <span>© 2026 云驿柯站</span>
    <span>由 adep 驱动 · <a href="https://github.com/adep-top/music-reel" target="_blank" rel="noopener noreferrer">源码已开源</a><RouterLink v-if="accountState.canOps" to="/ops" data-testid="ops-entry-link"> · 运营后台</RouterLink></span>
  </footer>

  <ToastHost />
  <template v-if="!isAuthStandalone">
    <MarbleMascot />
    <AiConfigDialog />
    <PointsCenter />
    <ConfirmDialog
      :open="logoutConfirmOpen"
      title="退出登录"
      message="退出后将回到游客状态，并轮换本机访客标识；其他设备上的登录不受影响。"
      confirm-text="退出登录"
      danger
      @confirm="confirmLogout"
      @cancel="logoutConfirmOpen = false"
    />
  </template>
</template>

<style scoped>
.points-entry-btn {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 7px 11px; border-radius: 999px;
  background: rgba(255, 208, 138, 0.1); border: 1px solid rgba(255, 208, 138, 0.34);
  color: #ffd78a; font-size: 12.5px; font-weight: 600; cursor: pointer;
  transition: background 0.18s, border-color 0.18s;
}
.points-entry-btn:hover { background: rgba(255, 208, 138, 0.18); border-color: rgba(255, 208, 138, 0.55); }
.points-entry-btn:focus:not(:focus-visible) { outline: none; }
.points-entry-btn:focus-visible { outline: 2px solid rgba(255, 208, 138, 0.7); outline-offset: 2px; }
.points-glyph { font-size: 12px; }
.points-entry-balance { font-size: 12px; padding: 1px 6px; border-radius: 999px; background: rgba(0, 0, 0, 0.22); color: #ffe6b5; }
.account-entry { display: inline-flex; align-items: center; gap: 6px; }
.account-name {
  font-size: 12.5px; color: var(--text-2); max-width: 110px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.account-login-btn,
.account-logout-btn {
  display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 999px;
  background: rgba(139, 232, 192, 0.1); border: 1px solid rgba(139, 232, 192, 0.34);
  color: var(--mint); font-size: 12.5px; font-weight: 600; cursor: pointer;
  white-space: nowrap; flex: none; justify-content: center;
  transition: background 0.18s, border-color 0.18s;
}
.account-login-btn:hover,
.account-logout-btn:hover { background: rgba(139, 232, 192, 0.18); border-color: rgba(139, 232, 192, 0.55); }
.account-logout-btn {
  background: rgba(255, 255, 255, 0.055); border-color: var(--line-2); color: var(--text-2);
}
.account-logout-btn:hover { color: var(--text); background: rgba(255, 255, 255, 0.11); border-color: rgba(255, 255, 255, 0.28); }
.account-login-btn.wechat {
  background: rgba(7, 193, 96, 0.14); border-color: rgba(7, 193, 96, 0.42); color: #7ee2a8;
}
.account-login-btn.wechat:hover { background: rgba(7, 193, 96, 0.24); border-color: rgba(7, 193, 96, 0.65); }
.account-login-btn:disabled { opacity: 0.7; cursor: default; }
/* P2-65 ≤430 顶栏紧凑：积分 / 登录 / 退出降为纯图标（aria-label 保留），按钮内边距在 scoped 内覆盖以压过基础样式。
   余额数字分层见 style.css：<360px 隐藏，≥360px 显；本块只藏「积分」二字与登录文案。 */
@media (max-width: 430px) {
  .points-entry-label, .account-login-text { display: none; }
  .points-entry-btn, .account-login-btn, .account-logout-btn, .ai-cfg-btn {
    padding: 6px 7px; min-width: 32px; min-height: 32px; }
  .account-logout-btn { font-size: 0; }
  .account-logout-btn::after { content: '↪'; font-size: 15px; }
}
@media (max-width: 359.98px) {
  .points-entry-balance { display: none; }
}
@media (max-width: 720px) { .account-name { display: none; } }
@media (max-width: 720px) {
  .points-entry-label { display: none; }
}
.ai-cfg-btn {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 7px 11px; border-radius: 999px;
  background: rgba(255, 255, 255, 0.055); border: 1px solid var(--line-2);
  color: var(--text-2); font-size: 12.5px; font-weight: 600; cursor: pointer;
  transition: color 0.18s, background 0.18s, border-color 0.18s;
}
.ai-cfg-btn:hover { color: var(--text); background: rgba(255, 255, 255, 0.11); border-color: rgba(255, 255, 255, 0.28); }
/* R4-06：仅键盘可见焦点（:focus-visible）显示焦点环；鼠标 / 触摸点击后不残留粉色 focus ring */
.ai-cfg-btn:focus:not(:focus-visible) { outline: none; }
.ai-cfg-btn.on { color: var(--text); border-color: rgba(139, 232, 192, 0.42); background: rgba(139, 232, 192, 0.08); }
.ai-cfg-dot {
  width: 6px; height: 6px; border-radius: 50%; flex: none;
  background: var(--gold); box-shadow: 0 0 8px rgba(255, 208, 138, 0.8);
}
.ai-cfg-dot.on { background: var(--mint); box-shadow: 0 0 8px rgba(139, 232, 192, 0.85); }
/* R3-05：移动端保留短标签「AI」，不再只剩一个齿轮图标（更易发现是 AI 配置入口） */
.ai-cfg-short { display: none; }
@media (max-width: 760px) {
  .ai-cfg-long { display: none; }
  .ai-cfg-short { display: inline; }
  .ai-cfg-btn { padding: 6px 9px; gap: 4px; font-size: 11.5px; }
}
</style>
