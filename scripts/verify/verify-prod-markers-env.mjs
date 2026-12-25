// P2-65 补：prod-markers 抓取假红反证（离线，不联网）。
// ① 抓取被 abort/超时/连接失败 → 必须 exit 0 + 记 unknown，且不得出现「清单与线上不一致」硬红；
// ② stub 返回 200 但正文去掉 md-v16 标记 → 必须 exit 1 + 指名字段（sw-cache-version）；
// ③ 健康 stub 对照：整套桩自身必须全绿（证明②的红是真缺标记，不是桩 bug）。
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { evaluateIdentity, repoRoot, readRepoExpectations } from '../release/identity.mjs'

const root = repoRoot()
const expected = readRepoExpectations(root)
const markers = JSON.parse(readFileSync(join(root, 'scripts/release/markers.json'), 'utf8')).markers

const INDEX_NAME = 'index-prodmark123.js'
const DROP_NAME = 'Drop-prodmark123.js'

function md5(text) { return createHash('md5').update(Buffer.from(text, 'utf8')).digest('hex') }

function buildBodies({ stripSw = false } = {}) {
  const swBody = stripSw ? '// sw.js （缓存版本号被去掉）' : `CACHE_VERSION = '${expected.swVersion}'`
  const levelBody = `LEVEL_VERSION = ${expected.levelVersion}; const deadlineIgnored = 1; const lockVersion = 1; const staleStop = 3;`
  const indexBody = `// index chunk ${INDEX_NAME}\nconst dropRef = "/assets/${DROP_NAME}"`
  const dropBody = `mr-drop-layout layoutSource \`\${c}##\${u}\``
  return { swBody, levelBody, indexBody, dropBody }
}

function manifestFor(bodies) {
  return {
    builtFrom: { sha: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef' },
    chunks: {
      index: { name: INDEX_NAME, md5: md5(bodies.indexBody) },
      drop: { name: DROP_NAME, md5: md5(bodies.dropBody) },
    },
    versions: { sw: expected.swVersion, level: expected.levelVersion },
    markers: markers.map((m) => ({ id: m.id, hit: true })),
  }
}

function res(status, text, headers = {}) {
  return { ok: status >= 200 && status < 300, status, headers: new Map(Object.entries(headers)), text: async () => text }
}

// 健康 / 去 sw 标记两种 stub
const CC = {
  immutable: 'public, max-age=31536000, immutable',
  noCache: 'no-cache',
  manifest: 'public, max-age=60',
}
function makeFetchImpl({ stripSw = false, fail = false } = {}) {
  return async (url) => {
    if (fail) throw new Error('The operation was aborted.')
    const bodies = buildBodies({ stripSw })
    const u = String(url)
    if (u.endsWith('/') || u.includes('/?')) return res(200, `<!doctype html><html><head><title>music-reel</title></head><body><script src="/assets/${INDEX_NAME}"></script></body></html>`, { 'cache-control': CC.noCache })
    if (u.includes('/release-manifest.json')) return res(200, JSON.stringify(manifestFor(bodies)), { 'cache-control': CC.manifest })
    if (u.includes('/sw.js')) return res(200, bodies.swBody, { 'cache-control': CC.noCache })
    if (u.includes('/marble-drop/js/level.js')) return res(200, bodies.levelBody)
    if (u.includes(`/assets/${INDEX_NAME}`) || u.includes(`/assets/${DROP_NAME}`)) return res(200, bodies.dropBody === undefined ? bodies.indexBody : (u.includes(DROP_NAME) ? bodies.dropBody : bodies.indexBody), { 'cache-control': CC.immutable })
    return res(404, 'not found')
  }
}

let fails = 0
const ok = (c, m) => { if (c) console.log('  ✓', m); else { fails++; console.error('  ✗', m) } }

async function run(label, fetchImpl, expect) {
  console.log(`\n[${label}]`)
  const report = await evaluateIdentity({ root, base: 'https://stub.local', fetchImpl })
  expect(report)
  return report
}

// ① 抓取全失败：unknown，不派生硬红
await run('① 抓取 abort/失败 → unknown 不判红', makeFetchImpl({ fail: true }), (report) => {
  ok(report.envMissing.length > 0, 'envMissing 非空（记 unknown）')
  ok(report.errors.length === 0, `errors 为空（实际 ${report.errors.length}）`)
  ok(!report.errors.some((e) => e.includes('不一致')), '无「清单与线上实际 grep 不一致」红')
  ok(report.ok === true, 'report.ok=true（不导致非零退出）')
})

// ② 200 但去掉 sw 缓存版本标记 → 指名字段硬红
const rep2 = await run('② 200 缺 md-v16 标记 → 指名字段红', makeFetchImpl({ stripSw: true }), (report) => {
  ok(report.errors.length > 0, `errors 非空（实际 ${report.errors.length}）`)
  ok(report.errors.some((e) => e.includes('sw-cache-version')), '错误点名 sw-cache-version')
  ok(report.ok === false, 'report.ok=false（导致非零退出）')
})
void rep2

// ③ 健康 stub 对照：桩自身必须全绿
await run('③ 健康 stub 对照 → 全绿', makeFetchImpl({}), (report) => {
  ok(report.errors.length === 0, `errors 为空（实际 ${report.errors.length}：${report.errors.join(' | ')}）`)
  ok(report.ok === true, 'report.ok=true')
  const swEntry = report.markers.find((m) => m.id === 'sw-cache-version')
  ok(swEntry?.status === 'hit', `sw-cache-version 命中（status=${swEntry?.status}）`)
})

console.log(fails === 0 ? '\nprod-markers 反证全绿' : `\nprod-markers 反证失败 ${fails} 项`)
process.exit(fails === 0 ? 0 : 1)
