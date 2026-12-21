// PAY-03 积分中心账单与消费记录回归（不联网）：
// 1) 充值订单分页 / 状态筛选 / 访客隔离；
// 2) 关闭订单：本人 pending 可关；已支付/已关闭/已退款不可重复操作；跨访客 404；
//    关闭前平台核验：已支付按正常入账返回 paid，平台退款/关闭落对应终态；
// 3) 流水区间/类型汇总后端聚合（累计充值/消费/退款/赠送/过期/调整 + 当前余额）；
// 4) CSV 导出：UTF-8 BOM、逗号/引号/换行转义、公式注入防护、中文表头与文件名日期。
// 运行：bun run verify:points-bills
import {
  applyLedgerChange,
  closeOrderWithRemote,
  findOwnOrder,
  getBalance,
  holdPoints,
  listOrders,
  listLedger,
  refundHold,
  summarizeLedger,
} from '../../functions/_shared/points.ts'
import {
  buildCsv,
  csvBlob,
  csvFilename,
  csvDateStamp,
  CSV_BOM,
  toCsvCell,
} from '../../web/src/pointsCsv.js'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

// ---------- 内存 DB mock（支持事务 / 条件扣减 / 分页筛选 / 状态过滤） ----------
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
      if (/^UPDATE points_accounts SET balance = balance -/.test(sql)) {
        const [amount, ts, visitor, minBalance] = params
        const rows = rowsOf('points_accounts')
        const row = rows.get(visitor)
        if (!row || Number(row.balance) < minBalance) return { changes: 0 }
        row.balance = Number(row.balance) - amount
        row.updated_at = ts
        return { changes: 1 }
      }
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

const V_A = 'v_bill_A_0001'
const V_B = 'v_bill_B_0002'
const cfg = { baseUrl: 'https://adep.top', projectId: 'proj_bill', apiKey: 'secret', channel: 'wechatpay', appPublicUrl: 'https://music-reel.adep.top' }

function insertOrder(db, id, visitor, status, createdAt, points = 10, amountFen = 100) {
  return db.table('points_orders').insert({
    id, visitor_id: visitor, package_id: 'p10', points, amount_fen: amountFen,
    status, platform_order_no: status === 'pending' ? null : 'PLAT_' + id,
    pay_url: status === 'pending' ? null : 'https://adep.top/pay/x',
    channel: 'wechatpay', created_at: createdAt, updated_at: createdAt, paid_at: status === 'paid' ? createdAt : null,
  })
}

// ---------- 1. 订单分页 / 状态筛选 / 隔离 ----------
console.log('\n== 1. 充值订单分页 / 状态筛选 / 访客隔离 ==')
{
  const db = makeDb()
  // A：2 paid / 1 pending / 1 closed / 1 refunded；B：1 pending
  insertOrder(db, 'a1', V_A, 'paid', 1001)
  insertOrder(db, 'a2', V_A, 'paid', 1002)
  insertOrder(db, 'a3', V_A, 'pending', 1003)
  insertOrder(db, 'a4', V_A, 'closed', 1004)
  insertOrder(db, 'a5', V_A, 'refunded', 1005)
  insertOrder(db, 'b1', V_B, 'pending', 2001)

  const allA = await listOrders(makeCtx(db, V_A), V_A)
  ok(allA.total === 5 && allA.items.length === 5, `A 看到自己 5 笔订单（total ${allA.total}）`)
  const allB = await listOrders(makeCtx(db, V_B), V_B)
  ok(allB.items.length === 1 && allB.items[0].id === 'b1', 'B 只能看到自己的订单，看不到 A 的记录')

  // 分页：limit=2 首页 2 条、total 完整；第二页返回不同记录
  const p1 = await listOrders(makeCtx(db, V_A), V_A, { limit: 2, offset: 0 })
  const p2 = await listOrders(makeCtx(db, V_A), V_A, { limit: 2, offset: 2 })
  ok(p1.items.length === 2 && p1.total === 5, '分页 limit=2：首页 2 条且 total=5')
  ok(p2.items.length === 2 && !p2.items.some((o) => p1.items.some((x) => x.id === o.id)), '第二页返回与首页不同的记录')

  // 状态筛选
  const pending = await listOrders(makeCtx(db, V_A), V_A, { status: 'pending' })
  const paid = await listOrders(makeCtx(db, V_A), V_A, { status: 'paid' })
  const refunded = await listOrders(makeCtx(db, V_A), V_A, { status: 'refunded' })
  const closed = await listOrders(makeCtx(db, V_A), V_A, { status: 'closed' })
  ok(pending.items.length === 1 && pending.items[0].id === 'a3', 'status=pending 只返回待支付订单')
  ok(paid.items.length === 2, 'status=paid 返回 2 笔已支付')
  ok(refunded.items.length === 1 && refunded.items[0].status === 'refunded', 'status=refunded 返回已退款订单（本地口径）')
  ok(closed.items.length === 1 && closed.items[0].status === 'closed', 'status=closed 返回已关闭订单')

  // 无访客：空列表，不泄露任何订单
  const anon = await listOrders(makeCtx(db, ''), '')
  ok(anon.items.length === 0 && anon.total === 0, '无访客标识：订单列表为空')
}

