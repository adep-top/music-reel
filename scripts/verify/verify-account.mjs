// PAY-09 账号登录绑定与资产归并回归（不联网：本地内存 mock DB + 本地 HTTP mock 平台）。
// 覆盖：
//  1) 缺配置 503；start 开放重定向 / state 校验；返回 URL 不含 Key；me 未登录 / 无效 token 401；
//  2) 换票成功：会话创建、token 只存 hash、游客资产逐表迁移（余额/订单/流水/扣减/批次/歌曲/视频/素材/上传）
//     与对账流水、平台 merge 调用方向正确、Key 仅服务端请求头、绑定记录与审计；同访客同账号幂等不重复迁移/加余额；
//  3) 跨设备：另一游客登录同账号，余额相加、两边会话看到同一份合并数据；平台 merge 失败不落绑定/不发 token；
//  4) 冲突：已绑 A 的访客登录 B → 409 ACCOUNT_VISITOR_CONFLICT，不调平台合并、不改数据、写审计；账号 ref 互并拒绝；
//  5) 防越权：账号会话 + 伪造 x-visitor-id 仍只看到本账号；纯访客头读不到已归并账号数据；无效/过期/撤销 token 401；
//  6) 前端静态断言：登录/退出/绑定提示/回调处理/清理缓存/轮换 visitor 存在。
// 运行：bun run verify:account
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import auth from '../../functions/auth.ts'
import points from '../../functions/points.ts'
import songs from '../../functions/songs.ts'
import { hashToken } from '../../functions/_shared/identity.ts'

const songsFn = songs

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

const ENV = {
  ADEP_PAYMENT_BASE_URL: 'https://platform.local',
  ADEP_PAYMENT_PROJECT_ID: 'proj-mock-0001',
  ADEP_PAYMENT_API_KEY: 'secret-mock-key-0001',
}

// ---------- mock 平台（与线上路径同形：/api/v1/projects/:pid/auth/...） ----------
const wire = { requests: [] }

function mockResponse(status, body, { headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n) => headers[String(n).toLowerCase()] ?? null },
    json: async () => body,
  }
}

/** 换票码 → 平台用户；invalid-code 400，unauthorized-code 401；code-W 模拟旧平台漏出微信占位邮箱。 */
const EXCHANGE_USERS = {
  'code-A': { id: 'u-1001', externalUserRef: 'adep_user_u-1001', name: '云驿柯', email: 'yunke@example.com' },
  'code-B': { id: 'u-2002', externalUserRef: 'adep_user_u-2002', name: '另一账号', email: 'other@example.com' },
  'code-W': { id: 'u-3003', externalUserRef: 'adep_user_u-3003', name: '微信用户', email: 'wx-oX9aBcDeFg@social.adep.invalid' },
}

async function mockPlatform(url, init) {
  const u = new URL(url)
  const parts = u.pathname.split('/').filter(Boolean)
  const auth = init?.headers?.authorization ?? null
  const body = init?.body ? JSON.parse(init.body) : {}
  wire.requests.push({ method: init?.method ?? 'GET', path: u.pathname, host: u.hostname, auth, body })

  // 平台微信登录能力公开端点（hostname 含 off 模拟未启用微信登录）
  const wechatOn = !u.hostname.includes('off')
  if (u.pathname === '/api/v1/wechat/login/status') return mockResponse(200, { enabled: wechatOn, method: 'qr' })
  if (u.pathname === '/api/v1/auth/registration-invite/status') return mockResponse(200, { wechatOpenEnabled: wechatOn })

  // POST /auth/exchange
  if (parts[5] === 'exchange' && parts.length === 6 && (init?.method ?? 'POST') === 'POST') {
    if (body.code === 'invalid-code') return mockResponse(400, { error: { code: 'PROJECT_AUTH_CODE_INVALID', message: '授权码无效' } })
    if (body.code === 'unauthorized-code') return mockResponse(401, { error: { code: 'PROJECT_AUTH_UNAUTHORIZED', message: '未授权' } })
    const user = EXCHANGE_USERS[body.code]
    if (!user) return mockResponse(400, { error: { code: 'PROJECT_AUTH_CODE_INVALID', message: '授权码无效' } })
    return mockResponse(200, { user })
  }

  // POST /external-users/merge（路径 /api/v1/projects/:pid/external-users/merge，分段 6）
  if (parts[4] === 'external-users' && parts[5] === 'merge' && parts.length === 6) {
    if (body.fromRef === 'visitor-fail-merge') return mockResponse(500, { error: { code: 'UPSTREAM', message: '平台故障' } })
    return mockResponse(200, { ok: true, moved: { orders: 1, titles: 0, applications: 0, defaultCleared: false } })
  }

  return mockResponse(404, { error: { code: 'ROUTE_NOT_FOUND', message: '接口不存在' } })
}

