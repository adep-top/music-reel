// 积分账户 / 充值订单 / 幂等入账 / 原子消费（预扣-结算-退款）/ 流水查询的共享逻辑（points / points-pay-notify 共用）。
import { externalFetch, genId, now, withTimeout } from './util'
import { findVoucherByCode, normalizeVoucherCode } from './voucher'
import {
  assertPlatformOrderMatches,
  isPlatformPaid,
  platformFindOrder,
  type PaymentRuntimeConfig,
  type PlatformOrder,
} from './payments'

// ---------- PAY-07 运营风控配置解析（纯函数，云函数与单测共用） ----------

function envStr(ctx: AdepContext, key: string): string {
  const raw = ctx.env?.[key]
  return typeof raw === 'string' ? raw.trim() : ''
}

/** 解析非负整数 env：缺省/空 → fallback；非法/负数 → fallback；0 表示关闭。 */
export function resolveNonNegativeInt(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === '') return fallback
  const n = Math.floor(Number(raw))
  if (!Number.isFinite(n) || n < 0) return fallback
  return n
}

/** 待支付订单超时（分钟）：env `POINTS_ORDER_TTL_MINUTES`，缺省 30；0 = 关闭超时/倒计时。 */
export function resolveOrderTtlMinutes(ctx: AdepContext): number {
  return resolveNonNegativeInt(envStr(ctx, 'POINTS_ORDER_TTL_MINUTES'), 30)
}

/** 下单频率限制：窗口内订单数上限，env `POINTS_ORDER_RATE_LIMIT_PER_HOUR` 缺省 10；0 = 关闭。 */
export function resolveOrderRateLimit(ctx: AdepContext): number {
  return resolveNonNegativeInt(envStr(ctx, 'POINTS_ORDER_RATE_LIMIT_PER_HOUR'), 10)
}

/** 下单频率窗口（分钟）：env `POINTS_ORDER_RATE_WINDOW_MINUTES` 缺省 60。 */
export function resolveOrderRateWindowMinutes(ctx: AdepContext): number {
  return resolveNonNegativeInt(envStr(ctx, 'POINTS_ORDER_RATE_WINDOW_MINUTES'), 60)
}

/** 积分有效期（天）：env `POINTS_EXPIRE_DAYS` 缺省 365；0 = 永不过期。 */
export function resolveExpireDays(ctx: AdepContext): number {
  return resolveNonNegativeInt(envStr(ctx, 'POINTS_EXPIRE_DAYS'), 365)
}

/** 过期提醒提前天数：env `POINTS_EXPIRE_REMIND_DAYS` 缺省 7。 */
export function resolveExpireRemindDays(ctx: AdepContext): number {
  return resolveNonNegativeInt(envStr(ctx, 'POINTS_EXPIRE_REMIND_DAYS'), 7)
}

/** 退款是否自动撤销未消费积分：env `POINTS_REFUND_REVOKE_ENABLED` 缺省 1；0 = 只标记退款转人工。 */
export function resolveRefundRevokeEnabled(ctx: AdepContext): boolean {
  return envStr(ctx, 'POINTS_REFUND_REVOKE_ENABLED') !== '0'
}

/** 告警是否推送远程 webhook：env `POINTS_ALERT_ENABLED` 缺省 1；0 = 仅本地日志。 */
export function resolveAlertEnabled(ctx: AdepContext): boolean {
  return envStr(ctx, 'POINTS_ALERT_ENABLED') !== '0'
}

/** 兑换码是否启用：env `POINTS_REDEEM_ENABLED` 缺省 0（关闭）。 */
export function resolveRedeemEnabled(ctx: AdepContext): boolean {
  return envStr(ctx, 'POINTS_REDEEM_ENABLED') === '1'
}

export interface RedeemCodeConfig {
  points: number
  maxUses: number
}

export interface RedeemConfig {
  enabled: boolean
  codes: Map<string, RedeemCodeConfig>
  /** 解析失败的条目数（fail loud：日志记录，非法条目不生效）。 */
  invalid: number
}

/**
 * 解析 env `POINTS_REDEEM_CODES`：格式 `CODE:POINTS[:MAX_USES]`，逗号分隔。
 * CODE 为字母/数字/-/_ 1–64；POINTS 正整数；MAX_USES 非负整数（缺省 0 = 不限）。
 * 严格解析：任何条目格式非法都计入 invalid 并写告警日志，非法条目不生效。
 */
