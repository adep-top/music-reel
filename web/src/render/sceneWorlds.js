// E-04 场景世界系统：只改变视觉层与道具形态（主题 / 色板 / 氛围 / 道具组），不改拍点、弹道、碰撞数量或物理。
// 首批只做「云端音乐盒」与「赛博都市」两个差异明显的方向，验证建台成本、遮挡与偏好。
export const SCENE_VERSION = 1

export const SCENE_WORLDS = [
  {
    key: 'none', name: '无场景', desc: '沿用当前画风的空间与道具。',
    theme: null, palette: null, accent: null, ball: null, material: 'auto',
    props: null, wall: null, light: null, fx: null, fxAmt: null,
  },
  {
    key: 'cloud', name: '云端音乐盒', desc: '白云、黄铜齿轮与玻璃轨道，适合钢琴与治愈。',
    theme: 'dream', palette: ['#eef4ff', '#dfe9ff', '#cfe0ff', '#fff4d6'], accent: '#b79a5a', ball: '#8fb8e8',
    material: 'crystal', props: ['gear', 'piano', 'note', 'cloud', 'star'], wall: '#e8f0ff', light: 1.06, fx: 'spark', fxAmt: 0.6,
  },
  {
    key: 'cyber', name: '赛博都市', desc: '霓虹建筑、发光线路与电子轨道，适合 EDM 与电子。',
    theme: 'city', palette: ['#241a3a', '#3a1f5e', '#122a44', '#ff3ea5'], accent: '#38f0ff', ball: '#38f0ff',
    material: 'energy', props: ['tile', 'keycap', 'cassette', 'vinyl', 'pic:beats'], wall: '#1c1230', light: 1.1, fx: 'spark', fxAmt: 0.9,
  },
]
const SCENE_MAP = new Map(SCENE_WORLDS.map((s) => [s.key, s]))

export function normalizeScene(key) {
  const value = String(key ?? '').trim()
  return SCENE_MAP.has(value) ? value : 'none'
}

export function sceneInfo(key) {
  return SCENE_MAP.get(normalizeScene(key)) || SCENE_WORLDS[0]
}

/** 场景签名：进布局缓存键与个人模板白名单，场景变化必须让旧布局缓存失效。 */
export function sceneSignature(key) {
  const def = sceneInfo(key)
  return `|scene:${def.key}:${def.theme || ''}:${def.palette?.join(',') || ''}:${def.props?.join(',') || ''}`
}

/** 把场景定义合进段落：只覆盖视觉字段，保留段内时间锚点与手工编辑。 */
export function applyScene(sections, sceneKey) {
  const def = sceneInfo(sceneKey)
  if (!def || def.key === 'none' || !Array.isArray(sections)) return sections
  const next = sections.map((s) => {
    const out = { ...s }
    if (def.theme) out.stickers = [def.theme]
    if (def.palette) { out.palette = def.palette; out.accent = def.accent || def.palette[3] }
    if (def.props && def.props.length) out.prop = def.props[0]
    if (def.wall) out.wall = def.wall
    if (def.light) out.light = def.light
    if (def.fx) { out.fx = def.fx; out.fxAmt = def.fxAmt ?? out.fxAmt }
    return out
  })
  return next
}
