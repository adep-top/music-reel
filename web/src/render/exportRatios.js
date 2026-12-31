// E-18 多比例智能导出：只改变导出画幅与预览重建尺寸，不改拍点 / 弹道 / 碰撞数量 / 物理。
export const EXPORT_RATIOS = {
  '9:16': { w: 1080, h: 1920, label: '9:16 竖屏', safe: '短视频 / 手机全屏' },
  '1:1': { w: 1080, h: 1080, label: '1:1 方形', safe: '社交动态 / 音乐封面' },
  '16:9': { w: 1920, h: 1080, label: '16:9 横屏', safe: '横屏视频 / 电脑播放' },
  '4:5': { w: 1080, h: 1350, label: '4:5 信息流', safe: '信息流视频' },
  '3:4': { w: 1080, h: 1440, label: '3:4 竖版展示', safe: '图文社区 / 竖版展示' },
}
export const DEFAULT_EXPORT_RATIO = '9:16'
export const EXPORT_RATIO_VERSION = 1

export function normalizeExportRatio(value) {
  return Object.prototype.hasOwnProperty.call(EXPORT_RATIOS, value) ? value : DEFAULT_EXPORT_RATIO
}

export function exportRatioInfo(value) {
  const key = normalizeExportRatio(value)
  return { key, ...EXPORT_RATIOS[key] }
}

export function exportRatioSignature(value) {
  const info = exportRatioInfo(value)
  return `${info.w}x${info.h}:${info.key}`
}
