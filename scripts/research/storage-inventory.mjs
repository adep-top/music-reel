#!/usr/bin/env node
// P2-69 项目存储治理 —— 旧 hashed bundle 引用闭包盘点（只读干跑）。
//
// 用法（仓库根目录下）：
//   node scripts/research/storage-inventory.mjs                 # 默认真跑：现拉 adep storage ls --json 全量清单（无分页），落快照后算闭包
//   node scripts/research/storage-inventory.mjs --self-test     # 内置夹具自检 + 反证（不依赖网络、不写 evidence）
//   node scripts/research/storage-inventory.mjs --from-file output/p269/storage-ls.json   # 离线重放既有快照（不触网）
//   node scripts/research/storage-inventory.mjs --max-age-days 0
//   node scripts/research/storage-inventory.mjs --from-url https://music-reel.adep.top
//
// 纪律（本轮 0 删除）：
//   - 本脚本只读：不调用任何删除 / 远端写入接口（无 rm / DELETE / unlink / 远端 writeFile）。
//   - 不解析为候选的对象一律落「不确定」，绝不把不确定项塞进候选删除。
//   - 闭包起点 = 线上真身快照 output/p269/prod-index.html；清单 = prod-release-manifest.json；
//     本地 site/ 只作 chunk 内容读取源（构建后已与线上快照 md5 逐字一致，见报告断言）。
//   - --from-url 仅作可选交叉验证，默认关闭；脚本内不内置任何 DNS 钉机 / IP / 证书绕过。

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { execFileSync } from 'node:child_process'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')

// ---------------------------------------------------------------------------
// 安全边界（先 assert 后干活）
// ---------------------------------------------------------------------------
// 黑名单前缀：业务数据 / 整前缀保留区，任何情况下都不得进入删除候选。
const BLACKLIST_PREFIXES = ['videos/', 'songs/', 'shares/', 'uploads/', 'marble-drop/']
const SITE_PREFIX = 'site/'
const ASSETS_PREFIX = 'site/assets/'

// 候选删除对象必须过这道闸：黑名单命中 → 退出码 2；非 assets 前缀 → 抛错。
// 注意：本函数只在「准备进入删除候选」时调用；盘点只读路径不会触发它。
function guardDeletableScope(relPath) {
  for (const b of BLACKLIST_PREFIXES) {
    if (relPath === b.slice(0, -1) || relPath.startsWith(b)) {
      console.error(`[P2-69][安全拦截] 黑名单前缀命中，拒绝进入删除候选：${relPath}（匹配 ${b}）`)
      process.exit(2)
    }
  }
  if (!relPath.startsWith(ASSETS_PREFIX)) {
    throw new Error(`[P2-69][安全拦截] 非 ${ASSETS_PREFIX} 前缀对象不允许进入删除候选：${relPath}`)
  }
}

// 指纹命名：<name>-<hash 7~10 位 [A-Za-z0-9_-]>.<ext>（vite 产物形态）。
// 非指纹名（如 demo.m4a / long-180s.m4a / frost-glass.jpg）不参与候选判定。
const FINGERPRINT_RE = /^[A-Za-z0-9_.]+-[A-Za-z0-9_-]{7,10}\.[A-Za-z0-9]+$/
const isFingerprint = (name) => FINGERPRINT_RE.test(name)

// 引用 token 必须是干净路径字符（排除 minified 代码里跨引号吞出来的垃圾串），
// 且落点是已知静态资源扩展名。
const REF_TOKEN_RE = /^[A-Za-z0-9_./-]+$/
const ASSET_EXT_RE = /\.(js|mjs|css|m4a|mp3|wav|jpg|jpeg|png|webp|webm|mp4|woff2?|ttf|bin|json|svg|ico|avif)$/
function isPlausibleRef(ref) {
  return typeof ref === 'string' && REF_TOKEN_RE.test(ref) && ASSET_EXT_RE.test(ref)
}

