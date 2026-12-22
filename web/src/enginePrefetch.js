// 3D 纸墙引擎「预热」：进站后空闲时，悄悄把引擎自己的静态资源抓进 HTTP 缓存。
//
// 为什么要它：引擎跑在同源 iframe 里，自己有那套 importmap + 手写体，父页面不加载这些文件；
// 等用户点了「去看编排台」，iframe 才从零开始下 three + 129KB 手写体热片（中片/扩片按 range 按需下）+ 模块，线上实测冷启动
// 4s 里有 3 秒以上耗在这批文件的首下。首页/音乐台停留时先抓一遍，点进去时基本只剩建台时间。
//
// 约束：
// - 只在空闲时跑（requestIdleCallback），不跟首屏抢带宽；省流模式（saveData）/ 2G 直接跳过。
// - 只抓「跟具体歌曲无关」的那批：模块 + three + 字体 + 两个清单。贴纸/立牌按 plan 的主题变，预热不了。
// - 失败一律忽略：这只是加速，抓不到也只是回到原来的时间线。
// - /marble-drop/* 由 public/_headers 给了 10 分钟缓存（+ Service Worker 兜底），所以预热是真的能命中。

import { warmupBlocked, whenIdle } from './idle.js'

const ASSETS = [
  '/marble-drop/host.html',
  '/marble-drop/vendor/three.module.min.js',
  '/marble-drop/vendor/addons/environments/RoomEnvironment.js',
  '/marble-drop/js/level.js',
  '/marble-drop/js/scene.js',
  '/marble-drop/js/props.js',
  '/marble-drop/js/director_fx.js',
  '/marble-drop/fonts/ZCOOLKuaiLe-Regular.woff2',
  '/marble-drop/icons/index.json',
  '/marble-drop/props/index.json',
]

let started = false

export function prefetchDropEngine() {
  if (started || typeof window === 'undefined') return
  started = true
  // 已经在纸墙页里了就不预热（它自己会去下这些文件）
  if (/^#\/(drop|editor)\//.test(window.location.hash)) return
  if (warmupBlocked()) return
  whenIdle(() => {
    for (const url of ASSETS) {
      // fetch 而不是 <link rel=prefetch>：能明确拿到同一个 HTTP 缓存，且不插 DOM
      fetch(url, { credentials: 'same-origin', cache: 'default' }).catch(() => {})
    }
  })
}

// ---------- 贴纸主题包预取（v3.53 / P2-37） ----------
//
// 背景：贴纸整包 `icons/_pack/<theme>.bin`（+ 偏移表 json）按主题变，20 个主题各 460–684KB；
// 离线 250 关度量（docs/research/theme-predict-stats.md）证明：主题集合是「歌词行 + 节拍 + 时长」的
// 确定性纯函数，建台前就能预测。节拍解析完成、用户仍在音乐台/上传页时，空闲低优先级把预测主题的整包抓进缓存，
// 进纸墙时引擎直接命中 HTTP 缓存，省掉整包首下。
//
// 硬约束：
// - 预测器只复用 mdPlan.buildDropData 同一份实现（scoreThemes/pickTheme/分段规则），不复制关键词表/打分逻辑；
// - 只抓 `_pack/<theme>.json` + `.bin`；低优先级、idle 分片、失败静默，不阻塞交互、不抢首屏请求；
// - 已进 #/drop|#/editor 不重复预取；同主题内存去重 + 依托 HTTP 缓存；
// - A/B 对照：地址栏 `?noPrefetchStickers=1` 关闭预取（默认开启，只作对照不改默认）。

const PREPACK_FLAG = 'noPrefetchStickers'
const prepackDone = new Set()   // 本会话已预取过的主题（内存去重；HTTP 缓存兜底）
let prepackRecord = null        // 可观测记录：身份 key / 预测 / 已抓 / 字节 / 预测所用时长
let levelSharedP = null          // level.js 纯函数模块（fetch+Blob，与 dropPick 同一文件）

/**
 * 懒加载关卡模块：和 iframe 引擎、dropPick 是同一份 `public/marble-drop/js/level.js`，
 * 走 fetch + Blob URL（模块自身零相对 import，当 blob 模块安全）。
 * 这里只取采样窗口 / 候选主题纯函数，**不跑 buildLevel**（长曲一版 5.7s，会把预取收益吃回去）。
 */
function loadLevelShared() {
  if (!levelSharedP) {
    levelSharedP = fetch('/marble-drop/js/level.js')
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`level.js ${r.status}`))))
      .then((code) => {
        const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
        return import(/* @vite-ignore */ url)
      })
  }
  return levelSharedP
}

