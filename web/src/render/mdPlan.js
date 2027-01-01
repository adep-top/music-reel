// 小球坠落（marble-drop）关卡数据：把本项目已有的「歌词 + 节拍表」翻译成参考引擎需要的
// { plan, beats, lyrics } 三份数据（等价于对方仓库 scripts/ 里 auto_plan.py + analyze.py + lyrics.py 的产物），
// 这样浏览器里就能直接 buildLevel() 出关卡，不依赖 Python / Node 服务。
//
// 说明：渲染内核来自 GordenSun/marble-drop-mv（MIT），见 web/public/marble-drop/LICENSE-marble-drop-mv.txt。

import { buildRunNodes } from './marbleRun.js'
import { snapUnits } from './audioAlign.js'
import { normalizeCameraMode, cameraPlan as buildCameraDirector } from './directorPlan.js'
import { normalizeScene, applyScene } from './sceneWorlds.js'
import { normalizeChainMode } from './sceneChain.js'
import { ballIdentityPlan } from './ballIdentity.js'
import { normalizeMusicAmbientMode } from './musicAmbient.js'
import { normalizeIntroOutroMode } from './introOutro.js'
import { materialPlan, normalizeMaterial } from './marbleMaterials.js'
import { instrumentPlan } from './instrumentPlan.js'

// 主题 → 道具轮换 / 墙色 / 光线 / 氛围（照搬参考项目 auto_plan.py 的 THEMES 表）
const THEMES = {
  music: { props: ['bar', 'piano', 'note', 'vinyl', 'cassette'], wall: '#ece3d6', light: 1.0, fx: 'note', amt: 0.6 },
  stage: { props: ['drum', 'cymbal', 'mic', 'tamb', 'tile', 'pic:beats'], wall: '#e6e0ee', light: 1.0, fx: 'spark', amt: 0.8 },
  love: { props: ['heart', 'balloon', 'strawberry', 'lollipop'], wall: '#f6e1e4', light: 1.04, fx: 'heart', amt: 0.7 },
  heartbreak: { props: ['cloud', 'umbrella', 'leaf', 'moon'], wall: '#d9dee6', light: 0.9, fx: 'rain', amt: 0.5 },
  rain: { props: ['umbrella', 'cloud', 'lotus'], wall: '#cfd6de', light: 0.85, fx: 'rain', amt: 1.0 },
  sunny: { props: ['sun', 'flower', 'balloon', 'cloud'], wall: '#f4ecd2', light: 1.08, fx: 'spark', amt: 0.7 },
  night: { props: ['moon', 'star', 'planet', 'lantern'], wall: '#d8d9ea', light: 0.9, fx: 'star', amt: 0.8 },
  sea: { props: ['fish', 'duck', 'lotus', 'cloud'], wall: '#d6ebf2', light: 1.03, fx: 'bubble', amt: 0.7 },
  winter: { props: ['snowflake', 'bell', 'cloud'], wall: '#e3ecf3', light: 0.96, fx: 'snow', amt: 0.9 },
  autumn: { props: ['leaf', 'mushroom', 'book'], wall: '#f0e2cc', light: 1.0, fx: 'leaf', amt: 0.8 },
  spring: { props: ['flower', 'leaf', 'bunny', 'mushroom'], wall: '#e4efdc', light: 1.05, fx: 'petal', amt: 0.8 },
  campus: { props: ['book', 'bar', 'note', 'keycap'], wall: '#ece8d8', light: 1.03, fx: 'petal', amt: 0.5 },
  city: { props: ['tile', 'keycap', 'cassette', 'vinyl'], wall: '#e2e2e6', light: 0.97, fx: 'spark', amt: 0.5 },
  travel: { props: ['cloud', 'balloon', 'planet', 'star'], wall: '#e0ecf0', light: 1.04, fx: 'leaf', amt: 0.5 },
  home: { props: ['lantern', 'flower', 'book', 'bear'], wall: '#f1e6d6', light: 1.02, fx: 'petal', amt: 0.5 },
  guofeng: { props: ['lantern', 'lotus', 'moon', 'bell'], wall: '#eee3d2', light: 1.0, fx: 'petal', amt: 0.7 },
  dream: { props: ['planet', 'star', 'moon', 'balloon'], wall: '#e2ddf0', light: 1.0, fx: 'star', amt: 0.8 },
  animals: { props: ['cat', 'bear', 'bunny', 'duck', 'pic:pets'], wall: '#f3ead8', light: 1.04, fx: 'heart', amt: 0.5 },
  toys: { props: ['balloon', 'lollipop', 'duck', 'donut', 'pic:sky'], wall: '#f5ead0', light: 1.05, fx: 'bubble', amt: 0.6 },
  food: { props: ['donut', 'macaron', 'strawberry', 'lollipop', 'pic:sweets'], wall: '#f6ecd6', light: 1.04, fx: 'spark', amt: 0.5 },
}

// 主题 → 关键词（逐字照搬参考项目 assets/icons/index.json 的 keywords：按「词」命中计数，
// 与参考项目 auto_plan.py 的 score() 同一个算法——「从前从前」不该压过「放晴」）
const KEYWORDS = {
  music: ['歌', '唱', '旋律', '音乐', '吉他', '琴', '节奏', '音符', '曲', '哼'],
  stage: ['舞台', '演唱会', '摇滚', '呐喊', '灯光', '掌声', '狂欢', '派对', '跳舞', '舞', '嗨', '燃', '梦想的舞台'],
  love: ['爱', '喜欢', '心动', '拥抱', '吻', '亲爱', '甜', '牵手', '陪', '宝贝', '浪漫', '恋', '幸福', '温柔'],
  heartbreak: ['分手', '离开', '眼泪', '泪', '哭', '心碎', '寂寞', '孤单', '孤独', '再见', '想念', '思念', '忘', '痛', '伤', '遗憾', '错过', '回不去', '后悔'],
  rain: ['雨', '淋', '湿', '伞', '阴天', '乌云', '雷', '闪电', '风', '暴风'],
  sunny: ['晴', '阳光', '太阳', '彩虹', '蓝天', '白云', '天空', '明天', '微笑', '笑', '快乐', '开心', '自由', '飞'],
  night: ['夜', '月', '星', '梦', '晚', '黑', '睡', '失眠', '凌晨', '深夜', '灯火', '流星', '银河'],
  sea: ['海', '浪', '沙滩', '夏', '岛', '船', '帆', '蓝色', '港', '潮', '鱼', '鲸', '西瓜', '热'],
  winter: ['雪', '冬', '冷', '冰', '寒', '圣诞', '围巾', '北方', '白茫茫'],
  autumn: ['秋', '落叶', '枫', '黄叶', '凋', '枯', '收获', '稻', '麦', '凉'],
  spring: ['春', '花', '开', '芽', '蝴蝶', '蜜蜂', '燕', '绿', '草', '樱', '桃花', '生长', '希望'],
  campus: ['校园', '同学', '同桌', '教室', '青春', '毕业', '少年', '年少', '操场', '课', '黑板', '那年', '十七', '十八', '单车'],
  city: ['城市', '街', '霓虹', '地铁', '车', '人海', '人群', '加班', '咖啡', '路口', '红绿灯', '高楼', '漂泊', '忙'],
  travel: ['远方', '旅', '路', '走', '流浪', '出发', '天涯', '山', '世界', '火车', '飞机', '行李', '地图', '漂', '追'],
  home: ['家', '妈妈', '爸爸', '母亲', '父亲', '故乡', '家乡', '老', '回家', '团圆', '小时候', '奶奶', '外婆', '村', '炊烟', '岁月', '时光'],
  guofeng: ['江湖', '红尘', '天涯', '酒', '剑', '君', '相思', '青', '烟雨', '江南', '明月', '千年', '长安', '故人', '琵琶', '笛', '醉', '侠'],
  dream: ['梦想', '宇宙', '星空', '飞翔', '翅膀', '未来', '奇迹', '勇敢', '光', '追梦', '火箭', '月球', '银河', '魔法', '愿望'],
  animals: ['猫', '狗', '兔', '鸟', '熊', '鱼', '小动物', '可爱', '喵', '汪'],
  toys: ['童年', '小时候', '玩', '游戏', '长大', '孩子', '天真', '回忆', '从前', '秋千', '糖'],
  food: ['吃', '喝', '奶茶', '咖啡', '蛋糕', '糖', '甜', '火锅', '面', '早餐', '生活', '日子', '平凡', '味道'],
}

