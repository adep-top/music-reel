// 免费领积分：公众号关注奖励 / 每日签到（WECHAT-APP-REWARD，对接 adep 平台 /api/v1/wechat/app-rewards/*）。
//
// 分工：
// - adep 平台（adep.top）管「公众号带参二维码 / 关注绑定 / 按 appKey 隔离的发放账本」；
//   本应用只拿 appKey + appSecret 调它，userId 取本应用登录账号归属 owner（adep_user_<平台 userId>）。
// - 本应用管「把平台判定发放的奖励落到自己的积分账本」：points_ledger 是只增不改的流水，
//   另有 points_mp_claims(owner_id + claim_key 主键) 做本地幂等台账，
//   同一笔关注奖励 / 同一自然日签到只加一次分（平台重放 outcome=replayed 也不会重复加）。
//
// 安全边界：
// - appSecret 只存服务端 env（ADEP_MP_REWARDS_APP_SECRET），前端零字面量；
// - owner 只取服务端会话身份（登录账号），**绝不接受 body 里的 userId / owner**；
// - 平台错误信封 `{success:false,error:{code,message}}` 归一成本应用稳定错误码，不透传内部细节。
import { externalFetch, withTimeout } from './util'
import { getBalance, grantPoints, type LedgerReason } from './points'

/** 请求平台的超时（云函数 30s 预算内留余量）。 */
const MP_REWARD_TIMEOUT_MS = 10_000
/**
 * 奖励分值兜底（关注 25 一次性、每日签到 2）。
 * 真值由 adep 平台按应用配置下发（响应字段 followPoints / checkinPoints），这里只在字段缺失时兜底。
 */
export const MP_FOLLOW_POINTS_DEFAULT = 25
export const MP_CHECKIN_POINTS_DEFAULT = 2
const DEFAULT_BASE_URL = 'https://adep.top'
const DEFAULT_APP_KEY = 'music-reel'
const API_PREFIX = '/api/v1/wechat/app-rewards'

/** 关注奖励本地台账键：每个账号终身一行。 */
export const MP_FOLLOW_CLAIM_KEY = 'mp_follow'

/** 每日签到本地台账键：按平台返回的北京时间自然日 periodKey 一天一行。 */
export function mpCheckinClaimKey(periodKey: string): string {
  return `mp_checkin:${periodKey}`
}

export interface MpRewardConfig {
  baseUrl: string
  appKey: string
  appSecret: string
}

export interface MpRewardAccount {
  id: string
  name: string
  description: string
}

export interface MpRewardStatus {
  bound: boolean
  followed: boolean
  followClaimed: boolean
  checkedInToday: boolean
  followPoints: number
  checkinPoints: number
  balance: number
  dateKey: string
}

export interface MpRewardQr {
  scene: string
  qrImageUrl: string
  expiresAt: number
  account: MpRewardAccount
  followPoints: number
  checkinPoints: number
}

export interface MpRewardClaim {
  outcome: 'granted' | 'replayed'
  points: number
  entryId: string
  periodKey: string
  bound: boolean
  followed: boolean
  followClaimed: boolean
  checkedInToday: boolean
  followPoints: number
  checkinPoints: number
  dateKey: string
}

/** 本应用稳定错误：路由层映射为 HTTP 状态 + { ok:false, error, message }。 */
export class MpRewardError extends Error {
  status: number
  code: string
  constructor(code: string, status: number, message: string) {
    super(message)
    this.name = 'MpRewardError'
    this.code = code
    this.status = status
  }
}

function envOf(ctx: AdepContext, key: string): string {
  const raw = ctx.env?.[key]
  return typeof raw === 'string' ? raw.trim() : ''
}

/** 读配置：ctx.env（线上注入）优先，process.env（本地 dev）回落；secret 缺失即 fail loud。 */
export function loadMpRewardConfig(ctx: AdepContext): MpRewardConfig {
  const baseUrl = (envOf(ctx, 'ADEP_MP_REWARDS_BASE_URL') || DEFAULT_BASE_URL).replace(/\/+$/, '')
  const appKey = envOf(ctx, 'ADEP_MP_REWARDS_APP_KEY') || DEFAULT_APP_KEY
  const appSecret = envOf(ctx, 'ADEP_MP_REWARDS_APP_SECRET')
  if (appSecret === '') {
    throw new MpRewardError(
      'MP_REWARD_CONFIG_MISSING',
      503,
      '公众号奖励服务未配置：请在服务端环境变量里设置 ADEP_MP_REWARDS_APP_SECRET'
    )
  }
  return { baseUrl, appKey, appSecret }
}

/** 平台 userId 约束：非空字符串，≤128 字符（平台不解释内容，只作为账本分区键）。 */
export function checkMpRewardUserId(owner: string): string {
  const userId = String(owner ?? '').trim()
  if (userId === '' || userId.length > 128) {
    throw new MpRewardError('BAD_PARAMS', 400, '用户标识无效，请重新登录后再试')
  }
  return userId
}

