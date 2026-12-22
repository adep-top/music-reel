// adep 平台发票 API 客户端（PAY-05）：音乐站只做抬头管理 / 可开票订单查询 / 提交申请 / 记录查看 / 私有文件下载。
// 配置复用服务端支付 env（ADEP_PAYMENT_BASE_URL / ADEP_PAYMENT_PROJECT_ID / ADEP_PAYMENT_API_KEY），
// 项目 Key 只在服务端请求头里出现，绝不下发前端、不写进日志或响应。
import { externalFetch, withTimeout } from './util'
import { resolvePaymentConfig, PaymentGatewayError } from './payments'
import type { PaymentRuntimeConfig } from './payments'
import { findOrdersByAnyIds } from './points'

export const INVOICE_TITLE_TYPES = ['personal', 'company'] as const
export const INVOICE_APPLICATION_STATUSES = ['pending', 'issuing', 'issued', 'rejected'] as const

/** 有效发票申请状态（占用订单、阻止再开票 / 退款）；rejected 视为释放订单。 */
export const INVOICE_ACTIVE_APPLICATION_STATUSES = ['pending', 'issuing', 'issued'] as const

/** 按访客扫描平台申请列表的最大页数（每页 100 条，共 2000 条）；超出仍无法判定时 fail-closed 抛 503。 */
export const INVOICE_APPLICATION_LOOKUP_MAX_PAGES = 20
const INVOICE_LOOKUP_PAGE_SIZE = 100

/** 抬头类别中文标签（company=企业 / personal=个人）。 */
export const INVOICE_TITLE_TYPE_LABELS: Record<string, string> = {
  personal: '个人',
  company: '企业',
}

/** 申请状态中文标签（pending 待处理 / issuing 处理中 / issued 已开具 / rejected 已驳回）。 */
export const INVOICE_STATUS_LABELS: Record<string, string> = {
  pending: '待处理',
  issuing: '处理中',
  issued: '已开具',
  rejected: '已驳回',
}

/** 发票文件大小上限：10 MiB（与平台口径一致；PDF/OFD/图片票据）。 */
export const INVOICE_MAX_FILE_BYTES = 10 * 1024 * 1024

const LIMITS = {
  title: 100,
  email: 254,
  phone: 40,
  address: 200,
  bankName: 100,
  bankAccount: 60,
  note: 200,
  orderIds: 50,
} as const

const TAX_ID_PATTERN = /^[0-9A-Z]{15,20}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_PATTERN = /^[0-9+\-\s]{3,40}$/

/** 平台发票网关错误：status 透传上游 4xx（400/404/409），网络/超时/5xx 落 502 友好文案。 */
export class InvoiceGatewayError extends PaymentGatewayError {
  constructor(message: string, status = 502, code = 'INVOICE_GATEWAY_ERROR') {
    super(message, status, code)
    this.name = 'InvoiceGatewayError'
  }
}

export interface InvoiceTitleInput {
  titleType: string
  title: string
  taxId: string
  email: string
  phone: string
  address: string
  bankName: string
  bankAccount: string
  isDefault: boolean
}

export interface InvoiceTitleView {
  id: string
  titleType: string
  title: string
  taxId: string | null
  email: string
  phone: string | null
  address: string | null
  bankName: string | null
  bankAccount: string | null
  isDefault: boolean
  createdAt: string | null
  updatedAt: string | null
}

export interface InvoiceEligibleOrderView {
  id: string
  orderNo: string
  outTradeNo: string
  itemType: string | null
  subject: string | null
  amountMinor: number
  currency: string
  status: string
  paidAt: string | null
  createdAt: string | null
}

export interface InvoiceApplicationOrderView {
  orderId: string
  orderNo: string
  outTradeNo: string
  amountMinor: number
}

export interface InvoiceApplicationView {
  id: string
  applyNo: string
  title: InvoiceTitleView | null
  amountMinor: number
  currency: string
  status: string
  invoiceNo: string | null
  rejectReason: string | null
  note: string | null
  hasFile: boolean
  fileName: string | null
  fileSize: number | null
  fileContentType: string | null
  orders: InvoiceApplicationOrderView[]
  createdAt: string | null
  issuedAt: string | null
  rejectedAt: string | null
}

