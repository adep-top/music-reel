// 只读线上身份校验：bun run verify:prod-markers
// 与 release 入口共用 scripts/release/identity.mjs 的判定，不写第二份逻辑。
// 退出码：0 = 全部通过 / 仅环境不可达记 unknown；1 = 硬红（标记缺失、版本不符、chunk 身份不符、缓存头不符）。
// --adopt：确认线上是他人正常发布时，把当前线上身份记入账本（认领），本次跳过账本比对。
// --simulate-stale-online-chunk：反证开关，强制 chunk 身份判不符。
import { repoRoot, git, evaluateIdentity, readLedger, appendLedger } from '../release/identity.mjs'

function parseArgs(argv) {
  const out = { base: 'https://music-reel.adep.top', simulateMissingMarker: null, simulateStaleOnlineChunk: false, adopt: false }
  for (const a of argv.slice(2)) {
    if (a.startsWith('--base=')) out.base = a.slice(7)
    else if (a.startsWith('--simulate-missing-marker=')) out.simulateMissingMarker = a.slice(26)
    else if (a === '--simulate-stale-online-chunk') out.simulateStaleOnlineChunk = true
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