const ICONS_INDEX = '/marble-drop/icons/index.json'
const PROPS_INDEX = '/marble-drop/props/index.json'
let iconsIndexP = null
let propsIndexP = null

// ---- 画风模板（v3.110 / P2-74）------------------------------------------------
// 纸墙原本只按歌词关键词自动换主题（贴纸 + 道具 + 墙色 + 光效）。这里把「一整套画风」抽成
// 用户可选的模板：锁定一个主题的贴纸/道具，再配一套道具色板、球色与氛围粒子，全曲统一不吃歌词漂移。
// 模板只改外观（sections 的 theme/palette/wall/light/fx），不改拍点、不改碰撞数量：
// 选点与几何仍由 selectHits / buildLevel 决定，v3.109 的「每个碰撞对应一个真实拍点」在任意模板下都成立。
// 手工在分段里改过的墙色 / 道具仍按时间锚点覆盖模板（见 applySectionEdits）。
export const DROP_STYLES = [
  { key: 'auto', name: '自动', desc: '按歌词关键词自动选主题：唱到海就换海浪贴纸，唱到雪就落雪，全曲不重样。' },
  {
    key: 'cosmic', name: '星轨漫游', theme: 'dream', fx: 'star', fxAmt: 0.9, light: 1.02,
    palette: ['#cfc9ff', '#a9c8ff', '#ffd0f4', '#fff0c2'], accent: '#8b7bff', ball: '#7e6bff',
    desc: '整面墙落满星点与行星，弹珠像在银河里穿行；紫蓝道具配一轮月亮，适合dream-pop / 电子 / 夜空题材。',
  },
  {
    key: 'moon', name: '月面静海', theme: 'night', fx: 'star', fxAmt: 0.7, light: 0.92,
    palette: ['#b9c6ff', '#dfe3ff', '#c9b8ff', '#9fe8f7'], accent: '#5d6fe0', ball: '#4a63d8',
    desc: '低亮度月光墙 + 稀疏星屑，安静克制；适合慢歌、清唱、睡前歌单，画面不抢歌词。',
  },
  {
    key: 'sweets', name: '甜点小屋', theme: 'food', fx: 'spark', fxAmt: 0.5, light: 1.05,
    palette: ['#ffd7e6', '#ffe9c9', '#fff3b0', '#e6d4ff'], accent: '#ff9ec4', ball: '#ff8fb1',
    desc: '奶油色墙配甜甜圈、马卡龙、草莓道具，暖光闪烁；适合甜歌、情歌、日常 vlog 配乐。',
  },
  {
    key: 'candy', name: '糖果玩具', theme: 'toys', fx: 'bubble', fxAmt: 0.6, light: 1.04,
    palette: ['#ffd0e0', '#c9f2e2', '#ffe9b0', '#d6d0ff'], accent: '#ffa8cf', ball: '#ff9ec7',
    desc: '泡泡与糖果色玩具满墙飘，弹性感最强；适合童趣、元气、生日与可爱风内容。',
  },
  {
    key: 'spring', name: '春日花信', theme: 'spring', fx: 'petal', fxAmt: 0.85, light: 1.06,
    palette: ['#d8f5c8', '#ffe3ef', '#fff0c2', '#c9ecff'], accent: '#7ed6a5', ball: '#6fce9b',
    desc: '花瓣持续飘落，嫩绿墙配花朵与小兔道具；适合民谣、治愈、春天与告白。',
  },
  {
    key: 'autumn', name: '秋日信笺', theme: 'autumn', fx: 'leaf', fxAmt: 0.85, light: 1.0,
    palette: ['#ffd9b0', '#ffe9c2', '#e8c7a0', '#ffcfc2'], accent: '#d98a4b', ball: '#e08a4a',
    desc: '暖棕纸墙、落叶与书页道具，像一封旧信；适合怀旧、民谣、故事感歌词。',
  },
  {
    key: 'winter', name: '冬雪铃音', theme: 'winter', fx: 'snow', fxAmt: 0.95, light: 0.98,
    palette: ['#dcecff', '#e8f7ff', '#dfe3ff', '#fff3f7'], accent: '#7fb6e8', ball: '#7fb6e8',
    desc: '细雪一直落，冷白墙配铃铛与雪片；适合冬日、圣诞、安静的情歌。',
  },
  {
    key: 'ocean', name: '深海漫游', theme: 'sea', fx: 'bubble', fxAmt: 0.75, light: 1.03,
    palette: ['#c2ecf7', '#b9e0ff', '#d6f7ef', '#fff0c9'], accent: '#3fb7d8', ball: '#3fb7d8',
    desc: '气泡上浮、蓝绿墙配鱼群与荷叶道具；适合夏日、海边、轻快流行。',
    material: 'liquid',
  },
]

const DROP_STYLE_MAP = Object.fromEntries(DROP_STYLES.map((s) => [s.key, s]))

/** 归一化画风模板键：未知 / 旧作品缺字段一律回落到 auto（保持原有歌词驱动主题）。 */
export function normalizeDropStyle(key) {
  return key && key !== 'auto' && DROP_STYLE_MAP[key] ? key : 'auto'
}

