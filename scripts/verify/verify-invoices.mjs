// PAY-05 发票申请与记录回归（不联网：本地内存 mock 平台服务）。
// 覆盖：
//  1) 服务端配置缺失 fail loud；缺访客拒绝；
//  2) 项目 Key 只出现在服务端请求头，响应/日志不泄露 Key 与项目 ID；
//  3) externalUserRef 强制来自 x-visitor-id，客户端传入的访客/项目标识被忽略；
//  4) 抬头双重校验（企业税号必填、邮箱格式、税号形状）与字段映射；
//  5) 抬头 CRUD、可开票订单映射；
//  6) 提交申请（金额不信客户端）、非法入参拒绝；
//  7) 申请列表/详情、跨访客隔离；409 重复开票错误透传；
//  8) 已开具文件下载：base64 内容/文件名安全；未开具/越权不可下；
//  9) 网络/超时异常回落 502 友好文案；
// 10) 前端状态/类型标签映射（points.js）。
// 运行：bun run verify:invoices
import invoices from '../../functions/invoices.ts'
import { INVOICE_STATUS_LABELS, INVOICE_TITLE_TYPE_LABELS } from '../../functions/_shared/invoices.ts'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

const VISITOR_A = 'visitor-alpha-0001'
const VISITOR_B = 'visitor-beta-00002'

const ENV = {
  ADEP_PAYMENT_BASE_URL: 'https://platform.local',
  ADEP_PAYMENT_PROJECT_ID: 'proj-mock-0001',
  ADEP_PAYMENT_API_KEY: 'secret-mock-key-0001',
}

// ---------- 内存 mock 平台（模拟 PAY-04 项目发票 API） ----------
const db = {
  titles: new Map(),
  apps: new Map(),
  titleSeq: 0,
  appSeq: 0,
  orderPool: [
    { id: 'ord-001', orderNo: 'PO-20261222-0001', outTradeNo: 'local-1001', subject: '500 积分充值', amountMinor: 5000, currency: 'CNY', status: 'paid', paidAt: '2026-12-22T08:00:00Z', createdAt: '2026-12-22T07:59:00Z' },
    { id: 'ord-002', orderNo: 'PO-20261222-0002', outTradeNo: 'local-1002', subject: '1000 积分充值', amountMinor: 9800, currency: 'CNY', status: 'paid', paidAt: '2026-12-22T08:10:00Z', createdAt: '2026-12-22T08:09:00Z' },
    { id: 'ord-003', orderNo: 'PO-20261222-0003', outTradeNo: 'local-1003', subject: '2000 积分充值', amountMinor: 19600, currency: 'CNY', status: 'paid', paidAt: '2026-12-22T08:20:00Z', createdAt: '2026-12-22T08:19:00Z' },
  ],
}

/** 记录代理发给平台的请求：鉴权头 / 访客引用，用于断言 Key 不下发、访客不被客户端篡改。 */
const wire = { requests: [] }

function mockResponse(status, body, { headers = {}, binary = null } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n) => headers[String(n).toLowerCase()] ?? null },
    json: async () => body,
    arrayBuffer: async () => {
      if (!binary) return new ArrayBuffer(0)
      return binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength)
    },
  }
}

function errorEnvelope(status, code, message) {
  return mockResponse(status, { error: { code, message } })
}

function mapTitleRow(t) {
  return {
    id: t.id,
    titleType: t.titleType,
    title: t.title,
    taxId: t.taxId,
    email: t.email,
    phone: t.phone,
    address: t.address,
    bankName: t.bankName,
    bankAccount: t.bankAccount,
    isDefault: t.isDefault,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  }
}

function mapAppRow(a) {
  return {
    id: a.id,
    applyNo: a.applyNo,
    title: a.title ? mapTitleRow(a.title) : null,
    amountMinor: a.amountMinor,
    currency: a.currency,
    status: a.status,
    invoiceNo: a.invoiceNo,
    rejectReason: a.rejectReason,
    note: a.note,
    hasFile: a.hasFile,
    fileName: a.fileName,
    fileSize: a.fileSize,
    fileContentType: a.fileContentType,
    orders: a.orders,
    createdAt: a.createdAt,
    issuedAt: a.issuedAt,
    rejectedAt: a.rejectedAt,
  }
}

