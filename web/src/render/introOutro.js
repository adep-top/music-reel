// E-08 创意片头片尾：片头让弹珠从「音乐盒」出发，片尾让最后接拍的球落入收藏杯、汇聚成图案。
// 只叠加视觉演出（音乐盒装饰 + 收藏杯汇聚光），不改最后一个真实命中、不改弹道、不改碰撞数量或物理。
// 与循环导出兼容：循环片首尾帧由 loop 处理，片尾汇聚只在非循环片叠加。
export const INTRO_OUTRO_VERSION = 1

export const INTRO_OUTRO_MODES = [
  { key: 'off', name: '关闭', desc: '不加片头片尾演出，保持原开场与收尾。' },
  { key: 'soft', name: '柔和', desc: '轻微音乐盒出发与收藏杯汇聚，不抢主体。' },
  { key: 'on', name: '开启', desc: '片头弹珠从音乐盒出发，片尾落入收藏杯并汇聚成图案。' },
].map(item => Object.freeze(item))
const MODE_MAP = new Map(INTRO_OUTRO_MODES.map(item => [item.key, item]))

// 演出时长（秒）：片头与片尾各一小段，不吞掉最后一个真实命中。
export const INTRO_OUTRO_TIMING = {
  introDur: 1.2,   // 片头音乐盒演出时长
  outroDur: 1.0,   // 片尾收藏杯汇聚时长
}

export function normalizeIntroOutroMode(mode) {
  const value = String(mode ?? '').trim()
  return MODE_MAP.has(value) ? value : 'off'
}

export function introOutroModeInfo(mode) {
  return MODE_MAP.get(normalizeIntroOutroMode(mode))
}

/** 片头片尾计划：只记录档位与时长预算，真实演出时刻由引擎按 lv.T0 / 末击 / T1 计算。 */
export function introOutroPlan({ mode = 'off', hits = [], lastHitT = 0, durationSec = 0 } = {}) {
  const m = normalizeIntroOutroMode(mode)
  const hasHits = Array.isArray(hits) && hits.length > 0
  return {
    version: INTRO_OUTRO_VERSION,
    mode: m,
    enabled: m !== 'off' && hasHits,
    intro: { dur: m === 'off' ? 0 : INTRO_OUTRO_TIMING.introDur, musicBox: m !== 'off' },
    outro: { dur: m === 'off' ? 0 : INTRO_OUTRO_TIMING.outroDur, converge: m !== 'off' && hasHits },
  }
}

/** 片头片尾签名：进布局缓存键与个人模板白名单，档位变化必须让旧布局缓存失效。 */
export function introOutroSignature(mode) {
  return `|intro-outro:${normalizeIntroOutroMode(mode)}`
}
