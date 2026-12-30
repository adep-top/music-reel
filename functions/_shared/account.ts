// PAY-09 账号登录绑定与资产归并：平台换票 / 归属合并 / 本地资产迁移 / 绑定与审计。
// 安全口径：
//  - 项目 Key 只从服务端 ctx.env 读取并出现在平台请求 Authorization 头，绝不下发前端、不写日志、不进响应；
//  - 冲突（游客已绑其他账号 / 账号间互并）拒绝并写审计，不调平台合并、不改本地数据、不发会话 token；
//  - 平台合并失败时不落绑定、不发会话；本地迁移在事务内完成，唯一约束冲突可重复执行；
//  - 审计不记录明文 token / code / Key / 邮箱等敏感信息。
import { externalFetch, genId, now, withTimeout } from './util'
import { hashToken, genSessionToken, type AccountSessionRow } from './identity'

// ---------- 配置解析（复用支付 env，允许 ADEP_ACCOUNT_* 覆盖；生产无需新增 env） ----------

export interface AccountRuntimeConfig {
  baseUrl: string
  projectId: string
  apiKey: string
  /** 登录回调允许的 origin（开放重定向防护）。 */
  redirectOrigin: string
  /** 会话有效期（天）。 */
  sessionDays: number
}

function envOf(ctx: AdepContext, key: string): string {
  const raw = ctx.env?.[key]
  return typeof raw === 'string' ? raw.trim() : ''
}

function resolveNonNegativeInt(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === '') return fallback
  const n = Math.floor(Number(raw))
  if (!Number.isFinite(n) || n < 0) return fallback
  return n
}

export function resolveAccountConfig(ctx: AdepContext): { config: AccountRuntimeConfig | null; missing: string[] } {
  const projectId = envOf(ctx, 'ADEP_ACCOUNT_PROJECT_ID') || envOf(ctx, 'ADEP_PAYMENT_PROJECT_ID')
  const apiKey = envOf(ctx, 'ADEP_ACCOUNT_API_KEY') || envOf(ctx, 'ADEP_PAYMENT_API_KEY')
  const missing: string[] = []
  if (!projectId) missing.push('PROJECT_ID')
  if (!apiKey) missing.push('API_KEY')
  if (missing.length) return { config: null, missing }
  return {
    config: {
      baseUrl: (envOf(ctx, 'ADEP_ACCOUNT_BASE_URL') || envOf(ctx, 'ADEP_PAYMENT_BASE_URL') || 'https://adep.top').replace(/\/+$/, ''),
      projectId,
      apiKey,
      redirectOrigin: (envOf(ctx, 'ADEP_ACCOUNT_REDIRECT_ORIGIN') || envOf(ctx, 'APP_PUBLIC_URL') || 'https://music-reel.adep.top').replace(/\/+$/, ''),
      sessionDays: resolveNonNegativeInt(envOf(ctx, 'ACCOUNT_SESSION_DAYS'), 30),
    },
    missing: [],
  }
}

/** 账号能力是否已配置（前端据此决定是否展示登录入口；缺配置 fail loud，不伪造登录态）。 */
export function accountConfigured(ctx: AdepContext): boolean {
  return resolveAccountConfig(ctx).config !== null
}

// ---------- 平台微信登录能力探测（复用既有公开状态端点，缓存 5 分钟） ----------

const WECHAT_CAP_TTL_MS = 5 * 60 * 1000
const WECHAT_CAP_TIMEOUT_MS = 2500
const wechatCapCache = new Map<string, { value: boolean; expiresAt: number }>()
/** 同一 baseUrl 的并发探测合并为一次（避免 me 并发把公开端点打爆）。 */
const wechatCapInflight = new Map<string, Promise<boolean>>()

/** 环境开关 ACCOUNT_WECHAT_LOGIN：off/false/0/disabled 强制关闭微信入口；on/true/1 强制开启；空=按平台能力探测。 */
function explicitWechatSwitch(ctx: AdepContext): boolean | null {
  const raw = envOf(ctx, 'ACCOUNT_WECHAT_LOGIN').toLowerCase()
  if (raw === '') return null
  if (raw === '0' || raw === 'false' || raw === 'off' || raw === 'disabled' || raw === 'no') return false
  if (raw === '1' || raw === 'true' || raw === 'on' || raw === 'enabled' || raw === 'yes') return true
  return null
}

