// PAY-12 高清导出付费档位回归（不联网）：
// 1) 定价集中可配置：默认 6 / env 覆盖 / 0=免费 / 非法回落；高清码率 > 标准且标准档口径不变；
// 2) 预扣→成功结算→失败/取消退款：余额不足 402 且不产出预扣/流水；同 attemptId 重复提交不重复扣费；
// 3) 结算后不可退款、重复结算幂等；退款后重复退款幂等；跨访客作品 404；超时未完成自动退款。
// 运行：bun run verify:export-pay
import points from '../../functions/points.ts'
import {
  DEFAULT_EXPORT_HD_COST,
  resolveExportHdCost,
  resolveExportHoldTimeoutMinutes,
  exportAttemptBizId,
} from '../../functions/_shared/exportPricing.ts'
import { pickVideoBitrate, EXPORT_HD_MAX_VIDEO_BPS } from '../../web/src/render/exporter.js'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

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
      default: return false
    }
  }
  const mkQuery = (name) => {
    let filters = []
    const matched = () => [...rowsOf(name).values()].filter((r) => filters.every((f) => cmp(r, f)))
    const q = {
      where(col, a, b) { filters.push(arguments.length >= 3 ? [col, a, b] : [col, '=', a]); return q },
      orderBy() { return q },
      limit() { return q },
      offset() { return q },
      async count() { return matched().length },
      async get() { return matched().map((r) => ({ ...r })) },
      async first() { const r = matched()[0]; return r ? { ...r } : null },
      async update(patch) { const list = matched(); for (const r of list) rowsOf(name).set(r.id, { ...rowsOf(name).get(r.id), ...patch }); return list.length },
      async delete() { const list = matched(); for (const r of list) rowsOf(name).delete(r.id); return list.length },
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
        async insert(row) { rowsOf(name).set(row.id ?? `${name}_${rowsOf(name).size}`, { ...row }) },
        async update(patch) { return mkQuery(name).update(patch) },
        async delete() { return mkQuery(name).delete() },
      }
    },
    async transaction(fn) { return fn(db) },
    async writeQuery(sql, params) {
      if (/^UPDATE points_accounts SET balance = balance -/.test(sql)) {
        const [amount, ts, visitor, minBalance] = params
        const rows = rowsOf('points_accounts'); const row = rows.get(visitor)
        if (!row || Number(row.balance) < minBalance) return { changes: 0 }
        row.balance = Number(row.balance) - amount; row.updated_at = ts; return { changes: 1 }
      }
      if (/^INSERT INTO points_accounts/.test(sql)) {
        const [visitor, amount, ts] = params
        const rows = rowsOf('points_accounts'); const row = rows.get(visitor)
        if (row) { row.balance = Number(row.balance) + amount; row.updated_at = ts }
        else rows.set(visitor, { visitor_id: visitor, balance: amount, updated_at: ts })
        return { changes: 1 }
      }
      throw new Error('UNSUPPORTED WRITE QUERY: ' + sql)
    },
  }
  return db
}

const V_A = 'v_export_pay_A00001'
const V_B = 'v_export_pay_B00002'
const VID_A = 'vid_export_pay_A00001'
const VID_B = 'vid_export_pay_B00002'

function seed(db = makeDb(), balance = 20) {
  const ts = Date.now()
  if (!db._tables.has('points_accounts')) db._tables.set('points_accounts', new Map())
  const accounts = db._tables.get('points_accounts')
  accounts.set(V_A, { visitor_id: V_A, balance, updated_at: ts })
  accounts.set(V_B, { visitor_id: V_B, balance: 100, updated_at: ts })
  db._tables.set('videos', new Map([
    [VID_A, { id: VID_A, visitor_id: V_A, title: 'A', status: 'draft', created_at: ts, updated_at: ts }],
    [VID_B, { id: VID_B, visitor_id: V_B, title: 'B', status: 'draft', created_at: ts, updated_at: ts }],
  ]))
  return db
}

async function callPoints(ctx, { method = 'POST', path = '/api/points/export-hold', body = {}, env = {}, visitor = V_A } = {}) {
  const c = { ...ctx, method, path, query: {}, headers: visitor ? { 'x-visitor-id': visitor } : {}, body, env, user: null }
  return points(c)
}

const bodyOf = (resp) => resp?.__adepHttp?.body ?? resp
const statusOf = (resp) => resp?.__adepHttp?.status ?? 200
const countRows = (db, table, pred = () => true) => [...(db._tables.get(table)?.values() ?? [])].filter(pred).length

