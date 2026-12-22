// PAY-11 每日资金对账与补单：平台项目支付订单 ↔ 本地 points_orders 比对，识别各类不一致；
// 受保护端点（secret 鉴权）提供手动重跑 / 单笔重查（recheck）/ 幂等补入账（credit）与只读报告。
// 口径：金额 / 归属 / 单号校验一律复用 PAY-07 helper，对账本身不自动补建订单、不绕过校验。
import { externalFetch, genId, jsonParseSafe, now, withTimeout } from './util'
import {
  PaymentGatewayError,
  assertPlatformOrderMatches,
  isPlatformPaid,
  platformFindOrder,
  resolvePaymentConfig,
  type PaymentRuntimeConfig,
  type PlatformOrder,
} from './payments'
import {
  alertPointsAnomaly,
  creditPaidOrder,
  findOrderById,
  getBalance,
  resolveNonNegativeInt,
  syncOrderWithPlatform,
} from './points'

// ---------- 配置解析（纯函数，云函数与单测共用） ----------

function envStr(ctx: AdepContext, key: string): string {
  const raw = ctx.env?.[key]
  return typeof raw === 'string' ? raw.trim() : ''
}

export interface ReconcileConfig {
  /** 受保护端点密钥；null = 未配置（端点 503 RECONCILE_NOT_CONFIGURED）。 */
  secret: string | null
  enabled: boolean
  lookbackHours: number
  lockTtlSeconds: number
  alertDedupeHours: number
  maxDiffs: number
}

/**
 * 对账配置：
 * - `POINTS_RECONCILE_SECRET`（fallback `POINTS_ADMIN_SECRET`）：端点密钥，两者都未配置 → 503；
 * - `POINTS_RECONCILE_ENABLED`：缺省 1，0 时 `/run` 返回 200 `{ok:true,skipped:true,reason:'disabled'}`，不执行不告警；
 * - `POINTS_RECONCILE_LOOKBACK_HOURS`：缺省 48，无 from/to/date/orderId 时的扫描窗口；
 * - `POINTS_RECONCILE_LOCK_TTL_SECONDS`：缺省 600，并发锁过期时间；
 * - `POINTS_RECONCILE_ALERT_DEDUPE_HOURS`：缺省 24，同一指纹窗口内不重复告警；
 * - `POINTS_RECONCILE_MAX_DIFFS`：缺省 200，响应 / 落库样例上限，summary 仍计全量。
 */
export function resolveReconcileConfig(ctx: AdepContext): ReconcileConfig {
  const secret = envStr(ctx, 'POINTS_RECONCILE_SECRET') || envStr(ctx, 'POINTS_ADMIN_SECRET')
  return {
    secret: secret || null,
    enabled: envStr(ctx, 'POINTS_RECONCILE_ENABLED') !== '0',
    lookbackHours: resolveNonNegativeInt(envStr(ctx, 'POINTS_RECONCILE_LOOKBACK_HOURS'), 48),
    lockTtlSeconds: resolveNonNegativeInt(envStr(ctx, 'POINTS_RECONCILE_LOCK_TTL_SECONDS'), 600),
    alertDedupeHours: resolveNonNegativeInt(envStr(ctx, 'POINTS_RECONCILE_ALERT_DEDUPE_HOURS'), 24),
    maxDiffs: resolveNonNegativeInt(envStr(ctx, 'POINTS_RECONCILE_MAX_DIFFS'), 200),
  }
}

// ---------- 错误类型 ----------

export class ReconcileError extends Error {
  status: number
  code: string
  constructor(code: string, status: number, message: string) {
    super(message)
    this.name = 'ReconcileError'
    this.code = code
    this.status = status
  }
}

// ---------- 范围解析 ----------

const DAY_MS = 86400000
const MAX_WINDOW_MS = 31 * DAY_MS

export interface ReconcileRunInput {
  date?: string
  from?: number | string
  to?: number | string
  orderId?: string
  platformOrderNo?: string
}

export interface ReconcileScope {
  from: number
  to: number
  orderId: string | null
  platformOrderNo: string | null
  date: string | null
}

function parseTs(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.floor(raw)
  const s = String(raw).trim()
  if (/^\d+$/.test(s)) return Number(s)
  const t = Date.parse(s)
  return Number.isFinite(t) ? t : null
}

