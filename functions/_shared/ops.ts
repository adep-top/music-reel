// PAY-14 运营后台共享逻辑：兑换码批量生成（仅存哈希）、人工发放（幂等业务键）、积分看板、审计。
// 鉴权：仅认 `x-ops-secret`（env POINTS_OPS_SECRET，fallback POINTS_RECONCILE_SECRET / POINTS_ADMIN_SECRET），
// 常量时间比较；不接受 x-visitor-id / 账号会话替代；响应 no-store，密钥与兑换码明文不写日志/审计。
import { genId, now } from './util'
import { getBalance, grantPoints, ledgerView, orderView } from './points'
import {
  VOUCHER_MAX_BATCH,
  genVoucherCode,
  hashVoucherCode,
  maskVoucherCode,
  voucherDto,
} from './voucher'

export class OpsError extends Error {
  code: string
  status: number
  constructor(code: string, status: number, message: string) {
    super(message)
    this.name = 'OpsError'
    this.code = code
    this.status = status
  }
}

function envStr(ctx: AdepContext, key: string): string {
  const raw = ctx.env?.[key]
  return typeof raw === 'string' ? raw.trim() : ''
}

export function resolveOpsSecret(ctx: AdepContext): string {
  return envStr(ctx, 'POINTS_OPS_SECRET') || envStr(ctx, 'POINTS_RECONCILE_SECRET') || envStr(ctx, 'POINTS_ADMIN_SECRET')
}

export function opsSecretConfigured(ctx: AdepContext): boolean {
  return resolveOpsSecret(ctx).length > 0
}

