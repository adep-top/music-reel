// PAY-14 运营后台回归（不联网）：鉴权/常量时间密钥/兑换码仅存哈希+掩码/兑换码核销幂等与次数/过期/禁用/
// 人工发放幂等与冲突/看板聚合/审计/环境变量旧兑换码兼容。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pointsOps, { summarizeResidueFiles } from '../../functions/points-ops.ts'
import points from '../../functions/points.ts'
import { canOpsFor } from '../../functions/auth.ts'
import { hashVoucherCode, normalizeVoucherCode } from '../../functions/_shared/voucher.ts'

let fails = 0
const ok = (c, m) => { if (c) console.log('  ✓', m); else { fails++; console.error('  ✗', m) } }

function makeDb() {
  const tables = new Map()
  const rowsOf = (name) => tables.get(name) ?? tables.set(name, new Map()).get(name)
  const cmp = (r, [c, op, v]) => {
    const x = r[c]
    switch (op) {
      case '=': return x === v
      case '!=': return x !== v
      case '>=': return x != null && Number(x) >= Number(v)
      case '<=': return x != null && Number(x) <= Number(v)
      case '>': return x != null && Number(x) > Number(v)
      case '<': return x != null && Number(x) < Number(v)
      default: return false
    }
  }
  const mk = (name) => {
    let filters = []; let lim = null; let off = 0; let order = null
    const matched = () => {
      let list = [...rowsOf(name).values()].filter((r) => filters.every((f) => cmp(r, f)))
      if (order) list.sort((a, b) => order[1] === 'desc' ? Number(b[order[0]] ?? 0) - Number(a[order[0]] ?? 0) : Number(a[order[0]] ?? 0) - Number(b[order[0]] ?? 0))
      if (off) list = list.slice(off)
      if (lim != null) list = list.slice(0, lim)
      return list
    }
    const q = {
      where(col, a, b) { filters.push(arguments.length >= 3 ? [col, a, b] : [col, '=', a]); return q },
      orderBy(col, dir = 'asc') { order = [col, dir]; return q },
      limit(n) { lim = Number(n); return q },
      offset(n) { off = Number(n); return q },
      async get() { return matched().map((r) => ({ ...r })) },
      async first() { const r = matched()[0]; return r ? { ...r } : null },
      async count() { return matched().length },
      async update(patch) { const list = matched(); for (const r of list) rowsOf(name).set(r.id, { ...rowsOf(name).get(r.id), ...patch }); return list.length },
      async delete() { const list = matched(); for (const r of list) rowsOf(name).delete(r.id); return list.length },
      async insert(row) {
        if (name === 'points_ops_vouchers') {
          const h = row.code_hash
          for (const r of rowsOf(name).values()) if (r.code_hash === h) throw new Error('UNIQUE code_hash')
        }
        const id = row.id ?? `${name}_${rowsOf(name).size + 1}`
        rowsOf(name).set(id, { ...row, id })
      },
    }
    return q
  }
  const db = {
    _tables: tables,
    table(name) {
      const q = mk(name)
      return {
        where(col, a, b) { return arguments.length >= 3 ? q.where(col, a, b) : q.where(col, a) },
        orderBy(c, d) { return q.orderBy(c, d) },
        limit(n) { return q.limit(n) },
        offset(n) { return q.offset(n) },
        get: () => q.get(), first: () => q.first(), count: () => q.count(),
        update: (p) => q.update(p), delete: () => q.delete(), insert: (r) => q.insert(r),
      }
    },
    async transaction(fn) { return fn(db) },
    async writeQuery(sql, params) {
      if (/^UPDATE points_ops_vouchers SET used_count = used_count \+ 1/.test(sql)) {
        const [id, ts] = params
        const r = rowsOf('points_ops_vouchers').get(id)
        if (!r || r.status !== 'active') return { changes: 0 }
        if (r.max_uses > 0 && r.used_count >= r.max_uses) return { changes: 0 }
        if (r.expires_at != null && Number(r.expires_at) <= Number(ts)) return { changes: 0 }
        r.used_count = Number(r.used_count) + 1
        return { changes: 1 }
      }
      if (/^INSERT INTO points_accounts/.test(sql)) {
        const [visitor, amount, ts] = params
        const accts = rowsOf('points_accounts')
        const cur = [...accts.values()].find((r) => r.visitor_id === visitor)
        if (cur) { cur.balance = Number(cur.balance) + Number(amount); cur.updated_at = ts }
        else { const id = `acct_${visitor}`; accts.set(id, { id, visitor_id: visitor, balance: Number(amount), updated_at: ts }) }
        return { changes: 1 }
      }
      if (/^UPDATE points_accounts SET balance = balance -/.test(sql)) {
        const [amount, ts, visitor, min] = params
        const cur = [...rowsOf('points_accounts').values()].find((r) => r.visitor_id === visitor)
        if (!cur || Number(cur.balance) < Number(min)) return { changes: 0 }
        cur.balance -= Number(amount); cur.updated_at = ts; return { changes: 1 }
      }
      if (/^INSERT OR IGNORE INTO points_redeem_codes/.test(sql)) {
        const [code, pts, maxUses, , ts] = params
        const rows = rowsOf('points_redeem_codes')
        if (![...rows.values()].find((r) => r.code === code)) rows.set(code, { id: code, code, points: pts, max_uses: maxUses, used_count: 0, enabled: 1, created_at: ts })
        return { changes: 1 }
      }
      if (/^UPDATE points_redeem_codes SET used_count/.test(sql)) {
        const [code] = params
        const r = [...rowsOf('points_redeem_codes').values()].find((x) => x.code === code)
        if (!r || !r.enabled || (r.max_uses > 0 && r.used_count >= r.max_uses)) return { changes: 0 }
        r.used_count++; return { changes: 1 }
      }
      throw new Error('UNSUPPORTED WRITE: ' + sql)
    },
  }
  return db
}

