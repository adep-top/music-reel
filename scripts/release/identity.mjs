// 发布身份校验共享层（P2-50）：release 入口、verify:prod-markers、patrol:prod:quick 共用同一套判断。
// 口径：
// - 期望值（sw.js CACHE_VERSION、level.js LEVEL_VERSION、本地构建 chunk 名）全部从仓库/本地产物解析，不写死字符串；
// - 打包产物是确定性的：同一 commit + 同一 committed 输入，干净 worktree 两次 build 产出相同 chunk 文件名（已实测两棵独立 worktree 逐字节一致）；
// - 线上校验分两类：「下载失败/超时」= 环境问题，记 unknown，不算红；「chunk 完整下到、标记就是没有 / chunk 名不符」= 真红；
// - 所有红都给可读归因：哪个 chunk / 哪条标记 / 期望 vs 实际 / 下一步。
import { spawnSync } from 'node:child_process'
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { createHash } from 'node:crypto'

const ASSET_RE = /assets\/(index-[A-Za-z0-9_-]+\.js|Drop-[A-Za-z0-9_-]+\.js)/g
const DROP_REF_RE = /assets\/(Drop-[A-Za-z0-9_-]+\.js)/
// 单次巡检/发布的运行戳：给非 immutable 抓取加破缓存参数，避免 CDN/本地缓存返回 10 分钟内的旧副本误判。
const RUN_STAMP = Date.now().toString(36)

/** 给 URL 加一次性破缓存参数（仅用于非 immutable 抓取；见下文字段说明）。 */
function bust(url) {
  return url.includes('?') ? `${url}&v=${RUN_STAMP}` : `${url}?v=${RUN_STAMP}`
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 判定一次抓取是否属于「环境不可达」（连不上 / 超时 / 被掐断 / 非 200），而非产物真缺。 */
export function isFetchUnreachable(res) {
  if (!res) return true
  if (res.status === 0) return true
  if (res.ok) return false
  const msg = String(res.error || '')
  return /aborted|timeout|fetch failed|network|econnrefused|terminated|socket hang/i.test(msg)
}

/**
 * 带一次退避重试的 GET。关键资源（首页 / index chunk / manifest / sw / level / drop）
 * 抓取失败先按 `backoffMs` 退避重试一次再定性；重试结果挂在 `attempts` 上进报告。
 * `fetchImpl` 可注入便于离线反证（默认全局 fetch）。
 */
async function httpGetWithRetry(url, { timeoutMs = 15000, retries = 1, backoffMs = 800, fetchImpl = null, method = 'GET', headers } = {}) {
  const impl = fetchImpl || fetch
  let last = null
  for (let i = 0; i <= retries; i++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await impl(url, { method, headers, signal: ctrl.signal, redirect: 'follow' })
      const text = await res.text()
      last = { ok: res.ok, status: res.status, text, headers: Object.fromEntries(res.headers), error: null, attempts: i + 1 }
      if (res.ok) return last
    } catch (e) {
      last = { ok: false, status: 0, text: '', headers: {}, error: String(e?.message || e), attempts: i + 1 }
    } finally {
      clearTimeout(timer)
    }
    if (i < retries) await sleep(backoffMs)
  }
  return last
}

/** 本次构建进程的解释器身份（manifest `runtime` 字段的唯一来源）。 */
export function currentRuntime() {
  return { exec: basename(process.execPath), node: process.versions.node ?? null, bun: process.versions.bun ?? null }
}

/** runtime 签名规范化：用于两侧相等比对；缺记录返回 null（未知，不判红）。 */
export function runtimeCanon(x) { return x ? JSON.stringify(x) : null }

export function repoRoot() {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' })
  return resolve((r.stdout || '').trim())
}

export function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return { code: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() }
}

/** 从仓库源码解析期望版本：sw.js 的 CACHE_VERSION、level.js 的 LEVEL_VERSION */
export function readRepoExpectations(root) {
  const sw = readFileSync(join(root, 'public/sw.js'), 'utf8')
  const level = readFileSync(join(root, 'public/marble-drop/js/level.js'), 'utf8')
  const swVersion = /CACHE_VERSION\s*=\s*'([^']+)'/.exec(sw)?.[1] ?? null
  const levelVersion = /LEVEL_VERSION\s*=\s*(\d+)/.exec(level)?.[1] ?? null
  return { swVersion, levelVersion }
}