// ---------------------------------------------------------------------------
// 入参
// ---------------------------------------------------------------------------
const { values } = parseArgs({
  options: {
    'from-file': { type: 'string' },
    snapshot: { type: 'string', default: 'output/p269/storage-ls.json' },
    fetch: { type: 'boolean', default: false },
    'from-url': { type: 'string' },
    'site-dir': { type: 'string', default: 'site' },
    'prod-html': { type: 'string', default: 'output/p269/prod-index.html' },
    'prod-manifest': { type: 'string', default: 'output/p269/prod-release-manifest.json' },
    'max-age-days': { type: 'string', default: '7' },
    'out-dir': { type: 'string', default: 'output/p269' },
    'now': { type: 'string' },
    'self-test': { type: 'boolean', default: false },
    'no-dynamic-import': { type: 'boolean', default: false },
    'write-json': { type: 'boolean', default: true },
    help: { type: 'boolean', default: false },
  },
})

const MAX_AGE_DAYS = Number(values['max-age-days'])
const NOW = values.now ? Date.parse(values.now) : Date.now()
const RESOLVE_DYNAMIC = !values['no-dynamic-import']

const resolveRoot = (p) => (path.isAbsolute(p) ? p : path.join(ROOT, p))

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch {
    const until = Date.now() + ms
    while (Date.now() < until) { /* busy wait：仅重试退避用 */ }
  }
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(resolveRoot(rel), 'utf8'))
}
function readText(rel) {
  return fs.readFileSync(resolveRoot(rel), 'utf8')
}

// ---------------------------------------------------------------------------
// 本地构建产物 ↔ 线上快照一致性断言
// ---------------------------------------------------------------------------
// 一致性口径：**内容**决定闭包是否可信，sha 只决定「这份产物是哪次提交」。
//   - fatal（exit 1）：本地产物缺失 / dirty / 任一 chunk 名或 md5 与线上清单不一致
//     → 本地 site/ 的字节不能代表线上，闭包结论不可信。
//   - warn（不拦，如实记账）：`builtFrom.sha` 与线上不同（例如线上发版后又提交了纯文档改动、
//     或本地构建来自未发布提交），但全部 chunk md5 一致 → 闭包仍等价，只是「HEAD 已前进」。
//   反证：把任一 chunk md5 改错 → fatal；只改文档后重建 → 仅 warn，脚本照常出报告。
function assertLocalMatchesProd(siteDir, prod) {
  const locPath = path.join(resolveRoot(siteDir), 'release-manifest.json')
  const out = { ok: false, errors: [], warnings: [], local: null, prod: null }
  if (!fs.existsSync(locPath)) {
    out.errors.push(`本地 ${locPath} 不存在`)
    return out
  }
  const loc = JSON.parse(fs.readFileSync(locPath, 'utf8'))
  out.local = loc.builtFrom
  out.prod = prod.builtFrom
  if (loc.builtFrom.sha !== prod.builtFrom.sha) {
    out.warnings.push(`builtFrom.sha 不一致（本地 ${loc.builtFrom.sha} / 线上 ${prod.builtFrom.sha}）：HEAD 已前进或产物未发布；chunk md5 全等则闭包仍等价`)
  }
  if (loc.builtFrom.dirty !== false) {
    out.errors.push(`本地 dirty !== false（实际 ${loc.builtFrom.dirty}），产物不干净`)
  }
  for (const k of ['index', 'drop']) {
    if (loc.chunks[k].name !== prod.chunks[k].name) {
      out.errors.push(`chunks.${k}.name 不一致：${loc.chunks[k].name} / ${prod.chunks[k].name}`)
    }
    if (loc.chunks[k].md5 !== prod.chunks[k].md5) {
      out.errors.push(`chunks.${k}.md5 不一致：${loc.chunks[k].md5} / ${prod.chunks[k].md5}`)
    }
  }
  const locOthers = Object.fromEntries(loc.others.map((o) => [o.name, o.md5]))
  for (const o of prod.others) {
    if (locOthers[o.name] !== o.md5) out.errors.push(`others md5 不一致：${o.name}`)
  }
  for (const name of Object.keys(locOthers)) {
    if (!prod.others.some((o) => o.name === name)) out.errors.push(`本地 others 多出：${name}`)
  }
  out.ok = out.errors.length === 0
  return out
}

// ---------------------------------------------------------------------------
// 闭包解析
// ---------------------------------------------------------------------------
const SKIP_URI_RE = /^(data:|https?:|blob:|about:|mailto:|tel:)/i