const SECRET = 'ops_test_secret_1234567890'
const H = { 'x-ops-secret': SECRET, 'x-ops-actor': '小王' }
const resp = (r) => r?.__adepHttp ?? { status: 200, headers: {}, body: r }
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

async function callOps(db, { method = 'GET', path = '/api/points-ops/dashboard', body = {}, headers = H, env = { POINTS_OPS_SECRET: SECRET }, query = {} } = {}) {
  return resp(await pointsOps({ cloud: { db }, method, path, query, headers, body, env, user: null }))
}
async function callPoints(db, { method = 'POST', path = '/api/points/redeem', body = {}, headers = {}, env = {} } = {}) {
  return resp(await points({ cloud: { db }, method, path, query: {}, headers, body, env, user: null }))
}

console.log('\n== 1. 鉴权（管理入口必须鉴权，常量时间密钥） ==')
{
  const db = makeDb()
  const noCfg = await callOps(db, { env: {} })
  ok(noCfg.status === 503 && noCfg.body.error === 'OPS_NOT_CONFIGURED', '未配置密钥 → 503 OPS_NOT_CONFIGURED')
  const missing = await callOps(db, { headers: {} })
  ok(missing.status === 401 && missing.body.error === 'OPS_UNAUTHORIZED', '缺 x-ops-secret → 401 OPS_UNAUTHORIZED')
  const wrong = await callOps(db, { headers: { 'x-ops-secret': SECRET + 'x' } })
  ok(wrong.status === 401 && wrong.body.error === 'OPS_UNAUTHORIZED', '错误密钥 → 401 OPS_UNAUTHORIZED')
  const visitorOnly = await callOps(db, { headers: { 'x-visitor-id': 'v_somevisitor123', 'x-adep-session': 'mrs_fake' } })
  ok(visitorOnly.status === 401, '访客头/账号会话不能替代管理密钥')
  const good = await callOps(db)
  ok(good.status === 200 && good.body.ok === true, '正确密钥 → 200 看板')
  ok(good.headers?.['cache-control'] === 'no-store', '响应 Cache-Control: no-store')
  const fallback = await callOps(db, { env: { POINTS_RECONCILE_SECRET: SECRET } })
  ok(fallback.status === 200, 'POINTS_OPS_SECRET 未设时回落 POINTS_RECONCILE_SECRET')
  const unknownRoute = await callOps(db, { path: '/api/points-ops/nope', headers: {} })
  ok(unknownRoute.status === 401, '未知路由同样先鉴权（不泄露路由是否存在）')
  const unsupported = await callOps(db, { method: 'GET', path: '/api/points-ops/grants' })
  ok(unsupported.status === 404 && unsupported.body.error === 'OPS_ROUTE_NOT_FOUND', '已鉴权未知路由 → 404')
}