/** 平台侧权威文件清单（adep site info --json）：返回 [{path, size, updatedAt, contentType}] */
export function platformSiteInfo(root) {
  // 只读调用，失败重试 2 次（1.5s / 3s 退避）：平台网关偶发 502 / 本机对 adep.top 的连接抖动
  // 不该让已经上传成功的发布卡在「读清单」这一步——重试仍失败才抛，错误里带最后一次归因。
  let lastErr = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = spawnSync('adep', ['site', 'info', '--json'], {
      cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    })
    if (r.status === 0) {
      let env = null
      try { env = JSON.parse(r.stdout) } catch { env = null }
      if (env?.ok) return env.data.files || []
      lastErr = new Error(`adep site info 返回未成功：${JSON.stringify(env ?? r.stdout).slice(-300)}`)
    } else {
      // 两路都带上：bun 包装器只把 `error: "adep" exited with code 1` 写 stderr，真正的归因
      //（如 SERVER_UNREACHABLE / HTTP 502）在 stdout 的 JSON 里，只取 stderr 会看不出原因。
      const both = [r.stderr, r.stdout].filter(Boolean).join(' | ').trim()
      lastErr = new Error(`adep site info 失败（exit ${r.status ?? 'null'}）：${both.slice(-800)}`)
    }
    if (attempt < 3) spawnSync('sleep', [attempt === 1 ? '1.5' : '3'], { encoding: 'utf8' })
  }
  throw lastErr
}

export function extractAssets(html) {
  const out = { indexJs: null, dropJs: null }
  for (const m of html.matchAll(ASSET_RE)) {
    const name = m[1]
    if (name.startsWith('index-')) out.indexJs = name
    else if (name.startsWith('Drop-')) out.dropJs = name
  }
  return out
}

/**
 * P2-54-3：平台进程态「假活」前置判据。HTTP 200 但 body 是网关错误文本 / 明显非产物形态时，
 * 责任在平台而非产物，重发无用；必须先于清单/标记/缓存头判定，且不得吞掉真产物问题（MANIFEST_MISSING 等）。
 * 口径：先看 body 再看状态码，healthy ≠ 能用。
 * @param {object} o
 * @param {string} o.text 响应体原文
 * @param {number} o.bytes 响应体字节数
 * @param {number} o.status HTTP 状态码
 * @param {'html'|'manifest'} o.kind 首页 HTML 还是产物清单
 */
export function detectPlatformClosed({ text = '', bytes = 0, status = 0, kind = 'html' }) {
  const trimmed = String(text).trim()
  // 1) 签名命中：平台/网关坏态下回的固定错误文本（最确定的平台信号）。
  if (/connection is closed\.?/i.test(trimmed)) {
    return { closed: true, reason: `HTTP ${status} 但 body 是平台错误文本（Connection is closed.，${bytes}B），站点对用户表现为全站不可用` }
  }
  // 2) 明显异常形态：首页短到不含 HTML 骨架；清单非 JSON 且极短且非 HTML 回落。
  //    阈值留有余量，正常短响应（含 <html> 骨架 / 合法 JSON）不会被判死。
  if (kind === 'html') {
    if (status === 200 && bytes > 0 && bytes < 300 && !/<html/i.test(trimmed)) {
      return { closed: true, reason: `HTTP 200 但首页仅 ${bytes}B 且不含 <html> 骨架，明显不是发布产物` }
    }
  } else if (kind === 'manifest') {
    let jsonOk = false
    try { JSON.parse(trimmed); jsonOk = true } catch { /* 非 JSON */ }
    if (status === 200 && !jsonOk && bytes > 0 && bytes < 100 && !/<html/i.test(trimmed)) {
      return { closed: true, reason: `HTTP 200 但清单非 JSON 且仅 ${bytes}B（${trimmed.slice(0, 40)}），明显不是发布产物` }
    }
  }
  return { closed: false, reason: null }
}

/** PLATFORM_CLOSED 错误码（与 patrol-lite 分类表互不重叠）。 */
export const PLATFORM_CLOSED_CODE = 'PLATFORM_CLOSED'

/** PLATFORM_CLOSED 统一文案：一眼区分责任方，不给「重发」误导（不含错误码括号，码由调用方分类层补）。 */
export function platformClosedMessage(detected) {
  return `平台进程态异常：${detected.reason}。这不是我们的产物问题，重发无用；处置：平台侧 docker restart adep-app（数据在 volume，WAL 崩溃安全），恢复后重跑本巡检。铁律：先看 body 再看状态码，healthy ≠ 能用。`
}

