// 积分账户 / 充值订单 / 幂等入账 / 原子消费（预扣-结算-退款）/ 流水查询的共享逻辑（points / points-pay-notify 共用）。
import { genId, now } from './util'
import {
  assertPlatformOrderMatches,
  isPlatformPaid,
  platformFindOrder,
  type PaymentRuntimeConfig,
  type PlatformOrder,
} from './payments'

// ---------- 流水取值与校验 ----------

/** 流水 reason 合法取值（PAY-01；旧 spend 已归并为 consume）。 */
export const LEDGER_REASONS = ['pay', 'consume', 'refund', 'grant', 'expire', 'admin_adjust'] as const
export type LedgerReason = (typeof LEDGER_REASONS)[number]

export function isLedgerReason(reason: unknown): reason is LedgerReason {
  return typeof reason === 'string' && (LEDGER_REASONS as readonly string[]).includes(reason)
}

/** 余额不足：并发/重复扣费都不会产生负余额，事务内回滚。 */
export class PointsBalanceError extends Error {
  code = 'INSUFFICIENT_POINTS'
  constructor(message = '积分余额不足') {
    super(message)
    this.name = 'PointsBalanceError'
  }
}

export interface PointsOrderRow {
  id: string
  visitor_id: string
  package_id: string
  points: number
  amount_fen: number
  status: string
  platform_order_no: string | null
  pay_url: string | null
  channel: string | null
  created_at: number
  updated_at: number
  paid_at: number | null
}

/** 充值订单状态合法取值（PAY-03；refunded 为平台退款后落本地口径）。 */
export const ORDER_STATUSES = ['pending', 'paid', 'closed', 'refunded'] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

export function isOrderStatus(status: unknown): status is OrderStatus {
  return typeof status === 'string' && (ORDER_STATUSES as readonly string[]).includes(status)
}

export function orderView(row: Record<string, unknown>) {
  return {
    id: String(row.id ?? ''),
    packageId: String(row.package_id ?? ''),
    points: Number(row.points ?? 0),
    amountFen: Number(row.amount_fen ?? 0),
    status: String(row.status ?? 'pending'),
    channel: row.channel ? String(row.channel) : null,
    platformOrderNo: row.platform_order_no ? String(row.platform_order_no) : null,
    payUrl: row.pay_url ? String(row.pay_url) : null,
    createdAt: Number(row.created_at ?? 0),
    paidAt: row.paid_at ? Number(row.paid_at) : null,
  }
}

/** 流水行 → 对外视图（兼容旧库缺列：新字段缺失时回落 null）。 */
export function ledgerView(row: Record<string, unknown>) {
  const balanceAfter = row.balance_after === null || row.balance_after === undefined ? null : Number(row.balance_after)
  return {
    id: String(row.id ?? ''),
    visitorId: String(row.visitor_id ?? ''),
    delta: Number(row.delta ?? 0),
    reason: String(row.reason ?? ''),
    bizType: row.biz_type ? String(row.biz_type) : null,
    bizId: row.biz_id ? String(row.biz_id) : null,
    memo: row.memo ? String(row.memo) : null,
    balanceAfter,
    orderId: row.order_id ? String(row.order_id) : null,
    createdAt: Number(row.created_at ?? 0),
  }
}

export async function getBalance(ctx: AdepContext, visitor: string): Promise<number> {
  if (!visitor) return 0
  const row = await ctx.cloud.db.table('points_accounts').where('visitor_id', visitor).first()
  return row ? Number(row.balance ?? 0) : 0
}

export interface OrderListFilter {
  status?: string
  limit?: number
  offset?: number
}

function clampOrderInt(value: unknown, fallback: number, max: number): number {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n)) return fallback
  return Math.min(Math.max(n, 0), max)
}

export async function listOrders(ctx: AdepContext, visitor: string, filter: OrderListFilter = {}) {
  if (!visitor) return { items: [], total: 0, limit: 20, offset: 0 }
  const limit = clampOrderInt(filter.limit, 20, 100)
  const offset = clampOrderInt(filter.offset, 0, 100000)
  let q = ctx.cloud.db.table('points_orders').where('visitor_id', visitor)
  if (filter.status) q = q.where('status', filter.status)
  const total = await q.count()
  const rows = await q.orderBy('created_at', 'desc').limit(limit).offset(offset).get()
  return { items: rows.map((row) => orderView(row)), total, limit, offset }
}

