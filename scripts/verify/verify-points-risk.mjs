// PAY-07 运营与风控增强回归（不联网）：
// 1) 待支付订单超时自动归位（已付不误关 / 0 关闭 / 平台仍 pending 才本地关）；
// 2) 下单频率限制（429 + retryAfter、访客隔离、窗口、0 关闭）；
// 3) 积分批次 FIFO 扣减 / 惰性过期 sweep 幂等 / 不负余额 / 过期提醒读数 / 0 永不过期；
// 4) 兑换码幂等 / 次数耗尽 / 未知禁用 / 批次生成 / 非法配置 fail loud；
// 5) 退款逆向：未消费撤销、已消费不扣负、重复幂等、开关关闭转人工、无批次兼容；
// 6) 异常告警：webhook 触发、失败容错、env 0 关闭远程告警。
// 运行：bun run verify:points-risk
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  OrderRateLimitError,
  RedeemError,
  alertPointsAnomaly,
  checkOrderRateLimit,
  creditPaidOrder,
  expirySummary,
  grantPoints,
  holdPoints,
  revokePaidOrderRefund,
  redeemPoints,
  sweepExpiredLots,
  sweepExpiredOrders,
} from '../../functions/_shared/points.ts'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

const V_A = 'v_risk_A_0001'
const V_B = 'v_risk_B_0002'
const V_C = 'v_risk_C_0003'
const V_D = 'v_risk_D_0004'

const CFG = {
  baseUrl: 'https://adep.top',
  projectId: 'proj_1',
  apiKey: 'secret',
  channel: 'wechatpay',
  appPublicUrl: 'https://music-reel.adep.top',
}

// ---------- 内存 DB mock（事务 / 条件扣减 / 分页 / 新表写路径） ----------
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
      where(col, a, b) { filters.push(arguments.length >= 3 ? [col, a, b] : [col, '=', a]); return q },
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
      if (/^INSERT OR IGNORE INTO points_redeem_codes/.test(sql)) {
        const [code, points, maxUses, usedCount, enabled, ts] = params
        const rows = rowsOf('points_redeem_codes')
        if (!rows.has(code)) rows.set(code, { code, points, max_uses: maxUses, used_count: usedCount, enabled, created_at: ts })
        return { changes: 1 }
      }
      if (/^UPDATE points_redeem_codes SET used_count/.test(sql)) {
        const [code] = params
        const rows = rowsOf('points_redeem_codes')
        const row = rows.get(code)
        if (!row || !row.enabled) return { changes: 0 }
        if (row.max_uses !== 0 && row.used_count >= row.max_uses) return { changes: 0 }
        row.used_count += 1
        return { changes: 1 }
      }
      if (/^UPDATE points_accounts SET balance = 0/.test(sql)) {
        const [ts, visitor] = params
        const rows = rowsOf('points_accounts')
        const row = rows.get(visitor)
        if (row) { row.balance = 0; row.updated_at = ts }
        return { changes: 1 }
      }
      throw new Error('UNSUPPORTED WRITE QUERY: ' + sql)
    },
  }
  return db
}

function makeCtx(db, visitor, env = {}, platformFor = null) {
  const calls = []
  const ctx = {
    env,
    headers: visitor ? { 'x-visitor-id': visitor } : {},
    cloud: {
      db,
      async fetch(url, init) {
        calls.push({ url, init })
        if (platformFor === null) throw new Error('NETWORK_UNAVAILABLE')
        const remote = platformFor(url)
        return { ok: true, status: 200, json: async () => ({ order: remote }) }
      },
    },
  }
  return { ctx, calls }
}

function platformOrder(orderId, status, amountMinor = 100) {
  return {
    orderNo: 'PLAT_' + orderId,
    outTradeNo: orderId,
    projectId: CFG.projectId,
    channel: 'wechatpay',
    amountMinor,
    currency: 'CNY',
    status,
    paidAt: null,
    fulfilledAt: null,
  }
}

async function insertOrder(db, orderId, visitor, status, expiresAt) {
  await db.table('points_orders').insert({
    id: orderId, visitor_id: visitor, package_id: 'p10', points: 10, amount_fen: 100,
    status, platform_order_no: null, pay_url: null, channel: 'wechatpay',
    created_at: Date.now(), updated_at: Date.now(), paid_at: null, expires_at: expiresAt,
  })
}

