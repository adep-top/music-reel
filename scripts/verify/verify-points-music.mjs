// PAY-02 首个积分消费场景（站点统一 AI 音乐生成）回归（不联网）：
// 1) 定价集中可配置：默认 10、env 覆盖、0=免费、非法/负数回落默认；
// 2) 仅站点统一（source=env）扣费：BYOK（source=user）不扣；站点未配置不扣；
// 3) 预扣→成功结算→失败退款：余额不足 402 且无歌曲/任务/负余额/消费流水；
//    成功结算后余额不变；失败自动退款且重复轮询幂等不重复加余额；
// 4) 重复提交/重试不重复扣费：同访客同 requestId 返回既有歌曲；跨访客撞 id 409。
// 运行：bun run verify:points-music
import songs from '../../functions/songs.ts'
import { applyLedgerChange, getBalance } from '../../functions/_shared/points.ts'
import {
  DEFAULT_AI_MUSIC_COST,
  resolveAiMusicCost,
  resolveMusicPricing,
} from '../../functions/_shared/aiConfig.ts'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

// MPEG1 Layer III 128kbps 44.1kHz 合成 MP3（1200 帧 ≈ 31.3s，越过 30s 下限），用作音频桩。
function buildSyntheticMp3() {
  const n = 1200
  const frameLen = 417
  const out = new Uint8Array(n * frameLen)
  for (let f = 0; f < n; f++) {
    const o = f * frameLen
    out[o] = 0xff; out[o + 1] = 0xfb; out[o + 2] = 0x90; out[o + 3] = 0x00
  }
  return out
}
const audioHeaders = { get: () => 'audio/mpeg' }

// ---------- 内存 DB mock（按表隔离，支持事务 / 条件扣减 / upsert / 查询筛选） ----------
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
      async update(patch) {
        const list = matched()
        for (const r of list) rowsOf(name).set(r.id, { ...rowsOf(name).get(r.id), ...patch })
        return list.length
      },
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
        async insert(row) { rowsOf(name).set(row.id, { ...row }) },
        async update(patch) { return mkQuery(name).update(patch) },
        async delete() { return mkQuery(name).delete() },
      }
    },
    async transaction(fn) { return fn(db) },
    async writeQuery(sql, params) {
      // 条件扣减：余额不足 changes=0（对应真实 SQL `balance >= ?` 守卫，绝不产生负余额）
      if (/^UPDATE points_accounts SET balance = balance -/.test(sql)) {
        const [amount, ts, visitor, minBalance] = params
        const rows = rowsOf('points_accounts')
        const row = rows.get(visitor)
        if (!row || Number(row.balance) < minBalance) return { changes: 0 }
        row.balance = Number(row.balance) - amount
        row.updated_at = ts
        return { changes: 1 }
      }
      // 入账 upsert：账户缺失则建账
      if (/^DELETE FROM points_lot_usages WHERE id = \?/.test(sql)) {
        const [id] = params
        const rows = rowsOf('points_lot_usages')
        if (!rows.has(id)) return { changes: 0 }
        rows.delete(id)
        return { changes: 1 }
      }
      if (/^INSERT INTO points_accounts/.test(sql)) {
        const [visitor, amount, ts] = params
        const rows = rowsOf('points_accounts')
        const row = rows.get(visitor)
        if (row) { row.balance = Number(row.balance) + amount; row.updated_at = ts }
        else rows.set(visitor, { visitor_id: visitor, balance: amount, updated_at: ts })
        return { changes: 1 }
      }
      throw new Error('UNSUPPORTED WRITE QUERY: ' + sql)
    },
  }
  return db
}

const V_A = 'v_points_music_A0001'
const V_B = 'v_points_music_B0002'

const ENV_SITE = {
  MUSIC_PROVIDER: 'suno-compatible',
  MUSIC_API_BASE: 'https://env-host.invalid/suno',
  MUSIC_API_KEY: 'server-secret',
}
const USER_CFG = {
  provider: 'suno-compatible',
  base: 'http://127.0.0.1:43140/suno',
  key: 'user-key',
  model: 'user-model',
  styleDefault: '轻钢琴',
}

function makeCtx({ method = 'POST', path = '/api/songs/generate', body = { prompt: '测试主题' }, env = {}, visitor = V_A, files = [], db: sharedDb } = {}) {
  const db = sharedDb ?? makeDb()
  const uploads = []
  const ctx = {
    method,
    path,
    query: {},
    headers: visitor ? { 'x-visitor-id': visitor } : {},
    body,
    files,
    env,
    user: null,
    cloud: {
      db,
      storage: {
        async upload(path, data) { uploads.push({ path, size: data?.byteLength || data?.length || 0 }) },
        async getUrl(path) { return { url: `https://cdn.example.com/${path}`, expiresAt: null } },
      },
      async fetch() { throw new Error('FN_FETCH_FORBIDDEN') },
    },
  }
  return { ctx, db, uploads }
}