/** 取服务端发票配置；缺项目 ID / Key 时返回 null（调用方 fail loud 503，不向客户端泄露缺哪项）。 */
export function resolveInvoiceConfig(ctx: AdepContext): PaymentRuntimeConfig | null {
  const resolved = resolvePaymentConfig(ctx)
  return resolved.config
}

function str(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : ''
}

function bool(raw: unknown): boolean {
  return raw === true || raw === 'true'
}

export type TitleValidation =
  | { ok: true; title: InvoiceTitleInput }
  | { ok: false; code: string; message: string }

/** 抬头入参双重校验（前端 + 服务端）：企业抬头必填税号，邮箱格式必填，长度收窄。 */
export function validateTitleInput(raw: unknown): TitleValidation {
  const body = (raw ?? {}) as Record<string, unknown>
  const titleType = str(body.titleType).toLowerCase()
  if (titleType !== 'personal' && titleType !== 'company') {
    return { ok: false, code: 'INVOICE_BAD_TITLE_TYPE', message: '请选择抬头类型（个人 / 企业）' }
  }
  const title = str(body.title)
  if (title === '' || title.length > LIMITS.title) {
    return { ok: false, code: 'INVOICE_BAD_TITLE', message: `抬头名称需为 1~${LIMITS.title} 个字符` }
  }
  const taxId = str(body.taxId).toUpperCase()
  if (titleType === 'company' && taxId === '') {
    return { ok: false, code: 'INVOICE_TAX_ID_REQUIRED', message: '企业抬头必须填写纳税人识别号' }
  }
  if (taxId !== '' && !TAX_ID_PATTERN.test(taxId)) {
    return { ok: false, code: 'INVOICE_BAD_TAX_ID', message: '纳税人识别号需为 15~20 位大写字母或数字' }
  }
  const email = str(body.email)
  if (email === '' || email.length > LIMITS.email || !EMAIL_PATTERN.test(email)) {
    return { ok: false, code: 'INVOICE_BAD_EMAIL', message: '接收邮箱格式不正确' }
  }
  const phone = str(body.phone)
  if (phone !== '' && !PHONE_PATTERN.test(phone)) {
    return { ok: false, code: 'INVOICE_BAD_PHONE', message: '联系电话格式不正确（3~40 位数字、+、- 或空格）' }
  }
  const address = str(body.address)
  if (address.length > LIMITS.address) {
    return { ok: false, code: 'INVOICE_BAD_ADDRESS', message: `地址不能超过 ${LIMITS.address} 个字符` }
  }
  const bankName = str(body.bankName)
  if (bankName.length > LIMITS.bankName) {
    return { ok: false, code: 'INVOICE_BAD_BANK_NAME', message: `开户行不能超过 ${LIMITS.bankName} 个字符` }
  }
  const bankAccount = str(body.bankAccount)
  if (bankAccount.length > LIMITS.bankAccount) {
    return { ok: false, code: 'INVOICE_BAD_BANK_ACCOUNT', message: `银行账号不能超过 ${LIMITS.bankAccount} 个字符` }
  }
  return {
    ok: true,
    title: {
      titleType,
      title,
      taxId,
      email,
      phone,
      address,
      bankName,
      bankAccount,
      isDefault: bool(body.isDefault),
    },
  }
}

export type ApplyValidation =
  | { ok: true; titleId: string; orderIds: string[]; note: string }
  | { ok: false; code: string; message: string }