/** 取模板定义（含 auto），UI 展示名称 / 描述 / 色板用。 */
export function dropStyle(key) {
  return DROP_STYLE_MAP[normalizeDropStyle(key)] || DROP_STYLE_MAP.auto
}

/** 内置贴纸图库（参考项目 assets/icons，20 主题 × 16 张）：只取用到的主题，返回 scene 需要的 manifest。 */
export async function loadStickerManifest(themes = Object.keys(THEMES)) {
  try {
    if (!iconsIndexP) iconsIndexP = fetch(ICONS_INDEX).then((r) => (r.ok ? r.json() : { themes: {} })).catch(() => ({ themes: {} }))
    const { themes: all = {} } = await iconsIndexP
    const out = {}
    for (const name of themes) {
      const t = all[name]
      if (!t?.icons?.length) continue
      out[name] = t.icons.map((i) => ({ file: `icons/${i.file}`, w: i.w, h: i.h }))
    }
    return out
  } catch { return {} }
}

// 前奏 / 间奏 / 尾奏的道具（参考项目 INSTRUMENTAL，轮着用）
/**
 * 图片立牌图库（参考项目 assets/props，4 组 64 张）：`pic:pets` 这类道具用它。
 * 返回 { 'pic:pets/cat': { file, fx } } 全量映射，关卡里只保留真正用到的那些。
 */
export async function loadPicManifest() {
  try {
    if (!propsIndexP) propsIndexP = fetch(PROPS_INDEX).then((r) => (r.ok ? r.json() : { themes: {} })).catch(() => ({ themes: {} }))
    const { themes = {} } = await propsIndexP
    const out = {}
    for (const [name, t] of Object.entries(themes)) {
      for (const i of t.icons || []) out[`pic:${name}/${i.name}`] = { file: `props/${i.file}`, fx: t.fx || 'spark', w: i.w, h: i.h }
    }
    return out
  } catch { return {} }
}

/** 把 `pic:pets` 展开成整组立牌（每次碰撞轮换一张），与参考项目 expandPics 同一规则。 */
function expandPicProps(sections, allPics) {
  const used = {}
  for (const sec of sections) {
    const list = [].concat(sec.prop || 'bar').flatMap((p) => {
      const name = String(p)
      if (!name.startsWith('pic:')) return [p]
      const ref = name.slice(4)
      const hit = Object.keys(allPics).filter((n) => n.startsWith(`pic:${ref}/`) || n === name)
      if (!hit.length) return []
      for (const n of hit) used[n] = allPics[n]
      return hit
    })
    sec.prop = list.length > 1 ? list : (list[0] || 'note')
  }
  return used
}

const INSTRUMENTAL = ['bar', 'piano', 'drum', 'tamb', 'bell', 'tile']
// 纯音乐时主题轮着来（参考项目 CYCLE）
const CYCLE = ['music', 'stage', 'dream', 'sunny', 'night', 'toys', 'animals', 'food']
const BALLS = ['#2f7df6', '#ff5d5d', '#22b8a6', '#8b5cf6', '#f59f00']
// 歌词里明说天气：氛围跟着走（盖在主题自带的氛围上），与参考项目 WEATHER 表一致
const WEATHER = [
  [/暴雨|暴风雨|雷|闪电/, 'storm', 1.0],
  [/风.{0,6}雨|雨.{0,6}风/, 'rain+wind', 1.0],
  [/雨|淋/, 'rain', 1.0],
  [/雪/, 'snow', 1.0],
  [/落叶|枫/, ['leaf', 'wind'], 0.9],
  [/风/, 'wind', 0.8],
  [/花瓣|花落|樱/, 'petal', 0.9],
  [/流星|星空|繁星|星星/, 'star', 0.9],
  [/泡泡|泡沫/, 'bubble', 0.9],
]
// 带「风/雨/雪/花」但说的不是天气的词，配主题和氛围之前先摘掉（「风化千年的誓言」不是刮风）
const NOT_WEATHER = /风化|风景|风格|风采|风流|风情|风光|风尘|风华|风雅|风筝|风度|风骚|作风|雪白|雪亮|花费|花样|花心|烟花/g

/** 标题清洗：墙上标题按字数自适应字号，过长会溢出屏幕，压到 10 字内并去掉括注/副标题。 */
export function cleanTitle(raw = '') {
  let t = String(raw || '').replace(/^示例作品\s*·\s*/, '').replace(/[（(][^）)]*[）)]/g, '').replace(/\s+/g, ' ').trim()
  t = t.split(/\s*[·•|｜—–-]\s*/)[0].trim() || t
  const chars = Array.from(t)
  return chars.length > 10 ? chars.slice(0, 10).join('') : t
}

/** 主题打分：每个主题有几个关键词出现在这段歌词里（同一个词出现几遍只算一次）。 */
function scoreThemes(text, allow = Object.keys(THEMES)) {
  const out = {}
  for (const t of allow) {
    const n = (KEYWORDS[t] || []).filter((k) => text.includes(k)).length
    if (n > 0) out[t] = n
  }
  return out
}

/** 关键词在这一段里最早出现的位置（平票时「谁先唱到」胜出）。 */
function firstAt(text, t) {
  let best = Infinity
  for (const k of KEYWORDS[t] || []) {
    const i = text.indexOf(k)
    if (i >= 0 && i < best) best = i
  }
  return best
}

/** 歌词按主题打分：命中关键词最多的主题胜出；平票取更早出现的；一个都没命中时用兜底主题。 */
export function pickTheme(text, order) {
  const sc = scoreThemes(String(text || '').replace(NOT_WEATHER, ' '))
  const keys = Object.keys(sc)
  if (!keys.length) return order
  return keys.sort((x, y) => sc[y] - sc[x] || firstAt(text, x) - firstAt(text, y))[0]
}

function median(nums) {
  if (!nums.length) return 0
  const a = [...nums].sort((x, y) => x - y)
  return a[a.length >> 1]
}

/** 把本项目的节拍表（ms）转成参考引擎的 beats 结构（秒 + 真实起音 grid）。
 *
 * v3.111 / v3.112 三条硬规则（真机反馈「音乐响一下、球撞两下」「球撞的点没声音」「有些音响起时球在空中」）：
 *  1. **零插值**：以前检测漏拍（安静段/长音）会按中位拍均匀补齐，补出来的点是拍号推的、音频里没有的起音，
 *     球一定撞在没声音的地方（钢琴/器乐尤其明显，90s 曲子里 18.7% 的碰撞是这种假点）。
 *     现在空档就留空档——宁可球飞过去不碰，也不碰在没声音的位置。
 *  2. **一个音节一次碰撞**：v3.111 曾把间隔 <0.2s 的密集音节抽稀成「只撞最强的那一下」，但真机听起来
 *     就是「有的音响起时球在空中」（钢琴十六分跑动整段被合并）。v3.112 起阈值降到 0.12s = `analyzeRhythm`
 *     自身的起音最小间隔（120ms / 补漏 130ms），等于**不再抽稀：每个真实起音都有一个碰撞点**。
 *     离线实测同一首 89.9s 钢琴曲（236 起音）：覆盖率 70.8% → 100%，violations 0。
 *  3. **轨道只在真空档里放**（见 buildDropData 的 rail 判定）：轨道段开头需要 railBeats 拍给球滑下来，
 *     密集段里这 4 拍会把真实起音吞掉（实测 13 个）。现在只有该段前后确有 ≥4 拍空档才放轨道，
 *     吞不到音；密集曲就没有轨道（宁可少一层视觉，也不让球在有音时滑行）。
 */