const realFetch = globalThis.fetch
function stubFetch(impl) {
  const calls = []
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return impl(String(url), init) }
  return calls
}

function successFeed(extId) {
  return async (url) => {
    if (url.endsWith('/generate')) {
      return { ok: true, status: 200, json: async () => ({ id: extId }), headers: audioHeaders, arrayBuffer: async () => new ArrayBuffer(0) }
    }
    if (url.includes(`/feed/${extId}`)) {
      return {
        ok: true, status: 200,
        json: async () => ({ status: 'completed', audio_url: `http://env-host.invalid/files/${extId}.mp3`, duration: 30, title: '夏夜' }),
        headers: audioHeaders,
        arrayBuffer: async () => new ArrayBuffer(0),
      }
    }
    if (url.includes('/files/')) {
      return { ok: true, status: 200, json: async () => ({}), headers: audioHeaders, arrayBuffer: async () => buildSyntheticMp3().buffer }
    }
    return { ok: false, status: 404, json: async () => ({}), headers: audioHeaders, arrayBuffer: async () => new ArrayBuffer(0) }
  }
}

function failedFeed(extId) {
  return async (url) => {
    if (url.endsWith('/generate')) {
      return { ok: true, status: 200, json: async () => ({ id: extId }), arrayBuffer: async () => new ArrayBuffer(0) }
    }
    return { ok: true, status: 200, json: async () => ({ status: 'failed' }), arrayBuffer: async () => new ArrayBuffer(0) }
  }
}

async function ledgerRows(db, visitor, reason) {
  let q = db.table('points_ledger').where('visitor_id', visitor)
  if (reason) q = q.where('reason', reason)
  return q.get()
}

async function holdRow(db, visitor, bizId) {
  const rows = await db.table('points_holds').where('visitor_id', visitor).where('biz_id', bizId).get()
  return rows[0] ?? null
}

// ---------- 1. 定价集中可配置 ----------
console.log('\n== 1. 定价：默认 / env 覆盖 / 0=免费 / 非法回落 ==')
{
  ok(resolveAiMusicCost(undefined) === DEFAULT_AI_MUSIC_COST && DEFAULT_AI_MUSIC_COST === 10, '缺省 env → 默认 10 积分/首')
  ok(resolveAiMusicCost({}) === 10, '空 env → 默认 10')
  ok(resolveAiMusicCost({ AI_MUSIC_POINTS_COST: '20' }) === 20, 'env AI_MUSIC_POINTS_COST=20 → 20')
  ok(resolveAiMusicCost({ AI_MUSIC_POINTS_COST: '0' }) === 0, 'env=0 → 免费（不扣费）')
  ok(resolveAiMusicCost({ AI_MUSIC_POINTS_COST: '-5' }) === 10, '负数 → 回落默认 10')
  ok(resolveAiMusicCost({ AI_MUSIC_POINTS_COST: 'abc' }) === 10, '非数字 → 回落默认 10')
  ok(resolveAiMusicCost({ AI_MUSIC_POINTS_COST: '3.9' }) === 3, '小数 → 向下取整')
  const priced = resolveMusicPricing(ENV_SITE)
  ok(priced.aiMusicCost === 10 && priced.siteConfigured === true, 'resolveMusicPricing：单价 + 站点已配置')
  const empty = resolveMusicPricing({})
  ok(empty.siteConfigured === false && empty.aiMusicCost === 10, 'resolveMusicPricing：站点未配置 siteConfigured=false')
}

// ---------- 2. 余额不足：402，无副作用 ----------
console.log('\n== 2. 站点统一生成：余额不足 402，不落歌曲/任务/流水 ==')
{
  const { ctx, db } = makeCtx({ env: ENV_SITE, visitor: V_A })
  await applyLedgerChange(ctx, { visitor: V_A, reason: 'grant', delta: 5, memo: '测试充值' })
  const r = await songs(ctx)
  const body = r.__adepHttp?.body ?? r
  ok(r.__adepHttp?.status === 402, '余额不足 → HTTP 402')
  ok(body.code === 'INSUFFICIENT_POINTS', '错误码 INSUFFICIENT_POINTS')
  ok(Number(body.needed) === 10 && Number(body.balance) === 5, `返回所需/当前余额（needed=${body.needed}, balance=${body.balance}）`)
  const songRows = await db.table('songs').get()
  ok(songRows.length === 0, '未创建歌曲记录')
  const consumes = await ledgerRows(db, V_A, 'consume')
  ok(consumes.length === 0, '未写消费流水，不产生负余额')
  const bal = await getBalance(ctx, V_A)
  ok(bal === 5, '余额保持 5 不变')
}

