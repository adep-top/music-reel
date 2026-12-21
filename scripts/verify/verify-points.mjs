// PAY-01 积分流水与消费底座回归（不联网）：
// 1) 迁移/旧数据兼容（schema.sql 幂等结构 + 旧流水视图兼容）；
// 2) 并发消费不负余额、余额不足拒绝；
// 3) 同一业务键重复扣费/退款幂等；
// 4) 流水访客隔离、reason/时间筛选、balance_after 账实对账；
// 5) 充值入账幂等且写新字段。
// 运行：bun run verify:points
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  applyLedgerChange,
  creditPaidOrder,
  holdPoints,
  ledgerView,
  listLedger,
  PointsBalanceError,
  refundHold,
  settleHold,
} from '../../functions/_shared/points.ts'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

// ---------- 内存 DB mock（支持事务 / 条件扣减 / 分页筛选） ----------
function makeDb() {
  const tables = new Map()
  const rowsOf = (name) => tables.get(name) ?? tables.set(name, new Map()).get(name)
  const cmp = (r, [c, op, v]) => {
    const x = r[c]
    switch (op) {
      case '=': return x === v
      case '!=': return x !== v
      case '>=': return x !== null && x !== undefined && Number(x) >= Number(v)
      case '<=': return x !== null && x !== undefined && Number(x) <= Number(v)
      case '>': return x !== null && x !== undefined && Number(x) > Number(v)
      case '<': return x !== null && x !== undefined && Number(x) < Number(v)
      default: return false
    }
  }
  const mkQuery = (name) => {
    let filters = []
    let sorts = []
    let limitN = Infinity
    let offsetN = 0
    const matched = () => [...rowsOf(name).values()].filter((r) => filters.every((f) => cmp(r, f)))
    const q = {
      where(col, a, b) {
        filters.push(arguments.length >= 3 ? [col, a, b] : [col, '=', a])
        return q
      },
      orderBy(col, dir = 'asc') { sorts.push([col, String(dir).toLowerCase() === 'desc' ? 'desc' : 'asc']); return q },
      limit(n) { limitN = n; return q },
      offset(n) { offsetN = n; return q },
      async count() { return matched().length },
      async get() {
        let list = matched()
        if (sorts.length) {
          list.sort((a, b) => {
            for (const [c, dir] of sorts) {
              const av = a[c] ?? 0, bv = b[c] ?? 0
              if (av === bv) continue
              const d = av > bv ? 1 : -1
              return dir === 'desc' ? -d : d
            }
            return 0
          })
        }
        return list.slice(offsetN, offsetN + limitN).map((r) => ({ ...r }))
      },
      async first() { const r = matched()[0]; return r ? { ...r } : null },
      async update(patch) {
        const list = matched()
        for (const r of list) rowsOf(name).set(r.id, { ...rowsOf(name).get(r.id), ...patch })
        return list.length
      },
      async delete() {
        const list = matched()
        for (const r of list) rowsOf(name).delete(r.id)
        return list.length
      },
    }
    return q
  }
  const db = {
    _tables: tables,
    table(name) {
      return {
        where(col, a, b) { const q = mkQuery(name); return arguments.length >= 3 ? q.where(col, a, b) : q.where(col, a) },
        orderBy(c, d) { return mkQuery(name).orderBy(c, d) },
        limit(n) { return mkQuery(name).limit(n) },
        offset(n) { return mkQuery(name).offset(n) },
        async count() { return mkQuery(name).count() },
        async get() { return mkQuery(name).get() },
        async first() { return mkQuery(name).first() },
        async insert(row) { rowsOf(name).set(row.id, { ...row }) },
        async update(patch) { return mkQuery(name).update(patch) },
        async delete() { return mkQuery(name).delete() },
      }
    },
    async transaction(fn) { return fn(db) },
    async writeQuery(sql, params) {
      // 条件扣减：余额不足 changes=0（对应真实 SQL `balance >= ?` 守卫，绝不产生负余额）
      if (/^UPDATE points_accounts SET balance = balance -/.test(sql)) {
        const [amount, ts, visitor, minBalance] = params
        const rows = rowsOf('points_accounts')
        const row = rows.get(visitor)
        if (!row || Number(row.balance) < minBalance) return { changes: 0 }
        row.balance = Number(row.balance) - amount
        row.updated_at = ts
        return { changes: 1 }
      }
      // 入账 upsert：账户缺失则建账
      if (/^INSERT INTO points_accounts/.test(sql)) {
        const [visitor, amount, ts] = params
        const rows = rowsOf('points_accounts')
        const row = rows.get(visitor)
        if (row) { row.balance = Number(row.balance) + amount; row.updated_at = ts }
        else rows.set(visitor, { visitor_id: visitor, balance: amount, updated_at: ts })
        return { changes: 1 }
      }
      throw new Error('UNSUPPORTED WRITE QUERY: ' + sql)
    },
  }
  return db
}