async function probeWechatEndpoint(
  ctx: AdepContext,
  cfg: AccountRuntimeConfig,
  path: string,
  field: 'enabled' | 'wechatOpenEnabled',
): Promise<boolean> {
  try {
    const resp = await withTimeout(
      externalFetch(ctx, `${cfg.baseUrl}${path}`, {
        method: 'GET',
        headers: { accept: 'application/json' },
      }),
      WECHAT_CAP_TIMEOUT_MS,
    )
    if (!resp.ok) return false
    const data = (await resp.json()) as Record<string, unknown>
    return data?.[field] === true
  } catch {
    // 单个端点失败不阻断：另一个端点命中任一即可；都失败按不可用降级为通用登录。
    return false
  }
}

/**
 * 平台是否提供可用的微信登录入口（桌面扫码 / 开放平台 / 微信内 H5 任一可用）。
 * 仅用公开能力端点，不带 Key、不读用户数据；结果按平台 baseUrl 缓存 5 分钟。
 * 探测失败一律 false（music-reel 前端降级为通用「登录」，不伪造微信入口）。
 */
export async function wechatLoginAvailable(
  ctx: AdepContext,
  cfg: AccountRuntimeConfig,
): Promise<boolean> {
  // 显式开关优先于缓存与探测（可随时紧急关闭入口，无需等 5 分钟缓存过期）
  const forced = explicitWechatSwitch(ctx)
  if (forced !== null) return forced

  const nowMs = now()
  const cached = wechatCapCache.get(cfg.baseUrl)
  if (cached && cached.expiresAt > nowMs) return cached.value

  const inflight = wechatCapInflight.get(cfg.baseUrl)
  if (inflight) return inflight

  const probe = (async () => {
    const [qrEnabled, openEnabled] = await Promise.all([
      probeWechatEndpoint(ctx, cfg, '/api/v1/wechat/login/status', 'enabled'),
      probeWechatEndpoint(ctx, cfg, '/api/v1/auth/registration-invite/status', 'wechatOpenEnabled'),
    ])
    const value = qrEnabled || openEnabled
    wechatCapCache.set(cfg.baseUrl, { value, expiresAt: now() + WECHAT_CAP_TTL_MS })
    return value
  })()
  wechatCapInflight.set(cfg.baseUrl, probe)
  try {
    return await probe
  } finally {
    wechatCapInflight.delete(cfg.baseUrl)
  }
}

// ---------- 异常类型 ----------

/** 账号网关错误：status 透传业务冲突（400/409），网络 / 上游 5xx 落 502 友好文案。 */
export class AccountGatewayError extends Error {
  status: number
  code: string
  constructor(message: string, status = 502, code = 'ACCOUNT_GATEWAY_ERROR') {
    super(message)
    this.name = 'AccountGatewayError'
    this.status = status
    this.code = code
  }
}

// ---------- 平台用户与归属校验 ----------

export interface PlatformUser {
  id: string
  externalUserRef: string
  name: string
  email: string | null
}

/** 账号归属标识形状：`adep_user_` + 合法字符（总长 ≤128）。 */
const ACCOUNT_REF_RE = /^adep_user_[A-Za-z0-9_-]{1,118}$/

function assertAccountRef(ref: string): asserts ref is string {
  if (!ACCOUNT_REF_RE.test(ref)) {
    throw new AccountGatewayError('账号服务返回了异常的归属标识', 502, 'ACCOUNT_GATEWAY_ERROR')
  }
}

// ---------- 平台调用：换票 / 归属合并 ----------

/**
 * 用一次性 code 向平台换取账号信息（服务端 Bearer Key）。
 * 错误映射：平台 400 → 400 ACCOUNT_CODE_INVALID；401 → 503 ACCOUNT_NOT_CONFIGURED（Key 未授权按配置问题回落）；
 * 网络 / 超时 / 上游 5xx → 502 ACCOUNT_GATEWAY_ERROR，不泄露上游地址 / Key / 内部细节。
 */