// ---------- 3. 站点统一生成：成功结算，余额不变 ----------
console.log('\n== 3. 站点统一生成：成功 → 预扣结算，余额不变 ==')
{
  const { ctx, db } = makeCtx({ env: ENV_SITE, visitor: V_A })
  await applyLedgerChange(ctx, { visitor: V_A, reason: 'grant', delta: 20, memo: '测试充值' })
  stubFetch(successFeed('ext_ok'))
  const r = await songs(ctx)
  ok(r.ok === true && r.song.status === 'succeeded', '生成任务成功并回存音频')
  ok(Number(r.points?.cost) === 10 && r.points?.charged === true, `响应带扣费信息（cost=${r.points?.cost}, charged=${r.points?.charged}）`)
  const consumes = await ledgerRows(db, V_A, 'consume')
  ok(consumes.length === 1 && consumes[0].delta === -10, '仅 1 条 consume 流水（-10）')
  const hold = await holdRow(db, V_A, r.song.id)
  ok(hold && hold.status === 'settled', '预扣单已结算 settled')
  ok(Number(r.points?.balance) === 10, '结算后余额 10（预扣已在 hold 阶段扣减，结算不动余额）')
  const bal = await getBalance(ctx, V_A)
  ok(bal === 10, '账实对账：余额 10')
  globalThis.fetch = realFetch
}

// ---------- 4. 站点统一生成：失败自动退款，重复轮询幂等 ----------
console.log('\n== 4. 站点统一生成：失败 → 自动退款，重复轮询不重复加余额 ==')
{
  const { ctx, db } = makeCtx({ env: ENV_SITE, visitor: V_A })
  await applyLedgerChange(ctx, { visitor: V_A, reason: 'grant', delta: 20, memo: '测试充值' })
  stubFetch(failedFeed('ext_fail'))
  const r = await songs(ctx)
  ok(r.ok === true && r.song.status === 'failed', '服务商返回 failed，条目落 failed')
  let refunds = await ledgerRows(db, V_A, 'refund')
  ok(refunds.length === 1 && refunds[0].delta === 10, '失败自动退款 1 条（+10）')
  let hold = await holdRow(db, V_A, r.song.id)
  ok(hold && hold.status === 'refunded', '预扣单已退款 refunded')
  let bal = await getBalance(ctx, V_A)
  ok(bal === 20, '退款后余额回到 20')

  // 重复轮询续查：退款幂等，不再加余额、不写第二条 refund 流水。
  const pollCtx = { ...ctx, path: '/api/songs/status', body: { id: r.song.id, aiConfig: undefined } }
  await songs(pollCtx)
  refunds = await ledgerRows(db, V_A, 'refund')
  ok(refunds.length === 1, '重复轮询退款幂等：仍只有 1 条 refund 流水')
  hold = await holdRow(db, V_A, r.song.id)
  ok(hold && hold.status === 'refunded', '重复轮询后预扣单保持 refunded')
  bal = await getBalance(ctx, V_A)
  ok(bal === 20, '重复轮询后余额仍为 20（未重复加余额）')

  // 断点自愈：模拟「落 failed 后、退款事务完成前函数被中断」的存量数据
  // （预扣单仍 held、余额已扣、无 refund 流水），下一次详情查询应自动补退。
  await db.table('points_holds').where('id', hold.id).update({ status: 'held', refunded_at: null })
  await db.table('points_ledger').where('id', refunds[0].id).delete()
  db._tables.get('points_accounts').get(V_A).balance = 10
  const healed = await songs(pollCtx)
  ok(healed.ok === true && healed.song.status === 'failed', '失败任务再次查询仍返回 failed')
  refunds = await ledgerRows(db, V_A, 'refund')
  ok(refunds.length === 1 && refunds[0].delta === 10, '断点自愈：补写 refund +10 流水')
  hold = await holdRow(db, V_A, r.song.id)
  ok(hold && hold.status === 'refunded', '断点自愈：预扣单置为 refunded')
  bal = await getBalance(ctx, V_A)
  ok(bal === 20, '断点自愈：余额退回 20')
  await songs(pollCtx)
  refunds = await ledgerRows(db, V_A, 'refund')
  ok(refunds.length === 1, '断点自愈后重复查询不重复退款')
  globalThis.fetch = realFetch
}

