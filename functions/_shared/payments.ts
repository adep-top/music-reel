// adep 平台项目支付客户端：Music Reel 积分充值统一经平台下单 + 托管收银台，不直接接触微信/支付宝商户凭据。
// 配置来自项目 env（全部仅服务端，禁止下发前端）：
//   ADEP_PAYMENT_BASE_URL  平台地址，缺省 https://adep.top
//   ADEP_PAYMENT_PROJECT_ID  平台项目 ID（必填）
//   ADEP_PAYMENT_API_KEY   项目 API Key（必填，secret）
//   ADEP_PAYMENT_CHANNEL   仅联调开关：设为 sandbox 时强制走沙盒（测试用）；真实渠道由 adep 平台
//                          `GET /api/v1/billing/payment-methods` 统一控制，应用侧不再做渠道启停
//   APP_PUBLIC_URL         应用对外地址，缺省 https://music-reel.adep.top（用于回跳/回调域名校验）
import { externalFetch, withTimeout } from './util'

export interface PointsPackage {
  id: string
  points: number
  amountFen: number
  label: string
  desc: string
}

export const POINTS_PACKAGES: readonly PointsPackage[] = [
  { id: 'p10', points: 10, amountFen: 100, label: '体验包', desc: '10 积分 · 适合尝鲜' },
  { id: 'p60', points: 60, amountFen: 500, label: '常用包', desc: '60 积分 · 高频创作' },
  { id: 'p150', points: 150, amountFen: 1000, label: '超值包', desc: '150 积分 · 单积分更划算' },
]

export function packageById(id: string): PointsPackage | null {
  return POINTS_PACKAGES.find((item) => item.id === id) ?? null
}

export interface PaymentRuntimeConfig {
  baseUrl: string
  projectId: string
  apiKey: string
  appPublicUrl: string
  /** 仅联调：ADEP_PAYMENT_CHANNEL=sandbox 时强制走沙盒，真实渠道开关不由本应用控制。 */
  sandbox: boolean
}

export interface ResolvePaymentConfigResult {
  config: PaymentRuntimeConfig | null
  missing: string[]
}

function envOf(ctx: AdepContext, key: string): string {
  const raw = ctx.env?.[key]
  return typeof raw === 'string' ? raw.trim() : ''
}

export function resolvePaymentConfig(ctx: AdepContext): ResolvePaymentConfigResult {
  const projectId = envOf(ctx, 'ADEP_PAYMENT_PROJECT_ID')
  const apiKey = envOf(ctx, 'ADEP_PAYMENT_API_KEY')
  const missing: string[] = []
  if (!projectId) missing.push('ADEP_PAYMENT_PROJECT_ID')
  if (!apiKey) missing.push('ADEP_PAYMENT_API_KEY')
  if (missing.length) return { config: null, missing }
  return {
    config: {
      baseUrl: (envOf(ctx, 'ADEP_PAYMENT_BASE_URL') || 'https://adep.top').replace(/\/+$/, ''),
      projectId,
      apiKey,
      sandbox: envOf(ctx, 'ADEP_PAYMENT_CHANNEL') === 'sandbox',
      appPublicUrl: (envOf(ctx, 'APP_PUBLIC_URL') || 'https://music-reel.adep.top').replace(/\/+$/, ''),
    },
    missing: [],
  }
}

export class PaymentGatewayError extends Error {
  status: number
  code: string
  constructor(message: string, status = 502, code = 'PAYMENT_GATEWAY_ERROR') {
    super(message)
    this.name = 'PaymentGatewayError'
    this.status = status
    this.code = code
  }
}

export interface PlatformOrder {
  orderNo: string
  outTradeNo: string
  projectId: string
  channel: string
  amountMinor: number
  currency: string
  status: string
  paidAt: string | null
  fulfilledAt: string | null
}

export interface PlatformCreatedOrder {
  order: PlatformOrder
  payUrl: string
  checkoutUrl: string | null
  checkoutMode: string | null
  qrCode: string | null
}

/** 用户可选的支付渠道（项目 env 为 sandbox 时后端会强制走沙盒，不开放真实渠道）。 */
export const CLIENT_PAYMENT_CHANNELS = ['wechatpay', 'alipay'] as const
export type ClientPaymentChannel = (typeof CLIENT_PAYMENT_CHANNELS)[number]

export function normalizeClientPaymentChannel(raw: unknown): ClientPaymentChannel | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim().toLowerCase()
  return value === 'wechatpay' || value === 'alipay' ? value : null
}

/**
 * 平台当前启用的前端可选渠道：以 adep 平台公开目录 `GET /api/v1/billing/payment-methods`
 * 为唯一真相源（渠道启停由平台管理后台开关 + 平台凭据决定，应用侧不再读任何渠道开关 env）。
 * 平台返回空数组 ⇒ 前端无可选渠道（如实展示「在线支付暂未开放」）；
 * 仅当平台目录暂时读不到时回落默认 wechatpay，避免整页因平台瞬断而不可用（下单仍由平台终审）。
 */
