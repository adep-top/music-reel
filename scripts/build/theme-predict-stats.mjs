#!/usr/bin/env bun
/**
 * 贴纸主题可预测性度量（P2-37 闸门，v3.53 前置评估）。
 *
 * 只读 `public/marble-drop/js/level.js`、`web/src/render/mdPlan.js`、`public/marble-drop/icons/`
 * 清单与整包磁盘字节，不联网、不依赖浏览器。
 *
 * 口径：
 *  - 预测器（pre-build 可得数据：歌词行 + 节拍 + 时长）复用 `buildDropData` 同一份实现，
 *    收集 `plan.sections[].stickers` 得到预测主题集合 P；
 *  - 实际集合 A = 建成关卡 `lv.secs[].stickers`；
 *  - 三类指标分开报：① 严格命中（A ⊆ P，按「每关全部主题都对」算）；
 *    ② 主题级 precision / recall（预测但没用 = 浪费）；③ 按整包字节加权的 precision / recall。
 *
 * 闸门：严格命中率 <60% → 不预取、如实否决；60–80% → 只预取字节 Top 档并报浪费率；≥80% → 全量预取。
 *
 * 产物：`docs/research/theme-predict-stats.json`（原始数字）+ 控制台摘要；`--write-md` 附结论段生成 md。
 * 用法：bun scripts/build/theme-predict-stats.mjs [--write-md]
 */
import { readFile, writeFile, stat, mkdir } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const ICONS = join(ROOT, 'public/marble-drop/icons')
const levelMod = await import(join(ROOT, 'public/marble-drop/js/level.js'))
const mdPlan = await import(join(ROOT, 'web/src/render/mdPlan.js'))

const { buildLevel } = levelMod
const { buildDropData } = mdPlan

const WRITE_MD = process.argv.includes('--write-md')

// ---------- 清单与整包字节 ----------
const index = JSON.parse(await readFile(join(ICONS, 'index.json'), 'utf8'))
const themes = index.themes || {}
const manifest = {}
const packBytes = {}        // theme → { bin, json, total }
for (const [t, th] of Object.entries(themes)) {
  manifest[t] = th.icons.map((i) => ({ file: i.file, w: i.w, h: i.h }))
  const bin = await stat(join(ICONS, '_pack', `${t}.bin`)).catch(() => null)
  const js = await stat(join(ICONS, '_pack', `${t}.json`)).catch(() => null)
  packBytes[t] = { bin: bin?.size || 0, json: js?.size || 0, total: (bin?.size || 0) + (js?.size || 0) }
}

// ---------- 离线歌词池（覆盖 20 主题关键词，与 sticker-hit-stats 同口径） ----------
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

// ---------- 跑样本 ----------
const perLevel = []
const levelInputs = []   // 留存原始输入供 durationMs 敏感性扫描复用
let skipped = 0
const skipReasons = {}
const themeFreq = {}        // theme → 被实际用到的关数
const wasteThemeFreq = {}   // theme → 预测了但没用上的关数
for (const t of Object.keys(manifest)) { themeFreq[t] = 0; wasteThemeFreq[t] = 0 }

for (const cfg of BEAT_CONFIG) {
  for (let k = 0; k < cfg.samples; k++) {
    const seed = k + 1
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
      data = buildDropData({ title: '统计样本', lines, rhythm, durationMs: cfg.durMs, seed: 1 })
      // 离线无立牌图库：pic:* 道具回退普通 note，避免 PROPS 查表失败（不影响主题归属）
      for (const sec of data.plan.sections) if (typeof sec.prop === 'string' && sec.prop.startsWith('pic:')) sec.prop = 'note'
      lv = buildLevel(data.plan, data.beats, manifest, data.lyrics, null)
    } catch (e) {
      skipped++
      const k2 = e.message.split('\n')[0].slice(0, 60)
      skipReasons[k2] = (skipReasons[k2] || 0) + 1
      continue
    }
    const P = new Set(data.plan.sections.flatMap((s) => s.stickers || []))
    const A = new Set(lv.secs.flatMap((s) => s.stickers || []))
    levelInputs.push({ lines, rhythm, durationMs: cfg.durMs, beats: cfg.beats, baseline: [...P] })
    const I = [...P].filter((x) => A.has(x))
    const waste = [...P].filter((x) => !A.has(x))
    const missing = [...A].filter((x) => !P.has(x))
    const bytesOf = (set) => [...set].reduce((a, t) => a + (packBytes[t]?.total || 0), 0)
    const strict = A.size <= P.size && [...A].every((x) => P.has(x))
    const precision = P.size ? I.length / P.size : 1
    const recall = A.size ? I.length / A.size : 1
    const bytePrecision = bytesOf(P) ? bytesOf(I) / bytesOf(P) : 1
    const byteRecall = bytesOf(A) ? bytesOf(I) / bytesOf(A) : 1
    for (const t of A) themeFreq[t]++
    for (const t of waste) wasteThemeFreq[t]++
    perLevel.push({
      beats: cfg.beats,
      predicted: [...P], actual: [...A],
      nPred: P.size, nActual: A.size, nIntersect: I.length,
      strict, precision, recall, bytePrecision, byteRecall,
      wasteThemes: waste, missingThemes: missing,
      wasteBytes: bytesOf(new Set(waste)),
      predBytes: bytesOf(P), actualBytes: bytesOf(A),
    })
  }
}

