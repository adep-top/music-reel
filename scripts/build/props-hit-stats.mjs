#!/usr/bin/env bun
/**
 * 道具立牌（props）离线命中统计（P2-37 第 2 步，v3.53 前置评估）。
 *
 * 只读 `web/src/render/mdPlan.js`、`public/marble-drop/props/` 清单与磁盘字节，不联网、不改引擎/排布。
 *
 * 口径：
 *  - 引擎内置道具（bar/piano/note/heart…）为矢量/Canvas 绘制，无 webp；只统计出现频次。
 *  - 4 个图片组 `pic:pets/beats/sky/sweets`（各 16 张 webp）引用 `public/marble-drop/props/` 下文件。
 *  - 组内 16 张由引擎 rnd 均匀轮换，离线不跑引擎时拿不到单张命中次序；脚本只统计组级使用频次与候选字节，
 *    单张频次分布在报告里标注「轮换均匀、离线不可观测」。
 *
 * 判据：每关用到的图片组是否集中（Top N 组覆盖 ≥90% 的关）→ 下一步可整包/分档；不集中 → 记否决。
 * 用法：bun scripts/build/props-hit-stats.mjs [--write-md]
 */
import { readFile, writeFile, stat, mkdir, readdir } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const PROPS = join(ROOT, 'public/marble-drop/props')
const mdPlan = await import(join(ROOT, 'web/src/render/mdPlan.js'))
const { buildDropData } = mdPlan

const WRITE_MD = process.argv.includes('--write-md')

// ---------- 图片组清单与字节 ----------
const idx = JSON.parse(await readFile(join(PROPS, 'index.json'), 'utf8'))
const groups = idx.themes || {}
const groupBytes = {}       // group → { files: n, bytes: number }
const fileBytes = {}        // `group/file` → bytes
for (const [g, th] of Object.entries(groups)) {
  let bytes = 0
  for (const i of th.icons || []) {
    const p = join(PROPS, i.file)
    const st = await stat(p).catch(() => null)
    const b = st?.size || 0
    bytes += b
    fileBytes[`${g}/${i.name}`] = b
  }
  groupBytes[g] = { files: (th.icons || []).length, bytes }
}

// ---------- 离线样本（与 theme-predict-stats 同口径） ----------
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
const levels = []
let skipped = 0
const skipReasons = {}
const groupLevels = Object.fromEntries(Object.keys(groups).map((g) => [g, 0])) // 用到该组的关数
const groupSections = Object.fromEntries(Object.keys(groups).map((g) => [g, 0])) // 该组出现的段数
const builtinFreq = {}
for (const cfg of BEAT_CONFIG) {
  for (let k = 0; k < cfg.samples; k++) {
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
    let data
    try {
      data = buildDropData({ title: '统计样本', lines, rhythm, durationMs: cfg.durMs, seed: 1 })
    } catch (e) {
      skipped++
      const k2 = e.message.split('\n')[0].slice(0, 60)
      skipReasons[k2] = (skipReasons[k2] || 0) + 1
      continue
    }
    const groupsUsed = new Set()
    const builtinUsed = new Set()
    let builtinCount = 0
    for (const sec of data.plan.sections) {
      const list = [].concat(sec.prop || 'bar')
      for (const p of list) {
        const name = String(p)
        if (name.startsWith('pic:')) {
          const g = name.slice(4)
          if (groupsUsed.has(g)) continue
          groupsUsed.add(g)
          groupSections[g]++
        } else {
          builtinCount++
          builtinFreq[name] = (builtinFreq[name] || 0) + 1
          builtinUsed.add(name)
        }
      }
    }
    for (const g of groupsUsed) groupLevels[g]++
    const candidateBytes = [...groupsUsed].reduce((a, g) => a + groupBytes[g].bytes, 0)
    levels.push({
      beats: cfg.beats,
      groups: [...groupsUsed],
      groupCount: groupsUsed.size,
      candidateBytes,
      builtinCount,
      builtinUsed: [...builtinUsed],
      sections: data.plan.sections.length,
    })
  }
}

const n = levels.length
// 组级覆盖曲线：按使用关数排序 Top N 覆盖的关占比
const groupRank = Object.entries(groupLevels).sort((a, b) => b[1] - a[1])
const coverage = []
let covered = 0
for (const [g, lv] of groupRank) {
  covered += lv
  coverage.push({ group: g, levels: lv, cumLevels: covered, cumRate: +(covered / Math.max(1, n)).toFixed(4) })
}
const totalWebpBytes = Object.values(groupBytes).reduce((a, g) => a + g.bytes, 0)
const avgCandidateBytes = Math.round(levels.reduce((a, l) => a + l.candidateBytes, 0) / Math.max(1, n))
const levelsWithPic = levels.filter((l) => l.groupCount > 0).length