export const DROP_BEAT_MIN_GAP = 0.12

export function toDropBeats(rhythm, durationMs) {
  const dur = Math.max(1, (Number(durationMs) || 30000) / 1000)
  const minMs = Math.round(DROP_BEAT_MIN_GAP * 1000)
  let pts = (rhythm?.beats || [])
    .map((b, i) => ({ ms: Math.round(Number(b)), v: Number(rhythm.strength?.[i]) || 0.5 }))
    .filter(p => Number.isFinite(p.ms) && p.ms >= 0 && p.ms <= dur * 1000)
    .sort((a, b) => a.ms - b.ms)
  const uniformFallback = pts.length < 4
  if (uniformFallback) {
    pts = []
    for (let ms = 600; ms < dur * 1000 - 400; ms += 600) pts.push({ ms, v: 0.5 })
  }

  // 仅处理短于检测下限的冲突。全程按整数毫秒比较，恰好 120ms 的相邻起音全部保留。
  const kept = []
  for (let i = 0; i < pts.length;) {
    let best = i
    for (let j = i + 1; j < pts.length && pts[j].ms - pts[i].ms < minMs; j++) {
      if (pts[j].v > pts[best].v) best = j
    }
    kept.push(pts[best])
    i = best + 1
    while (i < pts.length && pts[i].ms - pts[best].ms < minMs) i++
  }
  const beats = kept.map(p => p.ms / 1000)
  const diffs = kept.slice(1).map((p, i) => p.ms - kept[i].ms).filter(d => d >= minMs && d < 2500)
  const bpm = 60000 / (median(diffs) || 600)

  // 网格和拍点表一一对应，不再用秒差二次筛选。
  const grid = beats.map((t, i) => ({
    t, tp: t, level: 0,
    s: Math.min(1, 0.45 + 0.5 * kept[i].v + (i % 4 === 0 ? 0.1 : 0)),
    lo: i % 4 === 0 ? 0.85 : 0.6, hi: 0.3, db: -12,
    beat: i, bar: i >> 2, pos: 0,
  }))
  return {
    audio: '', duration: dur, bpm, bpm_est: bpm,
    first: beats[0] ?? 0, last: beats[beats.length - 1] ?? dur,
    beats, grid, uniformFallback, onsets: [], energy: { step: 0.01, v: [] },
  }
}

/** 逐字时间：复用霜玻风铃的 buildRunNodes（每个字落在拍上），再按句切分。 */
export function toDropLyrics(lines, durationMs, rhythm) {
  const src = (lines || [])
    .map((l) => ({ startMs: Number(l.startMs) || 0, text: String(l.text || '') }))
    .filter((l) => l.text.trim())
    .sort((a, b) => a.startMs - b.startMs)
  if (!src.length) return null
  let nodes = []
  try {
    nodes = buildRunNodes(src, durationMs, rhythm, {}) || []
  } catch { nodes = [] }
  // 按每句的可见字数顺序切分节点；节点缺失时退化为「句内均匀分布」
  const out = []
  let cursor = 0
  for (let i = 0; i < src.length; i++) {
    const line = src[i]
    const chars = Array.from(line.text.replace(/\s/g, ''))
    const nextStart = i + 1 < src.length ? src[i + 1].startMs : (Number(durationMs) || 30000)
    const span = Math.max(600, nextStart - line.startMs)
    const lo = line.startMs / 1000
    const hi = Math.max(lo + 0.4, nextStart / 1000 - 0.2)
    const units = chars.map((c, k) => {
      const node = nodes[cursor + k]
      const raw = node && String(node.text || '') === c ? node.tMs / 1000 : lo + (span / 1000) * (k / Math.max(1, chars.length))
      // 落在本句窗口内：节拍表稀疏时 buildRunNodes 可能把字铺到很远，夹回本句
      const t = Math.min(hi, Math.max(lo, raw))
      return { c, t: +t.toFixed(3), t1: +(Math.min(hi, t + 0.3)).toFixed(3), s: +Math.max(lo, t - 0.06).toFixed(3), snap: true }
    })
    cursor += chars.length
    out.push({ t0: +(line.startMs / 1000).toFixed(3), t1: +(units[units.length - 1].t + 0.5).toFixed(3), text: line.text, units })
  }
  return { song: '', artist: '', source: 'music-reel', mode: 'wall', lines: out, onsets: [], windows: [] }
}

/**
 * 时段划分：照参考项目 auto_plan.py 的分段规则——
 * 相邻歌词隔 >2.5s、或一段跨度 >14s、或攒够 4 句就切开；第一句前空 ≥4s 补「前奏」，
 * 段间空 ≥6s 且能挤出 3.5s 以上补「间奏」，最后一句后空 ≥6s 补「尾奏」；不到 3s 的段并进前一段。
 */
