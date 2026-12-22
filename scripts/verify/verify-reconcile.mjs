// PAY-11 每日资金对账与补单回归（不联网：本地内存 mock DB + 本地 HTTP mock 平台 + mock webhook）。
// 覆盖：
//  1) 鉴权：未配置 503、缺/错 secret 401、正确通过、x-visitor-id 不能替代；配置禁用 skip；
//  2) 锁：首跑持锁、并发第二次 skipped/locked、过期锁抢占、finally 释放；
//  3) 无差异：run status=ok、diffCount=0、无告警、摘要落库，重复运行成功；
//  4) 各类差异识别：platform_paid_local_missing / pending_platform_paid / amount_mismatch /
//     local_paid_platform_unpaid / stale_pending / refund_not_reversed /
//     local_refunded_platform_not_refunded / platform_order_missing / status_mismatch；分页拉全；
//  5) 告警去重：首次触发 webhook，24h 内重跑不重复，窗口外可再告警；告警体不含 Key；webhook 不可达不阻断；无差异不告警；
//  6) 修复：credit/recheck 补入账成功一次（余额/流水/批次/订单 paid），再次幂等不重复加积分；金额不一致拒绝；
//     平台未付 409；recheck 平台 closed 关单、平台 refunded 对已 paid 订单冲正一次且幂等；orderId 不存在 404；
//     修复审计写入；并发修复锁；
//  7) 范围：date 北京日界、from/to 毫秒/ISO、超 31 天拒绝、orderId/platformOrderNo 单笔、缺省 lookback、非法 400；
//  8) 只读端点 runs/latest/detail 鉴权与返回结构；不泄露 Key；
//  9) 静态断言：workflow cron / secret / endpoint / artifact；package.json verify:reconcile；verify-all 接入。
// 运行：bun run verify:reconcile
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pointsReconcile from '../../functions/points-reconcile.ts'
import {
  computeDiffs,
  reconcileSecretConfigured,
  resolveScope,
  resolveReconcileConfig,
} from '../../functions/_shared/reconcile.ts'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

const V_A = 'v_rec_A_0001'
const V_B = 'v_rec_B_0002'

const ENV = {
  ADEP_PAYMENT_BASE_URL: 'https://platform.local',
  ADEP_PAYMENT_PROJECT_ID: 'proj-mock-0001',
  ADEP_PAYMENT_API_KEY: 'secret-mock-key-0001',
  POINTS_RECONCILE_SECRET: 'reconcile-secret-0001',
  POINTS_ALERT_ENABLED: '1',
  POINTS_ALERT_WEBHOOK_URL: 'https://hooks.example.com/points-alert',
}

// ---------- 内存 DB mock（事务 / 条件扣减 / 分页 / 对账新表写路径） ----------
function makeDb() {
  const tables = new Map()
  const rowsOf = (name) => tables.get(name) ?? tables.set(name, new Map()).get(name)
  const cmp = (r, [c, op, v]) => {
    const x = r[c]
    switch (op) {
      case '=': return x === v
      case '!=': return x !== v
      case '>=': return x !== null && x !== undefined && Number(x) >= Number(v)
      case '<=': return x !== null && x !== undefined && Number(x) <= Number(v)
      case '>': return x !== null && x !== undefined && Number(x) > Number(v)
      case '<': return x !== null && x !== undefined && Number(x) < Number(v)
      default: return false
    }
  }
  const mkQuery = (name) => {
    let filters = []
    let sorts = []
    let limitN = Infinity
    let offsetN = 0
    const matched = () => [...rowsOf(name).values()].filter((r) => filters.every((f) => cmp(r, f)))
    const q = {
      where(col, a, b) { filters.push(arguments.length >= 3 ? [col, a, b] : [col, '=', a]); return q },
      orderBy(col, dir = 'asc') { sorts.push([col, String(dir).toLowerCase() === 'desc' ? 'desc' : 'asc']); return q },
      limit(n) { limitN = n; return q },
      offset(n) { offsetN = n; return q },
      async count() { return matched().length },
      async get() {
        let list = matched()
        if (sorts.length) {
          list.sort((a, b) => {
            for (const [c, dir] of sorts) {
              const av = a[c] ?? 0, bv = b[c] ?? 0
              if (av === bv) continue
              const d = av > bv ? 1 : -1
              return dir === 'desc' ? -d : d
            }
            return 0
          })
        }
        return list.slice(offsetN, offsetN + limitN).map((r) => ({ ...r }))
      },
      async first() { const r = matched()[0]; return r ? { ...r } : null },
      async update(patch) {
        const list = matched()
        for (const r of list) rowsOf(name).set(r.id, { ...rowsOf(name).get(r.id), ...patch })
        return list.length
      },
      async delete() {
        const list = matched()
        for (const r of list) rowsOf(name).delete(r.id)
        return list.length
      },
    }
    return q
  }
  const db = {
    _tables: tables,
    table(name) {
      return {
        where(col, a, b) { const q = mkQuery(name); return arguments.length >= 3 ? q.where(col, a, b) : q.where(col, a) },
        orderBy(c, d) { return mkQuery(name).orderBy(c, d) },
        limit(n) { return mkQuery(name).limit(n) },
        offset(n) { return mkQuery(name).offset(n) },
        async count() { return mkQuery(name).count() },
        async get() { return mkQuery(name).get() },
        async first() { return mkQuery(name).first() },
        async insert(row) { rowsOf(name).set(row.id, { ...row }) },
        async update(patch) { return mkQuery(name).update(patch) },
        async delete() { return mkQuery(name).delete() },
      }
    },
    async transaction(fn) { return fn(db) },
    async writeQuery(sql, params) {
      const acctRows = rowsOf('points_accounts')
      const findAcct = (v) => [...acctRows.values()].find((r) => r.visitor_id === v)
      if (/^UPDATE points_accounts SET balance = balance -/.test(sql)) {
        const [amount, ts, visitor, minBalance] = params
        const row = findAcct(visitor)
        if (!row || Number(row.balance) < minBalance) return { changes: 0 }
        row.balance = Number(row.balance) - amount
        row.updated_at = ts
        return { changes: 1 }
      }
      if (/^INSERT INTO points_accounts/.test(sql)) {
        const [visitor, amount, ts] = params
        const row = findAcct(visitor)
        if (row) { row.balance = Number(row.balance) + amount; row.updated_at = ts }
        else acctRows.set(visitor, { visitor_id: visitor, balance: amount, updated_at: ts })
        return { changes: 1 }
      }
      if (/^UPDATE points_accounts SET balance = 0/.test(sql)) {
        const [ts, visitor] = params
        const row = findAcct(visitor)
        if (row) { row.balance = 0; row.updated_at = ts }
        return { changes: 1 }
      }
      throw new Error('UNSUPPORTED WRITE QUERY: ' + sql)
    },
  }
  return db
}

