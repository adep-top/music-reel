// P2-52 弱网最小判活巡检（只读、无浏览器、无副作用）—— lite v2：
//   bun run patrol:lite [--base=https://music-reel.adep.top] [--out=output/p252] [--budget=50000]
// v2 口径：判活一律以产物自带的 release-manifest.json 为准；不下载 index/level/host/Drop 体，
// 不调用 adep CLI / platformSiteInfo（同一站点同一产物，有无 adep 结论与字节数完全一致）。
// 下载预算默认 50,000B（实测字节自断言，不虚标）；除首页 HTML、清单、sw.js、index.html 外全部 HEAD。
// 判定口径（与巡检 H20 不同）：lite 是显式判活，任何一项拿不到确定结论都非零退出，不许软判通过。
// 错误分类（文案互相可区分）：
//   PLATFORM_CLOSED   平台进程态假活：HTTP 200 但 body 是网关错误文本 / 明显非产物形态（责任在平台，重发无用）
//   UNREACHABLE       站点不可达（连接失败 / 5xx / 首页 404）
//   MANIFEST_MISSING  清单 404 / 非 JSON（产物不是 P2-52+ release 发布）
//   MANIFEST_STALE    清单 chunk 名与线上 HTML 引用不符（疑似绕过 release 发了一次）
//   VERSION_MISMATCH  清单/线上 sw 版本与仓内不符
//   CHUNK_MISSING     chunk 404 / Content-Length=0
//   CHUNK_SIZE_MISMATCH chunk Content-Length 与清单字节不符（半上传/上传不完整）
//   MARKER_MISSING    清单标记集合不符 / 声明 hit=false
//   HEADER_BAD        缓存头不符；BUDGET 实测字节超预算。
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { repoRoot, readRepoExpectations, extractAssets, fetchManifest, detectPlatformClosed, platformClosedMessage, PLATFORM_CLOSED_CODE } from '../release/identity.mjs'
import { probeResidue, resolveResidueSecret } from './residue.mjs'

const DEFAULT_BUDGET = 50000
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

async function httpGet(url, timeoutMs) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  const startedAt = Date.now()
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: 'follow' })
    const text = await res.text()
    return { ok: res.ok, status: res.status, headers: Object.fromEntries(res.headers), text, bytes: Buffer.byteLength(text), elapsedMs: Date.now() - startedAt, error: null }
  } catch (e) {
    return { ok: false, status: 0, headers: {}, text: '', bytes: 0, elapsedMs: Date.now() - startedAt, error: String(e?.message || e) }
  } finally { clearTimeout(timer) }
}

/** HEAD 只读响应头；405/不支持或失败回落 Range: bytes=0-0（只取首字节）。
 *  reachabilityOnly=true 时只判可达（200），不要求 Content-Length（HTML/引擎文件常不带 CL）。 */
async function probeHead(url, timeoutMs, reachabilityOnly = false) {
  const head = await httpHead(url, timeoutMs)
  const len = Number(head.headers['content-length'] || 0)
  const headOk = head.ok && (reachabilityOnly || len > 0)
  if (headOk) return { ok: true, status: head.status, headers: head.headers, method: 'HEAD', bodyBytes: 0, error: null }
  if (head.status === 405 || !head.ok) {
    const range = await httpGet(url, timeoutMs)
    if (range.ok && (range.status === 206 || range.status === 200) && (reachabilityOnly || Number(range.headers['content-length'] || 0) > 0)) {
      return { ok: true, status: range.status, headers: range.headers, method: 'Range', bodyBytes: range.bytes, error: null }
    }
    return { ok: false, status: range.status || head.status, headers: range.headers, method: 'Range', bodyBytes: range.bytes, error: range.error || head.error || 'chunk 不可达' }
  }
  return { ok: false, status: head.status, headers: head.headers, method: 'HEAD', bodyBytes: 0, error: head.error || `HTTP ${head.status}` }
}