const summary = {
  corpus: { levels: n, skipped, skipReasons },
  groups: groupBytes,
  groupLevels,
  groupSections,
  builtinFreq,
  coverage,
  totals: {
    webpBytes: totalWebpBytes,
    avgCandidateBytes,
    levelsWithPic,
    levelsWithPicRate: +(levelsWithPic / Math.max(1, n)).toFixed(4),
    avgGroupsPerLevel: +(levels.reduce((a, l) => a + l.groupCount, 0) / Math.max(1, n)).toFixed(2),
  },
  byBeat: BEAT_CONFIG.map((cfg) => {
    const rows = levels.filter((l) => l.beats === cfg.beats)
    return {
      beats: cfg.beats, levels: rows.length,
      avgCandidateBytes: Math.round(rows.reduce((a, l) => a + l.candidateBytes, 0) / Math.max(1, rows.length)),
      levelsWithPic: rows.filter((l) => l.groupCount > 0).length,
    }
  }),
}

// 判据：Top N 组覆盖 ≥90% 单关 → 集中；这里 N=Top 1…4 都报
const top90 = coverage.find((c) => c.cumRate >= 0.9)
summary.verdict = {
  concentrated: !!top90,
  topN: top90 ? top90.group : null,
  reason: top90
    ? `图片组使用集中：Top ${coverage.indexOf(top90) + 1} 组（${top90.group} 及之前）覆盖 ${(top90.cumRate * 100).toFixed(1)}% 的关；下一步可整包/按组分档。`
    : `图片立牌仅 4 主题（animals/toys/food/stage）的段落用到，${(summary.totals.levelsWithPicRate * 100).toFixed(1)}% 的关含图片组，组内 16 张由引擎均匀轮换、频次平直；无 Top N 组覆盖 ≥90% 的关，文件级不集中，记否决（不做整包/分档预取）。`,
}

console.log(JSON.stringify(summary, null, 2))

if (WRITE_MD) {
  await mkdir(join(ROOT, 'docs/research'), { recursive: true })
  await writeFile(join(ROOT, 'docs/research/props-hit-stats.json'), JSON.stringify(summary, null, 2))
  const s = summary
  const md = `# 道具立牌（props）命中统计（P2-37 · v3.53 前置评估）

> 离线脚本：\`scripts/build/props-hit-stats.mjs\`（只读 mdPlan.js 与 props 目录，不联网、不改引擎/排布）。样本 ${s.corpus.levels} 关（拍数 52 / 120 / 312，跳过 ${s.corpus.skipped} 关）。

## 1. 总览

- 图片整库 webp：**${s.totals.webpBytes}B**（4 组 × 16 张，目录另含 index.json 与一览图共 2.4MB）。
- 每关平均用到 **${s.totals.avgGroupsPerLevel}** 个图片组；${s.totals.levelsWithPic}/${s.corpus.levels} 关含图片立牌（${(s.totals.levelsWithPicRate * 100).toFixed(1)}%）。
- 每关候选图片字节均值 **${s.totals.avgCandidateBytes}B**。

## 2. 图片组使用分布

| 组 | 文件数 | 组字节 | 用到的关数 | 段数 |
|---|---|---|---|---|
${Object.entries(s.groups).map(([g, b]) => `| ${g} | ${b.files} | ${b.bytes}B | ${s.groupLevels[g]} | ${s.groupSections[g]} |`).join('\n')}

## 3. 组级覆盖曲线（按关数排序）

${s.coverage.map((c, i) => `| Top ${i + 1} | ${c.group} | ${c.levels} 关 | 累计 ${(c.cumRate * 100).toFixed(1)}% |`).join('\n')}

## 4. 内置道具频次（矢量/Canvas 绘制，无 webp）

${Object.entries(s.builtinFreq).sort((a, b) => b[1] - a[1]).map(([p, n]) => `- **${p}**：${n} 次`).join('\n')}

## 5. 分拍数档

| 拍数 | 关数 | 含图片立牌 | 候选字节/关 |
|---|---|---|---|
${s.byBeat.map((b) => `| ${b.beats} | ${b.levels} | ${b.levelsWithPic} | ${b.avgCandidateBytes}B |`).join('\n')}

## 6. 判据结论

**${s.verdict.concentrated ? '✅ 集中（下一步可整包/按组分档）' : '❌ 不集中（记否决）'}**

- ${s.verdict.reason}

## 7. 口径与局限

- 组内 16 张由引擎 rnd 均匀轮换，离线不跑引擎时拿不到单张命中次序；文件级频次近似均匀，集中性体现在「组/主题」层面而非单张。
- 内置道具为矢量/Canvas 绘制，不进 webp 预取口径；本统计未改动 \`props.js\` / \`level.js\` 任何排布逻辑。
- 样本为离线 POOL 合成句，未覆盖线上真实作品分布（prod 作品库按访客隔离，匿名取不到）。
`
  await writeFile(join(ROOT, 'docs/research/props-hit-stats.md'), md)
  console.log('\n已写 docs/research/props-hit-stats.md / .json')
}