function platformOrder(orderId, status, amountMinor = 100, orderNo = null) {
  return {
    id: orderId,
    orderNo: orderNo || 'PLAT_' + orderId,
    outTradeNo: orderId,
    projectId: ENV.ADEP_PAYMENT_PROJECT_ID,
    subject: 'Music Reel · 10 积分',
    channel: 'wechatpay',
    channelOrderNo: null,
    amountMinor,
    currency: 'CNY',
    status,
    externalUserRef: V_A,
    createdAt: new Date().toISOString(),
    paidAt: null,
    fulfilledAt: null,
  }
}

async function seedOrder(db, { id, visitor = V_A, status = 'pending', amountFen = 100, points = 10, platformOrderNo = null, createdAt = Date.now(), expiresAt = null, paidAt = null }) {
  await db.table('points_orders').insert({
    id, visitor_id: visitor, package_id: 'p10', points, amount_fen: amountFen,
    status, platform_order_no: platformOrderNo, pay_url: null, channel: 'wechatpay',
    created_at: createdAt, updated_at: createdAt, paid_at: paidAt, expires_at: expiresAt,
  })
}

// ctx 构造：platformOrders 为平台订单列表夹具；platformSingle 按 outTradeNo 单笔返回；
// webhookCalls 记录告警推送；fetchImpl 可替换平台 fetch（断网 / 分页 mock）。
function makeCtx(db, opts = {}) {
  const {
    env = ENV,
    platformOrders = [],
    platformSingle = {},
    webhookCalls = [],
    fetchImpl = null,
    method = 'GET',
    path = '/api/points-reconcile/latest',
    query = {},
    body = null,
    headers = {},
  } = opts
  const fetch = fetchImpl || (async (url, init) => {
    const u = new URL(url)
    if (u.pathname.includes('order-by-out-trade')) {
      const out = u.searchParams.get('outTradeNo')
      const order = platformSingle[out] ?? null
      if (!order) return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) }
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ order }) }
    }
    if (u.pathname.includes('/payments/orders')) {
      // mock 每页 2 笔，强制走分页循环直到取完
      const pageSize = 2
      const offset = Number(u.searchParams.get('offset') || 0)
      const page = platformOrders.slice(offset, offset + pageSize)
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ orders: page, total: platformOrders.length, limit: pageSize, offset }) }
    }
    webhookCalls.push({ url, init })
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true }) }
  })
  return { env, headers, method, path, query, body, cloud: { db, fetch }, __webhookCalls: webhookCalls }
}

async function call(ctx) {
  const resp = await pointsReconcile(ctx)
  if (resp && resp.__adepHttp) {
    return { status: resp.__adepHttp.status, body: resp.__adepHttp.body, headers: resp.__adepHttp.headers ?? {} }
  }
  return { status: 200, body: resp ?? {}, headers: {} }
}

function reqHeaders(secret = ENV.POINTS_RECONCILE_SECRET, visitor = null) {
  const h = {}
  if (secret) h['x-reconcile-secret'] = secret
  if (visitor) h['x-visitor-id'] = visitor
  return h
}

// ========== 1. 鉴权 / 禁用 ==========
console.log('\n== 1. 鉴权与禁用开关 ==')

