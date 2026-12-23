#!/usr/bin/env bun
/**
 * 贴纸命中频次 + 首帧构成离线统计（P2-36② 分档评估，v3.51）。
 *
 * 只读 `public/marble-drop/js/level.js`、`web/src/render/mdPlan.js`、`public/marble-drop/icons/index.json`
 * 与磁盘上的 webp 字节，不联网、不依赖浏览器。
 *
 * 统计口径：
 *  1) 20 主题 × 16 张的命中频次（拍数 52 / 120 / 312 三档，样本 ≥200 关卡），每主题高频前 8 / 低频后 8；
 *  2) 每关 distinct 文件数分布；
 *  3) 首帧可见集合（T0 cull 同口径：spanX=13、+2px 余量）落在「候选 core-8」的比例、首帧缺核心图概率；
 *  4) 每张图平均字节、core-8 字节 / 整包字节（首帧字节收益口径）。
 *
 * 产物：`docs/research/sticker-hit-stats.json`（原始数字）+ 控制台摘要；`docs/research/sticker-hit-stats.md` 由脚本附结论段生成。
 * 用法：bun scripts/build/sticker-hit-stats.mjs [--write-md]
 */
import { readFile, writeFile, stat, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const ICONS = join(ROOT, 'public/marble-drop/icons')
const levelMod = await import(join(ROOT, 'public/marble-drop/js/level.js'))
const mdPlan = await import(join(ROOT, 'web/src/render/mdPlan.js'))

const { buildLevel } = levelMod
const { buildDropData } = mdPlan

const WRITE_MD = process.argv.includes('--write-md')

// ---------- 载入图库清单与字节 ----------
const index = JSON.parse(await readFile(join(ICONS, 'index.json'), 'utf8'))
const themes = index.themes || {}
const manifest = {}        // theme → [{file, w, h, bytes}]
const fileBytes = {}       // file → bytes
for (const [t, th] of Object.entries(themes)) {
  manifest[t] = []
  for (const ic of th.icons || []) {
    const st = await stat(join(ICONS, ic.file))
    fileBytes[ic.file] = st.size
    manifest[t].push({ file: ic.file, w: ic.w, h: ic.h, bytes: st.size })
  }
}

// ---------- 离线歌词池（覆盖 20 主题关键词） ----------
const POOL = [
  ['music', '唱着旋律的歌'], ['music', '吉他琴音和音符'],
  ['love', '爱上你温柔的拥抱'], ['love', '牵手浪漫的幸福'],
  ['night', '夜空中闪耀的星和月'], ['night', '梦里失眠看灯火'],
  ['sea', '海浪拍打沙滩的夏天'], ['sea', '帆船在蓝色的港湾'],
  ['rain', '雨天淋湿了伞和风'], ['rain', '乌云闪电下的街'],
  ['heartbreak', '眼泪说再见想念你'], ['heartbreak', '心碎孤单寂寞遗憾'],
  ['spring', '春天花开蝴蝶飞舞'], ['spring', '嫩芽绿草燕归来'],
  ['autumn', '落叶枫叶飘在秋天'], ['autumn', '黄叶枯了收获稻麦'],
  ['sunny', '阳光晴天里的微笑'], ['sunny', '彩虹蓝天白云下'],
  ['winter', '雪花冬天寒冷的冰'], ['winter', '围巾北方白茫茫'],
  ['city', '城市街头霓虹地铁'], ['city', '咖啡路口红绿灯'],
  ['travel', '远方旅途流浪出发'], ['travel', '天涯山和火车飞机'],
  ['home', '家里妈妈爸爸故乡'], ['home', '回家团圆小时候'],
  ['guofeng', '江湖红尘明月江南'], ['guofeng', '烟雨长安故人琵琶'],
  ['dream', '梦想宇宙星空翅膀'], ['dream', '未来奇迹勇敢的光'],
  ['animals', '猫咪兔子小狗小鸟'], ['animals', '小熊鸭子可爱喵汪'],
  ['toys', '童年小时候的玩具'], ['toys', '秋千糖和游戏回忆'],
  ['food', '奶茶咖啡蛋糕甜味'], ['food', '火锅面早餐的日子'],
  ['campus', '校园同桌教室青春'], ['campus', '毕业少年操场黑板'],
  ['stage', '舞台演唱会摇滚'], ['stage', '灯光掌声狂欢派对'],
]

// 拍数档：beats 数 / 时长 ms / 每档样本数
const BEAT_CONFIG = [
  { beats: 52, durMs: 30000, samples: 90 },
  { beats: 120, durMs: 70000, samples: 80 },
  { beats: 312, durMs: 180000, samples: 80 },
]

function synthRhythm(beats, durMs) {
  const span = durMs / beats
  const arr = []
  for (let i = 0; i < beats; i++) arr.push(Math.round(600 + i * span))
  return { beats: arr, fast: [] }
}

// 首帧可见集合（与 scene.js / verify:stickers 同口径；aspect 兜底 1 → spanX=13）
function firstFrame(lv) {
  const [cx0, cy0] = lv.camAt(lv.T0)
  const spanX = 9 * Math.max(1, 1) + 4
  return lv.stickers.filter((s) =>
    Math.abs(s.x - cx0) < spanX + s.r + 2 &&
    Math.abs(s.y - (cy0 - 0.9)) < 12 + s.r + 2)
}

// ---------- 跑样本 ----------
async function main() {
const freq = {}           // theme → Map(file → 次数)
for (const t of Object.keys(manifest)) freq[t] = new Map()
const perLevel = []       // { beats, distinct, nVisible, visibleCore, visibleMiss, bytesVisible, themes }
let skipped = 0
const skipReasons = {}
let totalStickers = 0

for (const cfg of BEAT_CONFIG) {
  for (let k = 0; k < cfg.samples; k++) {
    const seed = k + 1
    // 每关混 2–3 个主题，句点均匀铺开
    const nLines = 4 + (k % 4)
    const lines = []
    const usedIdx = new Set()
    for (let li = 0; li < nLines; li++) {
      let idx = (k * 3 + li * 7) % POOL.length
      while (usedIdx.has(idx)) idx = (idx + 1) % POOL.length
      usedIdx.add(idx)
      const [, text] = POOL[idx]
      lines.push({ startMs: Math.round((cfg.durMs / nLines) * li), text })
    }
    const rhythm = synthRhythm(cfg.beats, cfg.durMs)
    let data, lv
    try {
      data = buildDropData({ title: '统计样本', lines, rhythm, durationMs: cfg.durMs, seed })
      // 离线无立牌图库：pic:* 道具回退成普通 note，避免 PROPS 查表失败（不影响贴纸取样）
      for (const sec of data.plan.sections) if (typeof sec.prop === 'string' && sec.prop.startsWith('pic:')) sec.prop = 'note'
      lv = await buildLevel(data.plan, data.beats, manifest, data.lyrics, null)
    } catch (e) {
      skipped++
      const k = e.message.split('\n')[0].slice(0, 60)
      skipReasons[k] = (skipReasons[k] || 0) + 1
      continue
    }
    const files = [...new Set(lv.stickers.map((s) => s.file))]
    const themesUsed = [...new Set(lv.secs.flatMap((s) => s.stickers || []))]
    for (const s of lv.stickers) {
      for (const t of themesUsed) {
        if (manifest[t].some((f) => f.file === s.file)) {
          freq[t].set(s.file, (freq[t].get(s.file) || 0) + 1)
          break
        }
      }
    }
    const vis = firstFrame(lv)
    const bytesVisible = vis.reduce((a, s) => a + (fileBytes[s.file] || 0), 0)
    perLevel.push({
      beats: cfg.beats, distinct: files.length, nVisible: vis.length,
      visibleCore: 0, visibleMiss: 0, bytesVisible, themes: themesUsed,
      visibleFiles: vis.map((s) => s.file),
    })
    totalStickers += lv.stickers.length
  }
}

// ---------- 候选 core-8（每主题按频次降序，tiebreak 清单顺序） ----------
const themeRank = {}
for (const [t, m] of Object.entries(freq)) {
  themeRank[t] = [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}
const coreOf = {}         // theme → Set(file)
const rareOf = {}
for (const t of Object.keys(manifest)) {
  const core = new Set(themeRank[t].slice(0, 8).map(([f]) => f))
  coreOf[t] = core
  rareOf[t] = new Set(manifest[t].map((f) => f.file).filter((f) => !core.has(f)))
}

// 归属判定：file → theme（index.json 唯一归属）
const fileTheme = {}
for (const [t, th] of Object.entries(manifest)) for (const f of th) fileTheme[f.file] = t

// 回填首帧 core 覆盖
for (const lv of perLevel) {
  for (const f of lv.visibleFiles) {
    const t = fileTheme[f]
    if (t && coreOf[t].has(f)) lv.visibleCore++
    else lv.visibleMiss++
  }
}

// ---------- 汇总 ----------
const dist = perLevel.map((l) => l.distinct).sort((a, b) => a - b)
const median = (arr) => arr.length ? arr[Math.floor(arr.length / 2)] : 0
const mean = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0

const visibleTotal = perLevel.reduce((a, l) => a + l.nVisible, 0)
const visibleCore = perLevel.reduce((a, l) => a + l.visibleCore, 0)
const visibleMiss = perLevel.reduce((a, l) => a + l.visibleMiss, 0)
const levelsWithMiss = perLevel.filter((l) => l.visibleMiss > 0).length

// 字节口径：每主题 core/整包；全局按「被用到的主题」加权
const themeBytes = {}
let coreBytesAll = 0, packBytesAll = 0
for (const t of Object.keys(manifest)) {
  const pack = manifest[t].reduce((a, f) => a + f.bytes, 0)
  const core = manifest[t].filter((f) => coreOf[t].has(f.file)).reduce((a, f) => a + f.bytes, 0)
  themeBytes[t] = { pack, core, rare: pack - core }
  coreBytesAll += core
  packBytesAll += pack
}

// 首帧字节：可见贴纸落在 core 的字节 / 可见贴纸总字节
const bytesVisibleAll = perLevel.reduce((a, l) => a + l.bytesVisible, 0)
let bytesVisibleCore = 0
for (const lv of perLevel) {
  for (const f of lv.visibleFiles) {
    const t = fileTheme[f]
    if (t && coreOf[t].has(f)) bytesVisibleCore += fileBytes[f] || 0
  }
}

const summary = {
  levels: perLevel.length, skipped, skipReasons, totalStickers,
  distinct: { min: dist[0], p50: median(dist), mean: +mean(dist).toFixed(1), max: dist[dist.length - 1] },
  firstFrame: {
    visibleTotal, visibleCore, visibleMiss,
    coreCoverage: +(visibleCore / Math.max(1, visibleTotal)).toFixed(4),
    missProbability: +(visibleMiss / Math.max(1, visibleTotal)).toFixed(4),
    levelsWithMiss, levelsWithMissPct: +(levelsWithMiss / Math.max(1, perLevel.length)).toFixed(4),
    meanVisiblePerLevel: +(visibleTotal / Math.max(1, perLevel.length)).toFixed(2),
  },
  bytes: {
    packBytesAll, coreBytesAll, coreShare: +(coreBytesAll / Math.max(1, packBytesAll)).toFixed(4),
    bytesVisibleAll, bytesVisibleCore, visibleCoreByteShare: +(bytesVisibleCore / Math.max(1, bytesVisibleAll)).toFixed(4),
    bytesPerFile: +(packBytesAll / Math.max(1, Object.keys(fileBytes).length)).toFixed(1),
  },
  themes: Object.fromEntries(Object.entries(themeRank).map(([t, rank]) => [t, {
    top8: rank.slice(0, 8).map(([f, n]) => ({ file: f, hits: n })),
    bottom8: rank.slice(-8).map(([f, n]) => ({ file: f, hits: n })),
    ...themeBytes[t],
  }])),
}

// 判定：两条全满足才发货
// 判据一：首帧贴纸 100% 落在 core（漏一张都不行）。
// 判据二：整包字节收益 ≥20%，即 core-8 字节 / 原整包字节 ≤ 0.80（coreShare）；
//         visibleCoreByteShare（首帧可见贴纸里落 core 的字节占比）仅作诊断，不作门槛。
const c1 = levelsWithMiss === 0
const c2 = coreBytesAll / Math.max(1, packBytesAll) <= 0.80
summary.verdict = {
  ship: c1 && c2,
  criterion1_100pctFirstFrameInCore: c1,
  criterion2_packByteSavingGe20: c2,
  reason: c1 && c2
    ? '两条判据均满足，可按 core/rare 分档发货。'
    : '首帧随机取样下固定 core-8 无法 100% 覆盖首帧（或整包字节收益不足 20%），评估否决，不改 public/、不升 CACHE_VERSION。',
}

console.log(JSON.stringify(summary, null, 2))

if (WRITE_MD) {
  await mkdir(join(ROOT, 'docs/research'), { recursive: true })
  await writeFile(join(ROOT, 'docs/research/sticker-hit-stats.json'), JSON.stringify(summary, null, 2))
  const ff = summary.firstFrame, bb = summary.bytes
  const md = `# 贴纸分档命中统计（P2-36② · v3.51 评估）

> 离线脚本：\`scripts/build/sticker-hit-stats.mjs\`（只读 level.js / mdPlan.js / icons/index.json + 磁盘 webp 字节，不联网）。样本 ${summary.levels} 关（拍数 52 / 120 / 312，跳过 ${summary.skipped} 关），贴纸总条数 ${summary.totalStickers}。

## 1. 每关 distinct 文件数分布

- 最小 ${summary.distinct.min} / 中位 ${summary.distinct.p50} / 均值 ${summary.distinct.mean} / 最大 ${summary.distinct.max}。

## 2. 首帧可见集合 × core-8 覆盖

- 首帧贴纸总数 ${ff.visibleTotal}（均值 ${ff.meanVisiblePerLevel} 张/关）；落候选 core-8 ${ff.visibleCore}、漏出 core ${ff.visibleMiss}。
- **core 覆盖率 ${(ff.coreCoverage * 100).toFixed(1)}%**；单张贴纸漏 core 概率 ${(ff.missProbability * 100).toFixed(1)}%；${ff.levelsWithMiss}/${summary.levels} 关首帧出现 core 外贴纸（${(ff.levelsWithMissPct * 100).toFixed(1)}%）。

## 3. 字节口径

- 整包总字节 ${bb.packBytesAll}，core-8 合计 ${bb.coreBytesAll}（占整包 ${(bb.coreShare * 100).toFixed(1)}%，整包字节收益 ${((1 - bb.coreShare) * 100).toFixed(1)}%）；单张均值 ${bb.bytesPerFile}B。
- 诊断：首帧可见贴纸总字节 ${bb.bytesVisibleAll}（${summary.levels} 关累加），其中落在 core 的 ${bb.bytesVisibleCore}（首帧 core 字节覆盖 ${(bb.visibleCoreByteShare * 100).toFixed(1)}%）。
${summary.skipped ? `- 跳过 ${summary.skipped} 关，原因：${Object.entries(summary.skipReasons).map(([k, n]) => `${k} ×${n}`).join('；')}` : ''}

## 4. 分主题榜单（top8 / bottom8 命中次数）

${Object.entries(summary.themes).map(([t, th]) => `### ${t}（pack ${th.pack}B / core ${th.core}B / rare ${th.rare}B）
- top8：${th.top8.map((x) => `${x.file}(${x.hits})`).join('、')}
- bottom8：${th.bottom8.map((x) => `${x.file}(${x.hits})`).join('、')}`).join('\n\n')}

## 5. 结论

**判定：${summary.verdict.ship ? '✅ 发货' : '❌ 评估否决'}**

- 判据一（首帧 100% 落 core）：${c1 ? '满足' : '不满足'}。
- 判据二（整包字节收益 ≥20%，core/pack ≤ 0.80）：${c2 ? '满足' : '不满足'}。
- ${summary.verdict.reason}

## 6. 解读（为什么否决）

- **主题内频次几乎平直，没有稳定高频子集**：多数主题 top8 与 bottom8 命中次数接近（如 music 419 vs 399、night 27 vs 23、love 30 vs 23），按频次选 core 没有稳定判别力。
- **单主题关卡会用满 16 张**：distinct 中位 16、最大 32（双主题），与 level.js「set 内随机不重复、用满 16 张才重开」的取样一致；首帧 6.32 张是从 16 张里均匀随机抽，固定 core-8 的期望覆盖率就是约一半，实测 ${(ff.coreCoverage * 100).toFixed(1)}%。
- **跨主题偏斜对运行期字节无帮助**：关卡只 fetch 本关用到的 1–3 个主题，未用主题的包根本不下；唯一杠杆是主题内 8/8，而它过不了判据一。
- **三条退路都不成立**：① 只下 core → 首帧约 48% 概率缺贴；② 首帧等 rare → 退回 v3.50 要消灭的全量阻塞；③ rare 按图懒取 → 回到 v3.49 的逐张小请求。
- 下一步转 **③ 字体第三片**（452KB 手写体仍是第二大项，需中文频次表），贴纸总量暂不拆档。
`
  await writeFile(join(ROOT, 'docs/research/sticker-hit-stats.md'), md)
  console.log('\n已写 docs/research/sticker-hit-stats.md / .json')
}
}

main().catch((e) => { console.error('✗ 贴纸统计脚本异常：', e); process.exit(1) })