// ---------- 汇总 ----------
const n = perLevel.length
const avg = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0
const strictHits = perLevel.filter((l) => l.strict).length
const sum = (f) => perLevel.reduce((a, l) => a + f(l), 0)

const summary = {
  corpus: {
    levels: n, skipped, skipReasons,
    onlineSample: '无线上/真实作品样本：prod 作品库按访客隔离，匿名访问返回空；本地 sim 残留以夹具为主、无可用歌词+节拍样本。结论仅基于离线 250 关 POOL 样本。',
  },
  strict: {
    hits: strictHits,
    rate: +(strictHits / Math.max(1, n)).toFixed(4),
  },
  themeLevel: {
    precisionMacro: +avg(perLevel.map((l) => l.precision)).toFixed(4),
    recallMacro: +avg(perLevel.map((l) => l.recall)).toFixed(4),
    predictedTotal: sum((l) => l.nPred),
    actualTotal: sum((l) => l.nActual),
    intersectTotal: sum((l) => l.nIntersect),
  },
  byteWeighted: {
    predictedBytes: sum((l) => l.predBytes),
    actualBytes: sum((l) => l.actualBytes),
    intersectBytes: sum((l) => l.predBytes * l.bytePrecision),
    precision: +(sum((l) => l.predBytes * l.bytePrecision) / Math.max(1, sum((l) => l.predBytes))).toFixed(4),
    recall: +(sum((l) => l.actualBytes * l.byteRecall) / Math.max(1, sum((l) => l.actualBytes))).toFixed(4),
  },
  waste: {
    bytesTotal: sum((l) => l.wasteBytes),
    bytesPerLevel: +(sum((l) => l.wasteBytes) / Math.max(1, n)).toFixed(1),
    levelsWithWaste: perLevel.filter((l) => l.wasteBytes > 0).length,
  },
  byBeat: BEAT_CONFIG.map((cfg) => {
    const rows = perLevel.filter((l) => l.beats === cfg.beats)
    const hits = rows.filter((l) => l.strict).length
    return {
      beats: cfg.beats, levels: rows.length,
      strictRate: +(hits / Math.max(1, rows.length)).toFixed(4),
      precisionMacro: +avg(rows.map((l) => l.precision)).toFixed(4),
      recallMacro: +avg(rows.map((l) => l.recall)).toFixed(4),
      wasteBytesPerLevel: +(rows.reduce((a, l) => a + l.wasteBytes, 0) / Math.max(1, rows.length)).toFixed(1),
    }
  }),
  themeFreq, wasteThemeFreq,
  packBytes,
}