function splitSections(lines, beats, durationS) {
  const segs = []
  if (lines && lines.length) {
    const groups = []
    let cur = []
    for (const ln of lines) {
      const prev = cur[cur.length - 1]
      if (cur.length && ((ln.t0 - prev.t1) > 2.5 || (ln.t1 - cur[0].t0) > 14 || cur.length >= 4)) {
        groups.push(cur); cur = []
      }
      cur.push(ln)
    }
    if (cur.length) groups.push(cur)
    const beatBefore = (t) => {
      let best = 0
      for (const x of beats.beats) { if (x <= t - 0.1) best = x; else break }
      return best
    }
    const first = beats.first ?? 0
    if (groups[0][0].t0 - first > 4) segs.push({ t: 0, text: '', vocal: false, name: '前奏' })
    groups.forEach((g, n) => {
      const t = segs.length ? +(beatBefore(g[0].t0) - 0.03).toFixed(2) : 0
      const gap = n ? g[0].t0 - groups[n - 1][groups[n - 1].length - 1].t1 : 0
      if (n && gap >= 6) {   // 间奏单独成段：从上一段唱完后的那一拍起
        const int = +(Math.min(...beats.beats.filter((x) => x >= groups[n - 1][groups[n - 1].length - 1].t1 + 0.3).concat([t])) - 0.03).toFixed(2)
        if (t - int >= 3.5) segs.push({ t: int, text: '', vocal: false, name: '间奏' })
      }
      segs.push({ t: Math.max(0, t), text: g.map((l) => l.text).join(' '), vocal: true, afterGap: n === 0 || gap >= 4 })
    })
    const end = groups[groups.length - 1][groups[groups.length - 1].length - 1].t1
    const last = beats.last ?? durationS
    if (last - end > 6) {
      const tail = Math.min(...beats.beats.filter((x) => x >= end + 0.3).concat([end + 0.3]))
      segs.push({ t: Math.max(0, +(tail - 0.03).toFixed(2)), text: '', vocal: false, name: '尾奏' })
    }
  } else {
    // 纯音乐：每 4 拍一段
    const period = 60 / (beats.bpm || 100)
    let n = 0
    for (let t = 0; t < durationS - 0.5; t += period * 4, n++) {
      segs.push({ t: +t.toFixed(2), text: '', vocal: false, name: `第 ${n + 1} 段`, cycle: n })
    }
  }
  // 太短的段并到前一段（道具换得太勤看不清）
  const out = []
  for (const sg of segs) {
    const prev = out[out.length - 1]
    if (prev && sg.t - prev.t < 3.0) {
      prev.text = `${prev.text || ''} ${sg.text || ''}`.trim()
      prev.vocal = prev.vocal || sg.vocal
      continue
    }
    out.push({ ...sg })
  }
  if (out.length) out[0].t = 0
  return out
}

/** 节拍表整体平移（全局相位偏移）：拍点、快拍标记一起挪，早于 0 的丢掉。 */
export function shiftRhythm(rhythm, offsetMs) {
  const d = Number(offsetMs) || 0
  if (!d || !rhythm?.beats) return rhythm
  const beats = []
  const fast = []
  const strength = []
  ;(rhythm.beats || []).forEach((b, i) => {
    const t = Math.round((Number(b) || 0) + d)
    if (t < 0) return
    beats.push(t)
    fast.push(!!(rhythm.fast || [])[i])
    strength.push(Number((rhythm.strength || [])[i]) || 0.5)
  })
  return { ...rhythm, beats, fast, strength }
}

/**
 * 生成参考引擎的关卡输入。
 * @param {object} o
 * @param {string} o.title
 * @param {string} o.artist
 * @param {number} o.durationMs
 * @param {Array<{startMs:number,text:string}>} o.lines
 * @param {{beats:number[],fast:boolean[]}} o.rhythm
 * @param {number} [o.seed]  换一套道具轮换顺序与球色（1–5）
 * @param {number} [o.offsetMs]  全局相位偏移（-300…+300）：歌词与节拍一起挪，用于校准音画对位
 * @param {Array<number>} [o.lineShifts]  逐句微调（毫秒），键 = 歌词行下标
 * @param {{onsets:Array<{t:number,v:number}>, maxShiftMs?:number, snap?:boolean}} [o.align]
 *        人声起音表：给了就把每个字在 ±maxShiftMs 内吸到元音起音上
 * @param {Array<object>} [o.sectionEdits]  逐段手动覆盖（墙色/道具/节奏），改过的段标 auto:false
 */
/**
 * 建台版数预算（v3.39 / P2-49 去墙钟）：`level.js` 的 tries 循环是「一版算一次布局，挑 violations 最小的」。
 * 拆曲实测单版成本随碰撞数线性涨——33s / 52 拍单版 0.14s（24 版 <1s，无所谓）；
 * 180s / 312 拍单版 ≈1.2s，而且 violations 停在同一个数上不再降，24 版白跑 29s；
 * 更要命的是「先算后建」要跑 5 个候选 seed + 1 次真建 = 6 遍 → 线上 128s 卡在「正在搭建 3D 舞台」。
 *
 * P2-49 起预算是纯确定性版数上限（tries），不再带任何墙钟 deadlineMs：停止判据只由 tries + 连续 staleStop
 * 无改善 + violations===0 提前收决定，同一输入恒产同一版。按拍数给版数：≤120 拍 24 版（与历史一致）；
 * 120–240 拍 8 版；>240 拍 6 版。换 seed、改歌词这类「选 seed」场景只要镜头排序（camShift），用更粗的
 * 预算（{ pick: true }）：>120 拍也只跑 2 版，确定性收口、不再靠 1200ms 超时收手。
 */
export function dropTries(beatCount = 0, { pick = false } = {}) {
  const n = Number(beatCount) || 0
  if (pick) return n <= 120 ? {} : { tries: 2 }
  if (n <= 120) return { tries: 24 }
  if (n <= 240) return { tries: 8 }
  return { tries: 6 }
}

/** 候选 seed 版数：长曲一版就上秒，候选从 5 收到 3 / 2，别为了 0.01 的构图差再等一倍时间 */
export function dropVariants(beatCount = 0, requested = 5) {
  const n = Number(beatCount) || 0
  const cap = n > 240 ? 2 : n > 160 ? 3 : 5
  return Math.max(1, Math.min(requested, cap))
}

/** 分球方式：count（按密度轮流）/ bands（按声部）/ auto（有 band 数据用 bands，否则按密度） */
export function normalizeSplit(key) {
  const k = String(key || '').trim()
  return k === 'count' || k === 'bands' ? k : 'auto'
}

/**
 * 自动球数（拍点密度推荐值，v1 已论证的口径）：N = clamp(max(⌈0.26/p05(IOI)⌉, ⌈peak1s/3.8⌉), 1, 4)。
 * 只决定「同时有几颗球在飞」，道具总数恒等于起音数——所以它不会让任何音丢掉。
 */
export function autoBallCount(beatSecs = []) {
  const t = (beatSecs || []).map(Number).filter((v) => Number.isFinite(v)).sort((a, b) => a - b)
  if (t.length < 3) return 1
  const ioi = []
  for (let i = 1; i < t.length; i++) ioi.push(t[i] - t[i - 1])
  ioi.sort((a, b) => a - b)
  const p05 = ioi[Math.max(0, Math.min(ioi.length - 1, Math.floor(ioi.length * 0.05)))] || 0.5
  let peak = 1
  for (let i = 0, j = 0; i < t.length; i++) { while (t[i] - t[j] > 1) j++; peak = Math.max(peak, i - j + 1) }
  const need = Math.max(Math.ceil(0.26 / Math.max(p05, 0.02)), Math.ceil(peak / 3.8))
  return Math.max(1, Math.min(4, need))
}

/**
 * 由 analyzeBands 紧凑结果（assign + 每带统计）与最终拍点表生成每球起音表。
 * 用最终拍点下标取 assign → 每个起音恰好进一颗球（一音一球、归属唯一、覆盖 100%）。
 * 声部禁用时把该声部的音并入最近的可用声部，不丢撞。
 */