export async function platformExchange(ctx: AdepContext, cfg: AccountRuntimeConfig, code: string): Promise<PlatformUser> {
  const url = `${cfg.baseUrl}/api/v1/projects/${encodeURIComponent(cfg.projectId)}/auth/exchange`
  let resp
  try {
    resp = await withTimeout(
      externalFetch(ctx, url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${cfg.apiKey}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({ code }),
      }),
      12000,
    )
  } catch (error) {
    throw new AccountGatewayError(
      error instanceof Error && error.message === 'TIMEOUT' ? '账号服务响应超时' : '无法连接账号服务',
      502,
      'ACCOUNT_GATEWAY_ERROR',
    )
  }
  if (resp.status === 400) throw new AccountGatewayError('授权码已失效，请重新登录', 400, 'ACCOUNT_CODE_INVALID')
  if (resp.status === 401) throw new AccountGatewayError('账号服务尚未配置，请稍后再试', 503, 'ACCOUNT_NOT_CONFIGURED')
  if (!resp.ok) throw new AccountGatewayError('账号服务暂时不可用，请稍后重试', 502, 'ACCOUNT_GATEWAY_ERROR')

  const data = (await resp.json()) as { user?: Partial<PlatformUser> }
  const user = data?.user
  const ref = typeof user?.externalUserRef === 'string' ? user.externalUserRef : ''
  assertAccountRef(ref)
  return {
    id: String(user?.id ?? ''),
    externalUserRef: ref,
    name: typeof user?.name === 'string' ? user.name : '',
    email: normalizeAccountEmail(user?.email),
  }
}

/**
 * 项目可见邮箱归一：微信 / QQ 等无邮箱账号在平台用 `wx-<openid>@social.adep.invalid` 占位，
 * 不是真实邮箱且可能暴露 openid 形态标识。平台换票已过滤，这里再兜底一次（兼容旧平台 / 旧 code）。
 */
function normalizeAccountEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (value === '' || value.toLowerCase().endsWith('@social.adep.invalid')) return null
  return value
}

/**
 * 通知平台把 fromRef（游客）名下订单 / 发票抬头 / 申请归并到 toRef（账号）；平台侧幂等。
 * 失败抛 502 ACCOUNT_GATEWAY_ERROR：调用方不落绑定、不发会话。
 */
export async function platformMerge(
  ctx: AdepContext,
  cfg: AccountRuntimeConfig,
  fromRef: string,
  toRef: string,
): Promise<{ ok: boolean; moved: Record<string, number> | null }> {
  const url = `${cfg.baseUrl}/api/v1/projects/${encodeURIComponent(cfg.projectId)}/external-users/merge`
  let resp
  try {
    resp = await withTimeout(
      externalFetch(ctx, url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${cfg.apiKey}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({ fromRef, toRef }),
      }),
      12000,
    )
  } catch (error) {
    throw new AccountGatewayError(
      error instanceof Error && error.message === 'TIMEOUT' ? '账号归并响应超时' : '无法连接账号服务',
      502,
      'ACCOUNT_GATEWAY_ERROR',
    )
  }
  if (!resp.ok) throw new AccountGatewayError('账号归并失败，请稍后重试', 502, 'ACCOUNT_GATEWAY_ERROR')
  const data = (await resp.json()) as { ok?: boolean; moved?: Record<string, number> | null }
  return { ok: data?.ok !== false, moved: data?.moved ?? null }
}

// ---------- 审计 ----------

export type AccountAuditAction =
  | 'login_success'
  | 'login_conflict_visitor'
  | 'login_conflict_account'
  | 'login_merge_failure'
  | 'logout'

export async function writeAccountAudit(
  ctx: AdepContext,
  input: { action: AccountAuditAction; accountRef?: string | null; visitor?: string | null; outcome: string; detail?: string | null },
): Promise<void> {
  try {
    await ctx.cloud.db.table('account_audit').insert({
      id: genId(),
      action: input.action,
      account_ref: input.accountRef ?? null,
      visitor_id: input.visitor ?? null,
      outcome: input.outcome,
      detail: input.detail ?? null,
      created_at: now(),
    })
  } catch (error) {
    // 审计写入失败不阻断主流程；仅记录脱敏错误（不含 token / code / Key）。
    console.error('[account-audit] 写入失败', error instanceof Error ? error.message : String(error))
  }
}

// ---------- 本地资产迁移（事务内） ----------

/** 无业务唯一键、直接整体迁移归属的本地表。 */
const MOVE_TABLES = ['songs', 'assets', 'videos', 'uploads', 'points_orders'] as const

/** 带业务唯一键、迁移时需避免与目标账号已有行撞唯一索引的表（键列）。 */
const KEYED_TABLES: Array<{ table: string; keys: string[] }> = [
  { table: 'points_ledger', keys: ['biz_type', 'biz_id', 'reason'] },
  { table: 'points_holds', keys: ['biz_type', 'biz_id'] },
  { table: 'points_lots', keys: ['biz_type', 'biz_id', 'reason'] },
  { table: 'points_lot_usages', keys: ['lot_id', 'biz_type', 'biz_id'] },
]