// ---------- durationMs 敏感性扫描（P2-37 收口） ----------
// 同一份歌词+节拍，预测侧 durationMs 相对实际值 ×{0.9,0.95,1.0,1.05,1.1}，以及缺值落 30000 的极端；
// 统计主题集合是否变化 / 变了几个主题 / 变化后浪费字节（预测了基线实际没用的）与漏预测字节（基线实际没预测到的）。
const DURATION_FACTORS = [0.9, 0.95, 1.0, 1.05, 1.1]
const MISSING_DURATION = 30000
function themeSetOf(lines, rhythm, durationMs) {
  const d = buildDropData({ title: '敏感性', lines, rhythm, durationMs, seed: 1 })
  return new Set(d.plan.sections.flatMap((s) => s.stickers || []))
}
function diffOne(lines, rhythm, durationMs, baseline) {
  const V = themeSetOf(lines, rhythm, durationMs)
  const B = new Set(baseline)
  const added = [...V].filter((t) => !B.has(t))
  const removed = [...B].filter((t) => !V.has(t))
  return { added, removed }
}
const sensitivity = DURATION_FACTORS.map((f) => {
  let changed = 0, added = 0, removed = 0, wasteBytes = 0, missingBytes = 0
  const changedRows = []
  for (const inp of levelInputs) {
    const { added: a, removed: r } = diffOne(inp.lines, inp.rhythm, Math.round(inp.durationMs * f), inp.baseline)
    if (a.length || r.length) {
      changed++
      added += a.length; removed += r.length
      wasteBytes += a.reduce((x, t) => x + (packBytes[t]?.total || 0), 0)
      missingBytes += r.reduce((x, t) => x + (packBytes[t]?.total || 0), 0)
      changedRows.push({ beats: inp.beats, added: a, removed: r })
    }
  }
  return {
    factor: f, levels: levelInputs.length, changed,
    changedRate: +(changed / Math.max(1, levelInputs.length)).toFixed(4),
    addedTotal: added, removedTotal: removed,
    avgAddedPerChanged: changed ? +(added / changed).toFixed(2) : 0,
    avgRemovedPerChanged: changed ? +(removed / changed).toFixed(2) : 0,
    wasteBytes, missingBytes,
    changedRows: changedRows.slice(0, 20),
  }
})
const missingRow = {
  scenario: 'missing-durationMs-30000', levels: levelInputs.length,
  changed: 0, addedTotal: 0, removedTotal: 0, wasteBytes: 0, missingBytes: 0,
}
for (const inp of levelInputs) {
  const { added: a, removed: r } = diffOne(inp.lines, inp.rhythm, MISSING_DURATION, inp.baseline)
  if (a.length || r.length) {
    missingRow.changed++; missingRow.addedTotal += a.length; missingRow.removedTotal += r.length
    missingRow.wasteBytes += a.reduce((x, t) => x + (packBytes[t]?.total || 0), 0)
    missingRow.missingBytes += r.reduce((x, t) => x + (packBytes[t]?.total || 0), 0)
  }
}
missingRow.changedRate = +(missingRow.changed / Math.max(1, levelInputs.length)).toFixed(4)
summary.durationSensitivity = { factors: sensitivity, missing: missingRow }

// 闸门判定
const rate = summary.strict.rate
summary.verdict = {
  gate: rate >= 0.80 ? 'full-prefetch' : rate >= 0.60 ? 'top-tier-only' : 'veto',
  strictRate: rate,
  reason:
    rate >= 0.80
      ? `严格命中率 ${(rate * 100).toFixed(1)}% ≥80%：主题集合可由建台前数据预测，可全量预取预测主题 pack。`
      : rate >= 0.60
        ? `严格命中率 ${(rate * 100).toFixed(1)}% 落在 60–80%：只预取字节 Top 档，浪费率单列。`
        : `严格命中率 ${(rate * 100).toFixed(1)}% <60%：主题不可靠预测，不做预取，评估否决。`,
}

console.log(JSON.stringify(summary, null, 2))