console.log('\n== 1. 定价与码率 ==')
{
  ok(DEFAULT_EXPORT_HD_COST === 6, '默认高清导出 6 积分/次')
  ok(resolveExportHdCost(undefined) === 6 && resolveExportHdCost({}) === 6, '缺省/空 env → 默认 6')
  ok(resolveExportHdCost({ EXPORT_HD_POINTS_COST: '12' }) === 12, 'env 覆盖 → 12')
  ok(resolveExportHdCost({ EXPORT_HD_POINTS_COST: '0' }) === 0, 'env=0 → 免费')
  ok(resolveExportHdCost({ EXPORT_HD_POINTS_COST: '-1' }) === 6 && resolveExportHdCost({ EXPORT_HD_POINTS_COST: 'x' }) === 6, '负数/非法回落默认 6')
  ok(resolveExportHoldTimeoutMinutes(undefined) === 30 && resolveExportHoldTimeoutMinutes({ EXPORT_HOLD_TIMEOUT_MINUTES: '15' }) === 15, '超时配置默认 30 / env 可覆盖')
  ok(pickVideoBitrate(30) === 6_000_000, '免费标准档 30s 仍为 6Mbps（无回归）')
  ok(pickVideoBitrate(30, { highQuality: true }) === EXPORT_HD_MAX_VIDEO_BPS && EXPORT_HD_MAX_VIDEO_BPS === 12_000_000, '高清档 30s 提升到 12Mbps 上限')
  ok(pickVideoBitrate(180, { highQuality: true }) > pickVideoBitrate(180), '高清档 180s 码率高于标准档')
  ok(pickVideoBitrate(0, { highQuality: true }) === pickVideoBitrate(30, { highQuality: true }), '高清档非法曲长按 30s 档处理')
  ok(exportAttemptBizId('vid', 'ex_12345678') === 'vid:ex_12345678', '幂等业务键 = videoId:attemptId')
}

console.log('\n== 2. GET /api/points pricing 下发 ==')
{
  const db = seed(); const ctx = { cloud: { db } }
  const res = await callPoints(ctx, { method: 'GET', path: '/api/points' })
  const b = bodyOf(res)
  ok(statusOf(res) === 200 && b.pricing?.exportHdCost === 6, 'GET /api/points 下发 pricing.exportHdCost=6')
  ok(b.exportHold === null, '无预扣时 GET exportHold=null')
  const res2 = await callPoints(ctx, { method: 'GET', path: '/api/points', env: { EXPORT_HD_POINTS_COST: '9' } })
  ok(bodyOf(res2).pricing?.exportHdCost === 9, 'env 覆盖后 GET 下发 9')
}

console.log('\n== 3. 余额不足 402 拦截且不扣费 ==')
{
  const db = seed(makeDb(), 5); const ctx = { cloud: { db } }
  const res = await callPoints(ctx, { body: { videoId: VID_A, attemptId: 'ex_0000000001' } })
  const b = bodyOf(res)
  ok(statusOf(res) === 402 && b.error === 'INSUFFICIENT_POINTS' && b.needed === 6 && b.balance === 5, '余额不足 402，返回 needed/balance')
  ok(countRows(db, 'points_holds') === 0 && countRows(db, 'points_ledger') === 0, '余额不足不产生预扣单/流水')
  ok([...db._tables.get('points_accounts').values()].find((r) => r.visitor_id === V_A).balance === 5, '余额不变、不为负')
}

console.log('\n== 3b. 余额恰好用完时同 attemptId 重复预扣仍幂等 ==')
{
  const db = seed(makeDb(), 6); const ctx = { cloud: { db } }
  const attempt = 'ex_00000000a1'
  const h1 = await callPoints(ctx, { body: { videoId: VID_A, attemptId: attempt } })
  ok(statusOf(h1) === 200 && bodyOf(h1).balance === 0 && bodyOf(h1).already === false, '余额 6 恰好全部预扣成功（余额 0）')
  const h2 = await callPoints(ctx, { body: { videoId: VID_A, attemptId: attempt } })
  ok(statusOf(h2) === 200 && bodyOf(h2).already === true && bodyOf(h2).balance === 0, '余额 0 时重复预扣仍返回 200 already:true（不误报 402）')
  ok(countRows(db, 'points_holds') === 1 && countRows(db, 'points_ledger') === 1, '仅一条预扣单/流水，不重复扣费')
}

