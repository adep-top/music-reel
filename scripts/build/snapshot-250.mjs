#!/usr/bin/env bun
// 250 关离线排布一致性快照（H17 / v3.69 / P2-48）。
//
// 口径（与历史 output/bench/snapshot.mjs 同一支，正式化入库）：
//   - 250 关全部为「程序合成句」：40 条主题词 × 3 档节拍（52 拍/30s/90 例、120 拍/70s/80 例、
//     312 拍/180s/80 例 = 250 例），seed = k+1，句数 nLines = 4 + k%4；不代表真实歌词分布。
//   - 对每关跑 `buildDropData`（mdPlan）+ `buildLevel`（level.js），把 T0/T1/loop/hits/secs/
//     stickers/decals 抽成确定性快照；与 H17 的关系：H17 要求「任何建台提速不得以排布质量为代价」，
//     排布一致性必须用本脚本复算比对基线逐字段一致，不能只用「web/src / public 零 diff」佐证。
//   - 基线文件 `output/bench/snapshot-baseline.json`（output/ 已 gitignore，随产物不入库）；
//     整文件 sha256 记录在基线旁，脚本默认只读校验，不一致时逐字段打印差异，不静默覆盖。
//
// 确定性口径（P2-48 返工修正）：
//   - `buildLevel` 的 `plan.deadlineMs` 是 wall-clock 硬时间预算：慢一拍就可能提前停在更少的版本，
//     同一曲子在不同机器 / 不同负载下 `used` 会漂移。实测 #243（312 拍）：带预算在 4/6 与 5/6
//     之间漂移（violations 5↔4，decal x 移动 36px）；基线 `-35.997` 是「跑满 tries」的结果。
//     所以 H17 门禁默认把时间预算排除（`data.plan.deadlineMs = 0`），只钉排布搜索结果，保留
//     `tries` / `staleStop` 语义；wall-clock 快慢不再影响快照内容。
//   - `--production-budget` 是信息模式（退出 0、不参与断言）：保留 mdPlan 真实预算，逐关记录
//     `used/tries/buildMs/violations`，汇总「`used < tries` 的关数 / 关号 / 其中与基线不同的关号」，
//     作为产品侧「长曲 deadline 会不会掉排布」的观测口。
//
// 用法：
//   bun run marble:snapshot                    # 确定性只读校验：复算 250 关（deadlineMs=0），sha256 + 逐字段比对基线
//   bun run marble:snapshot --write            # 显式更新基线（写前打印 当前 sha / 新 sha / 差异关数）
//   bun run marble:snapshot --production-budget# 信息模式：保留真实预算，汇总 used<tries 与基线漂移，退出 0
//   bun run marble:snapshot --baseline <path> [--out <path>]
import { writeFile, readFile } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const levelMod = await import(join(ROOT, 'public/marble-drop/js/level.js'))
const mdPlan = await import(join(ROOT, 'web/src/render/mdPlan.js'))
const { buildLevel } = levelMod
const { buildDropData } = mdPlan

const index = JSON.parse(await readFile(join(ROOT, 'public/marble-drop/icons/index.json'), 'utf8'))
const themes = index.themes || {}
const manifest = {}
for (const [t, th] of Object.entries(themes)) manifest[t] = th.icons.map((i) => ({ file: i.file, w: i.w, h: i.h }))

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

function snapshotLevel(lv, beats) {
  return {
    beats,
    T0: lv.T0, T1: lv.T1, loop: !!lv.loop,
    hits: lv.hits.map((h) => ({ t: +h.t.toFixed(4), x: +h.x.toFixed(4), y: +h.y.toFixed(4), prop: h.prop, sec: h.sec })),
    secs: lv.secs.map((s) => ({ k: s.k, t0: +s.t0.toFixed(4), n: s.n, stickers: s.stickers })),
    stickers: lv.stickers.map((s) => ({ file: s.file, x: +s.x.toFixed(4), y: +s.y.toFixed(4), r: +s.r.toFixed(4) })),
    decals: lv.decals.map((d) => ({ text: d.text, x: +d.x.toFixed(4), y: +d.y.toFixed(4), size: +d.size.toFixed(4) })),
  }
}