{
  // 1.1 未配置密钥 → 503
  const db = makeDb()
  const ctx = makeCtx(db, { env: { ...ENV, POINTS_RECONCILE_SECRET: '', POINTS_ADMIN_SECRET: '' } })
  const resp = await call(ctx)
  ok(resp.status === 503 && resp.body.error === 'RECONCILE_NOT_CONFIGURED', '无密钥配置时 GET /latest 503 RECONCILE_NOT_CONFIGURED')
  ok(!JSON.stringify(resp.body).includes(ENV.ADEP_PAYMENT_API_KEY), '503 响应不泄露 Key')
}

{
  // 1.2 缺 / 错 secret → 401；x-visitor-id 不能替代
  const db = makeDb()
  let ctx = makeCtx(db, {})
  ctx.headers = reqHeaders(null)
  let resp = await call(ctx)
  ok(resp.status === 401 && resp.body.error === 'RECONCILE_UNAUTHORIZED', '缺失 secret → 401 RECONCILE_UNAUTHORIZED')

  ctx = makeCtx(db, {})
  ctx.headers = reqHeaders('wrong-secret')
  resp = await call(ctx)
  ok(resp.status === 401, '错误 secret → 401')

  ctx = makeCtx(db, {})
  ctx.headers = reqHeaders(null, V_A)
  resp = await call(ctx)
  ok(resp.status === 401, '只带 x-visitor-id 不能替代 secret → 401')

  ctx = makeCtx(db, {})
  ctx.headers = reqHeaders(ENV.POINTS_RECONCILE_SECRET)
  resp = await call(ctx)
  ok(resp.status === 200 && resp.body.run === null, '正确 secret 通过鉴权（latest 空态 run:null）')
  ok(reconcileSecretConfigured(ctx), '密钥已配置标识为 true')
}

{
  // 1.3 禁用：/run 返回 200 skipped disabled，不执行不告警不落 run
  const db = makeDb()
  const webhookCalls = []
  const ctx = makeCtx(db, { env: { ...ENV, POINTS_RECONCILE_ENABLED: '0' }, webhookCalls })
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/run'
  ctx.body = {}
  const resp = await call(ctx)
  ok(resp.status === 200 && resp.body.skipped === true && resp.body.disabled === true && resp.body.reason === 'disabled', 'POINTS_RECONCILE_ENABLED=0：/run 200 skipped disabled')
  const runs = await db.table('points_reconcile_runs').get()
  ok(runs.length === 0, '禁用时不写 run 记录')
  ok(webhookCalls.length === 0, '禁用时不触发告警')
}

// ========== 2. 并发锁 ==========
console.log('\n== 2. 对账并发锁 ==')

{
  // 2.1 他人持锁未过期 → skipped/locked
  const db = makeDb()
  const ts = Date.now()
  await db.table('points_reconcile_locks').insert({ lock_key: 'daily', owner: 'other-run', expires_at: ts + 60000, created_at: ts })
  const ctx = makeCtx(db, {})
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/run'
  ctx.body = {}
  const resp = await call(ctx)
  ok(resp.status === 200 && resp.body.skipped === true && resp.body.locked === true, '他人持锁未过期 → 200 skipped/locked（不产生 run/告警）')
  const runs = await db.table('points_reconcile_runs').get()
  ok(runs.length === 0, '被锁时不落 run 记录')
}

{
  // 2.2 过期锁可抢占；正常跑完 finally 释放
  const db = makeDb()
  const ts = Date.now()
  await db.table('points_reconcile_locks').insert({ lock_key: 'daily', owner: 'stale-run', expires_at: ts - 1000, created_at: ts - 1000 })
  const ctx = makeCtx(db, {})
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/run'
  ctx.body = {}
  const resp = await call(ctx)
  ok(resp.status === 200 && resp.body.ok === true && resp.body.skipped !== true, '过期锁被抢占并正常执行对账')
  const locks = await db.table('points_reconcile_locks').get()
  ok(locks.length === 0, '跑完 finally 释放锁（owner 匹配行删除）')
  const runs = await db.table('points_reconcile_runs').get()
  ok(runs.length === 1 && runs[0].status === 'ok', '无差异对账落一条 ok run')
}

// ========== 3. 无差异静默成功 ==========
console.log('\n== 3. 无差异对账 ==')

{
  const db = makeDb()
  const webhookCalls = []
  const nowTs = Date.now()
  await seedOrder(db, { id: 'ord_ok_1', status: 'paid', paidAt: nowTs, createdAt: nowTs })
  const platform = [platformOrder('ord_ok_1', 'paid')]
  const ctx = makeCtx(db, { platformOrders: platform, webhookCalls })
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/run'
  ctx.body = {}
  const resp = await call(ctx)
  ok(resp.status === 200 && resp.body.run.status === 'ok', '无差异：run status=ok')
  ok(resp.body.body?.diffCount === 0 || resp.body.diffCount === 0, 'diffCount=0')
  ok(webhookCalls.length === 0, '无差异不触发 webhook 告警')
  const runs = await db.table('points_reconcile_runs').get()
  ok(runs.length === 1 && Number(runs[0].diff_count) === 0, 'run 摘要落库（diff_count=0）')

  // 重复运行仍成功
  const resp2 = await call(ctx)
  ok(resp2.status === 200 && resp2.body.run.status === 'ok', '重复对账运行成功')
}

