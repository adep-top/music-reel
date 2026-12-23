// 只读线上身份校验：bun run verify:prod-markers
// 与 release 入口共用 scripts/release/identity.mjs 的判定，不写第二份逻辑。
// 退出码：0 = 全部通过 / 仅环境不可达记 unknown；1 = 硬红（标记缺失、版本不符、chunk 与账本不符、缓存头不符）。
import { repoRoot, evaluateIdentity, readLedger } from '../release/identity.mjs'

function parseArgs(argv) {
  const out = { base: 'https://music-reel.adep.top', simulateMissingMarker: null }
  for (const a of argv.slice(2)) {
    if (a.startsWith('--base=')) out.base = a.slice(7)
    else if (a.startsWith('--simulate-missing-marker=')) out.simulateMissingMarker = a.slice(26)
  }
  return out
}

async function main() {
  const args = parseArgs(process.argv)
  const root = repoRoot()
  console.log(`线上身份校验：${args.base}`)

  const report = await evaluateIdentity({ root, base: args.base, simulateMissingMarker: args.simulateMissingMarker })

  // 账本比对（有账本才比；无账本明确跳过并说明，不静默算通过）
  const ledger = readLedger(root)
  let ledgerNote = '无本地账本（output/release/ledger.json），跳过 chunk 名与账本比对。'
  const ledgerMismatch = []
  if (ledger?.latest) {
    ledgerNote = `账本基线：sha=${ledger.latest.sha?.slice(0, 12)} index=${ledger.latest.indexJs} drop=${ledger.latest.dropJs}`
    if (report.online.indexJs && ledger.latest.indexJs !== report.online.indexJs) {
      ledgerMismatch.push(`index chunk 与账本不符：账本 ${ledger.latest.indexJs}，线上 ${report.online.indexJs}。可能是他人并行发布覆盖了本版产物。`)
    }
    if (report.online.dropJs && ledger.latest.dropJs !== report.online.dropJs) {
      ledgerMismatch.push(`Drop chunk 与账本不符：账本 ${ledger.latest.dropJs}，线上 ${report.online.dropJs}。可能是他人并行发布覆盖了本版产物。`)
    }
  }
  console.log(ledgerNote)

  for (const m of report.markers) {
    const sym = m.status === 'hit' ? '✓' : m.status === 'unknown' ? '?' : '✗'
    const extra = m.actual ? `（值=${m.actual}${m.expected ? `，期望=${m.expected}` : ''}）` : ''
    console.log(`${sym} [${m.id}] ${m.target} ${m.status}${extra}`)
  }
  for (const h of report.headers) {
    const sym = h.status === 'ok' ? '✓' : h.status === 'unknown' ? '?' : '✗'
    console.log(`${sym} [${h.label}] ${h.path} ${h.status} ${h.actual || ''}`)
  }

  if (report.envMissing.length) {
    console.warn(`\n? 环境不可达（记 unknown，不算红）：`)
    for (const e of report.envMissing) console.warn(`  - ${e}`)
  }
  if (ledgerMismatch.length) {
    console.error('\n✗ 账本不符：')
    for (const e of ledgerMismatch) console.error(`  - ${e}`)
    report.ok = false
  }
  if (report.errors.length) {
    console.error('\n✗ 硬红：')
    for (const e of report.errors) console.error(`  - ${e}`)
  }

  const hardRed = report.errors.length + ledgerMismatch.length > 0
  if (hardRed) process.exit(1)
  console.log(report.envMissing.length ? '\n? 校验完成（存在环境不可达项，记 unknown）。' : '\n✓ 线上身份校验通过。')
}

main().catch((e) => { console.error(`✗ 校验异常：${e.message}`); process.exit(1) })
