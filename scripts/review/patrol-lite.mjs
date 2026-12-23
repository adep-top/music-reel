// P2-51 弱网最小判活巡检（只读、无浏览器、无副作用）：
//   bun run patrol:lite [--base=https://music-reel.adep.top] [--out=output/p251] [--budget=500000]
// 与 verify:prod-markers 的分工：prod-markers 复用发布身份判定层（含账本 chunk 比对）；
// lite 是弱网兜底档——总下载预算 < 500KB（实测字节自断言，不虚标），覆盖 8 条标记 + 版本 + 缓存头。
// 判定口径（与巡检 H20 不同）：lite 是显式判活，任何一项拿不到确定结论都非零退出，不许因为「下载少」软判通过。
// 错误分四类，文案必须互相可区分：
//   UNREACHABLE       站点不可达（连接失败 / 5xx / 首页 404）
//   CHUNK_MISSING     chunk 缺产物（404 / Content-Length=0）
//   VERSION_MISMATCH  版本不匹配（sw CACHE_VERSION / level LEVEL_VERSION 期望 vs 实际）
//   MARKER_MISSING    标记缺失（chunk 体已下到，grep 不到标记）
// 另：HEADER_BAD 缓存头不符；BUDGET 实测字节超预算。
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { repoRoot, readRepoExpectations, extractAssets, platformSiteInfo, pickSiteIdentity } from '../release/identity.mjs'

const DEFAULT_BUDGET = 500000
const DEFAULT_TIMEOUT = 10000

function parseArgs(argv) {
  const out = { base: 'https://music-reel.adep.top', out: null, budget: DEFAULT_BUDGET, timeout: DEFAULT_TIMEOUT }
  for (const a of argv.slice(2)) {
    if (a.startsWith('--base=')) out.base = a.slice(7)
    else if (a.startsWith('--out=')) out.out = a.slice(6)
    else if (a.startsWith('--budget=')) out.budget = Number(a.slice(9))
    else if (a.startsWith('--timeout=')) out.timeout = Number(a.slice(10))
  }
  out.base = out.base.replace(/\/$/, '')
  return out
}

function httpRequest(url, { method = 'GET', timeoutMs = DEFAULT_TIMEOUT, range = null } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  const headers = range ? { Range: range } : {}
  const startedAt = Date.now()
  try {
    const res = fetch(url, { method, headers, signal: ctrl.signal, redirect: 'follow' })
    return res.then((r) => r.text().then((text) => ({
      ok: r.ok,
      status: r.status,
      headers: Object.fromEntries(r.headers),
      text,
      bytes: Buffer.byteLength(text),
      elapsedMs: Date.now() - startedAt,
      error: null,
    }))).catch((e) => ({ ok: false, status: 0, headers: {}, text: '', bytes: 0, elapsedMs: Date.now() - startedAt, error: String(e?.message || e) }))
  } catch (e) {
    return Promise.resolve({ ok: false, status: 0, headers: {}, text: '', bytes: 0, elapsedMs: Date.now() - startedAt, error: String(e?.message || e) })
  } finally {
    clearTimeout(timer)
  }
}

/** HEAD 只读响应头；405/HEAD 不支持或失败时回落 Range: bytes=0-0（只取首字节，不下载全量体）。 */
async function probeChunk(url, timeoutMs) {
  const head = await httpRequest(url, { method: 'HEAD', timeoutMs })
  const len = Number(head.headers['content-length'] || 0)
  if (head.ok && len > 0) return { ok: true, status: head.status, headers: head.headers, method: 'HEAD', bodyBytes: 0, error: null }
  if (head.status === 405 || !head.ok) {
    const range = await httpRequest(url, { timeoutMs, range: 'bytes=0-0' })
    if (range.ok && (range.status === 206 || range.status === 200) && Number(range.headers['content-length'] || 0) > 0) {
      return { ok: true, status: range.status, headers: range.headers, method: 'Range', bodyBytes: range.bytes, error: null }
    }
    return { ok: false, status: range.status || head.status, headers: range.headers, method: 'Range', bodyBytes: range.bytes, error: range.error || head.error || 'chunk 不可达' }
  }
  return { ok: false, status: head.status, headers: head.headers, method: 'HEAD', bodyBytes: 0, error: head.error || `HTTP ${head.status}` }
}