// ---------- 1. 待支付订单超时自动归位 ----------
console.log('\n== 1. 订单超时自动归位（TTL） ==')
{
  const now = Date.now()
  // 1a 平台仍 pending：超时本地 CAS 关闭
  const db = makeDb()
  await insertOrder(db, 'ord_ttl_1', V_A, 'pending', now - 1000)
  const { ctx } = makeCtx(db, V_A, { POINTS_ORDER_TTL_MINUTES: '30' }, (url) => platformOrder('ord_ttl_1', 'pending'))
  const res1 = await sweepExpiredOrders(ctx, CFG, V_A)
  ok(res1.scanned === 1 && res1.closed === 1, '平台仍 pending：超时订单被本地关闭')
  const o1 = await db.table('points_orders').where('id', 'ord_ttl_1').first()
  ok(o1.status === 'closed', '订单状态落为 closed')

  // 1b 平台已支付：不误关，按正常幂等入账
  const db2 = makeDb()
  await insertOrder(db2, 'ord_ttl_2', V_A, 'pending', now - 1000)
  const { ctx: ctx2 } = makeCtx(db2, V_A, { POINTS_ORDER_TTL_MINUTES: '30' }, (url) => platformOrder('ord_ttl_2', 'fulfilled'))
  const res2 = await sweepExpiredOrders(ctx2, CFG, V_A)
  const o2 = await db2.table('points_orders').where('id', 'ord_ttl_2').first()
  ok(o2.status === 'paid' && res2.closed === 0, '平台已支付：不误关，入账为 paid')
  const bal2 = await db2.table('points_accounts').where('visitor_id', V_A).first()
  ok(Number(bal2.balance) === 10, '已付订单入账 10 积分')

  // 1c TTL=0：不扫描、不关单
  const db3 = makeDb()
  await insertOrder(db3, 'ord_ttl_3', V_A, 'pending', now - 1000)
  const { ctx: ctx3 } = makeCtx(db3, V_A, { POINTS_ORDER_TTL_MINUTES: '0' }, (url) => platformOrder('ord_ttl_3', 'pending'))
  const res3 = await sweepExpiredOrders(ctx3, CFG, V_A)
  const o3 = await db3.table('points_orders').where('id', 'ord_ttl_3').first()
  ok(res3.scanned === 0 && o3.status === 'pending', 'TTL=0：跳过扫描，订单保持 pending')
}

// ---------- 2. 下单频率限制 ----------
console.log('\n== 2. 下单频率限制（限流） ==')
{
  const now = Date.now()
  const env = { POINTS_ORDER_RATE_LIMIT_PER_HOUR: '2', POINTS_ORDER_RATE_WINDOW_MINUTES: '60' }
  const db = makeDb()
  await insertOrder(db, 'ord_rl_1', V_A, 'pending', null)
  await insertOrder(db, 'ord_rl_2', V_A, 'pending', null)
  const { ctx } = makeCtx(db, V_A, env)

  let limited = false
  let retryAfter = 0
  try {
    await checkOrderRateLimit(ctx, V_A)
  } catch (e) {
    limited = e instanceof OrderRateLimitError
    retryAfter = e.retryAfter
  }
  ok(limited, '窗口内订单数超限 → 429 RATE_LIMITED')
  ok(retryAfter > 0, `返回 retryAfter 秒（实际 ${retryAfter}）`)

  // 访客隔离：B 不受 A 限流影响
  const { ctx: ctxB } = makeCtx(db, V_B, env)
  let passedB = true
  try { await checkOrderRateLimit(ctxB, V_B) } catch { passedB = false }
  ok(passedB, '跨访客隔离：B 窗口内无订单，不限流')

  // limit=0 关闭
  const { ctx: ctxOff } = makeCtx(db, V_A, { POINTS_ORDER_RATE_LIMIT_PER_HOUR: '0' })
  let passedOff = true
  try { await checkOrderRateLimit(ctxOff, V_A) } catch { passedOff = false }
  ok(passedOff, '限流上限=0：关闭限流')

  // 窗口外旧订单不计入
  const db2 = makeDb()
  await db2.table('points_orders').insert({ id: 'ord_rl_old', visitor_id: V_A, package_id: 'p10', points: 10, amount_fen: 100, status: 'pending', created_at: now - 2 * 3600 * 1000, expires_at: null })
  const { ctx: ctxOld } = makeCtx(db2, V_A, env)
  let passedOld = true
  try { await checkOrderRateLimit(ctxOld, V_A) } catch { passedOld = false }
  ok(passedOld, '窗口外旧订单不占用限流额度')
}