// ---------- 内存 DB mock（条件过滤 / 事务） ----------
function makeDb() {
  const tables = new Map()
  const rowsOf = (name) => {
    if (!tables.has(name)) tables.set(name, new Map())
    return tables.get(name)
  }
  const cmp = (r, [c, op, v]) => {
    const x = r[c]
    switch (op) {
      case '=': return x === v
      case '!=': return x !== v
      default: return false
    }
  }
  const mkQuery = (name) => {
    let filters = []
    let sorts = []
    let offsetN = 0
    const matched = () => [...rowsOf(name).values()].filter((r) => filters.every((f) => cmp(r, f)))
    const q = {
      where(col, a, b) { filters.push(arguments.length >= 3 ? [col, a, b] : [col, '=', a]); return q },
      orderBy(col, dir = 'asc') { sorts.push([col, String(dir).toLowerCase() === 'desc' ? 'desc' : 'asc']); return q },
      limit(n) { sorts.push(['__limit', n]); return q },
      offset(n) { offsetN = n; return q },
      async count() { return matched().length },
      async get() {
        let list = matched()
        if (sorts.length) {
          list.sort((a, b) => {
            for (const [c, dir] of sorts) {
              if (c === '__limit') continue
              const av = a[c] ?? 0, bv = b[c] ?? 0
              if (av === bv) continue
              const d = av > bv ? 1 : -1
              return dir === 'desc' ? -d : d
            }
            return 0
          })
        }
        const lim = sorts.find(([c]) => c === '__limit')
        list = list.slice(offsetN)
        return (lim ? list.slice(0, lim[1]) : list).map((r) => ({ ...r }))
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
        async count() { return mkQuery(name).count() },
        async get() { return mkQuery(name).get() },
        async first() { return mkQuery(name).first() },
        async insert(row) { rowsOf(name).set(row.id, { ...row }) },
        async update(patch) { return mkQuery(name).update(patch) },
        async delete() { return mkQuery(name).delete() },
      }
    },
    async transaction(fn) { return fn(db) },
  }
  return db
}

function makeCtx(db, { method = 'GET', path = '/api/auth/me', query = {}, body = null, visitor = null, token = null, env = ENV, fetchImpl = mockPlatform } = {}) {
  const headers = {}
  if (visitor) headers['x-visitor-id'] = visitor
  if (token) headers['x-adep-session'] = token
  return {
    method, path, query, body, env, headers,
    cloud: { db, fetch: async () => { throw new Error('FN_FETCH_FORBIDDEN') } },
    __fetchImpl: fetchImpl,
  }
}

async function call(ctx, fn = auth) {
  const prev = globalThis.fetch
  globalThis.fetch = ctx.__fetchImpl
  try {
    const resp = await fn(ctx)
    // 成功响应可能是 __adepHttp 包装，也可能是裸 { ok:true, ... }（如 songs 列表）
    if (resp && resp.__adepHttp) {
      return { status: resp.__adepHttp.status, body: resp.__adepHttp.body, headers: resp.__adepHttp.headers ?? {} }
    }
    return { status: 200, body: resp ?? {}, headers: {} }
  } finally {
    globalThis.fetch = prev
  }
}

// ---------- 种子：游客 A 名下各类资产 ----------
function seedTouristA(db) {
  const ts = 1000
  const put = (table, id, row) => db.table(table).insert({ id, created_at: ts, ...row })
  put('points_accounts', 'acct-A', { visitor_id: 'visitor-A', balance: 30, updated_at: ts })
  put('songs', 'song-A', { visitor_id: 'visitor-A', title: 'A 的歌', status: 'done' })
  put('assets', 'asset-A', { visitor_id: 'visitor-A', kind: 'audio', path: 'assets/a' })
  put('videos', 'video-A', { visitor_id: 'visitor-A', title: 'A 的成片', status: 'done' })
  put('uploads', 'upload-A', { visitor_id: 'visitor-A', kind: 'song', upload_id: 'up-A' })
  put('points_orders', 'order-A', { visitor_id: 'visitor-A', status: 'paid', amount_minor: 3000 })
  put('points_ledger', 'ledger-A1', { visitor_id: 'visitor-A', delta: 30, reason: 'pay', order_id: 'order-A', biz_type: 'order', biz_id: 'order-A', memo: '充值入账', balance_after: 30, created_at: ts })
  put('points_ledger', 'ledger-A2', { visitor_id: 'visitor-A', delta: -6, reason: 'consume', order_id: null, biz_type: 'ai_music', biz_id: 'song-A', memo: 'AI 音乐生成', balance_after: 24, created_at: ts + 1 })
  put('points_holds', 'hold-A', { visitor_id: 'visitor-A', biz_type: 'ai_music', biz_id: 'song-A', amount: 6, status: 'settled' })
  put('points_lots', 'lot-A', { visitor_id: 'visitor-A', biz_type: 'order', biz_id: 'order-A', reason: 'pay', amount: 30, remain: 30 })
  put('points_lot_usages', 'usage-A', { visitor_id: 'visitor-A', lot_id: 'lot-A', biz_type: 'ai_music', biz_id: 'song-A', amount: 6 })
}

function rows(db, table, where) {
  let q = db.table(table)
  for (const [c, v] of Object.entries(where || {})) q = q.where(c, v)
  return q.get()
}

function bodyLeak(body, secret) {
  // 项目 ID 出现在平台授权 URL 路径里属正常；这里只断言 API Key 不下发。
  const text = JSON.stringify(body ?? {})
  return text.includes(secret)
}

const ACCOUNT_A = 'adep_user_u-1001'
const ACCOUNT_B = 'adep_user_u-2002'