export async function evaluateLite({ base, budget = DEFAULT_BUDGET, timeoutMs = DEFAULT_TIMEOUT, root }) {
  root = root || repoRoot()
  const expected = readRepoExpectations(root)
  const markers = JSON.parse(readFileSync(join(root, 'scripts/release/markers.json'), 'utf8')).markers

  const report = {
    base, budget, ok: false, verdict: 'fail', totalBytes: 0,
    bytesByRequest: [], chunks: { indexJs: null, dropJs: null },
    markers: [], headers: [], errors: [],
    startedAt: new Date().toISOString(), finishedAt: null, durationSec: null,
  }
  const addError = (class_, message) => report.errors.push({ class: class_, message })
  const note = (label, url, bytes, method, status, extra = {}) =>
    report.bytesByRequest.push({ label, url, bytes, method, status, ...extra })

  // 1) 首页 HTML（no-cache，破缓存）
  const homeBust = `${base}/?v=${Date.now().toString(36)}`
  const home = await httpRequest(homeBust, { timeoutMs })
  note('home', `${base}/`, home.bytes, 'GET', home.status)
  if (home.error || !home.ok) {
    addError('UNREACHABLE', `站点不可达：首页 ${base}/ 抓取失败（${home.error || `HTTP ${home.status}`}）。下一步：确认站点域名/进程是否在线，或稍后重跑；这不是标记或版本问题。`)
    return finish(report)
  }
  const assets = extractAssets(home.text)
  report.chunks.indexJs = assets.indexJs
  report.chunks.dropJs = assets.dropJs

  // 2) chunk 存在性：HEAD（不支持则 Range 首字节）。index 体留到后面用于解析 Drop 名。
  const chunkProbes = []
  if (assets.indexJs) {
    const r = await probeChunk(`${base}/assets/${assets.indexJs}`, timeoutMs)
    chunkProbes.push({ name: assets.indexJs, kind: 'index', ...r })
    note('chunk-index', `/assets/${assets.indexJs}`, r.bodyBytes, r.method, r.status)
  } else {
    addError('CHUNK_MISSING', `首页 HTML 未引用任何 index-*.js chunk。下一步：核对线上 index.html 是否为本次构建产物。`)
  }

  // Drop 名：优先平台清单（免下载）；取不到则回落 index 体解析（计入下载字节）。
  let dropJs = assets.dropJs
  if (!dropJs) {
    try {
      const files = platformSiteInfo(root)
      dropJs = pickSiteIdentity(files).dropJs
    } catch { /* 本地夹具/无清单：回落 index 体 */ }
  }
  if (!dropJs && report.chunks.indexJs) {
    const idx = await httpRequest(`${base}/assets/${report.chunks.indexJs}`, { timeoutMs })
    note('chunk-index-body', `/assets/${report.chunks.indexJs}`, idx.bytes, 'GET', idx.status)
    if (idx.ok) report.chunks.dropJs = extractAssets(idx.text).dropJs || null
    dropJs = report.chunks.dropJs
  }
  report.chunks.dropJs = dropJs

  if (dropJs) {
    const r = await probeChunk(`${base}/assets/${dropJs}`, timeoutMs)
    chunkProbes.push({ name: dropJs, kind: 'drop', ...r })
    note('chunk-drop', `/assets/${dropJs}`, r.bodyBytes, r.method, r.status)
  } else {
    // 不许悄悄跳过 drop 标记：平台清单与 index 体两条路都解析不到 Drop 名时显式报错。
    addError('CHUNK_MISSING', 'Drop 懒加载 chunk 名无法解析（平台清单缺失且首页/index 体未引用 Drop-*.js）。下一步：核对线上产物是否完整发布；drop 三条 present 标记因此无法判定，不计通过。')
  }
  for (const c of chunkProbes) {
    if (!c.ok) addError('CHUNK_MISSING', `chunk 缺产物：${c.name}（${c.method} ${c.status}${c.error ? `，${c.error}` : ''}）。下一步：核对线上 assets 目录是否完整发布；404 通常意味着 chunk 未上传或被并行线覆盖。`)
  }

  // 3) 需要下到体的文件：sw / level / host.html / Drop
  const bodies = { sw: null, level: null, host: null, drop: null }

  const sw = await httpRequest(`${base}/sw.js?v=${Date.now().toString(36)}`, { timeoutMs })
  note('sw.js', '/sw.js', sw.bytes, 'GET', sw.status)
  if (sw.error || !sw.ok) addError('UNREACHABLE', `sw.js 不可达：${base}/sw.js（${sw.error || `HTTP ${sw.status}`}）。这是资源可达性问题，不是标记缺失。`)
  else bodies.sw = sw.text

  const level = await httpRequest(`${base}/marble-drop/js/level.js?v=${Date.now().toString(36)}`, { timeoutMs })
  note('level.js', '/marble-drop/js/level.js', level.bytes, 'GET', level.status)
  if (level.error || !level.ok) addError('UNREACHABLE', `level.js 不可达：${base}/marble-drop/js/level.js（${level.error || `HTTP ${level.status}`}）。这是资源可达性问题，不是标记缺失。`)
  else bodies.level = level.text

  const host = await httpRequest(`${base}/marble-drop/host.html?v=${Date.now().toString(36)}`, { timeoutMs })
  note('host.html', '/marble-drop/host.html', host.bytes, 'GET', host.status)
  if (host.error || !host.ok) addError('UNREACHABLE', `host.html 不可达：${base}/marble-drop/host.html（${host.error || `HTTP ${host.status}`}）。这是资源可达性问题，不是标记缺失。`)
  else if (host.bytes === 0) addError('CHUNK_MISSING', 'host.html 可达但为空（0 字节）。')
  else bodies.host = host.text

  if (dropJs) {
    const drop = await httpRequest(`${base}/assets/${dropJs}`, { timeoutMs })
    note('drop-body', `/assets/${dropJs}`, drop.bytes, 'GET', drop.status)
    if (drop.error || !drop.ok) addError('UNREACHABLE', `Drop chunk 不可达：${dropJs}（${drop.error || `HTTP ${drop.status}`}）。`)
    else bodies.drop = drop.text
  }

  // 4) 版本比对（sw / level）
  if (bodies.sw != null) {
    const m = /CACHE_VERSION\s*=\s*'([^']+)'/.exec(bodies.sw)
    const actual = m?.[1] ?? null
    if (actual !== expected.swVersion) {
      addError('VERSION_MISMATCH', `sw 版本不符：期望 CACHE_VERSION='${expected.swVersion}'，线上 '${actual}'（/sw.js）。这是版本不一致，不是站点不可达。下一步：确认 public/sw.js 是否已随干净 worktree 的 bun run release 发布。`)
    }
  }
  if (bodies.level != null) {
    const m = /LEVEL_VERSION\s*=\s*(\d+)/.exec(bodies.level)
    const actual = m?.[1] ?? null
    if (actual !== expected.levelVersion) {
      addError('VERSION_MISMATCH', `level 版本不符：期望 LEVEL_VERSION=${expected.levelVersion}，线上 ${actual}（/marble-drop/js/level.js）。这是版本不一致，不是站点不可达。下一步：确认 public/marble-drop/js/level.js 是否已发布，并按需递增 CACHE_VERSION。`)
    }
  }

  // 5) 8 条标记逐条判定
  const bodyFor = (target) => target === 'sw' ? bodies.sw : target === 'level' ? bodies.level : bodies.drop
  for (const marker of markers) {
    const text = bodyFor(marker.target)
    let hit = false, value = null, missing = false
    if (text == null) {
      missing = true
    } else {
      const re = new RegExp(marker.pattern)
      const m = re.exec(text)
      hit = !!m
      value = m?.[1] ?? null
      if (marker.kind === 'version' && hit && value !== (marker.target === 'sw' ? expected.swVersion : expected.levelVersion)) {
        hit = false
      }
    }
    report.markers.push({ id: marker.id, target: marker.target, kind: marker.kind, status: hit ? 'hit' : missing ? 'unreachable' : 'missing', expected: marker.kind === 'version' ? (marker.target === 'sw' ? expected.swVersion : expected.levelVersion) : null, actual: value })
    if (!hit && !missing) {
      addError('MARKER_MISSING', `标记缺失 [${marker.id}]（${marker.target}）：${marker.desc}；期望命中 /${marker.pattern}/，${marker.target} 产物已下到但 grep 不到。下一步：干净 worktree 跑 bun run release 重新发布；仍缺失则核对源码该标记是否被压缩改写。`)
    }
  }

  // 6) 缓存头：assets 走 HEAD；其余复用已下载响应的头。
  const headerChecks = []
  if (report.chunks.indexJs) {
    const h = await httpRequest(`${base}/assets/${report.chunks.indexJs}`, { method: 'HEAD', timeoutMs })
    headerChecks.push({ label: '/assets/* immutable', path: `/assets/${report.chunks.indexJs}`, expect: (cc) => /immutable/.test(cc) && /max-age=31536000/.test(cc), headers: h.headers, method: h.status === 405 ? 'GET-fallback' : 'HEAD', ok: h.ok })
    note('header-assets', `/assets/${report.chunks.indexJs}`, 0, 'HEAD', h.status)
  }
  if (home.headers['cache-control'] != null) {
    headerChecks.push({ label: '/ no-cache', path: '/', expect: (cc) => /no-cache/.test(cc), headers: home.headers, method: 'GET', ok: true })
  }
  if (sw.headers['cache-control'] != null) {
    headerChecks.push({ label: '/sw.js no-cache', path: '/sw.js', expect: (cc) => /no-cache/.test(cc), headers: sw.headers, method: 'GET', ok: true })
  }
  const idxHtml = await httpRequest(`${base}/index.html?v=${Date.now().toString(36)}`, { timeoutMs })
  note('index.html', '/index.html', idxHtml.bytes, 'GET', idxHtml.status)
  if (!idxHtml.error && idxHtml.ok) {
    headerChecks.push({ label: '/index.html no-cache', path: '/index.html', expect: (cc) => /no-cache/.test(cc), headers: idxHtml.headers, method: 'GET', ok: true })
  } else {
    addError('UNREACHABLE', `index.html 不可达：${base}/index.html（${idxHtml.error || `HTTP ${idxHtml.status}`}）。`)
  }
  for (const chk of headerChecks) {
    const cc = chk.headers['cache-control'] || ''
    const ok = chk.ok && chk.expect(cc)
    report.headers.push({ label: chk.label, path: chk.path, status: ok ? 'ok' : 'bad', actual: cc, method: chk.method })
    if (!ok) addError('HEADER_BAD', `缓存头不符 [${chk.label}]：${chk.path} 实际 cache-control="${cc}"。下一步：核对 public/_headers 与平台静态托管配置。`)
  }

  // 7) 预算自断言（实测字节，不虚标）
  report.totalBytes = report.bytesByRequest.reduce((s, r) => s + r.bytes, 0)
  if (report.totalBytes > budget) {
    addError('BUDGET', `下载预算超限：实测 ${report.totalBytes}B > 预算 ${budget}B。回落办法：lite 仅作弱网判活，超预算时改跑完整 patrol:prod:quick；检查是否误下了大体积 chunk 体。`)
  }

  return finish(report)
}

