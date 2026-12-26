// 静态产物卫生巡检（P2-70）：bun run verify:static-hygiene
// ① 本地扫 site/：0 违例才算过；② 线上逐条探测 PROBE_PATHS 并分类。
// 退出码：0 = 本地 0 违例且线上无 leak（ok-404 / ok-spa-fallback / ok-blocked / unknown 均不计红）；
//         1 = 本地有违例，或线上出现 leak。unknown（网络不可达/无法归类）只记录、不判红。
// --self-test：离线夹具验 scanBuiltDir 规则命中与分类器五态，不联网。
// 纪律：只读探测，不调用任何删除/部署写入接口。
import { existsSync, readdirSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { repoRoot } from '../release/identity.mjs'
import {
  HYGIENE_RULES, PROBE_PATHS, scanBuiltDir, classifyProbe,
} from '../release/static-hygiene.mjs'

function parseArgs(argv) {
  const out = { base: process.env.SITE_BASE || 'https://music-reel.adep.top', selfTest: false }
  for (const a of argv.slice(2)) {
    if (a.startsWith('--base=')) out.base = a.slice(7)
    else if (a === '--self-test') out.selfTest = true
  }
  return out
}

/** 单次 GET，带退避重试（默认 3 次尝试）；返回 { status, contentType, body, unreachable }。不抛网络异常。
 *  为什么 3 次：本机 FlClash 下 bun fetch 对 adep.top 会间歇 TLS 抖动，一次失败就把稳定泄露的路径记成
 *  「unknown 不计红」，等于给门禁开后门——重试把抖动吃掉，真的不可达才落 unknown。 */
async function probe(url, { timeoutMs = 15000, retries = 2, backoffMs = 800 } = {}) {
  let last = null
  for (let i = 0; i <= retries; i++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetch(url, { signal: ctrl, redirect: 'follow' })
      const body = await res.text()
      clearTimeout(timer)
      return { status: res.status, contentType: res.headers.get('content-type') || '', body, unreachable: false }
    } catch (e) {
      clearTimeout(timer)
      last = { status: 0, contentType: '', body: '', unreachable: true, error: String(e?.message || e) }
    }
    if (i < retries) await new Promise((r) => setTimeout(r, backoffMs * (i + 1)))
  }
  return last
}

function symOf(status) {
  if (status === 'leak') return '✗'
  if (status === 'unknown') return '?'
  return '✓'
}

// ---------- self-test（离线夹具） ----------

function selfTest() {
  const root = join(tmpdir(), `hygiene-self-test-${randomUUID()}`)
  mkdirSync(root, { recursive: true })
  try {
    // 应命中的夹具
    const hitFiles = [
      'src/x.vue', '.DS_Store', 'package.json', '.hosting.json', 'tsconfig.json',
    ]
    // 不应命中的夹具
    const keepFiles = [
      'assets/index-x.js', 'marble-drop/a.json', 'index.html', 'sw.js', '_headers', 'release-manifest.json',
    ]
    for (const f of [...hitFiles, ...keepFiles]) {
      const abs = join(root, f)
      mkdirSync(join(abs, '..'), { recursive: true })
      writeFileSync(abs, 'x')
    }
    const violations = scanBuiltDir(root)
    const hitPaths = violations.map((v) => v.path).sort()
    const expectHits = [...hitFiles].sort()
    const keepPaths = keepFiles.filter((f) => !hitPaths.includes(f))

    const fail = []
    if (JSON.stringify(hitPaths) !== JSON.stringify(expectHits)) {
      fail.push(`规则命中不符：期望 ${expectHits.join(', ')}，实际 ${hitPaths.join(', ')}`)
    }
    if (keepPaths.length !== keepFiles.length) {
      fail.push(`误命中：${keepFiles.filter((f) => hitPaths.includes(f)).join(', ')}`)
    }
    // 每条命中应带 rule/why
    for (const v of violations) {
      if (!HYGIENE_RULES.some((r) => r.id === v.rule)) fail.push(`违例规则 id 未知：${v.rule}`)
      if (!v.why) fail.push(`违例缺 why：${v.path}`)
    }

    // 分类器五态
    const cases = [
      { name: '200 JS 源码 → leak', input: { status: 200, contentType: 'text/javascript;charset=utf-8', body: 'import { a } from "./b.js"' }, expect: 'leak' },
      { name: '200 SPA 壳 → ok-spa-fallback', input: { status: 200, contentType: 'text/html;charset=utf-8', body: '<!doctype html><html><div id="app"></div>' }, expect: 'ok-spa-fallback' },
      { name: '404 FN_NOT_FOUND JSON → ok-blocked', input: { status: 404, contentType: 'application/json', body: '{"error":{"code":"FN_NOT_FOUND","message":"请求路径不存在"}}' }, expect: 'ok-blocked' },
      { name: '404 普通 → ok-404', input: { status: 404, contentType: 'text/plain', body: 'Not Found' }, expect: 'ok-404' },
      { name: '网络不可达 → unknown', input: { status: 0, contentType: '', body: '', unreachable: true }, expect: 'unknown' },
    ]
    for (const c of cases) {
      const got = classifyProbe(c.input)
      if (got !== c.expect) fail.push(`分类器「${c.name}」期望 ${c.expect}，实际 ${got}`)
      console.log(`  ${symOf(got)} [${got}] ${c.name}`)
    }

    if (fail.length) {
      console.error('✗ self-test 失败：')
      for (const f of fail) console.error(`  - ${f}`)
      process.exit(1)
    }
    console.log(`✓ self-test 通过：规则命中 ${hitPaths.length}/${expectHits.length}，保留文件 ${keepFiles.length}/${keepFiles.length}，分类器 5 态符合预期。`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

// ---------- 主流程 ----------

async function main() {
  const args = parseArgs(process.argv)
  if (args.selfTest) { selfTest(); return }

  const root = repoRoot()
  const builtDir = join(root, 'site')
  let localLeaks = []
  if (!existsSync(builtDir)) {
    console.error(`✗ 本地产物目录缺失：${builtDir}（请先 bun run build）`)
    process.exit(1)
  } else {
    localLeaks = scanBuiltDir(builtDir)
  }

  console.log(`静态产物卫生巡检：${args.base}`)
  if (localLeaks.length) {
    console.error(`✗ 本地 site/ 违例 ${localLeaks.length} 个：`)
    for (const v of localLeaks) console.error(`  - ${v.path} [${v.rule}] ${v.why}`)
  } else {
    console.log('✓ 本地 site/ 扫描：0 违例')
  }

  console.log('\n线上探测：')
  const counts = { leak: 0, 'ok-404': 0, 'ok-spa-fallback': 0, 'ok-blocked': 0, unknown: 0 }
  for (const probeItem of PROBE_PATHS) {
    const res = await probe(`${args.base}${probeItem.path}`)
    const status = classifyProbe(res)
    counts[status] += 1
    const size = res.body.length
    console.log(`  ${symOf(status)} [${status}] ${probeItem.path} ${res.status} ${res.contentType} ${size}B`)
  }

  console.log('\n汇总：' + Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(' '))
  if (localLeaks.length || counts.leak > 0) {
    console.error(`✗ 巡检未通过：本地违例 ${localLeaks.length}，线上 leak ${counts.leak}。`)
    process.exit(1)
  }
  console.log('✓ 巡检通过：无源码/配置/噪声文件公开可读。')
}

main().catch((e) => { console.error(e?.message || e); process.exit(1) })