export function ballPlanFromBandInfo(beatsSecs = [], bandInfo = null, disabledBands = []) {
  if (!bandInfo || bandInfo.degraded || !Array.isArray(bandInfo.assign) || !Array.isArray(beatsSecs) || !beatsSecs.length) return null
  if (bandInfo.assign.length !== beatsSecs.length) return null
  const disabled = new Set((Array.isArray(disabledBands) ? disabledBands : []).map(Number))
  const meta = Array.isArray(bandInfo.bands) ? bandInfo.bands : []
  let usable = (Array.isArray(bandInfo.active) ? bandInfo.active : [0]).filter((b) => !disabled.has(b))
  if (!usable.length) usable = Array.isArray(bandInfo.active) && bandInfo.active.length ? bandInfo.active.slice() : [0]
  const nearest = (b) => usable.reduce((best, x) => (Math.abs(x - b) < Math.abs(best - b) ? x : best), usable[0])
  const groups = new Map()
  for (let i = 0; i < beatsSecs.length; i++) {
    const raw = Number.isInteger(bandInfo.assign[i]) ? bandInfo.assign[i] : usable[0]
    const b = disabled.has(raw) ? nearest(raw) : (usable.includes(raw) ? raw : nearest(raw))
    if (!groups.has(b)) groups.set(b, [])
    const t = Number(beatsSecs[i])
    if (Number.isFinite(t)) groups.get(b).push(Math.round(t * 1000) / 1000)
  }
  const out = []
  for (const [b, onsets] of Array.from(groups.entries()).sort((x, y) => x[0] - y[0])) {
    const m = meta[b] || {}
    if (!onsets.length) continue
    out.push({
      band: b,
      name: m.name || `${b + 1}号球`,
      color: m.color || null,
      radius: Number.isFinite(Number(m.radius)) ? Math.max(0.6, Math.min(1.4, Number(m.radius))) : 1,
      melody: b === bandInfo.melodyBand,
      onsets,
    })
  }
  return out.length ? out : null
}

/** 界面、缓存和建台共用同一个最终分球方案，球数以合并后非空组为准。 */
export function resolveDropSplit(beats, { split, balls, ballPlan, bandInfo, disabledBands }) {
  const splitWanted = normalizeSplit(split)
  const planBallsRaw = Array.isArray(ballPlan) && ballPlan.length
    ? ballPlan.filter((b) => b && Array.isArray(b.onsets) && b.onsets.length)
    : ballPlanFromBandInfo(beats.beats, beats.uniformFallback ? null : bandInfo, disabledBands)
  const splitKey = splitWanted !== 'count' && planBallsRaw?.length ? 'bands' : 'count'
  const autoN = autoBallCount(beats.beats || [])
  const ballN = Math.max(1, Math.min(6, Math.round(Number.isFinite(Number(balls)) && Number(balls) > 0 ? Number(balls) : autoN)))
  const planBalls = splitKey === 'bands'
    ? (planBallsRaw || []).slice(0, 6).map((b, k) => ({
      band: Number.isFinite(Number(b.band)) ? Number(b.band) : k,
      name: b.name || `${k + 1}号球`,
      color: b.color || null,
      radius: Number.isFinite(Number(b.radius)) ? Math.max(0.6, Math.min(1.4, Number(b.radius))) : 1,
      melody: !!b.melody,
      onsets: b.onsets.map((v) => Math.round((typeof v === 'number' ? v : Number(v && v.t)) * 1000) / 1000).filter(Number.isFinite),
    }))
    : null
  return {
    split: splitKey, balls: ballN, ballsAuto: autoN,
    count: planBalls?.length ?? Math.min(ballN, beats.beats.length),
    ballPlan: planBalls,
  }
}