/** `YYYY-MM-DD` → 北京时间（UTC+8）当日 `[00:00, 次日00:00)`。 */
function beijingDayBounds(dateStr: string): { from: number; to: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null
  const [y, m, d] = dateStr.split('-').map(Number)
  const from = Date.UTC(y, m - 1, d, 0, 0, 0) - 8 * 3600 * 1000
  return { from, to: from + DAY_MS }
}

/**
 * 解析对账范围：
 * - `date='YYYY-MM-DD'` 优先（北京日界）；`from`/`to` 支持毫秒或 ISO；`orderId`/`platformOrderNo` 单笔；
 * - 缺省窗口 = 现在往前 lookback 小时；窗口最大 31 天；非法参数 400 `RECONCILE_BAD_RANGE` / `RECONCILE_BAD_DATE` / `RECONCILE_RANGE_TOO_WIDE`。
 */
export function resolveScope(ctx: AdepContext, input: ReconcileRunInput, cfg: ReconcileConfig): ReconcileScope {
  const date = typeof input.date === 'string' ? input.date.trim() : ''
  const orderId = typeof input.orderId === 'string' ? input.orderId.trim() : ''
  const platformOrderNo = typeof input.platformOrderNo === 'string' ? input.platformOrderNo.trim() : ''

  if (date && (orderId || platformOrderNo)) {
    throw new ReconcileError('RECONCILE_BAD_RANGE', 400, 'date 与 orderId/platformOrderNo 不能同时指定')
  }
  if (orderId && platformOrderNo) {
    throw new ReconcileError('RECONCILE_BAD_RANGE', 400, 'orderId 与 platformOrderNo 不能同时指定')
  }

  let from: number | null = parseTs(input.from)
  let to: number | null = parseTs(input.to)
  if (input.from !== undefined && input.from !== null && input.from !== '' && from === null) {
    throw new ReconcileError('RECONCILE_BAD_RANGE', 400, 'from 时间参数非法（毫秒时间戳或 ISO 8601）')
  }
  if (input.to !== undefined && input.to !== null && input.to !== '' && to === null) {
    throw new ReconcileError('RECONCILE_BAD_RANGE', 400, 'to 时间参数非法（毫秒时间戳或 ISO 8601）')
  }

  if (date) {
    const bounds = beijingDayBounds(date)
    if (!bounds) throw new ReconcileError('RECONCILE_BAD_DATE', 400, 'date 必须为 YYYY-MM-DD')
    from = bounds.from
    to = bounds.to
  }

  const nowTs = now()
  if (from === null) from = nowTs - cfg.lookbackHours * 3600 * 1000
  if (to === null) to = nowTs
  if (from >= to) throw new ReconcileError('RECONCILE_BAD_RANGE', 400, '时间区间无效：from 必须早于 to')
  if (to - from > MAX_WINDOW_MS) {
    throw new ReconcileError('RECONCILE_RANGE_TOO_WIDE', 400, '对账窗口最大 31 天，请缩小范围')
  }

  return {
    from,
    to,
    orderId: orderId || null,
    platformOrderNo: platformOrderNo || null,
    date: date || null,
  }
}

// ---------- 并发锁（过期可抢占；finally 只释放 owner 匹配行） ----------

async function acquireLock(
  ctx: AdepContext,
  key: string,
  owner: string,
  ttlSeconds: number
): Promise<{ acquired: boolean }> {
  const db = ctx.cloud.db
  const ts = now()
  const expiresAt = ts + ttlSeconds * 1000
  const existing = await db.table('points_reconcile_locks').where('lock_key', key).first()
  if (!existing) {
    await db.table('points_reconcile_locks').insert({ lock_key: key, owner, expires_at: expiresAt, created_at: ts })
    return { acquired: true }
  }
  if (Number(existing.expires_at) > ts) {
    if (existing.owner !== owner) return { acquired: false }
    // 同 owner 续期
    await db.table('points_reconcile_locks').where('lock_key', key).where('owner', owner).update({ expires_at: expiresAt })
    return { acquired: true }
  }
  // 过期锁：抢占（条件 update 到本行）
  await db.table('points_reconcile_locks').where('lock_key', key).update({ owner, expires_at: expiresAt, created_at: ts })
  return { acquired: true }
}