/** 拉取线上产物清单 release-manifest.json（P2-52）。返回 { present, status, json, text, bytes, headers, error, attempts }。 */
export async function fetchManifest(base, { timeoutMs = 15000, fetchImpl = null } = {}) {
  const res = await httpGetWithRetry(bust(`${base}/release-manifest.json`), { timeoutMs, fetchImpl, retries: 1, backoffMs: 800 })
  const headers = res.headers || {}
  const bytes = Buffer.byteLength(res.text || '')
  if (!res.ok) return { present: false, status: res.status, json: null, text: res.text || '', bytes, headers, error: res.error || `HTTP ${res.status}`, attempts: res.attempts }
  let json = null
  try { json = JSON.parse(res.text) } catch (e) { return { present: false, status: res.status, json: null, text: res.text || '', bytes, headers, error: `非 JSON：${e.message}`, attempts: res.attempts } }
  return { present: true, status: res.status, json, text: res.text || '', bytes, headers, error: null, attempts: res.attempts }
}

/** 读本地构建目录里的清单（release 流程本机预检/门禁比对用）。 */
export function readLocalManifest(builtDir) {
  const p = join(builtDir, 'release-manifest.json')
  if (!existsSync(p)) return null
  try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return null }
}

function dropRefInIndex(indexJs) {
  return DROP_REF_RE.exec(indexJs)?.[1] ?? null
}

async function httpGet(url, { timeoutMs = 15000, fetchImpl = null, retries = 1 } = {}) {
  return httpGetWithRetry(url, { timeoutMs, fetchImpl, retries, backoffMs: 800 })
}

/** HEAD 只读响应头（不拉 body）；弱网下避免为一条 immutable 头断言下载 273KB。 */
async function httpHead(url, { timeoutMs = 15000, fetchImpl = null } = {}) {
  const impl = fetchImpl || fetch
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await impl(url, { method: 'HEAD', signal: ctrl.signal, redirect: 'follow', headers: { 'Accept-Encoding': 'identity' } })
    return { ok: res.ok, status: res.status, headers: Object.fromEntries(res.headers), error: null }
  } catch (e) {
    return { ok: false, status: 0, headers: {}, error: String(e?.message || e) }
  } finally {
    clearTimeout(timer)
  }
}

function markerEval(marker, text) {
  if (text == null) return { hit: false, value: null, unknown: true }
  const re = new RegExp(marker.pattern)
  const m = re.exec(text)
  if (marker.kind === 'version') return { hit: !!m, value: m?.[1] ?? null, unknown: false }
  return { hit: !!m, value: null, unknown: false }
}

function markerTargetPath(target, onlineDropJs) {
  if (target === 'sw') return '/sw.js'
  if (target === 'level') return '/marble-drop/js/level.js'
  if (target === 'drop') return `/assets/${onlineDropJs || '?'}`
  return `/${target}`
}

/** 从平台文件清单取 index/Drop 身份（同名遗留 chunk 按 updatedAt 取最新）+ 最新 updatedAt + 垃圾文件观测 */
export function pickSiteIdentity(files) {
  const newest = (re) => files.filter((f) => re.test(f.path)).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))[0] || null
  const indexEntry = newest(/^site\/assets\/index-[A-Za-z0-9_-]+\.js$/)
  const dropEntry = newest(/^site\/assets\/Drop-[A-Za-z0-9_-]+\.js$/)
  const latest = files.map((f) => f.updatedAt).filter(Boolean).sort().pop() || null
  const junkFiles = files.filter((f) => /(^|\/)\.DS_Store$/.test(f.path)).map((f) => ({ path: f.path, size: f.size, updatedAt: f.updatedAt }))
  return {
    indexJs: indexEntry?.path.split('/').pop() || null,
    dropJs: dropEntry?.path.split('/').pop() || null,
    indexSize: indexEntry?.size ?? null,
    dropSize: dropEntry?.size ?? null,
    indexUpdatedAt: indexEntry?.updatedAt ?? null,
    dropUpdatedAt: dropEntry?.updatedAt ?? null,
    latestUpdatedAt: latest,
    junkFiles,
  }
}

/**
 * 跑线上身份校验。
 * @param {object} opt
 * @param {string} opt.root 仓库根
 * @param {string} opt.base 线上站址（不带尾斜杠）
 * @param {string} [opt.builtDir] 本地构建产物目录（release 流程提供；纯线上校验可缺省）
 * @param {string} [opt.simulateMissingMarker] 反证开关：强制该 id 标记判缺失（不落生产脏改动）
 * @param {boolean} [opt.simulateStaleOnlineChunk] 反证开关：强制线上 chunk 身份判不符
 * @param {boolean} [opt.assertChunkMatch] 发布后复核才比对 chunk 名（本地预检阶段线上还是旧产物，不参与比对）
 * @param {boolean} [opt.adopt] 认领模式：跳过账本比对（由调用方把当前线上身份落账）
 * @param {object} [opt.ledger] 本机发布账本（仅纯线上校验时用于比对历史身份）
 * @param {Function} [opt.fetchImpl] 注入的 fetch 实现（离线反证用；默认全局 fetch）
 */