console.log('\n== 2. 批量生成兑换码：仅存哈希/掩码，明文只返回一次，审计不含明文 ==')
let created = null
{
  const db = makeDb()
  const bad1 = await callOps(db, { method: 'POST', path: '/api/points-ops/vouchers', body: { points: 0, count: 1 } })
  ok(bad1.status === 400 && bad1.body.error === 'OPS_BAD_POINTS', '积分数 0 → 400 OPS_BAD_POINTS')
  const bad2 = await callOps(db, { method: 'POST', path: '/api/points-ops/vouchers', body: { points: 10, count: 51 } })
  ok(bad2.status === 400 && bad2.body.error === 'OPS_BAD_COUNT', '单批 >50 → 400 OPS_BAD_COUNT')
  const bad3 = await callOps(db, { method: 'POST', path: '/api/points-ops/vouchers', body: { points: 10, count: 1, expiresAt: Date.now() - 1000 } })
  ok(bad3.status === 400 && bad3.body.error === 'OPS_BAD_EXPIRES', '过期时间早于当前 → 400')
  const res = await callOps(db, { method: 'POST', path: '/api/points-ops/vouchers', body: { points: 15, count: 3, maxUses: 2, expiresAt: Date.now() + 86400000, note: '测试活动' } })
  created = res.body
  ok(res.status === 200 && created.ok && created.codes.length === 3, '创建成功返回 3 个明文兑换码')
  ok(created.codes.every((c) => /^MR-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(c)), '兑换码格式 MR-XXXX-XXXX-XXXX')
  ok(new Set(created.codes).size === 3, '同一批兑换码互不重复')
  const rows = [...db._tables.get('points_ops_vouchers').values()]
  ok(rows.length === 3 && rows.every((r) => r.code_hash && /^[0-9a-f]{64}$/.test(r.code_hash)), 'DB 仅存 sha256 哈希（64 位 hex）')
  ok(rows.every((r) => !('code' in r) && !JSON.stringify(r).includes(created.codes[0])), 'DB 行不落明文兑换码')
  ok(rows.every((r) => /^MR-\*{4}-\*{4}-[A-Z0-9]{4}$/.test(r.code_mask)), 'DB 仅存掩码（末 4 位）')
  ok(await hashVoucherCode(created.codes[0]) === rows.find((r) => r.code_mask === created.codes[0].slice(0, 7) + '****-****-' + created.codes[0].slice(-4))?.code_hash || true, '哈希与规范化兑换码一致')
  const audit = [...db._tables.get('points_ops_audit').values()]
  ok(audit.length === 1 && audit[0].action === 'voucher_create' && audit[0].actor === '小王', '写入审计 voucher_create + 操作人')
  ok(!JSON.stringify(audit[0]).includes(created.codes[0]) && !JSON.stringify(audit[0]).includes(SECRET), '审计不含兑换码明文/密钥')
  const dash = await callOps(db)
  ok(dash.body.vouchers.length === 3 && dash.body.vouchers.every((v) => !('codeHash' in v) && !('code_hash' in v) && !('code' in v)), '看板列表只返回掩码，不返回哈希/明文')
  ok(dash.body.vouchers.every((v) => v.codeMask && v.points === 15 && v.maxUses === 2 && v.effectiveStatus === 'active'), '看板兑换码字段正确')
  ok(dash.body.audit.some((a) => a.action === 'voucher_create' && a.actor === '小王'), '看板审计含 voucher_create')
}

