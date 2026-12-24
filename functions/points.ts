// 积分中心：GET /api/points（余额 + 套餐 + 最近订单）
//           POST /api/points/order（创建充值订单并返回平台托管收银页 payUrl）
//           POST /api/points/order-status（向平台查单核验并幂等入账）
// 查单可能触发平台向支付渠道刷新，给云函数留足 12s 外部查单超时之外的余量。
export const timeoutMs = 30000
import { genId, now, pathSegments, visitorRequiredResp } from './_shared/util'
import { resolveIdentity, SESSION_INVALID, sessionInvalidResp } from './_shared/identity'
import {
  POINTS_PACKAGES,
  PaymentGatewayError,
  fetchPlatformPaymentChannels,
  normalizeClientPaymentChannel,
  packageById,
  platformCreateOrder,
  platformFindOrder,
  resolvePaymentConfig,
} from './_shared/payments'
import {
  OrderRateLimitError,
  PointsBalanceError,
  RedeemError,
  checkOrderRateLimit,
  holdPoints,
  settleHold,
  refundHold,
  closePendingOrder,
  closeOrderWithRemote,
  expirySummary,
  findOwnOrder,
  getBalance,
  isLedgerReason,
  isOrderStatus,
  listLedger,
  listOrders,
  orderView,
  resolveOrderTtlMinutes,
  resolveRedeemEnabled,
  redeemPoints,
  summarizeLedger,
  sweepExpiredLots,
  sweepExpiredOrders,
  syncOrderWithPlatform,
} from './_shared/points'
import { resolveMusicPricing } from './_shared/aiConfig'
import { hasActiveOpsVoucher } from './_shared/voucher'
import {
  MP_FOLLOW_CLAIM_KEY,
  MpRewardError,
  claimMpCheckin,
  claimMpFollow,
  creditMpReward,
  fetchMpRewardQr,
  fetchMpRewardStatus,
  mpCheckinClaimKey,
} from './_shared/mpRewards'
import {
  EXPORT_ATTEMPT_RE,
  EXPORT_HOLD_BIZ,
  exportAttemptBizId,
  exportHoldExpiresAt,
  resolveExportHdCost,
  resolveExportHoldTimeoutMinutes,
} from './_shared/exportPricing'

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' }
function json(status: number, body: unknown) {
  return { __adepHttp: { status, headers: JSON_HEADERS, body } }
}

function safeError(error: unknown, fallback: string): { status: number; code: string; message: string } {
  if (error instanceof PaymentGatewayError) {
    return { status: error.status === 409 ? 409 : 502, code: error.code, message: error.message }
  }
  return { status: 502, code: 'PAYMENT_GATEWAY_ERROR', message: fallback }
}

function strParam(raw: unknown): string {
  const v = Array.isArray(raw) ? raw[0] : raw
  return typeof v === 'string' ? v.trim() : ''
}

function intParam(raw: unknown, fallback: number, max: number): number {
  const v = Array.isArray(raw) ? raw[0] : raw
  const n = Math.floor(Number(v))
  if (!Number.isFinite(n)) return fallback
  return Math.min(Math.max(n, 0), max)
}

/** PAY-12：把本人超时未结算/未退款的高清导出预扣单自动退回（幂等，失败不阻断主流程）。 */
async function sweepStaleExportHolds(ctx: AdepContext, owner: string): Promise<void> {
  const timeoutMs = resolveExportHoldTimeoutMinutes(ctx.env) * 60000
  const ts = now()
  let rows: Record<string, unknown>[] = []
  try {
    rows = await ctx.cloud.db.table('points_holds').where('visitor_id', owner).get()
  } catch {
    return
  }
  for (const row of rows) {
    if (row.biz_type !== EXPORT_HOLD_BIZ || row.status !== 'held') continue
    const createdAt = Number(row.created_at ?? 0)
    if (!Number.isFinite(createdAt) || ts - createdAt < timeoutMs) continue
    try {
      await refundHold(ctx, {
        owner,
        bizType: EXPORT_HOLD_BIZ,
        bizId: String(row.biz_id ?? ''),
        memo: '高清导出超时未完成自动退款',
      })
    } catch { /* 单笔退款失败不阻断其它预扣单 / 主流程 */ }
  }
}