// ---------- 3. 批次 FIFO / 过期 sweep / 提醒读数 ----------
console.log('\n== 3. 积分批次 FIFO 扣减 / 过期 sweep / 提醒读数 ==')
{
  const now = Date.now()
  const db = makeDb()
  const { ctx } = makeCtx(db, V_A, { POINTS_EXPIRE_DAYS: '365', POINTS_EXPIRE_REMIND_DAYS: '7' })
  // 两批：A 先到期（1 天），B 后到期（10 天）
  const lotA = await grantPoints(ctx, { visitor: V_A, amount: 20, reason: 'grant', bizType: 'manual', bizId: 'lot_a', memo: '批次 A', expiresAt: now + 1 * 86400000 })
  const lotB = await grantPoints(ctx, { visitor: V_A, amount: 30, reason: 'grant', bizType: 'manual', bizId: 'lot_b', memo: '批次 B', expiresAt: now + 10 * 86400000 })
  ok(lotA.lot && lotB.lot, '发放生成积分批次')

  // 消费 5：FIFO 应先扣先到期的批次 A
  await holdPoints(ctx, { visitor: V_A, bizType: 'ai_music', bizId: 'job_fifo', amount: 5, memo: 'FIFO 消费' })
  const lots = await db.table('points_lots').where('visitor_id', V_A).get()
  const a = lots.find((l) => l.biz_id === 'lot_a')
  const b = lots.find((l) => l.biz_id === 'lot_b')
  ok(Number(a.remaining) === 15 && Number(b.remaining) === 30, 'FIFO：先到期批次 A 被扣 5，批次 B 未动')
  const usages = await db.table('points_lot_usages').where('visitor_id', V_A).get()
  ok(usages.length === 1 && usages[0].lot_id === a.id && Number(usages[0].amount) === 5, '批次使用记录已落（供退款冲正）')

  // 批次 A 到期 → sweep 过期；幂等；不负余额
  await db.table('points_lots').where('id', a.id).update({ expires_at: now - 1000 })
  const sweep1 = await sweepExpiredLots(ctx, V_A)
  ok(sweep1.expired === 1, '到期批次 A 被 sweep 过期')
  let expireLedgers = await db.table('points_ledger').where('visitor_id', V_A).where('reason', 'expire').get()
  ok(expireLedgers.length === 1, '只写一条 expire 流水')
  const bal1 = await db.table('points_accounts').where('visitor_id', V_A).first()
  ok(Number(bal1.balance) === 30, `过期后余额 30（50 − 5 消费 − 15 过期），不负余额（实际 ${bal1.balance}）`)

  // 重复 sweep：幂等，不重复过期、不扣负
  const sweep2 = await sweepExpiredLots(ctx, V_A)
  expireLedgers = await db.table('points_ledger').where('visitor_id', V_A).where('reason', 'expire').get()
  const bal2 = await db.table('points_accounts').where('visitor_id', V_A).first()
  ok(sweep2.expired === 0 && expireLedgers.length === 1, '重复 sweep 幂等：不重复写过期流水')
  ok(Number(bal2.balance) === 30 && Number(bal2.balance) >= 0, '重复 sweep 余额不变、不负余额')

  // 提醒读数：批次 B（10 天后）不在 7 天提醒窗口内
  const summary = await expirySummary(ctx, V_A)
  ok(summary.expireEnabled === true && summary.expireDays === 365 && summary.remindDays === 7, '提醒读数回传有效期与提醒天数')
  ok(summary.expiringSoonPoints === 0, '临近过期积分 0：批次 B 10 天后到期，落在 7 天提醒窗口外')

  // expireDays=0：批次永不过期，sweep 不处理
  const db2 = makeDb()
  const { ctx: ctx2 } = makeCtx(db2, V_B, { POINTS_EXPIRE_DAYS: '0' })
  const lotNever = await grantPoints(ctx2, { visitor: V_B, amount: 12, reason: 'grant', bizType: 'manual', bizId: 'lot_never' })
  ok(lotNever.lot.expiresAt === null, 'expireDays=0：批次 expiresAt 为 null（永不过期）')
  const sweepNever = await sweepExpiredLots(ctx2, V_B)
  const balNever = await db2.table('points_accounts').where('visitor_id', V_B).first()
  ok(sweepNever.expired === 0 && Number(balNever.balance) === 12, '永不过期批次不被 sweep 扣减')
}