const makeCtx = (db, visitor) => ({
  env: {},
  headers: visitor ? { 'x-visitor-id': visitor } : {},
  cloud: { db },
})

const V_A = 'v_points_A_0001'
const V_B = 'v_points_B_0002'

// ---------- 1. schema.sql：幂等迁移结构与旧数据兼容 ----------
console.log('\n== 1. 迁移结构（schema.sql 幂等可重复执行） ==')
{
  const schema = readFileSync(fileURLToPath(new URL('../../database/schema.sql', import.meta.url)), 'utf8')
  const normalized = schema.replace(/\s+/g, ' ')
  ok(normalized.includes('balance_after INTEGER'), 'points_ledger 新增 balance_after 列')
  ok(normalized.includes('biz_type TEXT') && normalized.includes('biz_id TEXT') && normalized.includes('memo TEXT'), 'points_ledger 新增 biz_type / biz_id / memo 列')
  ok(/CREATE UNIQUE INDEX IF NOT EXISTS idx_points_ledger_biz/.test(schema), '新幂等唯一索引 (biz_type, biz_id, reason)')
  ok(/idx_points_ledger_order_reason/.test(schema), '旧唯一索引 (order_id, reason) 保留')
  ok(/CREATE TABLE IF NOT EXISTS points_holds/.test(schema), '新增 points_holds 预扣单表')
  ok(/UPDATE points_ledger SET reason = 'consume' WHERE reason = 'spend'/.test(schema), '旧 spend 归并为 consume（幂等 UPDATE）')
  ok(/biz_type IS NULL/.test(schema), '旧充值流水补齐业务关联带 NULL 守卫（不丢数据）')
  ok(schema.includes('backfill-legacy-points-balance.mjs'), 'balance_after 运行余额回填落在幂等维护脚本')

  // 维护脚本：只补 balance_after IS NULL 的行，按访客累计 delta，可重复执行不覆盖
  const script = readFileSync(fileURLToPath(new URL('../../scripts/maintenance/backfill-legacy-points-balance.mjs', import.meta.url)), 'utf8')
  ok((script.match(/balance_after IS NULL/g) ?? []).length >= 2, '回填脚本带 NULL 守卫（UPDATE 与查询）')
  ok(script.includes('running += Number(r.delta)'), '回填脚本按顺序累计 delta 算运行余额')

  // 旧库行（缺新列）经 ledgerView 兼容读取，不抛错、新字段回落 null
  const legacyPay = { id: 'old_pay_1', visitor_id: V_A, delta: 10, reason: 'pay', order_id: 'ord_1', created_at: 1000 }
  const legacySpend = { id: 'old_spend_1', visitor_id: V_A, delta: -4, reason: 'spend', order_id: null, created_at: 2000 }
  const v1 = ledgerView(legacyPay)
  const v2 = ledgerView(legacySpend)
  ok(v1.bizType === null && v1.bizId === null && v1.memo === null && v1.balanceAfter === null, '旧 pay 行缺新列：视图回落 null，不丢原字段')
  ok(v2.reason === 'spend' && v2.delta === -4, '旧 spend 行原字段保留（归一在迁移 SQL 完成）')
}

// ---------- 2. 并发消费不负余额 + 余额不足拒绝 ----------
console.log('\n== 2. 原子消费：并发不负余额 / 余额不足拒绝 ==')
{
  const db = makeDb()
  await applyLedgerChange(makeCtx(db, V_A), { visitor: V_A, reason: 'grant', delta: 100, memo: '测试充值' })

  // 10 笔并发预扣，每笔 30：余额 100 只够 3 笔，其余必须拒绝且不得扣成负余额
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, (_, i) =>
      holdPoints(makeCtx(db, V_A), { visitor: V_A, bizType: 'ai_music', bizId: `job_${i}`, amount: 30, memo: '并发消费' })
    )
  )
  const held = results.filter((r) => r.status === 'fulfilled' && r.value.held)
  const rejected = results.filter((r) => r.status === 'rejected' && r.reason instanceof PointsBalanceError)
  ok(held.length === 3, `并发 10 笔 ×30 积分：仅 3 笔预扣成功（实际 ${held.length}）`)
  ok(rejected.length === 7, `其余 7 笔余额不足拒绝（实际 ${rejected.length}）`)
  const balance = await db.table('points_accounts').where('visitor_id', V_A).first()
  ok(Number(balance.balance) === 10, `最终余额 10（100 − 3×30），未产生负余额（实际 ${balance.balance}）`)
  const consumes = await db.table('points_ledger').where('visitor_id', V_A).where('reason', 'consume').get()
  ok(consumes.length === 3 && consumes.every((r) => r.delta === -30 && r.balance_after !== null), '仅 3 条 consume 流水，均写 balance_after')

  // 余额不足直接拒绝：账户 5 积分，预扣 10
  const db2 = makeDb()
  await applyLedgerChange(makeCtx(db2, V_B), { visitor: V_B, reason: 'grant', delta: 5 })
  let denied = false
  try {
    await holdPoints(makeCtx(db2, V_B), { visitor: V_B, bizType: 'ai_music', bizId: 'job_big', amount: 10 })
  } catch (e) {
    denied = e instanceof PointsBalanceError
  }
  ok(denied, '余额 5 预扣 10 → INSUFFICIENT_POINTS 拒绝')
  const balB = await db2.table('points_accounts').where('visitor_id', V_B).first()
  const consumeB = await db2.table('points_ledger').where('visitor_id', V_B).where('reason', 'consume').get()
  ok(Number(balB.balance) === 5 && consumeB.length === 0, '拒绝后余额不变、不写消费流水')
}

