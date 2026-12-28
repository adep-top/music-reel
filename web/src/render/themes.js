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

// 视觉模板（v3.110 扩到 9 套卡面模板）：主推 marbleFrost，卡面模板各有独立视觉语言；
// 旧版 marble / marbleGlass 已并入 marbleFrost，旧作品加载时自动迁移。
export const TEMPLATES = {
  marbleFrost: { name: '弹珠落片 · 霜玻风铃', marble: true, glass: true, frost: true, featured: true, desc: '一字一片的弹珠机关：玻璃球沿轨道下落，撞亮悬在墙上的霜玻拨片，片片必被撞、不丢字。' },
  mist: { name: '雾感毛玻璃', desc: '毛玻璃歌词卡：主题色雾气与缓慢流动的柔光，当前句随进度逐字点亮。' },
  wind: { name: '风铃挂卡', desc: '弧形黄铜挂杆吊起逐字小卡，随风轻摆；气泡球与节拍同步泛光。' },
  aurora: { name: '极光星轨', desc: '深空底上三层极光缓慢流动，星点按各自相位闪；歌词是发光的星座字，下方星轨跟着唱到的字亮起。' },
  candy: { name: '糖果甜系', desc: '奶油底色上漂浮软糖与彩点，歌词写在会轻轻摇晃的糖果药丸卡上，逐字变成深色。' },
  bloom: { name: '花信手账', desc: '纸纹底配水彩晕染与压花标本，歌词是一张带和纸胶带的纸笺，衬线墨字随进度扫过高亮。' },
  neon: { name: '霓虹描边', desc: '合成波夜色与透视网格，霓虹灯管字入场闪烁，配底部进度灯管。' },
  film: { name: '胶片怀旧', desc: '暖棕胶片齿孔框、漏光与颗粒，衬线字幕以打字机逐字显现。' },
  stage: { name: '舞台聚光', desc: '三束追光扫过舞台与浮尘，聚光池里的衬线大字带扫光与进度金线。' },
  clean: { name: '极简卡片', desc: '瑞士极简风：浅彩纸卡配深色墨字逐字点亮，编号与进度条干净利落。' },
}

export const LEGACY_TEMPLATE_ALIASES = {
  marble: 'marbleFrost',
  marbleGlass: 'marbleFrost',
}

/** 归一化模板键：兼容旧作品保存的 marble / marbleGlass，其余未知值回落到 mist。 */
export function normalizeTemplate(key) {
  if (key && TEMPLATES[key]) return key
  if (key && LEGACY_TEMPLATE_ALIASES[key]) return LEGACY_TEMPLATE_ALIASES[key]
  return 'mist'
}

export const PARTICLE_KINDS = {
  leaf: { name: '落叶' },
  bubble: { name: '气泡' },
  glow: { name: '光斑' },
}