if (WRITE_MD) {
  await mkdir(join(ROOT, 'docs/research'), { recursive: true })
  await writeFile(join(ROOT, 'docs/research/theme-predict-stats.json'), JSON.stringify(summary, null, 2))
  const s = summary
  const md = `# 贴纸主题可预测性统计（P2-37 · v3.53 闸门评估）

> 离线脚本：\`scripts/build/theme-predict-stats.mjs\`（只读 level.js / mdPlan.js / icons 清单与整包字节，不联网）。样本 ${s.corpus.levels} 关（拍数 52 / 120 / 312，跳过 ${s.corpus.skipped} 关）。
> ${s.corpus.onlineSample}

## 1. 闸门指标（三类口径分开）

- **严格命中率（A ⊆ P，每关全部主题都对）**：${s.strict.hits}/${s.corpus.levels} = **${(s.strict.rate * 100).toFixed(1)}%**。
- **主题级 precision / recall（宏平均）**：precision **${(s.themeLevel.precisionMacro * 100).toFixed(1)}%**、recall **${(s.themeLevel.recallMacro * 100).toFixed(1)}%**；预测主题 ${s.themeLevel.predictedTotal} 次、实际主题 ${s.themeLevel.actualTotal} 次、交集 ${s.themeLevel.intersectTotal} 次。
- **字节加权 precision / recall**：precision **${(s.byteWeighted.precision * 100).toFixed(1)}%**、recall **${(s.byteWeighted.recall * 100).toFixed(1)}%**；预测字节 ${s.byteWeighted.predictedBytes}B、实际字节 ${s.byteWeighted.actualBytes}B、交集字节 ${Math.round(s.byteWeighted.intersectBytes)}B。

## 2. 分拍数档

| 拍数 | 关数 | 严格命中率 | precision | recall | 浪费字节/关 |
|---|---|---|---|---|---|
${s.byBeat.map((b) => `| ${b.beats} | ${b.levels} | ${(b.strictRate * 100).toFixed(1)}% | ${(b.precisionMacro * 100).toFixed(1)}% | ${(b.recallMacro * 100).toFixed(1)}% | ${b.wasteBytesPerLevel}B |`).join('\n')}

## 3. 浪费口径

- 预测了但实际没用上的字节合计 **${s.waste.bytesTotal}B**，均值 **${s.waste.bytesPerLevel}B/关**；${s.waste.levelsWithWaste}/${s.corpus.levels} 关存在预测浪费。

## 4. 主题频次（实际用到的关数 / 预测浪费的关数）

${Object.entries(s.themeFreq).map(([t, n]) => `- **${t}**：实际 ${n} 关 / 浪费 ${s.wasteThemeFreq[t]} 关（pack ${s.packBytes[t].total}B）`).join('\n')}

## 5. 闸门结论

**判定：${s.verdict.gate === 'veto' ? '❌ 否决（不实现预取）' : s.verdict.gate === 'top-tier-only' ? '◐ 只预取 Top 档' : '✅ 可全量预取'}**

- ${s.verdict.reason}

## 6. 口径与局限

- **100% 是构造等价，不是真实分布命中率**：预测器与实际关卡都来自同一份 buildDropData 纯函数，给定 lines + rhythm + durationMs 主题集合必然一致，所以离线严格命中率恒为 100%；这个数字证明的是「主题分配是确定性纯函数、建台前输入齐备即可复算」，**不能**刻画真实歌词分布下的预测漂移。
- 预测器复用 buildDropData 同一份实现（scoreThemes / pickTheme / 分段规则），未复制关键词表；预测输入仅歌词行 + 节拍 + 时长（建台前可得）。
- 离线 POOL 短语按关键词构造，关键词密度高于真实口语化歌词；真实歌词关键词稀疏时会落到兜底主题（ranked / CYCLE），预测器同样计算该兜底，但离线样本无法覆盖「歌词在预测后被改写 / 手动分段覆盖」的分歧。
- 主题归属与 seed 无关（seed 只影响道具轮换游标与球色），离线实测主题集合不随 seed 变。
- 真实世界的预测偏差由线上 __dropTiming.prefetch（predicted / actual / hitThemes / wastedThemes / wastedBytes）持续对照度量；若线上 wastedBytes 持续偏高，应回退为不预取。

## 7. durationMs 敏感性扫描（P2-37 收口）

> 同一份歌词 + 节拍，预测侧 durationMs 相对实际值取不同系数（以及缺值落 30000 的极端）；段边界随时长挪动，段数/主题集合可能随之变化。下表统计主题集合相对基线（×1.0）变了几关、各增/减几个主题、浪费字节（预测了基线实际没用的）与漏预测字节（基线实际没预测到的）。

| 时长系数 | 关数 | 主题集合变化关数 | 变化率 | 新增主题合计 | 移除主题合计 | 浪费字节 | 漏预测字节 |
|---|---|---|---|---|---|---|---|
${s.durationSensitivity.factors.map((f) => `| ×${f.factor} | ${f.levels} | ${f.changed} | ${(f.changedRate * 100).toFixed(1)}% | ${f.addedTotal} | ${f.removedTotal} | ${f.wasteBytes}B | ${f.missingBytes}B |`).join('\n')}
| 缺值落 30000 | ${s.durationSensitivity.missing.levels} | ${s.durationSensitivity.missing.changed} | ${(s.durationSensitivity.missing.changedRate * 100).toFixed(1)}% | ${s.durationSensitivity.missing.addedTotal} | ${s.durationSensitivity.missing.removedTotal} | ${s.durationSensitivity.missing.wasteBytes}B | ${s.durationSensitivity.missing.missingBytes}B |

- 取值口径对齐：Composer 预取只信入库 song.durationMs（缺省 30000），与 Drop 侧 song.durationMs || video.durationMs || 30000 同一优先级；不再用本地 fileDurMs 估算顶替 Drop 看不到的时长。
- 预测记录带 predictedDurationMs 便于线上对照；进纸墙后改歌词 / 拖句 / 重新切段导致主题漂移，预取那包计入 wastedBytes 观测，不做二次预取。
`
  await writeFile(join(ROOT, 'docs/research/theme-predict-stats.md'), md)
  console.log('\n已写 docs/research/theme-predict-stats.md / .json')
}