async function releaseLock(ctx: AdepContext, key: string, owner: string): Promise<void> {
  await ctx.cloud.db.table('points_reconcile_locks').where('lock_key', key).where('owner', owner).delete()
}

// ---------- 数据拉取 ----------

const PAGE_SIZE = 500
const MAX_PAGES = 20

async function fetchPlatformOrders(ctx: AdepContext, cfg: PaymentRuntimeConfig, scope: ReconcileScope): Promise<PlatformOrder[]> {
  const orders: PlatformOrder[] = []
  let offset = 0
  for (let page = 0; page < MAX_PAGES; page++) {
    const params = new URLSearchParams()
    params.set('from', String(scope.from))
    params.set('to', String(scope.to))
    params.set('limit', String(PAGE_SIZE))
    params.set('offset', String(offset))
    const url = `${cfg.baseUrl}/api/v1/projects/${encodeURIComponent(cfg.projectId)}/payments/orders?${params.toString()}`
    let resp
    try {
      resp = await withTimeout(
        externalFetch(ctx, url, {
          method: 'GET',
          headers: { authorization: `Bearer ${cfg.apiKey}`, accept: 'application/json' },
        }),
        12000
      )
    } catch (error) {
      throw new PaymentGatewayError(
        error instanceof Error && error.message === 'TIMEOUT' ? '支付平台对账超时' : '无法连接支付平台',
        502,
        'RECONCILE_PLATFORM_ERROR'
      )
    }
    if (!resp.ok) {
      throw new PaymentGatewayError(`支付平台订单列表失败（HTTP ${resp.status}）`, 502, 'RECONCILE_PLATFORM_ERROR')
    }
    const data = (await resp.json()) as { orders?: PlatformOrder[]; total?: number }
    const pageOrders = data.orders ?? []
    orders.push(...pageOrders)
    const total = Number(data.total ?? orders.length)
    if (pageOrders.length === 0 || orders.length >= total) break
    offset += pageOrders.length
  }
  if (scope.orderId) {
    return orders.filter((o) => o.outTradeNo === scope.orderId || o.orderNo === scope.orderId)
  }
  if (scope.platformOrderNo) {
    return orders.filter((o) => o.orderNo === scope.platformOrderNo)
  }
  return orders
}

async function fetchLocalOrders(ctx: AdepContext, scope: ReconcileScope): Promise<Record<string, unknown>[]> {
  const db = ctx.cloud.db
  if (scope.orderId) {
    const row = await db.table('points_orders').where('id', scope.orderId).first()
    return row ? [row] : []
  }
  if (scope.platformOrderNo) {
    const row = await db.table('points_orders').where('platform_order_no', scope.platformOrderNo).first()
    return row ? [row] : []
  }
  return db.table('points_orders').where('created_at', '>=', scope.from).where('created_at', '<=', scope.to).get()
}

// ---------- 差异识别 ----------

export type DiffType =
  | 'platform_paid_local_missing'
  | 'pending_platform_paid'
  | 'amount_mismatch'
  | 'local_paid_platform_unpaid'
  | 'stale_pending'
  | 'refund_not_reversed'
  | 'local_refunded_platform_not_refunded'
  | 'platform_order_missing'
  | 'status_mismatch'

export interface ReconcileDiff {
  type: DiffType
  severity: 'warn' | 'error'
  orderId: string | null
  platformOrderNo: string | null
  fingerprint: string
  message: string
  detail: {
    local: Record<string, unknown> | null
    platform: Record<string, unknown> | null
  }
}

const PLATFORM_PAID = new Set(['paid', 'fulfilled'])
const PLATFORM_CLOSED = new Set(['closed', 'cancelled', 'expired'])

