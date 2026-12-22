// 免费领积分（公众号关注奖励 / 每日签到）回归（不联网）：
// 1) 结构断言：schema / 路由 / 登录门槛 / 前端「免费领积分」页签 / env 与配置脚本；
// 2) 平台调用契约：应用凭据头、userId 只取会话账号归属、body.userId 不信任、缺失分值兜底 25/2；
// 3) 入账与本地幂等：关注一次性 +25、每日签到 +2 / 跨天可再领、平台 replayed 不重复加分、账号隔离；
// 4) 错误口径：未登录 401 LOGIN_REQUIRED、未关注 409、缺密钥 503 CONFIG_MISSING、网络故障 503、入账异常回滚可重试。
// 运行：bun run verify:points-mp
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import points, { timeoutMs as pointsTimeout } from '../../functions/points.ts'
import {
  MP_CHECKIN_POINTS_DEFAULT,
  MP_FOLLOW_CLAIM_KEY,
  MP_FOLLOW_POINTS_DEFAULT,
  creditMpReward,
  mpCheckinClaimKey,
} from '../../functions/_shared/mpRewards.ts'
import { hashToken } from '../../functions/_shared/identity.ts'

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('  ✓', msg)
  else { fails++; console.error('  ✗', msg) }
}

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

// ---------- 内存 DB mock（支持事务 / 条件扣减 / points_mp_claims 幂等表） ----------
function makeDb() {
  const tables = new Map()
  const rowsOf = (name) => tables.get(name) ?? tables.set(name, new Map()).get(name)
  const claims = new Map()
  let failLedgerInsertOnce = false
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
    let sorts = []
    let limitN = Infinity
    let offsetN = 0
    const matched = () => [...rowsOf(name).values()].filter((r) => filters.every((f) => cmp(r, f)))
    const q = {
      where(col, a, b) {
        filters.push(arguments.length >= 3 ? [col, a, b] : [col, '=', a])
        return q
      },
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
        for (const r of matched()) {
          const key = rowsOf(name).has(r.id) ? r.id : [...rowsOf(name).entries()].find(([, v]) => v === r)?.[0]
          if (key !== undefined) rowsOf(name).set(key, { ...rowsOf(name).get(key), ...patch })
        }
        return matched().length
      },
      async delete() { return 0 },
    }
    return q
  }
  const db = {
    _tables: tables,
    seed(name, row) { rowsOf(name).set(row.id ?? row.visitor_id ?? row.token_hash ?? Math.random(), { ...row }) },
    failNextLedgerInsert() { failLedgerInsertOnce = true },
    claims,
    table(name) {
      return {
        where(col, a, b) { const q = mkQuery(name); return arguments.length >= 3 ? q.where(col, a, b) : q.where(col, a) },
        orderBy(c, d) { return mkQuery(name).orderBy(c, d) },
        limit(n) { return mkQuery(name).limit(n) },
        offset(n) { return mkQuery(name).offset(n) },
        async count() { return mkQuery(name).count() },
        async get() { return mkQuery(name).get() },
        async first() { return mkQuery(name).first() },
        async insert(row) {
          if (name === 'points_ledger' && failLedgerInsertOnce) {
            failLedgerInsertOnce = false
            throw new Error('SIMULATED_LEDGER_INSERT_FAILURE')
          }
          rowsOf(name).set(row.id, { ...row })
        },
        async update(patch) { return mkQuery(name).update(patch) },
        async delete() { return mkQuery(name).delete() },
      }
    },
    async transaction(fn) {
      const snapshot = new Map(
        [...tables].map(([name, rows]) => [name, new Map([...rows].map(([k, row]) => [k, { ...row }]))])
      )
      const claimSnapshot = new Map(claims)
      try {
        return await fn(db)
      } catch (error) {
        tables.clear()
        for (const [name, rows] of snapshot) tables.set(name, rows)
        claims.clear()
        for (const [k, v] of claimSnapshot) claims.set(k, v)
        throw error
      }
    },
    async writeQuery(sql, params) {
      if (/^INSERT OR IGNORE INTO points_mp_claims/.test(sql)) {
        const [owner, claimKey, entryId, points, ts] = params
        const key = `${owner}\u0000${claimKey}`
        if (claims.has(key)) return { changes: 0 }
        claims.set(key, { owner_id: owner, claim_key: claimKey, platform_entry_id: entryId, points, created_at: ts })
        return { changes: 1 }
      }
      if (/^DELETE FROM points_mp_claims/.test(sql)) {
        const [owner, claimKey] = params
        return { changes: claims.delete(`${owner}\u0000${claimKey}`) ? 1 : 0 }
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

function makePlatform(handler) {
  const calls = []
  const fetch = async (url, init = {}) => {
    const call = { url, method: init.method, headers: init.headers ?? {}, body: init.body }
    calls.push(call)
    const reply = handler(call)
    if (reply.throw) throw new Error(reply.throw)
    return {
      ok: (reply.status ?? 200) >= 200 && (reply.status ?? 200) < 300,
      status: reply.status ?? 200,
      json: async () => reply.body,
    }
  }
  return { calls, fetch }
}

const ENV = { ADEP_MP_REWARDS_APP_SECRET: 'app-secret-for-music-reel-test-0001' }
const ACCOUNT = { id: 'mp', name: '云驿柯站服务号', description: '关注公众号，每日签到领积分' }
const VISITOR = 'v_points_mp_0001'
const OWNER_A = 'adep_user_1001'
const OWNER_B = 'adep_user_1002'
const TOKEN_A = 'mrs_' + 'A'.repeat(48)
const TOKEN_B = 'mrs_' + 'B'.repeat(48)

function makeCtx(db, platform, options = {}) {
  const ctx = {
    method: options.method ?? 'POST',
    path: options.path ?? '/api/points/mp-status',
    headers: options.headers ?? {},
    body: options.body ?? {},
    env: options.env ?? ENV,
    cloud: { db, fetch: platform.fetch },
  }
  return ctx
}

async function loginCtx(db, platform, { owner = OWNER_A, token = TOKEN_A, ...rest } = {}) {
  const tokenHash = await hashToken(token)
  db.seed('account_sessions', {
    id: `sess_${owner}`,
    token_hash: tokenHash,
    account_ref: owner,
    adep_user_id: owner.replace('adep_user_', ''),
    display_name: '测试用户',
    email: null,
    expires_at: Date.now() + 3600_000,
    revoked_at: null,
    created_at: Date.now(),
    last_seen_at: null,
  })
  return makeCtx(db, platform, {
    ...rest,
    headers: { 'x-adep-session': token, 'x-visitor-id': VISITOR, ...(rest.headers ?? {}) },
    path: rest.path ?? '/api/points/mp-status',
  })
}

const httpOf = (res) => res?.__adepHttp ?? null

// ---------- 1. 结构断言 ----------
console.log('\n== 1. 结构断言（schema / 后端路由 / 前端入口 / 配置文档） ==')
{
  const schema = read('../../database/schema.sql')
  ok(/CREATE TABLE IF NOT EXISTS points_mp_claims/.test(schema), 'schema 新增 points_mp_claims 幂等台账表')
  ok(/PRIMARY KEY \(owner_id, claim_key\)/.test(schema), 'points_mp_claims 以 (owner_id, claim_key) 为主键')

  const pointsSrc = read('../../functions/points.ts')
  for (const route of ['mp-status', 'mp-qrcode', 'mp-claim-follow', 'mp-checkin']) {
    ok(pointsSrc.includes(`segs[0] === '${route}'`), `points.ts 暴露 /api/points/${route}`)
  }
  ok(pointsSrc.includes('const mpLoginRequired') && pointsSrc.includes("error: 'LOGIN_REQUIRED'"), 'mp-* 路由要求登录账号（LOGIN_REQUIRED）')
  ok(pointsSrc.includes('creditMpReward') && pointsSrc.includes('mpCheckinClaimKey'), 'mp-* 路由经 creditMpReward 落本地积分账本')

  const pointsShared = read('../../functions/_shared/points.ts')
  ok(pointsShared.includes("'mp_follow'") && pointsShared.includes("'mp_checkin'"), '流水 reason 白名单含 mp_follow / mp_checkin')

  const mpSrc = read('../../functions/_shared/mpRewards.ts')
  ok(mpSrc.includes('ADEP_MP_REWARDS_APP_SECRET') && mpSrc.includes('x-adep-app-secret'), '平台凭据只从 env 读取并经请求头发送')
  ok(!mpSrc.includes('image-text-edit'), '不硬编码/复用其它项目 appKey（缺省 music-reel）')

  const apiSrc = read('../../web/src/api.js')
  ok(apiSrc.includes('mpStatus:') && apiSrc.includes('mpQrcode:') && apiSrc.includes('mpClaimFollow:') && apiSrc.includes('mpCheckin:'), 'api.js 新增 4 个免费领积分接口')
  const center = read('../../web/src/components/PointsCenter.vue')
  ok(center.includes("id: 'earn'") && center.includes('data-testid="tab-pane-earn"'), '积分中心新增「免费领积分」页签')
  ok(center.includes('data-testid="mp-reward-card"') && center.includes('data-testid="mp-login-required"'), '未登录时提示登录，不调用平台')
  ok(center.includes('data-testid="mp-qrcode-btn"') && center.includes('data-testid="mp-claim-follow-btn"') && center.includes('data-testid="mp-checkin-btn"'), '关注二维码 / 领取关注奖励 / 每日签到交互齐全')
  ok(center.includes('MP_POLL_INTERVAL_MS') && center.includes('startMpPoll') && center.includes('stopMpPoll'), '二维码展示期轮询关注状态，关窗/卸载停止轮询')
  ok(center.includes('data-testid="earn-redeem-card"') && center.includes('data-testid="earn-redeem-input"'), '免费领积分页内可输入兑换码')
  const page = read('../../web/src/pages/PointsPage.vue')
  ok(page.includes('data-testid="points-nav-earn"') && page.includes('tab=earn'), '独立积分页新增免费领积分快捷入口')
  const pointsJs = read('../../web/src/points.js')
  ok(pointsJs.includes("mp_follow: '关注公众号奖励'") && pointsJs.includes("mp_checkin: '每日签到奖励'"), '前端流水理由展示包含关注 / 签到奖励')
  const envExample = read('../../.env.example')
  ok(envExample.includes('ADEP_MP_REWARDS_APP_SECRET') && envExample.includes('ADEP_MP_REWARDS_APP_KEY=music-reel'), '.env.example 文档化公众号奖励服务配置')
  ok(read('../../scripts/set-mp-rewards-secret.mjs').includes("PROJECT_SLUG = 'music-reel'"), '配置脚本面向 music-reel 项目写入本地 .env 与线上 env')
  ok(pointsTimeout === 30000, 'points 云函数超时预算保持 30s（覆盖 10s 平台请求超时）')
}

// ---------- 2. 平台调用契约与错误口径 ----------
console.log('\n== 2. 平台调用契约与错误口径 ==')
{
  const db = makeDb()
  const platform = makePlatform(() => ({
    body: {
      success: true,
      account: ACCOUNT,
      bound: true,
      followed: true,
      followClaimed: false,
      checkedInToday: false,
      followPoints: 25,
      checkinPoints: 2,
      balance: 0,
      dateKey: '2026-12-22',
    },
  }))

  // 未登录：401 LOGIN_REQUIRED，且不请求平台
  const guest = makeCtx(db, platform, { headers: { 'x-visitor-id': VISITOR } })
  const guestRes = httpOf(await points(guest))
  ok(guestRes?.status === 401 && guestRes?.body?.error === 'LOGIN_REQUIRED', '未登录调 mp-status → 401 LOGIN_REQUIRED')
  ok(platform.calls.length === 0, '未登录时不会请求平台')

  // 已登录：平台凭据头 + userId 取会话账号归属，忽略 body.userId
  const ctx = await loginCtx(db, platform, { body: { userId: 'someone-else' }, path: '/api/points/mp-status' })
  const statusRes = httpOf(await points(ctx))
  ok(statusRes?.status === 200 && statusRes?.body?.followed === true, 'status 返回 200 + 关注态')
  const call = platform.calls[0]
  ok(call.method === 'GET' && call.url.startsWith('https://adep.top/api/v1/wechat/app-rewards/status?'), 'status 以 GET 调平台固定契约地址')
  ok(call.url.includes(encodeURIComponent(OWNER_A)) && !call.url.includes('someone-else'), 'userId 只取会话账号归属，不信任 body.userId')
  ok(call.headers['x-adep-app-key'] === 'music-reel' && call.headers['x-adep-app-secret'] === ENV.ADEP_MP_REWARDS_APP_SECRET, '请求带 X-Adep-App-Key / X-Adep-App-Secret 应用凭据头')

  // 缺失分值字段兜底 25 / 2
  const db2 = makeDb()
  const platform2 = makePlatform(() => ({ body: { success: true, account: ACCOUNT, bound: true, followed: false } }))
  const ctx2 = await loginCtx(db2, platform2)
  const fallback = httpOf(await points(ctx2))
  ok(
    fallback?.body?.followPoints === MP_FOLLOW_POINTS_DEFAULT &&
      fallback?.body?.checkinPoints === MP_CHECKIN_POINTS_DEFAULT &&
      fallback?.body?.followPoints === 25 &&
      fallback?.body?.checkinPoints === 2,
    '平台未下发分值时兜底 25 / 2'
  )

  // qrcode：POST body 只含 userId
  const db3 = makeDb()
  const platform3 = makePlatform(() => ({
    body: {
      success: true,
      account: ACCOUNT,
      scene: 'ar_0123456789abcdef0123',
      qrImageUrl: 'https://mp.weixin.qq.com/cgi-bin/showqrcode?ticket=T',
      expiresAt: 1900000000000,
      followPoints: 25,
      checkinPoints: 2,
    },
  }))
  const ctx3 = await loginCtx(db3, platform3, { path: '/api/points/mp-qrcode', body: { userId: 'evil' } })
  const qrRes = httpOf(await points(ctx3))
  ok(qrRes?.status === 200 && qrRes?.body?.qrImageUrl?.includes('showqrcode'), 'qrcode 返回 200 + 二维码字段')
  const qrCall = platform3.calls[0]
  ok(
    qrCall.method === 'POST' &&
      qrCall.url === 'https://adep.top/api/v1/wechat/app-rewards/qrcode' &&
      qrCall.headers['content-type'] === 'application/json' &&
      JSON.stringify(JSON.parse(qrCall.body)) === JSON.stringify({ userId: OWNER_A }),
    'qrcode 以 POST {userId} 调平台（userId 取会话归属）'
  )

  // 缺配置 → 503 MP_REWARD_CONFIG_MISSING
  const db4 = makeDb()
  const platform4 = makePlatform(() => ({ body: { success: true } }))
  const ctx4 = await loginCtx(db4, platform4, { env: {} })
  const noCfg = httpOf(await points(ctx4))
  ok(noCfg?.status === 503 && noCfg?.body?.error === 'MP_REWARD_CONFIG_MISSING', '缺 ADEP_MP_REWARDS_APP_SECRET → 503 MP_REWARD_CONFIG_MISSING')
  ok(platform4.calls.length === 0, '缺配置时不会请求平台')

  // 平台 APP_REWARD_NOT_FOLLOWED → 409
  const db5 = makeDb()
  const platform5 = makePlatform(() => ({
    status: 409,
    body: { success: false, error: { code: 'APP_REWARD_NOT_FOLLOWED', message: 'not followed' } },
  }))
  const ctx5 = await loginCtx(db5, platform5, { path: '/api/points/mp-checkin' })
  const notFollowed = httpOf(await points(ctx5))
  ok(notFollowed?.status === 409 && notFollowed?.body?.error === 'MP_REWARD_NOT_FOLLOWED', '平台未关注 → 409 MP_REWARD_NOT_FOLLOWED')

  // 网络故障 → 503，不泄露内部细节（模拟平台受控 fetch 与原生 fetch 均失败）
  const db6 = makeDb()
  const platform6 = makePlatform(() => ({ throw: 'ECONNRESET secret-detail' }))
  const ctx6 = await loginCtx(db6, platform6)
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('ECONNRESET secret-detail') }
  let netErr
  try {
    netErr = httpOf(await points(ctx6))
  } finally {
    globalThis.fetch = realFetch
  }
  ok(
    netErr?.status === 503 &&
      netErr?.body?.error === 'MP_REWARD_UNAVAILABLE' &&
      !String(netErr?.body?.message).includes('secret-detail'),
    '网络故障 → 503 MP_REWARD_UNAVAILABLE，不透传内部细节'
  )
}

// ---------- 3. 关注奖励 / 每日签到入账与幂等 ----------
console.log('\n== 3. 关注奖励 / 每日签到入账、幂等与账号隔离 ==')
{
  const db = makeDb()
  let platformMode = 'follow-granted'
  const platform = makePlatform((call) => {
    const url = call.url
    if (url.includes('/claim-follow')) {
      return {
        body: {
          success: true,
          outcome: platformMode === 'follow-granted' ? 'granted' : 'replayed',
          points: 25,
          entryId: 'entry_follow_1',
          periodKey: 'follow',
          bound: true,
          followed: true,
          followClaimed: true,
          checkedInToday: false,
          followPoints: 25,
          checkinPoints: 2,
          dateKey: '2026-12-22',
        },
      }
    }
    if (url.includes('/checkin')) {
      const next = platformMode === 'checkin-day2'
      return {
        body: {
          success: true,
          outcome: next ? 'granted' : platformMode === 'checkin-replay' ? 'replayed' : 'granted',
          points: 2,
          entryId: next ? 'entry_checkin_2' : 'entry_checkin_1',
          periodKey: next ? '2026-12-23' : '2026-12-22',
          bound: true,
          followed: true,
          followClaimed: true,
          checkedInToday: true,
          followPoints: 25,
          checkinPoints: 2,
          dateKey: next ? '2026-12-23' : '2026-12-22',
        },
      }
    }
    return { body: { success: true } }
  })

  // A 首次领取关注奖励：+25 入账，写 mp_follow 流水 + 批次 + 幂等台账
  const ctxA = await loginCtx(db, platform, { path: '/api/points/mp-claim-follow' })
  const follow1 = httpOf(await points(ctxA))
  ok(follow1?.status === 200 && follow1?.body?.credited === true && follow1?.body?.points === 25, '首次关注奖励：credited=true，+25')
  ok(follow1?.body?.balance === 25, '领取后余额 25')
  const ledgerA = await db.table('points_ledger').where('visitor_id', OWNER_A).get()
  ok(
    ledgerA.length === 1 &&
      ledgerA[0].reason === 'mp_follow' &&
      ledgerA[0].delta === 25 &&
      ledgerA[0].biz_type === 'mp_reward' &&
      ledgerA[0].biz_id === `${OWNER_A}:${MP_FOLLOW_CLAIM_KEY}`,
    '入账流水：reason=mp_follow / delta=25 / biz_id 含账号归属'
  )
  const lotsA = await db.table('points_lots').where('visitor_id', OWNER_A).get()
  ok(lotsA.length === 1 && lotsA[0].points === 25 && lotsA[0].remaining === 25, '同时写入积分批次（分钟有效期口径）')
  ok(db.claims.has(`${OWNER_A}\u0000${MP_FOLLOW_CLAIM_KEY}`), 'points_mp_claims 写入账号关注幂等台账')

  // 平台重放 / 重复点击：不再加分、不重复写流水
  platformMode = 'follow-replayed'
  const follow2 = httpOf(await points(ctxA))
  ok(follow2?.status === 200 && follow2?.body?.credited === false && follow2?.body?.balance === 25, '重复领取关注奖励：credited=false，余额仍 25')
  const ledgerA2 = await db.table('points_ledger').where('visitor_id', OWNER_A).get()
  ok(ledgerA2.length === 1, '重复领取不写第二条流水')

  // B 账号同样领取关注奖励：账号隔离，各自 +25（biz_id 带 owner，不会撞全局唯一索引）
  const ctxB = await loginCtx(db, platform, { owner: OWNER_B, token: TOKEN_B, path: '/api/points/mp-claim-follow' })
  const followB = httpOf(await points(ctxB))
  ok(followB?.status === 200 && followB?.body?.credited === true && followB?.body?.balance === 25, 'B 账号独立领取关注奖励 +25')
  const ledgerB = await db.table('points_ledger').where('visitor_id', OWNER_B).get()
  ok(ledgerB.length === 1 && ledgerB[0].visitor_id === OWNER_B, 'B 账号流水归属 B，不串账号')

  // A 每日签到：首次 +2，同日重复 0，跨天再 +2
  const checkinCtxA = await loginCtx(db, platform, { path: '/api/points/mp-checkin' })
  const ck1 = httpOf(await points(checkinCtxA))
  ok(ck1?.status === 200 && ck1?.body?.credited === true && ck1?.body?.points === 2 && ck1?.body?.balance === 27, '每日签到首次：credited=true，+2，余额 27')
  ok(db.claims.has(`${OWNER_A}\u0000${mpCheckinClaimKey('2026-12-22')}`), '本地签到台账键为 mp_checkin:YYYY-MM-DD')

  platformMode = 'checkin-replay'
  const ck2 = httpOf(await points(checkinCtxA))
  ok(ck2?.status === 200 && ck2?.body?.credited === false && ck2?.body?.balance === 27, '同日重复签到：credited=false，余额仍 27')

  platformMode = 'checkin-day2'
  const ck3 = httpOf(await points(checkinCtxA))
  ok(ck3?.status === 200 && ck3?.body?.credited === true && ck3?.body?.balance === 29, '跨天签到：periodKey 变化后可再领 +2，余额 29')
  const ledgerA3 = await db.table('points_ledger').where('visitor_id', OWNER_A).get()
  ok(ledgerA3.filter((r) => r.reason === 'mp_checkin').length === 2, '签到流水按自然日各一条')

  // 入账异常回滚：ledger 插入失败 → 删除幂等台账行允许重试，重试成功且余额不重复
  const db2 = makeDb()
  const platform2 = makePlatform(() => ({
    body: {
      success: true,
      outcome: 'granted',
      points: 25,
      entryId: 'entry_follow_retry',
      periodKey: 'follow',
      bound: true,
      followed: true,
      followClaimed: true,
      checkedInToday: false,
      followPoints: 25,
      checkinPoints: 2,
      dateKey: '2026-12-22',
    },
  }))
  const creditCtx = { env: ENV, cloud: { db: db2, fetch: platform2.fetch } }
  db2.failNextLedgerInsert()
  let threw = false
  try {
    await creditMpReward(creditCtx, {
      owner: OWNER_A,
      claimKey: MP_FOLLOW_CLAIM_KEY,
      points: 25,
      reason: 'mp_follow',
      platformEntryId: 'entry_follow_retry',
      now: Date.now(),
    })
  } catch {
    threw = true
  }
  ok(threw, '入账异常时抛出（由上层返回失败）')
  ok(!db2.claims.has(`${OWNER_A}\u0000${MP_FOLLOW_CLAIM_KEY}`), '入账异常后回滚 points_mp_claims 台账行，允许重试')
  const retry = await creditMpReward(creditCtx, {
    owner: OWNER_A,
    claimKey: MP_FOLLOW_CLAIM_KEY,
    points: 25,
    reason: 'mp_follow',
    platformEntryId: 'entry_follow_retry',
    now: Date.now(),
  })
  ok(retry.credited === true && retry.balance === 25, '重试入账成功且只加一次分（余额 25）')
}

if (fails > 0) {
  console.error(`\n✗ 免费领积分回归失败 ${fails} 项`)
  process.exit(1)
}
console.log('\n✓ 免费领积分回归全部通过')