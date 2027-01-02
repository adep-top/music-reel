// 建台失败归因与可恢复动作分类（从 Drop.vue 提取的纯函数，审计 P2 Drop.vue 拆分第一步）
// 输入：err（任意错误对象/字符串）+ ctx（{ version, tries, elapsedSec } 可选）→ 输出分类结果。
// 纯函数：不读组件状态、不发请求，可独立单测。
import { friendlyError } from './ui.js'

const tail = (ctx) => ctx && ctx.version && ctx.tries ? `（第 ${ctx.version}/${ctx.tries} 版，已用 ${ctx.elapsedSec} 秒）` : ''

export function classifyStageError(err, ctx) {
  const raw = String(err?.message || err || '')
  const code = String(err?.code || err?.name || '')
  const t = tail(ctx)
  if (code === 'ENSEMBLE_MISMATCH') {
    return { kind: 'ensemble', title: '合奏舞台需要重新加载', canRetry: true,
      reason: raw, pureMusicNote: '切换纯音乐也需要加载同一版本的引擎。' }
  }
  if (code === 'BUILD_TIMEOUT' || /建台超时/.test(raw)) {
    return { kind: 'build-timeout', title: '3D 引擎建台超时', canRetry: true,
      reason: `建台等待超过 120 秒仍未完成${t}。网络较慢时首次打开可能需要多等一会。`,
      pureMusicNote: '纯音乐版同样要跑 3D 引擎，换纯音乐不能绕过超时。' }
  }
  if (/加载超时|引擎加载/.test(raw)) {
    return { kind: 'loader-timeout', title: '3D 引擎加载超时', canRetry: true,
      reason: '引擎页面或脚本在 60 秒内没有就绪（网络较慢，或引擎资源被浏览器/网络拦截）。',
      pureMusicNote: '纯音乐版同样需要 3D 引擎能力，换纯音乐不能绕过加载问题。' }
  }
  if (/webgl|gl context|drawing buffer|web gl/i.test(raw)) {
    return { kind: 'webgl', title: '当前设备无法启用 3D 渲染', canRetry: true,
      reason: '浏览器没有可用的 WebGL 图形环境，3D 舞台起不来。',
      pureMusicNote: '纯音乐版同样要跑 3D 引擎，不能绕过；建议换用支持 WebGL 的浏览器（最新 Chrome / Edge / Safari）或另一台设备后重试。' }
  }
  if (code === 'RENDER_BLACK') {
    return { kind: 'render-black', title: '预览画面一直黑屏', canRetry: true,
      reason: '舞台已经搭好但画面一直没有输出：多半是设备 WebGL 初始化异常或 GPU 渲染故障（霜玻主题本身偏暗，若只是尚未点播放，先点播放再看）。',
      pureMusicNote: '纯音乐版走同一套渲染，换纯音乐不能绕过渲染故障。' }
  }
  if (/404|403|405|failed to fetch|network|fetch failed|load failed|timed out|timeout/i.test(raw)) {
    return { kind: 'resource', title: '引擎资源加载失败', canRetry: true,
      reason: '3D 引擎脚本没有下载成功（可能是网络中断，或引擎资源缺失）。',
      pureMusicNote: '纯音乐版同样需要 3D 引擎能力。' }
  }
  return { kind: 'build', title: '3D 舞台搭建失败', canRetry: true, reason: friendlyError(err), pureMusicNote: '' }
}