async function httpHead(url, timeoutMs) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    // 显式 identity：平台按 gzip 压缩响应时 Content-Length 会是压缩后体积，与清单原始字节无法比对。
    const res = await fetch(url, { method: 'HEAD', signal: ctrl.signal, redirect: 'follow', headers: { 'Accept-Encoding': 'identity' } })
    return { ok: res.ok, status: res.status, headers: Object.fromEntries(res.headers), error: null }
  } catch (e) {
    return { ok: false, status: 0, headers: {}, error: String(e?.message || e) }
  } finally { clearTimeout(timer) }
}

export async function evaluateLite({ base, budget = DEFAULT_BUDGET, timeoutMs = DEFAULT_TIMEOUT, root, residueSecret }) {
  root = root || repoRoot()
  const expected = readRepoExpectations(root)
  const repoMarkers = JSON.parse(readFileSync(join(root, 'scripts/release/markers.json'), 'utf8')).markers
  const report = {
    base, budget, ok: false, verdict: 'fail', totalBytes: 0,
    bytesByRequest: [], chunks: { indexJs: null, dropJs: null },
    manifest: null, markers: [], headers: [], errors: [],
    startedAt: new Date().toISOString(), finishedAt: null, durationSec: null,
  }
  const addError = (class_, message) => report.errors.push({ class: class_, message })
  const note = (label, url, bytes, method, status, extra = {}) =>
    report.bytesByRequest.push({ label, url, bytes, method, status, ...extra })

  // 1) 首页 HTML（no-cache，破缓存）
  const home = await httpGet(`${base}/?v=${Date.now().toString(36)}`, timeoutMs)
  note('home', `${base}/`, home.bytes, 'GET', home.status)
  if (home.error || !home.ok) {
    addError('UNREACHABLE', `站点不可达：首页 ${base}/ 抓取失败（${home.error || `HTTP ${home.status}`}）。下一步：确认站点域名/进程是否在线；这不是清单或版本问题。`)
    return finish(report)
  }
  // P2-54-3：平台假活前置判据——先于产物判定，命中即责任在平台，不再往下走清单/标记/缓存头。
  const homeClosed = detectPlatformClosed({ text: home.text, bytes: home.bytes, status: home.status, kind: 'html' })
  if (homeClosed.closed) {
    addError(PLATFORM_CLOSED_CODE, platformClosedMessage(homeClosed))
    return finish(report)
  }
  const htmlAssets = extractAssets(home.text)
  report.chunks.indexJs = htmlAssets.indexJs

  // 2) 产物清单（判活唯一身份依据）
  const mf = await fetchManifest(base, { timeoutMs })
  note('manifest', '/release-manifest.json', mf.bytes, 'GET', mf.status)
  if (!mf.present) {
    // P2-54-3：清单也是平台假活信号（200 + 极短错误文本）；真产物缺清单仍落 MANIFEST_MISSING。
    const mfClosed = detectPlatformClosed({ text: mf.text, bytes: mf.bytes, status: mf.status, kind: 'manifest' })
    if (mfClosed.closed) {
      addError(PLATFORM_CLOSED_CODE, platformClosedMessage(mfClosed))
      return finish(report)
    }
    addError('MANIFEST_MISSING', `产物未带清单（/release-manifest.json ${mf.error || `HTTP ${mf.status}`}）：该站点不是由 bun run release 发布的 P2-52+ 产物。下一步：干净 worktree 跑 bun run release 重新发布。`)
    return finish(report)
  }
  const manifest = mf.json
  report.manifest = { sha: manifest.builtFrom?.sha ?? null, indexName: manifest.chunks?.index?.name ?? null, dropName: manifest.chunks?.drop?.name ?? null, versions: manifest.versions ?? null, markers: manifest.markers ?? [] }
  const mIndex = manifest.chunks?.index?.name ?? null
  const mDrop = manifest.chunks?.drop?.name ?? null
  const mOthers = Array.isArray(manifest.others) ? manifest.others : []

  // 3) 线上 sw.js 运行时真相（2KB 体）
  const sw = await httpGet(`${base}/sw.js?v=${Date.now().toString(36)}`, timeoutMs)
  note('sw.js', '/sw.js', sw.bytes, 'GET', sw.status)
  if (sw.error || !sw.ok) {
    addError('UNREACHABLE', `sw.js 不可达：${base}/sw.js（${sw.error || `HTTP ${sw.status}`}）。这是资源可达性问题，不是标记缺失。`)
  }
  const onlineSw = /CACHE_VERSION\s*=\s*'([^']+)'/.exec(sw.text)?.[1] ?? null

  // 4) 断言①：清单 index 名 == 线上 HTML 实际引用
  if (mIndex != null && mIndex !== htmlAssets.indexJs) {
    addError('MANIFEST_STALE', `清单陈旧 [index]：清单声明 ${mIndex}，线上 HTML 引用 ${htmlAssets.indexJs || '无'}。可能有人绕过 bun run release 发了一次。下一步：干净 worktree 跑 bun run release 重新发布。`)
  }
  report.chunks.dropJs = mDrop

  // 5) 断言②：清单版本 == 仓内源码
  if (manifest.versions?.sw !== expected.swVersion || manifest.versions?.level !== expected.levelVersion) {
    addError('VERSION_MISMATCH', `清单版本与源码不符：清单 sw=${manifest.versions?.sw} level=${manifest.versions?.level}，仓内 sw=${expected.swVersion} level=${expected.levelVersion}。下一步：确认源码版本已随干净 worktree 的 release 发布。`)
  }
  // 6) 断言③：线上 sw 实际版本 == 清单版本
  if (sw.ok && onlineSw !== manifest.versions?.sw) {
    addError('VERSION_MISMATCH', `线上 sw 版本与清单不符：线上 CACHE_VERSION='${onlineSw}'，清单 '${manifest.versions?.sw}'（/sw.js）。下一步：确认 public/sw.js 已随 release 发布。`)
  }

  // 7) 断言④：清单标记集合 == 仓内；每条 hit===true
  const repoIds = repoMarkers.map((m) => m.id)
  const mfIds = report.manifest.markers.map((m) => m.id)
  if (JSON.stringify([...repoIds].sort()) !== JSON.stringify([...mfIds].sort())) {
    addError('MARKER_MISSING', `清单标记集合与仓内 markers.json 不一致：仓内 [${repoIds.join(', ')}]，清单 [${mfIds.join(', ')}]。`)
  }
  for (const mm of report.manifest.markers) {
    if (mm.hit !== true) addError('MARKER_MISSING', `清单标记未命中：${mm.id}（清单声明 hit=false）。下一步：核对源码标记是否被压缩改写，重新发布。`)
    const entry = { id: mm.id, target: mm.target, kind: mm.kind, status: mm.hit ? 'hit' : 'missing', expected: mm.expected, actual: null }
    report.markers.push(entry)
  }

  // 8) 断言⑤：chunk HEAD 200 且 Content-Length == 清单字节
  const probes = []
  if (mIndex) probes.push({ label: 'index', name: mIndex, url: `${base}/assets/${mIndex}`, expectBytes: manifest.chunks.index.bytes })
  if (mDrop) probes.push({ label: 'drop', name: mDrop, url: `${base}/assets/${mDrop}`, expectBytes: manifest.chunks.drop.bytes })
  for (const o of mOthers) probes.push({ label: 'other', name: o.name, url: `${base}/assets/${o.name}`, expectBytes: o.bytes })
  for (const p of probes) {
    const r = await probeHead(p.url, timeoutMs)
    note(`chunk-${p.label}`, `/assets/${p.name}`, r.bodyBytes, r.method, r.status)
    if (!r.ok) {
      addError('CHUNK_MISSING', `chunk 缺产物：${p.name}（${r.method} ${r.status}${r.error ? `，${r.error}` : ''}）。下一步：核对 assets 是否完整发布；404 通常意味着 chunk 未上传或被并行线覆盖。`)
      continue
    }
    const len = Number(r.headers['content-length'] || 0)
    if (p.expectBytes != null && len !== p.expectBytes) {
      addError('CHUNK_SIZE_MISMATCH', `chunk 体积不符：${p.name} 清单 ${p.expectBytes}B，实际 Content-Length=${len}B。可能上传不完整或半上传。下一步：干净 worktree 重跑 bun run release 重新发布。`)
    }
  }

  // 引擎文件只探可达（不下载体、不比对体积）：level.js / host.html
  for (const [label, url] of [['level.js', `${base}/marble-drop/js/level.js`], ['host.html', `${base}/marble-drop/host.html`]]) {
    const r = await probeHead(url, timeoutMs, true)
    note(label, url.replace(base, ''), r.bodyBytes, r.method, r.status)
    if (!r.ok) addError('CHUNK_MISSING', `${label} 不可达：${url}（${r.method} ${r.status}${r.error ? `，${r.error}` : ''}）。`)
  }

  // 9) 断言⑥：缓存头（assets 走 HEAD；其余复用已下载响应头；清单头来自清单 GET）
  const headerChecks = []
  if (mIndex) {
    const h = await httpHead(`${base}/assets/${mIndex}`, timeoutMs)
    headerChecks.push({ label: '/assets/* immutable', path: `/assets/${mIndex}`, expect: (cc) => /immutable/.test(cc) && /max-age=31536000/.test(cc), headers: h.headers, method: 'HEAD', ok: h.ok })
    note('header-assets', `/assets/${mIndex}`, 0, 'HEAD', h.status)
  }
  headerChecks.push({ label: '/ no-cache', path: '/', expect: (cc) => /no-cache/.test(cc), headers: home.headers, method: 'GET', ok: true })
  headerChecks.push({ label: '/sw.js no-cache', path: '/sw.js', expect: (cc) => /no-cache/.test(cc), headers: sw.headers, method: 'GET', ok: sw.ok })
  const idxHtml = await httpGet(`${base}/index.html?v=${Date.now().toString(36)}`, timeoutMs)
  note('index.html', '/index.html', idxHtml.bytes, 'GET', idxHtml.status)
  if (!idxHtml.error && idxHtml.ok) {
    headerChecks.push({ label: '/index.html no-cache', path: '/index.html', expect: (cc) => /no-cache/.test(cc), headers: idxHtml.headers, method: 'GET', ok: true })
  } else {
    addError('UNREACHABLE', `index.html 不可达：${base}/index.html（${idxHtml.error || `HTTP ${idxHtml.status}`}）。`)
  }
  headerChecks.push({ label: '/release-manifest.json max-age=60', path: '/release-manifest.json', expect: (cc) => /max-age=60/.test(cc) && !/immutable/.test(cc), headers: mf.headers, method: 'GET', ok: mf.present })

  for (const chk of headerChecks) {
    const cc = chk.headers['cache-control'] || ''
    const ok = chk.ok && chk.expect(cc)
    report.headers.push({ label: chk.label, path: chk.path, status: ok ? 'ok' : 'bad', actual: cc, method: chk.method })
    if (!ok) addError('HEADER_BAD', `缓存头不符 [${chk.label}]：${chk.path} 实际 cache-control="${cc}"。下一步：核对 public/_headers 与平台静态托管配置。`)
  }

  // 10) 分片残留只读观测（P2-58）：warn 只记录，不进 errors、不影响退出码；缺 secret 记 unknown。
  report.residue = await probeResidue({ base, secret: residueSecret, timeoutMs })

  // 11) 预算自断言（实测字节，不虚标）——在 finish 里统一计算，早退路径也带真实字节。
  return finish(report, budget)
}

function finish(report, budget) {
  report.totalBytes = report.bytesByRequest.reduce((s, r) => s + r.bytes, 0)
  if (report.totalBytes > budget) {
    report.errors.push({ class: 'BUDGET', message: `下载预算超限：实测 ${report.totalBytes}B > 预算 ${budget}B。回落办法：lite 仅作弱网判活，超预算时改跑完整 patrol:prod:quick；检查是否误下了大体积体。` })
  }
  report.finishedAt = new Date().toISOString()
  report.durationSec = +((new Date(report.finishedAt) - new Date(report.startedAt)) / 1000).toFixed(2)
  report.ok = report.errors.length === 0
  report.verdict = report.ok ? 'pass' : 'fail'
  return report
}

async function main() {
  const args = parseArgs(process.argv)
  const root = repoRoot()
  const report = await evaluateLite({ base: args.base, budget: args.budget, timeoutMs: args.timeout, root, residueSecret: resolveResidueSecret() })

  const outDir = args.out || join(root, 'output/p252')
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