/** 申请入参校验：抬头必填；订单为非空字符串数组、去重、数量上限；备注长度收窄。金额不信客户端。 */
export function validateApplyInput(raw: unknown): ApplyValidation {
  const body = (raw ?? {}) as Record<string, unknown>
  const titleId = str(body.titleId)
  if (titleId === '' || titleId.length > 64) {
    return { ok: false, code: 'INVOICE_BAD_TITLE_ID', message: '请选择发票抬头' }
  }
  const rawOrders = body.orderIds
  if (!Array.isArray(rawOrders)) {
    return { ok: false, code: 'INVOICE_BAD_ORDER_IDS', message: '请选择需要开票的订单' }
  }
  const orderIds: string[] = []
  for (const item of rawOrders) {
    const id = typeof item === 'string' ? item.trim() : ''
    if (id === '' || id.length > 64) {
      return { ok: false, code: 'INVOICE_BAD_ORDER_IDS', message: '订单标识格式不正确' }
    }
    if (!orderIds.includes(id)) orderIds.push(id)
  }
  if (orderIds.length === 0) {
    return { ok: false, code: 'INVOICE_BAD_ORDER_IDS', message: '请选择需要开票的订单' }
  }
  if (orderIds.length > LIMITS.orderIds) {
    return { ok: false, code: 'INVOICE_TOO_MANY_ORDERS', message: `一张申请最多合并 ${LIMITS.orderIds} 笔订单` }
  }
  const note = str(body.note)
  if (note.length > LIMITS.note) {
    return { ok: false, code: 'INVOICE_BAD_NOTE', message: `备注不能超过 ${LIMITS.note} 个字符` }
  }
  return { ok: true, titleId, orderIds, note }
}

// ---------- 平台请求封装 ----------

interface PlatformRequestInit {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  /** 平台子路径，如 /titles、/eligible-orders、''（申请根）。 */
  path?: string
  body?: unknown
  query?: Record<string, string>
}

