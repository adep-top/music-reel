// 积分账户 / 充值订单 / 幂等入账的共享逻辑（points / points-pay-notify 共用）。
import { genId, now } from './util'
import {
  assertPlatformOrderMatches,
  isPlatformPaid,
  platformFindOrder,
  type PaymentRuntimeConfig,
  type PlatformOrder,
} from './payments'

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

export async function getBalance(ctx: AdepContext, visitor: string): Promise<number> {
  if (!visitor) return 0
  const row = await ctx.cloud.db.table('points_accounts').where('visitor_id', visitor).first()
  return row ? Number(row.balance ?? 0) : 0
}

export async function listOrders(ctx: AdepContext, visitor: string, limit = 20) {
  const rows = await ctx.cloud.db
    .table('points_orders')
    .where('visitor_id', visitor)
    .orderBy('created_at', 'desc')
    .limit(limit)
    .get()
  return rows.map((row) => orderView(row))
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

/**
 * 幂等入账：只有把本地订单从 pending CAS 到 paid 成功的那一次才加余额 + 写流水；
 * 并发 / 重复回调（平台 notify + 前端轮询）只会成功一次；唯一索引 (order_id, reason) 再兜一层。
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
      await tx.table('points_ledger').insert({
        id: genId(),
        visitor_id: visitor,
        delta: points,
        reason: 'pay',
        order_id: orderId,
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

export type SyncResult = {
  paid: boolean
  closed: boolean
  credited: boolean
  balance: number
  order: Record<string, unknown> | null
}

/**
 * 统一查单核验：pending 订单向平台按 outTradeNo 查询；
 * 平台 paid/fulfilled → 校验单号/金额/项目一致后幂等入账；平台关闭/退款 → 本地关单；其余保持 pending。
 */
export async function syncOrderWithPlatform(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig,
  local: Record<string, unknown>
): Promise<SyncResult> {
  const visitor = String(local.visitor_id ?? '')
  const orderId = String(local.id ?? '')
  if (local.status === 'paid') {
    return { paid: true, closed: false, credited: false, balance: await getBalance(ctx, visitor), order: local }
  }
  if (local.status === 'closed') {
    return { paid: false, closed: true, credited: false, balance: await getBalance(ctx, visitor), order: local }
  }
  // refresh=1：平台侧回调丢失/延迟时主动向支付渠道查单并幂等补偿履约。
  const remote = await platformFindOrder(ctx, cfg, orderId, { refresh: true })
  if (isPlatformPaid(remote)) {
    const res = await creditPaidOrder(ctx, local, remote as PlatformOrder, cfg)
    const fresh = await findOrderById(ctx, orderId)
    return { paid: true, closed: false, credited: res.credited, balance: res.balance, order: fresh ?? local }
  }
  if (remote && ['closed', 'refunded', 'cancelled', 'expired'].includes(remote.status)) {
    await closePendingOrder(ctx, orderId)
    const fresh = await findOrderById(ctx, orderId)
    return { paid: false, closed: true, credited: false, balance: await getBalance(ctx, visitor), order: fresh ?? local }
  }
  return { paid: false, closed: false, credited: false, balance: await getBalance(ctx, visitor), order: local }
}

