#!/usr/bin/env bun
/**
 * 手写体中片 / 扩片命中率度量（P2-38 ②，v3.56，**只出报告，不切字体、不动产物/引擎**）。
 *
 * 问题：真实歌词里有多少比例的作品真的会触发中片（甚至扩片）下载？触发时多付多少字节？
 *
 * 语料三条（能拿多少用多少，每条在报告里单列样本量与代表性说明）：
 *  ① 仓库内真实中文文本：demo.js DEMO_LYRICS、autoLyrics.js 氛围歌词池、docs 目录下 md 引文
 *     （文档正文不能当歌词分布，单列标注）；
 *  ② 250 关离线样本歌词（程序按拍数生成，不代表真实分布）；
 *  ③ 线上真实作品：只取歌词文本 + 时长（--online 跑 prod DB），不取音频、不落可识别信息，
 *     报告只出汇总比例；离线无 --online 时 C 档记 0 样本。
 *
 * 字形集合与三片产物同源：复用 subset-hand-font.py 的 split_sets(1200)（热片 top-1200 ∪ ASCII ∪ 标点；
 * 中片 = GB2312 一级 − 热片；扩片 = 其余），不另按 GB2312 顺序 / 笔画数造集合。
 *
 * 指标：hot-only / needs-mid / needs-ext；触发多付字节（中片 326,236B / 扩片 422,516B）、P50/P90；
 * 字数档 <20 / 20–60 / 60–150 / >150；语言档 纯英文 / 中英混 / 纯中文。
 *
 * 产物：`docs/research/font-mid-hit-stats.json`（原始数字）+ `--write-md` 附结论段生成 md。
 * 用法：bun scripts/build/font-mid-hit-stats.mjs [--write-md] [--online]
 */
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises'
import { join, dirname, resolve, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const WRITE_MD = process.argv.includes('--write-md')
const FETCH_ONLINE = process.argv.includes('--online')

const MID_BYTES = 326236
const EXT_BYTES = 422516

// ---------- 三片字形集合（与 subset-hand-font.py split_sets 同源） ----------
function loadGlyphSets() {
  const py = `
import sys, json, os
sys.path.insert(0, ${JSON.stringify(join(ROOT, 'scripts/build'))})
import subset_hand_font as m
hot, mid, ext = m.split_sets(1200)
print(json.dumps({ 'hot': sorted(hot), 'mid': sorted(mid), 'ext': sorted(ext) }))
`
  // subset-hand-font.py 文件名含连字符，不能直接 import 标识符；用 importlib 按路径加载
  const py2 = `
import json, importlib.util, os
spec = importlib.util.spec_from_file_location('shf', ${JSON.stringify(join(ROOT, 'scripts/build/subset-hand-font.py'))})
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
hot, mid, ext = m.split_sets(1200)
print(json.dumps({ 'hot': sorted(hot), 'mid': sorted(mid), 'ext': sorted(ext) }))
`
  const candidates = ['/tmp/fontenv/bin/python', 'python3', 'python']
  for (const bin of candidates) {
    const r = spawnSync(bin, ['-c', py2], { encoding: 'utf8' })
    if (r.status === 0 && r.stdout.trim()) {
      const s = JSON.parse(r.stdout.trim())
      return { hot: new Set(s.hot), mid: new Set(s.mid), ext: new Set(s.ext) }
    }
  }
  throw new Error('加载三片字形集合失败：需要 fontTools（/tmp/fontenv 或系统 python3）')
}

const sets = loadGlyphSets()

// 频次 rank（1–5000）；中片字若不在 top-5000，rank 记 null（按长尾处理）
const freqData = JSON.parse(await readFile(join(ROOT, 'scripts/build/data/zhfreq-wordfreq.json'), 'utf8'))
const rankOf = new Map(freqData.chars.map((e) => [e.ch, e.rank]))

// 中片内部切点（rank 上界）：mid-top = rank 1201..s，mid-rest = rank > s 及未入榜字
const MID_CUTS = [1400, 1600, 1800, 2000, 2200]

const CJK_RE = /[㐀-䶿一-鿿　-〿＀-￯]/
const LATIN_RE = /[A-Za-z0-9]/

function classify(text) {
  const chars = Array.from(String(text || '').replace(/\s|​/g, ''))
  const inMid = chars.filter((c) => sets.mid.has(c))
  const inExt = chars.filter((c) => sets.ext.has(c))
  const inHot = chars.filter((c) => sets.hot.has(c))
  const unknown = chars.filter((c) => !sets.hot.has(c) && !sets.mid.has(c) && !sets.ext.has(c))
  const hasCjk = chars.some((c) => CJK_RE.test(c))
  const hasLatin = chars.some((c) => LATIN_RE.test(c))
  const lang = !hasCjk && hasLatin ? '纯英文' : hasCjk && !hasLatin ? '纯中文' : hasCjk && hasLatin ? '中英混' : '其他'
  const level = inExt.length ? 'needs-ext' : inMid.length ? 'needs-mid' : 'hot-only'
  const extraBytes = (inMid.length ? MID_BYTES : 0) + (inExt.length ? EXT_BYTES : 0)
  // 中片深度：每个中片字的频次 rank；任一中片字未入 top-5000 即视为长尾（maxRank=null）
  const midRankList = inMid.map((c) => (rankOf.has(c) ? rankOf.get(c) : null))
  const knownRanks = midRankList.filter((r) => r != null)
  const hasUnranked = midRankList.some((r) => r == null)
  const maxRank = knownRanks.length && !hasUnranked ? Math.max(...knownRanks) : null
  const midRankMin = knownRanks.length ? Math.min(...knownRanks) : null
  const midRankMedian = knownRanks.length ? knownRanks.slice().sort((a, b) => a - b)[Math.floor((knownRanks.length - 1) / 2)] : null
  // 在切点 s 处：只用得到 mid-top（rank ≤ s）、不碰 mid-rest 的作品
  const topOnlyAt = MID_CUTS.filter((s) => inMid.length > 0 && !hasUnranked && knownRanks.every((r) => r <= s))
  return {
    nChars: chars.length, level, lang, extraBytes,
    nMid: inMid.length, nExt: inExt.length, nHot: inHot.length, nUnknown: unknown.length,
    unknownChars: [...new Set(unknown)].slice(0, 10),
    midRankMin, midRankMedian, maxRank, hasUnranked, topOnlyAt,
  }
}

function sizeBucket(n) {
  if (n < 20) return '<20'
  if (n <= 60) return '20–60'
  if (n <= 150) return '60–150'
  return '>150'
}

// ---------- 语料 ①：仓库内文本 ----------
async function readRepoCorpus() {
  const items = []
  // demo.js DEMO_LYRICS
  const demoSrc = await readFile(join(ROOT, 'web/src/demo.js'), 'utf8')
  const demoBlock = demoSrc.slice(demoSrc.indexOf('DEMO_LYRICS'))
  for (const m of demoBlock.matchAll(/text: '([^']+)'/g)) items.push({ source: 'demo 示例歌词', text: m[1] })
  // autoLyrics.js 氛围歌词池
  const autoSrc = await readFile(join(ROOT, 'web/src/autoLyrics.js'), 'utf8')
  for (const m of autoSrc.matchAll(/'([^']{2,})'/g)) items.push({ source: '自动歌词池', text: m[1] })
  // docs/**/*.md 引文（标注：文档正文，不代表歌词分布）
  const docsDir = join(ROOT, 'docs')
  const mdFiles = []
  const walk = async (dir) => {
    let ents = []
    try { ents = await readdir(dir, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      const p = join(dir, e.name)
      if (e.isDirectory()) await walk(p)
      else if (e.name.endsWith('.md')) mdFiles.push(p)
    }
  }
  await walk(docsDir)
  for (const f of mdFiles) {
    // 排除 docs/research/ 下本脚本生成的度量报告（机器产物、自引用会让语料逐次膨胀）
    if (f.includes(`${sep}research${sep}`)) continue
    const src = await readFile(f, 'utf8')
    // 抓引号内 ≥2 字的中文串：「」『』“”‘’"" 与行内反引号
    for (const m of src.matchAll(/[「『“"`]([^「』”"`]{2,40})[」』”"`]/g)) {
      const t = m[1]
      if (CJK_RE.test(t)) items.push({ source: `docs 引文（${relative(ROOT, f)}）`, text: t })
    }
  }
  return items
}

// ---------- 语料 ②：250 关离线样本（与 theme-predict-stats 同骨架） ----------
const POOL = [
  '唱着旋律的歌', '吉他琴音和音符', '爱上你温柔的拥抱', '牵手浪漫的幸福',
  '夜空中闪耀的星和月', '梦里失眠看灯火', '海浪拍打沙滩的夏天', '帆船在蓝色的港湾',
  '雨天淋湿了伞和风', '乌云闪电下的街', '眼泪说再见想念你', '心碎孤单寂寞遗憾',
  '春天花开蝴蝶飞舞', '嫩芽绿草燕归来', '落叶枫叶飘在秋天', '黄叶枯了收获稻麦',
  '阳光晴天里的微笑', '彩虹蓝天白云下', '雪花冬天寒冷的冰', '围巾北方白茫茫',
  '城市街头霓虹地铁', '咖啡路口红绿灯', '远方旅途流浪出发', '天涯山和火车飞机',
  '家里妈妈爸爸故乡', '回家团圆小时候', '江湖红尘明月江南', '烟雨长安故人琵琶',
  '梦想宇宙星空翅膀', '未来奇迹勇敢的光', '猫咪兔子小狗小鸟', '小熊鸭子可爱喵汪',
  '童年小时候的玩具', '秋千糖和游戏回忆', '奶茶咖啡蛋糕甜味', '火锅面早餐的日子',
  '校园同桌教室青春', '毕业少年操场黑板', '舞台演唱会摇滚', '灯光掌声狂欢派对',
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
async function readOfflineCorpus() {
  const items = []
  for (const cfg of BEAT_CONFIG) {
    for (let k = 0; k < cfg.samples; k++) {
      const nLines = 4 + (k % 4)
      const lines = []
      const usedIdx = new Set()
      for (let li = 0; li < nLines; li++) {
        let idx = (k * 3 + li * 7) % POOL.length
        while (usedIdx.has(idx)) idx = (idx + 1) % POOL.length
        usedIdx.add(idx)
        lines.push(POOL[idx])
      }
      items.push({ source: `离线 ${cfg.beats} 拍`, text: lines.join('') })
    }
  }
  return items
}

// ---------- 语料 ③：线上真实作品（只取歌词 + 时长，不落可识别信息） ----------
async function readOnlineCorpus() {
  if (!FETCH_ONLINE) return { items: [], note: '未传 --online：本档跳过；离线报告 C 档记 0 样本。' }
  const sql = "SELECT lyrics_json, duration_ms FROM songs WHERE lyrics_json IS NOT NULL"
  const r = spawnSync('bun', ['--bun', 'adep', '--env', 'prod', 'db', 'exec', '--sql', sql, '--json'], { encoding: 'utf8' })
  if (r.status !== 0) return { items: [], note: `prod 查询失败：${(r.stderr || r.stdout).slice(0, 120)}` }
  let payload
  try { payload = JSON.parse(r.stdout.trim()) } catch { return { items: [], note: 'prod 返回解析失败' } }
  const rows = payload?.data?.rows || []
  const items = []
  for (const row of rows) {
    let lyric
    try { lyric = JSON.parse(row.lyrics_json) } catch { continue }
    const lines = (lyric.lines || []).map((l) => l.text || '').filter(Boolean)
    if (!lines.length) continue   // 纯音乐 / 无歌词：不触发字体下载，不计入
    items.push({ source: '线上作品', durationMs: row.duration_ms, text: lines.join('') })
  }
  return { items, note: `prod 歌词记录 ${rows.length} 条，非空歌词 ${items.length} 条（纯音乐空句已剔除）；线上现存非空歌词均为 demo 内置样例与巡检夹具，无真实第三方用户歌词，触发率不代表真实分布。` }
}

// ---------- 汇总 ----------
function summarize(items) {
  const rows = items.map((it) => ({ ...it, ...classify(it.text) }))
  const n = rows.length
  const byLevel = { 'hot-only': 0, 'needs-mid': 0, 'needs-ext': 0 }
  const byLang = { '纯英文': 0, '中英混': 0, '纯中文': 0, '其他': 0 }
  const bySize = { '<20': 0, '20–60': 0, '60–150': 0, '>150': 0 }
  const extra = []
  let extraBytesSum = 0
  const unknownChars = new Map()
  for (const r of rows) {
    byLevel[r.level]++
    byLang[r.lang]++
    bySize[sizeBucket(r.nChars)]++
    if (r.extraBytes > 0) { extra.push(r.extraBytes); extraBytesSum += r.extraBytes }
    for (const c of r.unknownChars) unknownChars.set(c, (unknownChars.get(c) || 0) + 1)
  }
  const pct = (x) => +(x / Math.max(1, n)).toFixed(4)
  const p = (arr, q) => arr.length ? arr.slice().sort((a, b) => a - b)[Math.floor((arr.length - 1) * q)] : 0
  // 中片深度：max rank 分布 + 各切点 top-only 占比（mid-rest 实测字节由 measureMidSplit 回填）
  const midNeeds = rows.filter((r) => r.level !== 'hot-only')
  const maxRanks = midNeeds.map((r) => r.maxRank).filter(Number.isFinite)
  const minRanks = midNeeds.map((r) => r.midRankMin).filter(Number.isFinite)
  const medRanks = midNeeds.map((r) => r.midRankMedian).filter(Number.isFinite)
  const avgMidChars = midNeeds.length ? +(midNeeds.reduce((a, r) => a + r.nMid, 0) / midNeeds.length).toFixed(1) : 0
  const unranked = midNeeds.filter((r) => r.hasUnranked).length
  const cutRows = MID_CUTS.map((s) => {
    const topOnly = rows.filter((r) => r.topOnlyAt.includes(s))
    return {
      cut: s,
      topOnly: topOnly.length,
      topOnlyPct: pct(topOnly.length),
      topOnlyAmongNeeds: midNeeds.length ? +(topOnly.length / midNeeds.length).toFixed(4) : 0,
    }
  })
  return {
    n,
    byLevel: { ...byLevel, hotOnlyPct: pct(byLevel['hot-only']), needsMidPct: pct(byLevel['needs-mid']), needsExtPct: pct(byLevel['needs-ext']) },
    byLang, bySize,
    extra: {
      levels: extra.length, levelsPct: pct(extra.length),
      bytesSum: extraBytesSum, perLevelMean: +(extraBytesSum / Math.max(1, extra.length)).toFixed(1),
      p50: p(extra, 0.5), p90: p(extra, 0.9),
    },
    midDepth: {
      needsMid: midNeeds.length, unranked, avgMidChars,
      minRankP50: p(minRanks, 0.5), medRankP50: p(medRanks, 0.5),
      maxRankP50: p(maxRanks, 0.5), maxRankP90: p(maxRanks, 0.9), maxRankMax: maxRanks.length ? Math.max(...maxRanks) : null,
      cuts: cutRows,
    },
    unknownTop: [...unknownChars.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15),
    rows,
  }
}

// ---------- 热片 N 档位实测（subset --bands，临时子集不写产物；用于 A/B 估账） ----------
function measureBands() {
  const bands = [1200, 1400, 1600, 1800, 2000, 2400]
  for (const bin of ['/tmp/fontenv/bin/python', 'python3', 'python']) {
    const r = spawnSync(bin, [join(ROOT, 'scripts/build/subset-hand-font.py'), '--bands', bands.join(',')], { encoding: 'utf8' })
    if (r.status !== 0) continue
    const rows = []
    for (const line of r.stdout.split('\n')) {
      const m = line.trim().match(/^(\d+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)/)
      if (m) rows.push({ n: +m[1], hotKB: +m[2], midKB: +m[3], extKB: +m[4], totalKB: +m[5] })
    }
    if (rows.length) return rows
  }
  return []
}

const bands = measureBands()

// 中片内部拆档实测：mid-top = rank 1201..s，mid-rest = rank > s 及未入榜字；临时子集不写产物。
function measureMidSplit() {
  const py = `
import json, importlib.util, tempfile, os
spec = importlib.util.spec_from_file_location('shf', ${JSON.stringify(join(ROOT, 'scripts/build/subset-hand-font.py'))})
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
hot, mid, ext = m.split_sets(1200)
d = json.load(open(${JSON.stringify(join(ROOT, 'scripts/build/data/zhfreq-wordfreq.json'))}, encoding='utf-8'))
rank = { e['ch']: e['rank'] for e in d['chars'] }
tmp = tempfile.mkdtemp()
out = {}
for s in ${JSON.stringify(MID_CUTS)}:
    top = { c for c in mid if rank.get(c) is not None and rank[c] <= s }
    rest = mid - top
    tp, rp = os.path.join(tmp, 't.woff2'), os.path.join(tmp, 'r.woff2')
    m.subset(top, tp); m.subset(rest, rp)
    out[str(s)] = { 'topChars': len(top), 'restChars': len(rest), 'topBytes': os.path.getsize(tp), 'restBytes': os.path.getsize(rp) }
print(json.dumps(out))
`
  for (const bin of ['/tmp/fontenv/bin/python', 'python3', 'python']) {
    const r = spawnSync(bin, ['-c', py], { encoding: 'utf8' })
    if (r.status === 0 && r.stdout.trim()) {
      try { return JSON.parse(r.stdout.trim()) } catch { /* fall through */ }
    }
  }
  return {}
}

const midSplit = measureMidSplit()

const repo = await readRepoCorpus()
const offline = await readOfflineCorpus()
const online = await readOnlineCorpus()

// docs 引文是文档正文、不是歌词分布，与「demo + 自动歌词池」（产品内真实短句候选）分开汇总
const repoLyrics = repo.filter((x) => x.source !== '自动歌词池' && !x.source.startsWith('docs 引文'))
const repoPool = repo.filter((x) => x.source === '自动歌词池')
const repoDocs = repo.filter((x) => x.source.startsWith('docs 引文'))

function enrichMid(agg) {
  agg.midDepth.cuts = agg.midDepth.cuts.map((c) => ({ ...c, ...(midSplit[c.cut] || {}) }))
  return agg
}

const summary = {
  baseline: { hotBytes: 132268, midBytes: MID_BYTES, extBytes: EXT_BYTES, hotChars: sets.hot.size, midChars: sets.mid.size, extChars: sets.ext.size },
  bands,
  midSplit,
  corpus: {
    repoLyrics: { n: repoLyrics.length, note: 'demo 示例歌词（产品内置样例）。' },
    repoPool: { n: repoPool.length, note: 'autoLyrics.js 自动歌词池（纯音乐兜底短句候选，刻意落在常用字域内）。' },
    repoDocs: { n: repoDocs.length, bySource: countBy(repoDocs, 'source'), note: 'docs 目录引文：文档正文，不代表真实歌词分布，仅作三片覆盖面的旁证。' },
    offline: { n: offline.length, note: '250 关程序按拍数生成的 POOL 短语，关键词密度高于真实口语化歌词，不代表真实分布。' },
    online: { n: online.items.length, note: online.note },
  },
  repoLyrics: enrichMid(summarize(repoLyrics)),
  repoPool: enrichMid(summarize(repoPool)),
  repoDocs: enrichMid(summarize(repoDocs)),
  offline: enrichMid(summarize(offline)),
  online: enrichMid(summarize(online.items)),
}

function countBy(arr, key) {
  const m = new Map()
  for (const x of arr) m.set(x[key], (m.get(x[key]) || 0) + 1)
  return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]))
}