console.log('\n== 4. 预扣 → 结算幂等；重复提交不重复扣费 ==')
{
  const db = seed(); const ctx = { cloud: { db } }
  const attempt = 'ex_0000000002'
  const h1 = await callPoints(ctx, { body: { videoId: VID_A, attemptId: attempt } })
  ok(statusOf(h1) === 200 && bodyOf(h1).balance === 14 && bodyOf(h1).already === false, '预扣成功：20 → 14')
  const h2 = await callPoints(ctx, { body: { videoId: VID_A, attemptId: attempt } })
  ok(statusOf(h2) === 200 && bodyOf(h2).already === true && bodyOf(h2).balance === 14, '同 attemptId 重复预扣 already:true，不再扣费')
  ok(countRows(db, 'points_ledger', (r) => r.reason === 'consume' && r.biz_type === 'video_export') === 1, '仅一条 video_export consume 流水')
  const s1 = await callPoints(ctx, { path: '/api/points/export-settle', body: { videoId: VID_A, attemptId: attempt } })
  ok(statusOf(s1) === 200 && bodyOf(s1).settled === true && bodyOf(s1).balance === 14, '成功结算：余额保持 14')
  const s2 = await callPoints(ctx, { path: '/api/points/export-settle', body: { videoId: VID_A, attemptId: attempt } })
  ok(statusOf(s2) === 200 && bodyOf(s2).already === true && bodyOf(s2).balance === 14, '重复结算幂等 already:true 不加积分')
  const rAfter = await callPoints(ctx, { path: '/api/points/export-refund', body: { videoId: VID_A, attemptId: attempt } })
  ok(statusOf(rAfter) === 409 && bodyOf(rAfter).error === 'EXPORT_ALREADY_SETTLED', '已结算不可退款 409')
  ok([...db._tables.get('points_accounts').values()].find((r) => r.visitor_id === V_A).balance === 14, '结算后余额仍为 14')
}

console.log('\n== 5. 失败/取消退款幂等 ==')
{
  const db = seed(); const ctx = { cloud: { db } }
  const attempt = 'ex_0000000003'
  await callPoints(ctx, { body: { videoId: VID_A, attemptId: attempt } })
  const r1 = await callPoints(ctx, { path: '/api/points/export-refund', body: { videoId: VID_A, attemptId: attempt } })
  ok(statusOf(r1) === 200 && bodyOf(r1).refunded === true && bodyOf(r1).balance === 20, '退款成功：14 → 20')
  const r2 = await callPoints(ctx, { path: '/api/points/export-refund', body: { videoId: VID_A, attemptId: attempt } })
  ok(statusOf(r2) === 200 && bodyOf(r2).already === true && bodyOf(r2).balance === 20, '重复退款幂等，不重复加积分')
  const sAfter = await callPoints(ctx, { path: '/api/points/export-settle', body: { videoId: VID_A, attemptId: attempt } })
  ok(statusOf(sAfter) === 409 && bodyOf(sAfter).error === 'EXPORT_HOLD_REFUNDED', '已退款不可结算 409')
  ok(countRows(db, 'points_ledger', (r) => r.reason === 'refund') === 1, '仅一条 refund 流水')
}

console.log('\n== 5b. 放弃并退款：余额归位、流水不重复、重复退款幂等、GET 读数随归位清空 ==')
{
  const db = seed(); const ctx = { cloud: { db } }
  const attempt = 'ex_00000000a7'
  await callPoints(ctx, { body: { videoId: VID_A, attemptId: attempt } })
  const afterHold = [...db._tables.get('points_accounts').values()].find((r) => r.visitor_id === V_A).balance
  ok(afterHold === 14, '预扣后余额 20 → 14')
  const g1 = await callPoints(ctx, { method: 'GET', path: '/api/points' })
  ok(bodyOf(g1).exportHold?.amount === 6 && Number(bodyOf(g1).exportHold?.expiresAt) > Date.now(), 'GET 下发 exportHold.amount/expiresAt（TTL 未过期）')
  const r1 = await callPoints(ctx, { path: '/api/points/export-refund', body: { videoId: VID_A, attemptId: attempt } })
  ok(statusOf(r1) === 200 && bodyOf(r1).refunded === true && bodyOf(r1).balance === 20, '放弃退款后余额归位 14 → 20')
  const r2 = await callPoints(ctx, { path: '/api/points/export-refund', body: { videoId: VID_A, attemptId: attempt } })
  ok(statusOf(r2) === 200 && bodyOf(r2).already === true && bodyOf(r2).balance === 20, '重复退款幂等，余额不重复加')
  const g2 = await callPoints(ctx, { method: 'GET', path: '/api/points' })
  ok(bodyOf(g2).exportHold === null, '退款后 GET 不再返回 held 预扣')
  const ledger = [...db._tables.get('points_ledger').values()]
  ok(ledger.filter((l) => l.reason === 'consume' && l.biz_type === 'video_export').length === 1, '仅一条 video_export consume 流水')
  ok(ledger.filter((l) => l.reason === 'refund' && l.biz_type === 'video_export').length === 1, '仅一条 video_export refund 流水')
}

