// 发票云函数（PAY-05）：音乐站侧平台发票 API 代理。
//   GET  /api/invoices/titles            发票抬头列表
//   POST /api/invoices/titles            新增抬头
//   PUT  /api/invoices/titles/:titleId   修改抬头
//   DELETE /api/invoices/titles/:titleId 删除抬头
//   GET  /api/invoices/eligible-orders   可开票订单（本人已支付且未开票）
//   POST /api/invoices                   提交开票申请（titleId / orderIds / note）
//   GET  /api/invoices                   申请记录列表
//   GET  /api/invoices/:applicationId    申请详情
//   GET  /api/invoices/:applicationId/file  私有下载电子发票（JSON + base64，no-store）
// 安全口径：externalUserRef 一律取自服务端解析出的归属（会话账号或 x-visitor-id 游客），绝不接受客户端传入的访客 / 项目标识；
// 项目 Key 只从 ctx.env 读取并出现在服务端请求头，不下发前端、不写日志与响应。
import { pathSegments, visitorRequiredResp } from './_shared/util'
import { resolveIdentity, SESSION_INVALID, sessionInvalidResp } from './_shared/identity'
import {
  InvoiceGatewayError,
  resolveInvoiceConfig,
  validateTitleInput,
  validateApplyInput,
  listTitles,
  createTitle,
  updateTitle,
  deleteTitle,
  listEligibleOrders,
  applyInvoice,
  listApplications,
  getApplication,
  assertOrdersInvoiceable,
  downloadInvoiceFile,
} from './_shared/invoices'
import { findOrdersByAnyIds } from './_shared/points'

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' }

function json(status: number, body: unknown, headers?: Record<string, string>) {
  return { __adepHttp: { status, headers: { ...JSON_HEADERS, ...(headers ?? {}) }, body } }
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

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/

function safeError(error: unknown): { status: number; code: string; message: string } {
  if (error instanceof InvoiceGatewayError) {
    // 4xx 业务状态（400/404/409/413）原样透传；INVOICE_LOOKUP_INCOMPLETE 保留 503；
    // 其余落 502 友好文案，不泄露上游细节。
    const status =
      error.status >= 400 && error.status < 500
        ? error.status
        : error.code === 'INVOICE_LOOKUP_INCOMPLETE'
          ? 503
          : 502
    return { status, code: error.code, message: error.message }
  }
  return { status: 502, code: 'INVOICE_GATEWAY_ERROR', message: '发票服务暂时不可用，请稍后再试' }
}

/** Uint8Array → base64（分块 String.fromCharCode，避免大文件栈溢出；与 audio.ts 同口径）。 */
function b64(bytes: Uint8Array): string {
  let s = ''
  const CH = 0x8000
  for (let i = 0; i < bytes.length; i += CH) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH) as unknown as number[])
  }
  return btoa(s)
}

