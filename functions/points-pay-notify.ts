// 平台支付回调：POST /api/points-pay-notify
// 只把 body.outTradeNo 当查单线索，不信任 body 里的金额/状态；必须向平台查单确认 paid|fulfilled
// 且业务单号/平台单号/金额/项目一致后才幂等入账（与前端回跳轮询同一核验路径）。
// PAY-07：统一经 syncOrderWithPlatform 观察平台 refunded——已支付订单触发逆向撤销，待支付订单落退款口径；
// 验单失败 / 单号金额不一致 / 查单异常均接入结构化告警（不阻断主流程）。
import { resolvePaymentConfig } from './_shared/payments'
import { ALERT_TYPES, alertPointsAnomaly, findOrderById, syncOrderWithPlatform } from './_shared/points'

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' }
function json(status: number, body: unknown) {
  return { __adepHttp: { status, headers: JSON_HEADERS, body } }
}

export default async function pointsPayNotify(ctx: AdepContext) {
  if (ctx.method !== 'POST') return json(405, { ok: false, error: 'METHOD_NOT_ALLOWED' })
  const body = (ctx.body ?? {}) as { outTradeNo?: unknown }
  const outTradeNo = typeof body.outTradeNo === 'string' ? body.outTradeNo.trim() : ''
  if (!outTradeNo) return json(400, { ok: false, error: 'INVALID_OUT_TRADE_NO' })
  const local = await findOrderById(ctx, outTradeNo)
  if (!local) return json(200, { ok: true, credited: false, ignored: true })

  const resolved = resolvePaymentConfig(ctx)
  if (!resolved.config) return json(503, { ok: false, error: 'PAYMENT_NOT_CONFIGURED' })
  try {
    const res = await syncOrderWithPlatform(ctx, resolved.config, local)
    return json(200, {
      ok: true,
      credited: res.credited,
      paid: res.paid,
      closed: res.closed,
      status: res.status,
      balance: res.balance,
    })
  } catch (error) {
    await alertPointsAnomaly(ctx, ALERT_TYPES.VERIFY_FAILED, {
      outTradeNo,
      error: error instanceof Error ? error.message : String(error),
    })
    return json(502, { ok: false, error: 'PAYMENT_VERIFY_FAILED' })
  }
}
