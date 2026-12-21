// PAY-01 收尾：为历史积分流水回填 balance_after（变动后余额）。
// 迁移通道（schema/migrate）的 SQL 守卫不支持相关子查询（别名.列 会被判为跨 schema 限定），
// 因此运行余额回填放在本维护脚本：按访客分组、created_at + id 顺序累计 delta，只补
// balance_after IS NULL 的行；幂等——重复执行不覆盖已有值，可安全重跑。
//
// 用法：
//   bun scripts/maintenance/backfill-legacy-points-balance.mjs            # 本地 dev SQLite（.adep/data/project.sqlite）
//   bun scripts/maintenance/backfill-legacy-points-balance.mjs --prod     # 线上 prod（adep db exec --sql）
//   bun scripts/maintenance/backfill-legacy-points-balance.mjs --both     # 本地 + 线上
//   bun scripts/maintenance/backfill-legacy-points-balance.mjs --print    # 只计算并打印计划，不改库
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '../..')
const args = new Set(process.argv.slice(2))
const doPrint = args.has('--print')
const doLocal = args.has('--both') || (!args.has('--prod') && !args.has('--local') ? true : args.has('--local'))
const doProd = args.has('--prod') || args.has('--both')

async function loadLocalRows() {
  const dbPath = resolve(ROOT, '.adep/data/project.sqlite')
  if (!existsSync(dbPath)) return []
  const { Database } = await import('bun:sqlite')
  const db = new Database(dbPath)
  try {
    const rows = db
      .query('SELECT id, visitor_id, delta, reason, created_at FROM points_ledger WHERE balance_after IS NULL')
      .all()
    return rows
  } catch (error) {
    // 本地 dev 库可能还是旧结构（缺 balance_after 列）：跳过本地回填，不阻断 prod 路径。
    console.log(`[local] 跳过：本地库结构未同步（${error.message}）`)
    return []
  } finally {
    db.close()
  }
}

function parseProdRows(out) {
  const lines = out
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l && !l.startsWith('耗时') && !l.startsWith('环境'))
  const [header, ...data] = lines
  if (!header) return []
  const cols = header.split(/\s{2,}/).map((c) => c.trim())
  return data.map((line) => {
    const cells = line.split(/\s{2,}/).map((c) => c.trim())
    const row = {}
    cols.forEach((c, i) => { row[c] = cells[i] ?? '' })
    return {
      id: row.id,
      visitor_id: row.visitor_id,
      delta: Number(row.delta),
      reason: row.reason,
      created_at: Number(row.created_at),
    }
  })
}

function loadProdRows() {
  const sql = 'SELECT id, visitor_id, delta, reason, created_at FROM points_ledger WHERE balance_after IS NULL'
  const out = execFileSync('bun', ['--bun', 'adep', 'db', 'exec', '--sql', sql], { cwd: ROOT, encoding: 'utf8' })
  return parseProdRows(out)
}

/** 按访客分组、created_at + id 顺序累计 delta，生成每行的 balance_after 更新计划。 */
function plan(rows) {
  const byVisitor = new Map()
  for (const r of rows) {
    const list = byVisitor.get(r.visitor_id) ?? []
    list.push(r)
    byVisitor.set(r.visitor_id, list)
  }
  const updates = []
  for (const [visitor, list] of byVisitor) {
    list.sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    let running = 0
    for (const r of list) {
      running += Number(r.delta)
      updates.push({ id: r.id, visitor, reason: r.reason, delta: Number(r.delta), balanceAfter: running })
    }
  }
  return updates
}

async function applyLocal(updates) {
  const dbPath = resolve(ROOT, '.adep/data/project.sqlite')
  if (!existsSync(dbPath)) {
    console.log('[local] 跳过：库文件不存在')
    return
  }
  const { Database } = await import('bun:sqlite')
  const db = new Database(dbPath)
  db.run('BEGIN')
  try {
    for (const u of updates) {
      db.run('UPDATE points_ledger SET balance_after = ? WHERE id = ? AND balance_after IS NULL', [u.balanceAfter, u.id])
    }
    db.run('COMMIT')
  } catch (error) {
    db.run('ROLLBACK')
    throw error
  }
  db.close()
}

function applyProd(updates) {
  for (const u of updates) {
    // 单表 UPDATE，不带别名限定；id 为内部十六进制，数值余额直接内联。
    const sql = `UPDATE points_ledger SET balance_after = ${u.balanceAfter} WHERE id = '${u.id}' AND balance_after IS NULL`
    const out = execFileSync('bun', ['--bun', 'adep', 'db', 'exec', '--sql', sql], { cwd: ROOT, encoding: 'utf8' })
    const tail = out.trim().split('\n').slice(-2).join(' | ')
    console.log(`[prod] ${u.id}: ${tail}`)
  }
}

const localRows = await loadLocalRows()
const prodRows = doProd ? loadProdRows() : []
const updates = plan([...localRows, ...prodRows])
console.log(`待回填 ${updates.length} 条历史流水（按访客累计 delta，只补 balance_after IS NULL）`)
for (const u of updates) {
  console.log(`  ${u.id} ${u.visitor} ${u.reason} ${u.delta >= 0 ? '+' : ''}${u.delta} → balance_after=${u.balanceAfter}`)
}
if (doPrint) process.exit(0)
if (doLocal) await applyLocal(updates)
if (doProd) applyProd(updates)
console.log('✓ balance_after 回填完成（幂等：已有值不覆盖）')