export async function findOwnOrder(ctx: AdepContext, orderId: string, visitor: string) {
  if (!orderId || !visitor) return null
  const row = await ctx.cloud.db.table('points_orders').where('id', orderId).first()
  if (!row || row.visitor_id !== visitor) return null
  return row
}

export async function findOrderById(ctx: AdepContext, orderId: string) {
  if (!orderId) return null
  return await ctx.cloud.db.table('points_orders').where('id', orderId).first()
}

// ---------- 充值入账（幂等，兼容旧流水） ----------

/**
 * 幂等入账：只有把本地订单从 pending CAS 到 paid 成功的那一次才加余额 + 写流水；
 * 并发 / 重复回调（平台 notify + 前端轮询）只会成功一次；唯一索引 (order_id, reason) 再兜一层。
 * 新流水同时写 biz_type / biz_id / memo / balance_after；旧库缺列时由迁移回填。
 */
export async function creditPaidOrder(
  ctx: AdepContext,
  local: Record<string, unknown>,
  remote: PlatformOrder,
  cfg: PaymentRuntimeConfig
): Promise<{ credited: boolean; balance: number }> {
  assertPlatformOrderMatches(
    {
      id: String(local.id ?? ''),
      amount_fen: Number(local.amount_fen ?? 0),
      platform_order_no: local.platform_order_no ? String(local.platform_order_no) : null,
    },
    remote,
    cfg
  )
  const orderId = String(local.id ?? '')
  const visitor = String(local.visitor_id ?? '')
  const points = Number(local.points ?? 0)
  const ts = now()
  let credited = false
  try {
    credited = await ctx.cloud.db.transaction(async (tx) => {
      const changed = await tx
        .table('points_orders')
        .where('id', orderId)
        .where('visitor_id', visitor)
        .where('status', 'pending')
        .update({
          status: 'paid',
          platform_order_no: remote.orderNo,
          channel: remote.channel || (local.channel ? String(local.channel) : null),
          paid_at: ts,
          updated_at: ts,
        })
      if (changed === 0) return false
      await tx.writeQuery(
        'INSERT INTO points_accounts (visitor_id, balance, updated_at) VALUES (?, ?, ?) ' +
          'ON CONFLICT(visitor_id) DO UPDATE SET balance = balance + excluded.balance, updated_at = excluded.updated_at',
        [visitor, points, ts]
      )
      const acct = await tx.table('points_accounts').where('visitor_id', visitor).first()
      const balance = Number(acct?.balance ?? 0)
      await tx.table('points_ledger').insert({
        id: genId(),
        visitor_id: visitor,
        delta: points,
        reason: 'pay',
        order_id: orderId,
        biz_type: 'order',
        biz_id: orderId,
        memo: '充值入账',
        balance_after: balance,
        created_at: ts,
      })
      return true
    })
  } catch (error) {
    // 并发入账撞唯一索引 / CAS 输掉：已有入账即视为幂等成功
    const fresh = await ctx.cloud.db.table('points_orders').where('id', orderId).first()
    if (fresh && fresh.status === 'paid') credited = false
    else throw error
  }
  const balance = await getBalance(ctx, visitor)
  return { credited, balance }
}

export async function closePendingOrder(ctx: AdepContext, orderId: string): Promise<void> {
  await ctx.cloud.db
    .table('points_orders')
    .where('id', orderId)
    .where('status', 'pending')
    .update({ status: 'closed', updated_at: now() })
}

/** 按平台状态把本地待支付订单落为终态：refunded → 已退款，其余关闭类 → 已关闭。 */
async function markOrderTerminal(ctx: AdepContext, orderId: string, remoteStatus: string): Promise<void> {
  const status = remoteStatus === 'refunded' ? 'refunded' : 'closed'
  await ctx.cloud.db
    .table('points_orders')
    .where('id', orderId)
    .where('status', 'pending')
    .update({ status, updated_at: now() })
}

export type SyncResult = {
  paid: boolean
  closed: boolean
  credited: boolean
  balance: number
  status: string
  order: Record<string, unknown> | null
}