// ---------- 3. 重复扣费 / 退款幂等 ----------
console.log('\n== 3. 幂等：同一业务键重复扣费 / 退款只生效一次 ==')
{
  const db = makeDb()
  await applyLedgerChange(makeCtx(db, V_A), { visitor: V_A, reason: 'grant', delta: 60 })

  const biz = { visitor: V_A, bizType: 'ai_music', bizId: 'job_idem', amount: 20, memo: '幂等场景' }
  const first = await holdPoints(makeCtx(db, V_A), biz)
  const second = await holdPoints(makeCtx(db, V_A), biz)
  ok(first.held === true && second.already === true && second.held === false, '同业务键第二次预扣 → already:true，不重复扣费')
  const consumes = await db.table('points_ledger').where('visitor_id', V_A).where('reason', 'consume').get()
  ok(consumes.length === 1, '重复预扣只写一条 consume 流水')

  const settled = await settleHold(makeCtx(db, V_A), { visitor: V_A, bizType: 'ai_music', bizId: 'job_idem' })
  ok(settled.settled === true, '结算预扣单成功')
  const settledAgain = await settleHold(makeCtx(db, V_A), { visitor: V_A, bizType: 'ai_music', bizId: 'job_idem' })
  ok(settledAgain.settled === false, '重复结算幂等返回（不再记账）')

  const refunded = await refundHold(makeCtx(db, V_A), { visitor: V_A, bizType: 'ai_music', bizId: 'job_idem' })
  ok(refunded.refunded === true && refunded.balance === 60, '退款回补 20，余额回到 60')
  const refundedAgain = await refundHold(makeCtx(db, V_A), { visitor: V_A, bizType: 'ai_music', bizId: 'job_idem' })
  ok(refundedAgain.refunded === false && refundedAgain.balance === 60, '重复退款幂等：不再加余额')
  const refunds = await db.table('points_ledger').where('visitor_id', V_A).where('reason', 'refund').get()
  ok(refunds.length === 1, '退款只写一条 refund 流水')

  // 不存在的预扣单退款：not found，不记账
  const miss = await refundHold(makeCtx(db, V_A), { visitor: V_A, bizType: 'ai_music', bizId: 'job_missing' })
  ok(miss.found === false && miss.refunded === false, '退款不存在的预扣单 → found:false，不动余额')
}