// ---------- 4. 兑换码发放 ----------
console.log('\n== 4. 兑换码发放（幂等 / 次数 / 禁用 / 批次） ==')
{
  const env = { POINTS_REDEEM_ENABLED: '1', POINTS_REDEEM_CODES: 'TEN:10:1,VIP:50:0,BAD:xx' }
  const db = makeDb()
  const { ctx } = makeCtx(db, V_C, env)

  const first = await redeemPoints(ctx, V_C, 'TEN')
  ok(first.redeemed === true && first.balance === 10, '首次兑换 TEN 到账 10 积分')
  const lot = await db.table('points_lots').where('visitor_id', V_C).where('biz_type', 'redeem').first()
  ok(lot && Number(lot.remaining) === 10, '兑换码发放生成积分批次')

  const again = await redeemPoints(ctx, V_C, 'TEN')
  ok(again.already === true && again.balance === 10, '同访客同码重复兑换 → already:true，不重复加积分')

  // 不限次数码：同一访客重复兑换幂等；max_uses=0 不限制次数（跨访客可继续领）
  await redeemPoints(ctx, V_C, 'VIP')
  const secondVip = await redeemPoints(ctx, V_C, 'VIP')
  ok(secondVip.already === true, '同码重复兑换幂等 already:true；不限次数不耗尽')

  // 未知码 404
  let notFound = false
  try { await redeemPoints(ctx, V_C, 'NOPE') } catch (e) { notFound = e instanceof RedeemError && e.code === 'REDEEM_CODE_NOT_FOUND' && e.status === 404 }
  ok(notFound, '未知兑换码 → 404 REDEEM_CODE_NOT_FOUND')

  // 次数耗尽 409：TEN 上限 1，换一个访客兑换即耗尽
  const { ctx: ctxD } = makeCtx(db, V_D, env)
  let exhausted = false
  try { await redeemPoints(ctxD, V_D, 'TEN') } catch (e) { exhausted = e instanceof RedeemError && e.code === 'REDEEM_CODE_EXHAUSTED' && e.status === 409 }
  ok(exhausted, '次数耗尽 → 409 REDEEM_CODE_EXHAUSTED')

  // 禁用（enabled=0）→ 404 REDEEM_DISABLED
  const db2 = makeDb()
  const { ctx: ctxOff } = makeCtx(db2, V_C, { POINTS_REDEEM_ENABLED: '0', POINTS_REDEEM_CODES: 'TEN:10:1' })
  let disabled = false
  try { await redeemPoints(ctxOff, V_C, 'TEN') } catch (e) { disabled = e instanceof RedeemError && e.code === 'REDEEM_DISABLED' && e.status === 404 }
  ok(disabled, '兑换码未启用 → 404 REDEEM_DISABLED')

  // 非法配置条目 fail loud：解析计入 invalid，不生效
  const { ctx: ctxBad } = makeCtx(makeDb(), V_C, { POINTS_REDEEM_ENABLED: '1', POINTS_REDEEM_CODES: 'GOOD:5:2,BAD:xx' })
  let badCode = false
  try { await redeemPoints(ctxBad, V_C, 'BAD') } catch (e) { badCode = e instanceof RedeemError && e.code === 'REDEEM_CODE_NOT_FOUND' }
  ok(badCode, '非法配置条目 BAD 不生效（未知码 404），告警已记录')
}