// productionBudget=false（默认 H17 门禁）：剔除 wall-clock 预算，快照只钉排布搜索结果；
// productionBudget=true（信息模式）：保留 mdPlan 真实 deadlineMs，记录 build 预算使用情况。
async function buildSnapshot(productionBudget) {
  const snap = []
  const stats = []
  let skipped = 0
  let idx = -1
  for (const cfg of BEAT_CONFIG) {
    for (let k = 0; k < cfg.samples; k++) {
      idx++
      const seed = k + 1
      const nLines = 4 + (k % 4)
      const lines = []
      const usedIdx = new Set()
      for (let li = 0; li < nLines; li++) {
        let i2 = (k * 3 + li * 7) % POOL.length
        while (usedIdx.has(i2)) i2 = (i2 + 1) % POOL.length
        usedIdx.add(i2)
        const [, text] = POOL[i2]
        lines.push({ startMs: Math.round((cfg.durMs / nLines) * li), text })
      }
      const rhythm = synthRhythm(cfg.beats, cfg.durMs)
      let data, lv
      try {
        data = buildDropData({ title: '统计样本', lines, rhythm, durationMs: cfg.durMs, seed: 1 })
        for (const sec of data.plan.sections) if (typeof sec.prop === 'string' && sec.prop.startsWith('pic:')) sec.prop = 'note'
        if (!productionBudget) data.plan.deadlineMs = 0 // 确定性口径：时间预算出局（见文件头注释）
        lv = buildLevel(data.plan, data.beats, manifest, data.lyrics, null)
      } catch (e) {
        skipped++
        continue
      }
      snap.push(snapshotLevel(lv, cfg.beats))
      if (productionBudget) {
        const b = lv.build || {}
        stats.push({
          idx, beats: cfg.beats,
          used: b.used ?? null, tries: b.tries ?? null,
          buildMs: b.ms ?? null, violations: lv.violations ?? null,
        })
      }
    }
  }
  return { skipped, snap, stats }
}

// 逐字段比对：返回差异条目列表（level 序号、字段、旧值、新值；hits/secs/stickers/decals 定位到第几条）。
const SCALAR_FIELDS = ['beats', 'T0', 'T1', 'loop']
const ARRAY_FIELDS = ['hits', 'secs', 'stickers', 'decals']
function diffLevels(oldLv, newLv) {
  const diffs = []
  for (const f of SCALAR_FIELDS) {
    if (JSON.stringify(oldLv?.[f]) !== JSON.stringify(newLv?.[f])) {
      diffs.push({ field: f, index: null, old: oldLv?.[f], new: newLv?.[f] })
    }
  }
  for (const f of ARRAY_FIELDS) {
    const a = oldLv?.[f] || []
    const b = newLv?.[f] || []
    if (a.length !== b.length) {
      diffs.push({ field: `${f}.length`, index: null, old: a.length, new: b.length })
    }
    const n = Math.min(a.length, b.length)
    for (let i = 0; i < n; i++) {
      if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) {
        diffs.push({ field: f, index: i, old: a[i], new: b[i] })
      }
    }
  }
  return diffs
}

function sha256Of(obj) {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex')
}

const argv = process.argv.slice(2)
const writeBaseline = argv.includes('--write')
const productionBudget = argv.includes('--production-budget')
// 路径参数按当前工作目录解析（绝对路径原样；相对路径 resolve(process.cwd(), ...)），
// 不沿用旧脚本「相对仓库根」解析导致 /tmp/x 被拼成 <repo>/tmp/x 的坑。
const opt = (flag, fallback) => {
  const i = argv.indexOf(flag)
  if (i < 0 || !argv[i + 1]) return fallback
  return resolve(argv[i + 1])
}
const baselinePath = opt('--baseline', join(ROOT, 'output/bench/snapshot-baseline.json'))
const outPath = opt('--out', baselinePath)

const t0 = Date.now()
const fresh = await buildSnapshot(productionBudget)
const freshMs = Date.now() - t0

let baseline = null
try {
  baseline = JSON.parse(await readFile(baselinePath, 'utf8'))
} catch {
  baseline = null
}

const freshSha = sha256Of({ skipped: fresh.skipped, snap: fresh.snap })
console.log(`复算完成：${fresh.snap.length} 关，skipped ${fresh.skipped}，耗时 ${freshMs}ms${productionBudget ? '（--production-budget 信息模式，保留真实 deadline 预算）' : '（确定性口径：deadlineMs=0）'}`)