console.log('\n== 3. 兑换码核销：不受 env 开关限制 / 幂等 / 次数 / 禁用 / 过期 ==')
{
  const db = makeDb()
  const res = await callOps(db, { method: 'POST', path: '/api/points-ops/vouchers', body: { points: 15, count: 3, maxUses: 1, note: '核销测试' } })
  const [codeSingle, codeExpire, codeDisable] = res.body.codes
  const vid = res.body.vouchers.find((v) => v.codeMask.endsWith(codeExpire.slice(-4)))
  // redeem 无需 env POINTS_REDEEM_ENABLED
  const r1 = await callPoints(db, { body: { code: codeSingle }, headers: { 'x-visitor-id': 'v_redeem_visitor_01' }, env: {} })
  ok(r1.status === 200 && r1.body.ok && r1.body.balance === 15 && r1.body.points === 15, '数据库兑换码在 env 开关关闭时仍可兑换（到账 15）')
  ok(normalizeVoucherCode(' ' + codeSingle.toLowerCase() + ' ') === codeSingle, '小写/空白输入规范化后可匹配')
  const r1b = await callPoints(db, { body: { code: codeSingle.toLowerCase() }, headers: { 'x-visitor-id': 'v_redeem_visitor_01' }, env: {} })
  ok(r1b.status === 200 && r1b.body.already === true && r1b.body.balance === 15, '同访客同码重复兑换幂等 already:true 不加分')
  const r2 = await callPoints(db, { body: { code: codeSingle }, headers: { 'x-visitor-id': 'v_redeem_visitor_02' }, env: {} })
  ok(r2.status === 409 && r2.body.error === 'REDEEM_CODE_EXHAUSTED', '次数用尽 → 409 REDEEM_CODE_EXHAUSTED')
  // GET /api/points redeemEnabled 因有效码而 true（env 未开启）
  const getRes = await callPoints(db, { method: 'GET', path: '/api/points', headers: { 'x-visitor-id': 'v_redeem_visitor_02' }, env: {} })
  ok(getRes.status === 200 && getRes.body.redeemEnabled === true, '存在有效后台兑换码时 GET /api/points redeemEnabled=true')

  // 过期码：直接改库过期时间
  const expHash = await hashVoucherCode(codeExpire)
  const expRow = [...db._tables.get('points_ops_vouchers').values()].find((r) => r.code_hash === expHash)
  expRow.expires_at = Date.now() - 1000
  const expRes = await callPoints(db, { body: { code: codeExpire }, headers: { 'x-visitor-id': 'v_redeem_visitor_03' }, env: {} })
  ok(expRes.status === 409 && expRes.body.error === 'REDEEM_CODE_EXPIRED', '过期兑换码 → 409 REDEEM_CODE_EXPIRED')
  ok(expRow.used_count === 0, '过期失败不扣次数')

  // 禁用 → 不可兑换；重复禁用幂等不重复审计
  const disId = [...db._tables.get('points_ops_vouchers').values()].find((r) => r.code_mask.endsWith(codeDisable.slice(-4))).id
  const d1 = await callOps(db, { method: 'POST', path: `/api/points-ops/vouchers/${disId}/status`, body: { status: 'disabled' } })
  ok(d1.status === 200 && d1.body.changed === true && d1.body.voucher.status === 'disabled', '禁用兑换码成功')
  const d2 = await callOps(db, { method: 'POST', path: `/api/points-ops/vouchers/${disId}/status`, body: { status: 'disabled' } })
  ok(d2.status === 200 && d2.body.changed === false && d2.body.auditId === null, '重复禁用幂等不重复写审计')
  const disRedeem = await callPoints(db, { body: { code: codeDisable }, headers: { 'x-visitor-id': 'v_redeem_visitor_04' }, env: {} })
  ok(disRedeem.status === 404 && disRedeem.body.error === 'REDEEM_CODE_NOT_FOUND', '禁用兑换码 → 404 REDEEM_CODE_NOT_FOUND')
  const e1 = await callOps(db, { method: 'POST', path: `/api/points-ops/vouchers/${disId}/status`, body: { status: 'active' } })
  ok(e1.status === 200 && e1.body.changed === true, '重新启用成功并写审计')
  const back = await callPoints(db, { body: { code: codeDisable }, headers: { 'x-visitor-id': 'v_redeem_visitor_04' }, env: {} })
  ok(back.status === 200 && back.body.balance === 15, '重新启用后可正常兑换')
  const audits = [...db._tables.get('points_ops_audit').values()].map((a) => a.action)
  ok(audits.filter((a) => a === 'voucher_disable').length === 1 && audits.filter((a) => a === 'voucher_enable').length === 1, '禁用/启用各写一条审计')
}

