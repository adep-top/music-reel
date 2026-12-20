// vite.config.js —— 项目根 vite 配置（adep canonical 布局：vue 工程根在项目根，源码在 web/src/）。
// adep() 是 @adep/cli/vite 的云函数 vite 插件：dev 时内置本地 adep dev server，
// 按 adep.config.ts 的 functions_prefix（默认 /api）把 /api/* 代理到云函数；
// 构建时为空操作，产物输出到 site/（adep publish --only frontend 自动上传）。
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import adep from '@adep/cli/vite'

export default defineConfig({
  plugins: [vue(), adep()],
  server: {
    host: '127.0.0.1',
    proxy: {
      // 本地开发兜底：云函数出网白名单未放行发音源时，单字念白走同源代理
      '/baidutts': {
        target: 'https://fanyi.baidu.com',
        changeOrigin: true,
        // 百度会拒绝来自本地页面的 Referer（返回空 HTML），改写为站内来源
        headers: { Referer: 'https://fanyi.baidu.com/' },
        rewrite: (p) => p.replace(/^\/baidutts/, '/gettts'),
      },
      '/dictvoice': {
        target: 'https://dict.youdao.com',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/dictvoice/, '/dictvoice'),
      },
    },
  },
  build: {
    outDir: 'site',
    emptyOutDir: true,
  },
})