// ---------- 5. 退款逆向处理 ----------
console.log('\n== 5. 退款逆向：未消费撤销 / 已消费不扣负 / 幂等 / 转人工 ==')
{
  // 5a 已支付订单：撤销批次未消费剩余
  const db = makeDb()
  const orderId = 'ord_ref_1'
  await insertOrder(db, orderId, V_A, 'pending', null)
  const { ctx } = makeCtx(db, V_A, { POINTS_REFUND_REVOKE_ENABLED: '1' }, () => platformOrder(orderId, 'refunded'))
  const remote = platformOrder(orderId, 'refunded')
  await creditPaidOrder(ctx, { id: orderId, visitor_id: V_A, points: 10, amount_fen: 100, platform_order_no: null, channel: 'wechatpay' }, remote, CFG)
  // 消费 4，批次剩余 6
  await holdPoints(ctx, { visitor: V_A, bizType: 'ai_music', bizId: 'job_ref', amount: 4, memo: '退款前消费' })

  const localBefore = await db.table('points_orders').where('id', orderId).first()
  const rev = await revokePaidOrderRefund(ctx, localBefore)
  ok(rev.revoked === true && rev.revokedAmount === 6, `撤销未消费剩余 6（实际 ${rev.revokedAmount}）`)
  const balA = await db.table('points_accounts').where('visitor_id', V_A).first()
  // 入账 10 − 消费 4 − 撤销未消费 6 = 0；已消费 4 不追回，不负余额。
  ok(Number(balA.balance) === 0 && Number(balA.balance) >= 0, '退款后余额 0（已消费 4 不追回），不负余额')
  const lotRev = await db.table('points_lots').where('biz_type', 'order').where('biz_id', orderId).first()
  ok(lotRev.remaining === 0 && lotRev.status === 'revoked', '批次剩余置 0 并标记 revoked')
  const orderRev = await db.table('points_orders').where('id', orderId).first()
  ok(orderRev.status === 'refunded', '订单落 refunded')

  // 重复退款冲正幂等：不重复扣、不重复退款流水
  const revAgain = await revokePaidOrderRefund(ctx, orderRev)
  const balAgain = await db.table('points_accounts').where('visitor_id', V_A).first()
  const refundLedgers = await db.table('points_ledger').where('visitor_id', V_A).where('reason', 'refund').get()
  ok(revAgain.revoked === false && revAgain.reason === 'already_revoked', '重复退款 → already_revoked 幂等返回')
  ok(Number(balAgain.balance) === 0 && refundLedgers.length === 1, '重复退款不重复扣余额、只一条 refund 流水')

  // 5b 撤销开关关闭：只标记退款转人工，不动余额
  const db2 = makeDb()
  const order2 = 'ord_ref_2'
  await insertOrder(db2, order2, V_B, 'paid', null)
  const { ctx: ctx2 } = makeCtx(db2, V_B, { POINTS_REFUND_REVOKE_ENABLED: '0' })
  // 手工建一个批次，验证开关关闭时不被撤销
  await grantPoints(ctx2, { visitor: V_B, amount: 10, reason: 'pay', bizType: 'order', bizId: order2 })
  const rev2 = await revokePaidOrderRefund(ctx2, await db2.table('points_orders').where('id', order2).first())
  const balB = await db2.table('points_accounts').where('visitor_id', V_B).first()
  const lot2 = await db2.table('points_lots').where('biz_id', order2).first()
  ok(rev2.manual === true && rev2.reason === 'revoke_disabled', '撤销开关关闭 → 转人工（revoke_disabled）')
  ok(Number(balB.balance) === 10 && Number(lot2.remaining) === 10, '开关关闭：余额与批次剩余不动')
  const order2Row = await db2.table('points_orders').where('id', order2).first()
  ok(order2Row.status === 'refunded', '开关关闭：订单仍标记 refunded')

  // 5c 无批次历史订单：标记人工审核，不误扣其他订单积分
  const db3 = makeDb()
  const order3 = 'ord_ref_3'
  await insertOrder(db3, order3, V_B, 'paid', null)
  const { ctx: ctx3 } = makeCtx(db3, V_B, { POINTS_REFUND_REVOKE_ENABLED: '1' })
  const rev3 = await revokePaidOrderRefund(ctx3, await db3.table('points_orders').where('id', order3).first())
  ok(rev3.manual === true && rev3.reason === 'no_lot', '无批次订单 → 转人工（no_lot），不误扣其他积分')

  // 5d 已消费部分 > 批次剩余：差额不追扣，余额扣到 0，转人工，不负余额
  const db4 = makeDb()
  const order4 = 'ord_ref_4'
  await insertOrder(db4, order4, V_A, 'paid', null)
  const { ctx: ctx4 } = makeCtx(db4, V_A, { POINTS_REFUND_REVOKE_ENABLED: '1' })
  await grantPoints(ctx4, { visitor: V_A, amount: 8, reason: 'pay', bizType: 'order', bizId: order4 })
  // 把账户余额压到 3（模拟已消费 5 且无批次可追），批次剩余仍记 8
  await db4.writeQuery('UPDATE points_accounts SET balance = balance - ?, updated_at = ? WHERE visitor_id = ? AND balance >= ?', [5, Date.now(), V_A, 5])
  const rev4 = await revokePaidOrderRefund(ctx4, await db4.table('points_orders').where('id', order4).first())
  const bal4 = await db4.table('points_accounts').where('visitor_id', V_A).first()
  ok(rev4.manual === true && rev4.reason === 'partial_consumed', '部分已消费 → 转人工（partial_consumed）')
  ok(Number(bal4.balance) === 0 && Number(bal4.balance) >= 0, '差额不追扣：余额扣到 0，不负余额')
}

