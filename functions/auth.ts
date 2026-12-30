// PAY-09 账号登录绑定：会话查询 / 平台授权发起 / 换票归并 / 退出。
//   GET  /api/auth/me            当前会话身份（未登录 / 已登录 / 失效 401）
//   GET  /api/auth/adep/start    生成平台授权跳转 URL（开放重定向防护 + state 校验；Key 不下发前端）
//   POST /api/auth/adep/callback 一次性 code 换票 → 冲突判定 → 平台合并 → 本地资产归并 → 签发会话
//   POST /api/auth/logout        撤销当前会话（幂等）
// 安全口径：项目 Key 只在服务端请求头出现；响应/日志不落 token/code/Key/邮箱；冲突拒绝不调平台、不改本地数据、不发 token。
import { now, pathSegments, visitorIdOf } from './_shared/util'
import { resolveIdentity, SESSION_INVALID, sessionInvalidResp, SESSION_HEADER, hashToken, type AccountSessionRow } from './_shared/identity'
import {
  resolveAccountConfig,
  accountConfigured,
  wechatLoginAvailable,
  platformExchange,
  bindVisitorToAccount,
  createAccountSession,
  revokeSessionByToken,
  writeAccountAudit,
  AccountGatewayError,
  type AccountRuntimeConfig,
} from './_shared/account'

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' }

function json(status: number, body: unknown, headers?: Record<string, string>) {
  return { __adepHttp: { status, headers: { ...JSON_HEADERS, ...(headers ?? {}) }, body } }
}

function accountError(err: unknown) {
  if (err instanceof AccountGatewayError) {
    return json(err.status, { ok: false, error: err.code, message: err.message })
  }
  return json(502, { ok: false, error: 'ACCOUNT_GATEWAY_ERROR', message: '账号服务暂时不可用，请稍后重试' })
}

function strParam(raw: unknown): string {
  const v = Array.isArray(raw) ? raw[0] : raw
  return typeof v === 'string' ? v.trim() : ''
}

const STATE_RE = /^[A-Za-z0-9_-]{4,128}$/
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/** 校验回调 redirectUri：仅允许配置同域（env redirectOrigin / APP_PUBLIC_URL）与本机回环；其余协议 /  origin 一律拒绝（防开放重定向）。 */
function validateRedirectUri(redirectUri: string, cfg: AccountRuntimeConfig): string | null {
  if (!redirectUri) return null
  let target: URL
  try {
    target = new URL(redirectUri)
  } catch {
    return null
  }
  const loopback = LOOPBACK_HOSTS.has(target.hostname)
  if (target.protocol !== 'https:' && !loopback) return null
  let allowedOrigin = cfg.redirectOrigin
  try {
    allowedOrigin = new URL(cfg.redirectOrigin).origin
  } catch {
    /* 沿用原值 */
  }
  if (target.origin !== allowedOrigin && !loopback) return null
  return target.href
}

function sessionTokenOf(ctx: AdepContext): string {
  const raw = ctx.headers?.[SESSION_HEADER]
  const v = Array.isArray(raw) ? raw[0] : raw
  return typeof v === 'string' ? v.trim() : ''
}

/** 运营账号允许清单：env `OPS_ACCOUNT_REFS`（逗号分隔，账号 ref 或邮箱）。仅下发布尔 canOps，绝不下发清单 / 密钥。 */
export function opsAllowlist(ctx: AdepContext): string[] {
  const raw = ctx.env?.['OPS_ACCOUNT_REFS']
  return typeof raw === 'string'
    ? raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    : []
}

/** 会话是否属于运营账号：按 account_ref / email 匹配允许清单；清单为空一律 false（不信任前端猜身份）。 */
export function canOpsFor(session: AccountSessionRow | null, ctx: AdepContext): boolean {
  if (!session) return false
  const allow = opsAllowlist(ctx)
  if (!allow.length) return false
  const refs = [session.account_ref, session.email]
    .filter(Boolean)
    .map((s) => String(s).toLowerCase())
  return refs.some((r) => allow.includes(r))
}