/**
 * 统一查单核验：pending 订单向平台按 outTradeNo 查询；
 * 平台 paid/fulfilled → 校验单号/金额/项目一致后幂等入账；平台关闭/退款 → 本地落终态；其余保持 pending。
 */
export async function syncOrderWithPlatform(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig,
  local: Record<string, unknown>
): Promise<SyncResult> {
  const visitor = String(local.visitor_id ?? '')
  const orderId = String(local.id ?? '')
  if (local.status === 'paid') {
    return { paid: true, closed: false, credited: false, balance: await getBalance(ctx, visitor), status: 'paid', order: local }
  }
  if (local.status === 'closed' || local.status === 'refunded') {
    return { paid: false, closed: true, credited: false, balance: await getBalance(ctx, visitor), status: String(local.status), order: local }
  }
  // refresh=1：平台侧回调丢失/延迟时主动向支付渠道查单并幂等补偿履约。
  const remote = await platformFindOrder(ctx, cfg, orderId, { refresh: true })
  if (isPlatformPaid(remote)) {
    const res = await creditPaidOrder(ctx, local, remote as PlatformOrder, cfg)
    const fresh = await findOrderById(ctx, orderId)
    return { paid: true, closed: false, credited: res.credited, balance: res.balance, status: 'paid', order: fresh ?? local }
  }
  if (remote && ['closed', 'refunded', 'cancelled', 'expired'].includes(remote.status)) {
    await markOrderTerminal(ctx, orderId, remote.status)
    const fresh = await findOrderById(ctx, orderId)
    const status = fresh ? String(fresh.status) : 'closed'
    return { paid: false, closed: true, credited: false, balance: await getBalance(ctx, visitor), status, order: fresh ?? local }
  }
  return { paid: false, closed: false, credited: false, balance: await getBalance(ctx, visitor), status: 'pending', order: local }
}

export interface CloseOrderResult {
  closed: boolean
  paid: boolean
  status: string
  credited: boolean
  balance: number
  order: Record<string, unknown> | null
}

/**
 * 用户主动关闭待支付订单：平台远端单由调用方核验配置后传入；
 * 已支付 → 按正常入账并返回 paid，避免误关已付订单；平台已关闭/退款 → 本地落对应终态；
 * 仍待支付 → CAS pending → closed。已终态订单不重复操作、不改余额。
 */
export async function closeOrderWithRemote(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig,
  local: Record<string, unknown>,
  remote: PlatformOrder | null
): Promise<CloseOrderResult> {
  const visitor = String(local.visitor_id ?? '')
  const orderId = String(local.id ?? '')
  if (local.status === 'paid') {
    return { closed: false, paid: true, status: 'paid', credited: false, balance: await getBalance(ctx, visitor), order: local }
  }
  if (local.status === 'closed' || local.status === 'refunded') {
    return { closed: true, paid: false, status: String(local.status), credited: false, balance: await getBalance(ctx, visitor), order: local }
  }
  if (isPlatformPaid(remote)) {
    const res = await creditPaidOrder(ctx, local, remote as PlatformOrder, cfg)
    const fresh = await findOrderById(ctx, orderId)
    return { closed: false, paid: true, status: 'paid', credited: res.credited, balance: res.balance, order: fresh ?? local }
  }
  if (remote && ['closed', 'refunded', 'cancelled', 'expired'].includes(remote.status)) {
    await markOrderTerminal(ctx, orderId, remote.status)
    const fresh = await findOrderById(ctx, orderId)
    const status = fresh ? String(fresh.status) : 'closed'
    return { closed: true, paid: false, status, credited: false, balance: await getBalance(ctx, visitor), order: fresh ?? local }
  }
  await ctx.cloud.db
    .table('points_orders')
    .where('id', orderId)
    .where('visitor_id', visitor)
    .where('status', 'pending')
    .update({ status: 'closed', updated_at: now() })
  const fresh = await findOrderById(ctx, orderId)
  return { closed: true, paid: false, status: 'closed', credited: false, balance: await getBalance(ctx, visitor), order: fresh ?? local }
}

// ---------- 原子消费：预扣 hold → 结算 settle / 退款 refund（PAY-01） ----------

export interface HoldInput {
  visitor: string
  bizType: string
  bizId: string
  amount: number
  memo?: string | null
}