// ---------- 4. 流水隔离 / 筛选 / balance_after 对账 ----------
console.log('\n== 4. 流水访客隔离、筛选与账实对账 ==')
{
  const db = makeDb()
  const ctxA = makeCtx(db, V_A)
  const ctxB = makeCtx(db, V_B)
  await applyLedgerChange(ctxA, { visitor: V_A, reason: 'grant', delta: 50, memo: '赠送' })
  await holdPoints(ctxA, { visitor: V_A, bizType: 'ai_music', bizId: 'job_a1', amount: 20, memo: '消费一' })
  await refundHold(ctxA, { visitor: V_A, bizType: 'ai_music', bizId: 'job_a1' })
  await applyLedgerChange(ctxB, { visitor: V_B, reason: 'grant', delta: 5, memo: 'B 赠送' })

  const listA = await listLedger(ctxA, V_A)
  const listB = await listLedger(ctxB, V_B)
  ok(listA.items.length === 3, `A 能看到自己的 3 条流水（实际 ${listA.items.length}）`)
  ok(listB.items.length === 1 && listB.items[0].visitorId === V_B, 'B 只能看到自己的流水，看不到 A 的记录')

  // reason 筛选
  const consumeOnly = await listLedger(ctxA, V_A, { reason: 'consume' })
  ok(consumeOnly.items.length === 1 && consumeOnly.items[0].reason === 'consume', '按 reason=consume 筛选只返回消费流水')
  const refundOnly = await listLedger(ctxA, V_A, { reason: 'refund' })
  ok(refundOnly.items.length === 1 && refundOnly.items[0].delta === 20, '按 reason=refund 筛选只返回退款流水')

  // 时间筛选：取最近一条之后的窗口应为空
  const latest = listA.items[0]
  const future = await listLedger(ctxA, V_A, { from: latest.createdAt + 1 })
  ok(future.items.length === 0, 'from 晚于最新流水 → 空列表')
  const early = await listLedger(ctxA, V_A, { to: listA.items[listA.items.length - 1].createdAt })
  ok(early.items.length >= 1, 'to 早于等于最早流水 → 命中历史记录')

  // 对账：sum(delta) == 当前余额；逐条 balance_after == 当时运行余额；最新一条 == 当前余额
  const acctA = await db.table('points_accounts').where('visitor_id', V_A).first()
  const currentBalance = Number(acctA.balance)
  const sumDelta = listA.items.reduce((s, r) => s + r.delta, 0)
  ok(sumDelta === currentBalance, `流水 delta 合计 = 当前余额（${sumDelta} = ${currentBalance}）`)

  const ordered = [...listA.items].sort((x, y) => x.createdAt - y.createdAt)
  let running = 0
  let reconcile = true
  for (const row of ordered) {
    running += row.delta
    if (row.balanceAfter !== running) reconcile = false
  }
  ok(reconcile, '逐条 balance_after 与按时间累计的运行余额一致')
  ok(ordered[ordered.length - 1].balanceAfter === currentBalance, '最新一条流水 balance_after = 当前余额')

  // 分页：limit=1 时首页 1 条、total 完整
  const page1 = await listLedger(ctxA, V_A, { limit: 1, offset: 0 })
  ok(page1.items.length === 1 && page1.total === 3, '分页 limit=1：返回 1 条且 total=3')
  const page2 = await listLedger(ctxA, V_A, { limit: 1, offset: 1 })
  ok(page2.items.length === 1 && page2.items[0].id !== page1.items[0].id, '第二页返回不同记录')

  // 无访客头：列表为空，不泄露任何流水
  const anon = await listLedger(makeCtx(db, ''), '')
  ok(anon.items.length === 0, '无访客标识：流水列表为空')
}

// ---------- 5. 充值入账幂等 + 写新字段 ----------
console.log('\n== 5. 充值入账：幂等兼容旧流水并写新字段 ==')
{
  const db = makeDb()
  const orderId = 'ord_credit_1'
  await db.table('points_orders').insert({
    id: orderId, visitor_id: V_A, package_id: 'p10', points: 10, amount_fen: 100,
    status: 'pending', platform_order_no: null, pay_url: null, channel: 'wechatpay',
    created_at: 1, updated_at: 1, paid_at: null,
  })
  const cfg = { baseUrl: 'https://adep.top', projectId: 'proj_1', apiKey: 'secret', channel: 'wechatpay', appPublicUrl: 'https://music-reel.adep.top' }
  const remote = {
    orderNo: 'PLAT_1', outTradeNo: orderId, projectId: 'proj_1', channel: 'wechatpay',
    amountMinor: 100, currency: 'CNY', status: 'fulfilled', paidAt: null, fulfilledAt: null,
  }
  const ctx = makeCtx(db, V_A)
  const first = await creditPaidOrder(ctx, { id: orderId, visitor_id: V_A, points: 10, amount_fen: 100, platform_order_no: null, channel: 'wechatpay' }, remote, cfg)
  ok(first.credited === true && first.balance === 10, '首次入账：余额 +10')
  const second = await creditPaidOrder(ctx, { id: orderId, visitor_id: V_A, points: 10, amount_fen: 100, platform_order_no: 'PLAT_1', channel: 'wechatpay' }, remote, cfg)
  ok(second.credited === false && second.balance === 10, '重复入账幂等：余额保持 10 不重复加')

  const pays = await db.table('points_ledger').where('visitor_id', V_A).where('reason', 'pay').get()
  ok(pays.length === 1, '只写一条 pay 入账流水')
  const pay = pays[0]
  ok(pay.biz_type === 'order' && pay.biz_id === orderId && pay.memo === '充值入账' && pay.balance_after === 10, 'pay 流水补齐 biz_type/biz_id/memo/balance_after')
  const order = await db.table('points_orders').where('id', orderId).first()
  ok(order.status === 'paid' && order.platform_order_no === 'PLAT_1', '订单 CAS 置为 paid 并记平台单号')
}

if (fails) {
  console.error(`\n✗ verify:points 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:points 通过：流水底座 / 原子消费 / 幂等 / 隔离对账 / 入账兼容')