export default async function invoices(ctx: AdepContext) {
  const segs = pathSegments(ctx, 'invoices')
  const identity = await resolveIdentity(ctx)
  if (identity === SESSION_INVALID) return sessionInvalidResp()
  const owner = identity.owner
  if (!owner) return visitorRequiredResp()

  const cfg = resolveInvoiceConfig(ctx)
  if (!cfg) {
    return json(503, { ok: false, error: 'INVOICE_NOT_CONFIGURED', message: '发票服务尚未配置，请稍后再试' })
  }

  try {
    // ---------- 抬头簿 ----------
    if (segs[0] === 'titles' && segs.length === 1) {
      if (ctx.method === 'GET') {
        const titles = await listTitles(ctx, cfg, owner)
        return json(200, { ok: true, titles })
      }
      if (ctx.method === 'POST') {
        const v = validateTitleInput(ctx.body)
        if (!v.ok) return json(400, { ok: false, error: v.code, message: v.message })
        const title = await createTitle(ctx, cfg, owner, v.title)
        return json(200, { ok: true, title })
      }
    }

    if (segs[0] === 'titles' && segs.length === 2) {
      const titleId = segs[1]
      if (!ID_RE.test(titleId)) {
        return json(400, { ok: false, error: 'INVOICE_BAD_TITLE_ID', message: '发票抬头标识不正确' })
      }
      if (ctx.method === 'PUT') {
        const v = validateTitleInput(ctx.body)
        if (!v.ok) return json(400, { ok: false, error: v.code, message: v.message })
        const title = await updateTitle(ctx, cfg, owner, titleId, v.title)
        return json(200, { ok: true, title })
      }
      if (ctx.method === 'DELETE') {
        await deleteTitle(ctx, cfg, owner, titleId)
        return json(200, { ok: true })
      }
    }

    // ---------- 可开票订单 ----------
    if (segs[0] === 'eligible-orders' && segs.length === 1 && ctx.method === 'GET') {
      const q = (ctx.query ?? {}) as Record<string, unknown>
      const limit = intParam(q.limit, 20, 100)
      const offset = intParam(q.offset, 0, 100000)
      const res = await listEligibleOrders(ctx, cfg, owner, limit, offset)
      // 应用侧兜底（P10-T1）：平台可能滞后返回已退款订单；平台 status=refunded 或
      // 本地 points_orders（outTradeNo = 本地订单号）已退款的一律过滤，并同步扣减 total。
      const localOrders = await findOrdersByAnyIds(ctx, res.orders.map((o) => o.outTradeNo))
      const refundedLocal = new Set(localOrders.filter((o) => o.status === 'refunded').map((o) => o.orderId))
      const orders = res.orders.filter((o) => o.status !== 'refunded' && !refundedLocal.has(o.outTradeNo))
      const hidden = res.orders.length - orders.length
      return json(200, { ok: true, orders, total: Math.max(0, res.total - hidden) })
    }

    // ---------- 申请列表 / 提交申请 ----------
    if (segs.length === 0) {
      if (ctx.method === 'GET') {
        const q = (ctx.query ?? {}) as Record<string, unknown>
        const limit = intParam(q.limit, 20, 100)
        const offset = intParam(q.offset, 0, 100000)
        const res = await listApplications(ctx, cfg, owner, limit, offset)
        return json(200, { ok: true, ...res })
      }
      if (ctx.method === 'POST') {
        const v = validateApplyInput(ctx.body)
        if (!v.ok) return json(400, { ok: false, error: v.code, message: v.message })
        // 提交前预检（P10-T1）：拒绝已退款 / 已开票 / 已不在平台可开票列表中的订单，不发起申请。
        await assertOrdersInvoiceable(ctx, cfg, owner, v.orderIds)
        const application = await applyInvoice(ctx, cfg, owner, v)
        return json(200, { ok: true, application })
      }
    }

    // ---------- 申请文件下载（私有读，JSON + base64，no-store） ----------
    if (segs[1] === 'file' && segs.length === 2 && ctx.method === 'GET') {
      const applicationId = segs[0]
      if (!ID_RE.test(applicationId)) {
        return json(400, { ok: false, error: 'INVOICE_BAD_APPLICATION_ID', message: '发票申请标识不正确' })
      }
      const download = await downloadInvoiceFile(ctx, cfg, owner, applicationId)
      return json(
        200,
        {
          ok: true,
          fileName: download.fileName,
          fileSize: download.fileSize,
          fileContentType: download.contentType,
          dataBase64: b64(download.data),
        },
        { 'cache-control': 'no-store' },
      )
    }

    // ---------- 申请详情 ----------
    if (segs.length === 1 && ctx.method === 'GET') {
      const applicationId = segs[0]
      if (!ID_RE.test(applicationId)) {
        return json(400, { ok: false, error: 'INVOICE_BAD_APPLICATION_ID', message: '发票申请标识不正确' })
      }
      const application = await getApplication(ctx, cfg, owner, applicationId)
      return json(200, { ok: true, application })
    }

    return json(405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: '不支持的请求' })
  } catch (error) {
    const safe = safeError(error)
    return json(safe.status, { ok: false, error: safe.code, message: safe.message })
  }
}