// ---------- 2. 关闭订单：保护 / 核验 / 终态 ----------
console.log('\n== 2. 关闭订单：本人 pending 可关、终态不可重复操作、跨访客隔离 ==')
{
  const db = makeDb()
  insertOrder(db, 'o_pending', V_A, 'pending', 3001)
  insertOrder(db, 'o_paid', V_A, 'paid', 3002)
  insertOrder(db, 'o_closed', V_A, 'closed', 3003)
  insertOrder(db, 'o_refunded', V_A, 'refunded', 3004)
  insertOrder(db, 'o_other', V_B, 'pending', 3005)

  const ctxA = makeCtx(db, V_A)
  const ctxB = makeCtx(db, V_B)
  // 跨访客：findOwnOrder 返回 null（端点映射 404）
  const cross = await findOwnOrder(ctxB, 'o_pending', V_B)
  ok(cross === null, '跨访客查询本人订单 → null（端点返回 404/403，不泄露）')
  const missing = await findOwnOrder(ctxA, 'no_such', V_A)
  ok(missing === null, '不存在的订单 → null')

  // 已支付：不可关闭，不改余额
  const paidLocal = await findOwnOrder(ctxA, 'o_paid', V_A)
  const paidRes = await closeOrderWithRemote(makeCtx(db, V_A), cfg, paidLocal, null)
  ok(paidRes.paid === true && paidRes.closed === false && paidRes.status === 'paid', '已支付订单关闭请求 → paid:true，不置关闭')
  const paidRow = await db.table('points_orders').where('id', 'o_paid').first()
  ok(paidRow.status === 'paid', '已支付订单状态保持 paid，未被误关')

  // 已关闭 / 已退款：不可重复操作
  const closedLocal = await findOwnOrder(ctxA, 'o_closed', V_A)
  const closedRes = await closeOrderWithRemote(makeCtx(db, V_A), cfg, closedLocal, null)
  ok(closedRes.closed === true && closedRes.status === 'closed', '已关闭订单 → 幂等返回 closed，不重复操作')
  const refundedLocal = await findOwnOrder(ctxA, 'o_refunded', V_A)
  const refundedRes = await closeOrderWithRemote(makeCtx(db, V_A), cfg, refundedLocal, null)
  ok(refundedRes.closed === true && refundedRes.status === 'refunded', '已退款订单 → 幂等返回 refunded 终态')

  // 待支付 + 平台查单仍未支付 → 本地关闭
  const pendingLocal = await findOwnOrder(ctxA, 'o_pending', V_A)
  const pendingRes = await closeOrderWithRemote(makeCtx(db, V_A), cfg, pendingLocal, null)
  ok(pendingRes.closed === true && pendingRes.status === 'closed', '待支付且平台未付 → 本地 CAS 关闭为 closed')
  const pendingRow = await db.table('points_orders').where('id', 'o_pending').first()
  ok(pendingRow.status === 'closed', '关闭后订单状态落为 closed')

  // 待支付但平台实际已支付 → 按正常入账，不误关
  const db2 = makeDb()
  insertOrder(db2, 'o_late_paid', V_A, 'pending', 3101)
  const lateLocal = await findOwnOrder(makeCtx(db2, V_A), 'o_late_paid', V_A)
  const remotePaid = {
    orderNo: 'PLAT_LATE', outTradeNo: 'o_late_paid', projectId: cfg.projectId, channel: 'wechatpay',
    amountMinor: 100, currency: 'CNY', status: 'fulfilled', paidAt: null, fulfilledAt: null,
  }
  const lateRes = await closeOrderWithRemote(makeCtx(db2, V_A), cfg, lateLocal, remotePaid)
  ok(lateRes.paid === true && lateRes.closed === false, '关闭前核验：平台已支付 → paid:true，不关闭订单')
  ok(lateRes.balance === 10, '已支付订单正常入账 +10 积分')
  const lateRow = await db2.table('points_orders').where('id', 'o_late_paid').first()
  ok(lateRow.status === 'paid' && lateRow.platform_order_no === 'PLAT_LATE', '订单落 paid 并记平台单号')

  // 平台退款 → 本地落 refunded 终态
  const db3 = makeDb()
  insertOrder(db3, 'o_refund', V_A, 'pending', 3201)
  const refundLocal = await findOwnOrder(makeCtx(db3, V_A), 'o_refund', V_A)
  const remoteRefunded = {
    orderNo: 'PLAT_REF', outTradeNo: 'o_refund', projectId: cfg.projectId, channel: 'wechatpay',
    amountMinor: 100, currency: 'CNY', status: 'refunded', paidAt: null, fulfilledAt: null,
  }
  const refundRes = await closeOrderWithRemote(makeCtx(db3, V_A), cfg, refundLocal, remoteRefunded)
  ok(refundRes.closed === true && refundRes.status === 'refunded', '平台退款 → 本地状态落 refunded（不折叠成 closed）')

  // 平台已关闭 / 取消 / 过期 → 本地落 closed
  for (const remoteStatus of ['closed', 'cancelled', 'expired']) {
    const dbx = makeDb()
    insertOrder(dbx, 'o_x', V_A, 'pending', 3301)
    const loc = await findOwnOrder(makeCtx(dbx, V_A), 'o_x', V_A)
    const res = await closeOrderWithRemote(makeCtx(dbx, V_A), cfg, loc, {
      orderNo: 'PLAT_X', outTradeNo: 'o_x', projectId: cfg.projectId, channel: 'wechatpay',
      amountMinor: 100, currency: 'CNY', status: remoteStatus, paidAt: null, fulfilledAt: null,
    })
    ok(res.status === 'closed', `平台 ${remoteStatus} → 本地 closed`)
  }
}