// ========== 4. 各类差异识别 ==========
console.log('\n== 4. 差异类型识别 ==')

async function diffFixture(local, platform, query = {}) {
  const db = makeDb()
  if (local) await seedOrder(db, local)
  const webhookCalls = []
  const ctx = makeCtx(db, { platformOrders: platform, platformSingle: Object.fromEntries(platform.map((p) => [p.outTradeNo, p])), webhookCalls })
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/run'
  ctx.body = query
  const resp = await call(ctx)
  return { db, resp, webhookCalls, diffs: resp.body.diffs ?? [] }
}

{
  // a. 平台已支付/履约，本地无匹配
  const r = await diffFixture(null, [platformOrder('ord_miss_1', 'fulfilled')])
  ok(r.diffs.some((d) => d.type === 'platform_paid_local_missing' && d.severity === 'error'), 'platform_paid_local_missing（error）：平台已付本地无单')
}

{
  // b. 本地 pending，平台已付
  const r = await diffFixture({ id: 'ord_paid_1', status: 'pending' }, [platformOrder('ord_paid_1', 'paid')])
  ok(r.diffs.some((d) => d.type === 'pending_platform_paid' && d.severity === 'error'), 'pending_platform_paid（error）：本地待付平台已付')
}

{
  // c. 金额不一致（双方都有，状态都 paid）
  const r = await diffFixture({ id: 'ord_amt_1', status: 'paid', amountFen: 100 }, [platformOrder('ord_amt_1', 'paid', 150)])
  ok(r.diffs.some((d) => d.type === 'amount_mismatch' && d.severity === 'error'), 'amount_mismatch（error）：本地 100 分 ≠ 平台 150 分')
  const amt = r.diffs.find((d) => d.type === 'amount_mismatch')
  ok(amt.detail.local.amountFen === 100 && amt.detail.platform.amountMinor === 150, '差异 detail 含本地/平台金额')
}

{
  // d. 本地 paid，平台 pending/closed
  const r = await diffFixture({ id: 'ord_unpaid_1', status: 'paid' }, [platformOrder('ord_unpaid_1', 'pending')])
  ok(r.diffs.some((d) => d.type === 'local_paid_platform_unpaid' && d.severity === 'error'), 'local_paid_platform_unpaid（error）：本地已付平台未付')
}

{
  // e. stale_pending：本地 pending，平台 closed
  const r = await diffFixture({ id: 'ord_stale_1', status: 'pending' }, [platformOrder('ord_stale_1', 'closed')])
  ok(r.diffs.some((d) => d.type === 'stale_pending' && d.severity === 'warn'), 'stale_pending（warn）：本地待付平台已关闭')
}

{
  // f. 平台 refunded，本地 paid → 退款未冲正
  const r = await diffFixture({ id: 'ord_ref_1', status: 'paid' }, [platformOrder('ord_ref_1', 'refunded')])
  ok(r.diffs.some((d) => d.type === 'refund_not_reversed' && d.severity === 'error'), 'refund_not_reversed（error）：平台退款本地未冲正')
}

{
  // g. 本地 refunded，平台仍 fulfilled
  const r = await diffFixture({ id: 'ord_lref_1', status: 'refunded' }, [platformOrder('ord_lref_1', 'fulfilled')])
  ok(r.diffs.some((d) => d.type === 'local_refunded_platform_not_refunded' && d.severity === 'error'), 'local_refunded_platform_not_refunded（error）：本地退款平台仍已付')
}

{
  // h. 本地订单在平台列表无匹配（platform_order_no 指向不存在的平台单）
  const r = await diffFixture({ id: 'ord_missplat_1', status: 'pending', platformOrderNo: 'PLAT_nope' }, [])
  ok(r.diffs.some((d) => d.type === 'platform_order_missing' && d.severity === 'error'), 'platform_order_missing（error）：本地订单平台列表无匹配')
}

{
  // i. status_mismatch：本地 closed，平台 fulfilled
  const r = await diffFixture({ id: 'ord_closed_1', status: 'closed' }, [platformOrder('ord_closed_1', 'fulfilled')])
  ok(r.diffs.some((d) => d.type === 'status_mismatch' && d.severity === 'error'), 'status_mismatch（error）：本地已关闭平台已付')
}

{
  // i2. 终态一致不算差异：本地 closed + 平台 closed / 本地 refunded + 平台 refunded
  const r1 = await diffFixture({ id: 'ord_closed_same', status: 'closed' }, [platformOrder('ord_closed_same', 'closed')])
  ok(r1.diffs.length === 0, '本地 closed + 平台 closed 无差异（不误报 status_mismatch）')
  const r2 = await diffFixture({ id: 'ord_refunded_same', status: 'refunded', paidAt: Date.now() }, [platformOrder('ord_refunded_same', 'refunded')])
  ok(r2.diffs.length === 0, '本地 refunded + 平台 refunded 无差异（不误报 status_mismatch）')
}