function buildDiff(
  type: DiffType,
  severity: 'warn' | 'error',
  local: Record<string, unknown> | null,
  remote: PlatformOrder | null,
  message: string
): ReconcileDiff {
  const orderId = local ? String(local.id ?? '') : null
  const platformOrderNo = local?.platform_order_no ? String(local.platform_order_no) : remote?.orderNo ?? null
  const fingerprint = `${type}:${orderId ?? platformOrderNo ?? remote?.outTradeNo ?? ''}`
  return {
    type,
    severity,
    orderId,
    platformOrderNo,
    fingerprint,
    message,
    detail: {
      local: local
        ? {
            id: local.id,
            status: local.status,
            amountFen: Number(local.amount_fen ?? 0),
            platformOrderNo: local.platform_order_no,
            channel: local.channel,
          }
        : null,
      platform: remote
        ? {
            orderNo: remote.orderNo,
            outTradeNo: remote.outTradeNo,
            status: remote.status,
            amountMinor: remote.amountMinor,
            channel: remote.channel,
          }
        : null,
    },
  }
}

function classify(local: Record<string, unknown> | null, remote: PlatformOrder | null): ReconcileDiff | null {
  if (local && remote) {
    const ls = String(local.status ?? 'pending')
    const rs = String(remote.status ?? '')
    const localAmount = Number(local.amount_fen ?? 0)
    const remoteAmount = Number(remote.amountMinor ?? 0)
    if (localAmount !== remoteAmount) {
      return buildDiff('amount_mismatch', 'error', local, remote, `金额不一致：本地 ${localAmount} 分，平台 ${remoteAmount} 分`)
    }
    if (ls === 'pending' && PLATFORM_PAID.has(rs)) {
      return buildDiff('pending_platform_paid', 'error', local, remote, '本地待支付，平台已支付/履约')
    }
    if (ls === 'paid' && PLATFORM_PAID.has(rs)) return null
    if (ls === 'paid' && (rs === 'pending' || PLATFORM_CLOSED.has(rs))) {
      return buildDiff('local_paid_platform_unpaid', 'error', local, remote, '本地已支付，平台未支付/已关闭')
    }
    if (ls === 'paid' && rs === 'refunded') {
      return buildDiff('refund_not_reversed', 'error', local, remote, '平台已退款，本地未冲正')
    }
    if (ls === 'refunded' && PLATFORM_PAID.has(rs)) {
      return buildDiff('local_refunded_platform_not_refunded', 'error', local, remote, '本地已退款，平台仍已支付/履约')
    }
    if (ls === 'pending' && (rs === 'pending' || PLATFORM_CLOSED.has(rs))) {
      return buildDiff('stale_pending', 'warn', local, remote, '本地待支付且平台未支付（可能超时待关单）')
    }
    if (ls === 'closed' && PLATFORM_PAID.has(rs)) {
      return buildDiff('status_mismatch', 'error', local, remote, '本地已关闭，平台已支付/履约')
    }
    // 终态一致：本地已关闭/已退款且平台同终态，属于正常对账结果，不能算差异。
    if (ls === 'closed' && PLATFORM_CLOSED.has(rs)) return null
    if (ls === 'refunded' && rs === 'refunded') return null
    return buildDiff('status_mismatch', 'error', local, remote, `状态不一致：本地 ${ls}，平台 ${rs}`)
  }
  if (remote && !local) {
    // 平台独有已支付/履约订单 → 本地漏单（不可自动补建，需人工核查）；平台独有未支付订单由单笔 recheck 复核，不在此告警。
    if (PLATFORM_PAID.has(remote.status)) {
      return buildDiff('platform_paid_local_missing', 'error', null, remote, '平台已支付/履约，本地无匹配订单')
    }
    return null
  }
  if (local && !remote) {
    return buildDiff('platform_order_missing', 'error', local, null, '本地订单在平台列表中无匹配（需按 outTradeNo 单笔核验）')
  }
  return null
}

/** 匹配键：优先本地 platform_order_no === platform.orderNo，否则 local.id === platform.outTradeNo。 */
export function computeDiffs(
  localOrders: Record<string, unknown>[],
  platformOrders: PlatformOrder[]
): ReconcileDiff[] {
  const localByOrderNo = new Map<string, Record<string, unknown>>()
  const localById = new Map<string, Record<string, unknown>>()
  for (const local of localOrders) {
    if (local.platform_order_no) localByOrderNo.set(String(local.platform_order_no), local)
    localById.set(String(local.id), local)
  }
  const matchedLocal = new Set<string>()
  const diffs: ReconcileDiff[] = []
  for (const remote of platformOrders) {
    const local = localByOrderNo.get(remote.orderNo) ?? localById.get(remote.outTradeNo) ?? null
    if (local) matchedLocal.add(String(local.id))
    const diff = classify(local, remote)
    if (diff) diffs.push(diff)
  }
  for (const local of localOrders) {
    if (!matchedLocal.has(String(local.id))) {
      const diff = classify(local, null)
      if (diff) diffs.push(diff)
    }
  }
  return diffs
}

