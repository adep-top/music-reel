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
  },
  build: {
    outDir: 'site',
    emptyOutDir: true,
  },
})