{
  // 分页拉全：5 笔平台订单（mock 每页 2），本地 5 笔一致 pending，应全部纳入比对且无差异
  const db = makeDb()
  const nowTs = Date.now()
  const platform = []
  for (let i = 1; i <= 5; i += 1) {
    const id = `ord_page_${i}`
    await seedOrder(db, { id, status: 'paid', paidAt: nowTs, createdAt: nowTs })
    platform.push(platformOrder(id, 'paid'))
  }
  const webhookCalls = []
  const ctx = makeCtx(db, { platformOrders: platform, webhookCalls })
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/run'
  ctx.body = {}
  const resp = await call(ctx)
  const run = resp.body.run
  ok(run.platformCount === 5 && run.localCount === 5, `分页拉全：平台 ${run.platformCount} / 本地 ${run.localCount} 全部纳入比对`)
  ok(resp.body.diffCount === 0, '分页夹具无差异')
}

// ========== 5. 告警去重 / 容错 ==========
console.log('\n== 5. 告警去重与容错 ==')

{
  // 5.1 首次差异触发 webhook；24h 内重跑不重复；窗口外可再告警
  const db = makeDb()
  await seedOrder(db, { id: 'ord_alert_1', status: 'pending' })
  const platform = [platformOrder('ord_alert_1', 'paid')]
  const webhookCalls = []
  const ctx = makeCtx(db, { platformOrders: platform, platformSingle: { ord_alert_1: platform[0] }, webhookCalls })
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/run'
  ctx.body = {}

  const first = await call(ctx)
  ok(first.body.alertedCount === 1 && webhookCalls.length === 1, '首轮差异触发 1 条 webhook 告警')
  const body1 = JSON.parse(webhookCalls[0].init.body)
  const fp1 = body1.detail?.fingerprint ?? ''
  ok(body1.type === 'reconcile_diff' && fp1.includes('pending_platform_paid'), '告警体类型/指纹正确')
  ok(!JSON.stringify(body1).includes(ENV.ADEP_PAYMENT_API_KEY), '告警体不含项目 Key')

  const second = await call(ctx)
  ok(second.body.alertedCount === 0 && webhookCalls.length === 1, '24h 内重跑不重复告警（alertedCount=0）')

  // 把上次告警时间拨到 25h 前 → 窗口外可再告警
  const alertRow = await db.table('points_reconcile_alerts').where('fingerprint', fp1).first()
  await db.table('points_reconcile_alerts').where('fingerprint', fp1).update({ last_alerted_at: Date.now() - 25 * 3600 * 1000 })
  const third = await call(ctx)
  ok(third.body.alertedCount === 1 && webhookCalls.length === 2, '超过去重窗口后可再次告警')
  const alerts = await db.table('points_reconcile_alerts').get()
  ok(Number(alerts[0].alert_count) === 2, 'alert_count 累计为 2')
}

{
  // 5.2 webhook 不可达不阻断 run；告警记录仍落库
  const db = makeDb()
  await seedOrder(db, { id: 'ord_alert_down', status: 'pending' })
  const platform = [platformOrder('ord_alert_down', 'paid')]
  const ctx = makeCtx(db, {
    platformOrders: platform,
    platformSingle: { ord_alert_down: platform[0] },
    fetchImpl: async (url) => {
      if (url.includes('order-by-out-trade')) {
        const order = platformSingle[new URL(url).searchParams.get('outTradeNo')] ?? null
        if (!order) return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) }
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ order }) }
      }
      if (url.includes('/payments/orders')) {
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ orders: platform, total: platform.length, limit: 500, offset: 0 }) }
      }
      throw new Error('WEBHOOK_DOWN')
    },
  })
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/run'
  ctx.body = {}
  let threw = false
  let resp
  try { resp = await call(ctx) } catch { threw = true }
  ok(threw === false, 'webhook 异常不向上抛（容错）')
  ok(resp.status === 200 && resp.body.run.status === 'diff', 'webhook 失败仍落 diff run')
  const alerts = await db.table('points_reconcile_alerts').get()
  ok(alerts.length === 1, '告警去重记录仍写入')
}

// ========== 6. 单笔修复 ==========
console.log('\n== 6. 修复（recheck / credit）幂等与校验 ==')

async function repair(db, orderId, mode) {
  const ctx = makeCtx(db, {})
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/repair'
  ctx.body = { orderId, mode }
  return call(ctx)
}

