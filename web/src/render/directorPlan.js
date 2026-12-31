// E-01 智能电影运镜（首版）：确定性按真实拍点规划的镜头参数，不改关卡与物理。
export const CAMERA_DIRECTOR_VERSION = 2
export const CAMERA_MODES = [
  { key: 'stable', name: '稳定跟随', desc: '镜头克制，适合歌词阅读。', camera: {} },
  { key: 'cinematic', name: '电影运镜', desc: '轻缓侧移与推拉，保留歌词阅读。', camera: { yaw: 0.24, pitchSway: 0.11, roll: 0.072 }, auto: 'cinematic' },
  { key: 'macro', name: '微距特写', desc: '撞击时更贴近，突出球体与机关。', camera: { pitch: 0.36, punch: 0.022 }, auto: 'macro' },
  { key: 'ensemble', name: '合奏全景', desc: '双球视距更远，避免接拍丢球。', camera: { pitch: 0.28 }, auto: 'ensemble' },
  { key: 'overview', name: '高潮环绕', desc: '高潮段俯瞰与微转，增强空间感。', camera: { pitch: 0.31, yaw: 0.3 }, auto: 'overview' },
  { key: 'auto', name: '自动', desc: '按拍点与段落密度选适合的运镜。', camera: {}, auto: 'auto' },
]
const MODE_MAP = new Map(CAMERA_MODES.map(m => [m.key, m]))
export function normalizeCameraMode(mode) {
  return MODE_MAP.has(mode) ? mode : 'stable'
}
export function cameraMode(mode) {
  return MODE_MAP.get(normalizeCameraMode(mode))
}
export function cameraPlan(mode, beats = {}) {
  const def = cameraMode(mode)
  const grid = Array.isArray(beats.grid) ? beats.grid : []
  if (mode === 'auto') {
    const anchors = grid
      .map(p => ({ t: Number(p?.t), acc: Number(p?.s) }))
      .filter(p => Number.isFinite(p.t) && Number.isFinite(p.acc))
    const dense = anchors.length / Math.max(1, (anchors[anchors.length - 1]?.t || 1) - (anchors[0]?.t || 0))
    const strong = anchors.filter(p => p.acc >= 0.78).length
    const selectedKey = strong >= 5 && dense >= 1.5 ? 'macro' : dense >= 1.5 ? 'ensemble' : 'cinematic'
    return cameraPlan(selectedKey, beats)
  }
  if (mode !== 'macro' && mode !== 'ensemble') {
    return { version: CAMERA_DIRECTOR_VERSION, mode: def.key, camera: { ...def.camera }, anchors: [], gridN: grid.length }
  }
  const anchors = grid
    .map(p => ({ t: Number(p?.t), acc: Number(p?.s) }))
    .filter(p => Number.isFinite(p.t) && Number.isFinite(p.acc))
    .filter(p => mode === 'macro' ? p.acc >= 0.78 : p.acc >= 0.52)
    // 俯仰锚点必须极小：墙面是斜视平面，镜头俯仰每加 0.1 rad 就会让墙面贴纸与间距被透视压矮约 8%，
    // 随拍点反复叠加/淡出即表现为「墙面图标突然被压扁又恢复」。强拍冲击交给 punch（均匀推镜，不压扁）。
    .map(p => ({ t: p.t, pitch: mode === 'macro' ? 0.03 : 0.025, punch: p.acc * (mode === 'macro' ? 0.022 : 0.011) }))
  return { version: CAMERA_DIRECTOR_VERSION, mode: def.key, camera: { ...def.camera }, anchors, gridN: grid.length }
}