export interface HoldResult {
  held: boolean
  already: boolean
  balance: number
  hold: Record<string, unknown> | null
}

function normalizeBiz(input: HoldInput): { visitor: string; bizType: string; bizId: string; amount: number; memo: string | null } {
  const visitor = String(input.visitor ?? '')
  const bizType = String(input.bizType ?? '').trim()
  const bizId = String(input.bizId ?? '').trim()
  const amount = Math.floor(Number(input.amount))
  if (!visitor) throw new Error('VISITOR_REQUIRED')
  if (!bizType || !bizId) throw new Error('BIZ_REQUIRED')
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('BAD_AMOUNT')
  return { visitor, bizType, bizId, amount, memo: input.memo ?? null }
}

async function findHold(ctx: AdepContext, visitor: string, bizType: string, bizId: string) {
  const row = await ctx.cloud.db
    .table('points_holds')
    .where('biz_type', bizType)
    .where('biz_id', bizId)
    .first()
  if (!row || row.visitor_id !== visitor) return null
  return row
}

/**
 * 预扣：事务内条件 UPDATE `balance >= amount`，余额不足直接回滚，绝不产生负余额；
 * 同一业务键重复预扣只生效一次（唯一索引 idx_points_holds_biz 兜底），返回 already:true。
 * 预扣流水 reason=consume、delta=-amount、写 balance_after。
 */
export async function holdPoints(ctx: AdepContext, input: HoldInput): Promise<HoldResult> {
  const { visitor, bizType, bizId, amount, memo } = normalizeBiz(input)

  const existing = await findHold(ctx, visitor, bizType, bizId)
  if (existing) {
    return { held: false, already: true, balance: await getBalance(ctx, visitor), hold: existing }
  }

  const ts = now()
  try {
    return await ctx.cloud.db.transaction(async (tx) => {
      // 条件扣减：余额不足 changed=0，抛错回滚；账户不存在也视为余额不足，不建负余额。
      const upd = await tx.writeQuery(
        'UPDATE points_accounts SET balance = balance - ?, updated_at = ? WHERE visitor_id = ? AND balance >= ?',
        [amount, ts, visitor, amount]
      )
      if ((upd?.changes ?? 0) === 0) throw new PointsBalanceError()
      const acct = await tx.table('points_accounts').where('visitor_id', visitor).first()
      const balance = Number(acct?.balance ?? 0)
      const ledgerId = genId()
      await tx.table('points_ledger').insert({
        id: ledgerId,
        visitor_id: visitor,
        delta: -amount,
        reason: 'consume',
        order_id: null,
        biz_type: bizType,
        biz_id: bizId,
        memo,
        balance_after: balance,
        created_at: ts,
      })
      const holdId = genId()
      await tx.table('points_holds').insert({
        id: holdId,
        visitor_id: visitor,
        biz_type: bizType,
        biz_id: bizId,
        amount,
        status: 'held',
        ledger_id: ledgerId,
        memo,
        created_at: ts,
        settled_at: null,
        refunded_at: null,
      })
      return { held: true, already: false, balance, hold: { id: holdId, status: 'held', amount, ledgerId } }
    })
  } catch (error) {
    // 并发撞 (biz_type, biz_id) 唯一索引：视为已预扣，幂等返回。
    const dup = await findHold(ctx, visitor, bizType, bizId)
    if (dup) return { held: false, already: true, balance: await getBalance(ctx, visitor), hold: dup }
    throw error
  }
}

export interface SettleResult {
  settled: boolean
  found: boolean
  balance: number
  hold: Record<string, unknown> | null
}

/** 结算：预扣单确认消费，不再动余额；已结算/已退款幂等返回，不重复记账。 */
export async function settleHold(
  ctx: AdepContext,
  input: { visitor: string; bizType: string; bizId: string }
): Promise<SettleResult> {
  const visitor = String(input.visitor ?? '')
  const bizType = String(input.bizType ?? '').trim()
  const bizId = String(input.bizId ?? '').trim()
  const hold = await findHold(ctx, visitor, bizType, bizId)
  if (!hold) return { settled: false, found: false, balance: await getBalance(ctx, visitor), hold: null }
  if (hold.status === 'settled') return { settled: false, found: true, balance: await getBalance(ctx, visitor), hold }
  if (hold.status === 'refunded') throw new Error('HOLD_REFUNDED')

  const ts = now()
  await ctx.cloud.db.transaction(async (tx) => {
    const changed = await tx
      .table('points_holds')
      .where('id', String(hold.id))
      .where('status', 'held')
      .update({ status: 'settled', settled_at: ts })
    if (changed === 0) throw new Error('HOLD_CONFLICT')
  })
  const fresh = await findHold(ctx, visitor, bizType, bizId)
  return { settled: true, found: true, balance: await getBalance(ctx, visitor), hold: fresh }
}