{
  // 6.1 credit 补入账成功一次；再次幂等不重复加积分/流水/批次
  const db = makeDb()
  await seedOrder(db, { id: 'ord_credit_1', status: 'pending' })
  const remote = platformOrder('ord_credit_1', 'fulfilled')
  const ctx = makeCtx(db, { platformSingle: { ord_credit_1: remote } })
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/repair'
  ctx.body = { orderId: 'ord_credit_1', mode: 'credit' }

  const first = await call(ctx)
  ok(first.status === 200 && first.body.credited === true && first.body.afterStatus === 'paid', 'credit 首次补入账成功（订单 paid）')
  let acct = await db.table('points_accounts').where('visitor_id', V_A).first()
  ok(Number(acct.balance) === 10, '入账后余额 +10')
  let ledger = await db.table('points_ledger').where('order_id', 'ord_credit_1').where('reason', 'pay').get()
  let lots = await db.table('points_lots').where('biz_id', 'ord_credit_1').get()
  ok(ledger.length === 1 && lots.length === 1, '入账写 1 条 pay 流水 + 1 个批次')

  const second = await call(ctx)
  ok(second.body.credited === false && second.body.already === true, '重复 credit → already:true，不重复入账')
  acct = await db.table('points_accounts').where('visitor_id', V_A).first()
  ledger = await db.table('points_ledger').where('order_id', 'ord_credit_1').where('reason', 'pay').get()
  lots = await db.table('points_lots').where('biz_id', 'ord_credit_1').get()
  ok(Number(acct.balance) === 10 && ledger.length === 1 && lots.length === 1, '重复调用余额/流水/批次不重复')

  const audits = await db.table('points_reconcile_repairs').get()
  ok(audits.length === 2 && audits.every((a) => a.order_id === 'ord_credit_1'), '修复审计逐次落库（2 条）')
}

{
  // 6.2 金额不一致：credit 拒绝，不补入账
  const db = makeDb()
  await seedOrder(db, { id: 'ord_credit_amt', status: 'pending', amountFen: 100 })
  const remote = platformOrder('ord_credit_amt', 'paid', 150)
  const ctx = makeCtx(db, { platformSingle: { ord_credit_amt: remote } })
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/repair'
  ctx.body = { orderId: 'ord_credit_amt', mode: 'credit' }
  const resp = await call(ctx)
  ok(resp.status === 409 && /VERIFY_FAILED|AMOUNT_MISMATCH/.test(resp.body.error), `金额不一致 → 409（${resp.body.error}）`)
  const order = await db.table('points_orders').where('id', 'ord_credit_amt').first()
  ok(order.status === 'pending', '金额不一致订单保持 pending，不补入账')
  const ledger = await db.table('points_ledger').where('order_id', 'ord_credit_amt').get()
  ok(ledger.length === 0, '金额不一致不写流水/批次')
}

{
  // 6.3 平台未付：credit 409 RECONCILE_NOT_PAID
  const db = makeDb()
  await seedOrder(db, { id: 'ord_credit_unpaid', status: 'pending' })
  const remote = platformOrder('ord_credit_unpaid', 'pending')
  const ctx = makeCtx(db, { platformSingle: { ord_credit_unpaid: remote } })
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/repair'
  ctx.body = { orderId: 'ord_credit_unpaid', mode: 'credit' }
  const resp = await call(ctx)
  ok(resp.status === 409 && resp.body.error === 'RECONCILE_NOT_PAID', '平台未付 → 409 RECONCILE_NOT_PAID')
}

{
  // 6.4 recheck：平台 closed → 本地关单
  const db = makeDb()
  await seedOrder(db, { id: 'ord_recheck_closed', status: 'pending' })
  const remote = platformOrder('ord_recheck_closed', 'closed')
  const ctx = makeCtx(db, { platformSingle: { ord_recheck_closed: remote } })
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/repair'
  ctx.body = { orderId: 'ord_recheck_closed', mode: 'recheck' }
  const resp = await call(ctx)
  ok(resp.status === 200 && resp.body.afterStatus === 'closed', 'recheck 平台 closed → 本地落 closed')
}

{
  // 6.5 recheck：平台 refunded 对已 paid 订单冲正一次且幂等
  const db = makeDb()
  await seedOrder(db, { id: 'ord_recheck_ref', status: 'paid', paidAt: Date.now() })
  // 种子入账批次 + 余额 10
  await db.table('points_accounts').insert({ visitor_id: V_A, balance: 10, updated_at: Date.now() })
  await db.table('points_lots').insert({ id: 'lot_ref', visitor_id: V_A, reason: 'pay', biz_type: 'order', biz_id: 'ord_recheck_ref', points: 10, remaining: 10, expires_at: null, status: 'active', created_at: Date.now() })
  await db.table('points_ledger').insert({ id: 'led_ref', visitor_id: V_A, delta: 10, reason: 'pay', order_id: 'ord_recheck_ref', biz_type: 'order', biz_id: 'ord_recheck_ref', memo: '充值入账', balance_after: 10, created_at: Date.now() })
  const remote = platformOrder('ord_recheck_ref', 'refunded')
  const ctx = makeCtx(db, { platformSingle: { ord_recheck_ref: remote } })
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/repair'
  ctx.body = { orderId: 'ord_recheck_ref', mode: 'recheck' }

  const first = await call(ctx)
  ok(first.status === 200 && first.body.afterStatus === 'refunded', 'recheck 平台 refunded → 订单冲正为 refunded')
  let acct = await db.table('points_accounts').where('visitor_id', V_A).first()
  let refundLedger = await db.table('points_ledger').where('order_id', 'ord_recheck_ref').where('reason', 'refund').get()
  ok(Number(acct.balance) === 0 && refundLedger.length === 1, '冲正撤销未消费剩余（余额 0，1 条 refund 流水）')

  const second = await call(ctx)
  ok(second.body.afterStatus === 'refunded', '重复 recheck 幂等：订单仍 refunded')
  acct = await db.table('points_accounts').where('visitor_id', V_A).first()
  refundLedger = await db.table('points_ledger').where('order_id', 'ord_recheck_ref').where('reason', 'refund').get()
  ok(Number(acct.balance) === 0 && refundLedger.length === 1, '重复冲正不重复扣余额/不重复写 refund 流水')
}