if (!baseline) {
  console.error(`✗ 基线不存在：${baselinePath}`)
  process.exit(2)
}
const baselineSha = sha256Of({ skipped: baseline.skipped, snap: baseline.snap || [] })
console.log(`基线 sha256：${baselineSha}`)
console.log(`复算 sha256：${freshSha}`)

// 生产预算信息模式：只观测、不参与断言、退出 0。
if (productionBudget) {
  const oldSnap = baseline.snap || []
  const stoppedEarly = fresh.stats.filter((s) => s.used != null && s.tries != null && s.used < s.tries)
  const drifted = []
  for (const s of stoppedEarly) {
    const diffs = diffLevels(oldSnap[s.idx], fresh.snap[s.idx])
    if (diffs.length) drifted.push({ ...s, diffs: diffs.length })
  }
  const ms = fresh.stats.map((s) => s.buildMs ?? 0).sort((a, b) => a - b)
  const medMs = ms.length ? ms[Math.floor(ms.length / 2)] : 0
  console.log(`\n━━━ 生产预算观测（--production-budget，信息模式不报错）━━━`)
  console.log(`used < tries 的关数：${stoppedEarly.length} / ${fresh.stats.length}（关号 ${stoppedEarly.map((s) => s.idx).join(', ') || '无'}）`)
  console.log(`其中与基线排布不同的关数：${drifted.length}（关号 ${drifted.map((s) => s.idx).join(', ') || '无'}）`)
  for (const s of stoppedEarly) {
    const diffs = diffLevels(oldSnap[s.idx], fresh.snap[s.idx]).length
    console.log(`  - 关 #${s.idx}（${s.beats} 拍）：used=${s.used}/${s.tries} buildMs=${s.buildMs} violations=${s.violations} 与基线差异=${diffs} 字段`)
  }
  console.log(`buildMs：中位 ${medMs}ms，最大 ${ms[ms.length - 1] ?? 0}ms`)
  process.exit(0)
}

if (baselineSha === freshSha && baseline.skipped === fresh.skipped) {
  console.log(`✓ 快照与基线逐字段一致（${fresh.snap.length} 关，skipped ${fresh.skipped}）`)
  process.exit(0)
}

// 不一致：逐字段打印差异。
const diffLevelsList = []
let diffFieldCount = 0
if (baseline.skipped !== fresh.skipped) {
  console.log(`✗ skipped 不一致：基线 ${baseline.skipped} / 复算 ${fresh.skipped}`)
  diffFieldCount++
}
const oldSnap = baseline.snap || []
const newSnap = fresh.snap
if (oldSnap.length !== newSnap.length) {
  console.log(`✗ 关数不一致：基线 ${oldSnap.length} / 复算 ${newSnap.length}`)
  diffFieldCount++
}
const n = Math.min(oldSnap.length, newSnap.length)
for (let i = 0; i < n; i++) {
  const diffs = diffLevels(oldSnap[i], newSnap[i])
  if (diffs.length) {
    diffLevelsList.push(i)
    console.log(`\n关 #${i}（beats=${newSnap[i].beats ?? oldSnap[i]?.beats}）${diffs.length} 处差异：`)
    for (const d of diffs) {
      const loc = d.index == null ? d.field : `${d.field}[${d.index}]`
      console.log(`  - ${loc}: 旧=${JSON.stringify(d.old)} → 新=${JSON.stringify(d.new)}`)
      diffFieldCount++
    }
  }
}

console.log(`\n━━━ 汇总 ━━━`)
console.log(`差异关数：${diffLevelsList.length}（关 #${diffLevelsList.slice(0, 20).join(', ')}${diffLevelsList.length > 20 ? ' …' : ''}）`)
console.log(`差异字段计数：${diffFieldCount}`)

if (writeBaseline) {
  console.log(`\n将覆盖基线：当前 sha ${baselineSha} / 新 sha ${freshSha} / 差异关数 ${diffLevelsList.length}`)
  await writeFile(outPath, JSON.stringify({ skipped: fresh.skipped, snap: fresh.snap }))
  console.log(`✓ 已写入基线：${outPath}`)
} else {
  console.error(`\n✗ 快照与基线不一致（未带 --write，未覆盖基线；确认排布变化后再 bun run marble:snapshot --write）`)
  process.exit(1)
}
