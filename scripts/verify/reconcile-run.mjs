// 手工触发每日对账（PAY-11）：调用受保护端点 POST /api/points-reconcile/run。
// 密钥只从环境变量 POINTS_RECONCILE_SECRET 读取，不写命令行、不打印、不落库；
// 可选参数：--date=YYYY-MM-DD（北京日界）| --orderId=<本地订单 id>（二选一）。
// 用法：POINTS_RECONCILE_SECRET=*** bun run reconcile:run [--date=2026-12-22] [--orderId=id_xxx]
const BASE_URL = process.env.RECONCILE_BASE_URL || 'https://music-reel.adep.top'
const SECRET = process.env.POINTS_RECONCILE_SECRET || ''

function argValue(flag) {
  const hit = process.argv.find((a) => a.startsWith(`${flag}=`))
  return hit ? hit.slice(flag.length + 1).trim() : ''
}

async function main() {
  if (!SECRET) {
    console.error('✗ 未配置 POINTS_RECONCILE_SECRET 环境变量（密钥不要写进命令行或文件）')
    process.exit(1)
  }
  const body = {}
  const date = argValue('--date')
  const orderId = argValue('--orderId')
  if (date) body.date = date
  if (orderId) body.orderId = orderId

  let resp
  try {
    resp = await fetch(`${BASE_URL}/api/points-reconcile/run`, {
      method: 'POST',
      headers: { 'x-reconcile-secret': SECRET, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    })
  } catch (error) {
    console.error('✗ 无法连接对账端点:', error instanceof Error ? error.message : String(error))
    process.exit(1)
  }

  const report = await resp.json().catch(() => ({}))
  if (!resp.ok || !report.ok) {
    console.error('✗ 对账失败:', report.error || `HTTP ${resp.status}`, report.message || '')
    process.exit(1)
  }
  if (report.skipped) {
    console.log(`○ 对账跳过: ${report.reason || (report.locked ? 'locked' : 'disabled')}`)
    return
  }
  const run = report.run || {}
  const summary = report.summary || {}
  console.log(`✓ 对账完成 runId=${run.id} status=${run.status}`)
  console.log(
    `  platform=${summary.platformCount} local=${summary.localCount} diff=${summary.diffCount} ` +
      `newDiff=${summary.newDiffCount} alerted=${summary.alertedCount}`
  )
  if (Object.keys(summary.diffTypes || {}).length) {
    console.log(`  diffTypes=${JSON.stringify(summary.diffTypes)}`)
  }
  if (run.status === 'error') process.exit(1)
}

main()