// ---------- 告警去重 ----------

async function recordAlert(
  ctx: AdepContext,
  fingerprint: string,
  runId: string,
  detail: Record<string, unknown>
): Promise<boolean> {
  const db = ctx.cloud.db
  const cfg = resolveReconcileConfig(ctx)
  const existing = await db.table('points_reconcile_alerts').where('fingerprint', fingerprint).first()
  const within =
    existing && now() - Number(existing.last_alerted_at) < cfg.alertDedupeHours * 3600 * 1000
  if (within) return false
  await alertPointsAnomaly(ctx, detail.type ?? 'reconcile_diff', detail)
  const alertCount = (existing ? Number(existing.alert_count) : 0) + 1
  if (existing) {
    await db.table('points_reconcile_alerts').where('fingerprint', fingerprint).update({
      last_alerted_at: now(),
      last_run_id: runId,
      alert_count: alertCount,
    })
  } else {
    await db.table('points_reconcile_alerts').insert({
      fingerprint,
      last_alerted_at: now(),
      last_run_id: runId,
      alert_count: 1,
    })
  }
  return true
}

// ---------- 运行流程 ----------

export interface ReconcileSummary {
  platformCount: number
  localCount: number
  diffCount: number
  newDiffCount: number
  alertedCount: number
  diffTypes: Record<string, number>
  range: {
    from: number
    to: number
    orderId: string | null
    platformOrderNo: string | null
    date: string | null
  }
}

export interface RunRecord {
  id: string
  trigger: string
  scope: ReconcileScope | null
  status: 'ok' | 'diff' | 'error'
  startedAt: number
  finishedAt: number | null
  platformCount: number
  localCount: number
  diffCount: number
  newDiffCount: number
  alertedCount: number
  summary: ReconcileSummary | null
  error: string | null
}

export interface ReconcileReport {
  run: RunRecord
  summary: ReconcileSummary | null
  diffs: ReconcileDiff[]
  alertedCount: number
}

export interface ReconcileRunOutcome {
  skipped: boolean
  locked?: boolean
  disabled?: boolean
  reason?: string
  report?: ReconcileReport
}

/**
 * 执行一轮对账：取锁 → 拉平台/本地 → 计算 diffs → 写 run（无差异也写摘要）→ 按指纹去重告警 → 释放锁。
 * 平台拉取失败：写 run status=error + 告警（dedupe），抛出可映射为 502 `RECONCILE_PLATFORM_ERROR` 的错误。
 */
