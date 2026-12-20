// 配色主题与视觉模板参数。
export const PALETTES = {
  pink: {
    name: '粉紫',
    cardColors: ['#f7c6dd', '#d9c6f7', '#c6dcf7', '#f7e2c6'],
    bg: ['#2b2740', '#4a3558'],
  },
  mint: {
    name: '薄荷',
    cardColors: ['#c6f7e3', '#c6ecf7', '#d6f7c6', '#e3f7c6'],
    bg: ['#1f3330', '#2c4a44'],
  },
  sunset: {
    name: '暖橘',
    cardColors: ['#f7d2c6', '#f7e2c6', '#f7c6c6', '#f7efc6'],
    bg: ['#3a2418', '#5a3524'],
  },
  night: {
    name: '暗夜',
    cardColors: ['#9fb6f7', '#c6cdf7', '#b69ff7', '#9fe8f7'],
    bg: ['#10131f', '#1d2338'],
  },
}

export const TEMPLATES = {
  mist: { name: '雾感毛玻璃', blur: true },
  wind: { name: '风铃挂卡', wind: true },
  marble: { name: '弹珠落片', marble: true },
  marbleGlass: { name: '弹珠落片 · 玻璃折射', marble: true, glass: true },
  marbleFrost: { name: '弹珠落片 · 霜玻风铃', marble: true, glass: true, frost: true },
  clean: { name: '极简卡片', blur: false },
  neon: { name: '霓虹描边', stroke: true },
  film: { name: '胶片怀旧', film: true },
  stage: { name: '舞台聚光', stage: true },
}

export const PARTICLE_KINDS = {
  leaf: { name: '落叶' },
  bubble: { name: '气泡' },
  glow: { name: '光斑' },
}
