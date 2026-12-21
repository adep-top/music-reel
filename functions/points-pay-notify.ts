// 平台支付回调：POST /api/points-pay-notify
// 只把 body.outTradeNo 当查单线索，不信任 body 里的金额/状态；必须向平台查单确认 paid|fulfilled
// 且业务单号/平台单号/金额/项目一致后才幂等入账（与前端回跳轮询同一核验路径）。
import {
  isPlatformPaid,
  platformFindOrder,
  resolvePaymentConfig,
  type PlatformOrder,
} from './_shared/payments'
import { creditPaidOrder, findOrderById, getBalance } from './_shared/points'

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
  if (local.status === 'paid') {
    return json(200, { ok: true, credited: false, paid: true, balance: await getBalance(ctx, String(local.visitor_id ?? '')) })
  }
  if (local.status === 'closed') {
    return json(200, { ok: true, credited: false, paid: false, closed: true })
  }
  const resolved = resolvePaymentConfig(ctx)
  if (!resolved.config) return json(503, { ok: false, error: 'PAYMENT_NOT_CONFIGURED' })
  try {
    const remote = await platformFindOrder(ctx, resolved.config, outTradeNo)
    if (!isPlatformPaid(remote)) {
      return json(200, { ok: true, credited: false, paid: false, status: remote?.status ?? 'pending' })
    }
    const res = await creditPaidOrder(ctx, local, remote as PlatformOrder, resolved.config)
    return json(200, { ok: true, credited: res.credited, paid: true, balance: res.balance })
  } catch {
    return json(502, { ok: false, error: 'PAYMENT_VERIFY_FAILED' })
  }
}