export function buildDropData({
  title = '', artist = '', durationMs = 30000, lines = [], rhythm = null, seed = 1, pics = null,
  offsetMs = 0, lineShifts = null, align = null, sectionEdits = null, style = 'auto',
  ensemble = null, split = 'auto', balls = null, ballPlan = null, bandInfo = null, disabledBands = [],
  camera = 'auto',
  material = 'auto',
  instrument = null,
  scene = 'none',
  chain = 'auto',
  ballIdentity = null,
  musicAmbient = 'auto',
  introOutro = 'off',
  classicFlavor = false,
}) {
  // 画风模板：锁定主题 + 色板 + 氛围；auto 时保持原来的歌词驱动逻辑（旧作品行为不变）
  const styleKey = normalizeDropStyle(style)
  const styleDef = styleKey === 'auto' ? null : DROP_STYLE_MAP[styleKey]
  const materialModeValue = normalizeMaterial(material)
  const offset = Math.max(-1000, Math.min(1000, Number(offsetMs) || 0))
  const shiftedRhythm = shiftRhythm(rhythm, offset)
  const shiftedLines = (lines || []).map((l, i) => ({
    ...l,
    startMs: Math.max(0, Math.round((Number(l.startMs) || 0) + offset + (Number(lineShifts?.[i]) || 0))),
  }))
  const beats = toDropBeats(shiftedRhythm, durationMs)
  let lyrics = toDropLyrics(shiftedLines, durationMs, shiftedRhythm)
  let alignStats = null
  if (lyrics?.lines?.length && align?.onsets?.length && align.snap !== false) {
    const snapped = snapUnits(lyrics.lines, align.onsets, { maxShiftMs: align.maxShiftMs ?? 80 })
    lyrics = { ...lyrics, lines: snapped.lines }
    alignStats = snapped.stats
  }
  const durS = beats.duration
  const sd = Math.max(1, Math.floor(Number(seed) || 1))
  const segs = splitSections(lyrics?.lines || [], beats, durS)
  // 轨道前的空档判定（与引擎 railBeats 4 拍同口径）：起音秒表前后 4 拍都没音，轨道才滑得下来不吞音
  const railBeat = 60 / (beats.bpm || 60)
  const railSpan = 4 * railBeat
  const beatSecs = beats.beats || []
  const quietForRail = (t) => !beatSecs.some((b) => b > t - railSpan - 0.2 && b < t + railSpan)

  // 全曲主题排序：歌词里整体最常出现的几个主题；一段没有关键词时在这几个里轮
  const whole = scoreThemes(segs.map((x) => x.text).join(' ').replace(NOT_WEATHER, ' '))
  const ranked = Object.keys(whole).sort((x, y) => whole[y] - whole[x])
  const fallback = ranked.length ? ranked : CYCLE
  let nFallback = 0
  const memo = new Map()

  const used = {}          // 主题 → 道具轮换游标（带 seed 偏移）
  let lastProp = null
  let nInst = sd
  const sections = []

  segs.forEach((sg, n) => {
    const text = (sg.text || '').replace(NOT_WEATHER, '')
    let theme
    if (!sg.vocal) {
      theme = sg.cycle !== undefined ? CYCLE[sg.cycle % CYCLE.length] : 'music'
    } else {
      const key = text.replace(/\W/g, '').slice(0, 14)
      if (!memo.has(key)) {
        const sc = scoreThemes(text)
        const keys = Object.keys(sc)
        if (keys.length) memo.set(key, keys.sort((x, y) => sc[y] - sc[x] || firstAt(text, x) - firstAt(text, y))[0])
        else { memo.set(key, fallback[nFallback % Math.min(3, fallback.length)]); nFallback++ }
      }
      theme = memo.get(key)
    }
    // 模板锁定主题：整曲用同一套贴纸/道具，不让天气或歌词把画风带跑
    if (styleDef) theme = styleDef.theme
    const th = THEMES[theme] || THEMES.music

    // 道具：主歌/副歌按主题内的顺序轮换（同一句重复唱沿用同一个道具），间奏尾奏用乐器道具
    let prop
    if (!sg.vocal && sg.cycle === undefined) {
      prop = INSTRUMENTAL[nInst % INSTRUMENTAL.length]
      nInst++
    } else {
      let k = used[theme] ?? sd
      prop = th.props[k % th.props.length]
      if (prop === lastProp && th.props.length > 1) { k++; prop = th.props[k % th.props.length] }
      used[theme] = k + 1
    }
    lastProp = prop

    // 歌词里明说天气的，氛围盖一层；下雨/暴风雨统一换成灰蓝墙 + 阴雨光线（参考项目同一规则）
    // 选了画风模板时以模板的氛围为准：用户明确要「雪」「星」，不该被一句「下雨」改掉。
    let fx = th.fx
    let amt = th.amt
    if (!styleDef) for (const [re, f, a2] of WEATHER) if (text && re.test(text)) { fx = f; amt = a2; break }
    let wall = th.wall
    let light = th.light
    if (!styleDef && typeof fx === 'string' && (fx.includes('rain') || fx === 'storm')) { wall = '#cfd6de'; light = 0.85 }
    if (styleDef) {
      fx = styleDef.fx ?? th.fx
      amt = styleDef.fxAmt ?? th.amt
      wall = styleDef.wall ?? th.wall
      light = styleDef.light ?? th.light
    }

    const name = sg.name || text.replace(/\s+/g, ' ').slice(0, 16)
    const sec = {
      t: sg.t, name: `${name}（${styleDef ? styleDef.name : theme}）`, prop, wall, light, fx, fxAmt: amt, stickers: [theme],
    }
    if (styleDef) {
      sec.palette = styleDef.palette
      sec.accent = styleDef.accent || styleDef.palette[3]
    }
    // 轨道只放在大段落开头：前面隔了一段没人声的（主歌/副歌进来），或者间奏/尾奏；两条轨道至少隔 20 秒。
    // v3.112：再加一条「真空档」闸——旧引擎曾清空段首 railBeats 拍给球滑下来，
    // 若那几拍本来有真实起音，就会变成「音在响、球在轨道上滑」（实测钢琴曲 4 处、吞掉 13 个音）。
    // 这里用同一口径判断：该段起点前后 4 拍内但凡有起音，就不给这一段轨道。
    const prevRail = sections.reduce((m, x) => (x.rail ? Math.max(m, x.t) : m), -99)
    if (n > 0 && sg.t - prevRail >= 20 && (sg.afterGap || !sg.vocal) && quietForRail(sg.t)) sec.rail = true
    sections.push(sec)
  })

  if (!sections.length) {
    const th = styleDef ? THEMES[styleDef.theme] || THEMES.music : THEMES.music
    const sec = {
      t: 0, name: `第 1 段（${styleDef ? styleDef.name : 'music'}）`, prop: th.props[0], wall: styleDef?.wall ?? th.wall,
      light: styleDef?.light ?? th.light, fx: styleDef?.fx ?? 'note', fxAmt: styleDef?.fxAmt ?? 0.6, stickers: [styleDef?.theme || 'music'],
    }
    if (styleDef) { sec.palette = styleDef.palette; sec.accent = styleDef.accent || styleDef.palette[3] }
    sections.push(sec)
  }

  applySectionEdits(sections, sectionEdits)
  // E-04 场景世界：只覆盖视觉层（主题 / 色板 / 墙色 / 光线 / 道具 / 氛围），不改拍点、弹道或碰撞。
  applyScene(sections, scene)
  // 手动开轨同样只能使用全曲真空档，不能让引擎为滑行删掉其他球的音。
  for (const sec of sections) if (sec.rail && !quietForRail(sec.t)) sec.rail = false

  const splitPlan = resolveDropSplit(beats, { split, balls, ballPlan, bandInfo, disabledBands })
  const cameraModeValue = normalizeCameraMode(camera)
  // 原版风味：只供 decorate() 调整非碰撞墙面装饰/贴纸/歌词排版；碰撞目标道具选择必须独立，禁改为经典模式道具。
  const wallFlavor = classicFlavor === true ? 'classic' : 'multi'
  const plan = {
    title: cleanTitle(title), artist, audio: '', seed: sd, lead: 2.2, auto: true, lyricMode: 'wall',
    // 分球（v3.x 多球）：split=auto 时有声部数据就用声部分球，否则退到按密度轮流；球数按密度推荐值封顶
    split: splitPlan.split,
    balls: splitPlan.balls,
    ...(splitPlan.ballPlan ? { ballPlan: splitPlan.ballPlan } : {}),
    stickerEvery: 1.5,
    style: styleKey,
    scene: normalizeScene(scene),
    chain: normalizeChainMode(chain),
    ballIdentity: ballIdentity ? ballIdentityPlan(ballIdentity) : { version: 1, trail: 'auto', label: 'none', colors: {} },
    musicAmbient: normalizeMusicAmbientMode(musicAmbient),
    introOutro: normalizeIntroOutroMode(introOutro),
    wallFlavor,
    ball: { color: styleDef?.ball || BALLS[sd % BALLS.length], material: materialPlan(materialModeValue, styleDef?.material || 'auto') },
    sections,
    // 版数预算随曲长缩放：短曲 24 版（挑得细，实测 0.14s×24 也不到 1s）；长曲（≥160 拍）单版就 1s 以上，
    // 而 violations 常常停在同一数上不再下降 → 只给 8 版 + 6s 硬预算，避免「正在搭建 3D 舞台」卡到分钟级。
    ...dropTries(beats.beats?.length ?? beats.length ?? 0),
    // 引擎侧 selectHits 的同一个间隔下限（旧默认 0.19 会再吞一遍密集音节）
    minGap: DROP_BEAT_MIN_GAP,
  }
  plan.director = buildCameraDirector(cameraModeValue, beats)
  plan.instrument = instrumentPlan(instrument, styleKey)
  if (ensemble) {
    plan.ensemble = ensemble
    plan.split = 'ensemble'
    delete plan.ballPlan
    plan.balls = ensemble.tracks.filter(t => t.activeSpans.length).length
    plan.tries = dropTries(ensemble.events.length).tries
    plan.camera = { pitch: .23, yaw: .05, roll: .012, pitchSway: .025, punch: .009 }
    plan.lead = .95
    plan.fadeIn = ensemble.input === 'relay' ? 0 : .32
    plan.fadeOut = .72
    for (const s of sections) s.rail = false
  }
  // 图片立牌：`pic:*` 展开成整组（缺图库时退化成普通道具，不让关卡直接崩）
  const usedPics = expandPicProps(sections, pics || {})
  // 手动改过墙色/道具时，贴纸图集要覆盖到所有出现的主题，否则新主题的贴纸会缺图
  return { plan, beats, lyrics, pics: usedPics, alignStats, offsetMs: offset }
}