async function platformRequest(ctx: AdepContext, cfg: PaymentRuntimeConfig, init: PlatformRequestInit) {
  const url = new URL(`${cfg.baseUrl}/api/v1/projects/${encodeURIComponent(cfg.projectId)}/invoices${init.path ?? ''}`)
  if (init.query) {
    for (const [k, v] of Object.entries(init.query)) url.searchParams.set(k, v)
  }
  let resp
  try {
    resp = await withTimeout(
      externalFetch(ctx, url.toString(), {
        method: init.method,
        headers: {
          authorization: `Bearer ${cfg.apiKey}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      }),
      12000,
    )
  } catch (error) {
    throw new InvoiceGatewayError(
      error instanceof Error && error.message === 'TIMEOUT' ? '发票平台响应超时' : '无法连接发票平台',
      502,
      'INVOICE_GATEWAY_ERROR',
    )
  }
  return resp
}

/** 解析平台统一错误信封：`{ error: { code, message } }` 或 `{ message, error }`；文案透传，不泄露上游地址 / Key。 */
async function readPlatformError(resp: { status: number; json(): Promise<unknown> }, fallback: string): Promise<never> {
  let code = 'INVOICE_PLATFORM_ERROR'
  let message = fallback
  try {
    const data = (await resp.json()) as {
      code?: string
      message?: string
      error?: { code?: string; message?: string } | string
    }
    const errObj = typeof data?.error === 'object' ? data.error : null
    const rawCode = errObj?.code ?? data?.code
    const rawMsg = errObj?.message ?? data?.message ?? data?.error
    if (typeof rawCode === 'string' && rawCode) code = rawCode
    if (typeof rawMsg === 'string' && rawMsg.trim()) message = rawMsg.trim()
  } catch {
    /* 响应体不可读时用兜底文案 */
  }
  // 401 属于项目 Key 无效 / 吊销，按配置问题回落 503，不把上游鉴权细节抛给用户。
  const status = resp.status === 401 ? 503 : resp.status
  throw new InvoiceGatewayError(message, status, code)
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function mapTitle(raw: unknown): InvoiceTitleView {
  const r = asRecord(raw)
  return {
    id: String(r.id ?? ''),
    titleType: String(r.titleType ?? 'personal'),
    title: String(r.title ?? ''),
    taxId: text(r.taxId),
    email: String(r.email ?? ''),
    phone: text(r.phone),
    address: text(r.address),
    bankName: text(r.bankName),
    bankAccount: text(r.bankAccount),
    isDefault: r.isDefault === true,
    createdAt: text(r.createdAt),
    updatedAt: text(r.updatedAt),
  }
}

function mapOrder(raw: unknown): InvoiceEligibleOrderView {
  const r = asRecord(raw)
  return {
    id: String(r.id ?? ''),
    orderNo: String(r.orderNo ?? ''),
    outTradeNo: String(r.outTradeNo ?? ''),
    itemType: text(r.itemType),
    subject: text(r.subject),
    amountMinor: num(r.amountMinor),
    currency: String(r.currency ?? 'CNY'),
    status: String(r.status ?? ''),
    paidAt: text(r.paidAt),
    createdAt: text(r.createdAt),
  }
}

function mapApplication(raw: unknown): InvoiceApplicationView {
  const r = asRecord(raw)
  const orders = Array.isArray(r.orders)
    ? r.orders.map((o) => {
        const x = asRecord(o)
        return {
          orderId: String(x.orderId ?? ''),
          orderNo: String(x.orderNo ?? ''),
          outTradeNo: String(x.outTradeNo ?? ''),
          amountMinor: num(x.amountMinor),
        }
      })
    : []
  const titleRaw = asRecord(r.title)
  return {
    id: String(r.id ?? ''),
    applyNo: String(r.applyNo ?? ''),
    title: titleRaw.id || titleRaw.title ? mapTitle(titleRaw) : null,
    amountMinor: num(r.amountMinor),
    currency: String(r.currency ?? 'CNY'),
    status: String(r.status ?? 'pending'),
    invoiceNo: text(r.invoiceNo),
    rejectReason: text(r.rejectReason),
    note: text(r.note),
    hasFile: r.hasFile === true,
    fileName: text(r.fileName),
    fileSize: r.fileSize == null ? null : num(r.fileSize),
    fileContentType: text(r.fileContentType),
    orders,
    createdAt: text(r.createdAt),
    issuedAt: text(r.issuedAt),
    rejectedAt: text(r.rejectedAt),
  }
}

// ---------- 对外服务方法（externalUserRef 一律取自服务端访客，绝不接受客户端传入） ----------

export async function listTitles(ctx: AdepContext, cfg: PaymentRuntimeConfig, visitor: string): Promise<InvoiceTitleView[]> {
  const resp = await platformRequest(ctx, cfg, { method: 'GET', path: '/titles', query: { externalUserRef: visitor } })
  if (!resp.ok) await readPlatformError(resp, '获取发票抬头失败')
  const data = (await resp.json()) as { titles?: unknown[] }
  return Array.isArray(data?.titles) ? data.titles.map(mapTitle) : []
}

export async function createTitle(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig,
  visitor: string,
  title: InvoiceTitleInput,
): Promise<InvoiceTitleView> {
  const resp = await platformRequest(ctx, cfg, {
    method: 'POST',
    path: '/titles',
    query: { externalUserRef: visitor },
    body: { externalUserRef: visitor, ...title },
  })
  if (!resp.ok) await readPlatformError(resp, '保存发票抬头失败')
  const data = (await resp.json()) as { title?: unknown }
  return mapTitle(data?.title ?? {})
}

export async function updateTitle(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig,
  visitor: string,
  titleId: string,
  title: InvoiceTitleInput,
): Promise<InvoiceTitleView> {
  const url = `${cfg.baseUrl}/api/v1/projects/${encodeURIComponent(cfg.projectId)}/invoices/titles/${encodeURIComponent(titleId)}?externalUserRef=${encodeURIComponent(visitor)}`
  let putResp
  try {
    putResp = await withTimeout(
      externalFetch(ctx, url, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${cfg.apiKey}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({ externalUserRef: visitor, ...title }),
      }),
      12000,
    )
  } catch (error) {
    throw new InvoiceGatewayError(
      error instanceof Error && error.message === 'TIMEOUT' ? '发票平台响应超时' : '无法连接发票平台',
      502,
      'INVOICE_GATEWAY_ERROR',
    )
  }
  if (!putResp.ok) await readPlatformError(putResp, '修改发票抬头失败')
  const data = (await putResp.json()) as { title?: unknown }
  return mapTitle(data?.title ?? {})
}

export async function deleteTitle(ctx: AdepContext, cfg: PaymentRuntimeConfig, visitor: string, titleId: string): Promise<void> {
  const url = `${cfg.baseUrl}/api/v1/projects/${encodeURIComponent(cfg.projectId)}/invoices/titles/${encodeURIComponent(titleId)}?externalUserRef=${encodeURIComponent(visitor)}`
  let resp
  try {
    resp = await withTimeout(
      externalFetch(ctx, url, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${cfg.apiKey}`, accept: 'application/json' },
      }),
      12000,
    )
  } catch (error) {
    throw new InvoiceGatewayError(
      error instanceof Error && error.message === 'TIMEOUT' ? '发票平台响应超时' : '无法连接发票平台',
      502,
      'INVOICE_GATEWAY_ERROR',
    )
  }
  if (!resp.ok) await readPlatformError(resp, '删除发票抬头失败')
}