console.log('\n== 6. 归属隔离 / 参数校验 / 免费档 ==')
{
  const db = seed(); const ctx = { cloud: { db } }
  const x1 = await callPoints(ctx, { body: { videoId: VID_B, attemptId: 'ex_0000000004' } })
  ok(statusOf(x1) === 404 && bodyOf(x1).error === 'VIDEO_NOT_FOUND', '跨访客视频不可预扣（404）')
  const x2 = await callPoints(ctx, { body: { videoId: VID_A, attemptId: 'bad' } })
  ok(statusOf(x2) === 400 && bodyOf(x2).error === 'BAD_EXPORT_ATTEMPT', '非法 attemptId 400')
  const x3 = await callPoints(ctx, { body: { videoId: VID_A, attemptId: 'ex_0000000004' }, visitor: V_B })
  ok(statusOf(x3) === 404, '访客 B 不能用访客 A 的视频预扣')
  const freeCtx = { cloud: { db } }
  const f1 = await callPoints(freeCtx, { body: { videoId: VID_A, attemptId: 'ex_0000000005' }, env: { EXPORT_HD_POINTS_COST: '0' } })
  ok(statusOf(f1) === 200 && bodyOf(f1).free === true && bodyOf(f1).balance === 20, '免费档不扣积分（free:true）')
  const f2 = await callPoints(freeCtx, { path: '/api/points/export-settle', body: { videoId: VID_A, attemptId: 'ex_0000000005' }, env: { EXPORT_HD_POINTS_COST: '0' } })
  const f3 = await callPoints(freeCtx, { path: '/api/points/export-refund', body: { videoId: VID_A, attemptId: 'ex_0000000005' }, env: { EXPORT_HD_POINTS_COST: '0' } })
  ok(statusOf(f2) === 200 && bodyOf(f2).free === true && statusOf(f3) === 200 && bodyOf(f3).free === true, '免费档 settle/refund 幂等空操作')
}

console.log('\n== 7. 超时未完成自动退款（GET /api/points 入口清扫） ==')
{
  const db = seed(); const ctx = { cloud: { db } }
  const attempt = 'ex_0000000006'
  await callPoints(ctx, { body: { videoId: VID_A, attemptId: attempt } })
  ok([...db._tables.get('points_accounts').values()].find((r) => r.visitor_id === V_A).balance === 14, '预扣后余额 14')
  const hold = [...db._tables.get('points_holds').values()][0]
  hold.created_at = Date.now() - 2 * 3600 * 1000
  const res = await callPoints(ctx, { method: 'GET', path: '/api/points' })
  ok(statusOf(res) === 200 && bodyOf(res).balance === 20, 'GET /api/points 自动退回超时预扣（14 → 20）')
  ok([...db._tables.get('points_holds').values()][0].status === 'refunded', '超时预扣单状态 refunded')
  // 第二次 GET 不重复退：余额不变、refund 流水仍只有一条
  const res2 = await callPoints(ctx, { method: 'GET', path: '/api/points' })
  ok(bodyOf(res2).balance === 20, '二次 GET 余额不变（清扫幂等，不重复退款）')
  ok(countRows(db, 'points_ledger', (r) => r.reason === 'refund') === 1, '超时清扫只产生一条 refund 流水')
}

console.log('\n== 7b. settle/refund 入口同样惰性清扫过期预扣 ==')
{
  const db = seed(); const ctx = { cloud: { db } }
  const attempt = 'ex_0000000008'
  await callPoints(ctx, { body: { videoId: VID_A, attemptId: attempt } })
  const hold = [...db._tables.get('points_holds').values()][0]
  hold.created_at = Date.now() - 2 * 3600 * 1000
  // 经 export-refund 入口触发清扫：超时单被归位，本入口幂等返回已退款
  const r = await callPoints(ctx, { path: '/api/points/export-refund', body: { videoId: VID_A, attemptId: attempt } })
  ok(statusOf(r) === 200 && bodyOf(r).balance === 20, 'refund 入口清扫超时预扣后余额归位')
  ok([...db._tables.get('points_holds').values()][0].status === 'refunded', '超时预扣单状态 refunded')
  // 经 export-settle 入口再触达：已被清扫退款，不可再结算 409
  const s = await callPoints(ctx, { path: '/api/points/export-settle', body: { videoId: VID_A, attemptId: attempt } })
  ok(statusOf(s) === 409 && bodyOf(s).error === 'EXPORT_HOLD_REFUNDED', 'settle 入口清扫后超时单不可再结算 409')
}

if (fails) { console.error(`\n✗ verify:export-pay 失败 ${fails} 项`); process.exit(1) }
console.log('\n✓ verify:export-pay 通过：定价 / 预扣 / 结算 / 退款 / 幂等 / 隔离 / 超时自动退回')