/** 平台错误码 → 本应用稳定错误码（文案优先用自己的，避免把平台内部细节直接抛给用户）。 */
function mapPlatformError(status: number, code: string, message: string): MpRewardError {
  void message
  switch (code) {
    case 'APP_REWARD_NOT_FOLLOWED':
      return new MpRewardError('MP_REWARD_NOT_FOLLOWED', 409, '请先扫码关注公众号，关注后即可领取')
    case 'QR_RATE_LIMITED':
      return new MpRewardError('MP_REWARD_RATE_LIMITED', 429, '二维码获取过于频繁，请稍后再试')
    case 'APP_AUTH_REQUIRED':
    case 'APP_AUTH_FAILED':
      return new MpRewardError(
        'MP_REWARD_CONFIG_MISSING',
        503,
        '公众号奖励服务鉴权失败，请联系管理员检查应用密钥配置'
      )
    case 'WECHAT_MP_UNAVAILABLE':
    case 'APP_REWARD_UNAVAILABLE':
    case 'APP_REWARD_DISABLED':
      return new MpRewardError('MP_REWARD_UNAVAILABLE', 503, '公众号奖励服务暂不可用，请稍后重试')
    case 'INVALID_USER_ID':
      return new MpRewardError('BAD_PARAMS', 400, '用户标识无效，请重新登录后再试')
    default:
      return new MpRewardError(
        'MP_REWARD_UNAVAILABLE',
        status >= 500 ? 503 : 502,
        '公众号奖励服务暂不可用，请稍后重试'
      )
  }
}

interface PlatformSuccess {
  success: true
  error?: undefined
}

/** 调一次 adep 平台应用侧接口；非 2xx 或 success!==true 一律转成 MpRewardError。 */
async function platformRequest<T extends PlatformSuccess>(
  ctx: AdepContext,
  path: string,
  init: { method: 'GET' | 'POST'; body?: unknown; query?: Record<string, string> }
): Promise<T> {
  const config = loadMpRewardConfig(ctx)
  const query = init.query === undefined ? '' : `?${new URLSearchParams(init.query).toString()}`
  const url = `${config.baseUrl}${API_PREFIX}${path}${query}`
  const headers: Record<string, string> = {
    accept: 'application/json',
    'x-adep-app-key': config.appKey,
    'x-adep-app-secret': config.appSecret,
  }
  if (init.body !== undefined) headers['content-type'] = 'application/json'

  let parsed: unknown
  try {
    const response = await withTimeout(
      externalFetch(ctx, url, {
        method: init.method,
        headers,
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      }),
      MP_REWARD_TIMEOUT_MS
    )
    try {
      parsed = await response.json()
    } catch {
      throw new MpRewardError('MP_REWARD_UNAVAILABLE', 502, '公众号奖励服务返回了非 JSON 响应')
    }
    const body = parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
    if (response.ok && body.success === true) return body as T

    const errObj =
      body.error !== null && typeof body.error === 'object'
        ? (body.error as Record<string, unknown>)
        : {}
    const code = typeof errObj.code === 'string' ? errObj.code : `HTTP_${response.status}`
    const message = typeof errObj.message === 'string' ? errObj.message : ''
    throw mapPlatformError(response.status, code, message)
  } catch (error) {
    if (error instanceof MpRewardError) throw error
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('FN_FETCH_FORBIDDEN')) {
      throw new MpRewardError(
        'MP_REWARD_UNAVAILABLE',
        503,
        '公众号奖励服务未加入出网白名单，请联系管理员配置'
      )
    }
    if (message.includes('FN_FETCH_TIMEOUT') || message.includes('TIMEOUT') || message.includes('aborted')) {
      throw new MpRewardError('MP_REWARD_UNAVAILABLE', 504, '公众号奖励服务响应超时，请稍后重试')
    }
    throw new MpRewardError('MP_REWARD_UNAVAILABLE', 503, '公众号奖励服务暂时不可用，请稍后重试')
  }
}

function toAccount(value: unknown): MpRewardAccount {
  const obj = value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    id: typeof obj.id === 'string' ? obj.id : 'mp',
    name: typeof obj.name === 'string' ? obj.name : '公众号',
    description: typeof obj.description === 'string' ? obj.description : '',
  }
}

function toNum(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}

function toBool(value: unknown): boolean {
  return value === true
}