export async function listEligibleOrders(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig,
  visitor: string,
  limit: number,
  offset: number,
): Promise<{ orders: InvoiceEligibleOrderView[]; total: number }> {
  const resp = await platformRequest(ctx, cfg, {
    method: 'GET',
    path: '/eligible-orders',
    query: { externalUserRef: visitor, limit: String(limit), offset: String(offset) },
  })
  if (!resp.ok) await readPlatformError(resp, '获取可开票订单失败')
  const data = (await resp.json()) as { orders?: unknown[]; total?: number }
  return {
    orders: Array.isArray(data?.orders) ? data.orders.map(mapOrder) : [],
    total: Number(data?.total ?? (Array.isArray(data?.orders) ? data.orders.length : 0)),
  }
}

export async function applyInvoice(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig,
  visitor: string,
  input: { titleId: string; orderIds: string[]; note: string },
): Promise<InvoiceApplicationView> {
  const resp = await platformRequest(ctx, cfg, {
    method: 'POST',
    query: { externalUserRef: visitor },
    body: { externalUserRef: visitor, ...input },
  })
  if (!resp.ok) await readPlatformError(resp, '提交发票申请失败')
  const data = (await resp.json()) as { application?: unknown }
  return mapApplication(data?.application ?? {})
}

export async function listApplications(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig,
  visitor: string,
  limit: number,
  offset: number,
): Promise<{ applications: InvoiceApplicationView[]; total: number }> {
  const resp = await platformRequest(ctx, cfg, {
    method: 'GET',
    query: { externalUserRef: visitor, limit: String(limit), offset: String(offset) },
  })
  if (!resp.ok) await readPlatformError(resp, '获取发票申请记录失败')
  const data = (await resp.json()) as { applications?: unknown[]; total?: number }
  return {
    applications: Array.isArray(data?.applications) ? data.applications.map(mapApplication) : [],
    total: Number(data?.total ?? (Array.isArray(data?.applications) ? data.applications.length : 0)),
  }
}

export async function getApplication(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig,
  visitor: string,
  applicationId: string,
): Promise<InvoiceApplicationView> {
  const url = `${cfg.baseUrl}/api/v1/projects/${encodeURIComponent(cfg.projectId)}/invoices/${encodeURIComponent(applicationId)}?externalUserRef=${encodeURIComponent(visitor)}`
  let resp
  try {
    resp = await withTimeout(
      externalFetch(ctx, url, {
        method: 'GET',
        headers: { authorization: `Bearer ${cfg.apiKey}`, accept: 'application/json' },
      }),
      12000,
    )
  } catch (error) {
    throw new InvoiceGatewayError(
      error instanceof Error && error.message === 'TIMEOUT' ? '发票平台响应超时' : '无法连接发票平台',
      502,
      'INVOICE_GATEWAY_ERROR',
    )
  }
  if (!resp.ok) await readPlatformError(resp, '获取发票申请详情失败')
  const data = (await resp.json()) as { application?: unknown }
  return mapApplication(data?.application ?? {})
}

export interface InvoiceFileDownload {
  data: Uint8Array
  fileName: string
  contentType: string | null
  fileSize: number
}

/* ---------- 开票 / 退款互锁（对齐 image-text-edit P10-T1） ---------- */

export function isActiveInvoiceApplicationStatus(status: string): boolean {
  return (INVOICE_ACTIVE_APPLICATION_STATUSES as readonly string[]).includes(status)
}

export interface InvoiceOrderRef {
  /** 本地充值订单号（= 平台 outTradeNo）。 */
  orderId: string
  /** 平台支付单号（对应本地 points_orders.platform_order_no）。 */
  platformOrderNo?: string | null
}

