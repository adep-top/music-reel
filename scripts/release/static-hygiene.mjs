// 静态产物卫生（P2-70）：单一逻辑源，发布 precheck 与线上巡检共用。
// 纪律：本模块只读——只扫描本地目录、只对线上做 GET 探测，不调用任何 storage rm / 部署删除接口。
// 规则口径：禁项正则以「产物目录根」为基准的 posix 相对路径匹配（site/ 下的相对路径）。

import { readdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 禁项规则表。
 * - pattern：命中即判违例；rel 为以产物目录为根的 posix 相对路径。
 * - why：违例原因，进 precheck fatal 报错与巡检输出。
 */
export const HYGIENE_RULES = [
  { id: 'legacy-src-dir', pattern: /^src\//, why: '迁移前前端源码目录残留，部署后会被公开可读' },
  { id: 'vue-sfc', pattern: /\.vue$/, why: 'Vue 单文件组件源码不应出现在构建产物中' },
  { id: 'macos-ds-store', pattern: /(^|\/)\.DS_Store$/, why: 'macOS 噪音文件，不该进入产物目录' },
  { id: 'hosting-config', pattern: /(^|\/)\.hosting\.json$/, why: '平台托管配置，不随构建产物上传' },
  { id: 'tsconfig', pattern: /^tsconfig\.json$/, why: 'TS/IDE 构建配置，不应公开可读' },
  { id: 'root-package-json', pattern: /^package\.json$/, why: '仓库根 package.json 随源码目录误传到产物根' },
  { id: 'env-file', pattern: /(^|\/)\.env/, why: '环境变量/凭据文件，禁止进入静态产物' },
  { id: 'node-modules', pattern: /^node_modules\//, why: '依赖目录不进静态产物' },
]

/**
 * 线上探测清单（P2-70）：路径以站点根为基准。
 * 覆盖线上残留的 15 个迁移前源码文件 + 根级 4 个对象（package.json / tsconfig.json /
 * .DS_Store / .hosting.json）+ `/src/` 目录列举探测。
 */
export const PROBE_PATHS = [
  // 迁移前源码 web/src/（15 个）
  { path: '/src/main.js', kind: 'legacy-src' },
  { path: '/src/api.js', kind: 'legacy-src' },
  { path: '/src/router.js', kind: 'legacy-src' },
  { path: '/src/ui.js', kind: 'legacy-src' },
  { path: '/src/state.js', kind: 'legacy-src' },
  { path: '/src/style.css', kind: 'legacy-src' },
  { path: '/src/pages/home.js', kind: 'legacy-src' },
  { path: '/src/pages/gallery.js', kind: 'legacy-src' },
  { path: '/src/pages/composer.js', kind: 'legacy-src' },
  { path: '/src/pages/editor.js', kind: 'legacy-src' },
  { path: '/src/render/engine.js', kind: 'legacy-src' },
  { path: '/src/render/exporter.js', kind: 'legacy-src' },
  { path: '/src/render/particles.js', kind: 'legacy-src' },
  { path: '/src/render/pluck.js', kind: 'legacy-src' },
  { path: '/src/render/themes.js', kind: 'legacy-src' },
  // 根级残渣（3 个可删 + 1 个平台托管排除项）
  { path: '/package.json', kind: 'root-config' },
  { path: '/tsconfig.json', kind: 'root-config' },
  { path: '/.DS_Store', kind: 'macos-ds-store' },
  { path: '/.hosting.json', kind: 'hosting-config' },
  // 目录列举探测：预期 200 但回 SPA 壳（ok-spa-fallback），不是目录列表
  { path: '/src/', kind: 'dir-listing' },
]

const SPA_SHELL_HEAD = /^\s*<!doctype html/i
const SPA_APP_MARK = /<div id="app"/
const LEAK_CONTENT_TYPES = /javascript|css|json|octet-stream/

/** 单路径规则匹配；未命中返回 null。 */
export function matchRule(relPosix) {
  for (const rule of HYGIENE_RULES) {
    if (rule.pattern.test(relPosix)) return rule
  }
  return null
}

/**
 * 只读递归扫描产物目录。
 * @returns {Array<{path: string, rule: string, why: string}>} 违例清单；无违例返回 []。
 */
export function scanBuiltDir(dir) {
  const violations = []
  const walk = (abs, rel) => {
    let entries
    try {
      entries = readdirSync(abs, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const relPosix = rel ? `${rel}/${e.name}` : e.name
      const absNext = join(abs, e.name)
      if (e.isDirectory()) walk(absNext, relPosix)
      else if (e.isFile()) {
        const rule = matchRule(relPosix)
        if (rule) violations.push({ path: relPosix, rule: rule.id, why: rule.why })
      }
    }
  }
  walk(dir, '')
  return violations
}

/**
 * 硬断言：产物目录出现任一违例即抛错（precheck 硬拦，不降级 warn）。
 * 抛出的 Error 带 `violations` 明细，供发布入口进 fatal 元数据。
 */
export function assertHygiene(dir) {
  const violations = scanBuiltDir(dir)
  if (violations.length) {
    const err = new Error(`静态产物卫生未通过：${violations.length} 个对象命中禁项`)
    err.violations = violations
    throw err
  }
  return { ok: true, violations: [] }
}

/**
 * 线上探测分类器（纯函数，self-test 可离线反证）。
 * 五态：
 * - `leak`：200 且 content-type ∈ js/css/json/octet-stream，且响应体不是 SPA 壳（源码/配置/噪声文件公开可读）
 * - `ok-404`：404，且 body 不是平台 FN_NOT_FOUND JSON（普通 404）
 * - `ok-spa-fallback`：200 text/html 且响应体是 SPA 壳（说明该路径被 SPA 兜底，不是目录列举/源码）
 * - `ok-blocked`：404 且 body 是平台 FN_NOT_FOUND JSON（平台侧拦掉，无配置泄露）
 * - `unknown`：网络不可达 / 其他状态码 / 内容类型无法归类；不计红
 */
export function classifyProbe({ status, contentType = '', bodyText = '', body = '', unreachable = false }) {
  if (unreachable || status === 0) return 'unknown'
  const ct = String(contentType || '').toLowerCase()
  const fullBody = String(bodyText || body || '')
  const bodyHead = fullBody.slice(0, 400)
  const isShell = SPA_SHELL_HEAD.test(bodyHead) && SPA_APP_MARK.test(fullBody)

  if (status === 404) {
    return /FN_NOT_FOUND/.test(bodyHead) ? 'ok-blocked' : 'ok-404'
  }
  if (status >= 200 && status < 300) {
    if (ct.includes('text/html') && isShell) return 'ok-spa-fallback'
    if (LEAK_CONTENT_TYPES.test(ct) && !isShell) return 'leak'
    return 'unknown'
  }
  return 'unknown'
}