/** 常量时间字符串比较（长度不同也做完整比较，避免按长度提前返回的时序差异）。 */
export function opsSecretMatches(ctx: AdepContext, provided: string): boolean {
  const expected = resolveOpsSecret(ctx)
  if (!expected || typeof provided !== 'string') return false
  const a = new TextEncoder().encode(expected)
  const b = new TextEncoder().encode(provided)
  const len = Math.max(a.length, b.length)
  let diff = a.length ^ b.length
  for (let i = 0; i < len; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return diff === 0
}

export function actorFrom(ctx: AdepContext): string {
  const raw = ctx.headers?.['x-ops-actor']
  const v = Array.isArray(raw) ? raw[0] : raw
  let text = typeof v === 'string' ? v.trim() : ''
  try { if (/%/.test(text)) text = decodeURIComponent(text) } catch { /* 保留原值并清洗 */ }
  const s = text.replace(/[^\w\u4e00-\u9fa5.-]/g, '').slice(0, 32)
  return s || 'ops-admin'
}

export function validateOwner(owner: unknown): string {
  const s = typeof owner === 'string' ? owner.trim() : ''
  if (!/^(v_[A-Za-z0-9_]{6,64}|adep_user_[A-Za-z0-9_-]{1,64})$/.test(s)) {
    throw new OpsError('OPS_BAD_OWNER', 400, '归属标识格式无效（应为访客 v_... 或平台账号 adep_user_<id>）')
  }
  return s
}

function cleanText(raw: unknown, max = 200): string {
  return typeof raw === 'string' ? raw.trim().slice(0, max) : ''
}

async function appendAudit(
  ctx: AdepContext,
  input: { actor: string; action: string; target: string; detail: Record<string, unknown> }
): Promise<{ id: string; createdAt: number }> {
  const id = genId()
  const ts = now()
  await ctx.cloud.db.table('points_ops_audit').insert({
    id,
    actor: input.actor,
    action: input.action,
    target: input.target,
    detail: JSON.stringify(input.detail),
    created_at: ts,
  })
  return { id, createdAt: ts }
}

export interface CreateVoucherBatchInput {
  points: number
  count: number
  maxUses?: number
  expiresAt?: number | null
  note?: string
}

/** 批量生成兑换码：明文只在本次响应返回一次；DB 只存 sha256 哈希 + 掩码；审计只记掩码。 */
export async function createVoucherBatch(ctx: AdepContext, input: CreateVoucherBatchInput, actor: string) {
  const points = Math.floor(Number(input.points))
  const count = Math.floor(Number(input.count))
  const maxUses = input.maxUses === undefined ? 1 : Math.floor(Number(input.maxUses))
  if (!Number.isFinite(points) || points < 1 || points > 100000) throw new OpsError('OPS_BAD_POINTS', 400, '积分数需为 1~100000 的整数')
  if (!Number.isFinite(count) || count < 1 || count > VOUCHER_MAX_BATCH) throw new OpsError('OPS_BAD_COUNT', 400, `单批数量需为 1~${VOUCHER_MAX_BATCH}`)
  if (!Number.isFinite(maxUses) || maxUses < 0 || maxUses > 1000) throw new OpsError('OPS_BAD_MAX_USES', 400, '可用次数需为 0~1000（0 表示不限次数）')
  let expiresAt: number | null = null
  if (input.expiresAt !== undefined && input.expiresAt !== null && input.expiresAt !== ('' as unknown)) {
    const t = typeof input.expiresAt === 'number' ? input.expiresAt : Date.parse(String(input.expiresAt))
    if (!Number.isFinite(t)) throw new OpsError('OPS_BAD_EXPIRES', 400, '过期时间格式无效')
    if (t <= now()) throw new OpsError('OPS_BAD_EXPIRES', 400, '过期时间必须晚于当前时间')
    expiresAt = Math.floor(t)
  }
  const note = cleanText(input.note)
  const ts = now()
  const batchId = genId()
  const rows: Record<string, unknown>[] = []
  const codes: string[] = []
  for (let i = 0; i < count; i++) {
    let inserted = false
    for (let attempt = 0; attempt < 6 && !inserted; attempt++) {
      const code = genVoucherCode()
      const hash = await hashVoucherCode(code)
      const row = {
        id: genId(),
        code_hash: hash,
        code_mask: maskVoucherCode(code),
        points,
        max_uses: maxUses,
        used_count: 0,
        status: 'active',
        note: note || null,
        batch_id: batchId,
        expires_at: expiresAt,
        created_by: actor,
        created_at: ts,
        disabled_at: null,
      }
      try {
        await ctx.cloud.db.table('points_ops_vouchers').insert(row)
        rows.push(row)
        codes.push(code)
        inserted = true
      } catch {
        // 极低概率哈希碰撞 / 唯一键冲突：重新生成
      }
    }
    if (!inserted) throw new OpsError('OPS_VOUCHER_CONFLICT', 409, '兑换码生成冲突，请重试')
  }
  const audit = await appendAudit(ctx, {
    actor,
    action: 'voucher_create',
    target: batchId,
    detail: { batchId, count, points, maxUses, expiresAt, note, masks: rows.map((r) => r.code_mask) },
  })
  return {
    batchId,
    count,
    points,
    maxUses,
    expiresAt,
    note,
    codes, // 明文仅本次返回，不落库/不写审计
    vouchers: rows.map((r) => voucherDto(r)),
    auditId: audit.id,
    createdAt: ts,
  }
}

export async function listVouchers(ctx: AdepContext, limit = 100) {
  const lim = Math.max(1, Math.min(200, Math.floor(Number(limit) || 100)))
  const rows = await ctx.cloud.db.table('points_ops_vouchers').limit(500).get()
  return rows
    .map((r) => voucherDto(r))
    .sort((a, b) => Number(b.createdAt) - Number(a.createdAt))
    .slice(0, lim)
}

/** 启用 / 禁用兑换码（幂等；变更成功才写审计，重复同状态不重复审计）。 */
export async function setVoucherStatus(ctx: AdepContext, id: string, status: string, actor: string) {
  if (status !== 'active' && status !== 'disabled') throw new OpsError('OPS_BAD_STATUS', 400, '状态仅支持 active / disabled')
  if (!id) throw new OpsError('OPS_BAD_ID', 400, '兑换码 id 不能为空')
  const row = await ctx.cloud.db.table('points_ops_vouchers').where('id', id).first()
  if (!row) throw new OpsError('OPS_VOUCHER_NOT_FOUND', 404, '兑换码不存在')
  if (row.status === status) {
    return { changed: false, voucher: voucherDto(row), auditId: null }
  }
  const ts = now()
  await ctx.cloud.db
    .table('points_ops_vouchers')
    .where('id', id)
    .update({ status, disabled_at: status === 'disabled' ? ts : null })
  const fresh = await ctx.cloud.db.table('points_ops_vouchers').where('id', id).first()
  const audit = await appendAudit(ctx, {
    actor,
    action: status === 'disabled' ? 'voucher_disable' : 'voucher_enable',
    target: id,
    detail: { voucherId: id, codeMask: row.code_mask, from: row.status, to: status },
  })
  return { changed: true, voucher: voucherDto(fresh || row), auditId: audit.id }
}

/** 人工发放积分：幂等业务键 requestId（全局唯一，重复提交同 owner 返回 already、不同 owner 409）。 */
export async function manualGrant(
  ctx: AdepContext,
  input: { owner: string; points: number; requestId: string; note?: string },
  actor: string
) {
  const owner = validateOwner(input.owner)
  const points = Math.floor(Number(input.points))
  if (!Number.isFinite(points) || points < 1 || points > 100000) throw new OpsError('OPS_BAD_POINTS', 400, '积分数需为 1~100000 的整数')
  const requestId = typeof input.requestId === 'string' ? input.requestId.trim() : ''
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) throw new OpsError('OPS_BAD_REQUEST_ID', 400, '幂等请求号需为 8~64 位字母/数字/-/_')
  const note = cleanText(input.note)

  const existing = await ctx.cloud.db
    .table('points_ledger')
    .where('biz_type', 'ops_grant')
    .where('biz_id', requestId)
    .where('reason', 'grant')
    .first()
  if (existing) {
    if (existing.visitor_id !== owner) throw new OpsError('OPS_GRANT_CONFLICT', 409, '该幂等请求号已用于其他归属的发放，请更换请求号')
    return {
      granted: false,
      already: true,
      owner,
      points: Number(existing.delta ?? points),
      balance: await getBalance(ctx, owner),
      requestId,
      ledgerId: existing.id || null,
      auditId: null,
    }
  }

  const res = await grantPoints(ctx, {
    visitor: owner,
    amount: points,
    reason: 'grant',
    bizType: 'ops_grant',
    bizId: requestId,
    memo: note ? `运营人工发放：${note}` : '运营人工发放',
  })
  const ledger = await ctx.cloud.db
    .table('points_ledger')
    .where('visitor_id', owner)
    .where('biz_type', 'ops_grant')
    .where('biz_id', requestId)
    .where('reason', 'grant')
    .first()
  const audit = res.already
    ? null
    : await appendAudit(ctx, {
        actor,
        action: 'manual_grant',
        target: owner,
        detail: { owner, points, requestId, note, balanceAfter: res.balance },
      })
  return {
    granted: res.granted,
    already: res.already,
    owner,
    points,
    balance: res.balance,
    requestId,
    ledgerId: ledger?.id || null,
    auditId: audit?.id || null,
  }
}