function finish(report) {
  report.finishedAt = new Date().toISOString()
  report.durationSec = +((new Date(report.finishedAt) - new Date(report.startedAt)) / 1000).toFixed(2)
  report.ok = report.errors.length === 0
  report.verdict = report.ok ? 'pass' : 'fail'
  return report
}

async function main() {
  const args = parseArgs(process.argv)
  const root = repoRoot()
  const report = await evaluateLite({ base: args.base, budget: args.budget, timeoutMs: args.timeout, root })

  const outDir = args.out || join(root, 'output/p251')
  mkdirSync(outDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[-:]/g, '-').replace(/\..*$/, '')
  const reportPath = join(outDir, `lite-${stamp}.json`)
  writeFileSync(reportPath, JSON.stringify(report, null, 2))
  writeFileSync(join(outDir, 'lite-report.json'), JSON.stringify(report, null, 2))

  const hit = report.markers.filter((m) => m.status === 'hit').length
  const hdr = report.headers.filter((h) => h.status === 'ok').length
  if (report.ok) {
    console.log(`lite: pass · bytes=${report.totalBytes} 预算=${report.budget} · markers ${hit}/${report.markers.length} · headers ${hdr}/${report.headers.length} · ${report.durationSec}s`)
  } else {
    console.log(`lite: fail · bytes=${report.totalBytes} 预算=${report.budget} · markers ${hit}/${report.markers.length} · headers ${hdr}/${report.headers.length}`)
    for (const e of report.errors) console.error(`✗ [${e.class}] ${e.message}`)
  }
  console.log(`报告：${reportPath}`)
  process.exit(report.ok ? 0 : 1)
}

main().catch((e) => { console.error(`✗ lite 巡检异常：${e?.message || e}`); process.exit(1) })
