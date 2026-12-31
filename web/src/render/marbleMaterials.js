// E-03 弹珠材质系统：只改球体外观参数，不改拍点、弹道、碰撞与物理。
export const MATERIAL_VERSION = 1
export const MARBLE_MATERIALS = [
  { key: 'auto', name: '画风默认', desc: '沿用当前画风的玻璃弹珠。', fallback: 'crystal' },
  {
    key: 'crystal', name: '水晶', desc: '折射高光，命中时短暂脉冲。',
    surface: { roughness: 0.05, metalness: 0.06, transmission: 0.38, thickness: 0.42, opacity: 0.92, emissiveIntensity: 0.5, pulse: 0.65 },
  },
  {
    key: 'liquid', name: '液态金属', desc: '流动高光与环境反射。',
    surface: { roughness: 0.14, metalness: 0.92, transmission: 0, thickness: 0.3, opacity: 1, emissiveIntensity: 0.26, pulse: 0.42 },
  },
  {
    key: 'obsidian', name: '黑曜石', desc: '深色镜面与强对比光边。',
    surface: { roughness: 0.08, metalness: 0.22, transmission: 0.1, thickness: 0.5, opacity: 0.98, emissiveIntensity: 0.34, pulse: 0.38 },
  },
  {
    key: 'glass', name: '琉璃', desc: '半透明内部渐变。',
    surface: { roughness: 0.08, metalness: 0.03, transmission: 0.62, thickness: 0.55, opacity: 0.8, emissiveIntensity: 0.48, pulse: 0.6 },
  },
  {
    key: 'energy', name: '发光能量球', desc: '核心光晕，命中时增强。',
    surface: { roughness: 0.22, metalness: 0.12, transmission: 0.22, thickness: 0.38, opacity: 0.94, emissiveIntensity: 1.05, pulse: 1.1 },
  },
  {
    key: 'porcelain', name: '陶瓷弹珠', desc: '瓷面光泽，保持清脆质感。',
    surface: { roughness: 0.3, metalness: 0.02, transmission: 0, thickness: 0.36, opacity: 1, emissiveIntensity: 0.34, pulse: 0.28 },
  },
]
const MATERIAL_MAP = new Map(MARBLE_MATERIALS.map(item => [item.key, item]))

export function normalizeMaterial(mode) {
  return MATERIAL_MAP.has(mode) ? mode : 'auto'
}

export function materialMode(mode) {
  return MATERIAL_MAP.get(normalizeMaterial(mode))
}

/** 有效档位：auto 继承画风材质，画风无定义时用水晶；非法值不白屏。 */
export function effectiveMaterial(mode, styleMaterial) {
  const selected = normalizeMaterial(mode)
  if (selected !== 'auto') return materialMode(selected)
  const inherited = MATERIAL_MAP.get(normalizeMaterial(styleMaterial))
  return inherited && inherited.key !== 'auto' ? inherited : materialMode(MATERIAL_MAP.get('auto').fallback)
}

export function materialPlan(mode, styleMaterial) {
  const def = effectiveMaterial(mode, styleMaterial)
  return {
    version: MATERIAL_VERSION, key: def.key,
    surface: { ...def.surface },
    transmission: def.key === 'auto' ? false : def.surface.transmission > 0,
  }
}

export function materialSwatch(def) {
  return `linear-gradient(135deg, #ffffff 0%, ${def.key === 'auto' ? 'rgba(129,140,248,.85)' : 'rgba(255,255,255,.65)'} 45%, #94a3b8 100%)`
}