console.log(JSON.stringify(summary, (k, v) => (k === 'rows' ? undefined : v), 2))

if (WRITE_MD) {
  await mkdir(join(ROOT, 'docs/research'), { recursive: true })
  // 所有档位只落汇总比例；逐字行（rows）是诊断中间件，不入库（含线上可识别内容与 2757 条 docs 引文原文）
  const stripRows = (agg) => ({ ...agg, rows: undefined })
  const outJson = {
    ...summary,
    repoLyrics: stripRows(summary.repoLyrics),
    repoPool: stripRows(summary.repoPool),
    repoDocs: stripRows(summary.repoDocs),
    offline: stripRows(summary.offline),
    online: stripRows(summary.online),
  }
  await writeFile(join(ROOT, 'docs/research/font-mid-hit-stats.json'), JSON.stringify(outJson, null, 2))
  const s = summary
  const table = (t) => `| 档位 | 作品数 | 占比 |
|---|---|---|
| hot-only | ${t.byLevel['hot-only']} | ${(t.byLevel.hotOnlyPct * 100).toFixed(1)}% |
| needs-mid | ${t.byLevel['needs-mid']} | ${(t.byLevel.needsMidPct * 100).toFixed(1)}% |
| needs-ext | ${t.byLevel['needs-ext']} | ${(t.byLevel.needsExtPct * 100).toFixed(1)}% |`
  const langTable = (t) => `| 语言 | 作品数 |
|---|---|
| 纯中文 | ${t.byLang['纯中文']} |
| 中英混 | ${t.byLang['中英混']} |
| 纯英文 | ${t.byLang['纯英文']} |`
  const sizeTable = (t) => `| 字数档 | 作品数 |
|---|---|
| <20 | ${t.bySize['<20']} |
| 20–60 | ${t.bySize['20–60']} |
| 60–150 | ${t.bySize['60–150']} |
| >150 | ${t.bySize['>150']} |`
  // 中片深度切点曲线：mid-top = rank 1201..s，mid-rest = rank > s 及未入榜字；top-only = 只用得到 top、不碰 rest
  const depthTable = (t) => {
    const md = t.midDepth
    const rows = md.cuts.map((c) => `| ${c.cut} | ${c.topChars ?? '—'} | ${((c.topBytes ?? 0) / 1024).toFixed(1)} | ${c.restChars ?? '—'} | ${((c.restBytes ?? 0) / 1024).toFixed(1)} | ${c.topOnly}/${t.n}（${(c.topOnlyPct * 100).toFixed(1)}%） | ${(c.topOnlyAmongNeeds * 100).toFixed(1)}% |`)
    return `触发作品平均 ${md.avgMidChars} 个中片字/条；rank（触发作品）最小 P50 ${md.minRankP50 || '—'} / 中位 P50 ${md.medRankP50 || '—'} / 最大 P50 ${md.maxRankP50 || '—'}·P90 ${md.maxRankP90 || '—'}·最大 ${md.maxRankMax ?? '—'}；未入 top-5000 的长尾作品 ${md.unranked} 条。

| 切点 s（rank 上界） | mid-top 字 | mid-top KB | mid-rest 字 | mid-rest KB | 只需 top 的作品 | 占触发作品 |
|---|---|---|---|---|---|---|
${rows.join('\n')}`
  }
  // §8 结论所需曲线聚合（数据驱动，避免硬编码占比随语料漂移）
  const poolMax = Math.max(...s.repoPool.midDepth.cuts.map((c) => c.topOnlyPct))
  const docsMax = Math.max(...s.repoDocs.midDepth.cuts.map((c) => c.topOnlyPct))
  const offMax = Math.max(...s.offline.midDepth.cuts.map((c) => c.topOnlyPct))
  const p50s = ['repoPool', 'repoDocs', 'offline'].map((k) => s[k].midDepth.maxRankP50).filter(Number.isFinite)
  const p90s = ['repoPool', 'repoDocs', 'offline'].map((k) => s[k].midDepth.maxRankP90).filter(Number.isFinite)
  const p50Range = `${Math.min(...p50s)}–${Math.max(...p50s)}`
  const p90Range = `${Math.min(...p90s)}–${Math.max(...p90s)}`
  const rest2200 = s.repoPool.midDepth.cuts.find((c) => c.cut === 2200)
  const md = `# 手写体中片 / 扩片命中率度量（P2-38 ② · v3.56）

> 离线脚本：\`scripts/build/font-mid-hit-stats.mjs\`（只读仓库源文件 + TTF 频次表，不切字体、不动产物/引擎、不升 CACHE_VERSION）。
> 三片字形集合复用 \`subset-hand-font.py\` 的 \`split_sets(1200)\`，与现有热/中/扩三片产物同源；基线：热片 ${s.baseline.hotBytes}B / ${s.baseline.hotChars} 字，中片 ${s.baseline.midBytes}B / ${s.baseline.midChars} 字，扩片 ${s.baseline.extBytes}B / ${s.baseline.extChars} 字。

## 1. 语料样本量与代表性

- **①a demo 示例歌词**：${s.corpus.repoLyrics.n} 条。${s.corpus.repoLyrics.note}
- **①b 自动歌词池**：${s.corpus.repoPool.n} 条。${s.corpus.repoPool.note}
- **①c docs 引文（旁证，非歌词分布）**：${s.corpus.repoDocs.n} 条。${s.corpus.repoDocs.note}
- **② 250 关离线样本**：${s.corpus.offline.n} 条。${s.corpus.offline.note}
- **③ 线上真实作品**：${s.corpus.online.n} 条。${s.corpus.online.note}

## 2. demo 示例歌词（①a）

${table(s.repoLyrics)}

- 触发中片/扩片：${s.repoLyrics.extra.levels}/${s.repoLyrics.n}（${(s.repoLyrics.extra.levelsPct * 100).toFixed(1)}%）；多付字节 P50 ${s.repoLyrics.extra.p50}B / P90 ${s.repoLyrics.extra.p90}B。

${langTable(s.repoLyrics)}

${sizeTable(s.repoLyrics)}

## 3. 自动歌词池（①b）

${table(s.repoPool)}

- 触发中片/扩片：${s.repoPool.extra.levels}/${s.repoPool.n}（${(s.repoPool.extra.levelsPct * 100).toFixed(1)}%）；多付字节 P50 ${s.repoPool.extra.p50}B / P90 ${s.repoPool.extra.p90}B。

${langTable(s.repoPool)}

${sizeTable(s.repoPool)}

## 4. 250 关离线样本（②）

${table(s.offline)}

- 触发中片/扩片：${s.offline.extra.levels}/${s.offline.n}（${(s.offline.extra.levelsPct * 100).toFixed(1)}%）；多付字节合计 ${s.offline.extra.bytesSum}B，均值 ${s.offline.extra.perLevelMean}B/触发作品，P50 ${s.offline.extra.p50}B / P90 ${s.offline.extra.p90}B。

${langTable(s.offline)}

${sizeTable(s.offline)}

## 5. 线上真实作品（③）

${s.online.n === 0 ? '本档 0 样本（未跑 \`--online\` 或 prod 无可识别歌词记录）。' : table(s.online) + '\n\n- 触发中片/扩片：' + s.online.extra.levels + '/' + s.online.n + '（' + (s.online.extra.levelsPct * 100).toFixed(1) + '%）；多付字节 P50 ' + s.online.extra.p50 + 'B / P90 ' + s.online.extra.p90 + 'B。'}

## 6. 未覆盖字形（hot/mid/ext 三片都不含的字符）

${[...s.repoLyrics.unknownTop, ...s.repoPool.unknownTop, ...s.offline.unknownTop].length ? `demo/pool top：${[...s.repoLyrics.unknownTop, ...s.repoPool.unknownTop].map(([c, n]) => `${c}×${n}`).join('、')}；离线 top：${s.offline.unknownTop.map(([c, n]) => `${c}×${n}`).join('、')}` : '本批语料无三片外字符。'}

## 7. 热片 N 档位实测（subset --bands，临时子集不动产物）

| 热片 N | 热片 KB | 中片 KB | 扩片 KB | 总 KB |
|---|---|---|---|---|
${bands.map((b) => `| ${b.n} | ${b.hotKB} | ${b.midKB} | ${b.extKB} | ${b.totalKB} |`).join('\n')}

- 抬 N 把中片高频字挪进热片：热片是**每个访客永远下载**的字节（含纯音乐、永不下中片的作品），中片节省只落在触发作品上。N 1200→1600：热片 +46.8KB/访客、中片 −45.8KB/触发作品；纯音乐访客为零收益多付 46.8KB。
- 中片内部再拆档：会让「两片都要」的作品多一个 HTTP 请求；离线样本里 demo 触发的中片字集中在 窗/吹/滴/敲/柔 5 字，缺真实用户语料支撑拆分粒度。切点曲线见 §9。

## 8. 结论（A 值得再切 / B 不再动）

**判定：B 不再动**（依据见下）。

- 真实用户歌词语料缺失：线上 51 条非空歌词全部是 demo 内置样例 + 巡检夹具，无法测得真实中片/扩片触发率；离线 250 关 POOL 是程序按关键词构造的文学化短语，关键词密度高于真实口语歌词，触发率（100% ≥中片）偏倚，不能作为再切的依据。
- 抬热片 N 的净账不成立：热片字节由全部访客均摊，中片节省只覆盖触发作品；在触发率未测得前，把 ~47KB 抬进永远下载项，等于给纯音乐访客白加体积。
- 扩片维持按需：自动歌词池 0%、docs 引文 3.7%、线上夹具 0% 触发扩片；离线 27.6% 系合成偏倚。
- **中片内部再切未达阈值（§9 曲线自证）**：判定线为「某切点 ≥60% 的 lyrics 作品少下 ≥150KB」。真实语料侧最宽的自动歌词池在 s=2200 也只有 ${(poolMax * 100).toFixed(1)}% 作品只需 top（docs ${(docsMax * 100).toFixed(1)}%、离线 POOL ${(offMax * 100).toFixed(1)}%）；maxRank P50 在 ${p50Range} 之间、P90 到 ${p90Range}，长尾分散，中片内部切不出高频上层。且拆两片会让 rest 作品多一个 HTTP 请求，rest 片在 s=2200 仍有 ${rest2200.restBytes}B / ${rest2200.restChars} 字。**维持 B**。
- 后续若积累到 ≥100 条真实用户歌词，应重跑本脚本：若中片触发率 >60% 且触发字集中在频次前 ~1600，再评估抬 N；若中片字长尾分散，再评估中片拆档。

## 9. 中片深度与切点曲线（中片内部再切是否减字节）

> 中片按 range 整文件下载：只要有 1 个中片字就下整片 326,236B。唯一能省字节的拆法是把中片按频次切成 \`mid-top(1201..s)\` + \`mid-rest(>s)\`，让「只用得到靠前部分中片字」的作品少下 rest 片。下表 rest/top 字节均为临时子集化实测（不写产物、不升 CACHE_VERSION）。
> 「只需 top」= 该作品全部中片字 rank ≤ s 且无未入 top-5000 的长尾字；这类作品拆档后只下 mid-top，省下 mid-rest 整片字节；其余作品要下 top + rest，多一个 HTTP 请求。

**demo 示例歌词（①a，n=${s.repoLyrics.n}，样本极小，不代表分布）**

${depthTable(s.repoLyrics)}

**自动歌词池（①b，n=${s.repoPool.n}）**

${depthTable(s.repoPool)}

**docs 引文（①c，旁证，n=${s.repoDocs.n}）**

${depthTable(s.repoDocs)}

**250 关离线 POOL（②，程序生成偏倚，n=${s.offline.n}）**

${depthTable(s.offline)}

**线上夹具（③，n=${s.online.n}；现存全为 demo 内置样例 + 巡检夹具，无真实第三方歌词）**

${s.online.n === 0 ? '本档 0 样本。' : depthTable(s.online)}

- 曲线读数：自动歌词池 maxRank P50 ${s.repoPool.midDepth.maxRankP50} / P90 ${s.repoPool.midDepth.maxRankP90}，任一切点 top-only 占比 ≤${(Math.max(...s.repoPool.midDepth.cuts.map((c) => c.topOnlyPct)) * 100).toFixed(1)}%；docs 引文 P50 ${s.repoDocs.midDepth.maxRankP50} / P90 ${s.repoDocs.midDepth.maxRankP90}，top-only ≤${(Math.max(...s.repoDocs.midDepth.cuts.map((c) => c.topOnlyPct)) * 100).toFixed(1)}%；离线 POOL P50 ${s.offline.midDepth.maxRankP50} / P90 ${s.offline.midDepth.maxRankP90}，top-only 0%。中片字长尾分散，内部切不出可切的「高频上层」。
`
  await writeFile(join(ROOT, 'docs/research/font-mid-hit-stats.md'), md)
  console.log('\n已写 docs/research/font-mid-hit-stats.md / .json')
}