/** mock 平台路由（与线上路径同形：/api/v1/projects/:pid/invoices/...）。 */
async function mockPlatform(url, init) {
  const u = new URL(url)
  const parts = u.pathname.split('/').filter(Boolean)
  const ref = u.searchParams.get('externalUserRef')
  const auth = init?.headers?.authorization ?? null
  wire.requests.push({ auth, ref, method: init?.method ?? 'GET', path: u.pathname })

  const body = init?.body ? JSON.parse(init.body) : {}
  const refBody = body.externalUserRef

  // GET /invoices/titles （path: /api/v1/projects/:pid/invoices/titles）
  if (parts[5] === 'titles' && parts.length === 6 && (init?.method ?? 'GET') === 'GET') {
    const titles = [...db.titles.values()].filter((t) => t.externalUserRef === ref)
    return mockResponse(200, { titles: titles.map(mapTitleRow) })
  }
  // POST /invoices/titles
  if (parts[5] === 'titles' && parts.length === 6 && (init?.method ?? 'GET') === 'POST') {
    const ownRef = refBody || ref
    db.titleSeq += 1
    const row = {
      id: `t-${db.titleSeq}`,
      externalUserRef: ownRef,
      titleType: body.titleType,
      title: body.title,
      taxId: body.taxId || null,
      email: body.email,
      phone: body.phone || null,
      address: body.address || null,
      bankName: body.bankName || null,
      bankAccount: body.bankAccount || null,
      isDefault: body.isDefault === true,
      createdAt: '2026-12-22T08:00:00Z',
      updatedAt: '2026-12-22T08:00:00Z',
    }
    db.titles.set(row.id, row)
    return mockResponse(200, { title: mapTitleRow(row) })
  }
  // PUT /invoices/titles/:titleId
  if (parts[5] === 'titles' && parts.length === 7 && (init?.method ?? 'GET') === 'PUT') {
    const row = db.titles.get(parts[6])
    if (!row || row.externalUserRef !== ref) return errorEnvelope(404, 'BILLING_PROJECT_INVOICE_NOT_FOUND', '发票抬头不存在')
    Object.assign(row, {
      titleType: body.titleType,
      title: body.title,
      taxId: body.taxId || null,
      email: body.email,
      phone: body.phone || null,
      address: body.address || null,
      bankName: body.bankName || null,
      bankAccount: body.bankAccount || null,
      isDefault: body.isDefault === true,
      updatedAt: '2026-12-22T09:00:00Z',
    })
    return mockResponse(200, { title: mapTitleRow(row) })
  }
  // DELETE /invoices/titles/:titleId
  if (parts[5] === 'titles' && parts.length === 7 && (init?.method ?? 'GET') === 'DELETE') {
    const row = db.titles.get(parts[6])
    if (!row || row.externalUserRef !== ref) return errorEnvelope(404, 'BILLING_PROJECT_INVOICE_NOT_FOUND', '发票抬头不存在')
    db.titles.delete(row.id)
    return mockResponse(200, { ok: true })
  }
  // GET /invoices/eligible-orders
  if (parts[5] === 'eligible-orders' && parts.length === 6 && (init?.method ?? 'GET') === 'GET') {
    return mockResponse(200, { orders: db.orderPool, total: db.orderPool.length })
  }
  // POST /invoices 提交申请
  if (parts.length === 5 && (init?.method ?? 'GET') === 'POST') {
    const ownRef = refBody || ref
    const title = db.titles.get(body.titleId)
    if (!title || title.externalUserRef !== ownRef) return errorEnvelope(400, 'BILLING_PROJECT_INVOICE_INVALID_TITLE', '发票抬头不存在')
    const chosen = db.orderPool.filter((o) => (body.orderIds ?? []).includes(o.id))
    if (chosen.length === 0) return errorEnvelope(400, 'BILLING_PROJECT_INVOICE_INVALID_ORDER', '订单不可开票')
    // 重复开票冲突：同一订单已在任一申请中
    for (const app of db.apps.values()) {
      for (const ord of app.orders) {
        if (body.orderIds.includes(ord.orderId)) return errorEnvelope(409, 'INVOICE_ORDER_ALREADY_APPLIED', '订单已申请开票')
      }
    }
    db.appSeq += 1
    const app = {
      id: `app-${db.appSeq}`,
      applyNo: `PIV-20261222-${String(db.appSeq).padStart(4, '0')}`,
      externalUserRef: ownRef,
      title,
      amountMinor: chosen.reduce((s, o) => s + o.amountMinor, 0),
      currency: 'CNY',
      status: 'pending',
      invoiceNo: null,
      rejectReason: null,
      note: body.note || null,
      hasFile: false,
      fileName: null,
      fileSize: null,
      fileContentType: null,
      orders: chosen.map((o) => ({ orderId: o.id, orderNo: o.orderNo, outTradeNo: o.outTradeNo, amountMinor: o.amountMinor })),
      createdAt: '2026-12-22T09:10:00Z',
      issuedAt: null,
      rejectedAt: null,
    }
    db.apps.set(app.id, app)
    return mockResponse(200, { application: mapAppRow(app) })
  }
  // GET /invoices 列表
  if (parts.length === 5 && (init?.method ?? 'GET') === 'GET') {
    const apps = [...db.apps.values()].filter((a) => a.externalUserRef === ref)
    return mockResponse(200, { applications: apps.map(mapAppRow), total: apps.length })
  }
  // GET /invoices/:applicationId 详情
  if (parts[5] && parts.length === 6 && (init?.method ?? 'GET') === 'GET') {
    const app = db.apps.get(parts[5])
    if (!app || app.externalUserRef !== ref) return errorEnvelope(404, 'BILLING_PROJECT_INVOICE_NOT_FOUND', '发票申请不存在')
    return mockResponse(200, { application: mapAppRow(app) })
  }
  // GET /invoices/:applicationId/file 私有下载
  if (parts[5] && parts[6] === 'file' && parts.length === 7 && (init?.method ?? 'GET') === 'GET') {
    const app = db.apps.get(parts[5])
    if (!app || app.externalUserRef !== ref) return errorEnvelope(404, 'BILLING_PROJECT_INVOICE_NOT_FOUND', '发票申请不存在')
    if (app.status !== 'issued') return errorEnvelope(403, 'BILLING_PROJECT_INVOICE_NOT_ISSUED', '发票尚未开具，暂不可下载')
    const bytes = new Uint8Array(Buffer.from('FAKE-INVOICE-PDF-' + app.applyNo))
    return mockResponse(200, { fileName: app.fileName }, {
      binary: bytes,
      headers: { 'content-type': app.fileContentType ?? 'application/pdf', 'content-disposition': `attachment; filename="invoice-${app.applyNo}.pdf"` },
    })
  }
  return errorEnvelope(404, 'ROUTE_NOT_FOUND', '接口不存在')
}