export async function runReconciliation(
  ctx: AdepContext,
  trigger: 'schedule' | 'manual',
  input: ReconcileRunInput = {}
): Promise<ReconcileRunOutcome> {
  const cfg = resolveReconcileConfig(ctx)
  if (!cfg.secret) throw new ReconcileError('RECONCILE_NOT_CONFIGURED', 503, '对账端点密钥未配置')
  if (!cfg.enabled) return { skipped: true, disabled: true, reason: 'disabled' }

  const resolved = resolvePaymentConfig(ctx)
  if (!resolved.config) {
    throw new ReconcileError('RECONCILE_PAYMENT_NOT_CONFIGURED', 503, '在线支付尚未配置，无法对账')
  }
  const scope = resolveScope(ctx, input, cfg)

  const lockKey = scope.orderId || scope.platformOrderNo ? `order:${scope.orderId ?? scope.platformOrderNo}` : 'daily'
  const owner = `run_${genId()}`
  const lock = await acquireLock(ctx, lockKey, owner, cfg.lockTtlSeconds)
  if (!lock.acquired) return { skipped: true, locked: true }

  const startedAt = now()
  const runId = genId()
  let platformCount = 0
  let localCount = 0
  let diffCount = 0
  let newDiffCount = 0
  let alertedCount = 0
  let status: 'ok' | 'diff' | 'error' = 'ok'
  let errorSummary: string | null = null
  let diffs: ReconcileDiff[] = []
  let summary: ReconcileSummary | null = null

  try {
    const platformOrders = await fetchPlatformOrders(ctx, resolved.config, scope)
    const localOrders = await fetchLocalOrders(ctx, scope)
    platformCount = platformOrders.length
    localCount = localOrders.length
    diffs = computeDiffs(localOrders, platformOrders)
    diffCount = diffs.length
    status = diffCount > 0 ? 'diff' : 'ok'

    for (const diff of diffs) {
      const alerted = await recordAlert(ctx, diff.fingerprint, runId, {
        type: 'reconcile_diff',
        fingerprint: diff.fingerprint,
        severity: diff.severity,
        orderId: diff.orderId,
        platformOrderNo: diff.platformOrderNo,
        message: diff.message,
      })
      if (alerted) {
        alertedCount += 1
        newDiffCount += 1
      }
    }

    const diffTypes: Record<string, number> = {}
    for (const diff of diffs) diffTypes[diff.type] = (diffTypes[diff.type] ?? 0) + 1
    summary = {
      platformCount,
      localCount,
      diffCount,
      newDiffCount,
      alertedCount,
      diffTypes,
      range: {
        from: scope.from,
        to: scope.to,
        orderId: scope.orderId,
        platformOrderNo: scope.platformOrderNo,
        date: scope.date,
      },
    }
  } catch (error) {
    status = 'error'
    errorSummary = error instanceof Error ? error.message : String(error)
    // 平台错误告警（遵循 dedupe）；不含 Key。
    await recordAlert(ctx, 'reconcile_platform_error', runId, {
      type: 'reconcile_platform_error',
      fingerprint: 'reconcile_platform_error',
      runId,
      message: errorSummary,
    }).catch(() => undefined)
    throw error
  } finally {
    const finishedAt = now()
    await ctx.cloud.db.table('points_reconcile_runs').insert({
      id: runId,
      trigger,
      scope_json: JSON.stringify(scope),
      status,
      started_at: startedAt,
      finished_at: finishedAt,
      platform_count: platformCount,
      local_count: localCount,
      diff_count: diffCount,
      new_diff_count: newDiffCount,
      alerted_count: alertedCount,
      summary_json: summary ? JSON.stringify(summary) : null,
      error: errorSummary,
    })
    const capped = diffs.slice(0, cfg.maxDiffs)
    for (const diff of capped) {
      await ctx.cloud.db.table('points_reconcile_diffs').insert({
        id: genId(),
        run_id: runId,
        type: diff.type,
        order_id: diff.orderId,
        platform_order_no: diff.platformOrderNo,
        severity: diff.severity,
        fingerprint: diff.fingerprint,
        message: diff.message,
        detail_json: JSON.stringify(diff.detail),
        created_at: now(),
      })
    }
    await releaseLock(ctx, lockKey, owner)
  }

  const run: RunRecord = {
    id: runId,
    trigger,
    scope,
    status,
    startedAt,
    finishedAt: now(),
    platformCount,
    localCount,
    diffCount,
    newDiffCount,
    alertedCount,
    summary,
    error: errorSummary,
  }
  return { skipped: false, report: { run, summary, diffs: diffs.slice(0, cfg.maxDiffs), alertedCount } }
}

// ---------- 单笔修复（recheck / credit） ----------

export interface RepairInput {
  orderId: string
  mode: 'recheck' | 'credit'
}

export interface RepairResult {
  mode: 'recheck' | 'credit'
  orderId: string
  beforeStatus: string
  afterStatus: string
  credited: boolean
  balance: number
  result: 'ok' | 'conflict' | 'error'
  already?: boolean
}

async function writeRepairAudit(
  ctx: AdepContext,
  rec: {
    orderId: string
    mode: 'recheck' | 'credit'
    beforeStatus: string
    afterStatus: string
    credited: number
    result: 'ok' | 'conflict' | 'error'
    detail: Record<string, unknown>
  }
): Promise<void> {
  await ctx.cloud.db.table('points_reconcile_repairs').insert({
    id: genId(),
    order_id: rec.orderId,
    mode: rec.mode,
    before_status: rec.beforeStatus,
    after_status: rec.afterStatus,
    credited: rec.credited,
    result: rec.result,
    detail_json: JSON.stringify(rec.detail),
    created_at: now(),
  })
}