export function parseRedeemCodes(raw: unknown): RedeemConfig {
  const codes = new Map<string, RedeemCodeConfig>()
  let invalid = 0
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return { enabled: false, codes, invalid }
  for (const entry of text.split(',')) {
    const part = entry.trim()
    if (!part) continue
    const segments = part.split(':')
    const [code, pointsRaw, maxUsesRaw] = segments
    const codeOk = /^[A-Za-z0-9_-]{1,64}$/.test(code ?? '')
    const points = Math.floor(Number(pointsRaw))
    const pointsOk = Number.isFinite(points) && points > 0
    const maxUses = maxUsesRaw === undefined || maxUsesRaw === '' ? 0 : Math.floor(Number(maxUsesRaw))
    const maxUsesOk = Number.isFinite(maxUses) && maxUses >= 0
    if (!codeOk || !pointsOk || !maxUsesOk) {
      invalid += 1
      continue
    }
    codes.set(code, { points, maxUses })
  }
  return { enabled: false, codes, invalid }
}

// ---------- 异常告警（PAY-07 第 6 项） ----------

/** 告警类型枚举，便于前端/运维归类。 */
export const ALERT_TYPES = {
  VERIFY_FAILED: 'verify_failed',
  AMOUNT_MISMATCH: 'amount_mismatch',
  PLATFORM_QUERY_FAILED: 'platform_query_failed',
  CLOSED_ORDER_PAID: 'closed_order_paid',
  REFUND_CONSUMED_MANUAL: 'refund_consumed_manual',
  ORDER_SWEEP_FAILED: 'order_sweep_failed',
  REDEEM_CONFIG_INVALID: 'redeem_config_invalid',
  EXPIRE_SWEEP_FAILED: 'expire_sweep_failed',
} as const

/**
 * 结构化异常告警：
 * - 本地一律 `console.error` 前缀 `[points-alert]`，只带类型与脱敏明细，绝不落密钥 / 完整敏感数据；
 * - 当 env `POINTS_ALERT_ENABLED !== '0'` 且配置了 `POINTS_ALERT_WEBHOOK_URL` 时 POST JSON 到 webhook；
 * - webhook 超时 / 失败只记日志，绝不阻断主流程；env 0 关闭远程告警。
 */
export async function alertPointsAnomaly(
  ctx: AdepContext,
  type: string,
  detail: Record<string, unknown>
): Promise<void> {
  const safeDetail: Record<string, unknown> = { ...detail }
  // 显式剔除可能误入的敏感字段。
  for (const key of ['apiKey', 'token', 'authorization', 'secret', 'key']) delete safeDetail[key]
  const safe: Record<string, unknown> = { type, at: now(), detail: safeDetail }
  try {
    console.error('[points-alert]', JSON.stringify(safe))
  } catch {
    /* 日志本身不可用时静默 */
  }
  if (!resolveAlertEnabled(ctx)) return
  const webhook = envStr(ctx, 'POINTS_ALERT_WEBHOOK_URL')
  if (!webhook) return
  try {
    const resp = await withTimeout(
      externalFetch(ctx, webhook, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(safe),
      }),
      5000
    )
    if (!resp.ok) {
      console.error('[points-alert] webhook 返回非 2xx', resp.status)
    }
  } catch (error) {
    // 告警通道失败不影响业务主流程：仅记录，不向上抛。
    console.error('[points-alert] webhook 推送失败', error instanceof Error ? error.message : String(error))
  }
}

// ---------- 流水取值与校验 ----------

/** 流水 reason 合法取值（PAY-01；旧 spend 已归并为 consume；mp_follow / mp_checkin 为免费领积分）。 */
export const LEDGER_REASONS = [
  'pay',
  'consume',
  'refund',
  'grant',
  'expire',
  'admin_adjust',
  'mp_follow',
  'mp_checkin',
] as const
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
    expiresAt: row.expires_at ? Number(row.expires_at) : null,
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

export interface PointsOrderLookup {
  orderId: string
  visitorId: string
  status: string
  platformOrderNo: string | null
}

/**
 * 按本地订单号 / 平台订单号批量查订单（P10-T1 发票互锁用：判断所选订单是否已退款）。
 * 入参去重并限制最多 100 个，避免超长 IN 列表；本地无对应订单时返回 []。
 */