/** 本人当前仍 held 的高清导出预扣单（超时单已由 sweep 归位后读）；无则 null。 */
async function currentExportHold(ctx: AdepContext, owner: string): Promise<{ amount: number; expiresAt: number | null; attemptId: string } | null> {
  let rows: Record<string, unknown>[] = []
  try {
    rows = await ctx.cloud.db.table('points_holds').where('visitor_id', owner).get()
  } catch {
    return null
  }
  const row = rows.find((r) => r.biz_type === EXPORT_HOLD_BIZ && r.status === 'held')
  if (!row) return null
  const amount = Number(row.amount ?? 0)
  const createdAt = Number(row.created_at ?? 0)
  const bizId = String(row.biz_id ?? '')
  const attemptId = bizId.includes(':') ? bizId.slice(bizId.indexOf(':') + 1) : bizId
  return { amount, expiresAt: Number.isFinite(createdAt) ? exportHoldExpiresAt(ctx.env, createdAt) : null, attemptId }
}

export default async function points(ctx: AdepContext) {
  const segs = pathSegments(ctx, 'points')
  const identity = await resolveIdentity(ctx)
  if (identity === SESSION_INVALID) return sessionInvalidResp()
  const owner = identity.owner

  // ---------- GET /api/points ----------
  if (ctx.method === 'GET' && segs.length === 0) {
    if (!owner) return visitorRequiredResp()
    const resolved = resolvePaymentConfig(ctx)
    // 惰性归位超时订单（平台已付不误关；异常不阻断列表）+ 过期批次 sweep；失败不影响读数。
    await sweepExpiredOrders(ctx, resolved.config, owner).catch(() => undefined)
    await sweepExpiredLots(ctx, owner).catch(() => undefined)
    await sweepStaleExportHolds(ctx, owner)
    const balance = await getBalance(ctx, owner)
    const orders = await listOrders(ctx, owner, { limit: 20 })
    const recent = await listLedger(ctx, owner, { limit: 20 })
    const channels = resolved.config ? await fetchPlatformPaymentChannels(ctx, resolved.config) : []
    // PAY-12：pricing 同时下发站点 AI 单价与高清导出档位单价（0=免费）。
    const pricing = { ...resolveMusicPricing(ctx.env), exportHdCost: resolveExportHdCost(ctx.env) }
    const expiry = await expirySummary(ctx, owner)
    // PAY-14：env 开关或后台存在有效兑换码时开启兑换入口。
    const redeemEnabled = resolveRedeemEnabled(ctx) || (await hasActiveOpsVoucher(ctx))
    const exportHold = await currentExportHold(ctx, owner)
    return json(200, { ok: true, balance, packages: POINTS_PACKAGES, orders: orders.items, channels, pricing, ledger: recent.items, expiry, redeemEnabled, exportHold })
  }

  // ---------- 流水/汇总共用筛选校验（reason / from / to / limit / offset） ----------
  const parseLedgerFilter = () => {
    const q = (ctx.query ?? {}) as Record<string, unknown>
    const reason = strParam(q.reason)
    if (reason && !isLedgerReason(reason)) {
      return { error: json(400, { ok: false, error: 'BAD_REASON', message: '无效的流水类型' }) }
    }
    const fromRaw = strParam(q.from)
    const toRaw = strParam(q.to)
    if ((fromRaw && !/^\d+$/.test(fromRaw)) || (toRaw && !/^\d+$/.test(toRaw))) {
      return { error: json(400, { ok: false, error: 'BAD_RANGE', message: '时间参数必须为毫秒时间戳' }) }
    }
    return {
      filter: {
        reason: reason || undefined,
        from: fromRaw ? Number(fromRaw) : undefined,
        to: toRaw ? Number(toRaw) : undefined,
        limit: intParam(q.limit, 20, 100),
        offset: intParam(q.offset, 0, 100000),
      },
    }
  }

  // ---------- GET /api/points/orders（充值订单分页/筛选，严格访客隔离） ----------
  if (ctx.method === 'GET' && segs[0] === 'orders' && segs.length === 1) {
    if (!owner) return visitorRequiredResp()
    const resolved = resolvePaymentConfig(ctx)
    await sweepExpiredOrders(ctx, resolved.config, owner).catch(() => undefined)
    const q = (ctx.query ?? {}) as Record<string, unknown>
    const status = strParam(q.status)
    if (status && !isOrderStatus(status)) {
      return json(400, { ok: false, error: 'BAD_STATUS', message: '无效的订单状态' })
    }
    const limit = intParam(q.limit, 20, 100)
    const offset = intParam(q.offset, 0, 100000)
    const result = await listOrders(ctx, owner, { status: status || undefined, limit, offset })
    return json(200, { ok: true, ...result })
  }

  // ---------- GET /api/points/ledger（流水 + 变动后余额，访客隔离） ----------
  if (ctx.method === 'GET' && segs[0] === 'ledger' && segs.length === 1) {
    if (!owner) return visitorRequiredResp()
    const parsed = parseLedgerFilter()
    if (parsed.error) return parsed.error
    const result = await listLedger(ctx, owner, parsed.filter!)
    const balance = await getBalance(ctx, owner)
    return json(200, { ok: true, balance, ...result })
  }

  // ---------- GET /api/points/ledger-summary（区间/类型汇总，后端聚合） ----------
  if (ctx.method === 'GET' && segs[0] === 'ledger-summary' && segs.length === 1) {
    if (!owner) return visitorRequiredResp()
    const parsed = parseLedgerFilter()
    if (parsed.error) return parsed.error
    const summary = await summarizeLedger(ctx, owner, parsed.filter!)
    return json(200, { ok: true, ...summary })
  }

  // ---------- 免费领积分：公众号关注奖励 / 每日签到（WECHAT-APP-REWARD）----------
  // 仅登录账号可领（owner = account_ref）：奖励绑定账号而不是游客 visitor_id，避免清本地存储重复领。
  // 平台调用契约与本地幂等台账见 _shared/mpRewards.ts；平台错误统一归一成稳定错误码。

  const mpLoginRequired = () => {
    if (identity.loggedIn) return null
    return json(401, {
      ok: false,
      error: 'LOGIN_REQUIRED',
      message: '登录账号后才能领取免费积分（奖励绑定账号，跨设备同步）',
    })
  }

  const mpFailure = (error: unknown) => {
    if (error instanceof MpRewardError) {
      return json(error.status, { ok: false, error: error.code, message: error.message })
    }
    return null
  }

  // ---------- POST /api/points/mp-status（关注 / 签到状态与分值）----------
  if (ctx.method === 'POST' && segs[0] === 'mp-status' && segs.length === 1) {
    const denied = mpLoginRequired()
    if (denied) return denied
    try {
      const status = await fetchMpRewardStatus(ctx, owner)
      return json(200, {
        ok: true,
        account: status.account,
        bound: status.bound,
        followed: status.followed,
        followClaimed: status.followClaimed,
        checkedInToday: status.checkedInToday,
        followPoints: status.followPoints,
        checkinPoints: status.checkinPoints,
        balance: status.balance,
        dateKey: status.dateKey,
      })
    } catch (error) {
      const resp = mpFailure(error)
      if (resp) return resp
      throw error
    }
  }

  // ---------- POST /api/points/mp-qrcode（签发关注公众号带参二维码）----------
  if (ctx.method === 'POST' && segs[0] === 'mp-qrcode' && segs.length === 1) {
    const denied = mpLoginRequired()
    if (denied) return denied
    try {
      const qr = await fetchMpRewardQr(ctx, owner)
      return json(200, {
        ok: true,
        scene: qr.scene,
        qrImageUrl: qr.qrImageUrl,
        expiresAt: qr.expiresAt,
        account: qr.account,
        followPoints: qr.followPoints,
        checkinPoints: qr.checkinPoints,
      })
    } catch (error) {
      const resp = mpFailure(error)
      if (resp) return resp
      throw error
    }
  }

  // ---------- POST /api/points/mp-claim-follow（领取关注公众号一次性奖励）----------
  if (ctx.method === 'POST' && segs[0] === 'mp-claim-follow' && segs.length === 1) {
    const denied = mpLoginRequired()
    if (denied) return denied
    try {
      const result = await claimMpFollow(ctx, owner)
      const credit = await creditMpReward(ctx, {
        owner,
        claimKey: MP_FOLLOW_CLAIM_KEY,
        points: result.points,
        reason: 'mp_follow',
        platformEntryId: result.entryId,
        now: now(),
      })
      return json(200, {
        ok: true,
        outcome: result.outcome,
        points: result.points,
        credited: credit.credited,
        balance: credit.balance,
        bound: result.bound,
        followed: result.followed,
        followClaimed: result.followClaimed,
        checkedInToday: result.checkedInToday,
        followPoints: result.followPoints,
        checkinPoints: result.checkinPoints,
        dateKey: result.dateKey,
      })
    } catch (error) {
      const resp = mpFailure(error)
      if (resp) return resp
      throw error
    }
  }

  // ---------- POST /api/points/mp-checkin（公众号每日签到奖励，北京时间自然日一次）----------
  if (ctx.method === 'POST' && segs[0] === 'mp-checkin' && segs.length === 1) {
    const denied = mpLoginRequired()
    if (denied) return denied
    try {
      const result = await claimMpCheckin(ctx, owner)
      const periodKey = result.periodKey || result.dateKey
      const credit = await creditMpReward(ctx, {
        owner,
        claimKey: mpCheckinClaimKey(periodKey),
        points: result.points,
        reason: 'mp_checkin',
        platformEntryId: result.entryId,
        now: now(),
      })
      return json(200, {
        ok: true,
        outcome: result.outcome,
        points: result.points,
        credited: credit.credited,
        balance: credit.balance,
        bound: result.bound,
        followed: result.followed,
        followClaimed: result.followClaimed,
        checkedInToday: result.checkedInToday,
        followPoints: result.followPoints,
        checkinPoints: result.checkinPoints,
        dateKey: result.dateKey,
      })
    } catch (error) {
      const resp = mpFailure(error)
      if (resp) return resp
      throw error
    }
  }

  // ---------- POST /api/points/order ----------
  if (ctx.method === 'POST' && segs[0] === 'order' && segs.length === 1) {
    if (!owner) return visitorRequiredResp()
    const body = (ctx.body ?? {}) as { packageId?: unknown; channel?: unknown }
    const packageId = typeof body.packageId === 'string' ? body.packageId.trim() : ''
    const pkg = packageById(packageId)
    if (!pkg) return json(400, { ok: false, error: 'INVALID_PACKAGE', message: '请选择有效的积分套餐' })
    const rawChannel = typeof body.channel === 'string' ? body.channel.trim() : ''
    const requestedChannel = normalizeClientPaymentChannel(rawChannel)
    if (rawChannel !== '' && !requestedChannel) {
      return json(400, { ok: false, error: 'INVALID_CHANNEL', message: '请选择微信支付或支付宝' })
    }

    // 下单频率限制：窗口内订单数超限 → 429，不调用平台、不产生订单（limit=0 关闭）。
    try {
      await checkOrderRateLimit(ctx, owner)
    } catch (e) {
      if (e instanceof OrderRateLimitError) {
        return json(429, { ok: false, error: 'RATE_LIMITED', message: e.message, retryAfter: e.retryAfter })
      }
      throw e
    }

    const resolved = resolvePaymentConfig(ctx)
    if (!resolved.config) {
      return json(503, { ok: false, error: 'PAYMENT_NOT_CONFIGURED', message: '在线支付尚未配置，请稍后再试' })
    }
    const baseCfg = resolved.config
    // 渠道启停完全由 adep 平台控制：可选渠道以平台 payment-methods 目录为唯一真相源。
    const enabledChannels = await fetchPlatformPaymentChannels(ctx, baseCfg)
    // 项目 env 显式配成 sandbox 时强制走沙盒，避免前端选渠道绕过联调配置。
    if (!baseCfg.sandbox) {
      if (enabledChannels.length === 0) {
        return json(503, {
          ok: false,
          error: 'PAYMENT_UNAVAILABLE',
          message: '在线支付暂未开放，请稍后再试',
        })
      }
      if (requestedChannel !== null && !enabledChannels.includes(requestedChannel)) {
        return json(400, {
          ok: false,
          error: 'CHANNEL_UNAVAILABLE',
          message: '该支付方式暂未启用，请刷新页面后重试',
        })
      }
    }
    const effectiveChannel = baseCfg.sandbox
      ? 'sandbox'
      : requestedChannel ?? enabledChannels[0] ?? 'wechatpay'
    const orderId = genId()
    const ts = now()
    const ttlMinutes = resolveOrderTtlMinutes(ctx)
    const expiresAt = ttlMinutes > 0 ? ts + ttlMinutes * 60000 : null
    const orders = ctx.cloud.db.table('points_orders')
    await orders.insert({
      id: orderId,
      visitor_id: owner,
      package_id: pkg.id,
      points: pkg.points,
      amount_fen: pkg.amountFen,
      status: 'pending',
      platform_order_no: null,
      pay_url: null,
      channel: effectiveChannel,
      created_at: ts,
      updated_at: ts,
      paid_at: null,
      expires_at: expiresAt,
    })

    try {
      const created = await platformCreateOrder(ctx, baseCfg, {
        outTradeNo: orderId,
        amountMinor: pkg.amountFen,
        subject: `Music Reel · ${pkg.points} 积分`,
        channel: effectiveChannel,
        externalUserRef: owner,
        // 统一走平台托管收银页：returnMode=platform 时渠道支付完成先回平台 /pay/:orderNo，
        // 由托管页向本页 origin（returnUrl）postMessage 到账结果并聚焦/自动关闭支付标签；
        // 旧 pending 订单的桥接页 #/pay-return/<orderId> 继续保留兼容。
        returnMode: 'platform',
        returnUrl: `${baseCfg.appPublicUrl}/#/points`,
        callbackUrl: `${baseCfg.appPublicUrl}/api/points-pay-notify`,
      })
      const updatedTs = now()
      const channel = created.order.channel || effectiveChannel
      // 支付宝 redirect 也保存平台托管收银页 payUrl：由平台页自动拉起渠道收银台并在支付后完成通知/关闭，
      // 不再直连渠道 checkoutUrl（避免回跳后留下两个积分中心标签页）。
      const payUrl = created.payUrl
      await ctx.cloud.db
        .table('points_orders')
        .where('id', orderId)
        .update({
          platform_order_no: created.order.orderNo,
          pay_url: payUrl,
          channel,
          updated_at: updatedTs,
        })
      const fresh = await findOwnOrder(ctx, orderId, owner)
      return json(200, {
        ok: true,
        order: orderView(fresh ?? { id: orderId, package_id: pkg.id, points: pkg.points, amount_fen: pkg.amountFen, status: 'pending', pay_url: payUrl, platform_order_no: created.order.orderNo, channel, created_at: ts, paid_at: null }),
        balance: await getBalance(ctx, owner),
      })
    } catch (error) {
      await closePendingOrder(ctx, orderId).catch(() => undefined)
      const safe = safeError(error, '下单失败，请稍后重试')
      return json(safe.status, { ok: false, error: safe.code, message: safe.message })
    }
  }

  // ---------- POST /api/points/order-status ----------
  if (ctx.method === 'POST' && segs[0] === 'order-status' && segs.length === 1) {
    if (!owner) return visitorRequiredResp()
    const body = (ctx.body ?? {}) as { orderId?: unknown }
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : ''
    const local = await findOwnOrder(ctx, orderId, owner)
    if (!local) return json(404, { ok: false, error: 'ORDER_NOT_FOUND', message: '订单不存在' })
    const resolved = resolvePaymentConfig(ctx)
    if (!resolved.config) {
      return json(503, { ok: false, error: 'PAYMENT_NOT_CONFIGURED', message: '在线支付尚未配置，请稍后再试' })
    }
    try {
      const res = await syncOrderWithPlatform(ctx, resolved.config, local)
      return json(200, { ok: true, ...res, order: orderView(res.order ?? local) })
    } catch (error) {
      const safe = safeError(error, '查询支付状态失败，请稍后重试')
      return json(safe.status, { ok: false, error: safe.code, message: safe.message })
    }
  }

  // ---------- POST /api/points/redeem（兑换码发放，幂等） ----------
  if (ctx.method === 'POST' && segs[0] === 'redeem' && segs.length === 1) {
    if (!owner) return visitorRequiredResp()
    const body = (ctx.body ?? {}) as { code?: unknown }
    const code = typeof body.code === 'string' ? body.code.trim() : ''
    if (!code) return json(400, { ok: false, error: 'BAD_CODE', message: '请输入兑换码' })
    try {
      const res = await redeemPoints(ctx, owner, code)
      return json(200, { ok: true, already: res.already, points: res.points, balance: res.balance })
    } catch (error) {
      if (error instanceof RedeemError) {
        return json(error.status, { ok: false, error: error.code, message: error.message })
      }
      throw error
    }
  }

  // ---------- POST /api/points/order-close（本人待支付订单主动关闭） ----------
  if (ctx.method === 'POST' && segs[0] === 'order-close' && segs.length === 1) {
    if (!owner) return visitorRequiredResp()
    const body = (ctx.body ?? {}) as { orderId?: unknown }
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : ''
    const local = await findOwnOrder(ctx, orderId, owner)
    if (!local) return json(404, { ok: false, error: 'ORDER_NOT_FOUND', message: '订单不存在或不属于当前访客' })
    if (local.status === 'paid' || local.status === 'closed' || local.status === 'refunded') {
      const message = local.status === 'paid' ? '订单已支付，无法关闭' : '订单已关闭，无法重复操作'
      return json(409, { ok: false, error: 'ORDER_NOT_CLOSABLE', message })
    }
    const resolved = resolvePaymentConfig(ctx)
    if (!resolved.config) {
      return json(503, { ok: false, error: 'PAYMENT_NOT_CONFIGURED', message: '在线支付尚未配置，请稍后再试' })
    }
    try {
      // 关闭前先向平台核验一次：若实际已支付则按正常入账返回 paid，避免误关已付订单。
      const remote = await platformFindOrder(ctx, resolved.config, orderId, { refresh: true })
      const result = await closeOrderWithRemote(ctx, resolved.config, local, remote)
      return json(200, { ok: true, ...result, order: orderView(result.order ?? local) })
    } catch (error) {
      const safe = safeError(error, '关闭订单失败，请稍后重试')
      return json(safe.status, { ok: false, error: safe.code, message: safe.message })
    }
  }

  // ---------- PAY-12 高清导出付费档位：预扣 / 结算 / 失败退款（幂等业务键 videoId:attemptId） ----------
  const parseExportAttempt = (body: Record<string, unknown>) => {
    const videoId = typeof body.videoId === 'string' ? body.videoId.trim() : ''
    const attemptId = typeof body.attemptId === 'string' ? body.attemptId.trim() : ''
    if (!videoId || !attemptId || attemptId.length > 64 || !EXPORT_ATTEMPT_RE.test(attemptId)) {
      return { error: json(400, { ok: false, error: 'BAD_EXPORT_ATTEMPT', message: '导出任务标识无效' }) }
    }
    return { videoId, attemptId }
  }
  const ownedVideoId = async (videoId: string) => {
    const video = await ctx.cloud.db.table('videos').where('id', videoId).first()
    return !!(video && video.visitor_id === owner)
  }

  if (ctx.method === 'POST' && segs[0] === 'export-hold' && segs.length === 1) {
    if (!owner) return visitorRequiredResp()
    const parsed = parseExportAttempt((ctx.body ?? {}) as Record<string, unknown>)
    if (parsed.error) return parsed.error
    if (!(await ownedVideoId(parsed.videoId))) {
      return json(404, { ok: false, error: 'VIDEO_NOT_FOUND', message: '作品不存在或不属于当前账号' })
    }
    const cost = resolveExportHdCost(ctx.env)
    let balance = await getBalance(ctx, owner)
    if (cost <= 0) {
      return json(200, { ok: true, free: true, attemptId: parsed.attemptId, amount: 0, balance, already: false })
    }
    await sweepStaleExportHolds(ctx, owner)
    balance = await getBalance(ctx, owner)
    const bizId = exportAttemptBizId(parsed.videoId, parsed.attemptId)
    const existing = await ctx.cloud.db
      .table('points_holds')
      .where('biz_type', EXPORT_HOLD_BIZ)
      .where('biz_id', bizId)
      .first()
    if (existing && existing.visitor_id !== owner) {
      return json(409, { ok: false, error: 'EXPORT_ATTEMPT_CONFLICT', message: '导出任务标识冲突，请重试' })
    }
    if (existing?.status === 'refunded') {
      return json(409, { ok: false, error: 'EXPORT_HOLD_REFUNDED', message: '该导出任务已退款，请重新发起导出' })
    }
    // 幂等优先于余额校验：同一 attemptId 已经预扣/结算过，即使当前余额已不足（恰好用完），重复提交仍应返回已受理而不是 402。
    if (existing) {
      const expiresAt = Number(existing.created_at ?? 0)
      return json(200, {
        ok: true,
        free: false,
        attemptId: parsed.attemptId,
        amount: cost,
        balance,
        already: true,
        holdStatus: existing.status || 'held',
        expiresAt: Number.isFinite(expiresAt) ? exportHoldExpiresAt(ctx.env, expiresAt) : null,
      })
    }
    if (balance < cost) {
      return json(402, {
        ok: false,
        error: 'INSUFFICIENT_POINTS',
        message: `积分不足：高清导出需要 ${cost} 积分，当前余额 ${balance}`,
        needed: cost,
        balance,
      })
    }
    try {
      const res = await holdPoints(ctx, {
        owner,
        bizType: EXPORT_HOLD_BIZ,
        bizId,
        amount: cost,
        memo: '高清导出 · 高码率成片',
      })
      return json(200, {
        ok: true,
        free: false,
        attemptId: parsed.attemptId,
        amount: cost,
        balance: res.balance,
        already: res.already,
        holdStatus: res.hold?.status || 'held',
        expiresAt: res.hold?.created_at ? exportHoldExpiresAt(ctx.env, Number(res.hold.created_at)) : null,
      })
    } catch (error) {
      if (error instanceof PointsBalanceError) {
        const latest = await getBalance(ctx, owner)
        return json(402, {
          ok: false,
          error: 'INSUFFICIENT_POINTS',
          message: `积分不足：高清导出需要 ${cost} 积分，当前余额 ${latest}`,
          needed: cost,
          balance: latest,
        })
      }
      throw error
    }
  }

  if (ctx.method === 'POST' && segs[0] === 'export-settle' && segs.length === 1) {
    if (!owner) return visitorRequiredResp()
    const parsed = parseExportAttempt((ctx.body ?? {}) as Record<string, unknown>)
    if (parsed.error) return parsed.error
    if (!(await ownedVideoId(parsed.videoId))) {
      return json(404, { ok: false, error: 'VIDEO_NOT_FOUND', message: '作品不存在或不属于当前账号' })
    }
    const cost = resolveExportHdCost(ctx.env)
    const balanceNow = await getBalance(ctx, owner)
    if (cost <= 0) {
      return json(200, { ok: true, free: true, attemptId: parsed.attemptId, settled: false, already: false, balance: balanceNow })
    }
    await sweepStaleExportHolds(ctx, owner)
    const bizId = exportAttemptBizId(parsed.videoId, parsed.attemptId)
    const hold = await ctx.cloud.db
      .table('points_holds')
      .where('biz_type', EXPORT_HOLD_BIZ)
      .where('biz_id', bizId)
      .first()
    if (!hold || hold.visitor_id !== owner) {
      return json(404, { ok: false, error: 'EXPORT_HOLD_NOT_FOUND', message: '未找到本次高清导出的预扣记录' })
    }
    if (hold.status === 'refunded') {
      return json(409, { ok: false, error: 'EXPORT_HOLD_REFUNDED', message: '本次导出预扣已退款，无法结算' })
    }
    if (hold.status === 'settled') {
      return json(200, { ok: true, free: false, attemptId: parsed.attemptId, settled: false, already: true, balance: balanceNow })
    }
    const res = await settleHold(ctx, { owner, bizType: EXPORT_HOLD_BIZ, bizId })
    return json(200, {
      ok: true,
      free: false,
      attemptId: parsed.attemptId,
      settled: res.settled,
      already: !res.settled,
      balance: res.balance,
    })
  }

  if (ctx.method === 'POST' && segs[0] === 'export-refund' && segs.length === 1) {
    if (!owner) return visitorRequiredResp()
    const parsed = parseExportAttempt((ctx.body ?? {}) as Record<string, unknown>)
    if (parsed.error) return parsed.error
    if (!(await ownedVideoId(parsed.videoId))) {
      return json(404, { ok: false, error: 'VIDEO_NOT_FOUND', message: '作品不存在或不属于当前账号' })
    }
    const cost = resolveExportHdCost(ctx.env)
    const balanceNow = await getBalance(ctx, owner)
    if (cost <= 0) {
      return json(200, { ok: true, free: true, attemptId: parsed.attemptId, found: true, refunded: false, already: true, balance: balanceNow })
    }
    await sweepStaleExportHolds(ctx, owner)
    const bizId = exportAttemptBizId(parsed.videoId, parsed.attemptId)
    const hold = await ctx.cloud.db
      .table('points_holds')
      .where('biz_type', EXPORT_HOLD_BIZ)
      .where('biz_id', bizId)
      .first()
    if (!hold || hold.visitor_id !== owner) {
      return json(200, { ok: true, free: false, attemptId: parsed.attemptId, found: false, refunded: false, already: false, balance: await getBalance(ctx, owner) })
    }
    if (hold.status === 'settled') {
      return json(409, { ok: false, error: 'EXPORT_ALREADY_SETTLED', message: '本次高清导出已成功结算，无法退款' })
    }
    if (hold.status === 'refunded') {
      // 已被 TTL 清扫退款：回读新鲜余额（balanceNow 是清扫前快照，不能用）
      return json(200, { ok: true, free: false, attemptId: parsed.attemptId, found: true, refunded: false, already: true, balance: await getBalance(ctx, owner) })
    }
    const res = await refundHold(ctx, {
      owner,
      bizType: EXPORT_HOLD_BIZ,
      bizId,
      memo: '高清导出失败/取消自动退款',
    })
    return json(200, {
      ok: true,
      free: false,
      attemptId: parsed.attemptId,
      found: res.found,
      refunded: res.refunded,
      already: !res.refunded,
      balance: res.balance,
    })
  }

  return json(405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: '不支持的请求' })
}