export async function listAudit(ctx: AdepContext, limit = 50) {
  const lim = Math.max(1, Math.min(200, Math.floor(Number(limit) || 50)))
  const rows = await ctx.cloud.db.table('points_ops_audit').limit(500).get()
  return rows
    .sort((a, b) => Number(b.created_at ?? 0) - Number(a.created_at ?? 0))
    .slice(0, lim)
    .map((r) => {
      let detail: unknown = null
      try { detail = typeof r.detail === 'string' && r.detail ? JSON.parse(r.detail) : null } catch { detail = null }
      return {
        id: String(r.id),
        actor: String(r.actor || ''),
        action: String(r.action || ''),
        target: String(r.target || ''),
        detail,
        createdAt: Number(r.created_at ?? 0),
      }
    })
}

function dayKey(ts: number): string {
  const d = new Date(ts + 8 * 3600 * 1000) // 北京时间日界
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

/** 积分看板：汇总 + 日趋势 + 最近流水/订单/兑换码/审计 + 可选单归属查询。 */
export async function getOpsDashboard(ctx: AdepContext, opts: { days?: number; owner?: string } = {}) {
  const days = Math.max(1, Math.min(90, Math.floor(Number(opts.days) || 30)))
  const ts = now()
  const since = ts - days * 86400 * 1000

  const accounts = await ctx.cloud.db.table('points_accounts').limit(5000).get()
  const totalBalance = accounts.reduce((s, r) => s + Number(r.balance ?? 0), 0)

  const ledgerRows = await ctx.cloud.db.table('points_ledger').limit(10000).get()
  const periodLedger = ledgerRows.filter((r) => Number(r.created_at ?? 0) >= since)
  let issuedPoints = 0
  let deductedPoints = 0
  let refundedPoints = 0
  let netPoints = 0
  const dailyMap = new Map<string, { date: string; issued: number; deducted: number; refunded: number; net: number }>()
  for (let i = days - 1; i >= 0; i--) {
    const k = dayKey(ts - i * 86400 * 1000)
    if (!dailyMap.has(k)) dailyMap.set(k, { date: k, issued: 0, deducted: 0, refunded: 0, net: 0 })
  }
  for (const r of periodLedger) {
    const delta = Number(r.delta ?? 0)
    const k = dayKey(Number(r.created_at ?? 0))
    const d = dailyMap.get(k)
    if (delta > 0) issuedPoints += delta
    else if (delta < 0) deductedPoints += -delta
    if (r.reason === 'refund') refundedPoints += Math.abs(delta)
    netPoints += delta
    if (d) {
      if (delta > 0) d.issued += delta
      else if (delta < 0) d.deducted += -delta
      if (r.reason === 'refund') d.refunded += Math.abs(delta)
      d.net += delta
    }
  }

  const orderRows = await ctx.cloud.db.table('points_orders').limit(5000).get()
  const paidOrders = orderRows.filter((r) => r.status === 'paid' || r.status === 'refunded' || r.paid_at)
  const paidInPeriod = paidOrders.filter((r) => Number(r.paid_at ?? r.created_at ?? 0) >= since)
  const ordersPaidCount = paidOrders.length
  const ordersPaidAmountFen = paidOrders.reduce((s, r) => s + Number(r.amount_fen ?? 0), 0)
  const periodPaidCount = paidInPeriod.length
  const periodPaidAmountFen = paidInPeriod.reduce((s, r) => s + Number(r.amount_fen ?? 0), 0)

  const paidAccounts = new Set(paidOrders.map((r) => String(r.visitor_id ?? '')).filter(Boolean)).size
  const avgOrderAmountFen = ordersPaidCount > 0 ? Math.round(ordersPaidAmountFen / ordersPaidCount) : 0
  const pendingOrders = orderRows.filter((r) => r.status === 'pending').length
  const expiredPoints = periodLedger.filter((r) => r.reason === 'expire').reduce((s, r) => s + Math.abs(Number(r.delta ?? 0)), 0)

  let latestReconcile: Record<string, unknown> | null = null
  try {
    const runs = await ctx.cloud.db.table('points_reconcile_runs').orderBy('started_at', 'desc').limit(1).get()
    const run = runs?.[0]
    if (run) {
      latestReconcile = {
        runId: String(run.id ?? ''),
        status: String(run.status ?? ''),
        diffCount: Number(run.diff_count ?? 0),
        newDiffCount: Number(run.new_diff_count ?? 0),
        alertedCount: Number(run.alerted_count ?? 0),
        startedAt: Number(run.started_at ?? 0),
        finishedAt: run.finished_at ? Number(run.finished_at) : null,
      }
    }
  } catch { /* 对账表不存在或暂不可读时不阻断看板 */ }

  const vouchers = await listVouchers(ctx, 100)
  const activeVouchers = vouchers.filter((v) => v.effectiveStatus === 'active').length
  const redeemedUses = vouchers.reduce((s, v) => s + Number(v.usedCount ?? 0), 0)

  const recentLedger = [...ledgerRows]
    .sort((a, b) => Number(b.created_at ?? 0) - Number(a.created_at ?? 0))
    .slice(0, 20)
    .map((r) => ({ ...ledgerView(r), owner: String(r.visitor_id ?? '') }))

  const recentOrders = [...orderRows]
    .sort((a, b) => Number(b.created_at ?? 0) - Number(a.created_at ?? 0))
    .slice(0, 20)
    .map((r) => ({ ...orderView(r), owner: String(r.visitor_id ?? '') }))

  let ownerInfo: Record<string, unknown> | null = null
  if (opts.owner) {
    const owner = validateOwner(opts.owner)
    const balance = await getBalance(ctx, owner)
    const ownerLedger = ledgerRows
      .filter((r) => r.visitor_id === owner)
      .sort((a, b) => Number(b.created_at ?? 0) - Number(a.created_at ?? 0))
      .slice(0, 20)
      .map((r) => ledgerView(r))
    const ownerOrders = orderRows
      .filter((r) => r.visitor_id === owner)
      .sort((a, b) => Number(b.created_at ?? 0) - Number(a.created_at ?? 0))
      .slice(0, 10)
      .map((r) => orderView(r))
    const ownerVouchers = ledgerRows
      .filter((r) => r.visitor_id === owner && r.biz_type === 'redeem' && r.reason === 'grant')
      .sort((a, b) => Number(b.created_at ?? 0) - Number(a.created_at ?? 0))
      .slice(0, 10)
      .map((r) => ({ id: r.id, delta: Number(r.delta ?? 0), memo: r.memo || '', bizId: r.biz_id || '', createdAt: Number(r.created_at ?? 0) }))
    ownerInfo = { owner, balance, ledger: ownerLedger, orders: ownerOrders, voucherRedemptions: ownerVouchers }
  }

  const audit = await listAudit(ctx, 30)
  return {
    generatedAt: ts,
    range: { days, since },
    summary: {
      accounts: accounts.length,
      totalBalance,
      issuedPoints,
      deductedPoints,
      refundedPoints,
      netPoints,
      ordersPaidCount,
      ordersPaidAmountFen,
      paidAccounts,
      avgOrderAmountFen,
      pendingOrders,
      expiredPoints,
      periodPaidCount,
      periodPaidAmountFen,
      activeVouchers,
      redeemedUses,
      latestReconcile,
    },
    daily: [...dailyMap.values()],
    recentLedger,
    recentOrders,
    vouchers,
    audit,
    owner: ownerInfo,
  }
}