export interface MergeSummary {
  moved: Record<string, number>
  platformMoved: Record<string, number> | null
  mergedBalance: number
}

async function countRows(tx: AdepCloudDb, table: string, visitor: string): Promise<number> {
  const rows = await tx.table(table).where('visitor_id', visitor).get()
  return rows.length
}

function rowKey(row: Record<string, unknown>, keys: string[]): string {
  return keys.map((k) => String(row[k] ?? '')).join('§')
}

/**
 * 事务内把 fromVisitor 名下本地资产迁移到 toRef（账号）：
 *  - 无唯一键表：直接改归属；
 *  - 带唯一键表：目标账号已有同业务键行时跳过源行（幂等，可重复执行）；
 *  - points_accounts：两账户都有余额则相加到目标、删除源行；仅源行有数据则改归属；
 *  - 追加一条 account_merge 对账流水（delta=0，balance_after=合并后余额）；同 mergeId 重复执行不重复写。
 */
async function migrateLocalAssets(
  tx: AdepCloudDb,
  fromVisitor: string,
  toRef: string,
  ts: number,
  mergeId: string,
): Promise<MergeSummary> {
  const moved: Record<string, number> = {}

  for (const table of MOVE_TABLES) {
    const rows = await tx.table(table).where('visitor_id', fromVisitor).get()
    moved[table] = rows.length
    if (rows.length) await tx.table(table).where('visitor_id', fromVisitor).update({ visitor_id: toRef })
  }

  // 积分账户：余额相加到目标，删除源行。
  const sourceAcct = await tx.table('points_accounts').where('visitor_id', fromVisitor).first()
  const targetAcct = await tx.table('points_accounts').where('visitor_id', toRef).first()
  const sourceBalance = Number(sourceAcct?.balance ?? 0)
  const targetBalance = Number(targetAcct?.balance ?? 0)
  const mergedBalance = sourceBalance + targetBalance
  if (sourceAcct) {
    if (targetAcct) {
      await tx.table('points_accounts').where('visitor_id', toRef).update({ balance: mergedBalance, updated_at: ts })
      await tx.table('points_accounts').where('visitor_id', fromVisitor).delete()
    } else {
      await tx.table('points_accounts').where('visitor_id', fromVisitor).update({ visitor_id: toRef, updated_at: ts })
    }
  }
  moved.points_accounts = sourceAcct ? 1 : 0

  // 带唯一键表：撞键跳过，保留目标行。
  for (const { table, keys } of KEYED_TABLES) {
    const rows = await tx.table(table).where('visitor_id', fromVisitor).get()
    let skipped = 0
    for (const row of rows) {
      const key = rowKey(row as Record<string, unknown>, keys)
      const existing = await tx.table(table).where('visitor_id', toRef).get()
      if (existing.some((r) => rowKey(r as Record<string, unknown>, keys) === key)) {
        skipped += 1
        continue
      }
      await tx.table(table).where('id', String(row.id)).update({ visitor_id: toRef })
    }
    moved[table] = rows.length - skipped
  }

  // 对账流水：delta=0，balance_after=合并后余额；同 mergeId 重复执行不重复写。
  const dup = await tx
    .table('points_ledger')
    .where('biz_type', 'account_merge')
    .where('biz_id', mergeId)
    .where('reason', 'admin_adjust')
    .first()
  if (!dup) {
    await tx.table('points_ledger').insert({
      id: genId(),
      visitor_id: toRef,
      delta: 0,
      reason: 'admin_adjust',
      order_id: null,
      biz_type: 'account_merge',
      biz_id: mergeId,
      memo: '账号绑定资产合并',
      balance_after: mergedBalance,
      created_at: ts,
    })
  }

  return { moved, platformMoved: null, mergedBalance }
}

// ---------- 绑定编排 ----------

export type BindResult =
  | { kind: 'merged'; merged: MergeSummary }
  | { kind: 'already-bound'; merged: MergeSummary | null }
  | { kind: 'same-account' }

/**
 * 把当前游客绑定到账号并归并资产。冲突规则：
 *  a) 该 visitor 已绑定另一账号 → 409 ACCOUNT_VISITOR_CONFLICT（写审计，不调平台合并、不改本地数据、不发 token）；
 *  b) 该 visitor 已绑定同一账号 → 幂等，不重复迁移（仍可签发新会话）；
 *  c) visitor 本身是 adep_user_ 开头且与账号不同 → 409 ACCOUNT_CONFLICT（拒绝账号间互并）；相同则仅建会话；
 *  d) 正常游客：先调平台 merge，成功后本地事务迁移全部资产，写绑定记录与审计。
 */
