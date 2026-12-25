// 只读线上身份校验：bun run verify:prod-markers
// 与 release 入口共用 scripts/release/identity.mjs 的判定，不写第二份逻辑。
// 退出码：0 = 全部通过 / 仅环境不可达记 unknown；1 = 硬红（标记缺失、版本不符、chunk 身份不符、缓存头不符）。
// --adopt：确认线上是他人正常发布时，把当前线上身份记入账本（认领），本次跳过账本比对。
// --simulate-stale-online-chunk：反证开关，强制 chunk 身份判不符。
import { repoRoot, git, evaluateIdentity, readLedger, appendLedger } from '../release/identity.mjs'

function parseArgs(argv) {
  const out = { base: 'https://music-reel.adep.top', simulateMissingMarker: null, simulateStaleOnlineChunk: false, simulateStaleManifest: false, simulateStaleIndexMd5: false, adopt: false }
  for (const a of argv.slice(2)) {
    if (a.startsWith('--base=')) out.base = a.slice(7)
    else if (a.startsWith('--simulate-missing-marker=')) out.simulateMissingMarker = a.slice(26)
    else if (a === '--simulate-stale-online-chunk') out.simulateStaleOnlineChunk = true
    else if (a === '--simulate-stale-manifest') out.simulateStaleManifest = true
    else if (a === '--simulate-stale-index-md5') out.simulateStaleIndexMd5 = true
    else if (a === '--adopt') out.adopt = true
  }
  return out
}

async function main() {
  const args = parseArgs(process.argv)
  const root = repoRoot()
  console.log(`线上身份校验：${args.base}`)

  const ledger = readLedger(root)
  const report = await evaluateIdentity({
    root, base: args.base, ledger, adopt: args.adopt,
    simulateMissingMarker: args.simulateMissingMarker,
    simulateStaleOnlineChunk: args.simulateStaleOnlineChunk,
    simulateStaleManifest: args.simulateStaleManifest,
    simulateStaleIndexMd5: args.simulateStaleIndexMd5,
  })

  // 账本：有记录时比对线上 chunk 名 vs 最近一次本机发布；--adopt 认领时跳过比对并把当前线上身份落账。
  if (args.adopt) {
    const head = git(['rev-parse', 'HEAD'], root).stdout
    appendLedger(root, {
      sha: head, at: new Date().toISOString(),
      indexJs: report.online.indexJs, dropJs: report.online.dropJs,
      swVersion: report.online.swVersion, levelVersion: report.online.levelVersion,
    })
    console.log('✓ --adopt：已把当前线上身份记入账本（认领，跳过本次账本比对）。')
  } else if (ledger?.latest) {
    console.log(`账本基线（最近一次本机发布）：sha=${ledger.latest.sha?.slice(0, 12)} index=${ledger.latest.indexJs} drop=${ledger.latest.dropJs}`)
  } else {
    console.log('无本地账本（output/release/ledger.json），跳过账本 chunk 比对。')
  }

  for (const m of report.markers) {
    const sym = m.status === 'hit' ? '✓' : m.status === 'unknown' ? '?' : '✗'
    const extra = m.actual ? `（值=${m.actual}${m.expected ? `，期望=${m.expected}` : ''}）` : ''
    console.log(`${sym} [${m.id}] ${m.target} ${m.status}${extra}`)
  }
  for (const h of report.headers) {
    const sym = h.status === 'ok' ? '✓' : h.status === 'unknown' ? '?' : '✗'
    console.log(`${sym} [${h.label}] ${h.path} ${h.status} ${h.actual || ''}`)
  }
  if (report.chunkCheck.indexMatch !== null || report.chunkCheck.dropMatch !== null) {
    console.log(`chunk 身份：index=${report.chunkCheck.indexMatch ? '✓ 相等' : '✗ 不符'} drop=${report.chunkCheck.dropMatch ? '✓ 相等' : '✗ 不符'}`)
  }

  // P2-52 产物清单核对结果
  const mf = report.manifest
  if (mf) {
    if (!mf.present) {
      console.log('清单：✗ 未找到 /release-manifest.json（产物不是 P2-52+ release 发布）')
    } else {
      const c = mf.checks
      const sym = (v) => v === null ? '?' : v ? '✓' : '✗'
      console.log(`清单：sha=${mf.sha?.slice(0, 12) ?? '?'} index=${sym(c.indexMatch)} drop=${sym(c.dropMatch)} versions=${sym(c.versionsMatch)}${c.shaMatch !== null ? ` sha=${sym(c.shaMatch)}` : ''} markers=${sym(c.markersConsistent)} indexMd5=${sym(c.indexMd5Match)}`)
    }
  }

  // 运行时比对（P2-67 前序）：不一致只 warn、exit 0；任一侧缺记录记 unknown 不判红。
  if (report.runtimeCheck) {
    const rc = report.runtimeCheck
    if (rc.match === null) {
      console.log(`? 运行时：${rc.missing === 'ledger' ? '账本无 runtime 记录' : '线上清单无 runtime 记录（旧 schema）'}，不判红。`)
    } else if (rc.match) {
      console.log(`✓ 运行时一致：${JSON.stringify(rc.online)}`)
    } else {
      console.warn(`⚠ 运行时不一致：线上 ${JSON.stringify(rc.online)}，账本 ${JSON.stringify(rc.ledger)}；产物 md5 变化可能来自解释器，不是代码。`)
    }
  }
  for (const w of report.warnings) console.warn(`⚠ ${w}`)

  if (report.envMissing.length) {
    console.warn(`\n? 环境不可达（记 unknown，不算红）：`)
    for (const e of report.envMissing) console.warn(`  - ${e}`)
  }
  if (report.errors.length) {
    console.error('\n✗ 硬红：')
    for (const e of report.errors) console.error(`  - ${e}`)
  }

  if (report.errors.length) process.exit(1)
  console.log(report.envMissing.length ? '\n? 校验完成（存在环境不可达项，记 unknown）。' : '\n✓ 线上身份校验通过。')
}

main().catch((e) => { console.error(`✗ 校验异常：${e.message}`); process.exit(1) })