// ---------- 3. 流水汇总后端聚合 ----------
console.log('\n== 3. 流水汇总：累计充值/消费/退款/赠送/过期/调整 + 当前余额 ==')
{
  const db = makeDb()
  const ctxA = makeCtx(db, V_A)
  // grant 50 → consume 20 → refund 20 → grant 10 → expire 5 → admin_adjust 3 → pay 10
  await applyLedgerChange(ctxA, { visitor: V_A, reason: 'grant', delta: 50, memo: '赠送一' })
  await holdPoints(ctxA, { visitor: V_A, bizType: 'ai_music', bizId: 'job_s1', amount: 20, memo: '消费一' })
  await refundHold(ctxA, { visitor: V_A, bizType: 'ai_music', bizId: 'job_s1' })
  await applyLedgerChange(ctxA, { visitor: V_A, reason: 'grant', delta: 10, memo: '赠送二' })
  await applyLedgerChange(ctxA, { visitor: V_A, reason: 'expire', delta: -5, memo: '过期扣减' })
  await applyLedgerChange(ctxA, { visitor: V_A, reason: 'admin_adjust', delta: 3, memo: '管理员调整' })
  await applyLedgerChange(ctxA, { visitor: V_A, reason: 'pay', delta: 10, memo: '充值入账' })

  const sum = await summarizeLedger(ctxA, V_A)
  ok(sum.recharge === 10, `累计充值 = 10（实际 ${sum.recharge}）`)
  ok(sum.consume === 20, `累计消费 = 20（实际 ${sum.consume}）`)
  ok(sum.refund === 20, `累计退款回补 = 20（实际 ${sum.refund}）`)
  ok(sum.grant === 60, `累计赠送 = 60（实际 ${sum.grant}）`)
  ok(sum.expire === 5, `累计过期扣减 = 5（实际 ${sum.expire}）`)
  ok(sum.adminAdjust === 3, `管理员调整净额 = 3（实际 ${sum.adminAdjust}）`)
  const balance = await getBalance(ctxA, V_A)
  ok(sum.balance === balance && sum.balance === 68, `汇总当前余额 = 账户余额 68（实际 ${sum.balance}）`)
  ok(sum.count === 7, `汇总流水笔数 = 7（实际 ${sum.count}）`)

  // 对账：sum(delta) == 当前余额；与 listLedger 口径一致
  const list = await listLedger(ctxA, V_A)
  const sumDelta = list.items.reduce((s, r) => s + r.delta, 0)
  ok(sumDelta === balance, '流水 delta 合计 = 当前余额（与汇总口径一致）')

  // 按 reason 筛选汇总：只统计消费
  const consumeSum = await summarizeLedger(ctxA, V_A, { reason: 'consume' })
  ok(consumeSum.consume === 20 && consumeSum.recharge === 0 && consumeSum.refund === 0, 'reason=consume 汇总只含消费，其余为 0')

  // 按时间区间筛选
  const all = list.items
  const latest = all[0].createdAt
  const futureSum = await summarizeLedger(ctxA, V_A, { from: latest + 1 })
  ok(futureSum.count === 0 && futureSum.balance === balance, 'from 晚于最新流水 → 汇总为空（余额仍取账户当前值）')

  // 无访客：汇总归零，不泄露
  const anonSum = await summarizeLedger(makeCtx(db, ''), '')
  ok(anonSum.balance === 0 && anonSum.count === 0, '无访客标识：汇总归零')
}