{
  // 6.6 orderId 不存在 → 404
  const db = makeDb()
  const resp = await repair(db, 'ord_not_exist', 'recheck')
  ok(resp.status === 404 && resp.body.error === 'RECONCILE_ORDER_NOT_FOUND', '订单不存在 → 404 RECONCILE_ORDER_NOT_FOUND')
}

{
  // 6.7 并发修复锁：他人持 repair:<id> 未过期 → 409 RECONCILE_LOCKED
  const db = makeDb()
  await seedOrder(db, { id: 'ord_lock_1', status: 'pending' })
  const ts = Date.now()
  await db.table('points_reconcile_locks').insert({ lock_key: 'repair:ord_lock_1', owner: 'other-repair', expires_at: ts + 60000, created_at: ts })
  const resp = await repair(db, 'ord_lock_1', 'recheck')
  ok(resp.status === 409 && resp.body.error === 'RECONCILE_LOCKED', '并发修复锁冲突 → 409 RECONCILE_LOCKED')
}

// ========== 7. 范围解析 ==========
console.log('\n== 7. 范围解析 ==')

{
  // 7.1 date 北京日界
  const cfg = resolveReconcileConfig(ENV)
  const scope = resolveScope(ENV, { date: '2026-12-22' }, cfg)
  const expectedFrom = Date.UTC(2026, 11, 22, 0, 0, 0) - 8 * 3600 * 1000
  ok(scope.from === expectedFrom && scope.to === expectedFrom + 86400000, 'date=2026-12-22 → 北京时间当日 [00:00, 次日00:00)')
}

{
  // 7.2 from/to 毫秒与 ISO 均接受
  const cfg = resolveReconcileConfig(ENV)
  const from = Date.now() - 3600 * 1000
  const to = Date.now()
  const ms = resolveScope(ENV, { from: String(from), to: String(to) }, cfg)
  ok(ms.from === from && ms.to === to, 'from/to 毫秒时间戳接受')
  const iso = resolveScope(ENV, { from: new Date(from).toISOString(), to: new Date(to).toISOString() }, cfg)
  ok(iso.from === from && iso.to === to, 'from/to ISO 8601 接受')
}

{
  // 7.3 超 31 天拒绝
  const cfg = resolveReconcileConfig(ENV)
  let threw = false
  let code = ''
  try {
    resolveScope(ENV, { from: String(Date.now() - 40 * 86400000), to: String(Date.now()) }, cfg)
  } catch (e) { threw = true; code = e.code }
  ok(threw && code === 'RECONCILE_RANGE_TOO_WIDE', '窗口超 31 天 → 400 RECONCILE_RANGE_TOO_WIDE')
}

{
  // 7.4 非法 date / from → 400
  const cfg = resolveReconcileConfig(ENV)
  let badDate = false
  try { resolveScope(ENV, { date: '2026/12/22' }, cfg) } catch (e) { badDate = e.code === 'RECONCILE_BAD_DATE' }
  ok(badDate, '非法 date 格式 → 400 RECONCILE_BAD_DATE')
  let badRange = false
  try { resolveScope(ENV, { from: 'not-a-time' }, cfg) } catch (e) { badRange = e.code === 'RECONCILE_BAD_RANGE' }
  ok(badRange, '非法 from → 400 RECONCILE_BAD_RANGE')
}

{
  // 7.5 单笔：orderId / platformOrderNo 只比对该单
  const db = makeDb()
  await seedOrder(db, { id: 'ord_single_1', status: 'pending' })
  await seedOrder(db, { id: 'ord_single_2', status: 'pending' })
  const platform = [platformOrder('ord_single_1', 'pending'), platformOrder('ord_single_2', 'pending')]
  const ctx = makeCtx(db, { platformOrders: platform, platformSingle: { ord_single_1: platform[0] } })
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/run'
  ctx.body = { orderId: 'ord_single_1' }
  const resp = await call(ctx)
  ok(resp.body.run.localCount === 1 && resp.body.run.platformCount === 1, 'orderId 单笔：本地/平台计数均为 1')

  const db2 = makeDb()
  await seedOrder(db2, { id: 'ord_single_3', status: 'pending', platformOrderNo: 'PLAT_single3' })
  const platform2 = [platformOrder('ord_single_3', 'pending', 100, 'PLAT_single3')]
  const ctx2 = makeCtx(db2, { platformOrders: platform2, platformSingle: { ord_single_3: platform2[0] } })
  ctx2.headers = reqHeaders()
  ctx2.method = 'POST'
  ctx2.path = '/api/points-reconcile/run'
  ctx2.body = { platformOrderNo: 'PLAT_single3' }
  const resp2 = await call(ctx2)
  ok(resp2.body.run.localCount === 1, 'platformOrderNo 单笔：按平台单号定位本地订单')
}