export async function evaluateIdentity({ root, base, builtDir, simulateMissingMarker = null, simulateStaleOnlineChunk = false, assertChunkMatch = false, adopt = false, ledger = null, simulateUnreachable = false, simulateStaleManifest = false, simulateStaleIndexMd5 = false, fetchImpl = null }) {
  const markers = JSON.parse(readFileSync(join(root, 'scripts/release/markers.json'), 'utf8')).markers
  const expected = readRepoExpectations(root)
  const report = { ok: true, expected, platformClosed: false, local: { indexJs: null, dropJs: null }, online: { indexJs: null, dropJs: null, swVersion: null, levelVersion: null }, chunkCheck: { indexMatch: null, dropMatch: null }, manifest: null, markers: [], headers: [], errors: [], envMissing: [], warnings: [], runtimeCheck: null, retries: [] }

  // 门禁反证：模拟平台不可达，全部校验项记 unknown（不发真实网络请求）。
  if (simulateUnreachable) {
    for (const m of markers) {
      report.markers.push({ id: m.id, target: m.target, pattern: m.pattern, status: 'unknown', required: m.required, desc: m.desc, localHit: null, expected: m.kind === 'version' ? (m.target === 'sw' ? expected.swVersion : expected.levelVersion) : null, actual: null })
    }
    for (const label of ['/assets/* immutable', '/index.html no-cache', '/ no-cache', '/sw.js no-cache']) {
      report.headers.push({ path: '/', status: 'unknown', actual: null, label, detail: '模拟平台不可达' })
    }
    report.envMissing.push('模拟平台不可达（--simulate-verify-unreachable）：所有线上校验项记 unknown。')
    return report
  }

  // ---- 本地构建产物（release 流程） ----
  if (builtDir && existsSync(join(builtDir, 'index.html'))) {
    const localHtml = readFileSync(join(builtDir, 'index.html'), 'utf8')
    Object.assign(report.local, extractAssets(localHtml))
    if (report.local.indexJs) {
      const localIndex = readFileSync(join(builtDir, 'assets', report.local.indexJs), 'utf8')
      report.local.dropJs = dropRefInIndex(localIndex) || report.local.dropJs
    }
  }

  // ---- 线上抓取 ----
  // / 入口 HTML 为 no-cache，但仍走破缓存参数，避免任何中间层返回旧副本。
  const home = await httpGet(bust(`${base}/`), { fetchImpl })
  if (home.error || !home.ok) {
    report.envMissing.push(`首页 ${base}/ 抓取失败：${home.error || `HTTP ${home.status}`}（attempts=${home.attempts}）`)
    return report
  }
  if (home.attempts > 1) report.retries.push({ resource: 'home', attempts: home.attempts, status: home.status })
  // P2-54-3：平台假活前置判据——先于产物判定，命中即责任在平台，跳过后续标记/清单/缓存头断言。
  const homeClosed = detectPlatformClosed({ text: home.text, bytes: Buffer.byteLength(home.text), status: home.status, kind: 'html' })
  if (homeClosed.closed) {
    report.platformClosed = true
    report.ok = false
    report.errors.push(`[${PLATFORM_CLOSED_CODE}] ${platformClosedMessage(homeClosed)}`)
    return report
  }
  const onlineAssets = extractAssets(home.text)
  report.online.indexJs = onlineAssets.indexJs
  report.online.dropJs = onlineAssets.dropJs

  let onlineIndex = ''
  let onlineIndexStatus = 0
  let onlineIndexMd5 = null
  if (onlineAssets.indexJs) {
    // /assets/* 为 immutable-by-name，文件名带内容哈希，按现状不加破缓存。
    const idx = await httpGet(`${base}/assets/${onlineAssets.indexJs}`, { fetchImpl })
    if (!idx.error && idx.ok) {
      onlineIndex = idx.text
      onlineIndexStatus = idx.status
      onlineIndexMd5 = createHash('md5').update(Buffer.from(idx.text, 'utf8')).digest('hex')
      report.online.dropJs = dropRefInIndex(onlineIndex) || onlineAssets.dropJs
      if (idx.attempts > 1) report.retries.push({ resource: 'index-chunk', attempts: idx.attempts, status: idx.status })
    } else {
      report.envMissing.push(`index chunk ${onlineAssets.indexJs} 抓取失败：${idx.error || `HTTP ${idx.status}`}（attempts=${idx.attempts}）`)
    }
  }

  const onlineText = {}
  for (const target of ['sw', 'level', 'drop']) {
    const file = markers.find((m) => m.target === target)
    if (!file) continue
    let url
    if (target === 'sw') {
      // sw.js 为 no-cache：SW 每次需校验更新，按现状不加破缓存（避免缓存浏览器侧 SW 取旧副本）。
      url = `${base}/sw.js`
    } else if (target === 'level') {
      // /marble-drop/* 仅 max-age=600（10 分钟），CDN 可能给旧副本；必须加破缓存参数，否则 LEVEL_VERSION 可能误判。
      url = bust(`${base}/marble-drop/js/level.js`)
    } else {
      url = `${base}/assets/${report.online.dropJs || '?'}`
    }
    const res = await httpGet(url, { fetchImpl })
    if (res.error || !res.ok) {
      onlineText[target] = null
      report.envMissing.push(`${target} ${url} 抓取失败：${res.error || `HTTP ${res.status}`}（attempts=${res.attempts}）`)
    } else {
      onlineText[target] = res.text
      if (res.attempts > 1) report.retries.push({ resource: target, attempts: res.attempts, status: res.status })
    }
  }

  if (onlineText.sw != null) {
    const m = /CACHE_VERSION\s*=\s*'([^']+)'/.exec(onlineText.sw)
    report.online.swVersion = m?.[1] ?? null
  }
  if (onlineText.level != null) {
    const m = /LEVEL_VERSION\s*=\s*(\d+)/.exec(onlineText.level)
    report.online.levelVersion = m?.[1] ?? null
  }

  // ---- 逐条标记判定 ----
  for (const marker of markers) {
    const onlineEval = markerEval(marker, onlineText[marker.target])
    let localHit = null
    if (builtDir) {
      let localText = null
      if (marker.target === 'drop' && report.local.dropJs) {
        const p = join(builtDir, 'assets', report.local.dropJs)
        if (existsSync(p)) localText = readFileSync(p, 'utf8')
      } else if (marker.target === 'sw') localText = readFileSync(join(root, 'public/sw.js'), 'utf8')
      else if (marker.target === 'level') localText = readFileSync(join(root, 'public/marble-drop/js/level.js'), 'utf8')
      localHit = markerEval(marker, localText).hit
    }
    let status = onlineEval.unknown ? 'unknown' : onlineEval.hit ? 'hit' : 'missing'
    if (simulateMissingMarker === marker.id) status = 'missing'

    const entry = { id: marker.id, target: marker.target, pattern: marker.pattern, status, required: marker.required, desc: marker.desc, localHit, expected: marker.kind === 'version' ? (marker.target === 'sw' ? expected.swVersion : expected.levelVersion) : null, actual: onlineEval.value }
    if (marker.kind === 'version' && onlineEval.hit) {
      if (onlineEval.value !== entry.expected) {
        status = 'missing'
        entry.status = status
        report.errors.push(`版本不符 [${marker.id}]：期望 ${entry.expected}，线上 ${onlineEval.value}（${markerTargetPath(marker.target, report.online.dropJs)}）。下一步：确认仓库 ${marker.repoFile} 是否已发布，干净 worktree 跑 bun run release 重新发布。`)
      }
    }
    if (status === 'missing') {
      report.ok = false
      report.errors.push(`标记缺失 [${marker.id}]（${marker.target}=${markerTargetPath(marker.target, report.online.dropJs)}）：${marker.desc}。期望命中 /${marker.pattern}/，线上 chunk ${report.online.dropJs || report.online.indexJs || '?'}。下一步：在干净 worktree 跑 bun run release 重新发布；若仍缺失，核对源码该标记是否被压缩改写。`)
    }
    report.markers.push(entry)
  }

  // ---- P2-52 产物清单（release-manifest.json）核对 ----
  const manifestRes = await fetchManifest(base, { fetchImpl })
  const mrep = {
    present: manifestRes.present, status: manifestRes.status, bytes: manifestRes.bytes,
    sha: null, indexName: null, dropName: null, versions: null, runtime: null, markers: [],
    checks: { indexMatch: null, dropMatch: null, versionsMatch: null, shaMatch: null, markersConsistent: null, indexMd5Match: null },
    errors: [],
  }
  report.manifest = mrep
  if (manifestRes.attempts > 1) report.retries.push({ resource: 'manifest', attempts: manifestRes.attempts, status: manifestRes.status })
  if (!manifestRes.present) {
    // P2-54-3：清单也是平台假活信号之一（200 + 极短错误文本）；与真产物缺清单（MANIFEST_MISSING）分开。
    const mfClosed = detectPlatformClosed({ text: manifestRes.text, bytes: manifestRes.bytes, status: manifestRes.status, kind: 'manifest' })
    if (mfClosed.closed) {
      report.platformClosed = true
      report.ok = false
      report.errors.push(`[${PLATFORM_CLOSED_CODE}] ${platformClosedMessage(mfClosed)}`)
      return report
    }
    // 取不到（aborted/超时/连接失败/非 200）归环境 unknown，不得派生「清单与线上不一致」类硬红；
    // 只有 200 但正文确实非 JSON/缺失清单，才判真产物问题。
    if (isFetchUnreachable(manifestRes)) {
      report.envMissing.push(`清单 /release-manifest.json 抓取失败：${manifestRes.error || `HTTP ${manifestRes.status}`}（attempts=${manifestRes.attempts}），记 unknown 不判红。`)
    } else {
      mrep.errors.push(`产物未带清单（/release-manifest.json ${manifestRes.error || `HTTP ${manifestRes.status}`}）：该站点不是由 bun run release 发布的 P2-52+ 产物。下一步：干净 worktree 跑 bun run release 重新发布。`)
      report.ok = false
    }
  } else {
    const mf = manifestRes.json
    mrep.sha = mf.builtFrom?.sha ?? null
    mrep.indexName = mf.chunks?.index?.name ?? null
    mrep.dropName = mf.chunks?.drop?.name ?? null
    mrep.versions = mf.versions ?? null
    mrep.runtime = mf.runtime ?? null
    mrep.markers = Array.isArray(mf.markers) ? mf.markers : []

    const idxMatch = mrep.indexName != null && mrep.indexName === report.online.indexJs
    mrep.checks.indexMatch = idxMatch
    if (!idxMatch) {
      report.errors.push(`清单陈旧 [index]：清单声明 ${mrep.indexName || '无'}，线上 HTML 引用 ${report.online.indexJs || '无'}。可能有人绕过 bun run release 发了一次。下一步：干净 worktree 跑 bun run release 重新发布。`)
      report.ok = false
    }
    // P2-63：HTML 引用的 index chunk 必须 200 + md5 与清单记录一致（名级比对之外再加完整性校验）。
    // chunk 没抓到（环境问题）时 md5 记 null，归 envMissing 不判红；抓到但 md5 不符才判红。
    if (idxMatch && onlineIndexMd5) {
      const expectedMd5 = mf.chunks?.index?.md5 ?? null
      if (expectedMd5 == null) {
        mrep.checks.indexMd5Match = false
        report.errors.push('清单完整性不符 [index]：清单未记录 index chunk md5（旧版清单？），无法做逐字节比对。')
        report.ok = false
      } else if (onlineIndexStatus !== 200) {
        mrep.checks.indexMd5Match = false
        report.errors.push(`清单完整性不符 [index]：chunk ${mrep.indexName} 状态 ${onlineIndexStatus}（须 200）。`)
        report.ok = false
      } else if (expectedMd5 !== onlineIndexMd5) {
        mrep.checks.indexMd5Match = false
        report.errors.push(`清单完整性不符 [index]：chunk ${mrep.indexName} 200 但 md5 不符（清单 ${expectedMd5.slice(0, 10)}，线上 ${onlineIndexMd5.slice(0, 10)}）。`)
        report.ok = false
      } else {
        mrep.checks.indexMd5Match = true
      }
    }
    if (simulateStaleIndexMd5) {
      report.errors.push('清单完整性不符（反证模拟）：强制判 index chunk md5 与清单不符。')
      report.ok = false
    }
    const dropMatch = mrep.dropName != null && mrep.dropName === report.online.dropJs
    mrep.checks.dropMatch = dropMatch
    if (!dropMatch) {
      report.errors.push(`清单陈旧 [drop]：清单声明 ${mrep.dropName || '无'}，线上实际 ${report.online.dropJs || '无'}。下一步：核对是否被并行线/其它机器覆盖。`)
      report.ok = false
    }
    const versionsMatch = mrep.versions?.sw === expected.swVersion && mrep.versions?.level === expected.levelVersion
    mrep.checks.versionsMatch = versionsMatch
    if (!versionsMatch) {
      report.errors.push(`清单版本与源码不符：清单 sw=${mrep.versions?.sw} level=${mrep.versions?.level}，仓内 sw=${expected.swVersion} level=${expected.levelVersion}。下一步：确认源码版本已随干净 worktree 的 release 发布。`)
      report.ok = false
    }
    // 账本 sha 比对只在纯线上巡检模式（无 builtDir）跑：发布门禁流程拿旧账本比对新发布 sha 是误判，
    // 发布侧由 publish.mjs 把线上清单 sha 与本次 worktree 构建 sha 比对。
    if (!builtDir && ledger?.latest?.sha) {
      const shaMatch = mrep.sha === ledger.latest.sha
      mrep.checks.shaMatch = shaMatch
      if (!shaMatch) {
        report.errors.push(`清单 sha 与账本不符：清单 ${mrep.sha?.slice(0, 12)}，账本 ${ledger.latest.sha.slice(0, 12)}。可能被并行线/其它机器绕过 release 覆盖；确认是他人正常发布则 --adopt 认领。`)
        report.ok = false
      }
    }
    // 运行时比对（P2-67 前序）：同 commit 产物 md5 若变了，先分清是解释器换了还是代码变了。
    // 不一致只记 warn + 记账，绝不 fatal / 不进 errors；任一侧缺记录（旧 schema=1 / 旧账本）记 unknown 不判红。
    if (!builtDir && ledger) {
      const ledgerRt = ledger.latest?.runtime ?? null
      const onlineRt = mrep.runtime ?? null
      if (ledgerRt == null || onlineRt == null) {
        report.runtimeCheck = { online: onlineRt, ledger: ledgerRt, match: null, missing: ledgerRt == null ? 'ledger' : 'manifest' }
      } else {
        const match = runtimeCanon(ledgerRt) === runtimeCanon(onlineRt)
        report.runtimeCheck = { online: onlineRt, ledger: ledgerRt, match }
        if (!match) {
          report.warnings.push(`运行时不一致：线上清单 ${JSON.stringify(onlineRt)}，账本 ${JSON.stringify(ledgerRt)}；同 commit 产物 md5 变化可能来自解释器，不是代码变更。`)
        }
      }
    }
    const repoIds = markers.map((m) => m.id)
    const mfIds = mrep.markers.map((m) => m.id)
    const setOk = JSON.stringify([...repoIds].sort()) === JSON.stringify([...mfIds].sort())
    mrep.checks.markersConsistent = setOk
    if (!setOk) {
      report.errors.push(`清单标记集合与仓内 markers.json 不一致：仓内 [${repoIds.join(', ')}]，清单 [${mfIds.join(', ')}]。`)
      report.ok = false
    }
    for (const mm of mrep.markers) {
      if (mm.hit !== true) {
        report.errors.push(`清单标记未命中：${mm.id}（清单声明 hit=false）。`)
        report.ok = false
      }
      const onlineEntry = report.markers.find((x) => x.id === mm.id)
      if (onlineEntry) {
        // 线上取不到（unknown，环境/超时/非 200）不与清单比对：禁止把「取不到」当成「没有」派生硬红。
        if (onlineEntry.status === 'unknown') continue
        const onlineHit = onlineEntry.status === 'hit'
        if (mm.hit !== onlineHit) {
          report.errors.push(`清单与线上实际 grep 不一致：${mm.id} 清单 hit=${mm.hit}，线上 ${onlineHit ? '命中' : '未命中'}。不许只信一边。`)
          report.ok = false
        }
      }
    }
  }
  if (simulateStaleManifest) {
    report.errors.push('清单陈旧（反证模拟）：强制判 manifest 与本次发布/账本不符。')
    report.ok = false
  }

  // ---- chunk 名身份比对（确定性打包：同 commit + 同 committed 输入 → 同名产物） ----
  // release 复核模式（builtDir）：线上 index/Drop 名必须等于本次 worktree 构建产物名。
  // 纯线上巡检模式：有本机账本时，线上名必须等于账本最近一次本机发布记录；无账本跳过该项。
  const slotErr = (slot, expected, actual, where) =>
    `chunk 身份不符 [${slot}]：${where}期望 ${expected}，线上 ${actual}。下一步：在干净 worktree 跑 bun run release 重新发布；若线上仍是旧名，核对是否被并行 agent / 其它机器覆盖。`
  const matchKey = (slot) => (slot === 'indexJs' ? 'indexMatch' : 'dropMatch')
  if (builtDir && assertChunkMatch) {
    for (const slot of ['indexJs', 'dropJs']) {
      const a = report.local[slot], b = report.online[slot]
      if (a && b) {
        const match = a === b
        report.chunkCheck[matchKey(slot)] = match
        if (!match) report.errors.push(slotErr(slot, a, b, '本次构建产物 '))
      }
    }
  } else if (!adopt && ledger?.latest) {
    for (const slot of ['indexJs', 'dropJs']) {
      const exp = ledger.latest[slot], act = report.online[slot]
      if (exp && act) {
        const match = exp === act
        report.chunkCheck[matchKey(slot)] = match
        if (!match) report.errors.push(`线上产物不是本机账本记录的那次发布：账本 ${exp}，线上 ${act}（可能被并行线/其它机器覆盖）。下一步：正常发布走 bun run release；确认是他人正常发布则 bun run verify:prod-markers --adopt 认领并写账本。`)
      }
    }
  }
  if (simulateStaleOnlineChunk) {
    const exp = report.local.indexJs || ledger?.latest?.indexJs || '?'
    report.errors.push(`chunk 身份不符（反证模拟）：期望 ${exp}，线上 ‹模拟不符，此处非真实线上 chunk›。（真实不符时右侧为线上实际 chunk 名。）`)
  }
  report.chunks = { local: { ...report.local }, online: { ...report.online }, chunkCheck: report.chunkCheck }

  // ---- 静态缓存头实测 ----
  const headerChecks = [
    { path: `/assets/${report.online.indexJs || ''}`, expect: (cc) => /immutable/.test(cc) && /max-age=31536000/.test(cc), label: '/assets/* immutable' },
    { path: '/index.html', expect: (cc) => /no-cache/.test(cc), label: '/index.html no-cache' },
    { path: '/', expect: (cc) => /no-cache/.test(cc), label: '/ no-cache' },
    { path: '/sw.js', expect: (cc) => /no-cache/.test(cc), label: '/sw.js no-cache' },
  ]
  for (const chk of headerChecks) {
    // 破缓存只用于 no-cache 的 HTML / 入口；assets 按 immutable-by-name、sw.js 按 no-cache 不加。
    const busted = chk.label.startsWith('/assets/*') || chk.label === '/sw.js no-cache'
    const url = busted ? `${base}${chk.path}` : bust(`${base}${chk.path}`)
    // 大体积 assets 用 HEAD 只读头（弱网不拉 273KB body）；HEAD 不支持/405 或失败再回落 GET。
    const useHead = chk.label.startsWith('/assets/*')
    let res
    if (useHead) {
      res = await httpHead(url, { fetchImpl })
      if (!res.ok || res.status === 405) res = await httpGet(url, { fetchImpl })
    } else {
      res = await httpGet(url, { fetchImpl })
    }
    if (res.error || !res.ok) {
      report.headers.push({ path: chk.path, status: 'unknown', actual: null, label: chk.label, detail: res.error || `HTTP ${res.status}` })
      report.envMissing.push(`${chk.label} 抓取失败：${res.error || `HTTP ${res.status}`}`)
      continue
    }
    const cc = res.headers['cache-control'] || ''
    const ok = chk.expect(cc)
    report.headers.push({ path: chk.path, status: ok ? 'ok' : 'bad', actual: cc, label: chk.label, method: useHead ? 'HEAD' : 'GET' })
    if (!ok) {
      report.ok = false
      report.errors.push(`缓存头不符 [${chk.label}]：${chk.path} 实际 cache-control="${cc}"。下一步：核对 public/_headers 与平台静态托管配置。`)
    }
  }

  // 清单头：max-age=60 且不得 immutable（P2-52）。
  if (manifestRes.present) {
    const cc = manifestRes.headers['cache-control'] || ''
    const ok = /max-age=60/.test(cc) && !/immutable/.test(cc)
    report.headers.push({ path: '/release-manifest.json', status: ok ? 'ok' : 'bad', actual: cc, label: '/release-manifest.json max-age=60', method: 'GET' })
    if (!ok) {
      report.ok = false
      report.errors.push(`缓存头不符 [/release-manifest.json max-age=60]：实际 cache-control="${cc}"（须 max-age=60 且不含 immutable）。下一步：核对 public/_headers。`)
    }
  }

  return report
}

// ---- 本地发布账本（gitignored，output/release/ledger.json） ----
export function ledgerPath(root) {
  return join(root, 'output/release/ledger.json')
}

export function readLedger(root) {
  const p = ledgerPath(root)
  if (!existsSync(p)) return null
  try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return null }
}

export function appendLedger(root, entry) {
  const ledger = readLedger(root) || { entries: [] }
  ledger.entries.unshift(entry)
  ledger.entries = ledger.entries.slice(0, 50)
  ledger.latest = entry
  mkdirSync(join(root, 'output/release'), { recursive: true })
  writeFileSync(ledgerPath(root), JSON.stringify(ledger, null, 2))
  return ledger
}