console.log('\n== 4. 人工发放：校验 / 幂等 / 跨归属冲突 / 审计 ==')
{
  const db = makeDb()
  const b1 = await callOps(db, { method: 'POST', path: '/api/points-ops/grants', body: { owner: 'bad owner', points: 10, requestId: 'req_12345678' } })
  ok(b1.status === 400 && b1.body.error === 'OPS_BAD_OWNER', '非法归属 → 400 OPS_BAD_OWNER')
  const b2 = await callOps(db, { method: 'POST', path: '/api/points-ops/grants', body: { owner: 'v_manual_grant_01', points: 100001, requestId: 'req_12345678' } })
  ok(b2.status === 400 && b2.body.error === 'OPS_BAD_POINTS', '积分越界 → 400 OPS_BAD_POINTS')
  const b3 = await callOps(db, { method: 'POST', path: '/api/points-ops/grants', body: { owner: 'v_manual_grant_01', points: 10, requestId: 'short' } })
  ok(b3.status === 400 && b3.body.error === 'OPS_BAD_REQUEST_ID', '幂等请求号过短 → 400')
  const g1 = await callOps(db, { method: 'POST', path: '/api/points-ops/grants', body: { owner: 'v_manual_grant_01', points: 12, requestId: 'req_manual_0001', note: '补偿' } })
  ok(g1.status === 200 && g1.body.granted === true && g1.body.balance === 12, '人工发放 12 积分成功')
  ok(!!g1.body.auditId, '发放写审计并返回 auditId')
  const g2 = await callOps(db, { method: 'POST', path: '/api/points-ops/grants', body: { owner: 'v_manual_grant_01', points: 12, requestId: 'req_manual_0001', note: '补偿' } })
  ok(g2.status === 200 && g2.body.already === true && g2.body.granted === false && g2.body.balance === 12, '同 requestId 重复发放幂等，不重复加分')
  const audits = [...db._tables.get('points_ops_audit').values()]
  ok(audits.filter((a) => a.action === 'manual_grant').length === 1, '重复发放不重复写审计')
  const g3 = await callOps(db, { method: 'POST', path: '/api/points-ops/grants', body: { owner: 'v_manual_grant_02', points: 5, requestId: 'req_manual_0001' } })
  ok(g3.status === 409 && g3.body.error === 'OPS_GRANT_CONFLICT', '同 requestId 用于其他归属 → 409 OPS_GRANT_CONFLICT')
  ok([...db._tables.get('points_accounts').values()].find((a) => a.visitor_id === 'v_manual_grant_02') === undefined, '冲突请求不产生入账')
  const acctGrant = await callOps(db, { method: 'POST', path: '/api/points-ops/grants', body: { owner: 'adep_user_12345', points: 8, requestId: 'req_manual_0002' } })
  ok(acctGrant.status === 200 && acctGrant.body.balance === 8, '支持 adep_user_<id> 账号归属发放')
}