// ---------- 5. BYOK：用户自带 Key 不扣积分 ----------
console.log('\n== 5. 自带 Key（BYOK）：不扣积分，余额不变 ==')
{
  const { ctx, db } = makeCtx({ env: ENV_SITE, visitor: V_A, body: { prompt: '用户自带主题', aiConfig: USER_CFG } })
  // 余额保持 0：BYOK 路径不应触发预扣，也不应因余额不足拒绝。
  const calls = stubFetch(successFeed('ext_byok'))
  const r = await songs(ctx)
  ok(r.ok === true && r.song.status === 'succeeded', 'BYOK 生成成功')
  const consumes = await ledgerRows(db, V_A, 'consume')
  ok(consumes.length === 0, 'BYOK 不写消费流水')
  const bal = await getBalance(ctx, V_A)
  ok(bal === 0, 'BYOK 余额保持 0 不变')
  const genCall = calls.find((c) => c.url.endsWith('/generate'))
  ok(genCall && genCall.url === 'http://127.0.0.1:43140/suno/generate', '请求发往用户配置的主机（不串站点 env 地址）')
  ok(genCall?.init?.headers?.authorization === 'Bearer user-key', '鉴权头使用用户 Key')
  globalThis.fetch = realFetch
}

// ---------- 6. 同 requestId 重复提交：返回既有歌曲，不重复扣费 ----------
console.log('\n== 6. 幂等键：同访客同 requestId 重复提交不重复扣费 ==')
{
  const { ctx, db } = makeCtx({ env: ENV_SITE, visitor: V_A, body: { prompt: '重复提交主题', requestId: 'r_demo_0001' } })
  await applyLedgerChange(ctx, { visitor: V_A, reason: 'grant', delta: 20, memo: '测试充值' })
  stubFetch(successFeed('ext_idem'))
  const first = await songs(ctx)
  ok(first.ok === true && first.song.status === 'succeeded', '首次提交成功')
  const second = await songs(ctx)
  ok(second.ok === true && second.already === true, '重复提交返回 already:true')
  ok(second.song.id === first.song.id, '返回既有歌曲（同一 id）')
  const consumes = await ledgerRows(db, V_A, 'consume')
  ok(consumes.length === 1, '重复提交只扣一次积分（1 条 consume 流水）')
  const bal = await getBalance(ctx, V_A)
  ok(bal === 10, '余额保持 10（预扣扣减 10）')
  globalThis.fetch = realFetch
}

// ---------- 7. 站点未配置：不扣费 ----------
console.log('\n== 7. 站点未配置：PROVIDER_NONE，不扣积分 ==')
{
  const { ctx, db } = makeCtx({ env: {}, visitor: V_A })
  const r = await songs(ctx)
  ok(r.ok === false && r.code === 'PROVIDER_NONE', '站点未配置 → PROVIDER_NONE 友好提示')
  const consumes = await ledgerRows(db, V_A, 'consume')
  ok(consumes.length === 0, '未配置时不写消费流水')
}

// ---------- 8. 跨访客撞 requestId：409 ----------
console.log('\n== 8. 幂等键冲突：跨访客同 id → 409 ==')
{
  const first = makeCtx({ env: ENV_SITE, visitor: V_A, body: { prompt: '冲突主题', requestId: 'r_conflict_001' } })
  await applyLedgerChange(first.ctx, { visitor: V_A, reason: 'grant', delta: 20, memo: '测试充值' })
  stubFetch(successFeed('ext_conf'))
  const r1 = await songs(first.ctx)
  ok(r1.ok === true, '访客 A 用 requestId 建歌成功')
  globalThis.fetch = realFetch

  const second = makeCtx({ db: first.db, env: ENV_SITE, visitor: V_B, body: { prompt: '冲突主题', requestId: 'r_conflict_001' } })
  const r2 = await songs(second.ctx)
  const body2 = r2.__adepHttp?.body ?? r2
  ok(r2.__adepHttp?.status === 409, '跨访客撞 id → HTTP 409')
  ok(body2.code === 'SONG_ID_CONFLICT', '错误码 SONG_ID_CONFLICT')
  const consumesB = await ledgerRows(second.db, V_B, 'consume')
  ok(consumesB.length === 0, '冲突访客未被扣费')
}

if (fails) {
  console.error(`\n✗ verify:points-music 失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ verify:points-music 通过：定价 / 扣费链路 / 结算退款幂等 / BYOK 不扣 / 幂等键')