export async function bindVisitorToAccount(
  ctx: AdepContext,
  visitor: string,
  user: PlatformUser,
  auditDetail = '账号绑定并归并资产',
): Promise<BindResult> {
  const accountRef = user.externalUserRef
  assertAccountRef(accountRef)

  const existing = await ctx.cloud.db.table('account_bindings').where('visitor_id', visitor).first()
  if (existing) {
    if (existing.account_ref === accountRef) return { kind: 'already-bound', merged: null }
    await writeAccountAudit(ctx, {
      action: 'login_conflict_visitor',
      accountRef,
      visitor,
      outcome: 'conflict',
      detail: '游客已绑定其他账号',
    })
    throw new AccountGatewayError(
      '当前游客资产已绑定其他账号，请退出原账号或清除本地数据后再登录',
      409,
      'ACCOUNT_VISITOR_CONFLICT',
    )
  }

  if (visitor.startsWith('adep_user_')) {
    if (visitor !== accountRef) {
      await writeAccountAudit(ctx, {
        action: 'login_conflict_account',
        accountRef,
        visitor,
        outcome: 'conflict',
        detail: '账号之间不能互相归并',
      })
      throw new AccountGatewayError('账号之间不能互相归并，请使用原账号登录', 409, 'ACCOUNT_CONFLICT')
    }
    return { kind: 'same-account' }
  }

  const { config: cfg } = resolveAccountConfig(ctx)
  if (!cfg) throw new AccountGatewayError('账号服务尚未配置，请稍后再试', 503, 'ACCOUNT_NOT_CONFIGURED')

  // 平台合并（幂等）；失败不落绑定、不发会话，写审计 failure。
  let platformMoved: Record<string, number> | null = null
  try {
    const merged = await platformMerge(ctx, cfg, visitor, accountRef)
    platformMoved = merged.moved
  } catch (error) {
    await writeAccountAudit(ctx, {
      action: 'login_merge_failure',
      accountRef,
      visitor,
      outcome: 'failure',
      detail: error instanceof Error ? error.message : String(error),
    })
    throw error
  }

  const ts = now()
  const mergeId = genId()
  const summary = await ctx.cloud.db.transaction(async (tx) => {
    const s = await migrateLocalAssets(tx, visitor, accountRef, ts, mergeId)
    s.platformMoved = platformMoved
    await tx.table('account_bindings').insert({
      id: genId(),
      account_ref: accountRef,
      visitor_id: visitor,
      adep_user_id: user.id || null,
      merge_summary: JSON.stringify({ moved: s.moved, platformMoved, mergeId }),
      created_at: ts,
      updated_at: ts,
    })
    return s
  })

  await writeAccountAudit(ctx, {
    action: 'login_success',
    accountRef,
    visitor,
    outcome: 'success',
    detail: auditDetail,
  })
  return { kind: 'merged', merged: summary }
}

// ---------- 会话签发 / 撤销 ----------

/** 创建账号会话：返回明文 token（仅本次响应出现一次）与落库行（只存摘要）。 */
export async function createAccountSession(
  ctx: AdepContext,
  cfg: AccountRuntimeConfig,
  accountRef: string,
  user: PlatformUser,
): Promise<{ token: string; session: AccountSessionRow }> {
  const token = genSessionToken()
  const tokenHash = await hashToken(token)
  const ts = now()
  const expiresAt = ts + cfg.sessionDays * 24 * 60 * 60 * 1000
  const row: AccountSessionRow = {
    id: genId(),
    token_hash: tokenHash,
    account_ref: accountRef,
    adep_user_id: user.id || null,
    display_name: user.name || null,
    email: user.email,
    expires_at: expiresAt,
    revoked_at: null,
    created_at: ts,
    last_seen_at: ts,
  }
  await ctx.cloud.db.table('account_sessions').insert(row)
  return { token, session: row }
}

/** 按 token 撤销会话（主动退出）；找不到 / 已撤销视为幂等成功。 */
export async function revokeSessionByToken(ctx: AdepContext, token: string): Promise<void> {
  if (!token) return
  const tokenHash = await hashToken(token)
  const row = await ctx.cloud.db.table('account_sessions').where('token_hash', tokenHash).first()
  if (!row || row.revoked_at) return
  await ctx.cloud.db.table('account_sessions').where('id', String(row.id)).update({ revoked_at: now() })
}
