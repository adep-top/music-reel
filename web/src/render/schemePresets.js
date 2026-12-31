// E-15：一首歌三种创作方案。
// 方案只改视觉模板与分球策略；歌词、分段、相位、拍点与碰撞数量不进入方案配置。

const DEFAULT_ENSEMBLE = { enabled: false, relay: false, input: 'mix', maxTracks: 2, edits: {}, sound: false, gains: {} }

export const SCHEME_PRESETS = [
  {
    key: 'calm',
    name: '治愈版',
    desc: '单球 · 柔光稳定，适合歌词阅读和慢歌。',
    swatches: ['#dfe3ff', '#9fe8f7', '#c9b8ff'],
    drop: { style: 'moon', material: 'auto', split: 'count', balls: 1, disabledBands: [], ensemble: DEFAULT_ENSEMBLE },
  },
  {
    key: 'ensemble',
    name: '合奏版',
    desc: '双声部分工 · 主伴对比，适合流行与器乐。',
    swatches: ['#e0a44a', '#2fb3a4', '#8fd4ff'],
    drop: { style: 'auto', material: 'auto', split: 'bands', balls: null, disabledBands: [], ensemble: DEFAULT_ENSEMBLE },
  },
  {
    key: 'neon',
    name: '炫酷版',
    desc: '星轨霓虹 · 双球高对比，适合电子与高潮段。',
    swatches: ['#cfc9ff', '#a9c8ff', '#ffd0f4'],
    drop: { style: 'cosmic', material: 'energy', split: 'count', balls: 2, disabledBands: [], ensemble: DEFAULT_ENSEMBLE },
  },
]

const SCHEME_MAP = Object.fromEntries(SCHEME_PRESETS.map(item => [item.key, item]))

export function normalizeScheme(key) {
  return key && SCHEME_MAP[key] ? key : 'ensemble'
}

export function schemePreset(key) {
  return SCHEME_MAP[normalizeScheme(key)]
}

/** 只覆盖方案拥有的字段；歌词 / 分段 / 相位 / 手工校准全部保留。 */
export function applyScheme(config = {}, key) {
  const preset = schemePreset(key)
  const source = config && typeof config === 'object' ? config : {}
  const drop = source.drop && typeof source.drop === 'object' && !Array.isArray(source.drop) ? source.drop : {}
  return {
    ...source,
    scheme: preset.key,
    drop: {
      ...drop,
      style: preset.drop.style,
      material: preset.drop.material,
      split: preset.drop.split,
      balls: preset.drop.balls,
      disabledBands: [...preset.drop.disabledBands],
      ensemble: { ...DEFAULT_ENSEMBLE },
    },
  }
}