function resolveRef(ref, fromPath) {
  if (!ref) return null
  const t = String(ref).trim()
  if (!t || SKIP_URI_RE.test(t)) return null
  if (t.startsWith('/assets/')) return ASSETS_PREFIX + t.slice('/assets/'.length)
  if (t.startsWith('/')) return null // 其余绝对路径（/marble-drop/ 等）不进 assets 闭包
  const baseDir = path.posix.dirname(fromPath.slice(ASSETS_PREFIX.length))
  const rel = t.replace(/^\.\//, '')
  const joined = baseDir === '.' ? rel : `${baseDir}/${rel}`
  const norm = path.posix.normalize(joined)
  if (norm.startsWith('..')) return null
  return ASSETS_PREFIX + norm
}

function jsRefs(text, resolveDynamic) {
  const out = new Set()
  const staticRe = [/from\s*["']([^"']+)["']/g, /import\s*["']([^"']+)["']/g]
  if (resolveDynamic) staticRe.push(/import\(\s*["']([^"']+)["']\s*\)/g)
  for (const re of staticRe) {
    for (const m of text.matchAll(re)) {
      if (isPlausibleRef(m[1])) out.add(m[1])
    }
  }
  for (const m of text.matchAll(/\/assets\/[A-Za-z0-9_./-]+/g)) {
    if (isPlausibleRef(m[0])) out.add(m[0])
  }
  // 文本里裸出现的指纹文件名（audio/bg 等非 import 资源靠这条命中）
  for (const m of text.matchAll(/["']([A-Za-z0-9_-]+-[A-Za-z0-9_-]{7,10}\.[A-Za-z0-9]+)["']/g)) {
    if (isPlausibleRef(m[1])) out.add('./' + m[1])
  }
  return [...out]
}

function cssRefs(text) {
  const out = new Set()
  for (const m of text.matchAll(/@import\s+["']([^"']+)["']/g)) {
    if (isPlausibleRef(m[1])) out.add(m[1])
  }
  for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\)/g)) {
    if (isPlausibleRef(m[1])) out.add(m[1])
  }
  return [...out].filter((r) => !SKIP_URI_RE.test(r))
}

function buildClosure({ inventory, siteDir, prodHtml, prodManifest, resolveDynamic }) {
  const closure = new Map() // storagePath -> { kind, referrers: string[] }
  const queue = []
  const localMissing = new Set()

  const add = (target, referrer, kind) => {
    if (!target) return
    let entry = closure.get(target)
    if (!entry) {
      entry = { kind, referrers: [] }
      closure.set(target, entry)
      queue.push(target)
    }
    if (!entry.referrers.includes(referrer)) entry.referrers.push(referrer)
  }

  // 1) 线上入口 HTML：<script src> / <link href>
  for (const m of prodHtml.matchAll(/<script[^>]*\bsrc=["']([^"']+)["']/gi)) {
    add(resolveRef(m[1], 'site/index.html'), 'prod-index.html', 'html')
  }
  for (const m of prodHtml.matchAll(/<link[^>]*\bhref=["']([^"']+)["']/gi)) {
    add(resolveRef(m[1], 'site/index.html'), 'prod-index.html', 'html')
  }

  // 2) release-manifest.json：chunks + others 作为清单级引用并入闭包
  const manifestRefs = []
  if (prodManifest.chunks?.index) manifestRefs.push(prodManifest.chunks.index.name)
  if (prodManifest.chunks?.drop) manifestRefs.push(prodManifest.chunks.drop.name)
  for (const o of prodManifest.others ?? []) manifestRefs.push(o.name)
  for (const name of manifestRefs) add(`site/assets/${name}`, 'release-manifest.json', 'manifest')

  // 3) 真递归：读本地 chunk 内容继续解析
  while (queue.length) {
    const p = queue.shift()
    if (!p.startsWith(ASSETS_PREFIX)) continue
    const localPath = path.join(resolveRoot(siteDir), p.slice(SITE_PREFIX.length))
    let text
    try {
      text = fs.readFileSync(localPath, 'utf8')
    } catch {
      localMissing.add(p)
      continue
    }
    const refs = p.endsWith('.css') ? cssRefs(text) : jsRefs(text, resolveDynamic)
    const selfName = p.split('/').pop()
    for (const ref of refs) add(resolveRef(ref, p), selfName, p.endsWith('.css') ? 'css' : 'js')
  }

  // 闭包引用了、但对象清单里不存在的条目
  const closureMissing = [...closure.keys()].filter((p) => !inventory.has(p))
  return { closure, closureMissing, localMissing: [...localMissing] }
}

