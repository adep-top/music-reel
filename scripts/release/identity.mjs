// 发布身份校验共享层（P2-50）：release 入口、verify:prod-markers、patrol:prod:quick 共用同一套判断。
// 口径：
// - 期望值（sw.js CACHE_VERSION、level.js LEVEL_VERSION、本地构建 chunk 名）全部从仓库/本地产物解析，不写死字符串；
// - 线上校验分两类：「下载失败/超时」= 环境问题，记 unknown，不算红；「chunk 完整下到、标记就是没有」= 真红；
// - 所有红都给可读归因：哪个 chunk / 哪条标记 / 期望 vs 实际 / 下一步。
import { spawnSync } from 'node:child_process'
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ASSET_RE = /assets\/(index-[A-Za-z0-9_-]+\.js|Drop-[A-Za-z0-9_-]+\.js)/g
const DROP_REF_RE = /assets\/(Drop-[A-Za-z0-9_-]+\.js)/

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
  const r = spawnSync(process.execPath, ['--bun', 'adep', 'site', 'info', '--json'], {
    cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  })
  if (r.status !== 0) throw new Error(`adep site info 失败（exit ${r.status ?? 'null'}）：${(r.stderr || r.stdout || '').slice(-500)}`)
  const env = JSON.parse(r.stdout)
  if (!env.ok) throw new Error(`adep site info 返回未成功：${JSON.stringify(env).slice(-300)}`)
  return env.data.files || []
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

function dropRefInIndex(indexJs) {
  return DROP_REF_RE.exec(indexJs)?.[1] ?? null
}

async function httpGet(url, timeoutMs = 15000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: 'follow' })
    const text = await res.text()
    return { ok: res.ok, status: res.status, text, headers: Object.fromEntries(res.headers), error: null }
  } catch (e) {
    return { ok: false, status: 0, text: '', headers: {}, error: String(e?.message || e) }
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

/** 从平台文件清单取 index/Drop 身份 + 最新 updatedAt + 垃圾文件观测 */
export function pickSiteIdentity(files) {
  const indexEntry = files.find((f) => /^site\/assets\/index-/.test(f.path)) || null
  const dropEntry = files.find((f) => /^site\/assets\/Drop-/.test(f.path)) || null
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
 */
export async function evaluateIdentity({ root, base, builtDir, simulateMissingMarker = null }) {
  const markers = JSON.parse(readFileSync(join(root, 'scripts/release/markers.json'), 'utf8')).markers
  const expected = readRepoExpectations(root)
  const report = { ok: true, expected, local: { indexJs: null, dropJs: null }, online: { indexJs: null, dropJs: null, swVersion: null, levelVersion: null }, markers: [], headers: [], errors: [], envMissing: [] }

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
  const home = await httpGet(`${base}/`)
  if (home.error || !home.ok) {
    report.envMissing.push(`首页 ${base}/ 抓取失败：${home.error || `HTTP ${home.status}`}`)
    report.ok = false
    return report
  }
  const onlineAssets = extractAssets(home.text)
  report.online.indexJs = onlineAssets.indexJs
  report.online.dropJs = onlineAssets.dropJs

  let onlineIndex = ''
  if (onlineAssets.indexJs) {
    const idx = await httpGet(`${base}/assets/${onlineAssets.indexJs}`)
    if (!idx.error && idx.ok) {
      onlineIndex = idx.text
      report.online.dropJs = dropRefInIndex(onlineIndex) || onlineAssets.dropJs
    } else {
      report.envMissing.push(`index chunk ${onlineAssets.indexJs} 抓取失败：${idx.error || `HTTP ${idx.status}`}`)
    }
  }

  const onlineText = {}
  for (const target of ['sw', 'level', 'drop']) {
    const file = markers.find((m) => m.target === target)
    if (!file) continue
    let url
    if (target === 'sw') url = `${base}/sw.js`
    else if (target === 'level') url = `${base}/marble-drop/js/level.js`
    else url = `${base}/assets/${report.online.dropJs || '?'}`
    const res = await httpGet(url)
    if (res.error || !res.ok) {
      onlineText[target] = null
      report.envMissing.push(`${target} ${url} 抓取失败：${res.error || `HTTP ${res.status}`}`)
    } else {
      onlineText[target] = res.text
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

  // ---- chunk 名仅作信息记录（不作为相等断言） ----
  // 实测同 sha 两次构建的 chunk 名不稳定（打包产物含上游打包顺序噪声），chunk 名不能跨构建等同；
  // 线上身份以「源码标记命中 + sw/level 版本一致 + 缓存头正确」为准，site info 的 size/updatedAt 作辅助观测。
  report.chunks = { local: { ...report.local }, online: { ...report.online } }

  // ---- 静态缓存头实测 ----
  const headerChecks = [
    { path: `/assets/${report.online.indexJs || ''}`, expect: (cc) => /immutable/.test(cc) && /max-age=31536000/.test(cc), label: '/assets/* immutable' },
    { path: '/index.html', expect: (cc) => /no-cache/.test(cc), label: '/index.html no-cache' },
    { path: '/', expect: (cc) => /no-cache/.test(cc), label: '/ no-cache' },
    { path: '/sw.js', expect: (cc) => /no-cache/.test(cc), label: '/sw.js no-cache' },
  ]
  for (const chk of headerChecks) {
    const res = await httpGet(`${base}${chk.path}`)
    if (res.error || !res.ok) {
      report.headers.push({ path: chk.path, status: 'unknown', actual: null, label: chk.label, detail: res.error || `HTTP ${res.status}` })
      report.envMissing.push(`${chk.label} 抓取失败：${res.error || `HTTP ${res.status}`}`)
      continue
    }
    const cc = res.headers['cache-control'] || ''
    const ok = chk.expect(cc)
    report.headers.push({ path: chk.path, status: ok ? 'ok' : 'bad', actual: cc, label: chk.label })
    if (!ok) {
      report.ok = false
      report.errors.push(`缓存头不符 [${chk.label}]：${chk.path} 实际 cache-control="${cc}"。下一步：核对 public/_headers 与平台静态托管配置。`)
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