export interface RefundResult {
  refunded: boolean
  found: boolean
  balance: number
  hold: Record<string, unknown> | null
}

/** 退款：把预扣积分回补入账，写 reason=refund 流水与 balance_after；已退款幂等返回，不重复加余额。 */
export async function refundHold(
  ctx: AdepContext,
  input: { visitor: string; bizType: string; bizId: string; memo?: string | null }
): Promise<RefundResult> {
  const visitor = String(input.visitor ?? '')
  const bizType = String(input.bizType ?? '').trim()
  const bizId = String(input.bizId ?? '').trim()
  const hold = await findHold(ctx, visitor, bizType, bizId)
  if (!hold) return { refunded: false, found: false, balance: await getBalance(ctx, visitor), hold: null }
  if (hold.status === 'refunded') return { refunded: false, found: true, balance: await getBalance(ctx, visitor), hold }

  const amount = Math.floor(Number(hold.amount ?? 0))
  const memo = input.memo ?? '消费失败退款'
  const ts = now()
  await ctx.cloud.db.transaction(async (tx) => {
    await tx.writeQuery(
      'INSERT INTO points_accounts (visitor_id, balance, updated_at) VALUES (?, ?, ?) ' +
        'ON CONFLICT(visitor_id) DO UPDATE SET balance = balance + excluded.balance, updated_at = excluded.updated_at',
      [visitor, amount, ts]
    )
    const acct = await tx.table('points_accounts').where('visitor_id', visitor).first()
    const balance = Number(acct?.balance ?? 0)
    await tx.table('points_ledger').insert({
      id: genId(),
      visitor_id: visitor,
      delta: amount,
      reason: 'refund',
      order_id: null,
      biz_type: bizType,
      biz_id: bizId,
      memo,
      balance_after: balance,
      created_at: ts,
    })
    const changed = await tx
      .table('points_holds')
      .where('id', String(hold.id))
      .where('status', 'held')
      .update({ status: 'refunded', refunded_at: ts })
    if (changed === 0) {
      // 已在结算流程中被置为 settled：仍允许退款（已消费逆向口径由 PAY-07 细化），按 id 兜底更新。
      await tx.table('points_holds').where('id', String(hold.id)).update({ status: 'refunded', refunded_at: ts })
    }
  })
  const fresh = await findHold(ctx, visitor, bizType, bizId)
  return { refunded: true, found: true, balance: await getBalance(ctx, visitor), hold: fresh }
}

// ---------- 通用额度变动（grant / expire / admin_adjust 等） ----------

export interface AdjustInput {
  visitor: string
  reason: LedgerReason
  /** 带符号变动：入账为正，扣减为负。 */
  delta: number
  bizType?: string | null
  bizId?: string | null
  memo?: string | null
}

/**
 * 通用原子记账：入账 upsert 加余额；扣减走条件 UPDATE（余额不足抛 PointsBalanceError，回滚不负余额）。
 * 每笔写 balance_after；reason 必须在合法取值内。供发放/过期/管理员调整等场景复用。
 */