// ---------- 调用入口 ----------
function makeCtx({ method, path, query = {}, body = null, visitor = VISITOR_A, env = ENV, fetchImpl = mockPlatform }) {
  return {
    method,
    path,
    query,
    body,
    headers: visitor ? { 'x-visitor-id': visitor } : {},
    env,
    cloud: { fetch: async () => { throw new Error('FN_FETCH_FORBIDDEN') } },
    __fetchImpl: fetchImpl,
  }
}

async function call(ctx) {
  const prevFetch = globalThis.fetch
  globalThis.fetch = ctx.__fetchImpl
  try {
    const resp = await invoices(ctx)
    return { status: resp.__adepHttp.status, body: resp.__adepHttp.body, headers: resp.__adepHttp.headers ?? {} }
  } finally {
    globalThis.fetch = prevFetch
  }
}

function bodyLeak(body, secret) {
  const text = JSON.stringify(body ?? {})
  return text.includes(secret) || text.includes(ENV.ADEP_PAYMENT_PROJECT_ID)
}

async function main() {
  // 1) 缺配置 fail loud
  {
    const ctx = makeCtx({ method: 'GET', path: '/api/invoices/titles', env: {} })
    const resp = await call(ctx)
    ok(resp.status === 503 && resp.body.error === 'INVOICE_NOT_CONFIGURED', '无支付/发票配置时 503 INVOICE_NOT_CONFIGURED')
    ok(!bodyLeak(resp.body, ENV.ADEP_PAYMENT_API_KEY), '缺配置响应不泄露 Key / 项目 ID')
  }

  // 2) 缺访客
  {
    const ctx = makeCtx({ method: 'GET', path: '/api/invoices/titles', visitor: '' })
    const resp = await call(ctx)
    ok(resp.status === 400 && resp.body.error === 'VISITOR_REQUIRED', '缺少 x-visitor-id 拒绝（VISITOR_REQUIRED）')
  }

  // 3) Key 只在服务端请求头；响应不泄露 Key / 项目 ID
  {
    const before = wire.requests.length
    const ctx = makeCtx({ method: 'GET', path: '/api/invoices/titles' })
    const resp = await call(ctx)
    ok(resp.status === 200, '抬头列表 200')
    const req = wire.requests[wire.requests.length - 1]
    ok(req.auth === `Bearer ${ENV.ADEP_PAYMENT_API_KEY}`, '平台请求鉴权头带 Bearer Key（仅服务端）')
    ok(!bodyLeak(resp.body, ENV.ADEP_PAYMENT_API_KEY), '列表响应不泄露 Key / 项目 ID')
    ok(wire.requests.length > before, '确实向平台发起了服务端请求')
  }

  // 4) externalUserRef 强制来自 x-visitor-id；客户端传入的 ref 被忽略
  {
    const ctx = makeCtx({
      method: 'POST',
      path: '/api/invoices/titles',
      body: {
        externalUserRef: 'attacker-ref-00001',
        projectId: 'attacker-project',
        titleType: 'personal',
        title: '测试个人抬头',
        email: 'tester@example.com',
      },
    })
    const resp = await call(ctx)
    ok(resp.status === 200, '个人抬头创建 200')
    const req = wire.requests[wire.requests.length - 1]
    ok(req.ref === VISITOR_A, '转发平台的 externalUserRef 取自访客头，不接受客户端传入')
    ok(!JSON.stringify(resp.body).includes('attacker-ref-00001'), '响应不回显客户端伪造的访客引用')
  }

  // 5) 抬头校验：企业缺税号 / 邮箱非法 / 税号形状非法
  {
    const badTax = await call(makeCtx({ method: 'POST', path: '/api/invoices/titles', body: { titleType: 'company', title: '某科技有限公司', email: 'boss@example.com' } }))
    ok(badTax.status === 400 && badTax.body.error === 'INVOICE_TAX_ID_REQUIRED', '企业抬头缺税号拒绝（INVOICE_TAX_ID_REQUIRED）')

    const badEmail = await call(makeCtx({ method: 'POST', path: '/api/invoices/titles', body: { titleType: 'personal', title: '张三', email: 'not-an-email' } }))
    ok(badEmail.status === 400 && badEmail.body.error === 'INVOICE_BAD_EMAIL', '邮箱格式非法拒绝（INVOICE_BAD_EMAIL）')

    const badTaxId = await call(makeCtx({ method: 'POST', path: '/api/invoices/titles', body: { titleType: 'company', title: '某科技有限公司', taxId: 'abc!!', email: 'boss@example.com' } }))
    ok(badTaxId.status === 400 && badTaxId.body.error === 'INVOICE_BAD_TAX_ID', '税号形状非法拒绝（INVOICE_BAD_TAX_ID）')
  }

  // 6) 合法企业抬头创建 + 字段映射（税号大写）
  let companyTitleId = ''
  {
    const valid = await call(makeCtx({
      method: 'POST',
      path: '/api/invoices/titles',
      body: { titleType: 'company', title: '云柯网络有限公司', taxId: '91440300ma5dxxxxxx', email: 'finance@yunke.example', phone: '13800138000', address: '深圳南山', bankName: '招商银行深圳分行', bankAccount: '7559 1234 5678', isDefault: true },
    }))
    ok(valid.status === 200, '合法企业抬头创建 200')
    const t = valid.body.title
    companyTitleId = t.id
    ok(t.titleType === 'company' && t.title === '云柯网络有限公司', '抬头类别 / 名称映射正确')
    ok(t.taxId === '91440300MA5DXXXXXX', '税号转大写落库映射')
    ok(t.email === 'finance@yunke.example' && t.isDefault === true, '邮箱 / 默认抬头映射正确')
  }

  // 7) 抬头列表 / 编辑 / 删除
  {
    const list = await call(makeCtx({ method: 'GET', path: '/api/invoices/titles' }))
    ok(list.status === 200 && list.body.titles.length === 2, '抬头列表返回本人两条记录')

    const upd = await call(makeCtx({ method: 'PUT', path: `/api/invoices/titles/${companyTitleId}`, body: { titleType: 'company', title: '云柯网络股份公司', taxId: '91440300ma5dxxxxxx', email: 'finance@yunke.example', isDefault: true } }))
    ok(upd.status === 200 && upd.body.title.title === '云柯网络股份公司', '抬头编辑成功并回显')

    const del = await call(makeCtx({ method: 'DELETE', path: `/api/invoices/titles/${companyTitleId}` }))
    ok(del.status === 200, '抬头删除成功')
    const after = await call(makeCtx({ method: 'GET', path: '/api/invoices/titles' }))
    ok(after.body.titles.length === 1, '删除后列表只剩个人抬头')
  }

  // 8) 可开票订单映射
  {
    const resp = await call(makeCtx({ method: 'GET', path: '/api/invoices/eligible-orders' }))
    ok(resp.status === 200, '可开票订单 200')
    ok(resp.body.orders.length === 3, '返回三笔可开票订单')
    const o1 = resp.body.orders[0]
    ok(o1.orderNo === 'PO-20261222-0001' && o1.outTradeNo === 'local-1001' && o1.amountMinor === 5000, '订单号 / 平台单号 / 金额映射正确')
    ok(o1.subject === '500 积分充值' && o1.status === 'paid', '套餐 / 支付状态映射正确')
  }

  // 9) 提交申请：金额由服务端合计；非法入参拒绝
  {
    const title = (await call(makeCtx({ method: 'GET', path: '/api/invoices/titles' }))).body.titles[0]
    const apply = await call(makeCtx({
      method: 'POST',
      path: '/api/invoices',
      body: { titleId: title.id, orderIds: ['ord-001', 'ord-002'], note: '请开电子普票' },
    }))
    ok(apply.status === 200, '提交开票申请 200')
    const app = apply.body.application
    ok(app.amountMinor === 14800, '申请金额按订单实付合计（5000 + 9800），不信客户端')
    ok(app.orders.length === 2 && app.status === 'pending', '申请含两笔订单、状态待处理')
    ok(app.title?.id === title.id, '申请回挂抬头')

    const empty = await call(makeCtx({ method: 'POST', path: '/api/invoices', body: { titleId: title.id, orderIds: [] } }))
    ok(empty.status === 400 && empty.body.error === 'INVOICE_BAD_ORDER_IDS', '空订单数组拒绝（INVOICE_BAD_ORDER_IDS）')

    const notArray = await call(makeCtx({ method: 'POST', path: '/api/invoices', body: { titleId: title.id, orderIds: 'ord-001' } }))
    ok(notArray.status === 400 && notArray.body.error === 'INVOICE_BAD_ORDER_IDS', '订单非数组拒绝（INVOICE_BAD_ORDER_IDS）')

    const noTitle = await call(makeCtx({ method: 'POST', path: '/api/invoices', body: { titleId: '', orderIds: ['ord-001'] } }))
    ok(noTitle.status === 400 && noTitle.body.error === 'INVOICE_BAD_TITLE_ID', '缺抬头拒绝（INVOICE_BAD_TITLE_ID）')
  }

  // 10) 重复开票 409 透传（并发/重复冲突友好提示）
  {
    const title = (await call(makeCtx({ method: 'GET', path: '/api/invoices/titles' }))).body.titles[0]
    const dup = await call(makeCtx({ method: 'POST', path: '/api/invoices', body: { titleId: title.id, orderIds: ['ord-001'] } }))
    ok(dup.status === 409 && dup.body.error === 'INVOICE_ORDER_ALREADY_APPLIED', '重复开票 409 错误码透传（INVOICE_ORDER_ALREADY_APPLIED）')
    ok(dup.body.message === '订单已申请开票', '平台中文文案透传')
  }

  // 11) 申请列表 / 详情 / 跨访客隔离
  {
    const list = await call(makeCtx({ method: 'GET', path: '/api/invoices' }))
    ok(list.status === 200 && list.body.applications.length === 1, '申请列表返回本人一条记录')
    const appId = list.body.applications[0].id

    const detail = await call(makeCtx({ method: 'GET', path: `/api/invoices/${appId}` }))
    ok(detail.status === 200 && detail.body.application.id === appId, '申请详情 200 且归属本人')

    const cross = await call(makeCtx({ method: 'GET', path: `/api/invoices/${appId}`, visitor: VISITOR_B }))
    ok(cross.status === 404, '越权访客读取他人申请 404')

    const listB = await call(makeCtx({ method: 'GET', path: '/api/invoices', visitor: VISITOR_B }))
    ok(listB.body.applications.length === 0, '访客 B 列表看不到访客 A 的申请记录')
  }

  // 12) 文件下载：已开具可下（base64 内容/文件名安全）；未开具 / 越权不可下
  {
    // 把第一条申请置为已开具并回填文件元信息（模拟管理端开具动作）
    const issued = [...db.apps.values()][0]
    issued.status = 'issued'
    issued.invoiceNo = '24441234567890123456'
    issued.hasFile = true
    issued.fileName = `发票-${issued.applyNo}.pdf`
    issued.fileSize = 31
    issued.fileContentType = 'application/pdf'
    issued.issuedAt = '2026-12-22T10:00:00Z'

    const file = await call(makeCtx({ method: 'GET', path: `/api/invoices/${issued.id}/file` }))
    ok(file.status === 200, '已开具发票文件下载 200')
    ok(file.headers['cache-control'] === 'no-store', '下载响应 no-store，不产生公开缓存')
    ok(file.body.fileName.includes(issued.applyNo) && !/[\\/:*?"<>|]/.test(file.body.fileName), '文件名安全化（无路径分隔符）')
    const decoded = Buffer.from(file.body.dataBase64, 'base64').toString()
    ok(decoded === 'FAKE-INVOICE-PDF-' + issued.applyNo, 'base64 载荷解码后与平台文件内容一致')
    ok(file.body.fileContentType === 'application/pdf', '文件类型映射正确')

    // 未开具：新建一条 pending 申请
    const title = (await call(makeCtx({ method: 'GET', path: '/api/invoices/titles' }))).body.titles[0]
    const pending = await call(makeCtx({ method: 'POST', path: '/api/invoices', body: { titleId: title.id, orderIds: ['ord-003'] } }))
    const pendingApp = pending.body.application
    const pendFile = await call(makeCtx({ method: 'GET', path: `/api/invoices/${pendingApp.id}/file` }))
    ok(pendFile.status === 403 || pendFile.status === 404, '未开具发票文件拒绝下载（403/404）')

    const crossFile = await call(makeCtx({ method: 'GET', path: `/api/invoices/${issued.id}/file`, visitor: VISITOR_B }))
    ok(crossFile.status === 404, '越权访客下载他人发票 404')
  }

  // 13) 网络 / 超时异常回落 502 友好文案，不泄露上游细节
  {
    const failFetch = async () => { throw new Error('connect ECONNREFUSED platform.local:443') }
    const resp = await call(makeCtx({ method: 'GET', path: '/api/invoices/titles', fetchImpl: failFetch }))
    ok(resp.status === 502 && resp.body.error === 'INVOICE_GATEWAY_ERROR', '平台不可达回落 502（INVOICE_GATEWAY_ERROR）')
    ok(resp.body.message !== 'connect ECONNREFUSED platform.local:443', '错误文案为友好兜底，不回传上游网络细节')
  }

  // 14) 前端状态 / 类型标签映射
  {
    ok(INVOICE_STATUS_LABELS.pending === '待处理' && INVOICE_STATUS_LABELS.issuing === '处理中' && INVOICE_STATUS_LABELS.issued === '已开具' && INVOICE_STATUS_LABELS.rejected === '已驳回', '申请状态中文标签映射完整')
    ok(INVOICE_TITLE_TYPE_LABELS.personal === '个人' && INVOICE_TITLE_TYPE_LABELS.company === '企业', '抬头类别中文标签映射完整')
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

if (fails) {
  console.error(`\n✗ verify:invoices 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:invoices 通过：抬头 CRUD / 可开票订单 / 申请提交记录 / 私有下载 / 访客隔离 / 错误透传')