{
  // 7.6 缺省窗口 = 过去 lookback 小时（默认 48h）
  const cfg = resolveReconcileConfig(ENV)
  const before = Date.now()
  const scope = resolveScope(ENV, {}, cfg)
  const after = Date.now()
  ok(scope.to >= before && scope.to <= after, '缺省 to = 当前时间')
  ok(scope.from >= before - 48 * 3600 * 1000 - 1000 && scope.from <= after - 48 * 3600 * 1000 + 1000, '缺省 from = 现在往前 48 小时')
}

// ========== 8. 只读端点 ==========
console.log('\n== 8. 只读 runs / latest / detail ==')

{
  const db = makeDb()
  await seedOrder(db, { id: 'ord_read_1', status: 'pending' })
  const platform = [platformOrder('ord_read_1', 'paid')]
  const webhookCalls = []
  const ctx = makeCtx(db, { platformOrders: platform, platformSingle: { ord_read_1: platform[0] }, webhookCalls })
  ctx.headers = reqHeaders()
  ctx.method = 'POST'
  ctx.path = '/api/points-reconcile/run'
  ctx.body = {}
  const runResp = await call(ctx)
  const runId = runResp.body.run.id

  // 未带 secret → 401
  let g = makeCtx(db, {})
  g.headers = reqHeaders(null)
  g.method = 'GET'
  g.path = '/api/points-reconcile/runs'
  let r = await call(g)
  ok(r.status === 401, 'GET /runs 未授权 → 401')

  // 列表
  g = makeCtx(db, {})
  g.headers = reqHeaders()
  g.method = 'GET'
  g.path = '/api/points-reconcile/runs'
  g.query = { limit: '20', offset: '0' }
  r = await call(g)
  ok(r.status === 200 && r.body.items.length === 1 && r.body.total === 1, 'GET /runs 返回运行列表与总数')

  // latest
  g = makeCtx(db, {})
  g.headers = reqHeaders()
  g.method = 'GET'
  g.path = '/api/points-reconcile/latest'
  r = await call(g)
  ok(r.status === 200 && r.body.run.id === runId, 'GET /latest 返回最近一次 run')

  // detail
  g = makeCtx(db, {})
  g.headers = reqHeaders()
  g.method = 'GET'
  g.path = `/api/points-reconcile/runs/${runId}`
  r = await call(g)
  ok(r.status === 200 && r.body.run.id === runId && Array.isArray(r.body.diffs) && r.body.diffs.length === 1, 'GET /runs/:id 返回详情与 diffs')
  ok(!JSON.stringify(r.body).includes(ENV.ADEP_PAYMENT_API_KEY), '只读响应不泄露 Key')

  // 不存在详情 → 404
  g = makeCtx(db, {})
  g.headers = reqHeaders()
  g.method = 'GET'
  g.path = '/api/points-reconcile/runs/ord_nope'
  r = await call(g)
  ok(r.status === 404 && r.body.error === 'RECONCILE_RUN_NOT_FOUND', '不存在的 run → 404 RECONCILE_RUN_NOT_FOUND')
}

// ========== 9. 静态断言 ==========
console.log('\n== 9. 静态结构断言（workflow / package.json / verify-all） ==')

{
  const wf = readFileSync(fileURLToPath(new URL('../../.github/workflows/points-reconcile.yml', import.meta.url)), 'utf8')
  ok(/cron:\s*'30 0 \* \* \*'/.test(wf), 'workflow 含每日 00:30 UTC cron')
  ok(/secrets\.POINTS_RECONCILE_SECRET/.test(wf), 'workflow 使用 secrets.POINTS_RECONCILE_SECRET')
  ok(/\/api\/points-reconcile\/run/.test(wf), 'workflow 调用对账端点 /api/points-reconcile/run')
  ok(/reconcile-report\.json/.test(wf) && /retention-days:\s*30/.test(wf), 'workflow 上传 reconcile-report.json artifact 保留 30 天')
  ok(/workflow_dispatch:/.test(wf), 'workflow 支持手动触发（date/orderId inputs）')

  const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'))
  ok(typeof pkg.scripts['verify:reconcile'] === 'string', 'package.json 含 verify:reconcile 脚本')

  const verifyAll = readFileSync(fileURLToPath(new URL('../../scripts/verify/verify-all.mjs', import.meta.url)), 'utf8')
  ok(verifyAll.includes('verify-reconcile.mjs'), 'verify-all 接入 verify:reconcile')
}

if (fails) {
  console.error(`\n✗ verify:reconcile 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:reconcile 通过：鉴权 / 锁 / 差异识别 / 告警去重 / 修复幂等 / 范围 / 只读 / 静态断言')