/**
 * 单笔修复：
 * - `recheck`：复用 syncOrderWithPlatform——平台已付幂等入账、pending 按 TTL、refunded 触发冲正、closed 关单；金额/归属校验不绕过；
 * - `credit`：仅本地 pending 且平台 paid/fulfilled 才补入账；先单笔查单 + assertPlatformOrderMatches 校验；
 *   本地已 paid 幂等返回 `already:true`；平台未付 409 `RECONCILE_NOT_PAID`；金额/单号不一致 409 不补入账。
 * 每次修复写 `points_reconcile_repairs` 审计；`repair:<orderId>` 锁防并发。
 */
export async function repairOrder(ctx: AdepContext, input: RepairInput): Promise<RepairResult> {
  const cfg = resolveReconcileConfig(ctx)
  if (!cfg.secret) throw new ReconcileError('RECONCILE_NOT_CONFIGURED', 503, '对账端点密钥未配置')

  const orderId = String(input.orderId ?? '').trim()
  const mode: 'recheck' | 'credit' = input.mode === 'credit' ? 'credit' : 'recheck'
  if (!orderId) throw new ReconcileError('RECONCILE_ORDER_NOT_FOUND', 404, '订单不存在')

  const local = await findOrderById(ctx, orderId)
  if (!local) throw new ReconcileError('RECONCILE_ORDER_NOT_FOUND', 404, '订单不存在')

  const resolved = resolvePaymentConfig(ctx)
  if (!resolved.config) {
    throw new ReconcileError('RECONCILE_PAYMENT_NOT_CONFIGURED', 503, '在线支付尚未配置，无法修复')
  }

  const lockKey = `repair:${orderId}`
  const owner = `repair_${genId()}`
  const lock = await acquireLock(ctx, lockKey, owner, cfg.lockTtlSeconds)
  if (!lock.acquired) throw new ReconcileError('RECONCILE_LOCKED', 409, '该订单正在被另一修复任务处理')

  const beforeStatus = String(local.status ?? 'pending')
  let afterStatus = beforeStatus
  let credited = false
  let balance = 0
  let result: 'ok' | 'conflict' | 'error' = 'ok'
  let detail: Record<string, unknown> = {}
  let already = false

  try {
    if (mode === 'recheck') {
      const res = await syncOrderWithPlatform(ctx, resolved.config, local)
      afterStatus = res.status
      credited = res.credited
      balance = res.balance
      detail = { paid: res.paid, closed: res.closed }
    } else {
      if (beforeStatus === 'paid') {
        already = true
        afterStatus = 'paid'
        balance = await getBalance(ctx, String(local.visitor_id))
        detail = { already: true }
      } else {
        const remote = await platformFindOrder(ctx, resolved.config, orderId, { refresh: true })
        if (!remote || !isPlatformPaid(remote)) {
          throw new ReconcileError('RECONCILE_NOT_PAID', 409, '平台订单尚未支付，不能补入账')
        }
        // 校验 outTradeNo / 项目 / 金额 / 平台单号；不一致抛 PaymentGatewayError（409 PAYMENT_VERIFY_FAILED）。
        const res = await creditPaidOrder(ctx, local, remote, resolved.config)
        credited = res.credited
        balance = res.balance
        const fresh = await findOrderById(ctx, orderId)
        afterStatus = fresh ? String(fresh.status) : 'paid'
        if (!credited && afterStatus === 'paid') already = true
        detail = { amountMinor: remote.amountMinor, orderNo: remote.orderNo }
      }
    }
  } catch (error) {
    result = 'error'
    afterStatus = beforeStatus
    detail = { error: error instanceof Error ? error.message : String(error) }
    await writeRepairAudit(ctx, { orderId, mode, beforeStatus, afterStatus, credited: 0, result, detail })
    await releaseLock(ctx, lockKey, owner)
    if (error instanceof ReconcileError) throw error
    if (error instanceof PaymentGatewayError) {
      throw new ReconcileError(error.code, error.status === 409 ? 409 : 502, error.message)
    }
    throw new ReconcileError('RECONCILE_REPAIR_FAILED', 502, '修复失败，请稍后重试')
  }

  await writeRepairAudit(ctx, {
    orderId,
    mode,
    beforeStatus,
    afterStatus,
    credited: credited ? 1 : 0,
    result,
    detail,
  })
  await releaseLock(ctx, lockKey, owner)
  return { mode, orderId, beforeStatus, afterStatus, credited, balance, result, already }
}

