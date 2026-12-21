import { createApp } from 'vue'
import App from './App.vue'
import router from './router.js'
import './style.css'

createApp(App).use(router).mount('#app')

// 线上给引擎（/marble-drop/）与带 hash 的打包产物（/assets/）加一层缓存：站点没下发 cache-control，
// 每次进编排台都要重下 1.5MB 字体 + 16 张贴纸，连自己的 index-xxxx.js 也要重下。
// 只在生产注册：dev 里注册会让改引擎文件后刷不出来。见 public/sw.js。
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* 注册失败不影响出片 */ })
  })
}