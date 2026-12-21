// vite.config.js —— 项目根 vite 配置（adep canonical 布局：vue 工程根在项目根，源码在 web/src/）。
// adep() 是 @adep/cli/vite 的云函数 vite 插件：dev 时内置本地 adep dev server，
// 按 adep.config.ts 的 functions_prefix（默认 /api）把 /api/* 代理到云函数；
// 构建时为空操作，产物输出到 site/（adep publish --only frontend 自动上传）。
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import adep from '@adep/cli/vite'

const STORAGE_MIME = {
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.webm': 'video/webm', '.mp4': 'video/mp4', '.mov': 'video/quicktime',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
}

// 本地 dev 的存储文件兜底（R1-02）：云函数返回的存储地址是同源相对路径 `/api/v1/projects/<id>/files/...`；
// adep 的 vite 插件只把云函数 /api/<fn> 代理到 dev server（不提供存储静态文件路由），
// 这里在 dev 下直接读取本地模拟存储目录 `.adep/sim/storage/local/`，保证 `bun run dev` 单独即可预览音频 / 封面 / 成片。
// 线上与 `adep serve` 由 adep 平台自己按同一路径提供文件，不走这段中间件。
function adepLocalStorage() {
  return {
    name: 'adep-local-storage',
    apply: 'serve',
    configureServer(server) {
      const root = resolve(server.config.root, '.adep/sim/storage/local')
      server.middlewares.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next()
        let pathname = ''
        try { pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname } catch { return next() }
        const m = /^\/api\/v1\/projects\/local\/files\/(.+)$/.exec(pathname)
        if (!m) return next()
        let rel = ''
        try { rel = decodeURIComponent(m[1]) } catch { return next() }
        const file = resolve(root, rel)
        if (file !== root && !file.startsWith(root + sep)) return next()
        if (!existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404
          res.setHeader('content-type', 'text/plain; charset=utf-8')
          res.end('Not Found')
          return
        }
        const st = statSync(file)
        res.statusCode = 200
        res.setHeader('content-type', STORAGE_MIME[extname(file).toLowerCase()] || 'application/octet-stream')
        res.setHeader('content-length', String(st.size))
        res.setHeader('cache-control', 'no-cache')
        if (req.method === 'HEAD') { res.end(); return }
        createReadStream(file).pipe(res)
      })
    },
  }
}

export default defineConfig({
  // 必须排在 adep() 之前：先拦下存储文件路径，其余 /api/* 再交给 adep 的云函数代理
  plugins: [vue(), adepLocalStorage(), adep()],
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