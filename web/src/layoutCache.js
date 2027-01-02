// 布局缓存读写与失效归因（从 Drop.vue 提取的纯函数，审计 P2 Drop.vue 拆分第二步）
// localStorage 访问集中在此：禁用本地存储时静默回落（仍可建台），不抛错。
// key 形态：LAYOUT_CACHE_PREFIX + ident + ':v' + levelVer + ':' + ...（readLayoutCache 只需 seed/version 两字段）
// 前缀与键构造在 render/layoutCache.js（单一真相源）
import { LAYOUT_CACHE_PREFIX } from './render/layoutCache.js'

export function readLayoutCache(key, storage = localStorage) {
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    const e = JSON.parse(raw)
    return Number.isInteger(e.seed) && Number.isInteger(e.version) ? e : null
  } catch { return null }
}

// 失效原因区分：engine-version（同作品旧引擎版条目）/ song-mismatch（同引擎、歌词或配置变了）/ none（无条目）
export function layoutMissReason(ident, levelVer, storage = localStorage) {
  let sawOtherEngine = false
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i)
      if (!k || !k.startsWith(`${LAYOUT_CACHE_PREFIX}${ident}:`)) continue
      if (k.includes(`:v${levelVer}:`)) return 'song-mismatch'
      sawOtherEngine = true
    }
  } catch { return 'unavailable' } // 禁用本地存储时仍可建台。
  return sawOtherEngine ? 'engine-version' : 'none'
}

export function writeLayoutCache(key, seed, version, storage = localStorage) {
  try { storage.setItem(key, JSON.stringify({ seed, version, at: Date.now() })) } catch { /* 忽略 */ }
}