export default async function auth(ctx: AdepContext) {
  const segs = pathSegments(ctx, 'auth')
  const sub = segs[0] || ''

  // ---------- GET /api/auth/me ----------
  if (ctx.method === 'GET' && sub === 'me') {
    const identity = await resolveIdentity(ctx)
    if (identity === SESSION_INVALID) return sessionInvalidResp()
    const { config: meCfg } = resolveAccountConfig(ctx)
    const loginEnabled = meCfg !== null
    const wechatLoginEnabled = meCfg !== null ? await wechatLoginAvailable(ctx, meCfg) : false
    if (!identity.loggedIn || !identity.session) {
      return json(200, { ok: true, loggedIn: false, account: null, loginEnabled, wechatLoginEnabled, canOps: false })
    }
    const s = identity.session
    return json(200, {
      ok: true,
      loggedIn: true,
      account: {
        id: s.adep_user_id ?? '',
        externalUserRef: s.account_ref,
        displayName: s.display_name,
        email: s.email,
      },
      canOps: canOpsFor(s, ctx),
      loginEnabled,
      wechatLoginEnabled,
      visitor: identity.visitor || null,
    })
  }

  // ---------- GET /api/auth/adep/start?redirectUri=&state=&mode=wechat ----------
  if (ctx.method === 'GET' && sub === 'adep' && segs[1] === 'start') {
    const { config: cfg } = resolveAccountConfig(ctx)
    if (!cfg) return json(503, { ok: false, error: 'ACCOUNT_NOT_CONFIGURED', message: '账号服务尚未配置，请稍后再试' })

    const query = (ctx.query ?? {}) as Record<string, unknown>
    const redirectUri = strParam(query.redirectUri || query.redirect_uri)
    const state = strParam(query.state)
    const mode = strParam(query.mode)
    if (mode !== '' && mode !== 'wechat') {
      return json(400, { ok: false, error: 'BAD_MODE', message: '不支持的登录方式' })
    }
    const target = validateRedirectUri(redirectUri, cfg)
    if (!target) return json(400, { ok: false, error: 'BAD_REDIRECT_URI', message: '回调地址不被允许，请从本站登录' })
    if (!STATE_RE.test(state)) return json(400, { ok: false, error: 'BAD_STATE', message: '登录状态参数不正确，请重试' })

    let url =
      `${cfg.baseUrl}/api/v1/projects/${encodeURIComponent(cfg.projectId)}/auth/authorize` +
      `?redirect_uri=${encodeURIComponent(target)}&state=${encodeURIComponent(state)}`
    // mode=wechat：每次强制平台登录页（避免共用设备静默登成平台当前会话），并由登录页首屏自动拉起微信扫码浮窗。
    if (mode === 'wechat') url += '&prompt=login&auto=wechat'
    // 项目 Key 只在后续服务端换票 / 合并请求头出现，绝不进入前端跳转 URL。
    return json(200, { ok: true, url, state })
  }

  // ---------- POST /api/auth/adep/callback ----------
  if (ctx.method === 'POST' && sub === 'adep' && segs[1] === 'callback') {
    const visitor = visitorIdOf(ctx)
    if (!visitor) return json(400, { ok: false, error: 'VISITOR_REQUIRED', message: '缺少访客标识（x-visitor-id），请刷新页面后重试' })

    const body = (ctx.body ?? {}) as { code?: unknown; mode?: unknown }
    const code = typeof body.code === 'string' ? body.code.trim() : ''
    if (!code) return json(400, { ok: false, error: 'ACCOUNT_CODE_INVALID', message: '授权码缺失或已失效，请重新登录' })
    const mode = typeof body.mode === 'string' ? body.mode.trim() : ''
    if (mode !== '' && mode !== 'wechat') {
      return json(400, { ok: false, error: 'BAD_MODE', message: '不支持的登录方式' })
    }

    const { config: cfg } = resolveAccountConfig(ctx)
    if (!cfg) return json(503, { ok: false, error: 'ACCOUNT_NOT_CONFIGURED', message: '账号服务尚未配置，请稍后再试' })

    try {
      const user = await platformExchange(ctx, cfg, code)
      const result = await bindVisitorToAccount(
        ctx,
        visitor,
        user,
        mode === 'wechat' ? '微信登录并归并资产' : '账号绑定并归并资产',
      )
      const accountRef = user.externalUserRef
      const { token, session } = await createAccountSession(ctx, cfg, accountRef, user)
      const merged = result.kind === 'merged' ? result.merged : null
      return json(
        200,
        {
          ok: true,
          token,
          account: {
            id: session.adep_user_id ?? '',
            externalUserRef: accountRef,
            displayName: session.display_name,
            email: session.email,
          },
          merged,
        },
        { 'cache-control': 'no-store' },
      )
    } catch (error) {
      return accountError(error)
    }
  }

  // ---------- POST /api/auth/logout（body { all: true } 撤销该账号全部会话） ----------
  if (ctx.method === 'POST' && sub === 'logout') {
    const body = (ctx.body ?? {}) as { all?: unknown }
    const logoutAll = body.all === true
    const token = sessionTokenOf(ctx)
    if (token) {
      // 审计留痕：先按摘要查到会话（账号归属 / 游客），再撤销；找不到 / 已撤销幂等成功。
      const tokenHash = await hashToken(token)
      const row = await ctx.cloud.db.table('account_sessions').where('token_hash', tokenHash).first()
      if (logoutAll && row?.account_ref) {
        const sessions = await ctx.cloud.db.table('account_sessions').where('account_ref', String(row.account_ref)).get()
        let revoked = 0
        for (const s of sessions) {
          if (s.revoked_at) continue
          await ctx.cloud.db.table('account_sessions').where('id', String(s.id)).update({ revoked_at: now() })
          revoked += 1
        }
        await writeAccountAudit(ctx, {
          action: 'logout',
          accountRef: String(row.account_ref),
          visitor: visitorIdOf(ctx),
          outcome: 'revoked',
          detail: `退出全部设备（共撤销 ${revoked} 个会话）`,
        })
        return json(200, { ok: true, revoked }, { 'cache-control': 'no-store' })
      }
      await revokeSessionByToken(ctx, token)
      await writeAccountAudit(ctx, {
        action: 'logout',
        accountRef: row?.account_ref ? String(row.account_ref) : null,
        visitor: visitorIdOf(ctx),
        outcome: 'revoked',
        detail: '主动退出，会话已撤销',
      })
    }
    return json(200, { ok: true }, { 'cache-control': 'no-store' })
  }

  return json(405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: '不支持的请求' })
}