export async function fetchPlatformPaymentChannels(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig
): Promise<ClientPaymentChannel[]> {
  if (cfg.sandbox) return []
  try {
    const resp = await withTimeout(
      externalFetch(ctx, `${cfg.baseUrl}/api/v1/billing/payment-methods`, {
        method: 'GET',
        headers: { accept: 'application/json' },
      }),
      8000
    )
    if (resp.ok) {
      const data = (await resp.json()) as { channels?: Array<{ id?: unknown }> }
      const ids = Array.isArray(data?.channels) ? data.channels.map((c) => c?.id) : []
      const parsed: ClientPaymentChannel[] = []
      for (const raw of ids) {
        const channel = normalizeClientPaymentChannel(raw)
        if (channel && !parsed.includes(channel)) parsed.push(channel)
      }
      return parsed
    }
  } catch {
    // 平台目录瞬时不可达：走下方回落，不阻断页面。
  }
  return ['wechatpay']
}

async function readError(resp: { json(): Promise<unknown> }, fallback: string): Promise<string> {
  try {
    const data = (await resp.json()) as { message?: string; error?: { message?: string } | string }
    const msg = typeof data?.error === 'object' ? data?.error?.message : data?.message || data?.error
    return typeof msg === 'string' && msg.trim() ? msg.trim() : fallback
  } catch {
    return fallback
  }
}

export async function platformCreateOrder(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig,
  input: {
    outTradeNo: string
    amountMinor: number
    subject: string
    channel: string
    externalUserRef: string
    /** 支付成功后的原应用地址（平台托管页收银完成后通知原标签并自动关闭支付标签）。 */
    returnUrl: string
    callbackUrl: string
  }
): Promise<PlatformCreatedOrder> {
  const url = `${cfg.baseUrl}/api/v1/projects/${encodeURIComponent(cfg.projectId)}/payments/orders`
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
        body: JSON.stringify({
          outTradeNo: input.outTradeNo,
          amountMinor: input.amountMinor,
          subject: input.subject,
          channel: input.channel,
          externalUserRef: input.externalUserRef,
          returnUrl: input.returnUrl,
          // 统一下单 returnMode=platform：支付成功后先回平台托管收银页 /pay/:orderNo，
          // 由平台页通知原标签（postMessage）并自动关闭支付标签。
          returnMode: 'platform',
          callbackUrl: input.callbackUrl,
        }),
      }),
      12000
    )
  } catch (error) {
    throw new PaymentGatewayError(
      error instanceof Error && error.message === 'TIMEOUT' ? '支付平台响应超时' : '无法连接支付平台'
    )
  }
  if (!resp.ok) {
    const message = await readError(resp, `支付平台下单失败（HTTP ${resp.status}）`)
    throw new PaymentGatewayError(message)
  }
  const data = (await resp.json()) as {
    order?: PlatformOrder
    payUrl?: string
    checkout?: { checkoutUrl?: unknown; checkoutMode?: unknown; qrCode?: unknown }
  }
  if (!data?.order?.orderNo || !data?.payUrl) {
    throw new PaymentGatewayError('支付平台返回异常（缺少订单或收银台地址）')
  }
  return {
    order: data.order,
    payUrl: data.payUrl,
    checkoutUrl: typeof data.checkout?.checkoutUrl === 'string' ? data.checkout.checkoutUrl : null,
    checkoutMode: typeof data.checkout?.checkoutMode === 'string' ? data.checkout.checkoutMode : null,
    qrCode: typeof data.checkout?.qrCode === 'string' ? data.checkout.qrCode : null,
  }
}

export async function platformFindOrder(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig,
  outTradeNo: string,
  opts?: { refresh?: boolean }
): Promise<PlatformOrder | null> {
  const url =
    `${cfg.baseUrl}/api/v1/projects/${encodeURIComponent(cfg.projectId)}/payments/order-by-out-trade` +
    `?outTradeNo=${encodeURIComponent(outTradeNo)}${opts?.refresh ? '&refresh=1' : ''}`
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
      error instanceof Error && error.message === 'TIMEOUT' ? '支付平台查询超时' : '无法连接支付平台'
    )
  }
  if (resp.status === 404) return null
  if (!resp.ok) {
    const message = await readError(resp, `支付平台查单失败（HTTP ${resp.status}）`)
    throw new PaymentGatewayError(message)
  }
  const data = (await resp.json()) as { order?: PlatformOrder }
  return data?.order ?? null
}

export function isPlatformPaid(order: PlatformOrder | null): boolean {
  return !!order && (order.status === 'paid' || order.status === 'fulfilled')
}

export function isPlatformClosed(order: PlatformOrder | null): boolean {
  return !!order && ['closed', 'refunded', 'cancelled', 'expired'].includes(order.status)
}

/** 校验平台订单与本地订单逐项一致，防串单 / 金额不符。 */
export function assertPlatformOrderMatches(
  local: { id: string; amount_fen: number; platform_order_no: string | null },
  remote: PlatformOrder,
  cfg: PaymentRuntimeConfig
): void {
  if (remote.outTradeNo !== local.id) throw new PaymentGatewayError('平台订单业务号不匹配', 409, 'PAYMENT_VERIFY_FAILED')
  if (remote.projectId !== cfg.projectId) throw new PaymentGatewayError('平台订单项目不匹配', 409, 'PAYMENT_VERIFY_FAILED')
  if (Number(remote.amountMinor) !== Number(local.amount_fen)) {
    throw new PaymentGatewayError('平台订单金额不匹配', 409, 'PAYMENT_VERIFY_FAILED')
  }
  if (local.platform_order_no && remote.orderNo !== local.platform_order_no) {
    throw new PaymentGatewayError('平台订单号不匹配', 409, 'PAYMENT_VERIFY_FAILED')
  }
}