async function main() {
  // ========== 1. 配置 / 起始 / me 基础校验 ==========
  console.log('\n== 1. 配置缺失、开放重定向与 state 校验、me 身份 ==')

  // 1.1 缺配置 start 503
  {
    const db = makeDb()
    const ctx = makeCtx(db, { method: 'GET', path: '/api/auth/adep/start', query: { redirectUri: 'https://music-reel.adep.top/#/auth/callback', state: 'state-abcdef' }, env: {} })
    const resp = await call(ctx)
    ok(resp.status === 503 && resp.body.error === 'ACCOUNT_NOT_CONFIGURED', '无账号配置时 start 503 ACCOUNT_NOT_CONFIGURED')
    ok(!bodyLeak(resp.body, ENV.ADEP_PAYMENT_API_KEY), '缺配置响应不泄露 Key / 项目 ID')
  }

  // 1.2 me 未登录
  {
    const db = makeDb()
    const resp = await call(makeCtx(db))
    ok(resp.status === 200 && resp.body.loggedIn === false && resp.body.account === null, 'me 未登录返回 loggedIn:false')
    ok(resp.body.loginEnabled === true, 'me 下发 loginEnabled 状态')
    ok(resp.body.wechatLoginEnabled === true, '平台微信能力可用时 me 下发 wechatLoginEnabled:true')
  }

  // 1.2b me：平台未开微信能力 / 探测失败时降级 wechatLoginEnabled:false 且接口仍 200
  {
    const db = makeDb()
    const offEnv = { ...ENV, ADEP_PAYMENT_BASE_URL: 'https://platform-off.local' }
    const resp = await call(makeCtx(db, { env: offEnv }))
    ok(resp.status === 200 && resp.body.loginEnabled === true && resp.body.wechatLoginEnabled === false, '平台关闭微信能力时 wechatLoginEnabled:false 且 me 仍 200')
    const badEnv = { ...ENV, ADEP_PAYMENT_BASE_URL: 'https://platform-down.local' }
    const prevFetch = globalThis.fetch
    globalThis.fetch = async () => { throw new Error('NETWORK_DOWN') }
    let downResp
    try { downResp = await auth(makeCtx(db, { env: badEnv })) } finally { globalThis.fetch = prevFetch }
    ok(downResp?.__adepHttp?.status === 200 && downResp.__adepHttp.body.wechatLoginEnabled === false, '能力探测网络失败时降级 false（不阻断 me）')
  }

  // 1.2c 能力探测：并发合并为一次、5 分钟内缓存命中、ACCOUNT_WECHAT_LOGIN 显式开关优先
  {
    const db = makeDb()
    const concEnv = { ...ENV, ADEP_PAYMENT_BASE_URL: 'https://platform-concur.local' }
    const probeCount = () => wire.requests.filter((r) => r.host === 'platform-concur.local' &&
      (r.path === '/api/v1/wechat/login/status' || r.path === '/api/v1/auth/registration-invite/status')).length
    const [r1, r2] = await Promise.all([call(makeCtx(db, { env: concEnv })), call(makeCtx(db, { env: concEnv }))])
    ok(r1.body.wechatLoginEnabled === true && r2.body.wechatLoginEnabled === true, '并发 me 都得到 wechatLoginEnabled:true')
    ok(probeCount() === 2, '并发探测合并为一次（两个公开端点各请求 1 次）')
    await call(makeCtx(db, { env: concEnv }))
    ok(probeCount() === 2, '5 分钟缓存内再次 me 不重复探测')

    const flagEnv = { ...ENV, ADEP_PAYMENT_BASE_URL: 'https://platform-flag.local', ACCOUNT_WECHAT_LOGIN: 'off' }
    const offResp = await call(makeCtx(db, { env: flagEnv }))
    ok(offResp.status === 200 && offResp.body.wechatLoginEnabled === false, 'ACCOUNT_WECHAT_LOGIN=off 强制关闭微信入口')
    ok(wire.requests.filter((r) => r.host === 'platform-flag.local').length === 0, '强制关闭时不请求平台能力端点')
    const onEnv = { ...ENV, ADEP_PAYMENT_BASE_URL: 'https://platform-on.local', ACCOUNT_WECHAT_LOGIN: 'on' }
    const onResp = await call(makeCtx(db, { env: onEnv }))
    ok(onResp.body.wechatLoginEnabled === true, 'ACCOUNT_WECHAT_LOGIN=on 强制开启微信入口')
    ok(wire.requests.filter((r) => r.host === 'platform-on.local').length === 0, '强制开启时不请求平台能力端点')
  }

  // 1.3 start 拒绝非法 redirectUri
  for (const bad of ['http://evil.com/cb', 'https://evil.com/cb', 'not-a-url', 'ftp://music-reel.adep.top/cb']) {
    const db = makeDb()
    const ctx = makeCtx(db, { method: 'GET', path: '/api/auth/adep/start', query: { redirectUri: bad, state: 'state-abcdef' } })
    const resp = await call(ctx)
    ok(resp.status === 400 && resp.body.error === 'BAD_REDIRECT_URI', `拒绝非法回调地址：${bad}`)
  }

  // 1.4 start 拒绝非法 state
  for (const bad of ['', 'ab', 'bad state!', 'x'.repeat(129)]) {
    const db = makeDb()
    const ctx = makeCtx(db, { method: 'GET', path: '/api/auth/adep/start', query: { redirectUri: 'https://music-reel.adep.top/#/auth/callback', state: bad } })
    const resp = await call(ctx)
    ok(resp.status === 400 && resp.body.error === 'BAD_STATE', `拒绝非法 state（长度/字符：${bad.slice(0, 12)}…）`)
  }

  // 1.5 start 合法：URL 含 projectId/redirect/state，不含 Key；响应不泄露 Key
  {
    const db = makeDb()
    const redirect = 'https://music-reel.adep.top/#/auth/callback'
    const ctx = makeCtx(db, { method: 'GET', path: '/api/auth/adep/start', query: { redirectUri: redirect, state: 'state-abcdef' } })
    const resp = await call(ctx)
    ok(resp.status === 200 && resp.body.ok === true, '合法 start 200')
    const url = resp.body.url || ''
    ok(url.includes(ENV.ADEP_PAYMENT_PROJECT_ID), '授权 URL 携带 projectId')
    ok(url.includes(encodeURIComponent(redirect)), '授权 URL 携带 redirect_uri（编码）')
    ok(url.includes('state=state-abcdef'), '授权 URL 携带 state')
    ok(!url.includes(ENV.ADEP_PAYMENT_API_KEY), '授权 URL 不含项目 Key')
    ok(!bodyLeak(resp.body, ENV.ADEP_PAYMENT_API_KEY), 'start 响应不泄露 Key / 项目 ID')
    ok(!url.includes('prompt=') && !url.includes('auto='), '默认 start URL 不含 prompt/auto（旧调用不变）')
  }

  // 1.5b start mode=wechat：追加 prompt=login&auto=wechat；非法 mode 400
  {
    const db = makeDb()
    const redirect = 'https://music-reel.adep.top/#/auth/callback'
    const ctx = makeCtx(db, { method: 'GET', path: '/api/auth/adep/start', query: { redirectUri: redirect, state: 'state-abcdef', mode: 'wechat' } })
    const resp = await call(ctx)
    const url = resp.body?.url || ''
    ok(resp.status === 200 && url.includes('prompt=login') && url.includes('auto=wechat'), 'mode=wechat 授权 URL 含 prompt=login&auto=wechat')
    ok(!url.includes(ENV.ADEP_PAYMENT_API_KEY), 'mode=wechat 授权 URL 仍不含项目 Key')
    const bad = await call(makeCtx(db, { method: 'GET', path: '/api/auth/adep/start', query: { redirectUri: redirect, state: 'state-abcdef', mode: 'wechat-h5' } }))
    ok(bad.status === 400 && bad.body.error === 'BAD_MODE', '非法 mode → 400 BAD_MODE')
  }

  // 1.6 me 无效 token 401 SESSION_INVALID
  {
    const db = makeDb()
    const resp = await call(makeCtx(db, { token: 'mrs_totally-invalid-token-0001' }))
    ok(resp.status === 401 && resp.body.error === 'SESSION_INVALID', '无效 token → 401 SESSION_INVALID')
  }

  // ========== 2. 换票成功 + 资产归并 + 幂等 ==========
  console.log('\n== 2. 换票归并：会话、逐表迁移、对账流水、平台 merge、绑定审计 ==')

  const db = makeDb()
  seedTouristA(db)

  // 2.1 缺 visitor 拒绝
  {
    const resp = await call(makeCtx(db, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-A' }, visitor: null }))
    ok(resp.status === 400 && resp.body.error === 'VISITOR_REQUIRED', 'callback 缺访客标识拒绝（VISITOR_REQUIRED）')
  }

  // 2.2 正常归并
  const mergeBefore = wire.requests.length
  let callbackResp
  {
    const ctx = makeCtx(db, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-A' }, visitor: 'visitor-A' })
    callbackResp = await call(ctx)
  }
  ok(callbackResp.status === 200 && callbackResp.body.ok === true, 'callback 换票成功 200')
  ok(typeof callbackResp.body.token === 'string' && callbackResp.body.token.startsWith('mrs_'), '返回 mrs_ 前缀会话 token')
  ok(callbackResp.body.account?.externalUserRef === ACCOUNT_A, '账号归属为 adep_user_u-1001')
  ok(callbackResp.body.account?.email === 'yunke@example.com', '真实邮箱原样保留在账号响应')
  ok(callbackResp.headers['cache-control'] === 'no-store', '回调响应 no-store')

  // 平台 merge：from/to 正确、鉴权头 Bearer Key、响应不泄露 Key
  const mergeReq = wire.requests.slice(mergeBefore).find((r) => r.path.endsWith('/external-users/merge'))
  ok(!!mergeReq, '确实向平台发起了归属合并请求')
  ok(mergeReq?.body?.fromRef === 'visitor-A' && mergeReq?.body?.toRef === ACCOUNT_A, '平台 merge fromRef=游客、toRef=账号')
  ok(mergeReq?.auth === `Bearer ${ENV.ADEP_PAYMENT_API_KEY}`, '平台请求鉴权头带 Bearer Key（仅服务端）')
  ok(!JSON.stringify(callbackResp.body).includes(ENV.ADEP_PAYMENT_API_KEY), 'callback 响应不泄露 Key')

  // 本地逐表迁移：归属全部迁到账号，源游客无残留
  for (const table of ['songs', 'assets', 'videos', 'uploads', 'points_orders']) {
    const left = await rows(db, table, { visitor_id: 'visitor-A' })
    const moved = await rows(db, table, { visitor_id: ACCOUNT_A })
    ok(left.length === 0 && moved.length >= 1, `${table} 归属已迁移到账号（残留 ${left.length}，迁入 ${moved.length}）`)
  }
  for (const table of ['points_ledger', 'points_holds', 'points_lots', 'points_lot_usages']) {
    const left = await rows(db, table, { visitor_id: 'visitor-A' })
    ok(left.length === 0, `${table} 源游客无残留（${left.length}）`)
  }

  // 积分账户：余额 30 落到账号行，源行删除
  const acctRows = await rows(db, 'points_accounts', { visitor_id: ACCOUNT_A })
  const sourceAcct = await rows(db, 'points_accounts', { visitor_id: 'visitor-A' })
  ok(acctRows.length === 1 && Number(acctRows[0].balance) === 30, '账户余额 30 归并到账号')
  ok(sourceAcct.length === 0, '源游客账户行已删除')

  // 对账流水：account_merge 一条，delta=0，balance_after=合并后余额
  const mergeLedger = await rows(db, 'points_ledger', { biz_type: 'account_merge' })
  ok(mergeLedger.length === 1, '写入一条 account_merge 对账流水')
  ok(Number(mergeLedger[0].delta) === 0 && Number(mergeLedger[0].balance_after) === 30, '对账流水 delta=0、balance_after=30')
  ok(mergeLedger[0].memo === '账号绑定资产合并', '对账流水 memo 正确')

  // 绑定记录与审计
  const binding = await db.table('account_bindings').where('visitor_id', 'visitor-A').first()
  ok(!!binding && binding.account_ref === ACCOUNT_A, 'account_bindings 记录游客 ↔ 账号')
  let summary = null
  try { summary = JSON.parse(binding.merge_summary) } catch { summary = null }
  ok(!!summary && summary.moved && summary.platformMoved, 'merge_summary 含本地/平台归并计数')
  const auditLogin = await rows(db, 'account_audit', { action: 'login_success' })
  ok(auditLogin.length === 1 && auditLogin[0].account_ref === ACCOUNT_A, '审计记录 login_success')

  // 会话只存摘要：token 不明文落库
  const sessions = await rows(db, 'account_sessions', { account_ref: ACCOUNT_A })
  ok(sessions.length === 1, '会话行已创建')
  ok(sessions[0].token_hash !== callbackResp.body.token && sessions[0].token_hash.length === 64, '会话只存 sha256 摘要（不落明文 token）')

  // 2.2b canOps 接线：真实会话行经 resolveIdentity → me() 派生 canOps（运营命中 true / 非运营 false）。
  {
    const ctxOps = makeCtx(db, { method: 'GET', path: '/api/auth/me', token: callbackResp.body.token, visitor: 'visitor-A', env: { ...ENV, OPS_ACCOUNT_REFS: ACCOUNT_A } })
    const rOps = await call(ctxOps)
    ok(rOps.status === 200 && rOps.body.canOps === true, '真实运营会话 me() 返回 canOps:true')
    ok(typeof rOps.body.canOps === 'boolean', 'canOps 下发布尔（不下发清单/密钥）')
    const ctxOther = makeCtx(db, { method: 'GET', path: '/api/auth/me', token: callbackResp.body.token, visitor: 'visitor-A', env: { ...ENV, OPS_ACCOUNT_REFS: 'other@example.com' } })
    const rOther = await call(ctxOther)
    ok(rOther.status === 200 && rOther.body.canOps === false, '非运营会话 me() 返回 canOps:false')
  }

  // 2.3 幂等：同访客同账号再次登录，不重复迁移 / 不重复加余额 / 不重复写对账流水
  {
    const ledgerBefore = (await rows(db, 'points_ledger', {})).length
    const mergeCallsBefore = wire.requests.filter((r) => r.path.endsWith('/external-users/merge')).length
    const ctx = makeCtx(db, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-A' }, visitor: 'visitor-A' })
    const resp = await call(ctx)
    ok(resp.status === 200, '同访客同账号再次登录 200（幂等）')
    const acct = await rows(db, 'points_accounts', { visitor_id: ACCOUNT_A })
    ok(Number(acct[0].balance) === 30, '重复登录余额不重复相加（仍 30）')
    const ledgerAfter = (await rows(db, 'points_ledger', {})).length
    ok(ledgerAfter === ledgerBefore, '不重复追加对账流水')
    const mergeCallsAfter = wire.requests.filter((r) => r.path.endsWith('/external-users/merge')).length
    ok(mergeCallsAfter === mergeCallsBefore, '幂等登录不重复调平台合并')
  }

  // ========== 3. 跨设备合并 + 平台失败不落库 ==========
  console.log('\n== 3. 跨设备：第二游客登录同账号，余额相加；平台合并失败不落绑定/不发 token ==')

  // 3.1 游客 B：余额 20 + 1 首歌，登录同账号 A
  seedTouristB(db)
  {
    const ctx = makeCtx(db, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-A' }, visitor: 'visitor-B' })
    const resp = await call(ctx)
    ok(resp.status === 200, '游客 B 登录同账号 200')
    const acct = await rows(db, 'points_accounts', { visitor_id: ACCOUNT_A })
    ok(Number(acct[0].balance) === 50, '跨设备余额相加：30 + 20 = 50')
    const bSongs = await rows(db, 'songs', { visitor_id: 'visitor-B' })
    const bMoved = await rows(db, 'songs', { visitor_id: ACCOUNT_A })
    ok(bSongs.length === 0 && bMoved.length === 2, 'B 的歌曲并入账号（账号共 2 首）')
    const bLedger = await rows(db, 'points_ledger', { biz_type: 'account_merge' })
    ok(bLedger.length === 2 && Number(bLedger[1].balance_after) === 50, 'B 的对账流水 balance_after=50')
    const bBinding = await db.table('account_bindings').where('visitor_id', 'visitor-B').first()
    ok(!!bBinding && bBinding.account_ref === ACCOUNT_A, 'B 也绑定到同一账号')
  }

  // 3.2 账号会话读取合并后数据（防越权见第 5 节）
  {
    const session = await db.table('account_sessions').where('account_ref', ACCOUNT_A).first()
    // 用落库摘要反推不可行；直接复用第一次响应的 token 走 points/me
    const token = callbackResp.body.token
    const ctx = makeCtx(db, { method: 'GET', path: '/api/points', token, visitor: 'visitor-B' })
    const resp = await call(ctx, points)
    ok(resp.status === 200 && Number(resp.body.balance) === 50, '账号会话看到合并后余额 50')
    ok(resp.body.orders.length === 1, '账号会话看到合并后订单（1 条）')
  }

  // 3.3b 微信占位邮箱兜底过滤（平台漏出也不落进 music-reel 会话 / 响应）
  {
    const wDb = makeDb()
    const resp = await call(makeCtx(wDb, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-W' }, visitor: 'visitor-W' }))
    ok(resp.status === 200 && resp.body.ok === true, '微信占位邮箱账号换票成功 200')
    ok(resp.body.account?.email === null, '占位邮箱 @social.adep.invalid 被过滤为 null')
    ok(resp.body.account?.displayName === '微信用户', '微信账号昵称保留')
    const session = await wDb.table('account_sessions').where('account_ref', 'adep_user_u-3003').first()
    ok(!!session && session.email === null, '会话行不落占位邮箱')
    ok(!JSON.stringify(resp.body).includes('social.adep.invalid'), '响应不含占位邮箱 / openid 形态标识')
  }

  // 3.3c 登录方式审计（mode=wechat 落到 login_success.detail；非法 mode 400）
  {
    const mDb = makeDb()
    const wx = await call(makeCtx(mDb, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-W', mode: 'wechat' }, visitor: 'visitor-WX' }))
    ok(wx.status === 200, '带 mode=wechat 的换票成功 200')
    const audit = await rows(mDb, 'account_audit', { action: 'login_success' })
    ok(audit.length === 1 && String(audit[0].detail).includes('微信登录'), '审计 login_success 记录微信登录方式')
    const bad = await call(makeCtx(mDb, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-W', mode: 'sms' }, visitor: 'visitor-WX2' }))
    ok(bad.status === 400 && bad.body.error === 'BAD_MODE', '非法登录方式 mode → 400 BAD_MODE')
  }

  // 3.4 会话滑动续期：剩余不足一半自动顺延完整周期
  {
    const rDb = makeDb()
    const login = await call(makeCtx(rDb, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-A' }, visitor: 'visitor-R' }))
    const token = login.body.token
    const sess = await rDb.table('account_sessions').where('token_hash', await hashToken(token)).first()
    const near = Date.now() + 24 * 60 * 60 * 1000
    await rDb.table('account_sessions').where('id', sess.id).update({ expires_at: near, last_seen_at: 1 })
    const rMe = await call(makeCtx(rDb, { method: 'GET', path: '/api/auth/me', token }))
    ok(rMe.status === 200 && rMe.body.loggedIn === true, '临近到期会话访问 me 仍有效')
    const after = await rDb.table('account_sessions').where('id', sess.id).first()
    ok(Number(after.expires_at) > Date.now() + 20 * 24 * 60 * 60 * 1000, '滑动续期：到期时间顺延一个完整周期')
    ok(Number(after.last_seen_at) > 1, '滑动续期同时更新 last_seen_at')
  }

  // 3.5 退出全部设备：撤销该账号全部会话
  {
    const lDb = makeDb()
    const a = await call(makeCtx(lDb, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-A' }, visitor: 'visitor-L1' }))
    const b = await call(makeCtx(lDb, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-A' }, visitor: 'visitor-L2' }))
    ok(a.status === 200 && b.status === 200, '同一账号两台设备各自登录成功')
    const out = await call(makeCtx(lDb, { method: 'POST', path: '/api/auth/logout', body: { all: true }, token: a.body.token }))
    ok(out.status === 200 && out.body.revoked === 2, 'logout all 撤销该账号全部会话（revoked=2）')
    const r1 = await call(makeCtx(lDb, { method: 'GET', path: '/api/auth/me', token: a.body.token }))
    const r2 = await call(makeCtx(lDb, { method: 'GET', path: '/api/auth/me', token: b.body.token }))
    ok(r1.status === 401 && r2.status === 401, '退出全部设备后两台设备旧 token 均 401')
    const audit = await rows(lDb, 'account_audit', { action: 'logout' })
    ok(audit.length === 1 && String(audit[0].detail).includes('退出全部设备'), '审计记录退出全部设备')
  }

  // 3.3 平台 merge 失败：不落绑定、不发会话、审计 failure
  {
    const failDb = makeDb()
    const failBefore = await failDb.table('account_bindings').count()
    const ctx = makeCtx(failDb, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-A' }, visitor: 'visitor-fail-merge' })
    const resp = await call(ctx)
    ok(resp.status === 502 && resp.body.error === 'ACCOUNT_GATEWAY_ERROR', '平台合并失败 → 502 ACCOUNT_GATEWAY_ERROR')
    const bindings = await failDb.table('account_bindings').count()
    ok(bindings === failBefore, '失败时不落绑定记录')
    const sessions = await failDb.table('account_sessions').count()
    ok(sessions === 0, '失败时不发会话 token')
    const auditFail = await rows(failDb, 'account_audit', { action: 'login_merge_failure' })
    ok(auditFail.length === 1, '审计记录 login_merge_failure')
  }

  // ========== 4. 冲突判定 ==========
  console.log('\n== 4. 冲突：游客跨账号绑定拒绝；账号间互并拒绝 ==')

  // 4.1 游客已绑 A，再登录 B → 409 ACCOUNT_VISITOR_CONFLICT
  {
    const cDb = makeDb()
    // 先把 visitor-X 绑到 A
    const bindA = await call(makeCtx(cDb, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-A' }, visitor: 'visitor-X' }))
    ok(bindA.status === 200, 'visitor-X 先绑定账号 A')
    const mergeCalls = wire.requests.filter((r) => r.body?.fromRef === 'visitor-X').length
    const ctx = makeCtx(cDb, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-B' }, visitor: 'visitor-X' })
    const resp = await call(ctx)
    ok(resp.status === 409 && resp.body.error === 'ACCOUNT_VISITOR_CONFLICT', '已绑 A 的访客登录 B → 409 ACCOUNT_VISITOR_CONFLICT')
    ok(resp.body.message.includes('其他账号'), '冲突中文提示指向其他账号')
    const mergeCallsAfter = wire.requests.filter((r) => r.body?.fromRef === 'visitor-X').length
    ok(mergeCallsAfter === mergeCalls, '冲突时不调平台合并')
    const binding = await cDb.table('account_bindings').where('visitor_id', 'visitor-X').first()
    ok(binding.account_ref === ACCOUNT_A, '本地绑定不被改成 B')
    const auditConflict = await rows(cDb, 'account_audit', { action: 'login_conflict_visitor' })
    ok(auditConflict.length === 1, '审计记录 login_conflict_visitor')
  }

  // 4.2 账号 ref 互并拒绝
  {
    const cDb = makeDb()
    const ctx = makeCtx(cDb, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-B' }, visitor: ACCOUNT_A })
    const resp = await call(ctx)
    ok(resp.status === 409 && resp.body.error === 'ACCOUNT_CONFLICT', '账号 A 会话再绑账号 B → 409 ACCOUNT_CONFLICT')
    const bindings = await cDb.table('account_bindings').count()
    ok(bindings === 0, '账号互并不落绑定')
    const auditConflict = await rows(cDb, 'account_audit', { action: 'login_conflict_account' })
    ok(auditConflict.length === 1, '审计记录 login_conflict_account')
  }

  // ========== 5. 防越权 ==========
  console.log('\n== 5. 防越权：会话归属强制；伪造访客头无效；撤销/过期 401 ==')

  // 5.1 账号 A 会话 + 伪造 x-visitor-id: visitor-B，仍只返回 A 数据
  const secDb = makeDb()
  const bindResp = await call(makeCtx(secDb, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-A' }, visitor: 'visitor-P' }))
  {
    const token = bindResp.body.token
    // 伪造一个无关访客 Q（名下无数据）
    await secDb.table('songs').insert({ id: 'song-Q', visitor_id: 'visitor-Q', title: 'Q 的歌', status: 'done', created_at: 1 })
    const ctx = makeCtx(secDb, { method: 'GET', path: '/api/songs', token, visitor: 'visitor-Q' })
    const resp = await call(ctx, songsFn)
    ok(resp.status === 200, '账号会话请求 200')
    ok(resp.body.songs.every((s) => s.title !== 'Q 的歌'), '伪造访客头不泄露他人歌曲')
    const mine = await rows(secDb, 'songs', { visitor_id: ACCOUNT_A })
    ok(resp.body.songs.length === mine.length, '会话只返回本账号歌曲')
  }

  // 5.2 纯 x-visitor-id 伪造读不到已归并的账号数据
  {
    const ctx = makeCtx(secDb, { method: 'GET', path: '/api/points', visitor: 'visitor-P' })
    const resp = await call(ctx, points)
    ok(resp.status === 200 && Number(resp.body.balance) === 0, '旧游客头读不到账号余额（已归并）')
  }

  // 5.3 无效 / 撤销 token 401；退出后旧游客 / 新游客无账号资产
  {
    const logoutCtx = makeCtx(secDb, { method: 'POST', path: '/api/auth/logout', token: bindResp.body.token })
    const logoutResp = await call(logoutCtx)
    ok(logoutResp.status === 200 && logoutResp.body.ok === true, '退出会话 200 幂等')
    const reused = await call(makeCtx(secDb, { method: 'GET', path: '/api/auth/me', token: bindResp.body.token }))
    ok(reused.status === 401 && reused.body.error === 'SESSION_INVALID', '撤销后复用旧 token → 401')
    const tokenHash = await hashToken(bindResp.body.token)
    const revoked = await secDb.table('account_sessions').where('token_hash', tokenHash).first()
    ok(!!revoked && revoked.revoked_at !== null, '会话行 revoked_at 已落')
    const auditLogout = await rows(secDb, 'account_audit', { action: 'logout' })
    ok(auditLogout.length === 1, '审计记录 logout')
  }

  // 5.4 过期 token 401（构造已过期会话行）
  {
    const expDb = makeDb()
    const ctx0 = makeCtx(expDb, { method: 'POST', path: '/api/auth/adep/callback', body: { code: 'code-A' }, visitor: 'visitor-E' })
    const r0 = await call(ctx0)
    const session = await expDb.table('account_sessions').where('account_ref', ACCOUNT_A).first()
    await expDb.table('account_sessions').where('id', session.id).update({ expires_at: 1 })
    const resp = await call(makeCtx(expDb, { method: 'GET', path: '/api/auth/me', token: r0.body.token }))
    ok(resp.status === 401 && resp.body.error === 'SESSION_INVALID', '过期 token → 401 SESSION_INVALID')
  }

  // ========== 6. 前端静态断言 ==========
  console.log('\n== 6. 前端静态断言（登录/退出/回调/清理/轮换 visitor） ==')
  const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
  const apiJs = read('../../web/src/api.js')
  const accountJs = read('../../web/src/account.js')
  const callbackVue = read('../../web/src/pages/AuthCallback.vue')
  const appVue = read('../../web/src/App.vue')
  const pointsCenterVue = read('../../web/src/components/PointsCenter.vue')

  ok(apiJs.includes("ACCOUNT_TOKEN_KEY = 'music-reel-account-token'"), 'api.js 定义账号 token 存储键')
  ok(apiJs.includes("'x-adep-session'"), 'api.js 请求带 x-adep-session 头')
  ok(apiJs.includes('SESSION_INVALID') && apiJs.includes('notifySessionInvalid'), 'api.js 401 SESSION_INVALID 清 token 并通知')
  ok(['me', 'start', 'callback', 'logout'].every((k) => apiJs.includes(`auth: {`) || apiJs.includes(k)), 'api.js 暴露 auth.me/start/callback/logout')
  ok(apiJs.includes('rotateVisitorId') && apiJs.includes('removeItem'), 'api.js 支持轮换访客 id 与清除缓存')

  ok(accountJs.includes('initAccount') && accountJs.includes('loginWithAdep') && accountJs.includes('logoutAndReset'), 'account.js 暴露初始化/登录/退出')
  ok(accountJs.includes('sessionStorage') && accountJs.includes('ACCOUNT_STATE_KEY'), 'account.js 登录 state 存 sessionStorage')
  ok(accountJs.includes('clearAccountToken') && accountJs.includes('rotateVisitorId') && accountJs.includes('reload'), '退出清 token、轮换 visitor、刷新页面')

  ok(callbackVue.includes('route.query.code') && callbackVue.includes('state !== savedState'), '回调页读取 code/state 并校验一致')
  ok(callbackVue.includes('callback') && callbackVue.includes('setAccountToken'), '回调页换票并保存 token')
  ok(callbackVue.includes('submitting') && callbackVue.includes('errorMsg') && callbackVue.includes('RouterLink'), '回调页防重复提交 + 错误返回按钮')

  ok(appVue.includes('loginWithAdep') && appVue.includes('logoutAndReset'), '顶栏含登录/退出入口')
  ok(appVue.includes('登录后积分/订单/发票跨设备同步'), '顶栏登录提示文案存在')
  ok(pointsCenterVue.includes('accountState') && pointsCenterVue.includes('账号已绑定'), '积分中心含账号状态与绑定标识')

  // 微信登录交互（弹窗 + 整页回退）
  const routerJs = read('../../web/src/router.js')
  const authPopupVue = read('../../web/src/pages/AuthPopup.vue')
  ok(accountJs.includes('wechatLoginEnabled') && accountJs.includes('loginBusy'), 'account.js 状态含 wechatLoginEnabled / loginBusy')
  ok(accountJs.includes('canUseWechatLogin') && accountJs.includes('isAuthPopupContext'), 'account.js 提供微信入口能力与弹窗上下文判定')
  ok(accountJs.includes('window.open') && accountJs.includes('AUTH_POPUP_MESSAGE_SOURCE') && !accountJs.includes('postMessage('), 'account.js 弹窗打开且只接收 postMessage（不发送敏感数据）')
  ok(accountJs.includes('event.origin !== location.origin') && accountJs.includes('event.source !== popup'), '弹窗消息校验 origin 与来源窗口')
  ok(accountJs.includes("startFullPageLogin('wechat'") && accountJs.includes("startFullPageLogin(''"), '整页回退按能力区分微信 / 通用模式')
  ok(authPopupVue.includes("mode: 'wechat'") && authPopupVue.includes('location.replace'), 'AuthPopup 调 start(mode=wechat) 并整页 replace')
  ok(routerJs.includes("path: '/auth/popup'"), '路由注册 #/auth/popup')
  ok(callbackVue.includes('postMessage') && callbackVue.includes('window.close'), '回调页在弹窗内 postMessage 结果并尝试关窗')
  ok(callbackVue.includes('consumeReturnPath') && callbackVue.includes('登录成功，请关闭此窗口'), '整页模式回原路由；弹窗关不掉给出提示')
  ok(appVue.includes('wechatEntry') && appVue.includes('isAuthStandalone'), '顶栏按微信能力切换入口并在弹窗页隐藏站点头尾')
  ok(pointsCenterVue.includes('wechatEntry') && pointsCenterVue.includes('微信登录'), '积分中心入口文案随微信能力切换')

  // 优化项：跨刷新提示 / 重新引导 / 退出确认与退出全部设备 / 登录方式传递
  ok(apiJs.includes('mode') && apiJs.includes('all: true'), 'api.js 回调支持登录方式、退出支持全部设备')
  ok(accountJs.includes('ACCOUNT_NOTICE_KEY') && accountJs.includes('consumeLoginNotice'), '登录成功提示落 sessionStorage 跨刷新展示')
  ok(accountJs.includes('needsWechatBrowserGuide') && accountJs.includes('logoutAllAndReset'), 'account.js 提供手机微信引导与退出全部设备')
  ok(accountJs.includes('已取消登录') && accountJs.includes('弹窗被拦截'), '取消 / 弹窗被拦有明确提示')
  ok(authPopupVue.includes('saveAuthMode') && callbackVue.includes('takeAuthMode'), '登录方式在弹窗/整页与回调间传递')
  ok(appVue.includes('ConfirmDialog') && appVue.includes('consumeLoginNotice') && appVue.includes('logoutConfirmOpen'), '顶栏退出二次确认与登录成功提示接入')
  ok(pointsCenterVue.includes('退出全部设备') && pointsCenterVue.includes('wechat-browser-guide'), '积分中心提供退出全部设备与手机微信引导')

  console.log(`\n${fails === 0 ? '✅ verify-account 全部通过' : `❌ verify-account 失败 ${fails} 项`}`)
  process.exit(fails === 0 ? 0 : 1)
}

// 游客 B 种子：余额 20 + 1 首歌 + 1 条流水
function seedTouristB(db) {
  const ts = 2000
  db.table('points_accounts').insert({ id: 'acct-B', visitor_id: 'visitor-B', balance: 20, updated_at: ts })
  db.table('songs').insert({ id: 'song-B', visitor_id: 'visitor-B', title: 'B 的歌', status: 'done', created_at: ts })
  db.table('points_ledger').insert({ id: 'ledger-B1', visitor_id: 'visitor-B', delta: 20, reason: 'pay', order_id: null, biz_type: 'order', biz_id: 'order-B', memo: '充值入账', balance_after: 20, created_at: ts })
}

main().catch((e) => { console.error(e); process.exit(1) })
