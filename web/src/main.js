import { createApp } from 'vue'
import App from './App.vue'
import router from './router.js'
import './style.css'
import { prefetchDropEngine } from './enginePrefetch.js'

createApp(App).use(router).mount('#app')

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