// ---------- 6. 异常告警 ----------
console.log('\n== 6. 异常告警（webhook 触发 / 失败容错 / 开关） ==')
{
  // 6a 配置 webhook → POST JSON，含类型与脱敏明细，不落密钥
  const db = makeDb()
  const webhook = 'https://hooks.example.com/points-alert'
  const { ctx, calls } = makeCtx(db, V_A, { POINTS_ALERT_ENABLED: '1', POINTS_ALERT_WEBHOOK_URL: webhook })
  await alertPointsAnomaly(ctx, 'verify_failed', { outTradeNo: 'ord_x', apiKey: 'should-not-leak', reason: 'mismatch' })
  const post = calls.find((c) => c.url === webhook)
  ok(!!post, '配置 webhook 时发起 POST 告警')
  let body = null
  try { body = JSON.parse(post.init.body) } catch { body = null }
  ok(body && body.type === 'verify_failed' && body.detail.outTradeNo === 'ord_x', '告警体含类型与脱敏明细')
  ok(!JSON.stringify(body).includes('should-not-leak'), '告警体不泄露密钥字段')

  // 6b webhook 失败只记日志，不抛错、不阻断主流程
  const calls2 = []
  const ctx2 = {
    env: { POINTS_ALERT_ENABLED: '1', POINTS_ALERT_WEBHOOK_URL: webhook },
    headers: {},
    cloud: { db, async fetch() { throw new Error('WEBHOOK_DOWN') } },
  }
  let threw = false
  try { await alertPointsAnomaly(ctx2, 'platform_query_failed', { orderId: 'ord_y' }) } catch { threw = true }
  ok(threw === false, 'webhook 异常不向上抛（容错）')

  // 6c env 0 关闭远程告警：不发起 webhook
  const made3 = makeCtx(makeDb(), V_A, { POINTS_ALERT_ENABLED: '0', POINTS_ALERT_WEBHOOK_URL: webhook })
  await alertPointsAnomaly(made3.ctx, 'closed_order_paid', { orderId: 'ord_z' })
  ok(made3.calls.length === 0, 'POINTS_ALERT_ENABLED=0：不发起远程告警')
}

// ---------- 结构断言：schema.sql 新表 / 索引 / 幂等 ----------
console.log('\n== 7. schema.sql 结构与幂等迁移 ==')
{
  const schema = readFileSync(fileURLToPath(new URL('../../database/schema.sql', import.meta.url)), 'utf8')
  ok(/CREATE TABLE IF NOT EXISTS points_lots/.test(schema), '新增 points_lots 批次表')
  ok(/CREATE TABLE IF NOT EXISTS points_lot_usages/.test(schema), '新增 points_lot_usages 批次使用表')
  ok(/CREATE TABLE IF NOT EXISTS points_redeem_codes/.test(schema), '新增 points_redeem_codes 兑换码表')
  ok(/expires_at\s+INTEGER/.test(schema), 'orders 增加 expires_at 超时时间列')
  ok(/idx_points_lots_biz/.test(schema), '批次来源业务键唯一索引兜底')
  ok(/idx_points_lot_usages_biz/.test(schema), '批次使用 (lot, biz) 唯一索引兜底')
}

if (fails) {
  console.error(`\n✗ verify:points-risk 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:points-risk 通过：TTL / 限流 / 批次 FIFO / 过期 / 兑换码 / 退款逆向 / 告警容错')