function toStr(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

export async function fetchMpRewardStatus(
  ctx: AdepContext,
  userId: string
): Promise<MpRewardStatus & { account: MpRewardAccount }> {
  const uid = checkMpRewardUserId(userId)
  const res = await platformRequest<PlatformSuccess & Record<string, unknown>>(ctx, '/status', {
    method: 'GET',
    query: { userId: uid },
  })
  return {
    account: toAccount(res.account),
    bound: toBool(res.bound),
    followed: toBool(res.followed),
    followClaimed: toBool(res.followClaimed),
    checkedInToday: toBool(res.checkedInToday),
    followPoints: toNum(res.followPoints, MP_FOLLOW_POINTS_DEFAULT),
    checkinPoints: toNum(res.checkinPoints, MP_CHECKIN_POINTS_DEFAULT),
    balance: toNum(res.balance),
    dateKey: toStr(res.dateKey),
  }
}

export async function fetchMpRewardQr(ctx: AdepContext, userId: string): Promise<MpRewardQr> {
  const uid = checkMpRewardUserId(userId)
  const res = await platformRequest<PlatformSuccess & Record<string, unknown>>(ctx, '/qrcode', {
    method: 'POST',
    body: { userId: uid },
  })
  return {
    scene: toStr(res.scene),
    qrImageUrl: toStr(res.qrImageUrl),
    expiresAt: toNum(res.expiresAt),
    account: toAccount(res.account),
    followPoints: toNum(res.followPoints, MP_FOLLOW_POINTS_DEFAULT),
    checkinPoints: toNum(res.checkinPoints, MP_CHECKIN_POINTS_DEFAULT),
  }
}

async function claim(
  ctx: AdepContext,
  path: '/claim-follow' | '/checkin',
  userId: string
): Promise<MpRewardClaim> {
  const uid = checkMpRewardUserId(userId)
  const res = await platformRequest<PlatformSuccess & Record<string, unknown>>(ctx, path, {
    method: 'POST',
    body: { userId: uid },
  })
  const outcome = res.outcome === 'granted' ? 'granted' : 'replayed'
  return {
    outcome,
    points: toNum(res.points),
    entryId: toStr(res.entryId),
    periodKey: toStr(res.periodKey),
    bound: toBool(res.bound),
    followed: toBool(res.followed),
    followClaimed: toBool(res.followClaimed),
    checkedInToday: toBool(res.checkedInToday),
    followPoints: toNum(res.followPoints, MP_FOLLOW_POINTS_DEFAULT),
    checkinPoints: toNum(res.checkinPoints, MP_CHECKIN_POINTS_DEFAULT),
    dateKey: toStr(res.dateKey),
  }
}

export function claimMpFollow(ctx: AdepContext, userId: string): Promise<MpRewardClaim> {
  return claim(ctx, '/claim-follow', userId)
}

export function claimMpCheckin(ctx: AdepContext, userId: string): Promise<MpRewardClaim> {
  return claim(ctx, '/checkin', userId)
}

export interface MpCreditResult {
  credited: boolean
  balance: number
}

/**
 * 把平台判定发放的奖励落到本应用积分账本（本地幂等）。
 *
 * 先 INSERT OR IGNORE 占 points_mp_claims 台账行；changes=1 才调 grantPoints 加分
 * （写 reason=mp_follow/mp_checkin 流水 + 生成积分批次，biz_id 带 owner 避免跨账号撞全局唯一索引）；
 * 若加分异常则删掉台账行允许重试。changes=0 说明这笔奖励本地已入过账（重复点击 / 平台 replayed）
 * → 不再加分。
 */
export async function creditMpReward(
  ctx: AdepContext,
  options: {
    owner: string
    claimKey: string
    points: number
    reason: Extract<LedgerReason, 'mp_follow' | 'mp_checkin'>
    platformEntryId: string
    now: number
  }
): Promise<MpCreditResult> {
  const { owner, claimKey, points, reason, platformEntryId, now } = options
  if (!Number.isInteger(points) || points <= 0) {
    return { credited: false, balance: await getBalance(ctx, owner) }
  }
  const inserted = await ctx.cloud.db.writeQuery(
    'INSERT OR IGNORE INTO points_mp_claims (owner_id, claim_key, platform_entry_id, points, created_at) VALUES (?, ?, ?, ?, ?)',
    [owner, claimKey, platformEntryId, points, now]
  )
  if ((inserted?.changes ?? 0) !== 1) {
    return { credited: false, balance: await getBalance(ctx, owner) }
  }
  try {
    const res = await grantPoints(ctx, {
      visitor: owner,
      amount: points,
      reason,
      bizType: 'mp_reward',
      bizId: `${owner}:${claimKey}`,
      memo: reason === 'mp_follow' ? '关注公众号奖励' : '每日签到奖励',
    })
    return { credited: res.granted, balance: res.balance }
  } catch (error) {
    try {
      await ctx.cloud.db.writeQuery(
        'DELETE FROM points_mp_claims WHERE owner_id = ? AND claim_key = ?',
        [owner, claimKey]
      )
    } catch {
      /* 回滚台账失败不掩盖原始入账异常 */
    }
    throw error
  }
}