// ---------- 只读报告 ----------

function runView(row: Record<string, unknown>): RunRecord {
  return {
    id: String(row.id ?? ''),
    trigger: String(row.trigger ?? 'manual'),
    scope: jsonParseSafe<ReconcileScope | null>(row.scope_json ?? null, null),
    status: (String(row.status ?? 'ok') as RunRecord['status']),
    startedAt: Number(row.started_at ?? 0),
    finishedAt: row.finished_at == null ? null : Number(row.finished_at),
    platformCount: Number(row.platform_count ?? 0),
    localCount: Number(row.local_count ?? 0),
    diffCount: Number(row.diff_count ?? 0),
    newDiffCount: Number(row.new_diff_count ?? 0),
    alertedCount: Number(row.alerted_count ?? 0),
    summary: jsonParseSafe<ReconcileSummary | null>(row.summary_json ?? null, null),
    error: row.error ? String(row.error) : null,
  }
}

function diffView(row: Record<string, unknown>): ReconcileDiff {
  return {
    type: String(row.type ?? 'status_mismatch') as DiffType,
    severity: row.severity === 'warn' ? 'warn' : 'error',
    orderId: row.order_id ? String(row.order_id) : null,
    platformOrderNo: row.platform_order_no ? String(row.platform_order_no) : null,
    fingerprint: String(row.fingerprint ?? ''),
    message: row.message ? String(row.message) : '',
    detail: jsonParseSafe(row.detail_json ?? '{}', { local: null, platform: null }),
  }
}

function clampInt(value: unknown, fallback: number, max: number): number {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n)) return fallback
  return Math.min(Math.max(n, 0), max)
}

export async function listRuns(
  ctx: AdepContext,
  filter: { limit?: number; offset?: number } = {}
): Promise<{ items: RunRecord[]; total: number; limit: number; offset: number }> {
  const limit = clampInt(filter.limit, 20, 100)
  const offset = clampInt(filter.offset, 0, 100000)
  const total = await ctx.cloud.db.table('points_reconcile_runs').count()
  const rows = await ctx.cloud.db
    .table('points_reconcile_runs')
    .orderBy('started_at', 'desc')
    .limit(limit)
    .offset(offset)
    .get()
  return { items: rows.map(runView), total, limit, offset }
}

export async function latestRun(ctx: AdepContext): Promise<RunRecord | null> {
  const row = await ctx.cloud.db
    .table('points_reconcile_runs')
    .orderBy('started_at', 'desc')
    .first()
  return row ? runView(row) : null
}

export async function getRunWithDiffs(
  ctx: AdepContext,
  runId: string,
  maxDiffs: number
): Promise<{ run: RunRecord; diffs: ReconcileDiff[] } | null> {
  const run = await ctx.cloud.db.table('points_reconcile_runs').where('id', runId).first()
  if (!run) return null
  const diffRows = await ctx.cloud.db
    .table('points_reconcile_diffs')
    .where('run_id', runId)
    .limit(maxDiffs)
    .get()
  return { run: runView(run), diffs: diffRows.map(diffView) }
}

// ---------- 鉴权（常量时间比较；不打印密钥） ----------

/** 期望密钥是否已配置。 */
export function reconcileSecretConfigured(ctx: AdepContext): boolean {
  return resolveReconcileConfig(ctx).secret !== null
}

/**
 * 校验提供的 secret 与期望常量时间一致；长度不等即拒绝（不回显、不打印）。
 * 注意：调用方须先按 reconcileSecretConfigured 处理 503，未配置时本函数返回 false。
 */
export function reconcileSecretMatches(ctx: AdepContext, provided: string): boolean {
  const expected = resolveReconcileConfig(ctx).secret
  if (!expected) return false
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(provided, 'utf8')
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i]
  return diff === 0
}