/** 申请单是否引用了指定订单：同时按 outTradeNo（本地订单号）与平台单号匹配快照字段。 */
export function invoiceApplicationMatchesOrder(app: InvoiceApplicationView, ref: InvoiceOrderRef): boolean {
  const platformOrderNo = ref.platformOrderNo ?? ''
  return app.orders.some((order) => {
    if (ref.orderId !== '' && (order.outTradeNo === ref.orderId || order.orderId === ref.orderId)) return true
    return platformOrderNo !== '' && (order.orderNo === platformOrderNo || order.orderId === platformOrderNo)
  })
}

/**
 * 查某订单是否存在「有效发票申请」（pending / issuing / issued）。
 *
 * 平台暂缺按订单查询发票的能力，最小可行方案：按订单归属访客分页拉取平台申请列表
 * （`GET /invoices?externalUserRef=…&limit=100&offset=…`）并在本地按 outTradeNo / 平台单号匹配。
 * 边界：
 *   - 最多扫描 `INVOICE_APPLICATION_LOOKUP_MAX_PAGES × 100 = 2000` 条；超出仍未命中则抛
 *     INVOICE_LOOKUP_INCOMPLETE（503），要求人工核实，不静默视为未开票；
 *   - 已驳回（rejected）的申请视为释放订单，不阻止退款（与平台释放逻辑一致）；
 *   - 平台请求失败按 InvoiceGatewayError 抛出，由调用方决定 fail-closed。
 */
export async function findActiveInvoiceApplicationForOrder(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig,
  owner: string,
  ref: InvoiceOrderRef,
): Promise<InvoiceApplicationView | null> {
  for (let page = 0; page < INVOICE_APPLICATION_LOOKUP_MAX_PAGES; page += 1) {
    const { applications, total } = await listApplications(
      ctx,
      cfg,
      owner,
      INVOICE_LOOKUP_PAGE_SIZE,
      page * INVOICE_LOOKUP_PAGE_SIZE,
    )
    const hit = applications.find(
      (app) => isActiveInvoiceApplicationStatus(app.status) && invoiceApplicationMatchesOrder(app, ref),
    )
    if (hit !== undefined) return hit
    if (applications.length < INVOICE_LOOKUP_PAGE_SIZE) return null
    if (total > 0 && (page + 1) * INVOICE_LOOKUP_PAGE_SIZE >= total) return null
  }
  throw new InvoiceGatewayError(
    `发票申请记录超过 ${INVOICE_APPLICATION_LOOKUP_MAX_PAGES * INVOICE_LOOKUP_PAGE_SIZE} 条，无法自动确认开票状态，请人工核实后再退款`,
    503,
    'INVOICE_LOOKUP_INCOMPLETE',
  )
}

/**
 * 申请开票前的应用侧兜底（平台 apply 已拒绝非 paid/fulfilled 与被占用的订单，这里再挡已退款/不可开票单）：
 *   1. 入参直接命中本地已退款订单（本地订单号或平台单号）→ 409 INVOICE_ORDER_NOT_ELIGIBLE；
 *   2. 以平台可开票订单列表核对所选平台订单 id，不在列表中（已退款/已开票/状态不符）→ 409；
 *   3. 可开票列表映射出的 outTradeNo 对应本地订单若已是 refunded → 409。
 */
export async function assertOrdersInvoiceable(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig,
  owner: string,
  orderIds: readonly string[],
): Promise<void> {
  const directLocal = await findOrdersByAnyIds(ctx, orderIds)
  if (directLocal.some((order) => order.status === 'refunded')) {
    throw new InvoiceGatewayError('已退款订单不能申请开票', 409, 'INVOICE_ORDER_NOT_ELIGIBLE')
  }

  const eligibleOutTradeNo = new Map<string, string>()
  for (let page = 0; page < INVOICE_APPLICATION_LOOKUP_MAX_PAGES; page += 1) {
    const res = await listEligibleOrders(ctx, cfg, owner, INVOICE_LOOKUP_PAGE_SIZE, page * INVOICE_LOOKUP_PAGE_SIZE)
    for (const order of res.orders) eligibleOutTradeNo.set(order.id, order.outTradeNo)
    if (orderIds.every((id) => eligibleOutTradeNo.has(id))) break
    if (res.orders.length < INVOICE_LOOKUP_PAGE_SIZE) break
    if (res.total > 0 && (page + 1) * INVOICE_LOOKUP_PAGE_SIZE >= res.total) break
  }

  if (orderIds.some((id) => !eligibleOutTradeNo.has(id))) {
    throw new InvoiceGatewayError(
      '所选订单已退款、已申请开票或当前状态不可开票，请刷新可开票订单列表后重试',
      409,
      'INVOICE_ORDER_NOT_ELIGIBLE',
    )
  }

  const outTradeNos = orderIds.map((id) => eligibleOutTradeNo.get(id) ?? '').filter((s) => s !== '')
  const local = await findOrdersByAnyIds(ctx, outTradeNos)
  if (local.some((order) => order.status === 'refunded')) {
    throw new InvoiceGatewayError('已退款订单不能申请开票', 409, 'INVOICE_ORDER_NOT_ELIGIBLE')
  }
}