/** 锚点与段起点的容差（秒）：段起点随首句微调前后漂一点仍算同一段，漂太远（段被合并/重切）就算失效 */
const ANCHOR_TOL = 4

/** 锚点 → 起点最接近的那一段；最近的一段也差出容差就返回 null（该覆盖已失效）。 */
function matchAnchor(sections, t) {
  let best = null
  let bd = Infinity
  for (const s of sections) {
    const d = Math.abs(s.t - t)
    if (d < bd) { bd = d; best = s }
  }
  return best && bd <= ANCHOR_TOL ? best : null
}

/**
 * 逐段手动覆盖：只认墙色/道具/氛围/节奏四项 + 明显改过的标记 auto:false（参考项目同一口径）。
 *
 * 两种寻址方式：
 *   · startSec（v3.25 起，时间锚点）：段落切分依赖句间隔 / 句数，用户一拖逐句竖线或换歌词，
 *     段的数量和边界都会变；用数组下标寻址会让手调好的墙色跳到别的段上。改成「按该段起点时间」
 *     落到覆盖这段时间的新段上，起点漂移 ≤4s 仍算同一段。
 *   · 无 startSec（v3.23 及更早的配置）：仍按下标对齐，并由工作台在首次建关后升级成锚点。
 */
export function applySectionEdits(sections, sectionEdits) {
  if (!Array.isArray(sectionEdits) || !Array.isArray(sections) || !sections.length) return sections
  sectionEdits.forEach((ed, i) => {
    if (!ed) return
    const anchored = Number.isFinite(Number(ed.startSec))
    let sec = null
    if (anchored) {
      // 段被并掉 / 重切得面目全非：锚点失效、原地不动（不套到别的段上），由 UI 提示
      sec = matchAnchor(sections, Number(ed.startSec))
    } else {
      sec = sections[i] || null
    }
    if (!sec) return
    let touched = false
    for (const key of ['wall', 'prop', 'fx', 'density', 'rail']) {
      if (ed[key] === undefined || ed[key] === null || ed[key] === '') continue
      if (key === 'prop') {
        const v = Array.isArray(ed.prop) ? ed.prop : [ed.prop]
        sec.prop = v.length === 1 ? v[0] : v
      } else {
        sec[key] = ed[key]
      }
      touched = true
    }
    if (ed.name) { sec.name = String(ed.name); touched = true }
    if (touched) {
      sec.auto = false
      if (anchored) sec.editAt = Number(ed.startSec)
    }
  })
  return sections
}

/** 失效的手动覆盖：锚点已经找不到「起点相近的段」（段落被合并 / 重切），UI 用来提示并提供一键清理。 */
export function lostSectionEdits(sections, sectionEdits) {
  const list = Array.isArray(sectionEdits) ? sectionEdits : []
  const secs = Array.isArray(sections) ? sections : []
  const out = []
  if (!list.length || !secs.length) return out
  list.forEach((ed, i) => {
    if (!ed || !Number.isFinite(Number(ed.startSec))) return
    if (!matchAnchor(secs, Number(ed.startSec))) out.push({ index: i, startSec: Number(ed.startSec) })
  })
  return out
}

/** 段落摘要（UI 展示用） */
export function summarizeSections(plan) {
  return (plan?.sections || []).map((s, i) => ({
    index: i, t: s.t, startSec: s.t, name: s.name, prop: s.prop, wall: s.wall, fx: s.fx,
    density: s.density || 'auto', rail: !!s.rail, auto: s.auto !== false,
  }))
}

/** 可选的节奏（密度）档位：v3.109 起只有「每个真实拍点碰一次」这一个安全语义。
 *  半拍/四分之一拍曾经靠拍号虚构起音强度，会出现没人声也没有鼓点的空碰，已下线；
 *  旧配置里存的 half/quarter 仍能读（selectHits 会退化成每拍一碰），不会报错。 */
export const DENSITY_OPTIONS = [
  { key: 'auto', label: '自动（按拍点）' },
  { key: 'beat', label: '每拍一碰' },
  { key: 'beatonly', label: '只碰正拍' },
]

export const LEGACY_DENSITY = { half: 'beat', quarter: 'beat' }

/** 主题可用的道具（含图片立牌组）+ 乐器道具，给分段编辑器下拉用。 */
export function propOptions(theme) {
  const th = THEMES[theme] || THEMES.music
  return [...th.props, ...INSTRUMENTAL]
}

// 道具的中文名（分段编辑器的下拉用；引擎里的 id 是英文，直接摆给用户看不出是什么）
const PROP_LABELS = {
  bar: '琴键条', piano: '钢琴', note: '音符', vinyl: '黑胶', cassette: '磁带',
  drum: '鼓面', cymbal: '镲片', mic: '麦克风', tamb: '铃鼓', tile: '瓷片',
  heart: '爱心', balloon: '气球', strawberry: '草莓', lollipop: '棒棒糖',
  cloud: '云朵', umbrella: '雨伞', leaf: '落叶', moon: '月亮', lotus: '荷花',
  sun: '太阳', flower: '小花', star: '星星', planet: '星球', lantern: '灯笼',
  fish: '小鱼', duck: '小鸭', snowflake: '雪花', bell: '铃铛', mushroom: '蘑菇',
  book: '书本', bunny: '兔兔', keycap: '键帽', bear: '小熊', cat: '猫猫',
  donut: '甜甜圈', macaron: '马卡龙',
  'pic:beats': '节奏图集', 'pic:pets': '团子动物', 'pic:sky': '天空图集', 'pic:sweets': '甜点图集',
}

/** 道具 id → 中文名（没有收录的原样返回） */
export function propLabel(id) {
  const k = String(id || '')
  return PROP_LABELS[k] || k.replace('pic:', '图 ')
}

/** 主题名 → 墙色（分段编辑器「恢复自动」用） */
export function themeWall(theme) {
  return (THEMES[theme] || THEMES.music).wall
}