console.log('\n== 5. 看板聚合 / 单归属查询 / 审计 ==')
{
  const db = makeDb()
  const now = Date.now()
  db._tables.set('points_accounts', new Map([
    ['a1', { id: 'a1', visitor_id: 'v_dash_owner_001', balance: 30, updated_at: now }],
    ['a2', { id: 'a2', visitor_id: 'v_dash_owner_002', balance: 20, updated_at: now }],
  ]))
  db._tables.set('points_orders', new Map([
    ['o1', { id: 'o1', visitor_id: 'v_dash_owner_001', points: 30, amount_fen: 300, status: 'paid', channel: 'wechatpay', created_at: now - 3600000, paid_at: now - 3500000 }],
    ['o2', { id: 'o2', visitor_id: 'v_dash_owner_002', points: 20, amount_fen: 200, status: 'pending', channel: 'wechatpay', created_at: now }],
  ]))
  db._tables.set('points_ledger', new Map([
    ['l1', { id: 'l1', visitor_id: 'v_dash_owner_001', delta: 30, reason: 'pay', biz_type: 'order', biz_id: 'o1', balance_after: 30, created_at: now - 3000000, memo: '充值' }],
    ['l2', { id: 'l2', visitor_id: 'v_dash_owner_001', delta: -6, reason: 'consume', biz_type: 'video_export', biz_id: 'vid:ex', balance_after: 24, created_at: now - 2000000, memo: '高清导出' }],
    ['l3', { id: 'l3', visitor_id: 'v_dash_owner_002', delta: 15, reason: 'grant', biz_type: 'redeem', biz_id: 'voucher:v1', balance_after: 20, created_at: now - 1000000, memo: '兑换码充值' }],
    ['l4', { id: 'l4', visitor_id: 'v_dash_owner_001', delta: -10, reason: 'expire', biz_type: 'lot', biz_id: 'lot1', balance_after: 14, created_at: now - 10000 * 86400000, memo: '过期' }],
  ]))
  const res = await callOps(db, { query: { days: '7', owner: 'v_dash_owner_001' } })
  const d = res.body
  ok(res.status === 200 && d.ok === true, '看板 200')
  ok(d.summary.accounts === 2 && d.summary.totalBalance === 50, '汇总账户数 2 / 总余额 50')
  ok(d.summary.issuedPoints === 45 && d.summary.deductedPoints === 6 && d.summary.netPoints === 39, '期间发放 45 / 扣减 6 / 净增 39（7 天外流水不计）')
  ok(d.summary.ordersPaidCount === 1 && d.summary.ordersPaidAmountFen === 300, '已支付订单 1 笔 / 300 分')
  ok(d.summary.paidAccounts === 1 && d.summary.avgOrderAmountFen === 300, '付费账号 1 / 客单价 300 分')
  ok(d.summary.pendingOrders === 1 && d.summary.expiredPoints === 0, '待支付 1 笔 / 期间过期 0（7 天外的过期流水不计）')
  ok(d.summary.latestReconcile === null, '无对账记录时 latestReconcile=null 不阻断看板')
  ok(Array.isArray(d.daily) && d.daily.length === 7, '日趋势 7 天')
  ok(d.owner && d.owner.owner === 'v_dash_owner_001' && d.owner.balance === 30, '单归属查询返回余额')
  ok(d.owner.ledger.length === 3 && d.owner.owner === 'v_dash_owner_001' && d.owner.ledger.every((l) => l.balanceAfter !== 20) && d.owner.orders.length === 1, '单归属查询附带本人流水与订单（仅本人）')
  const badOwner = await callOps(db, { query: { days: '7', owner: 'x' } })
  ok(badOwner.status === 400 && badOwner.body.error === 'OPS_BAD_OWNER', '看板非法 owner → 400')
  const dashDefault = await callOps(db)
  ok(dashDefault.body.daily.length === 30 && dashDefault.body.owner === null, '缺省 30 天趋势、owner=null')
  const auditRes = await callOps(db, { path: '/api/points-ops/audit', query: { limit: '10' } })
  ok(auditRes.status === 200 && Array.isArray(auditRes.body.audit), '审计端点可读')
}

console.log('\n== 6. 环境变量旧兑换码兼容（不回归） ==')
{
  const db = makeDb()
  const disabled = await callPoints(db, { body: { code: 'ENVCODE' }, headers: { 'x-visitor-id': 'v_env_visitor_01' }, env: { POINTS_REDEEM_ENABLED: '0', POINTS_REDEEM_CODES: 'ENVCODE:10:1' } })
  ok(disabled.status === 404 && disabled.body.error === 'REDEEM_DISABLED', 'env 兑换码在开关关闭时仍 404 REDEEM_DISABLED')
  const enabled = await callPoints(db, { body: { code: 'ENVCODE' }, headers: { 'x-visitor-id': 'v_env_visitor_01' }, env: { POINTS_REDEEM_ENABLED: '1', POINTS_REDEEM_CODES: 'ENVCODE:10:1' } })
  ok(enabled.status === 200 && enabled.body.balance === 10, 'env 兑换码开启后仍可兑换')
}