/** 私有读拉取发票文件：仅签发且归属本访客可下；不产生公开 URL；大小上限 10 MiB。 */
export async function downloadInvoiceFile(
  ctx: AdepContext,
  cfg: PaymentRuntimeConfig,
  visitor: string,
  applicationId: string,
): Promise<InvoiceFileDownload> {
  const url = `${cfg.baseUrl}/api/v1/projects/${encodeURIComponent(cfg.projectId)}/invoices/${encodeURIComponent(applicationId)}/file?externalUserRef=${encodeURIComponent(visitor)}`
  let resp
  try {
    resp = await withTimeout(
      externalFetch(ctx, url, {
        method: 'GET',
        headers: { authorization: `Bearer ${cfg.apiKey}`, accept: 'application/pdf,image/*,application/ofd' },
      }),
      15000,
    )
  } catch (error) {
    throw new InvoiceGatewayError(
      error instanceof Error && error.message === 'TIMEOUT' ? '发票文件下载超时' : '无法连接发票平台',
      502,
      'INVOICE_GATEWAY_ERROR',
    )
  }
  if (!resp.ok) await readPlatformError(resp, '下载电子发票失败')
  const buf = new Uint8Array(await resp.arrayBuffer())
  if (buf.byteLength > INVOICE_MAX_FILE_BYTES) {
    throw new InvoiceGatewayError('发票文件过大，暂时无法下载', 413, 'INVOICE_FILE_TOO_LARGE')
  }
  const contentType = responseHeader(resp.headers, 'content-type')
  const rawDisposition = responseHeader(resp.headers, 'content-disposition')
  const fileName = safeFileName(dispositionFileName(rawDisposition), applicationId, contentType)
  return { data: buf, fileName, contentType, fileSize: buf.byteLength }
}

/** 平台 cloud.fetch / 原生 fetch 的 headers 可能是 Headers 或普通对象，统一按大小写无关读取。 */
function responseHeader(headers: unknown, name: string): string | null {
  if (!headers) return null
  const get = (headers as { get?: (key: string) => string | null }).get
  if (typeof get === 'function') return get.call(headers, name) ?? null
  if (typeof headers === 'object') {
    const target = name.toLowerCase()
    for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
      if (k.toLowerCase() === target && typeof v === 'string') return v
    }
  }
  return null
}

function dispositionFileName(raw: string | null): string {
  if (!raw) return ''
  const star = /filename\*=UTF-8''([^;]+)/i.exec(raw)
  if (star?.[1]) {
    try { return decodeURIComponent(star[1]) } catch { return star[1] }
  }
  const plain = /filename="?([^";]+)"?/i.exec(raw)
  return plain?.[1]?.trim() ?? ''
}

/** 文件名安全化：去掉路径分隔符与控制字符，限制长度；缺省按申请单号 + 扩展名兜底。 */
export function safeFileName(name: string, applicationId: string, contentType: string | null): string {
  const cleaned = String(name ?? '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
    .trim()
  const extMap: Record<string, string> = {
    'application/pdf': 'pdf',
    'application/ofd': 'ofd',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
  }
  const ext = (contentType && extMap[contentType]) || cleaned.split('.').pop() || 'pdf'
  const base = cleaned.includes('.') ? cleaned.slice(0, cleaned.lastIndexOf('.')) : cleaned
  const fallback = `invoice-${applicationId || 'download'}`
  const finalBase = (base || fallback).slice(0, 80)
  return `${finalBase}.${ext}`
}