// ---------- 4. CSV：BOM / 转义 / 公式注入 / 表头 / 文件名 ----------
console.log('\n== 4. 明细 CSV 导出：BOM、转义、防公式注入、表头与文件名 ==')
{
  const headers = [
    { key: 'createdAt', label: '时间' },
    { key: 'reasonLabel', label: '类型' },
    { key: 'delta', label: '变动积分' },
    { key: 'balanceAfter', label: '变动后余额' },
    { key: 'memo', label: '用途' },
    { key: 'bizLabel', label: '业务类型' },
    { key: 'bizId', label: '业务单号' },
    { key: 'orderId', label: '关联订单' },
  ]
  const rows = [
    {
      createdAt: '2026-12-22 10:00', reasonLabel: '消费', delta: '-10', balanceAfter: '20',
      memo: 'AI 音乐生成, 含"引号"与\n换行', bizLabel: 'AI 音乐生成', bizId: 'job_1', orderId: '',
    },
    {
      createdAt: '2026-12-22 10:05', reasonLabel: '充值入账', delta: '+10', balanceAfter: '30',
      memo: '=1+1 公式', bizLabel: '充值订单', bizId: '', orderId: 'ord_1',
    },
    {
      createdAt: '2026-12-22 10:10', reasonLabel: '消费', delta: '-5', balanceAfter: '25',
      memo: '+1 加 / -2 减 / @x 邮件', bizLabel: 'AI 音乐生成', bizId: 'job_2', orderId: '',
    },
  ]
  const csv = buildCsv(rows, headers)
  const blob = csvBlob(csv)
  const buf = new Uint8Array(await blob.arrayBuffer())
  ok(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, 'CSV 前三字节为 UTF-8 BOM（EF BB BF）')
  const text = await blob.text()
  ok(CSV_BOM.charCodeAt(0) === 0xfeff, 'CSV_BOM 常量为 BOM 字符')

  // 表头中文齐全
  for (const h of headers) ok(text.includes(h.label), `CSV 表头含「${h.label}」`)

  // 逗号 / 引号 / 换行转义：含逗号的单元格被双引号包裹，内部引号成对
  const escapedMemo = '"AI 音乐生成, 含""引号""与\n换行"'
  ok(text.includes(escapedMemo), '逗号/引号/换行单元格正确双引号包裹与成对转义')

  // 公式注入防护：= + - @ 开头前置单引号
  ok(toCsvCell('=1+1') === "'=1+1", '= 开头 → 前置单引号防公式')
  ok(toCsvCell('+1') === "'+1", '+ 开头 → 前置单引号防公式')
  ok(toCsvCell('-2') === "'-2", '- 开头 → 前置单引号防公式')
  ok(toCsvCell('@x') === "'@x", '@ 开头 → 前置单引号防公式')
  ok(text.includes("'=1+1 公式"), '导出文本中公式单元格已被转义')
  ok(text.includes("'+1 加 / -2 减 / @x 邮件"), '导出文本中 + 开头单元格已前置单引号转义')

  // 普通文本不加引号、不注入单引号
  ok(toCsvCell('普通文本') === '普通文本', '普通文本原样输出，不包引号')
  ok(toCsvCell('') === '', '空值输出空字符串')

  // 文件名含日期 YYYYMMDD
  const name = csvFilename('积分明细')
  ok(/^积分明细-\d{8}\.csv$/.test(name), `文件名含日期：${name}`)
  const stamp = csvDateStamp(new Date(2026, 11, 22))
  ok(stamp === '20261222', '日期片段格式 YYYYMMDD（20261222）')
}

if (fails) {
  console.error(`\n✗ verify:points-bills 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:points-bills 通过：订单分页筛选隔离 / 关单保护核验 / 汇总对账 / CSV 转义防护')
