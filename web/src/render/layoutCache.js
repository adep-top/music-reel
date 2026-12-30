// P2-49 布局缓存键的纯函数（Drop.vue 与离线探针共用，不引浏览器依赖）。
// 键口径：作品身份 + LEVEL_VERSION + 句数/段数/拍数/时长 + 配置哈希。
// 配置哈希除歌词/微调/分段/吸附外，必须并入「贴纸 + 立牌清单签名」：
// 将来只改贴纸图 / props 图（只递增 CACHE_VERSION、不动 level.js）而 LEVEL_VERSION 不变时，
// 清单签名变化会让旧缓存自动失效，避免把旧版号套到新几何上静默降质。

/** djb2 字符串哈希（32bit，base36），仅用于缓存键分桶，不做密码学用途 */
export function simpleHash(s) {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

/** 同球数也可能换拍或换属主，按合并禁用带之后的时间表隔离锁版和候选 seed。 */
export function splitLayoutSignature(beats, selection, disabledBands = []) {
  const off = [...disabledBands].sort((a, b) => a - b).join(',')
  const groups = selection.ballPlan?.map(b => [b.band, b.melody, b.onsets])
  const key = simpleHash(JSON.stringify([beats.grid.map(p => [p.t, p.s]), groups]))
  const balls = selection.split === 'count' ? selection.balls : selection.count
  return `|split:${selection.split}|balls:${balls}|off:${off}|events:${key}`
}

/**
 * 清单签名：贴纸 manifest 按主题排序，逐张 `file@wxh`；立牌 pics 按 key 排序，逐张 `key@file@wxh`。
 * 同一份清单多次调用必须产出同一串（排序固定，与对象枚举顺序无关）。
 * @param {Record<string, Array<{file:string,w:number,h:number}>>} manifest 贴纸清单
 * @param {Record<string,{file:string,fx?:string,w?:number,h?:number}>} pics 立牌图库
 */
export function manifestSignature(manifest, pics) {
  const icons = Object.entries(manifest || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([theme, arr]) => `${theme}:${(arr || []).map((i) => `${i.file}@${i.w}x${i.h}`).join(',')}`)
    .join('|')
  const props = Object.entries(pics || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, p]) => `${key}@${p.file}@${p.w ?? ''}x${p.h ?? ''}`)
    .join('|')
  return `${icons}##${props}`
}

/**
 * 配置哈希：歌词全文 + 逐句微调 + 分段覆盖 + 吸附状态 + 清单签名一起入哈希。
 * @param {{lineText:string,shifts:string,edits:string,align:string}} fp 歌词/配置指纹
 * @param {string} sig manifestSignature(manifest, pics)
 */
export function layoutConfigHash(fp, sig) {
  return simpleHash(`${fp.shifts}|${fp.edits}|${fp.align}|${fp.lineText}|${sig}`)
}

// P2-57 布局缓存键前缀：本地 localStorage 键与服务端 drop_layouts.cache_key 同源，
// 两侧禁止各拼一套口径（键不一致 = 跨设备/跨会话永远 miss）。
export const LAYOUT_CACHE_PREFIX = 'mr-drop-layout:'

/**
 * 作品身份：已入库作品用作品/歌曲 id；未入库临时作品退歌词句数 + 总长 + 时长指纹。
 * @param {object} fp 歌词/配置指纹
 * @param {string} ident 已入库身份（props.id || song.value?.id || ''）
 */
export function fpIdent(fp, ident) {
  return ident || `fp:${fp.lineCount}:${fp.lineText.length}:${fp.durMs}`
}

/**
 * 布局缓存键（单一真相源）：作品身份 + LEVEL_VERSION + 句数/段数/拍数/时长 + 配置哈希。
 * 前端 localStorage 键与服务端 drop_layouts.cache_key 都由本函数产出；
 * 配置哈希并入贴纸/立牌清单签名（见上）：改图只递增 CACHE_VERSION 而 LEVEL_VERSION 不变时，
 * 清单签名变化会让旧缓存自动失效，不会把旧版号套到新几何上。
 * @param {object} fp 歌词/配置指纹
 * @param {number} levelVer 引擎 LEVEL_VERSION
 * @param {string} ident 已入库身份（缺省退指纹）
 */
export function layoutCacheKey(fp, levelVer, ident) {
  const cfgHash = layoutConfigHash(fp, fp.sig)
  const id = fpIdent(fp, ident)
  return `${LAYOUT_CACHE_PREFIX}${id}:v${levelVer}:${fp.lineCount}:${fp.secCount}:${fp.beatN}:${fp.durMs}:${cfgHash}`
}

export function ensembleSignature(plan, edits) {
  if (!plan) return ''
  const { identity, version, input, events, lives, tracks } = plan
  return '|ensemble:' + simpleHash(JSON.stringify([identity, version, input,
    tracks.map(t => [t.trackId, t.activeSpans]), events.map(e => [e.eventId, e.tMs, e.trackId, e.strength]),
    lives.map(l => [l.lifeId, l.enterMs, l.releaseMs, l.exitMs]), edits]))
}
