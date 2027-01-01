// 渲染效果模式（v1 经典效果 / 多球增强效果）：两套引擎与编排计划按模式隔离，互不串味。
//
// - classic：默认。沿用 v1（多球改造前，db09157 / P2-77）的引擎与 mdPlan 实现，
//   生成与 v1 分支逐字节一致的 MV 效果（LEVEL_VERSION=2，单球，无多球/新视觉层）。
// - multi：用户显式开启。走 main 现有多球引擎与扩展编排（LEVEL_VERSION=13），
//   多球效果仍在打磨，作为可选特性提供。
//
// 经典引擎放在 /marble-drop/classic/ 下：与 /marble-drop/ 共享字体、贴纸、道具与 vendor three，
// 仅覆盖 host.html 与 level.js / scene.js / props.js 四个差异文件；因此 sw.js 的缓存前缀规则不变。

export const RENDER_MODES = [
  {
    key: 'classic',
    name: '经典效果',
    badge: '默认',
    desc: '与 v1 分支一致的单球自然弹跳效果（默认，稳定）',
  },
  {
    key: 'multi',
    name: '多球增强',
    badge: '实验',
    desc: '按声部/数量分球并启用新视觉层（实验特性，仍在打磨；碰撞目标与墙面统一原版风味）',
  },
]

export const DEFAULT_RENDER_MODE = 'classic'

export function normalizeRenderMode(v) {
  return v === 'multi' ? 'multi' : DEFAULT_RENDER_MODE
}

export function isClassicMode(mode) {
  return normalizeRenderMode(mode) === DEFAULT_RENDER_MODE
}

export const HOST_BY_MODE = {
  classic: '/marble-drop/classic/host.html',
  multi: '/marble-drop/host.html',
}

export const LEVEL_BY_MODE = {
  classic: '/marble-drop/classic/js/level.js',
  multi: '/marble-drop/js/level.js',
}
