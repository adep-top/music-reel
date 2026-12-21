import { createApp } from 'vue'
import App from './App.vue'
import router from './router.js'
import './style.css'
import { prefetchDropEngine } from './enginePrefetch.js'
import { prefetchDefaultRoute } from './routeWarmup.js'

createApp(App).use(router).mount('#app')

// v3.35：路由按需分包后，空闲时先把默认路径（纸墙编排台）那一包抓下来——
// 只看首页的人不多下，真要进去的人也不因为分包多等一个来回。
prefetchDefaultRoute()

// 空闲时把 3D 引擎自己的静态资源（three / 手写体 / 关卡模块）先抓进缓存：
// 用户从首页/音乐台点进纸墙编排台时，iframe 就不用从零开始下这批文件。
prefetchDropEngine()

// 线上给引擎（/marble-drop/）与带 hash 的打包产物（/assets/）加一层缓存：站点没下发 cache-control，
// 每次进编排台都要重下 1.5MB 字体 + 16 张贴纸，连自己的 index-xxxx.js 也要重下。
// 只在生产注册：dev 里注册会让改引擎文件后刷不出来。见 public/sw.js。
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* 注册失败不影响出片 */ })
  })
}