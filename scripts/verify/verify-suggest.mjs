// verify:suggest —— 建议首测（审计 P1「一份验证清单驱动多个入口」）
// 读 scripts/verify/scenario-registry.json，把「相对基线的改动路径」映射为建议场景：
//   1) 改动命中 pathMap / 场景 paths → 建议对应场景（bun run verify:<id>）
//   2) 共享基建（路由/API/构建配置/SW/锁文件/package.json/.github）或命中 >4 个场景或完全未映射 → 回退建议全量 verify:all（审计纪律：未知依赖保守回退全量）
//   3) --report <verify-all 报告 JSON>：对照全量失败步骤，打印「建议集合漏了哪些全量失败」
// 基线：--baseline <sha>（默认 HEAD）；未提交改动与新增文件一并计入（git diff + untracked）。
import { readFileSync, existsSync } from 'node:fs'
import { execSync } from 'node:child_process'

const ROOT = process.cwd()
const registry = JSON.parse(readFileSync('scripts/verify/scenario-registry.json', 'utf8'))
const byId = Object.fromEntries(registry.scenarios.map((s) => [s.id, s]))

const args = process.argv.slice(2)
const reportIdx = args.indexOf('--report')
const reportFile = reportIdx >= 0 ? args[reportIdx + 1] : null
const baselineIdx = args.indexOf('--baseline')
const baseline = baselineIdx >= 0 ? args[baselineIdx + 1] : 'HEAD'

// 共享基建模式：改动即回退全量（保守口径）
const INFRA = [
  'web/src/router.js', 'web/src/api.js', 'package.json', 'pnpm-lock.yaml',
  'vite.config.js', 'public/sw.js', 'adep.config.ts', '.github/', 'scripts/release/',
]

const changed = []
try {
  changed.push(...execSync(`git diff --name-only ${baseline}...HEAD`, { encoding: 'utf8' }).trim().split('\n').filter(Boolean))
  changed.push(...execSync('git ls-files --others --exclude-standard', { encoding: 'utf8' }).trim().split('\n').filter(Boolean))
  changed.push(...execSync(`git diff --name-only`, { encoding: 'utf8' }).trim().split('\n').filter(Boolean))
} catch {
  console.error('✗ 无法读取相对基线 ' + baseline + ' 的改动（基线 SHA 不在本克隆？）')
  process.exit(2)
}
const unique = [...new Set(changed)]
if (unique.length === 0) {
  console.log('（相对 ' + baseline + ' 无改动——无需建议首测；提交前仍按项目要求跑 verify:all）')
  process.exit(0)
}

const hit = new Map() // scenarioId → changed paths
const infraHits = []
const unmapped = []
for (const f of unique) {
  const mapped = []
  for (const [pat, ids] of registry.pathMap) {
    if (f.startsWith(pat)) mapped.push(...ids)
  }
  for (const s of registry.scenarios) {
    if (s.paths.some((p) => f.startsWith(p))) mapped.push(s.id)
  }
  const uniqMapped = [...new Set(mapped)]
  if (INFRA.some((p) => f.startsWith(p))) infraHits.push(f)
  if (uniqMapped.length === 0) unmapped.push(f)
  else if (uniqMapped.length > 4) infraHits.push(f) // 一改多场景 = 共享面大，回退全量
  else for (const id of uniqMapped) {
    if (!hit.has(id)) hit.set(id, [])
    hit.get(id).push(f)
  }
}

console.log(`改动文件 ${unique.length} 个（基线 ${baseline} + 未提交/新增）\n`)
const fullFallback = infraHits.length > 0 || unmapped.length > 0
if (fullFallback) {
  console.log('⚠ 共享基建/大范围改动命中 → 建议首跑全量：bun run verify:all')
  if (infraHits.length) console.log('  基建命中：' + infraHits.join(', '))
  if (unmapped.length) console.log('  未映射路径（保守回退全量）：' + unmapped.join(', '))
}
const ids = [...hit.keys()]
if (ids.length > 0) {
  console.log('\n建议场景：')
  for (const id of ids) {
    const s = byId[id] || byId['verify-' + id]
    console.log(`  bun run ${s.entry}   ← ${hit.get(id).join(', ')}`)
    if (s.browser) console.log(`    （浏览器场景：需 dev server 在线；独占步骤 verify:all 会自动串行）`)
  }
}
if (ids.length === 0 && !fullFallback) console.log('（改动未命中任何场景映射——保守起见仍建议 bun run verify:all）\n')

// 对照全量失败：建议集合漏了哪些全量失败（审计要求的记录）
if (reportFile) {
  if (!existsSync(reportFile)) {
    console.error('✗ 报告不存在：' + reportFile)
    process.exit(2)
  }
  const rep = JSON.parse(readFileSync(reportFile, 'utf8'))
  const failed = (rep.steps || []).filter((st) => st.ok === false)
  if (failed.length === 0) {
    console.log('\n全量无失败（报告 ' + reportFile + '）——建议集合无需对照。')
  } else {
    const missed = failed.filter((st) => !ids.includes(st.id))
    console.log('\n全量失败步骤 ' + failed.length + ' 个：')
    for (const st of failed) console.log(`  ${st.ok ? '' : '✗'} ${st.id}（${st.label}）`)
    if (missed.length === 0) console.log('  建议集合覆盖全部失败 ✓')
    else {
      console.log('  ✗ 建议集合漏了 ' + missed.length + ' 个失败（下次改动应把它们纳入映射或强制回退全量）：')
      for (const st of missed) console.log(`    - ${st.id}：${st.label}`)
    }
  }
}