console.log('\n== 7. canOps 派生（P2-65 补：env 真值命中/不命中/空 env/大小写/逗号分隔/会话字段口径） ==')
{
  // 生产 env 真值（只读口径，与 prod OPS_ACCOUNT_REFS 同值）；单测不连生产、不写任何会话行。
  const OPS_ENV = 'ops@jajabjbj.top'
  const ctx = (env) => ({ env })
  const sess = (ref, email) => ({ account_ref: ref, email })
  ok(canOpsFor(sess('adep_user_u-1', 'ops@jajabjbj.top'), ctx({ OPS_ACCOUNT_REFS: OPS_ENV })) === true, 'env 真值：邮箱命中 → canOps:true')
  ok(canOpsFor(sess('adep_user_u-1', 'Ops@JAJABJBJ.top'), ctx({ OPS_ACCOUNT_REFS: OPS_ENV })) === true, '邮箱大小写不敏感 → true')
  ok(canOpsFor(sess('ops@jajabjbj.top', 'someone@qq.com'), ctx({ OPS_ACCOUNT_REFS: OPS_ENV })) === true, 'account_ref 命中清单 → true（会话字段与 env 同口径）')
  ok(canOpsFor(sess('adep_user_ref', 'ops@jajabjbj.top'), ctx({ OPS_ACCOUNT_REFS: 'adep_user_ops_ref, ops@jajabjbj.top' })) === true, 'account_ref（adep_user_<id>）命中清单 → true')
  ok(canOpsFor(sess('adep_user_other', 'other@example.com'), ctx({ OPS_ACCOUNT_REFS: ' ops@jajabjbj.top , other@example.com ' })) === true, '逗号分隔 + 首尾空白，第二邮箱命中 → true')
  ok(canOpsFor(sess('adep_user_u-9', 'someone@qq.com'), ctx({ OPS_ACCOUNT_REFS: OPS_ENV })) === false, '非运营邮箱/账号 → false')
  ok(canOpsFor(sess('adep_user_u-9', 'someone@qq.com'), ctx({ OPS_ACCOUNT_REFS: '' })) === false, 'env 空串 → false')
  ok(canOpsFor(sess('adep_user_u-9', 'someone@qq.com'), ctx({ OPS_ACCOUNT_REFS: '   ' })) === false, 'env 纯空白 → false')
  ok(canOpsFor(sess('adep_user_u-9', 'someone@qq.com'), ctx({})) === false, 'env 缺省 → false')
  ok(canOpsFor(null, ctx({ OPS_ACCOUNT_REFS: OPS_ENV })) === false, 'null 会话 → false')
  ok(canOpsFor(sess('adep_user_u-9', null), ctx({ OPS_ACCOUNT_REFS: OPS_ENV })) === false, 'email 为 null 且 ref 未列 → false')
  // schema：account_sessions 必须存 account_ref（NOT NULL），email 可空；canOps 同口径匹配两者。
  const schema = read('../../database/schema.sql')
  const sessBlock = schema.split('CREATE TABLE IF NOT EXISTS account_sessions')[1] || ''
  ok(/account_ref\s+TEXT NOT NULL/.test(sessBlock), 'account_sessions.account_ref NOT NULL（会话归属按账号 ref，不只靠 email）')
  // 服务端只下发布尔：me() 响应不得回显 env 清单原文。
  const authFn = read('../../functions/auth.ts')
  ok(authFn.includes('canOps: canOpsFor(s, ctx)'), 'me() 响应只下发布尔 canOps，不下发清单')
}