export async function applyLedgerChange(ctx: AdepContext, input: AdjustInput) {
  const visitor = String(input.visitor ?? '')
  const reason = input.reason
  const delta = Math.floor(Number(input.delta))
  if (!visitor) throw new Error('VISITOR_REQUIRED')
  if (!isLedgerReason(reason)) throw new Error('BAD_REASON')
  if (!Number.isFinite(delta) || delta === 0) throw new Error('BAD_DELTA')

  const ts = now()
  return await ctx.cloud.db.transaction(async (tx) => {
    if (delta < 0) {
      const upd = await tx.writeQuery(
        'UPDATE points_accounts SET balance = balance - ?, updated_at = ? WHERE visitor_id = ? AND balance >= ?',
        [-delta, ts, visitor, -delta]
      )
      if ((upd?.changes ?? 0) === 0) throw new PointsBalanceError()
    } else {
      await tx.writeQuery(
        'INSERT INTO points_accounts (visitor_id, balance, updated_at) VALUES (?, ?, ?) ' +
          'ON CONFLICT(visitor_id) DO UPDATE SET balance = balance + excluded.balance, updated_at = excluded.updated_at',
        [visitor, delta, ts]
      )
    }
    const acct = await tx.table('points_accounts').where('visitor_id', visitor).first()
    const balance = Number(acct?.balance ?? 0)
    const row = {
      id: genId(),
      visitor_id: visitor,
      delta,
      reason,
      order_id: null,
      biz_type: input.bizType ? String(input.bizType) : null,
      biz_id: input.bizId ? String(input.bizId) : null,
      memo: input.memo ?? null,
      balance_after: balance,
      created_at: ts,
    }
    await tx.table('points_ledger').insert(row)
    return { balance, ledger: ledgerView(row) }
  })
}

// ---------- 流水查询（访客隔离 + 分页 + reason/时间筛选） ----------

export interface LedgerFilter {
  reason?: string
  from?: number
  to?: number
  limit?: number
  offset?: number
}

function clampInt(value: unknown, fallback: number, max: number): number {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n)) return fallback
  return Math.min(Math.max(n, 0), max)
}

export async function listLedger(ctx: AdepContext, visitor: string, filter: LedgerFilter = {}) {
  if (!visitor) return { items: [], total: 0, limit: 20, offset: 0 }
  const limit = clampInt(filter.limit, 20, 100)
  const offset = clampInt(filter.offset, 0, 100000)
  const build = () => {
    let q = ctx.cloud.db.table('points_ledger').where('visitor_id', visitor)
    if (filter.reason) q = q.where('reason', filter.reason)
    if (filter.from) q = q.where('created_at', '>=', filter.from)
    if (filter.to) q = q.where('created_at', '<=', filter.to)
    return q
  }
  const total = await build().count()
  const rows = await build().orderBy('created_at', 'desc').limit(limit).offset(offset).get()
  return { items: rows.map((row) => ledgerView(row)), total, limit, offset }
}

// ---------- 流水区间汇总（后端聚合，避免前端只拿一页导致统计不准） ----------

export interface LedgerSummary {
  balance: number
  /** 累计充值（reason=pay 正数和） */
  recharge: number
  /** 累计消费（reason=consume 扣减绝对值和） */
  consume: number
  /** 累计退款回补（reason=refund 正数和） */
  refund: number
  /** 累计赠送发放（reason=grant 正数和） */
  grant: number
  /** 累计过期扣减绝对值（reason=expire） */
  expire: number
  /** 管理员调整净额（reason=admin_adjust） */
  adminAdjust: number
  count: number
}

/** 按与 listLedger 相同的 reason/起止时间口径在后端聚合汇总；不翻页取全量匹配行。 */
export async function summarizeLedger(ctx: AdepContext, visitor: string, filter: LedgerFilter = {}): Promise<LedgerSummary> {
  const empty: LedgerSummary = { balance: 0, recharge: 0, consume: 0, refund: 0, grant: 0, expire: 0, adminAdjust: 0, count: 0 }
  if (!visitor) return empty
  let q = ctx.cloud.db.table('points_ledger').where('visitor_id', visitor)
  if (filter.reason) q = q.where('reason', filter.reason)
  if (filter.from) q = q.where('created_at', '>=', filter.from)
  if (filter.to) q = q.where('created_at', '<=', filter.to)
  const rows = await q.get()
  const sums: LedgerSummary = { ...empty }
  for (const row of rows) {
    const d = Number(row.delta ?? 0)
    switch (String(row.reason ?? '')) {
      case 'pay': sums.recharge += d; break
      case 'consume': sums.consume += -d; break
      case 'refund': sums.refund += d; break
      case 'grant': sums.grant += d; break
      case 'expire': sums.expire += -d; break
      case 'admin_adjust': sums.adminAdjust += d; break
      default: break
    }
  }
  sums.count = rows.length
  sums.balance = await getBalance(ctx, visitor)
  return sums
}