// ---------------------------------------------------------------------------
// 分类
// ---------------------------------------------------------------------------
function classify(inventory, closure, closureMissing) {
  const buckets = { keep: [], candidate: [], uncertain: [], keepPrefix: [], protected: [] }
  const DAY = 86400000

  for (const [p, meta] of inventory) {
    const name = p.split('/').pop()

    // 黑名单：业务数据 / 整前缀保留区，只读登记，不触碰
    if (BLACKLIST_PREFIXES.some((b) => p.startsWith(b))) {
      buckets.protected.push({ path: p, bytes: meta.size, updatedAt: meta.updatedAt, reason: '黑名单前缀：业务数据，治理脚本不触碰' })
      continue
    }

    // site/marble-drop/**：整前缀保留（见报告论证）
    if (p.startsWith('site/marble-drop/')) {
      buckets.keepPrefix.push({ path: p, bytes: meta.size, updatedAt: meta.updatedAt, reason: '整前缀保留：非指纹命名，运行时按 JSON 清单/字符串动态引用，静态闭包不可证，由 CACHE_VERSION 手动版本化' })
      continue
    }

    // site 根级入口 / 配置
    if (['site/index.html', 'site/sw.js', 'site/_headers', 'site/release-manifest.json'].includes(p)) {
      buckets.keep.push({ path: p, bytes: meta.size, updatedAt: meta.updatedAt, referrers: ['入口/配置文件'], reason: '站点入口或缓存配置' })
      continue
    }

    // 历史误部署残渣：site/src/、site/package.json、site/tsconfig.json、系统噪音
    if (p.startsWith('site/src/') || ['site/package.json', 'site/tsconfig.json', 'site/.DS_Store', 'site/.hosting.json'].includes(p)) {
      buckets.uncertain.push({ path: p, bytes: meta.size, updatedAt: meta.updatedAt, reasons: ['历史误部署残渣（非 assets 前缀），需人工确认后另行处理'] })
      continue
    }

    if (!p.startsWith(ASSETS_PREFIX)) {
      buckets.uncertain.push({ path: p, bytes: meta.size, updatedAt: meta.updatedAt, reasons: ['非 assets 前缀，未纳入静态闭包判定'] })
      continue
    }

    // site/assets/**
    if (closure.has(p)) {
      buckets.keep.push({
        path: p,
        bytes: meta.size,
        updatedAt: meta.updatedAt,
        referrers: closure.get(p).referrers,
        reason: '在引用闭包内',
      })
      continue
    }

    const reasons = []
    if (!isFingerprint(name)) reasons.push('non-fingerprint-name：文件名不符合 <name>-<hash8>.ext 指纹形态')
    const ageDays = (NOW - Date.parse(meta.updatedAt)) / DAY
    if (ageDays <= MAX_AGE_DAYS) reasons.push(`within-grace：平台 updatedAt 距今 ${ageDays.toFixed(1)}d ≤ 宽限期 ${MAX_AGE_DAYS}d`)

    if (isFingerprint(name) && ageDays > MAX_AGE_DAYS) {
      // 进入候选前再过一道安全闸（黑名单 / 前缀）
      guardDeletableScope(p)
      buckets.candidate.push({
        path: p,
        bytes: meta.size,
        updatedAt: meta.updatedAt,
        reason: '不在闭包内 + 超过宽限期 + 指纹命名；仍属干跑候选，本轮不删除',
      })
    } else {
      buckets.uncertain.push({ path: p, bytes: meta.size, updatedAt: meta.updatedAt, reasons })
    }
  }

  // 闭包声明引用但清单中不存在的对象 → 不确定（悬空引用），绝不进候选
  for (const p of closureMissing) {
    if (!inventory.has(p)) {
      buckets.uncertain.push({ path: p, bytes: 0, updatedAt: null, reasons: ['closure-missing：闭包引用了存储中不存在的对象（悬空引用）'] })
    }
  }
  return buckets
}

function sumBucket(arr) {
  return { count: arr.length, bytes: arr.reduce((s, x) => s + x.bytes, 0) }
}