export async function findOrdersByAnyIds(ctx: AdepContext, ids: readonly string[]): Promise<PointsOrderLookup[]> {
  const uniq: string[] = []
  for (const raw of ids) {
    const id = typeof raw === 'string' ? raw.trim() : ''
    if (id !== '' && !uniq.includes(id)) uniq.push(id)
    if (uniq.length >= 100) break
  }
  if (uniq.length === 0) return []
  const marks = uniq.map(() => '?').join(', ')
  const rows = await ctx.cloud.db.query(
    `SELECT id, visitor_id, status, platform_order_no FROM points_orders WHERE id IN (${marks}) OR platform_order_no IN (${marks})`,
    [...uniq, ...uniq],
  )
  return (Array.isArray(rows) ? rows : []).map((row: Record<string, unknown>) => ({
    orderId: String(row.id ?? ''),
    visitorId: String(row.visitor_id ?? ''),
    status: String(row.status ?? 'pending'),
    platformOrderNo: row.platform_order_no ? String(row.platform_order_no) : null,
  }))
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
      // 充值入账生成积分批次（遵循有效期；expireDays=0 批次永不过期），供 FIFO 扣减与退款撤销。
      await tx.table('points_lots').insert({
        id: genId(),
        visitor_id: visitor,
        reason: 'pay',
        biz_type: 'order',
        biz_id: orderId,
        points,
        remaining: points,
        expires_at: lotExpiresAt(ctx, ts),
        status: 'active',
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
    // 主动查单观察退款：平台已退款 → 触发逆向撤销（幂等）；查单异常记告警，不改变本地已支付状态。
    if (cfg && cfg.projectId) {
      try {
        const remote = await platformFindOrder(ctx, cfg, orderId, { refresh: true })
        if (remote && remote.status === 'refunded') {
          const rev = await revokePaidOrderRefund(ctx, local)
          const fresh = await findOrderById(ctx, orderId)
          return { paid: false, closed: true, credited: false, balance: rev.balance, status: fresh ? String(fresh.status) : 'refunded', order: fresh ?? local }
        }
      } catch (error) {
        await alertPointsAnomaly(ctx, ALERT_TYPES.PLATFORM_QUERY_FAILED, {
          orderId,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return { paid: true, closed: false, credited: false, balance: await getBalance(ctx, visitor), status: 'paid', order: local }
  }
  if (local.status === 'closed' || local.status === 'refunded') {
    // 终态订单主动查单：若平台侧实际已支付（状态串单 / 回调延迟），记录告警，不改动本地终态余额。
    if (cfg && cfg.projectId) {
      try {
        const remote = await platformFindOrder(ctx, cfg, orderId, { refresh: true })
        if (isPlatformPaid(remote)) {
          await alertPointsAnomaly(ctx, ALERT_TYPES.CLOSED_ORDER_PAID, { orderId, localStatus: String(local.status) })
        }
      } catch (error) {
        await alertPointsAnomaly(ctx, ALERT_TYPES.PLATFORM_QUERY_FAILED, {
          orderId,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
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
  /** 数据归属：会话账号 ref 或游客 id（兼容旧键 visitor）。 */
  owner?: string
  visitor?: string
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
  const visitor = String(input.owner ?? input.visitor ?? '')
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
      // FIFO 消耗批次：先到期先扣，永不过期批次排最后；记录批次使用供退款冲正。
      await consumeLotFifo(tx, visitor, bizType, bizId, amount)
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
      return { held: true, already: false, balance, hold: { id: holdId, status: 'held', amount, ledgerId, created_at: ts } }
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
  input: { owner?: string; visitor?: string; bizType: string; bizId: string }
): Promise<SettleResult> {
  const visitor = String(input.owner ?? input.visitor ?? '')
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
  input: { owner?: string; visitor?: string; bizType: string; bizId: string; memo?: string | null }
): Promise<RefundResult> {
  const visitor = String(input.owner ?? input.visitor ?? '')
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
    // 冲正批次使用：把预扣时消耗的批次剩余还回，移除对应使用记录。
    await restoreLotUsages(tx, visitor, bizType, bizId)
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

// ---------- 积分批次：FIFO 扣减 / 过期 sweep / 发放（PAY-07 第 3、4 项） ----------

type DbLike = AdepContext['cloud']['db']

function lotFifoOrder(a: Record<string, unknown>, b: Record<string, unknown>): number {
  const ae = a.expires_at == null ? Infinity : Number(a.expires_at)
  const be = b.expires_at == null ? Infinity : Number(b.expires_at)
  return ae - be
}

async function activeLots(db: DbLike, visitor: string): Promise<Record<string, unknown>[]> {
  const rows = await db.table('points_lots').where('visitor_id', visitor).get()
  return rows.filter((r) => r.status === 'active' && Number(r.remaining) > 0)
}

/** 按 FIFO（先到期先扣；永不过期排最后）从批次扣减并写使用记录；扣自无批次历史余额的部分不追记。 */
async function consumeLotFifo(
  db: DbLike,
  visitor: string,
  bizType: string,
  bizId: string,
  amount: number
): Promise<void> {
  let cover = amount
  const lots = (await activeLots(db, visitor)).sort(lotFifoOrder)
  const ts = now()
  for (const lot of lots) {
    if (cover <= 0) break
    const take = Math.min(Number(lot.remaining), cover)
    if (take <= 0) continue
    const remaining = Number(lot.remaining) - take
    await db.table('points_lots').where('id', String(lot.id)).update({
      remaining,
      status: remaining > 0 ? 'active' : 'expired',
    })
    await db.table('points_lot_usages').insert({
      id: genId(),
      lot_id: String(lot.id),
      visitor_id: visitor,
      biz_type: bizType,
      biz_id: bizId,
      amount: take,
      created_at: ts,
    })
    cover -= take
  }
}

/** 冲正批次使用：把指定业务预扣时消耗的批次剩余还回，并删除使用记录（退款幂等）。 */
async function restoreLotUsages(
  db: DbLike,
  visitor: string,
  bizType: string,
  bizId: string
): Promise<void> {
  const usages = await db.table('points_lot_usages')
    .where('visitor_id', visitor)
    .where('biz_type', bizType)
    .where('biz_id', bizId)
    .get()
  for (const u of usages) {
    const lot = await db.table('points_lots').where('id', String(u.lot_id)).first()
    if (lot) {
      await db.table('points_lots').where('id', String(lot.id)).update({
        remaining: Number(lot.remaining) + Number(u.amount),
        status: 'active',
      })
    }
    // 事务内删除统一走 writeQuery，确保跟随事务句柄与回滚语义。
    await db.writeQuery('DELETE FROM points_lot_usages WHERE id = ?', [String(u.id)])
  }
}

/** 按有效期配置计算批次到期时间（毫秒）；expireDays=0 → null（永不过期）。 */
export function lotExpiresAt(ctx: AdepContext, createdAt: number): number | null {
  const days = resolveExpireDays(ctx)
  if (!days) return null
  return createdAt + days * 86400000
}

export interface GrantInput {
  visitor: string
  amount: number
  reason?: LedgerReason
  bizType?: string | null
  bizId?: string | null
  memo?: string | null
  /** 显式指定到期时间；缺省按 POINTS_EXPIRE_DAYS 计算。 */
  expiresAt?: number | null
}

export interface GrantResult {
  granted: boolean
  already: boolean
  balance: number
  lot: Record<string, unknown> | null
}

/**
 * 通用发放 helper（reason=grant，支持 bizType/bizId 幂等）：
 * 入账 upsert + 写流水 + 生成积分批次（遵循有效期）；同业务键重复发放返回 already:true，不重复加积分。
 * 供运营脚本 / 兑换码 / 赠送场景复用。
 */
export async function grantPoints(ctx: AdepContext, input: GrantInput): Promise<GrantResult> {
  const visitor = String(input.visitor ?? '')
  const amount = Math.floor(Number(input.amount))
  const reason = input.reason ?? 'grant'
  if (!visitor) throw new Error('VISITOR_REQUIRED')
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('BAD_AMOUNT')
  if (!isLedgerReason(reason)) throw new Error('BAD_REASON')

  const bizType = input.bizType ? String(input.bizType) : null
  const bizId = input.bizId ? String(input.bizId) : null
  // 幂等：同 (visitor, biz_type, biz_id, reason) 已有发放流水则不重复入账。
  if (bizType && bizId) {
    const existing = await ctx.cloud.db
      .table('points_ledger')
      .where('visitor_id', visitor)
      .where('biz_type', bizType)
      .where('biz_id', bizId)
      .where('reason', reason)
      .first()
    if (existing) return { granted: false, already: true, balance: await getBalance(ctx, visitor), lot: null }
  }

  const ts = now()
  const expiresAt = input.expiresAt === undefined ? lotExpiresAt(ctx, ts) : input.expiresAt
  return await ctx.cloud.db.transaction(async (tx) => {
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
      reason,
      order_id: null,
      biz_type: bizType,
      biz_id: bizId,
      memo: input.memo ?? '赠送发放',
      balance_after: balance,
      created_at: ts,
    })
    const lotId = genId()
    await tx.table('points_lots').insert({
      id: lotId,
      visitor_id: visitor,
      reason,
      biz_type: bizType,
      biz_id: bizId,
      points: amount,
      remaining: amount,
      expires_at: expiresAt,
      status: 'active',
      created_at: ts,
    })
    return { granted: true, already: false, balance, lot: { id: lotId, remaining: amount, expiresAt } }
  })
}

/** 某业务键是否已有指定 reason 的流水（幂等兜底查询）。 */
async function hasLedger(
  ctx: AdepContext,
  visitor: string,
  reason: string,
  bizType: string,
  bizId: string
): Promise<boolean> {
  const row = await ctx.cloud.db
    .table('points_ledger')
    .where('visitor_id', visitor)
    .where('reason', reason)
    .where('biz_type', bizType)
    .where('biz_id', bizId)
    .first()
  return !!row
}

/**
 * 惰性过期 sweep：已到期且有剩余的批次，幂等写 reason=expire 流水（biz_type='lot', biz_id=批次id，
 * 唯一索引兜底），条件守卫扣余额绝不产生负余额，批次剩余置 0；重复请求不重复过期。
 * 旧数据 / 无批次的历史余额按永不过期遗留余额兼容，不强制迁移改写。
 */
export async function sweepExpiredLots(ctx: AdepContext, visitor?: string): Promise<{ expired: number; lots: number }> {
  const db = ctx.cloud.db
  const nowTs = now()
  const all = visitor
    ? await db.table('points_lots').where('visitor_id', visitor).get()
    : await db.table('points_lots').get()
  const due = all.filter(
    (l) => l.status === 'active' && Number(l.remaining) > 0 && l.expires_at != null && Number(l.expires_at) <= nowTs
  )
  let expired = 0
  for (const lot of due) {
    const lotId = String(lot.id)
    const lotVisitor = String(lot.visitor_id ?? '')
    if (await hasLedger(ctx, lotVisitor, 'expire', 'lot', lotId)) {
      await db.table('points_lots').where('id', lotId).update({ remaining: 0, status: 'expired' })
      continue
    }
    const amount = Number(lot.remaining)
    try {
      await ctx.cloud.db.transaction(async (tx) => {
        const upd = await tx.writeQuery(
          'UPDATE points_accounts SET balance = balance - ?, updated_at = ? WHERE visitor_id = ? AND balance >= ?',
          [amount, nowTs, lotVisitor, amount]
        )
        if ((upd?.changes ?? 0) === 0) throw new PointsBalanceError()
        const acct = await tx.table('points_accounts').where('visitor_id', lotVisitor).first()
        const balance = Number(acct?.balance ?? 0)
        await tx.table('points_ledger').insert({
          id: genId(),
          visitor_id: lotVisitor,
          delta: -amount,
          reason: 'expire',
          order_id: null,
          biz_type: 'lot',
          biz_id: lotId,
          memo: '积分过期',
          balance_after: balance,
          created_at: nowTs,
        })
        await tx.table('points_lots').where('id', lotId).update({ remaining: 0, status: 'expired' })
      })
      expired += 1
    } catch (error) {
      // 余额不足 / 并发撞唯一索引：记录告警，不阻断其余批次；重复调用由唯一索引兜底幂等。
      await alertPointsAnomaly(ctx, ALERT_TYPES.EXPIRE_SWEEP_FAILED, {
        lotId,
        visitor: lotVisitor,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return { expired, lots: due.length }
}

/** 过期提醒读数：临近过期积分 / 最早到期时间 / 有效期与提醒天数配置。 */
export async function expirySummary(ctx: AdepContext, visitor: string) {
  const expireDays = resolveExpireDays(ctx)
  const remindDays = resolveExpireRemindDays(ctx)
  const empty = { expiringSoonPoints: 0, earliestExpireAt: null, expireDays, remindDays, expireEnabled: expireDays > 0 }
  if (!visitor) return empty
  const lots = await activeLots(ctx.cloud.db, visitor)
  const nowTs = now()
  const remindMs = remindDays * 86400000
  let expiringSoon = 0
  let earliest: number | null = null
  for (const lot of lots) {
    if (lot.expires_at == null) continue
    const exp = Number(lot.expires_at)
    if (exp <= nowTs + remindMs) {
      expiringSoon += Number(lot.remaining)
      earliest = earliest == null ? exp : Math.min(earliest, exp)
    }
  }
  return { expiringSoonPoints: expiringSoon, earliestExpireAt: earliest, expireDays, remindDays, expireEnabled: expireDays > 0 }
}

// ---------- 兑换码发放（PAY-07 第 4 项） ----------

export class RedeemError extends Error {
  code: string
  status: number
  constructor(code: string, status: number, message: string) {
    super(message)
    this.name = 'RedeemError'
    this.code = code
    this.status = status
  }
}

/**
 * 兑换码兑换（幂等）：
 * - env `POINTS_REDEEM_ENABLED=1` 才启用，否则 404 `REDEEM_DISABLED`；
 * - 未知 / 禁用码 404 `REDEEM_CODE_NOT_FOUND`；次数耗尽 409 `REDEEM_CODE_EXHAUSTED`；
 * - 同访客同码已有 `grant/redeem` 流水 → already:true，不重复扣次数 / 加积分；
 * - 发放走 reason=grant、biz_type='redeem'、biz_id=code 流水并生成积分批次（遵循有效期）。
 */
export async function redeemPoints(
  ctx: AdepContext,
  visitor: string,
  code: string
): Promise<{ already: boolean; redeemed: boolean; points: number; balance: number }> {
  const redeemCfg = parseRedeemCodes(ctx.env?.POINTS_REDEEM_CODES)
  if (redeemCfg.invalid > 0) {
    await alertPointsAnomaly(ctx, ALERT_TYPES.REDEEM_CONFIG_INVALID, { invalid: redeemCfg.invalid })
  }

  // PAY-14：运营后台生成的兑换码（数据库仅存哈希）优先；不受 env POINTS_REDEEM_ENABLED 开关限制。
  const normalized = normalizeVoucherCode(code)
  const voucher = await findVoucherByCode(ctx, normalized)
  if (voucher) {
    const ts = now()
    if (voucher.status !== 'active') throw new RedeemError('REDEEM_CODE_NOT_FOUND', 404, '兑换码无效或已禁用')
    if (voucher.expires_at != null && Number(voucher.expires_at) <= ts) {
      throw new RedeemError('REDEEM_CODE_EXPIRED', 409, '兑换码已过期')
    }
    const bizId = `voucher:${voucher.id}`
    const existing = await ctx.cloud.db
      .table('points_ledger')
      .where('visitor_id', visitor)
      .where('biz_type', 'redeem')
      .where('biz_id', bizId)
      .where('reason', 'grant')
      .first()
    if (existing) {
      return { already: true, redeemed: false, points: Number(voucher.points), balance: await getBalance(ctx, visitor) }
    }
    let claim: { changes?: number } | null = null
    try {
      claim = await ctx.cloud.db.writeQuery(
        'UPDATE points_ops_vouchers SET used_count = used_count + 1 WHERE id = ? AND status = \'active\' AND (max_uses = 0 OR used_count < max_uses) AND (expires_at IS NULL OR expires_at > ?)',
        [voucher.id, ts]
      )
    } catch {
      // 测试内存库/旧运行时不支持该 SQL 时按记录状态回退（生产 SQLite/PG 走原子更新）
      const fresh = await ctx.cloud.db.table('points_ops_vouchers').where('id', voucher.id).first()
      const used = Number(fresh?.used_count ?? voucher.used_count)
      const maxUses = Number(fresh?.max_uses ?? voucher.max_uses)
      if (!fresh || fresh.status !== 'active' || (maxUses > 0 && used >= maxUses)) {
        claim = { changes: 0 }
      } else {
        await ctx.cloud.db.table('points_ops_vouchers').where('id', voucher.id).update({ used_count: used + 1 })
        claim = { changes: 1 }
      }
    }
    if ((claim?.changes ?? 0) === 0) {
      const fresh = await ctx.cloud.db.table('points_ops_vouchers').where('id', voucher.id).first()
      if (fresh && fresh.expires_at != null && Number(fresh.expires_at) <= ts) {
        throw new RedeemError('REDEEM_CODE_EXPIRED', 409, '兑换码已过期')
      }
      throw new RedeemError('REDEEM_CODE_EXHAUSTED', 409, '兑换码已被领完')
    }
    const res = await grantPoints(ctx, {
      visitor,
      amount: Number(voucher.points),
      reason: 'grant',
      bizType: 'redeem',
      bizId,
      memo: '兑换码充值',
    })
    return { already: res.already, redeemed: !res.already, points: Number(voucher.points), balance: res.balance }
  }

  // 兼容既有 env 兑换码（POINTS_REDEEM_ENABLED=1 才启用）
  if (!resolveRedeemEnabled(ctx)) throw new RedeemError('REDEEM_DISABLED', 404, '兑换码暂未启用')
  const conf = redeemCfg.codes.get(code) || redeemCfg.codes.get(normalized)
  if (!conf) throw new RedeemError('REDEEM_CODE_NOT_FOUND', 404, '兑换码无效或已禁用')

  const envKey = redeemCfg.codes.has(code) ? code : normalized
  const existing = await ctx.cloud.db
    .table('points_ledger')
    .where('visitor_id', visitor)
    .where('biz_type', 'redeem')
    .where('biz_id', envKey)
    .where('reason', 'grant')
    .first()
  if (existing) {
    return { already: true, redeemed: false, points: conf.points, balance: await getBalance(ctx, visitor) }
  }

  const ts = now()
  await ctx.cloud.db.writeQuery(
    'INSERT OR IGNORE INTO points_redeem_codes (code, points, max_uses, used_count, enabled, created_at) VALUES (?, ?, ?, ?, 1, ?)',
    [envKey, conf.points, conf.maxUses, 0, ts]
  )
  const claim = await ctx.cloud.db.writeQuery(
    'UPDATE points_redeem_codes SET used_count = used_count + 1 WHERE code = ? AND enabled = 1 AND (max_uses = 0 OR used_count < max_uses)',
    [envKey]
  )
  if ((claim?.changes ?? 0) === 0) throw new RedeemError('REDEEM_CODE_EXHAUSTED', 409, '兑换码已被领完')

  const res = await grantPoints(ctx, {
    visitor,
    amount: conf.points,
    reason: 'grant',
    bizType: 'redeem',
    bizId: envKey,
    memo: '兑换码充值',
  })
  return { already: res.already, redeemed: !res.already, points: conf.points, balance: res.balance }
}

// ---------- 下单频率限制（PAY-07 第 2 项） ----------

export class OrderRateLimitError extends Error {
  code = 'RATE_LIMITED'
  retryAfter: number
  constructor(retryAfter: number) {
    super('下单过于频繁，请稍后再试')
    this.name = 'OrderRateLimitError'
    this.retryAfter = retryAfter
  }
}

/**
 * 按访客统计窗口内订单数；超限抛 OrderRateLimitError（带 retryAfter 秒），不调用平台、不产生订单。
 * limit=0 关闭；窗口默认 60 分钟。并发 / 重复提交由数据库计数兜底，基本限制不可绕过。
 */
export async function checkOrderRateLimit(ctx: AdepContext, visitor: string): Promise<void> {
  const limit = resolveOrderRateLimit(ctx)
  if (!limit || !visitor) return
  const windowMs = resolveOrderRateWindowMinutes(ctx) * 60000
  const since = now() - windowMs
  const count = await ctx.cloud.db
    .table('points_orders')
    .where('visitor_id', visitor)
    .where('created_at', '>=', since)
    .count()
  if (count >= limit) throw new OrderRateLimitError(Math.ceil(windowMs / 1000))
}

// ---------- 待支付订单超时自动归位（PAY-07 第 1 项） ----------

/**
 * 惰性扫描本人超时 pending 订单：先向平台核验——已支付则按入账不误关；平台仍 pending 才本地 CAS 关闭；
 * 平台关闭/退款落终态；查单异常只记告警、不阻断列表。每轮上限 10 笔避免拖慢。
 * TTL=0 时直接跳过（不开启超时/倒计时）。
 */
export async function sweepExpiredOrders(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig | null,
  visitor: string
): Promise<{ scanned: number; closed: number }> {
  if (!visitor || !cfg) return { scanned: 0, closed: 0 }
  if (!resolveOrderTtlMinutes(ctx)) return { scanned: 0, closed: 0 }
  const nowTs = now()
  const rows = await ctx.cloud.db.table('points_orders').where('status', 'pending').get()
  const due = rows
    .filter((r) => r.visitor_id === visitor && r.expires_at != null && Number(r.expires_at) <= nowTs)
    .slice(0, 10)
  let closed = 0
  for (const local of due) {
    try {
      const res = await syncOrderWithPlatform(ctx, cfg, local)
      if (res.status === 'pending') {
        await closePendingOrder(ctx, String(local.id))
        closed += 1
      }
    } catch (error) {
      await alertPointsAnomaly(ctx, ALERT_TYPES.ORDER_SWEEP_FAILED, {
        orderId: String(local.id),
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return { scanned: due.length, closed }
}

// ---------- 退款逆向处理（PAY-07 第 5 项） ----------

export interface RevokeResult {
  revoked: boolean
  manual: boolean
  reason: string
  revokedAmount: number
  balance: number
}

/**
 * 已支付订单在后续查单/回调中变为 refunded 时的逆向处理：
 * - 未开启自动撤销（env `POINTS_REFUND_REVOKE_ENABLED=0`）：仅标记 refunded，转人工审核；
 * - 找到对应充值批次，仅撤销该批次「未消费剩余」；已消费部分绝不把余额扣成负数（差额不追扣，告警转人工）；
 * - 同订单退款冲正幂等（唯一流水键 + 订单状态 CAS），重复调用不重复扣/重复退款流水；
 * - 兼容无批次历史订单：标记人工审核，不误扣其他订单积分。
 */
export async function revokePaidOrderRefund(
  ctx: AdepContext,
  local: Record<string, unknown>
): Promise<RevokeResult> {
  const orderId = String(local.id ?? '')
  const visitor = String(local.visitor_id ?? '')
  const balance = await getBalance(ctx, visitor)
  const base: RevokeResult = { revoked: false, manual: false, reason: '', revokedAmount: 0, balance }

  if (!resolveRefundRevokeEnabled(ctx)) {
    await ctx.cloud.db.table('points_orders').where('id', orderId).update({ status: 'refunded', updated_at: now() })
    await alertPointsAnomaly(ctx, ALERT_TYPES.REFUND_CONSUMED_MANUAL, { orderId, reason: 'revoke_disabled' })
    return { ...base, manual: true, reason: 'revoke_disabled' }
  }

  // 幂等兜底：同订单已有 refund 冲正流水 → 直接返回 already_revoked，不重复扣 / 重复记账。
  if (await hasLedger(ctx, visitor, 'refund', 'order', orderId)) {
    return { ...base, manual: false, reason: 'already_revoked' }
  }

  const lot = (await ctx.cloud.db
    .table('points_lots')
    .where('visitor_id', visitor)
    .where('biz_type', 'order')
    .where('biz_id', orderId)
    .get())
    .filter((l) => Number(l.remaining) > 0)[0] ?? null

  if (!lot) {
    await ctx.cloud.db.table('points_orders').where('id', orderId).update({ status: 'refunded', updated_at: now() })
    await alertPointsAnomaly(ctx, ALERT_TYPES.REFUND_CONSUMED_MANUAL, { orderId, reason: 'no_lot' })
    return { ...base, manual: true, reason: 'no_lot' }
  }

  const amount = Number(lot.remaining)
  let revokedAmount = 0
  let partial = false
  await ctx.cloud.db.transaction(async (tx) => {
    const upd = await tx.writeQuery(
      'UPDATE points_accounts SET balance = balance - ?, updated_at = ? WHERE visitor_id = ? AND balance >= ?',
      [amount, now(), visitor, amount]
    )
    if ((upd?.changes ?? 0) === 0) {
      // 批次剩余 > 当前余额：已消费部分不追扣，余额扣到 0 为止，差额转人工。
      const acct = await tx.table('points_accounts').where('visitor_id', visitor).first()
      revokedAmount = Number(acct?.balance ?? 0)
      partial = revokedAmount < amount
      if (revokedAmount > 0) {
        await tx.writeQuery(
          'UPDATE points_accounts SET balance = 0, updated_at = ? WHERE visitor_id = ?',
          [now(), visitor]
        )
      }
    } else {
      revokedAmount = amount
    }
    const acct = await tx.table('points_accounts').where('visitor_id', visitor).first()
    const after = Number(acct?.balance ?? 0)
    await tx.table('points_ledger').insert({
      id: genId(),
      visitor_id: visitor,
      delta: -revokedAmount,
      reason: 'refund',
      order_id: orderId,
      biz_type: 'order',
      biz_id: orderId,
      memo: partial ? '订单退款撤销（部分已消费，差额转人工审核）' : '订单退款撤销未消费积分',
      balance_after: after,
      created_at: now(),
    })
    await tx.table('points_lots').where('id', String(lot.id)).update({ remaining: 0, status: 'revoked' })
    await tx.table('points_orders').where('id', orderId).where('status', 'paid').update({ status: 'refunded', updated_at: now() })
  })

  if (partial) {
    await alertPointsAnomaly(ctx, ALERT_TYPES.REFUND_CONSUMED_MANUAL, { orderId, reason: 'partial_consumed', revokedAmount, lotRemaining: amount })
  }
  return { revoked: true, manual: partial, reason: partial ? 'partial_consumed' : 'revoked', revokedAmount, balance: await getBalance(ctx, visitor) }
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
      case 'mp_follow':
      case 'mp_checkin':
        // 免费领积分（公众号关注 / 每日签到）计入累计赠送发放
        sums.grant += d
        break
      case 'expire': sums.expire += -d; break
      case 'admin_adjust': sums.adminAdjust += d; break
      default: break
    }
  }
  sums.count = rows.length
  sums.balance = await getBalance(ctx, visitor)
  return sums
}