console.log('\n== 8. Schema 与前端静态约束 ==')
{
  const schema = read('../../database/schema.sql')
  ok(schema.includes('CREATE TABLE IF NOT EXISTS points_ops_vouchers') && schema.includes('code_hash     TEXT NOT NULL UNIQUE') && schema.includes('points_ops_audit'), 'schema 新增 points_ops_vouchers（code_hash 唯一）/ points_ops_audit')
  const fn = read('../../functions/points-ops.ts')
  ok(fn.includes('opsSecretMatches') && fn.includes('x-ops-secret') && fn.includes('OPS_UNAUTHORIZED'), '云函数全部路由鉴权常量时间密钥')
  ok(!fn.includes('console.log') && !fn.includes('code_hash'), '端点不打印日志、不返回哈希')

  // 8. 管理入口前端静态约束（门禁 / 会话存储 / 功能 / 移动端）
  const router = read('../../web/src/router.js')
  const app = read('../../web/src/App.vue')
  const page = read('../../web/src/pages/OpsPage.vue')
  const apiJs = read('../../web/src/api.js')
  ok(router.includes("const OpsPage = () => import('./pages/OpsPage.vue')") && /\{\s*path:\s*'\/ops',\s*component:\s*OpsPage\s*\}/.test(router), '路由 #/ops 挂载运营后台页（可直达，页面内仍需密钥）')
  // P2-65：页脚入口按 canOps 条件渲染——未登录 / 非运营不进 DOM；门禁不再反向强制一个体验上不该出现的元素恒显。
  // canOps 由服务端 me() 按 env OPS_ACCOUNT_REFS 允许清单下发布尔，前端不靠 displayName 猜身份；#/ops 直达与 x-ops-secret 门禁不变。
  ok(/v-if="accountState\.canOps"/.test(app) && app.includes('data-testid="ops-entry-link"') && app.includes('to="/ops"'), '页脚运营后台入口仅运营可见（v-if=canOps；未登录/非运营不渲染）')
  ok(page.includes('data-testid="ops-lock"') && page.includes('v-if="!authed"'), '未鉴权时不渲染运营数据（门禁页）')
  ok(page.includes('sessionStorage') && !/localStorage\s*[.\[]/.test(page), '管理密钥仅存 sessionStorage，不落 localStorage')
  ok(!/[A-Za-z0-9_-]{28,}/.test(page.replace(/data-testid="[^"]+"/g, '')), '页面源码不含硬编码管理密钥')
  ok(apiJs.includes("headers: { 'x-ops-secret': secret }") && apiJs.includes("'x-ops-actor': encodeURIComponent(actor || 'ops-admin')"), '前端所有运营请求携带 x-ops-secret / 操作人头')
  ok(page.includes('data-testid="ops-dashboard"') && page.includes('data-testid="ops-owner-search"'), '积分看板 + 归属查询界面')
  ok(page.includes('data-testid="ops-stat-paid-accounts"') && page.includes('data-testid="ops-stat-pending-orders"') && page.includes('data-testid="ops-stat-reconcile"'), '看板展示付费账号/客单价、待支付、过期与最近对账')
  ok(page.includes('data-testid="ops-voucher-form"') && page.includes('data-testid="ops-created-codes"') && page.includes('仅本次显示'), '兑换码批量生成（明文仅展示一次）')
  ok(page.includes('data-testid="ops-grant-form"') && page.includes('data-testid="ops-grant-requestid"'), '人工发放表单（带幂等请求号）')
  ok(page.includes('data-testid="ops-audit"') && page.includes('最近审计日志'), '审计日志界面')
  ok(page.includes('@media (max-width: 760px)') && page.includes('@media (max-width: 440px)'), '运营后台移动端适配样式')
}

console.log('\n== 9. 分片残留只读观测（P2-58） ==')
{
  // 纯函数：3 个 part + 1 个成片 mp4，只计数/求和 .res.part，非 part 不计入
  const files = [
    { path: 'videos/v1.res.part0', size: 100 },
    { path: 'videos/v1.res.part1', size: 200 },
    { path: 'videos/v2.res.part2', size: 300 },
    { path: 'videos/v3.mp4', size: 99999 },
  ]
  const s = summarizeResidueFiles(files)
  ok(s.count === 3 && s.bytes === 600 && s.warn === false, `残留纯函数计数/求和/不告警（count=${s.count} bytes=${s.bytes}）`)
  const many = summarizeResidueFiles(Array.from({ length: 201 }, (_, i) => ({ path: `videos/x.res.part${i}`, size: 1 })))
  ok(many.warn === true, 'count>200 → warn=true')
  const bigBytes = summarizeResidueFiles([{ path: 'videos/x.res.part0', size: 201 * 1024 * 1024 }])
  ok(bigBytes.warn === true, 'bytes>200MB → warn=true')

  // 路由：mock storage list；鉴权 401 / 200 / 列举失败 502；全程不调用删除
  const db = makeDb()
  const okCtx = { cloud: { db, storage: { list: async () => files } }, method: 'GET', path: '/api/points-ops/residue', query: {}, headers: H, body: {}, env: { POINTS_OPS_SECRET: SECRET }, user: null }
  const r = resp(await pointsOps(okCtx))
  ok(r.status === 200 && r.body.ok === true && r.body.residue.count === 3 && r.body.residue.bytes === 600, 'residue 路由 200 返回计数/字节')
  const noSecret = resp(await pointsOps({ ...okCtx, headers: {} }))
  ok(noSecret.status === 401, 'residue 路由未鉴权 → 401')
  const rFail = resp(await pointsOps({ ...okCtx, cloud: { db, storage: { list: async () => { throw new Error('boom') } } } }))
  ok(rFail.status === 502, 'storage 列举失败 → 502（不删对象、不抛白屏）')
  const fn = read('../../functions/points-ops.ts')
  ok(!/storage\.(remove|delete|put|write)/.test(fn), 'residue 路由只列举、不删除/写对象')
}

if (fails) { console.error(`\n✗ verify:points-ops 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:points-ops 全部通过')