function summarize(buckets, totalCount, totalBytes) {
  const out = { total: { count: totalCount, bytes: totalBytes } }
  for (const [k, arr] of Object.entries(buckets)) {
    const s = sumBucket(arr)
    out[k] = { ...s, bytesPct: totalBytes ? +(s.bytes / totalBytes * 100).toFixed(2) : 0 }
  }
  return out
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
function loadInventory() {
  const j = readJson(values['from-file'])
  return indexFiles(j)
}

function indexFiles(j) {
  const files = j.data?.files ?? j.files ?? []
  const map = new Map()
  for (const f of files) map.set(f.path, f)
  return map
}

// 默认口径：现拉平台全量清单（`adep storage ls --json`，无分页参数、一次返回全量），
// 拉到就把快照落盘供 `--from-file` 离线重放；拉不到直接 exit 1，绝不静默退回旧快照。
// 依据：`adep site info` 同样是单次全量；`storage ls` 只接受 prefix/environment 两个查询参数
// （`node_modules/@adep/cli/dist/index.js` 的 storageList），平台侧无分页游标。
function fetchInventoryLive() {
  // P269_ADEP_BIN 仅作失败分支自测的注入点（指向假 CLI 验证「拉不到就 exit 1」），正常跑不设
  const cli = process.env.P269_ADEP_BIN || (fs.existsSync(path.join(ROOT, 'node_modules/.bin/adep'))
    ? path.join(ROOT, 'node_modules/.bin/adep')
    : 'adep')
  const attempts = [0, 1500, 3000]
  let lastErr = null
  for (const [i, backoff] of attempts.entries()) {
    if (backoff) sleepSync(backoff)
    const startedAt = Date.now()
    try {
      const stdout = execFileSync(cli, ['storage', 'ls', '--json'], {
        cwd: ROOT,
        timeout: 120000,
        maxBuffer: 64 * 1024 * 1024,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const elapsedMs = Date.now() - startedAt
      const parsed = JSON.parse(stdout)
      if (!parsed?.ok) throw new Error(`平台返回 ok=false：${JSON.stringify(parsed?.error ?? parsed).slice(0, 300)}`)
      const files = parsed.data?.files ?? []
      if (!files.length) throw new Error('平台返回 0 个对象，拒绝用空清单出报告')
      const snapPath = resolveRoot(values.snapshot)
      fs.mkdirSync(path.dirname(snapPath), { recursive: true })
      fs.writeFileSync(snapPath, stdout.endsWith('\n') ? stdout : stdout + '\n')
      return {
        map: indexFiles(parsed),
        meta: {
          mode: 'live',
          command: 'adep storage ls --json',
          attempt: i + 1,
          elapsedMs,
          fetchedAt: new Date().toISOString(),
          fileCount: files.length,
          snapshotWritten: values.snapshot,
          snapshotBytes: Buffer.byteLength(stdout),
        },
      }
    } catch (e) {
      // 归因要带全：execFileSync 的 stderr/stdout 里才是真原因（平台 JSON 错误体写在 stdout），
      // 只报 "Command failed" 等于没写（P2-68 修 `adep site info` 时踩过同一个坑）。
      lastErr = e
      const detail = [e?.stderr, e?.stdout]
        .map((x) => (x ? String(x).trim() : ''))
        .filter(Boolean)
        .join(' | ')
      console.error(
        `[P2-69] 清单拉取第 ${i + 1}/${attempts.length} 次失败：${String(e.message || e).slice(0, 160)}` +
          (detail ? `｜stderr/stdout: ${detail.slice(0, 400)}` : '｜（无 stderr/stdout）'),
      )
    }
  }
  console.error('[P2-69] 清单拉取失败（已重试 3 次），停手。离线重放请显式传 --from-file=<snapshot>：')
  console.error('  ' + String(lastErr?.message || lastErr).slice(0, 200))
  for (const [k, v] of [['stderr', lastErr?.stderr], ['stdout', lastErr?.stdout]]) {
    if (v && String(v).trim()) console.error(`  ${k}: ` + String(v).trim().slice(0, 800))
  }
  process.exit(1)
}

async function run({ inventory, siteDir, prodHtml, prodManifest, assertion }) {
  const { closure, closureMissing } = buildClosure({
    inventory,
    siteDir,
    prodHtml,
    prodManifest,
    resolveDynamic: RESOLVE_DYNAMIC,
  })
  const buckets = classify(inventory, closure, closureMissing)
  const totalBytes = [...inventory.values()].reduce((s, x) => s + x.size, 0)
  const totals = summarize(buckets, inventory.size, totalBytes)
  return { closure, closureMissing, buckets, totals }
}

function printReport(totals, closure) {
  const mb = (b) => (b / 1048576).toFixed(2)
  console.log('--- P2-69 盘点结果（干跑，0 删除）---')
  console.log(`闭包对象数：${closure.size}`)
  for (const k of ['keep', 'candidate', 'uncertain', 'keepPrefix', 'protected']) {
    const t = totals[k]
    console.log(`${k.padEnd(12)} count=${String(t.count).padStart(4)} bytes=${t.bytes} (${mb(t.bytes)} MB, ${t.bytesPct}%)`)
  }
  console.log(`total       count=${totals.total.count} bytes=${totals.total.bytes} (${mb(totals.total.bytes)} MB)`)
}

async function main() {
  if (values.help) {
    console.log('用法见脚本头注释；--self-test 跑内置自检。')
    return
  }

  const inventorySource = values['from-file']
    ? { map: loadInventory(), meta: { mode: 'file', path: values['from-file'] } }
    : fetchInventoryLive()
  const inventory = inventorySource.map
  const prodHtml = readText(values['prod-html'])
  const prodManifest = readJson(values['prod-manifest'])

  const assertion = assertLocalMatchesProd(values['site-dir'], prodManifest)
  if (assertion.warnings.length) {
    console.warn('[P2-69] 产物一致性 warn（不拦）：')
    for (const w of assertion.warnings) console.warn('  - ' + w)
  }
  if (!assertion.ok) {
    console.error('[P2-69] 本地产物与线上快照不一致，停手不计算闭包：')
    for (const e of assertion.errors) console.error('  - ' + e)
    process.exit(1)
  }

  // 可选：--from-url 交叉验证（默认不走网络）
  let urlCrossCheck = null
  if (values['from-url']) {
    const base = values['from-url'].replace(/\/$/, '')
    try {
      const [htmlRes, manRes] = await Promise.all([
        fetch(`${base}/index.html`),
        fetch(`${base}/release-manifest.json`),
      ])
      const liveHtml = await htmlRes.text()
      const liveMan = await manRes.json()
      const liveChunks = [...liveHtml.matchAll(/\/assets\/([^"']+)/g)].map((m) => m[1])
      const snapChunks = [...prodHtml.matchAll(/\/assets\/([^"']+)/g)].map((m) => m[1])
      urlCrossCheck = {
        liveChunkRefs: liveChunks,
        snapshotChunkRefs: snapChunks,
        chunkRefsMatch: JSON.stringify(liveChunks) === JSON.stringify(snapChunks),
        liveManifestSha: liveMan.builtFrom?.sha ?? null,
      }
    } catch (e) {
      urlCrossCheck = { error: String(e), note: '线上交叉验证失败，继续以本地快照为准（离线可复算）' }
    }
  }

  const result = await run({ inventory, siteDir: values['site-dir'], prodHtml, prodManifest, assertion })
  printReport(result.totals, result.closure)
  const srcMeta = inventorySource.meta
  console.log(
    srcMeta.mode === 'live'
      ? `清单来源：live \`${srcMeta.command}\`（第 ${srcMeta.attempt} 次成功，${srcMeta.elapsedMs}ms，${srcMeta.fileCount} 个对象，抓取于 ${srcMeta.fetchedAt}，快照已写 ${srcMeta.snapshotWritten}）`
      : `清单来源：离线快照 ${srcMeta.path}（--from-file 重放，不是实时数据）`,
  )

  if (values['write-json']) {
    const outDir = resolveRoot(values['out-dir'])
    fs.mkdirSync(outDir, { recursive: true })
    const meta = {
      generatedAt: new Date(NOW).toISOString(),
      script: 'scripts/research/storage-inventory.mjs',
      sources: {
        inventory: inventorySource.meta,
        prodHtml: values['prod-html'],
        prodManifest: values['prod-manifest'],
        siteDir: values['site-dir'],
      },
      flags: { maxAgeDays: MAX_AGE_DAYS, resolveDynamic: RESOLVE_DYNAMIC, now: new Date(NOW).toISOString() },
      assertion,
      urlCrossCheck,
    }
    const closureJson = {
      meta,
      closure: [...result.closure.entries()].map(([path, e]) => ({ path, kind: e.kind, referrers: e.referrers })),
      closureMissing: result.closureMissing,
    }
    const inventoryJson = {
      meta,
      totals: result.totals,
      buckets: result.buckets,
    }
    fs.writeFileSync(path.join(outDir, 'closure.json'), JSON.stringify(closureJson, null, 2) + '\n')
    fs.writeFileSync(path.join(outDir, 'inventory.json'), JSON.stringify(inventoryJson, null, 2) + '\n')
    console.log(`evidence written: ${path.join(values['out-dir'], 'closure.json')}, ${path.join(values['out-dir'], 'inventory.json')}`)
  }
  return result
}

// ---------------------------------------------------------------------------
// 内置自检
// ---------------------------------------------------------------------------
async function selfTest() {
  const DAY = 86400000
  const now = Date.now()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p269-fixture-'))
  const siteDir = path.join(tmp, 'site')
  const write = (rel, body) => {
    const full = path.join(siteDir, rel)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, body)
  }

  const files = [
    { path: 'site/index.html', size: 300, updatedAt: new Date(now - DAY).toISOString() },
    { path: 'site/assets/app-DUJ5Gf41.js', size: 1000, updatedAt: new Date(now - DAY).toISOString() },
    { path: 'site/assets/app-Dyh8y88t.css', size: 500, updatedAt: new Date(now - DAY).toISOString() },
    { path: 'site/assets/chunk-a-CqkleIqs.js', size: 200, updatedAt: new Date(now - DAY).toISOString() },
    { path: 'site/assets/chunk-b-DRha1tKn.js', size: 200, updatedAt: new Date(now - DAY).toISOString() },
    { path: 'site/assets/audio/piano-slow-fast.m4a', size: 900, updatedAt: new Date(now - DAY).toISOString() },
    { path: 'site/assets/old-B-tLi0I.js', size: 300, updatedAt: new Date(now - 8 * DAY).toISOString() },
    { path: 'site/assets/fresh-3kbIcyih.js', size: 300, updatedAt: new Date(now - DAY).toISOString() },
    { path: 'site/assets/demo.m4a', size: 900, updatedAt: new Date(now - 8 * DAY).toISOString() },
    { path: 'videos/v.mp4', size: 9999, updatedAt: new Date(now - 8 * DAY).toISOString() },
  ]
  const inventory = new Map(files.map((f) => [f.path, f]))

  write('assets/app-DUJ5Gf41.js', [
    'import "./chunk-a-CqkleIqs.js";',
    'import("./chunk-b-DRha1tKn.js");',
    'const a="/assets/audio/piano-slow-fast.m4a";',
    'import("./missing-xyz12ab.js");',
  ].join('\n'))
  write('assets/app-Dyh8y88t.css', 'body{background:url("/assets/bg/frost-glass.jpg")}')
  write('assets/chunk-a-CqkleIqs.js', 'export const a=1')
  write('assets/chunk-b-DRha1tKn.js', 'export const b=2')

  const prodHtml = '<html><head><script type="module" src="/assets/app-DUJ5Gf41.js"></script><link rel="stylesheet" href="/assets/app-Dyh8y88t.css"></head></html>'
  // 注意：chunk-b 只经动态 import 到达，故意不写进 manifest，用于反证动态解析确实在起作用。
  const prodManifest = {
    builtFrom: { sha: 'fixture', dirty: false },
    chunks: { index: { name: 'app-DUJ5Gf41.js', md5: 'x' }, drop: { name: 'chunk-a-CqkleIqs.js', md5: 'z' } },
    others: [{ name: 'app-Dyh8y88t.css', md5: 'w' }],
  }

  const { closure, closureMissing, buckets, totals } = await run({
    inventory,
    siteDir,
    prodHtml,
    prodManifest,
    assertion: { ok: true, errors: [] },
  })

  const results = []
  const check = (id, desc, redWhen, cond) => results.push({ id, desc, redWhen, pass: !!cond })

  // (a) 被引用的 chunk 必须落「保留」且引用者链非空
  const chunkA = buckets.keep.find((x) => x.path === 'site/assets/chunk-a-CqkleIqs.js')
  check('a', '被引用 chunk 落「保留」且引用者链非空', '若 chunk-a 不在 keep，或 referrers 为空 → 说明闭包没递归到静态 import', !!chunkA && chunkA.referrers.length > 0)

  // (b) 未被引用 + 8 天前 + 指纹名 → 候选
  const old = buckets.candidate.find((x) => x.path === 'site/assets/old-B-tLi0I.js')
  check('b', '未引用 + 超宽限 + 指纹名 → 候选', '若 old-*.js 没进 candidate → 年龄/指纹判定失效', !!old)

  // (c) videos/ 混进删除输入 → 退出码 2（拦截器直接 exit(2)）
  let exitCode = null
  const origExit = process.exit
  process.exit = (code) => { exitCode = code; throw new Exit2() }
  let cPass = false
  try {
    guardDeletableScope('videos/v.mp4')
  } catch (e) {
    cPass = exitCode === 2
  } finally {
    process.exit = origExit
  }
  check('c', 'videos/ 注入删除作用域 → 退出码 2', '若未以退出码 2 拦截 → 安全闸失效', cPass)

  // (d) 悬空引用（import 了不存在的 missing.js）→ 不确定，不是候选
  const missing = buckets.uncertain.find((x) => x.path === 'site/assets/missing-xyz12ab.js')
  const missingInCandidate = buckets.candidate.some((x) => x.path === 'site/assets/missing-xyz12ab.js')
  check('d', '悬空引用 → 不确定而非候选', '若 missing-*.js 进了 candidate，或没进不确定 → 悬空引用分类失效', !!missing && !missingInCandidate)

  // 附加：宽限期内 / 非指纹名 → 不确定
  const fresh = buckets.uncertain.find((x) => x.path === 'site/assets/fresh-3kbIcyih.js')
  const plain = buckets.uncertain.find((x) => x.path === 'site/assets/demo.m4a')
  check('e', '宽限期内指纹名 / 非指纹名 → 不确定', '若 fresh-*.js 或 demo.m4a 进了候选 → 保守口径被破坏', !!fresh && !!plain)

  // 附加：videos 只登记为 protected，不进任何删除桶
  const v = buckets.protected.find((x) => x.path === 'videos/v.mp4')
  check('f', 'videos 登记为 protected，不进删除桶', '若 v.mp4 出现在 candidate/uncertain 的删除语境 → 黑名单失效', !!v)

  console.log('=== P2-69 内置自检 ===')
  for (const r of results) {
    console.log(`${r.pass ? 'PASS' : 'FAIL'} [${r.id}] ${r.desc}`)
    if (!r.pass) console.log(`       变红条件：${r.redWhen}`)
  }

  // 反证：关闭动态 import 解析，闭包收缩、保留数下降、不确定上升
  const closureOff = buildClosure({ inventory, siteDir, prodHtml, prodManifest, resolveDynamic: false })
  const bucketsOff = classify(inventory, closureOff.closure, closureOff.closureMissing)
  console.log('\n=== 反证：关闭动态 import 解析 ===')
  console.log(`动态开：closure=${closure.size} keep=${totals.keep.count} uncertain=${totals.uncertain.count} candidate=${totals.candidate.count}`)
  console.log(`动态关：closure=${closureOff.closure.size} keep=${bucketsOff.keep.length} uncertain=${bucketsOff.uncertain.length} candidate=${bucketsOff.candidate.length}`)
  const shrink = closure.size - closureOff.closure.size
  console.log(`闭包收缩 ${shrink} 个对象（动态 import 路径上的 chunk 不再被证明可达）`)
  if (shrink <= 0) console.log('FAIL：关闭动态 import 后闭包未收缩，解析可能是摆设')

  fs.rmSync(tmp, { recursive: true, force: true })

  const failed = results.filter((r) => !r.pass)
  if (failed.length || shrink <= 0) process.exit(1)
  console.log('\n自检全部通过。')
}

class Exit2 extends Error {}

const isSelfTest = values['self-test']
if (isSelfTest) {
  selfTest().catch((e) => {
    console.error('[P2-69] 自检异常：', e)
    process.exit(1)
  })
} else {
  main().catch((e) => {
    console.error('[P2-69] 失败：', e.message || e)
    process.exit(1)
  })
}
