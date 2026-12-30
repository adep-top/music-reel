// PAY-09 身份解析：账号会话（x-adep-session）与游客态归属的统一判定。
// 口径：
//  - 无会话 token → 保持游客态，owner = x-visitor-id；
//  - 有 token 但不存在 / 已撤销 / 已过期 → SESSION_INVALID（401），绝不回落游客态、绝不信任 x-visitor-id；
//  - 有效会话 → owner = session.account_ref（adep_user_<平台 userId>），x-visitor-id 仅保留为当前游客，用于绑定 / 展示，不作为数据归属。
// 服务端只存 token 的 sha256 摘要，不落明文 token / code / Key。
import { now, visitorIdOf } from './util'

export const SESSION_HEADER = 'x-adep-session'

/** 会话 token 形状：`mrs_` 前缀 + 32 字节 base64url（字符集字母 / 数字 / - / _）。 */
const SESSION_TOKEN_RE = /^mrs_[A-Za-z0-9_-]{40,128}$/

export const SESSION_INVALID = 'SESSION_INVALID'

export interface AccountSessionRow {
  id: string
  token_hash: string
  account_ref: string
  adep_user_id: string | null
  display_name: string | null
  email: string | null
  expires_at: number
  revoked_at: number | null
  created_at: number
  last_seen_at: number | null
}

export interface Identity {
  /** 数据归属：有效会话为账号 ref，游客态为 visitor id。 */
  owner: string
  /** 当前游客标识（可能为空；仅用于绑定 / 展示，不作为归属依据）。 */
  visitor: string
  loggedIn: boolean
  session: AccountSessionRow | null
}

function headerOf(ctx: AdepContext, name: string): string {
  const raw = ctx.headers?.[name]
  const v = Array.isArray(raw) ? raw[0] : raw
  return typeof v === 'string' ? v.trim() : ''
}

/** 会话 token → sha256 摘要（hex）。服务端只存摘要，不存明文。 */
export async function hashToken(token: string): Promise<string> {
  const data = new TextEncoder().encode(token)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** 生成会话 token：`mrs_` + 32 字节随机 base64url。明文只在本次登录响应中出现一次。 */
export function genSessionToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  let b64 = btoa(String.fromCharCode(...Array.from(bytes)))
  b64 = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `mrs_${b64}`
}

/** 401 响应：登录已失效（不回落游客态）。 */
export function sessionInvalidResp() {
  return {
    __adepHttp: {
      status: 401,
      body: { ok: false, error: SESSION_INVALID, message: '登录已失效，请重新登录' },
    },
  }
}

const SESSION_SLIDE_DAYS_DEFAULT = 30
const DAY_MS = 24 * 60 * 60 * 1000

/** 滑动续期窗口：会话有效期取自 ACCOUNT_SESSION_DAYS（缺省 30 天，非法回落 30）。 */
function sessionDaysOf(ctx: AdepContext): number {
  const raw = ctx.env?.['ACCOUNT_SESSION_DAYS']
  if (raw === undefined || raw === '') return SESSION_SLIDE_DAYS_DEFAULT
  const n = Math.floor(Number(raw))
  if (!Number.isFinite(n) || n <= 0) return 0
  return n
}

/**
 * 解析本次请求身份。
 * 返回 `SESSION_INVALID` 时调用方必须直接 401，不得再按访客读取数据。
 * 滑动续期：有效期剩余不足一半时自动把到期时间顺延一个完整周期（长期活跃会话不中断），
 * 同时更新 last_seen_at；续期写库失败不阻断本次身份解析。
 */
export async function resolveIdentity(ctx: AdepContext): Promise<Identity | typeof SESSION_INVALID> {
  const visitor = visitorIdOf(ctx)
  const raw = headerOf(ctx, SESSION_HEADER)
  if (!raw) return { owner: visitor, visitor, loggedIn: false, session: null }
  if (!SESSION_TOKEN_RE.test(raw)) return SESSION_INVALID

  const nowMs = now()
  const tokenHash = await hashToken(raw)
  const row = await ctx.cloud.db.table('account_sessions').where('token_hash', tokenHash).first()
  if (!row || row.revoked_at || Number(row.expires_at) <= nowMs) return SESSION_INVALID

  const days = sessionDaysOf(ctx)
  const fullMs = days * DAY_MS
  const remaining = Number(row.expires_at) - nowMs
  const shouldRenew = fullMs > 0 && remaining < fullMs / 2
  const nextExpiresAt = shouldRenew ? nowMs + fullMs : Number(row.expires_at)
  await ctx.cloud.db
    .table('account_sessions')
    .where('id', String(row.id))
    .update(shouldRenew ? { last_seen_at: nowMs, expires_at: nextExpiresAt } : { last_seen_at: nowMs })
    .catch(() => undefined)

  return {
    owner: String(row.account_ref),
    visitor,
    loggedIn: true,
    session: { ...(row as AccountSessionRow), expires_at: nextExpiresAt, last_seen_at: nowMs },
  }
}