function onDropRoute() {
  return /^#\/(drop|editor)\//.test(window.location.hash)
}

/** A/B 对照开关：hash 里带 noPrefetchStickers=1 即关闭预取。 */
function prepackFlagOff() {
  return new RegExp(`[?&]${PREPACK_FLAG}=1(?:&|$)`).test(window.location.hash)
}

/**
 * 记录身份 key：跨作品不能复用旧记录（先预取 A → 回音乐台进 B，B 读到 A 的旧记录会把字节归错）。
 * 优先用歌曲 id；缺 id 时退到「歌词句数 + 歌词总长 + 时长」指纹。
 */
function recordKey({ songId, lines, durationMs }) {
  if (songId) return `song:${songId}`
  const text = (lines || []).map((l) => l?.text || '').join('')
  return `fp:${(lines || []).length}:${text.length}:${Number(durationMs) || 0}`
}

/**
 * 预测本关会用到的贴纸主题集合。
 * 输入只有建台前可得的歌词行 + 节拍 + 时长；复用 buildDropData 同一份实现拿 plan/beats，
 * 再走 level.js 导出的 `stickerSamplingWindow` + `candidateThemesInWindow` 纯函数——
 * 与引擎采样循环同一份取包条件（采样窗口 + 清单过滤），不另写「尾奏段不算」之类启发式。
 * 失败静默返回空数组。
 */
async function predictThemes({ lines, rhythm, durationMs }) {
  if (!Array.isArray(lines) || !lines.length || !rhythm) return []
  try {
    const [mdPlan, levelMod] = await Promise.all([import('./render/mdPlan.js'), loadLevelShared()])
    const data = mdPlan.buildDropData({ title: 'prepack', lines, rhythm, durationMs, seed: 1 })
    const manifest = await mdPlan.loadStickerManifest()
    // 预测端拿不到建成关卡的真实 T1 / 最后碰撞时刻：用 beats.last（同一张 beat 表）近似 tStick；
    // plan.sections 用 t 字段，归一化成纯函数要的 t0 口径。
    const win = levelMod.stickerSamplingWindow({
      plan: data.plan, beats: data.beats, lastHitT: data.beats.last,
    })
    const secs = data.plan.sections.map((s) => ({ t0: s.t, stickers: s.stickers }))
    return levelMod.candidateThemesInWindow({ ...win, secs, manifest })
  } catch {
    return []
  }
}

/**
 * 节拍解析完成、用户仍在音乐台/上传页时，按预测主题预取整包 json+bin。
 * 失败一律静默：抓不到只是回到原来的时间线，绝不抛错打断交互。
 */
export async function prefetchStickerPacks({ lines, rhythm, durationMs, songId }) {
  if (typeof window === 'undefined') return
  if (warmupBlocked() || onDropRoute() || prepackFlagOff()) return
  const key = recordKey({ songId, lines, durationMs })
  const predicted = await predictThemes({ lines, rhythm, durationMs })
  const base = { key, predicted, fetched: [], bytes: {}, predictedDurationMs: Number(durationMs) || 0, at: Date.now() }
  if (!predicted.length) {
    // 纯音乐 / 无歌词：预测为空，不预取；仍落一条空记录供 Drop 对照（避免读到上一首的残留）
    prepackRecord = base
    window.__prefetchStickers = prepackRecord
    return
  }
  const fresh = predicted.filter((t) => !prepackDone.has(t))
  if (!fresh.length) {
    // 主题都在缓存里：不重复抓，但记录必须覆盖旧身份，否则 Drop 会把上一首的预测/字节归到本关
    prepackRecord = base
    window.__prefetchStickers = prepackRecord
    return
  }
  whenIdle(async () => {
    const bytes = {}
    const fetched = []
    for (const t of fresh) {
      if (onDropRoute()) break // 已进纸墙：引擎自己会抓，停止预取
      try {
        const json = await fetch(`/marble-drop/icons/_pack/${t}.json`, { credentials: 'same-origin', cache: 'default', priority: 'low' })
        const bin = await fetch(`/marble-drop/icons/_pack/${t}.bin`, { credentials: 'same-origin', cache: 'default', priority: 'low' })
        bytes[t] = (Number(json.headers.get('content-length')) || 0) + (Number(bin.headers.get('content-length')) || 0)
        fetched.push(t)
        prepackDone.add(t)
      } catch {
        /* 失败静默 */
      }
    }
    prepackRecord = { ...base, fetched, bytes }
    window.__prefetchStickers = prepackRecord
  })
}

/** 读取预取记录（Drop 页做「预测主题 vs 实际主题」对照用）。 */
export function readPrefetchRecord() {
  return prepackRecord
}
